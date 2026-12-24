// Askıdaki hesabın kaynakları: kayıtlı duruma değil Coolify'daki gerçek duruma göre durdurulur.
import { appSource } from "./app-source.test-helper.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import { sweepSuspendedAccountResources, isRunningStatus } from "./suspended-resource-sweeper.js";
import { suspendServicesForUser } from "./user-suspension.js";

for (const s of ["running:healthy", "running:unhealthy", "restarting:unknown", "degraded:unhealthy", "starting"]) assert.ok(isRunningStatus(s), s);
for (const s of ["exited", "exited:unhealthy", "stopped", "", null, undefined]) assert.equal(isRunningStatus(s), false, String(s));

const quiet = { warn() {}, error() {} };
const rows = [
  // Kayıt FAILED ama konteyner yeniden başlıyor.
  { account_id: "a", owner_id: "a", resource_kind: "APPLICATION", resource_id: "d1", coolify_uuid: "app1", recorded_status: "FAILED" },
  // Zaten askıdaki hizmetin çalışan veritabanı.
  { account_id: "a", owner_id: "a", resource_kind: "DATABASE", resource_id: "m1", coolify_uuid: "db1", recorded_status: "RUNNING" },
  // Compose servisi kayıtta STOPPED, Coolify'da çalışıyor.
  { account_id: "a", owner_id: "a", resource_kind: "SERVICE", resource_id: "d2", coolify_uuid: "svc1", recorded_status: "STOPPED" },
  { account_id: "a", owner_id: "a", resource_kind: "APPLICATION", resource_id: "d3", coolify_uuid: "app-stopped", recorded_status: "STOPPED" },
  { account_id: "a", owner_id: "a", resource_kind: "APPLICATION", resource_id: "d4", coolify_uuid: "gone", recorded_status: "LIVE" },
  { account_id: "a", owner_id: "a", resource_kind: "DATABASE", resource_id: "m2", coolify_uuid: "db-broken", recorded_status: "RUNNING" },
];
const status = { app1: "restarting:unknown", db1: "running:healthy", svc1: "running:healthy", "app-stopped": "exited", "db-broken": "running:healthy" };
const stopped = [], marked = [];
const result = await sweepSuspendedAccountResources({ userId: "a" }, {
  list: async (userId) => { assert.equal(userId, "a"); return rows; },
  getResource: async (kind, uuid) => { if (uuid === "gone") throw Object.assign(new Error("nf"), { status: 404 }); return { status: status[uuid] }; },
  stopResource: async (kind, uuid) => { if (uuid === "db-broken") throw new Error("coolify 500"); stopped.push(`${kind}:${uuid}`); },
  markStopped: async (row) => marked.push(row.resource_id),
  logger: quiet,
});
assert.deepEqual(stopped, ["APPLICATION:app1", "DATABASE:db1", "SERVICE:svc1"]);
assert.deepEqual(marked, ["d1", "m1", "d2"]);
assert.equal(result.checked, 6);
assert.equal(result.running, 4);
assert.equal(result.stopped, 3);
assert.deepEqual(result.failed.map((f) => f.id), ["m2"]);

// Motordaki veritabanı Coolify listesinde yoktur; ayrı listeden durdurulur ve biri hata verince diğerleri sürer.
{
  const engineRow = (id) => ({ account_id: "a", owner_id: "a", resource_kind: "DATABASE", resource_id: id, engine_workload_id: `dv-${id}` });
  const marks = [];
  const r = await sweepSuspendedAccountResources({ userId: "a" }, {
    list: async () => [], listEngineDatabases: async () => ["bad", "run", "off"].map(engineRow), markStopped: async (row) => marks.push(row.resource_id), logger: quiet,
    stopEngineDatabase: async (row) => { if (row.resource_id === "bad") throw new Error("ENGINE_TIMEOUT"); return row.resource_id === "run"; },
  });
  assert.deepEqual([r.checked, r.stopped, r.failed.map((f) => f.id), marks], [3, 1, ["bad"], ["run"]]);
}

// Coolify'a ulaşılamazsa sayılır, tur devam eder.
const r2 = await sweepSuspendedAccountResources({}, {
  list: async () => rows.slice(0, 2), getResource: async () => { throw new Error("timeout"); },
  stopResource: async () => assert.fail("çalıştığı bilinmeyen kaynak durdurulmaz"), markStopped: async () => {}, logger: quiet,
});
assert.equal(r2.unavailable, 2);

// Hesap askıya alınınca süpürme hemen çalışır (ACTIVE hizmet olmasa da).
let swept = null;
await suspendServicesForUser("u1", "SUSPENDED", {
  listServices: async () => [], setServiceStatus: async () => {}, stopDeployments: async () => {}, stopDatabases: async () => {},
  sweepAccount: async (id) => { swept = id; return { failed: [] }; }, logger: quiet,
});
assert.equal(swept, "u1");
// Hesap açılırken süpürme çalışmaz.
swept = null;
await suspendServicesForUser("u1", "ACTIVE", { listServices: async () => [], sweepAccount: async (id) => { swept = id; } });
assert.equal(swept, null);

// Bağlantılar: admin askıya alma rotası, otomatik karantina ve periyodik tur.
const index = appSource;
assert.match(index, /sweepAccount: \(userId\) => sweepSuspendedAccountResources\(\{ userId \}\)/);
assert.match(index, /scheduleSuspendedResourceSweep\(\);/);
const containment = fs.readFileSync(new URL("./deployment-risk-containment.js", import.meta.url), "utf8");
assert.match(containment, /sweepSuspendedAccountResources\(\{ userId \}\)/);
const migration = fs.readFileSync(new URL("../../db/188_suspended_account_resources.sql", import.meta.url), "utf8");
assert.match(migration, /managed_databases/);
assert.match(migration, /COALESCE\(u\.role, 'user'\) <> 'admin'/);

console.log("suspended-resource-sweeper smoke ok");
