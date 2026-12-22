import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { buildFailureDiagnosis } from "./build-failure-diagnosis.js";
import { runtimeFailureConfirmed } from "./runtime-failure-confirmation.js";
import { releaseEvidence } from "./release-evidence.js";
import { applicationIsRunning } from "./coolify.js";
import { CONTAINED_ERROR_RE } from "./abuse-signals/process-signatures.js";
import { createStableSyncGate } from "./monitor-sync-gate.js";
import { buildDriftReport } from "./coolify-drift-report.js";

const source = readFileSync(new URL("./deployments.js", import.meta.url), "utf8");
const syncSource = source.match(/export (async function syncStatus[\s\S]*?)\n\/\*\* Liste yenilemesi/)[1];
const NOW = Date.parse("2026-12-21T18:00:00Z");
const finishedLongAgo = "2026-12-20T10:00:00Z";
const base = { id: "d1", name: "site", status: "LIVE", last_deployed_at: finishedLongAgo, coolify_resource_kind: "APPLICATION", coolify_app_uuid: "app-1", service_status: "ACTIVE", last_error: null };

// Gerçek runtimeFailureConfirmed + sahte Redis: iki okuma arasında 60 sn geçer.
function harness(row, appStatus) {
  const store = new Map(); let clock = NOW; const writes = [];
  const redisClient = { get: async (k) => store.get(k) ?? null, set: async (k, v) => { store.set(k, v); }, del: async (k) => { store.delete(k); }, expire: async () => {} };
  const sync = runInNewContext(`(${syncSource})`, {
    mustNotRun: () => false, captureTerminalBuilds: () => Promise.resolve(0), engineShadow: () => Promise.resolve(null), CONTAINED_ERROR_RE,
    findDeployment: async () => ({ ...row }), buildFailureDiagnosis, releaseEvidence, redisClient,
    runtimeFailureConfirmed: (r, id, b, reason) => runtimeFailureConfirmed(r, id, b, reason, clock),
    coolify: { getResource: async () => ({ status: appStatus }), applicationIsRunning,
      listApplicationDeployments: async () => [{ status: "finished", deployment_uuid: "b1", finished_at: finishedLongAgo }] },
    syncApplicationMetadata: async () => {}, releaseBuildSlot: async () => {}, withUser: async (_u, fn) => fn(async () => []),
    setStatus: async (_u, _id, status) => { writes.push(status); return { ...row, status }; },
  });
  return { sync: () => sync("u", "d1"), writes, tick: (ms) => { clock += ms; } };
}

// 1) Geçici tek "exited" okuması çalışan projeyi STOPPED yapmaz; ikinci (60 sn sonra) okuma yapar.
{
  const h = harness(base, "exited:unhealthy");
  assert.equal((await h.sync()).status, "LIVE"); assert.deepEqual(h.writes, [], "tek okuma yazmaz");
  h.tick(30_000); await h.sync(); assert.deepEqual(h.writes, [], "60 sn dolmadan yazmaz");
  h.tick(31_000); await h.sync(); assert.deepEqual(h.writes, ["STOPPED"], "doğrulanmış exited STOPPED yapar");
}
// 2) Geçici exited, sonra running: aday temizlenir, STOPPED hiç yazılmaz.
{
  const h = harness(base, "exited"); await h.sync();
  const running = harness(base, "running:healthy"); await running.sync();
  assert.deepEqual(running.writes, ["LIVE"]);
}
// 3) Elle durdurulmuş / askıda / karantinada / kötüye kullanım: ilk okumada STOPPED (bilinçli durdurma).
for (const extra of [{ stopped_by_user_at: "2026-12-21T10:00:00Z" }, { service_status: "SUSPENDED" }, { quarantined_at: "2026-12-21T10:00:00Z" }, { last_error: "OPEN_PROXY_TUNNEL:x" }, { status: "STOPPED" }]) {
  const h = harness({ ...base, ...extra }, "exited:unhealthy");
  await h.sync(); assert.deepEqual(h.writes, ["STOPPED"], JSON.stringify(extra));
}

