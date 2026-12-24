// Örnek Workspace pm2 vekili: yapılandırma yoksa 503 PM2_BRIDGE_UNAVAILABLE, doğrulama, zaman aşımı, sır sızdırmama. Veritabanısız.
import { appSource } from "./app-source.test-helper.mjs";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  Pm2ProxyError, pm2BridgeConfig, validateProcessName, validateAction, validateLines,
  listPm2Processes, controlPm2Process, readPm2Logs, pm2ErrorResponse, pm2Hosts, listPm2Hosts, resolveHost, validateKind,
} from "./pm2-proxy.js";

const ok = (name) => console.log(`✓ ${name}`);
const codeOf = async (promise) => { try { await promise; } catch (error) { return `${error.status}:${error.code}`; } return null; };

assert.equal(pm2BridgeConfig({}), null);
assert.equal(pm2BridgeConfig({ PM2_BRIDGE_URL: "http://x:1" }), null);
assert.deepEqual(pm2BridgeConfig({ PM2_BRIDGE_URL: "http://x:1/", PM2_BRIDGE_TOKEN: "tok" }), { url: "http://x:1", token: "tok" });

// yapılandırılmamış
for (const call of [listPm2Processes({ env: {} }), controlPm2Process("api", "restart", { env: {} }), readPm2Logs("api", 10, { env: {} })]) {
  assert.equal(await codeOf(call), "503:PM2_BRIDGE_UNAVAILABLE");
}
let captured;
const res = { status(s) { captured = { s }; return this; }, json(b) { captured.b = b; return this; } };
pm2ErrorResponse(res, new Pm2ProxyError("PM2_BRIDGE_UNAVAILABLE", 503));
assert.deepEqual(captured, { s: 503, b: { status: "PM2_BRIDGE_UNAVAILABLE", code: "PM2_BRIDGE_UNAVAILABLE" } });
ok("unset bridge returns 503 PM2_BRIDGE_UNAVAILABLE");

// doğrulama (köprüye gitmeden)
for (const bad of ["", "-x", "a b", "a/b", "a;b", "../x"]) assert.throws(() => validateProcessName(bad), /PM2_INVALID_NAME/, bad);
assert.throws(() => validateAction("delete"), /PM2_INVALID_ACTION/);
for (const bad of ["0", "501", "x", 1.5]) assert.throws(() => validateLines(bad), /PM2_INVALID_LINES/);
assert.equal(validateLines(undefined), 200);
const env = { PM2_BRIDGE_URL: "http://172.17.0.1:9615", PM2_BRIDGE_TOKEN: "secret-token" };
assert.equal(await codeOf(controlPm2Process("a b", "restart", { env, fetchImpl: async () => { throw new Error("çağrılmamalı"); } })), "400:PM2_INVALID_NAME");
assert.equal(await codeOf(controlPm2Process("api", "kill", { env, fetchImpl: async () => { throw new Error("çağrılmamalı"); } })), "400:PM2_INVALID_ACTION");
ok("name/action/lines validated before any bridge call");

// başarılı yol, hata eşleme, jeton başlığı, zaman aşımı sinyali
const seen = [];
const fetchImpl = (status, body) => async (url, options) => { seen.push({ url, options }); return { status, ok: status < 400, json: async () => body }; };
assert.deepEqual(await listPm2Processes({ env, fetchImpl: fetchImpl(200, [{ name: "api" }]) }), [{ name: "api", kind: "pm2" }]);
assert.equal(seen[0].url, "http://172.17.0.1:9615/processes");
assert.equal(seen[0].options.headers.Authorization, "Bearer secret-token");
assert.ok(seen[0].options.signal, "5 sn zaman aşımı sinyali");
assert.deepEqual(await controlPm2Process("api", "reload", { env, fetchImpl: fetchImpl(200, { ok: true }) }), { ok: true });
assert.equal(seen[1].url, "http://172.17.0.1:9615/processes/api/reload");
assert.equal(seen[1].options.method, "POST");
await readPm2Logs("api", 50, { env, fetchImpl: fetchImpl(200, { out: [], err: [] }) });
assert.equal(seen[2].url, "http://172.17.0.1:9615/processes/api/logs?lines=50");
assert.equal(await codeOf(controlPm2Process("ghost", "stop", { env, fetchImpl: fetchImpl(404, {}) })), "404:PM2_PROCESS_NOT_FOUND");
assert.equal(await codeOf(controlPm2Process("x", "stop", { env, fetchImpl: fetchImpl(403, {}) })), "403:PM2_PROCESS_NOT_ALLOWED");
assert.equal(await codeOf(listPm2Processes({ env, fetchImpl: fetchImpl(500, {}) })), "503:PM2_BRIDGE_UNAVAILABLE");
assert.equal(await codeOf(listPm2Processes({ env, fetchImpl: fetchImpl(401, {}) })), "503:PM2_BRIDGE_UNAVAILABLE");
assert.equal(await codeOf(listPm2Processes({ env, fetchImpl: async () => { throw new Error("ECONNREFUSED 172.17.0.1"); } })), "503:PM2_BRIDGE_UNAVAILABLE");
captured = null;
pm2ErrorResponse(res, new Error("ECONNREFUSED 172.17.0.1 secret-token"));
assert.ok(!JSON.stringify(captured).includes("secret-token") && !JSON.stringify(captured).includes("172.17"));
ok("bridge errors map to stable codes without leaking address or token");

