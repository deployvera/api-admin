// Erişim haritası: IP sınıflaması, istek adı -> proje eşlemesi, özet birleştirme, servis, SQL/migration yapısı. Veritabanısız.
import { appSource } from "./app-source.test-helper.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  classifyIp, loadNetworks, normalizeHostName, buildHostIndex, projectForHost, buildSummary, buildConnections,
  rangeWindow, retentionDays, topIpList, usersByIpMap, parseCidr,
} from "./access-map.js";
import { makeAccessMap, AccessError, sqlRunner } from "./access-map-service.js";

const ok = (name) => console.log(`✓ ${name}`);

// ---- IP sınıflaması
const defaults = loadNetworks({});
const label = (ip, nets = defaults) => classifyIp(ip, nets).label;
assert.equal(label("192.168.10.47"), "Şirket LAN");
assert.equal(label("192.168.51.12"), "VPN");
assert.equal(label("192.168.1.5"), "İç ağ");
assert.equal(label("10.20.30.40"), "İç ağ");
assert.equal(label("172.17.0.1"), "İç ağ");
assert.equal(label("172.32.0.1"), "İnternet");
assert.equal(label("8.8.8.8"), "İnternet");
assert.equal(label("::ffff:192.168.10.9"), "Şirket LAN");
assert.equal(label("fd00::1"), "İç ağ");
assert.equal(label("2606:4700::1"), "İnternet");
assert.equal(label("bozuk"), "İnternet");
assert.equal(classifyIp("8.8.8.8", defaults).internal, false);
assert.equal(classifyIp("10.0.0.1", defaults).internal, true);
// yapılandırma
const custom = loadNetworks({ ACCESS_NETWORKS: JSON.stringify([{ cidr: "10.10.0.0/16", label: "Fabrika" }, { cidr: "bozuk", label: "x" }, { cidr: "192.168.10.0/24", label: "Şirket LAN" }]) });
assert.equal(classifyIp("10.10.4.4", custom).label, "Fabrika");
assert.equal(classifyIp("10.10.4.4", custom).zone, "custom:fabrika");
assert.equal(classifyIp("192.168.10.4", custom).zone, "lan");
assert.equal(classifyIp("192.168.51.4", custom).label, "İç ağ", "yapılandırmada olmayan VPN aralığı özel aralığa düşer");
assert.deepEqual(loadNetworks({ ACCESS_NETWORKS: "{bozuk" }).rules.map((r) => r.label), ["Şirket LAN", "VPN"]);
assert.deepEqual(loadNetworks({ ACCESS_NETWORKS: "[]" }).rules.map((r) => r.label), ["Şirket LAN", "VPN"]);
assert.equal(parseCidr("10.0.0.0/33"), null); assert.equal(parseCidr("10.0.0.0/8/1"), null); assert.ok(parseCidr("fe80::/10"));
ok("IP classification: defaults, RFC1918, IPv6, ACCESS_NETWORKS override");

// ---- istek adı -> proje
assert.equal(normalizeHostName("https://App.Workspace.local:8443/path?q=1"), "app.workspace.local");
assert.equal(normalizeHostName("erp.app.acme.example."), "erp.app.acme.example");
assert.equal(normalizeHostName("a b"), ""); assert.equal(normalizeHostName(null), "");
const index = buildHostIndex([
  { id: "p1", name: "ERP", kind: "APPLICATION", domain: "https://erp.workspace.local", public_domain: "erp.app.acme.example", owner_email: "a@acme.example" },
  { id: "p2", name: "n8n", kind: "SERVICE", domain: "http://n8n.workspace.local,https://flows.workspace.local", custom_domain: null, adopted: true },
  { id: "p3", name: "Boş", domain: null },
  { name: "idsiz", domain: "x.local" },
]);
assert.equal(projectForHost(index, "ERP.workspace.local").id, "p1");
assert.equal(projectForHost(index, "erp.app.acme.example").id, "p1");
assert.equal(projectForHost(index, "flows.workspace.local").id, "p2");
assert.equal(projectForHost(index, "bilinmeyen.local"), null);
assert.equal(index.projects.has("p3"), false);
assert.deepEqual(index.projects.get("p1").hosts, ["erp.workspace.local", "erp.app.acme.example"]);
ok("host -> deployment mapping (domain, custom, public; scheme/port stripped; unknown -> null)");

