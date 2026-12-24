import { appSource } from "./app-source.test-helper.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { holdPushIfStopped } from "./user-stop.js";

// Webhook: yalnız durdurulmuş uygulamada push tutulur (SQL fonksiyonu FOUND döner).
const calls = [];
const fakeDb = (held) => async (strings, ...values) => { calls.push({ text: strings.join("?"), values }); return [{ held }]; };
assert.equal(await holdPushIfStopped("app-uuid", "a".repeat(40), { db: fakeDb(true) }), true);
assert.equal(await holdPushIfStopped("app-uuid", undefined, { db: fakeDb(false) }), false);
assert.match(calls[0].text, /hold_push_for_stopped_deployment\(\?, \?\)/);
assert.deepEqual(calls[1].values, ["app-uuid", ""]);

// Uyarı atlama davranışı deployment-runtime.smoke.mjs'te syncStatus üzerinden sınanır.


const deployments = readFileSync(new URL("./deployments.js", import.meta.url), "utf8");
const index = appSource;

// Her müşteri push yolu tutma kontrolünden geçer; doğrudan PUSH tetiklemesi yalnız yardımcıda (ve altyapı hedeflerinde).
const directPush = (deployments + "\n" + index).split("\n").filter((line) => /triggerDeploy|triggerCoolifyDeploy/.test(line) && /source: "PUSH"/.test(line));
assert.deepEqual(directPush.map((line) => line.trim()), [
  'return coolify.triggerDeploy(uuid, { source: "PUSH", branch });',
  'const queued = await triggerCoolifyDeploy(infrastructureTarget, { source: "PUSH", branch: push.branch });',
  'const queued = await triggerCoolifyDeploy(target.uuid, { source: "PUSH", branch: target.branch });',
]);
assert.equal((deployments.match(/await queuePushBuild\(/g) || []).length, 3, "GitHub, Gitea, kurtarma");
assert.equal((index.match(/await queuePushBuild\(/g) || []).length, 1, "GitLab");

// syncStatus: bayrak kontrolü başarısız derleme dalından, exited kontrolü unhealthy dalından önce.
const sync = deployments.slice(deployments.indexOf("export async function syncStatus"));
assert.ok(sync.indexOf("deployment.stopped_by_user_at && !coolify.applicationIsRunning(app)") < sync.indexOf('build === "failed"'));
assert.ok(sync.indexOf('runtime === "exited"') > 0 && sync.indexOf('runtime === "exited"') < sync.indexOf('health === "unhealthy"'));

// Müşteri, yönetici ve mobil yönetici durdurma rotaları bayrağı koyar.
assert.equal((index.match(/controlDeployment\(.*\{ byUser: true \}\);/g) || []).length, 3);
// Bayrak: STOPPED dışındaki her durum (Başlat → QUEUED, Yayınla, geri alma, LIVE) kaldırır.
for (const column of ["stopped_by_user_at", "pending_commit", "pending_commit_at"]) {
  assert.match(deployments, new RegExp(`${column} = CASE WHEN \\$\\{status !== "STOPPED"\\} THEN NULL ELSE ${column} END`));
}

console.log("PASS: elle durdurma push tutar, sağlık uyarısı üretmez, Başlat/Yayınla bayrağı kaldırır");
