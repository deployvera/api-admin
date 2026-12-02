// mmdb okuyucusu + geo arayıcı: küçük bir ikili ağaç bu dosyada üretilir (hiçbir dış dosya/indirme yok).
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openMmdb, MmdbError } from "./mmdb.js";
import { makeGeoLookup, countryFromRecord } from "./access-geo.js";

const ok = (name) => console.log(`✓ ${name}`);

// --- yazıcı (yalnız test için): MMDB veri türleri
const str = (s) => { const b = Buffer.from(s, "utf8"); assert.ok(b.length < 29); return Buffer.concat([Buffer.from([(2 << 5) | b.length]), b]); };
const map = (entries) => Buffer.concat([Buffer.from([(7 << 5) | entries.length]), ...entries.flatMap(([k, v]) => [str(k), v])]);
const uint = (type, n) => {
  const bytes = []; let v = n; while (v > 0) { bytes.unshift(v & 255); v = Math.floor(v / 256); }
  return type === 5 || type === 6 ? Buffer.concat([Buffer.from([(type << 5) | bytes.length]), Buffer.from(bytes)]) : null;
};

/** ipVersion 6, kayıt 24 bit: IPv4 /8 öneklerini ülkeye bağlar (IPv4 alt ağacı ::/96 altında). */
function buildDb(prefixes /* {a: ilk bayt, country} */) {
  const data = []; const offsets = new Map(); let size = 0;
  for (const p of prefixes) {
    const rec = map([["country", map([["iso_code", str(p.country)]])]]);
    offsets.set(p.a, size); data.push(rec); size += rec.length;
  }
  // düğümler: 96 sıfır bit (IPv6 -> IPv4 geçişi) + 8 bitlik ağaç. Kayıt değeri: düğüm numarası | (nodeCount + 16 + veri ofseti).
  const nodes = [];
  const newNode = () => { nodes.push([null, null]); return nodes.length - 1; };
  const root = newNode(); let cur = root;
  for (let i = 0; i < 96; i += 1) { const n = newNode(); nodes[cur][0] = { node: n }; cur = n; }
  const v4Root = cur;
  for (const p of prefixes) {
    let node = v4Root;
    for (let bit = 7; bit >= 0; bit -= 1) {
      const b = (p.a >> bit) & 1;
      if (bit === 0) nodes[node][b] = { data: offsets.get(p.a) };
      else { if (!nodes[node][b]) nodes[node][b] = { node: newNode() }; node = nodes[node][b].node; }
    }
  }
  const nodeCount = nodes.length;
  const value = (r) => (r === null ? nodeCount : r.node !== undefined ? r.node : nodeCount + 16 + r.data);
  const tree = Buffer.alloc(nodeCount * 6);
  nodes.forEach(([l, r], i) => { tree.writeUIntBE(value(l), i * 6, 3); tree.writeUIntBE(value(r), i * 6 + 3, 3); });
  const meta = map([
    ["node_count", uint(6, nodeCount)], ["record_size", uint(5, 24)], ["ip_version", uint(5, 6)],
    ["binary_format_major_version", uint(5, 2)], ["binary_format_minor_version", uint(5, 0)],
  ]);
  return Buffer.concat([tree, Buffer.alloc(16), ...data, Buffer.from("\xAB\xCD\xEFMaxMind.com", "latin1"), meta]);
}

const db = buildDb([{ a: 8, country: "US" }, { a: 31, country: "TR" }, { a: 93, country: "DE" }]);
const reader = openMmdb(db);
assert.equal(reader.metadata.record_size, 24);
assert.equal(countryFromRecord(reader.lookup("8.8.8.8")), "US");
assert.equal(countryFromRecord(reader.lookup("31.145.2.7")), "TR");
assert.equal(countryFromRecord(reader.lookup("::ffff:93.184.216.34")), "DE");
assert.equal(reader.lookup("200.1.1.1"), null);
assert.equal(reader.lookup("not an ip"), null);
assert.equal(reader.lookup("2001:db8::1"), null);
assert.throws(() => openMmdb(Buffer.from("garbage")), MmdbError);
ok("mmdb reader resolves IPv4 prefixes in an IPv6 tree and rejects garbage");

assert.equal(countryFromRecord({ country: { iso_code: "tr" } }), "TR");
assert.equal(countryFromRecord({ registered_country: { iso_code: "DE" } }), "DE");
assert.equal(countryFromRecord({ country: { iso_code: "<script>" } }), null);
assert.equal(countryFromRecord(null), null);

// geo arayıcı: yapılandırılmamış, eksik dosya, geçerli dosya
const logs = [];
const log = { warn: (m) => logs.push(m) };
const off = makeGeoLookup({ env: {}, log });
assert.equal(off.enabled(), false); assert.equal(off.available(), false); assert.equal(off.country("8.8.8.8"), null);
const missing = makeGeoLookup({ env: { ACCESS_GEOIP_DB: "/nonexistent/db.mmdb" }, log });
assert.equal(missing.country("8.8.8.8"), null); assert.equal(missing.available(), false); missing.country("1.1.1.1");
assert.equal(logs.length, 1, "eksik dosya yalnız bir kez günlüğe yazılır");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "geo-"));
const file = path.join(dir, "country.mmdb");
fs.writeFileSync(file, db);
let clock = 0;
const geo = makeGeoLookup({ env: { ACCESS_GEOIP_DB: file }, log, now: () => clock });
assert.equal(geo.country("31.2.3.4"), "TR"); assert.equal(geo.available(), true);
fs.writeFileSync(file, "bozuk");
clock += 11 * 60_000;
assert.equal(geo.country("31.2.3.4"), null, "bozulan dosyada ülke gösterilmez, istek patlamaz");
fs.rmSync(dir, { recursive: true });
ok("geo lookup is inert without a file, warns once, recovers on change");
