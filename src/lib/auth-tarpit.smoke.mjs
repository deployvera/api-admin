import { appSource } from "./app-source.test-helper.mjs";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { createTarpit, ipKey, identifierKey } from "./auth-tarpit.js";

let clock = 1_000_000;
const make = (extra = {}) => {
  const slept = [];
  const tarpit = createTarpit({
    baseMs: 250, capMs: 8000, windowMs: 900_000, maxKeys: 5, maxHeldPerIp: 2, ipGrace: 0,
    floorMs: 600, floorJitterMs: 300, enabled: true, logEveryMs: 0,
    now: () => clock, random: () => 0.5,
    sleep: async (ms) => { slept.push(ms); return true; },
    ...extra,
  });
  return { tarpit, slept };
};
const fakeRes = () => {
  const res = new EventEmitter();
  Object.assign(res, { statusCode: 200, headers: {}, set(k, v) { this.headers[k] = v; }, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } });
  res.end = () => { res.ended = true; };
  return res;
};
const attempt = async (handler, email, ip = "1.1.1.1", finishWith) => {
  const req = new EventEmitter(); req.body = { email }; req.ip = ip;
  const res = fakeRes();
  let passed = false;
  await handler(req, res, () => { passed = true; });
  if (finishWith) { res.statusCode = finishWith; res.emit("finish"); }
  return { passed, res };
};
const opts = { name: "login", accountFrom: (r) => r.body.email, ipFrom: (r) => r.ip };

// Gecikme hesabı ve tavan: ilk deneme 0, sonra 250, 500, 1000 ... tavan 8000.
{
  const { tarpit } = make();
  assert.deepEqual([0, 1, 2, 3, 6, 7, 12, 40].map(tarpit.delayFor), [0, 250, 500, 1000, 8000, 8000, 8000, 8000]);
}

// İlk deneme bekletmez; başarısızlıklar tırmandırır; paralel salvo da tırmanma görür.
{
  const { tarpit, slept } = make();
  const gate = tarpit.gate(opts);
  await attempt(gate, "a@x.com", "1.1.1.1", 400);
  await attempt(gate, "a@x.com", "1.1.1.1", 400);
  await attempt(gate, "a@x.com", "1.1.1.1", 400);
  assert.deepEqual(slept, [250, 500]);
  await Promise.all([attempt(gate, "b@x.com", "2.2.2.2"), attempt(gate, "b@x.com", "2.2.2.2")]);
  assert.deepEqual(slept.slice(2), [250], "ikinci paralel istek birincinin sayacını görmeli");
}

// Sönümlenme: pencere dolunca sayaç sıfırlanır.
{
  const { tarpit, slept } = make();
  const gate = tarpit.gate(opts);
  await attempt(gate, "d@x.com", "3.3.3.3", 400);
  await attempt(gate, "d@x.com", "3.3.3.3", 400);
  clock += 900_001;
  await attempt(gate, "d@x.com", "3.3.3.3", 400);
  assert.deepEqual(slept, [250]);
}

// Başarı hesap sayacını sıfırlar.
{
  const { tarpit, slept } = make({ ipGrace: 5 });
  const gate = tarpit.gate(opts);
  await attempt(gate, "s@x.com", "4.4.4.4", 400);
  await attempt(gate, "s@x.com", "4.4.4.4", 400);
  await attempt(gate, "s@x.com", "4.4.4.4", 200);
  const after = await attempt(gate, "s@x.com", "4.4.4.4", 400);
  assert.equal(slept.length, 2, "başarıdan sonraki deneme bekletilmemeli");
  assert.ok(after.passed);
}

// IP başına eşzamanlı bekleme sınırı: aşılınca bekletmeden 429 + Retry-After.
{
  const resolvers = [];
  let blocking = false;
  const { tarpit } = make({ sleep: () => (blocking ? new Promise((r) => resolvers.push(r)) : Promise.resolve(true)) });
  const gate = tarpit.gate(opts);
  for (const e of ["h@x.com", "h@x.com"]) await attempt(gate, e, "5.5.5.5", 400); // sayacı kur
  blocking = true;
  const pending = [];
  for (let i = 0; i < 2; i += 1) {
    const req = new EventEmitter(); req.body = { email: "h@x.com" }; req.ip = "5.5.5.5";
    pending.push(gate(req, fakeRes(), () => {}));
  }
  const over = await attempt(gate, "h@x.com", "5.5.5.5");
  assert.equal(over.res.statusCode, 429);
  assert.equal(over.res.body.code, "RATE_LIMITED");
  assert.ok(Number(over.res.headers["Retry-After"]) >= 1);
  assert.equal(over.passed, false);
  assert.equal(tarpit.snapshot().rejected, 1);
  resolvers.forEach((r) => r(true));
  await Promise.all(pending);
}

