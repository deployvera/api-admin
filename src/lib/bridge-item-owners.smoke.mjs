// Internal: pm2/winsvc sahipliği. Sahip olmayan 404, toplu atama, yönetici listesinde sahip, ulaşılamayan makine "unknown", etkinlik kaydı. Veritabanısız.
import { appSource } from "./app-source.test-helper.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { makeBridgeItemOwners } from "./bridge-item-owners.js";
import { activityAction, activityTarget, requestPath } from "./activity-classification.js";

const ok = (name) => console.log(`✓ ${name}`);
const codeOf = async (promise) => { try { await promise; } catch (error) { return `${error.status}:${error.code}`; } return null; };

const ALICE = "11111111-1111-1111-1111-111111111111";
const BOB = "22222222-2222-2222-2222-222222222222";
const ADMIN = "33333333-3333-3333-3333-333333333333";
const GONE = "44444444-4444-4444-4444-444444444444";

const ITEMS = {
  workspace: [
    { kind: "pm2", name: "api", status: "online", cpu: 1, memoryBytes: 10, uptimeMs: 5, restarts: 0 },
    { kind: "pm2", name: "worker", status: "stopped" },
    { kind: "winsvc", name: "InternalBridge", displayName: "Internal Bridge", status: "Running" },
  ],
  uzak: [],
};

function harness({ unreachable = [] } = {}) {
  const owners = []; // { host_id, kind, name, user_id }
  const calls = { control: [], logs: [], list: [], rpc: [] };
  const sql = async (strings, ...values) => {
    const text = strings.join("?");
    if (text.includes("auth_user_role")) return [{ role: values[0] === GONE ? null : "user" }];
    if (text.includes("admin_list_bridge_item_owners")) {
      return owners.filter((o) => o.host_id === values[0]).map((o) => ({ ...o, user_name: o.user_id === ALICE ? "Alice" : "Bob", user_email: `${o.user_id === ALICE ? "alice" : "bob"}@acme.example` }));
    }
    if (text.includes("admin_set_bridge_item_owner")) {
      const [host, kind, name, user, by] = values;
      calls.rpc.push({ fn: "set", host, kind, name, user, by });
      const index = owners.findIndex((o) => o.host_id === host && o.kind === kind && o.name === name);
      if (index >= 0) owners.splice(index, 1);
      if (user) owners.push({ host_id: host, kind, name, user_id: user });
      return [{ admin_set_bridge_item_owner: 1 }];
    }
    if (text.includes("admin_bulk_set_bridge_item_owners")) {
      const [host, kind, names, user, by] = values;
      calls.rpc.push({ fn: "bulk", host, kind, names, user, by });
      for (const name of names) {
        const index = owners.findIndex((o) => o.host_id === host && o.kind === kind && o.name === name);
        if (index >= 0) owners.splice(index, 1);
        owners.push({ host_id: host, kind, name, user_id: user });
      }
      return [{ count: names.length }];
    }
    throw new Error(`beklenmeyen sorgu: ${text}`);
  };
  sql.array = (items) => items;
  const withUser = async (userId, fn) => fn(async (strings, ...values) => {
    const text = strings.join("?");
    if (!text.includes("bridge_item_owners")) throw new Error(`beklenmeyen kullanıcı sorgusu: ${text}`);
    // RLS: yalnız kendi satırları
    const mine = owners.filter((o) => o.user_id === userId);
    if (text.includes("WHERE host_id")) {
      const [host, kind, name] = values;
      return mine.filter((o) => o.host_id === host && o.kind === kind && o.name === name);
    }
    return mine.slice().sort((a, b) => `${a.host_id}${a.kind}${a.name}`.localeCompare(`${b.host_id}${b.kind}${b.name}`));
  });
  const hostCfg = { workspace: { id: "workspace", name: "Workspace" }, uzak: { id: "uzak", name: "Uzak" } };
  const pm2 = {
    resolveHost: (id) => {
      const found = hostCfg[String(id ?? "workspace").toLowerCase()];
      if (!found) { const e = new Error("PM2_INVALID_HOST"); e.status = 400; e.code = "PM2_INVALID_HOST"; throw e; }
      return found;
    },
    listHosts: async () => [
      { id: "workspace", name: "Workspace", kinds: ["pm2", "winsvc"], reachable: !unreachable.includes("workspace") },
      { id: "uzak", name: "Uzak", kinds: ["pm2"], reachable: !unreachable.includes("uzak") },
    ],
    list: async ({ host }) => {
      calls.list.push(host);
      if (unreachable.includes(host)) { const e = new Error("x"); e.status = 503; e.code = "PM2_BRIDGE_UNAVAILABLE"; throw e; }
      return ITEMS[host];
    },
    control: async (name, action, options) => { calls.control.push({ name, action, ...options }); return { ok: true }; },
    logs: async (name, lines, options) => { calls.logs.push({ name, lines, ...options }); return { out: ["x"], err: [] }; },
  };
  return { service: makeBridgeItemOwners({ sql, withUser, pm2 }), owners, calls };
}