// ---- özet
const t = (iso) => new Date(iso);
const rows = [
  { bucket: t("2026-12-02T10:00:00Z"), request_host: "erp.workspace.local", client_ip: "192.168.10.50", status_class: "2xx", ua_family: "browser", requests: 80, dur_ms_sum: 8000, last_seen: t("2026-12-02T10:40:00Z") },
  { bucket: t("2026-12-02T10:00:00Z"), request_host: "erp.workspace.local", client_ip: "8.8.8.8", status_class: "4xx", ua_family: "bot", requests: 10, dur_ms_sum: 100, last_seen: t("2026-12-02T10:10:00Z") },
  { bucket: t("2026-12-02T11:00:00Z"), request_host: "n8n.workspace.local", client_ip: "192.168.51.7", status_class: "2xx", ua_family: "curl", requests: 10, dur_ms_sum: 500, last_seen: t("2026-12-02T11:30:00Z") },
  { bucket: t("2026-12-02T11:00:00Z"), request_host: "bilinmeyen.local", client_ip: "10.1.1.1", status_class: "5xx", ua_family: "other", requests: 0, dur_ms_sum: 0, last_seen: t("2026-12-02T11:00:00Z") },
  { bucket: t("2026-12-02T11:00:00Z"), request_host: "bilinmeyen.local", client_ip: "10.1.1.1", status_class: "5xx", ua_family: "other", requests: 5, dur_ms_sum: 50, last_seen: t("2026-12-02T11:05:00Z") },
];
const users = usersByIpMap([{ ip: "192.168.10.50", email: "ali@acme.example", name: "Ali", last_seen_at: t("2026-12-02T09:00:00Z") }]);
const summary = buildSummary(rows, { index, networks: defaults, country: (ip) => (ip === "8.8.8.8" ? "US" : null), usersByIp: users });
assert.equal(summary.empty, false);
assert.deepEqual(summary.totals, { requests: 105, uniqueIps: 4, internalRequests: 95, externalRequests: 10, internalPct: 90.5, externalPct: 9.5, avgDurationMs: 82 });
assert.deepEqual(summary.zones.map((z) => [z.zone, z.requests]).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])), [["lan", 80], ["internet", 10], ["vpn", 10], ["internal", 5]]);
assert.deepEqual(summary.countries, [{ code: "US", requests: 10, uniqueIps: 1 }]);
assert.deepEqual(summary.projects.map((p) => [p.name, p.requests, p.uniqueIps]), [["ERP", 90, 2], ["n8n", 10, 1], ["Diğer", 5, 1]]);
assert.equal(summary.projects[2].id, null);
assert.equal(summary.ips[0].ip, "192.168.10.50"); assert.equal(summary.ips[0].users[0].email, "ali@acme.example");
assert.equal(summary.ips[0].lastSeen, "2026-12-02T10:40:00.000Z");
assert.deepEqual(summary.statusClasses.map((s) => [s.key, s.requests]), [["2xx", 90], ["4xx", 10], ["5xx", 5]]);
assert.equal(summary.series.length, 2);
assert.deepEqual(summary.series[0], { ts: "2026-12-02T10:00:00.000Z", requests: 90, internal: 80, external: 10 });
assert.ok(summary.flows.some((f) => f.source === "internet:US" && f.projectName === "ERP" && f.requests === 10));
assert.ok(summary.flows.some((f) => f.source === "lan" && f.projectId === "p1" && f.requests === 80));
assert.deepEqual(topIpList(rows, 2), ["192.168.10.50", "8.8.8.8"]);
const single = buildSummary(rows, { index, networks: defaults, restrictProject: "p2" });
assert.equal(single.totals.requests, 10);
const empty = buildSummary([], {});
assert.equal(empty.empty, true); assert.equal(empty.totals.requests, 0); assert.equal(empty.totals.internalPct, 0); assert.deepEqual(empty.projects, []);
ok("summary aggregation: totals, zones, projects incl. 'Diğer', top IPs with probable users, series, flows, empty");

// ---- bağlantılar
const conns = buildConnections([
  { host_id: "h43", name: "mqtt-db", kind: "pm2", remote_ip: "192.168.10.50", local_port: 1883, samples: 4, first_seen: t("2026-12-02T09:00:00Z"), last_seen: t("2026-12-02T10:00:00Z") },
  { host_id: "h43", name: "mqtt-db", kind: "pm2", remote_ip: "192.168.10.50", local_port: 9000, samples: 1, first_seen: t("2026-12-02T08:00:00Z"), last_seen: t("2026-12-02T09:59:00Z") },
  { host_id: "h2", name: "Internal-Gateway", kind: "winsvc", remote_ip: "8.8.4.4", local_port: 8080, samples: 2, first_seen: t("2026-12-02T09:50:00Z"), last_seen: t("2026-12-02T09:59:30Z") },
], { hostNames: new Map([["h43", "Debian Pi"]]), country: () => "DE", usersByIp: users, now: t("2026-12-02T10:01:00Z").getTime() });
assert.deepEqual(conns.map((h) => h.name), ["h2", "Debian Pi"]);
const mqtt = conns[1].services[0].remotes[0];
assert.equal(conns[1].services[0].uniqueIps, 1);
assert.deepEqual([mqtt.samples, mqtt.ports, mqtt.firstSeen, mqtt.connectedNow], [5, [1883, 9000], "2026-12-02T08:00:00.000Z", true]);
assert.equal(conns[0].services[0].remotes[0].country, "DE");
ok("connections: per host and service, unique remote IPs, zone, connected-now");