// 4) Yapışkan STOPPED onarımı: Coolify'da çalışıyorsa LIVE'a döner; çalışmıyorsa dokunulmaz; kapı 10 dk sınırlar.
const healSource = source.match(/(async function healStickyStopped[\s\S]*?)\nexport async function syncAllDeployments/)[1];
function healHarness(candidates, statuses) {
  const synced = []; let t = 0;
  const gate = createStableSyncGate({ now: () => t });
  const heal = runInNewContext(`(${healSource})`, {
    sql: async () => candidates, stableSyncGate: gate, console, STOPPED_HEAL_BATCH: 20,
    coolify: { applicationIsRunning },
    syncStatus: async (_u, id) => { synced.push(id); },
  });
  return { heal: () => heal(statuses, new Set()), synced, tick: (ms) => { t += ms; } };
}
{
  const rows = [{ user_id: "u", id: "a", coolify_app_uuid: "ua" }, { user_id: "u", id: "b", coolify_app_uuid: "ub" }];
  const h = healHarness(rows, new Map([["ua", "running:unknown"], ["ub", "exited:unhealthy"]]));
  assert.equal(await h.heal(), 1); assert.deepEqual(h.synced, ["a"], "yalnız Coolify'da çalışan senkronlanır, hiçbir şey başlatılmaz");
  await h.heal(); assert.deepEqual(h.synced, ["a"], "10 dk içinde tekrar denenmez");
  h.tick(10 * 60_000 + 1); await h.heal(); assert.deepEqual(h.synced, ["a", "a"]);
  assert.equal(await healHarness(rows, null).heal(), 0, "Coolify listesi yoksa tur atlanır");
}
// SQL adayı süzgeci: askıda/elle durdurulmuş/bağlı satırlar işlevde dışlanır (sözleşme testi).
const migration = readFileSync(new URL("../../db/261_coolify_drift.sql", import.meta.url), "utf8");
const heal = migration.match(/FUNCTION stopped_heal_candidates[\s\S]*?\$\$;/)[0];
for (const needle of ["stopped_by_user_at IS NULL", "NOT d.adopted", "quarantined_at IS NULL", "s.status <> 'SUSPENDED'", "updated_at < NOW() - INTERVAL '10 minutes'", "OPEN_PROXY_TUNNEL"]) assert.ok(heal.includes(needle), needle);
assert.ok(!/\b(UPDATE|INSERT|DELETE)\b/i.test(migration.replace(/--.*$/gm, "")), "kayma işlevleri salt okunur");

// 5) Kapı: LIVE satırda sağlayıcı exited ise atlama kaydı açılmaz (ikinci okuma bir sonraki turda gelir).
{
  const gate = createStableSyncGate({ now: () => 0 }); const row = { id: "x", status: "LIVE", coolify_app_uuid: "u", coolify_resource_kind: "APPLICATION" };
  const st = new Map([["u", "exited:unhealthy"]]); gate.record(row, st);
  assert.equal(gate.shouldSync(row, st), true);
}

// 6) Kayma raporu kategorileri.
{
  const rows = [
    { kind: "DEPLOYMENT", id: "1", name: "sticky", coolify_uuid: "c1", status: "STOPPED", service_status: "ACTIVE" },
    { kind: "DEPLOYMENT", id: "2", name: "user-stopped", coolify_uuid: "c2", status: "STOPPED", service_status: "ACTIVE", stopped_by_user_at: "x" },
    { kind: "DEPLOYMENT", id: "3", name: "fine", coolify_uuid: "c3", status: "LIVE", service_status: "ACTIVE" },
    { kind: "DEPLOYMENT", id: "4", name: "abuse", coolify_uuid: "gone1", status: "STOPPED", service_status: "SUSPENDED" },
    { kind: "DEPLOYMENT", id: "5", name: "ended", coolify_uuid: "gone2", status: "STOPPED", service_status: "TERMINATED" },
    { kind: "DATABASE", id: "6", name: "db", coolify_uuid: "gone3", status: "RUNNING" },
    { kind: "DEPLOYMENT", id: "7", name: "live-but-down", coolify_uuid: "c7", status: "LIVE", service_status: "ACTIVE" },
  ];
  const report = buildDriftReport({
    rows,
    applications: [{ uuid: "c1", status: "running:unknown" }, { uuid: "c2", status: "running:healthy" }, { uuid: "c3", status: "running:healthy" }, { uuid: "c7", status: "exited:unhealthy" }, { uuid: "x1", name: "platform-app", status: "running", environment_id: 1 }],
    databases: [{ uuid: "x2", name: "cust-pg", status: "running:healthy", environment_id: 2 }],
    services: [{ uuid: "x3", name: "mystery", environment_id: 99 }],
    projectNameByEnvId: new Map([["1", "DeployVera"], ["2", "customer-proj"]]),
  });
  assert.deepEqual(report.status_mismatch.map((m) => [m.id, m.heal_eligible]), [["1", true], ["2", false], ["7", false]]);
  assert.deepEqual([report.api_only.suspended, report.api_only.terminated, report.api_only.other].map((l) => l.map((x) => x.id)), [["4"], ["5"], ["6"]]);
  assert.deepEqual(report.coolify_only.platform.map((x) => x.uuid), ["x1"]);
  assert.deepEqual(report.coolify_only.customer.map((x) => x.uuid), ["x2"]);
  assert.deepEqual(report.coolify_only.unknown_project.map((x) => x.uuid), ["x3"]);
  assert.equal(report.summary.status_mismatch, 3);
  assert.ok(!JSON.stringify(report).match(/password|token|secret/i));
}
console.log("✓ coolify drift: transient exited confirmed, sticky STOPPED healed, drift report categories");