// atama + yönetici listesinde sahip
{
  const { service, owners, calls } = harness();
  const result = await service.assign({ host: "workspace", kind: "pm2", name: "api", userId: ALICE, adminId: ADMIN });
  assert.deepEqual(result, { host: "workspace", kind: "pm2", name: "api", owner: { id: ALICE } });
  assert.deepEqual(calls.rpc[0], { fn: "set", host: "workspace", kind: "pm2", name: "api", user: ALICE, by: ADMIN });
  const list = await service.adminList("workspace");
  const api = list.processes.find((p) => p.name === "api");
  assert.deepEqual(api.owner, { id: ALICE, name: "Alice", email: "alice@acme.example" });
  assert.equal(list.processes.find((p) => p.name === "worker").owner, null);
  // tek sahip: yeniden atama sahibi değiştirir
  await service.assign({ host: "workspace", kind: "pm2", name: "api", userId: BOB, adminId: ADMIN });
  assert.equal(owners.filter((o) => o.name === "api").length, 1);
  assert.equal(owners[0].user_id, BOB);
  // temizleme
  const cleared = await service.assign({ host: "workspace", kind: "pm2", name: "api", userId: null, adminId: ADMIN });
  assert.equal(cleared.owner, null);
  assert.equal(owners.length, 0);
  ok("assign / reassign / clear; admin list includes owner");
}

// doğrulamalar
{
  const { service, calls } = harness();
  assert.equal(await codeOf(service.assign({ host: "yok", kind: "pm2", name: "api", userId: ALICE, adminId: ADMIN })), "400:PM2_INVALID_HOST");
  assert.equal(await codeOf(service.assign({ kind: "pm2", name: "api", userId: ALICE, adminId: ADMIN })), "400:PM2_INVALID_HOST");
  assert.equal(await codeOf(service.assign({ host: "workspace", kind: "foo", name: "api", userId: ALICE, adminId: ADMIN })), "400:PM2_INVALID_KIND");
  assert.equal(await codeOf(service.assign({ host: "uzak", kind: "winsvc", name: "InternalBridge", userId: ALICE, adminId: ADMIN })), "400:PM2_INVALID_KIND", "makinenin köprüsü winsvc sunmuyor");
  assert.equal(await codeOf(service.assign({ host: "workspace", kind: "pm2", name: "a b;", userId: ALICE, adminId: ADMIN })), "400:PM2_INVALID_NAME");
  assert.equal(await codeOf(service.assign({ host: "workspace", kind: "pm2", name: "api", userId: GONE, adminId: ADMIN })), "400:USER_NOT_ACTIVE", "etkin olmayan kullanıcı");
  assert.equal(await codeOf(service.assign({ host: "workspace", kind: "pm2", name: "api", userId: "x", adminId: ADMIN })), "400:USER_NOT_ACTIVE");
  assert.equal(await codeOf(service.assign({ host: "workspace", kind: "pm2", name: "ghost", userId: ALICE, adminId: ADMIN })), "404:PM2_PROCESS_NOT_FOUND");
  assert.equal(calls.rpc.length, 0, "hiçbir geçersiz istek yazmaz");
  ok("host/kind/name/user validation");
}

// toplu atama
{
  const { service, owners, calls } = harness();
  const result = await service.assignAll({ host: "workspace", kind: "pm2", userId: ALICE, adminId: ADMIN });
  assert.deepEqual({ count: result.count, names: result.names }, { count: 2, names: ["api", "worker"] });
  assert.deepEqual(calls.rpc[0].names, ["api", "worker"]);
  assert.equal(owners.every((o) => o.kind === "pm2"), true, "yalnız istenen tür");
  const win = await service.assignAll({ host: "workspace", kind: "winsvc", userId: BOB, adminId: ADMIN });
  assert.equal(win.count, 1);
  assert.equal((await service.assignAll({ host: "uzak", kind: "pm2", userId: BOB, adminId: ADMIN })).count, 0, "boş makine");
  assert.equal(await codeOf(service.assignAll({ host: "workspace", kind: "pm2", userId: GONE, adminId: ADMIN })), "400:USER_NOT_ACTIVE");
  assert.equal(await codeOf(service.assignAll({ host: "workspace", userId: ALICE, adminId: ADMIN })), "400:PM2_INVALID_KIND");
  ok("bulk assign");
}

