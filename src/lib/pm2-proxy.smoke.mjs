// Örnek Workspace pm2 vekili: yapılandırma yoksa 503 PM2_BRIDGE_UNAVAILABLE, doğrulama, zaman aşımı, sır sızdırmama. Veritabanısız.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  Pm2ProxyError, pm2BridgeConfig, validateProcessName, validateAction, validateLines,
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
for (const route of [
  'router.get("/admin/pm2/processes", internalModeOnly, admin.requireAdminUnlocked',
]) assert.ok(index.includes(route), route);
assert.match(index, /logAdmin\(req, "PM2_LOGS_READ"/);
ok("pm2 admin routes: internal-only, admin unlock, audited");
process.exit(0);