// uç bağlantıları
const index = appSource;
for (const route of [
  'router.get("/admin/pm2/hosts", internalModeOnly, admin.requireAdminUnlocked',
  'router.get("/admin/pm2/processes", internalModeOnly, admin.requireAdminUnlocked',
  'router.post("/admin/pm2/processes/:name/:action", internalModeOnly, admin.requireAdminActionReauth',
  'router.get("/admin/pm2/processes/:name/logs", internalModeOnly, admin.requireAdminReadWindow(admin.requireAdminRead)',
]) assert.ok(index.includes(route), route);
assert.match(index, /logAdmin\(req, "PM2_PROCESS_CONTROL"[\s\S]{0,300}detail: \{ host: host\.id, kind, action[\s\S]{0,200}controlPm2Process\(req\.params\.name/);
assert.match(index, /logAdmin\(req, "PM2_LOGS_READ"/);
ok("pm2 admin routes: internal-only, admin unlock, audited");

// ---- çok makineli yapılandırma ----
const bridges = JSON.stringify([
  { id: "Local", name: "Ana makine", url: "http://172.17.0.1:9615", token: "tok-local" },
  { id: "line2", name: "Hat 2", url: "http://192.168.10.60:9615/", token: "tok-two" },
  { id: "win1", name: "Windows PC", url: "http://192.168.10.70:9615", token: "tok-win" },
  { id: "local", name: "yinelenen", url: "http://x:1", token: "t" },
  { id: "bad id", name: "x", url: "http://x:1", token: "t" },
  { id: "creds", name: "x", url: "http://u:p@x:1", token: "t" },
  { id: "notoken", name: "x", url: "http://x:1", token: "" },
]);
const multi = { PM2_BRIDGES: bridges };
assert.deepEqual(pm2Hosts(multi).map((h) => h.id), ["local", "line2", "win1"]);
assert.equal(pm2Hosts(multi)[1].url, "http://192.168.10.60:9615");
assert.deepEqual(pm2Hosts({ PM2_BRIDGES: "bozuk json" }), []);
assert.deepEqual(pm2Hosts({ PM2_BRIDGES: "{}" }), []);
// PM2_BRIDGES varsa tek köprü ortamı yok sayılır; yoksa "local" olarak geri düşer
assert.deepEqual(pm2Hosts({ ...multi, PM2_BRIDGE_URL: "http://old:1", PM2_BRIDGE_TOKEN: "o" }).map((h) => h.id), ["local", "line2", "win1"]);
assert.deepEqual(pm2Hosts({ PM2_BRIDGE_URL: "http://old:1", PM2_BRIDGE_TOKEN: "o" }), [{ id: "local", name: "local", url: "http://old:1", token: "o" }]);
assert.equal(resolveHost(undefined, multi).id, "local");
assert.equal(resolveHost("WIN1", multi).id, "win1");
assert.throws(() => resolveHost("nope", multi), /PM2_INVALID_HOST/);
assert.throws(() => resolveHost("", {}), /PM2_BRIDGE_UNAVAILABLE/);
assert.equal(validateKind(undefined), "pm2");
assert.equal(validateKind("winsvc"), "winsvc");
assert.throws(() => validateKind("docker"), /PM2_INVALID_KIND/);
ok("PM2_BRIDGES parsed, validated, falls back to single-bridge env as local");

// host parametresi doğru köprüye ve jetona gider; kind winsvc sorgusu eklenir
const hits = [];
const router = async (url, options) => {
  hits.push({ url, auth: options.headers.Authorization, method: options.method });
  return { status: 200, ok: true, json: async () => (url.endsWith("/processes") ? [{ name: "a", status: "online" }, { kind: "winsvc", name: "S", status: "Running" }] : { ok: true }) };
};
const listed = await listPm2Processes({ env: multi, host: "line2", fetchImpl: router });
assert.deepEqual(listed.map((i) => i.kind), ["pm2", "winsvc"]);
assert.equal(hits[0].url, "http://192.168.10.60:9615/processes");
assert.equal(hits[0].auth, "Bearer tok-two");
await controlPm2Process("Internal Svc", "restart", { env: multi, host: "win1", kind: "winsvc", fetchImpl: router });
assert.equal(hits[1].url, "http://192.168.10.70:9615/processes/Internal%20Svc/restart?kind=winsvc");
assert.equal(hits[1].auth, "Bearer tok-win");
await readPm2Logs("Internal Svc", undefined, { env: multi, host: "win1", kind: "winsvc", fetchImpl: router });
assert.equal(hits[2].url, "http://192.168.10.70:9615/processes/Internal%20Svc/logs?kind=winsvc");
await controlPm2Process("api", "restart", { env: multi, fetchImpl: router });
assert.equal(hits[3].url, "http://172.17.0.1:9615/processes/api/restart");
assert.equal(await codeOf(controlPm2Process("api", "restart", { env: multi, host: "ghost", fetchImpl: router })), "400:PM2_INVALID_HOST");
assert.equal(await codeOf(controlPm2Process("api", "reload", { env: multi, host: "win1", kind: "winsvc", fetchImpl: router })), "400:PM2_INVALID_ACTION");
assert.equal(await codeOf(controlPm2Process("a;b", "stop", { env: multi, host: "win1", kind: "winsvc", fetchImpl: router })), "400:PM2_INVALID_NAME");
assert.equal(await codeOf(controlPm2Process("api", "stop", { env: multi, kind: "docker", fetchImpl: router })), "400:PM2_INVALID_KIND");
assert.equal(hits.length, 4, "geçersiz istekler köprüye gitmez");
const status = (code, body = {}) => async () => ({ status: code, ok: code < 400, json: async () => body });
assert.equal(await codeOf(controlPm2Process("api", "stop", { env: multi, fetchImpl: status(403, { error: "SOURCE_NOT_ALLOWED" }) })), "503:PM2_BRIDGE_UNAVAILABLE");
assert.equal(await codeOf(controlPm2Process("api", "stop", { env: multi, fetchImpl: status(403, { error: "NOT_ALLOWED" }) })), "403:PM2_PROCESS_NOT_ALLOWED");
assert.equal(await codeOf(controlPm2Process("api", "stop", { env: multi, fetchImpl: status(502, { error: "WINSVC_FAILED" }) })), "502:PM2_ACTION_FAILED");
ok("host param routes to the right bridge/token; kind and names validated before any call");

// makine listesi: biri ulaşılamaz, diğerleri etkilenmez; adres/jeton sızmaz
const infoFetch = async (url) => {
  if (url.startsWith("http://172.17.0.1")) return { status: 404, ok: false, json: async () => ({}) }; // eski köprü
  if (url.startsWith("http://192.168.10.60")) throw new Error("ETIMEDOUT 192.168.10.60 tok-two");
  return { status: 200, ok: true, json: async () => ({ kinds: ["pm2", "winsvc", "bogus"] }) };
};
const hostsList = await listPm2Hosts({ env: multi, fetchImpl: infoFetch });
assert.deepEqual(hostsList, [
  { id: "local", name: "Ana makine", kinds: ["pm2"], reachable: true },
  { id: "line2", name: "Hat 2", kinds: [], reachable: false },
  { id: "win1", name: "Windows PC", kinds: ["pm2", "winsvc"], reachable: true },
]);
const hostsText = JSON.stringify(hostsList);
for (const secret of ["tok-", "172.17", "192.168", "http"]) assert.ok(!hostsText.includes(secret), secret);
assert.deepEqual(await listPm2Hosts({ env: {} }), []);
assert.deepEqual((await listPm2Hosts({ env: multi, fetchImpl: status(401) })).map((h) => h.reachable), [false, false, false]);
ok("hosts list: per-host reachability, no tokens or URLs, one dead host does not break the rest");
process.exit(0);