// kullanıcı: yalnız kendi öğeleri, sahip olmayan 404
{
  const { service, calls } = harness();
  await service.assign({ host: "workspace", kind: "pm2", name: "api", userId: ALICE, adminId: ADMIN });
  await service.assign({ host: "workspace", kind: "winsvc", name: "InternalBridge", userId: ALICE, adminId: ADMIN });
  const aliceList = await service.userList(ALICE);
  assert.equal(aliceList.hosts.length, 1);
  assert.deepEqual(aliceList.hosts[0].items.map((i) => `${i.kind}:${i.name}:${i.status}`), ["pm2:api:online", "winsvc:InternalBridge:Running"]);
  assert.deepEqual((await service.userList(BOB)).hosts, [], "başkasının öğesi görünmez");

  assert.deepEqual(await service.userAction(ALICE, { host: "workspace", kind: "pm2", name: "api", action: "restart" }), { ok: true });
  assert.deepEqual(calls.control[0], { name: "api", action: "restart", host: "workspace", kind: "pm2" });
  assert.equal(await codeOf(service.userAction(BOB, { host: "workspace", kind: "pm2", name: "api", action: "restart" })), "404:HOST_SERVICE_NOT_FOUND");
  assert.equal(await codeOf(service.userAction(BOB, { host: "workspace", kind: "pm2", name: "worker", action: "stop" })), "404:HOST_SERVICE_NOT_FOUND", "kimsenin olmayan öğe de 404");
  assert.equal(await codeOf(service.userAction(ALICE, { host: "workspace", kind: "pm2", name: "worker", action: "stop" })), "404:HOST_SERVICE_NOT_FOUND", "Alice'in olmayan öğesi");
  assert.equal(await codeOf(service.userAction(ALICE, { host: "workspace", kind: "winsvc", name: "InternalBridge", action: "reload" })), "400:PM2_INVALID_ACTION", "reload yalnız pm2");
  assert.equal(await codeOf(service.userAction(ALICE, { host: "workspace", kind: "pm2", name: "api", action: "delete" })), "400:PM2_INVALID_ACTION");
  assert.equal(await codeOf(service.userAction(ALICE, { host: "workspace", kind: "pm2", name: "api;x", action: "stop" })), "400:PM2_INVALID_NAME");
  assert.equal(calls.control.length, 1, "reddedilen eylem köprüye ulaşmaz");
  await service.userAction(ALICE, { host: "workspace", kind: "pm2", name: "api", action: "reload" });
  assert.equal(calls.control[1].action, "reload");

  assert.deepEqual(await service.userLogs(ALICE, { host: "workspace", kind: "winsvc", name: "InternalBridge" }), { out: ["x"], err: [] });
  assert.equal(await codeOf(service.userLogs(BOB, { host: "workspace", kind: "winsvc", name: "InternalBridge" })), "404:HOST_SERVICE_NOT_FOUND");
  assert.equal(calls.logs.length, 1);
  ok("user list/action/logs enforce ownership (404 for non-owner)");
}

// ulaşılamayan makine: "unknown", hata değil
{
  const h = harness({ unreachable: ["workspace"] });
  // sahipliği doğrudan tohumla (köprü kapalıyken atama yapılamaz)
  h.owners.push({ host_id: "workspace", kind: "pm2", name: "api", user_id: ALICE });
  const list = await h.service.userList(ALICE);
  assert.equal(list.hosts[0].reachable, false);
  assert.deepEqual(list.hosts[0].items, [{ kind: "pm2", name: "api", status: "unknown" }]);
  assert.equal(await codeOf(h.service.assign({ host: "workspace", kind: "pm2", name: "api", userId: BOB, adminId: ADMIN })), "503:PM2_BRIDGE_UNAVAILABLE");
  ok("unreachable host lists items as unknown");
}

// etkinlik (denetim) kaydı sınıflandırması + uçlar internalModeOnly/auth/limiter ile bağlı
{
  const req = { method: "POST", originalUrl: "/api/my/host-services/action", params: {}, activityTarget: { type: "host_service", id: "workspace/pm2/api/restart" } };
  assert.equal(activityAction(requestPath(req)), "HOST_SERVICE_ACTION");
  assert.deepEqual(activityTarget(req), { type: "host_service", id: "workspace/pm2/api/restart" });
  const index = appSource;
  assert.match(index, /router\.post\("\/my\/host-services\/action", internalModeOnly, requireAuth, hostServiceActionLimiter/);
  assert.match(index, /router\.get\("\/my\/host-services", internalModeOnly, requireAuth/);
  assert.match(index, /router\.get\("\/my\/host-services\/logs", internalModeOnly, requireAuth/);
  assert.match(index, /router\.put\("\/admin\/pm2\/owner", internalModeOnly, admin\.requireAdminUnlocked/);
  assert.match(index, /router\.post\("\/admin\/pm2\/owner\/bulk", internalModeOnly, admin\.requireAdminUnlocked/);
  assert.match(index, /"PM2_OWNER_ASSIGN"/);
  assert.match(index, /"PM2_OWNER_ASSIGN_BULK"/);
  assert.match(index, /req\.activityAction = "HOST_SERVICE_ACTION"/);
  ok("audit classification and route guards");
}

// migration
{
  const sqlText = readFileSync(new URL("../../db/213_bridge_item_owners.sql", import.meta.url), "utf8");
  assert.match(sqlText, /PRIMARY KEY \(host_id, kind, name\)/);
  assert.match(sqlText, /CHECK \(kind IN \('pm2', 'winsvc'\)\)/);
  assert.match(sqlText, /ENABLE ROW LEVEL SECURITY/);
  assert.equal((sqlText.match(/RAISE EXCEPTION 'ADMIN_SERVER_ONLY'/g) ?? []).length, 3);
  assert.ok(!/GRANT (INSERT|UPDATE|DELETE)/i.test(sqlText), "hosting_app tabloya yalnız okuyabilir");
  ok("migration 213 shape");
}