// Sınırlı bellek: maxKeys aşılınca en eski anahtar atılır.
{
  const { tarpit } = make();
  const gate = tarpit.gate(opts);
  for (let i = 0; i < 20; i += 1) await attempt(gate, `u${i}@x.com`, `9.9.9.${i}`, 400);
  assert.ok(tarpit.snapshot().trackedKeys <= 5);
}

// Taban: süre yalnız yapılandırmaya bağlı; hesap var/yok yolu aynı kod yolundan geçer.
{
  const { tarpit, slept } = make();
  const floor = tarpit.floor({ ipFrom: (r) => r.ip });
  for (const [email, status] of [["var@x.com", 200], ["yok@x.com", 200]]) {
    const req = new EventEmitter(); req.body = { email }; req.ip = "6.6.6.6";
    const res = fakeRes();
    floor(req, res, () => {});
    res.end();
  }
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(slept, [750, 750], "taban+jitter e-postadan bağımsız");
  assert.equal(floor.length, 3);
}

// IPv6 /64 ve gizlilik.
assert.equal(ipKey("2001:db8:1:2:aaaa:bbbb:cccc:dddd"), "2001:db8:1:2::/64");
assert.equal(ipKey("2001:db8::1"), "2001:db8:0:0::/64");
assert.equal(ipKey("::ffff:10.0.0.1"), "10.0.0.1");
assert.equal(ipKey("2001:db8:1:2::9"), ipKey("2001:db8:1:2:ffff::1"));
assert.ok(!identifierKey("Ali@Example.com").includes("ali"));
assert.equal(identifierKey(" ALI@example.com "), identifierKey("ali@example.com"));

// Gerçek HTTP: varsayılan zamanlayıcı bekleme gövde okunduktan sonra iptal olmamalı (req "close" tuzağı).
{
  const http = await import("node:http");
  const real = createTarpit({ baseMs: 60, capMs: 60, ipGrace: 0, logEveryMs: 0 });
  const gate = real.gate(opts);
  const server = http.createServer((req, res) => {
    req.body = { email: "real@x.com" }; req.ip = "7.7.7.7";
    res.status = (c) => { res.statusCode = c; return res; };
    res.set = (k, v) => res.setHeader(k, v);
    res.json = (b) => res.end(JSON.stringify(b));
    req.resume();
    gate(req, res, () => { res.statusCode = 400; res.end("{}"); });
  }).listen(0);
  const url = `http://127.0.0.1:${server.address().port}/`;
  await fetch(url).then((r) => r.text());
  const t0 = Date.now();
  const second = await fetch(url);
  await second.text();
  assert.equal(second.status, 400);
  assert.ok(Date.now() - t0 >= 50, "ikinci başarısız deneme gecikmeli yanıtlanmalı");
  server.close();
}

// Kablolama: kimlik uçlarının hepsi kapıdan geçiyor (kapı hız sınırlarının önünde).
import { readFileSync } from "node:fs";
const src = appSource;
for (const route of ["/login", "/verify-otp", "/login/mfa", "/reset-password", "/login/change-password", "/register", "/forgot-password", "/admin/unlock"]) {
  const line = src.split("\n").find((l) => l.startsWith(`router.post("${route}",`));
  assert.ok(line && /tarpit/.test(line), `${route} tarpit kapısından geçmeli`);
}
for (const route of ["/account/reauth", "/admin/reauth"]) {
  const at = src.indexOf(`"${route}",`);
  assert.ok(at > 0 && /tarpitUser/.test(src.slice(at, at + 200)), `${route} tarpit kapısından geçmeli`);
}

console.log("auth-tarpit smoke: ok");