// ---- aralık / saklama
const w = rangeWindow("7d", Date.parse("2026-12-02T00:00:00Z"));
assert.deepEqual([w.range, w.bucket, w.since.toISOString()], ["7d", "hour", "2026-11-25T00:00:00.000Z"]);
assert.equal(rangeWindow("30d").bucket, "day"); assert.equal(rangeWindow("zzz").range, "24h");
assert.equal(retentionDays({}), 30); assert.equal(retentionDays({ ACCESS_RETENTION_DAYS: "7" }), 7); assert.equal(retentionDays({ ACCESS_RETENTION_DAYS: "0" }), 30);

// ---- servis (sahte veri erişimi)
const calls = [];
const run = {
  deploymentHosts: async () => [{ id: "p1", name: "ERP", domain: "erp.workspace.local" }],
  rollup: async (since, bucket, hosts) => { calls.push(["rollup", bucket, hosts]); return hosts ? rows.slice(0, 2) : rows; },
  topPaths: async () => [{ request_host: "erp.workspace.local", path: "/api", requests: "7" }],
  probableUsers: async (ips) => { calls.push(["users", ips.length]); return [{ ip: "192.168.10.50", email: "ali@acme.example", name: "Ali", last_seen_at: t("2026-12-02T09:00:00Z") }]; },
  connectionRollup: async () => [],
};
const service = makeAccessMap({ run, geo: { available: () => false, country: () => null }, now: () => Date.parse("2026-12-02T12:00:00Z") });
const s = await service.summary("24h");
assert.equal(s.range, "24h"); assert.equal(s.geoAvailable, false); assert.equal(s.projects[0].name, "ERP");
const pr = await service.project("p1", "30d");
assert.deepEqual(calls.find((c) => c[0] === "rollup" && c[2]), ["rollup", "day", ["erp.workspace.local"]]);
assert.equal(pr.project.name, "ERP"); assert.deepEqual(pr.topPaths, [{ host: "erp.workspace.local", path: "/api", requests: 7 }]);
await assert.rejects(service.project("yok", "24h"), (e) => e instanceof AccessError && e.status === 404);
assert.deepEqual((await service.connections("24h")).hosts, []);
// tablo boşken (köprü yapılandırılmamış) her uç boş ama geçerli yanıt verir
const emptyService = makeAccessMap({ run: { ...run, rollup: async () => [], connectionRollup: async () => [], deploymentHosts: async () => [] }, geo: { available: () => false, country: () => null } });
assert.equal((await emptyService.summary("7d")).empty, true);
ok("service: summary / project / connections, 404 for unknown project, empty tables stay valid");

// ---- SQL sarmalayıcı: parametreler fonksiyonlara iletilir (kırılgan dizgi birleştirme yok)
const seen = [];
const fakeSql = Object.assign((strings, ...values) => { seen.push([strings.join("?"), values]); return Promise.resolve([]); }, { array: (v) => ({ array: v }) });
const runner = sqlRunner(fakeSql);
await runner.rollup(new Date(0), "hour", ["a.local"]); await runner.rollup(new Date(0), "day", null);
assert.match(seen[0][0], /access_rollup\(\?, \?, \?::text\[\]\)/);
assert.deepEqual(seen[0][1][2], { array: ["a.local"] }); assert.equal(seen[1][1][2], null);
ok("sql runner passes bound parameters to the access_* functions");

// ---- migration yapısı: yalnız sunucu fonksiyonları, doğrudan tablo yetkisi yok, geri alma belgeli
const sqlText = fs.readFileSync(new URL("../../db/214_internal_access_map.sql", import.meta.url), "utf8");
const code = sqlText.split("\n").filter((l) => !l.trimStart().startsWith("--")).join("\n");
for (const table of ["access_minutes", "access_paths", "connection_samples"]) {
  assert.match(code, new RegExp(`CREATE TABLE IF NOT EXISTS ${table}`));
}
assert.match(code, /PRIMARY KEY \(ts, host_id, request_host, client_ip, status_class, ua_family\)/);
assert.match(code, /REVOKE ALL ON %I FROM hosting_app/);
const fnCount = (code.match(/CREATE OR REPLACE FUNCTION access_/g) || []).length;
assert.equal(fnCount, 9);
assert.equal((code.match(/RAISE EXCEPTION 'ACCESS_SERVER_ONLY'/g) || []).length, fnCount, "her fonksiyon kullanıcı bağlamında reddeder");
assert.equal((code.match(/GRANT EXECUTE ON FUNCTION access_/g) || []).length, fnCount);
assert.ok(!/\b(DROP|TRUNCATE)\b/i.test(code));
assert.match(sqlText, /Geri almak:/);
ok("migration 214 shape: server-only definer functions, no direct table grants");

// ---- yönetici uçları index.js'te: Internal'ya özel + yönetici kapısı
const index_js = appSource;
for (const route of ['"/admin/access/summary"', '"/admin/access/project/:deploymentId"', '"/admin/access/connections"']) {
  assert.match(index_js, new RegExp(`router\\.get\\(${route.replace(/[/:]/g, "\\$&")}, internalModeOnly, admin\\.requireAdminUnlocked`));
}
assert.match(index_js, /scheduleAccessPoller\(\{\s*enabled: internalMode\(\)/);
ok("routes are internalModeOnly + requireAdminUnlocked; poller only starts in INTERNAL_MODE");
