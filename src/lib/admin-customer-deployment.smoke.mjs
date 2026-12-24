import { appSource } from "./app-source.test-helper.mjs";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { applicationIsRunning } from "./coolify.js";

const source = appSource;
const deployments = await readFile(new URL("./deployments.js", import.meta.url), "utf8");

assert.match(source, /router\.post\(\s*"\/admin\/users\/:id\/deployments",\s*admin\.requireAdminActionReauth/);
assert.match(source, /source: "public"/);
assert.match(source, /const deployment = await runDeploy\(user\.id, created\.id\)/);
assert.match(source, /router\.patch\(\s*"\/admin\/deployments\/:id\/source",\s*admin\.requireAdminActionReauth/);
assert.match(source, /updateAdminPublicDeploymentSource\(userId, req\.params\.id, req\.body\)/);
assert.match(source, /from: \{ repoUrl: before\.repo_url, branch: before\.branch \}/);
assert.match(source, /router\.get\("\/admin\/deployments\/:id\/build-settings", admin\.requireAdminRead/);
assert.match(source, /router\.patch\(\s*"\/admin\/deployments\/:id\/build-settings",\s*admin\.requireAdminActionReauth,\s*adminDeploymentMutationLimiter/);
assert.ok(source.indexOf("const adminDeploymentMutationLimiter") < source.indexOf('router.get("/admin/deployments/:id/build-settings"'));
assert.match(source, /getDeploymentBuildSettings\(userId, req\.params\.id\)/);
assert.match(source, /updateDeploymentBuildSettings\(userId, req\.params\.id, req\.body\)/);
assert.match(source, /DEPLOYMENT_BUILD_SETTINGS_UPDATE/);
assert.doesNotMatch(source, /DEPLOYMENT_BUILD_SETTINGS_UPDATE[\s\S]{0,500}(?:installCommand|buildCommand|startCommand)/);
assert.match(source, /"\/admin\/deployments\/:id\/source-migrations"/);
assert.match(source, /startAdminGiteaSourceMigration\(userId, req\.params\.id, req\.body\)/);
assert.match(source, /"\/admin\/deployments\/:id\/source-migration\/cutover"/);
assert.match(source, /completeAdminSourceMigration\(userId, req\.params\.id\)/);
assert.match(deployments, /const githubToGitea = provider === "GITHUB" && internalGiteaSource/);
assert.match(deployments, /Gitea geçişini başlatın/);
assert.doesNotMatch(deployments, /githubAppUuid: githubToGitea \? null : undefined/);
assert.match(deployments, /source_provider = \$\{provider\}/);
assert.match(deployments, /export async function startAdminGiteaSourceMigration/);
assert.match(deployments, /export async function completeAdminSourceMigration/);

// Coolify normal ve preview kaydını aynı anahtarla döndürür; yalnız normal
// kayıt kopyalanmalı, ikinci POST mevcut anahtar nedeniyle 409 döndürür.
const envCopySource = deployments.match(/(const envs = await coolify\.listEnvs\(deployment\.coolify_app_uuid\);[\s\S]*?)\n    const candidateApplication/)[1];
const copied = [];
await runInNewContext(`(async () => { ${envCopySource} })()`, {
  deployment: { coolify_app_uuid: "source" },
  candidateUuid: "candidate",
  DeployError: Error,
  coolify: {
    listEnvs: async () => [
      { key: "NIXPACKS_NODE_VERSION", value: "22", is_preview: false },
      { key: "NIXPACKS_NODE_VERSION", value: "20", is_preview: true },
    ],
    setEnv: async (uuid, key, value) => {
      assert.equal(copied.some(entry => entry.key === key), false, "duplicate environment POST");
      copied.push({ uuid, key, value });
    },
  },
});
assert.deepEqual(copied, [{ uuid: "candidate", key: "NIXPACKS_NODE_VERSION", value: "22" }]);

// Gerçek geçiş fonksiyonunu DB/Redis bağlantısı açmadan sahte sınırlarla çalıştır.
const migrationSource = deployments.match(/export (async function getAdminSourceMigration[\s\S]*?)\nexport async function completeAdminSourceMigration/)[1];
for (const [before, candidateStatus, expected] of [
  ["BUILDING", "running:healthy", "READY"],
  ["BUILDING", "running:unknown", "READY"],
  ["BUILDING", "running", "READY"],
  ["BUILDING", "running:unhealthy", "BUILDING"],
  ["READY", "exited", "BUILDING"],
  ["READY", "running:unhealthy", "BUILDING"],
  ["CUTTING_OVER", "running:healthy", "CUTTING_OVER"],
  ["COMPLETED", "exited", "COMPLETED"],
]) {
  const updates = [];
  let reads = 0;
  const migration = { id: "migration", candidate_app_uuid: "candidate", status: before, candidate_domains: [] };
  const getMigration = runInNewContext(`(${migrationSource})`, {
    sourceMigrationOpenStates: ["BUILDING", "READY", "CUTTING_OVER"],
    findSourceMigration: async () => migration,
    coolify: {
      applicationIsRunning,
      getApplication: async () => { reads++; return { status: candidateStatus }; },
    },
    withUser: async (_userId, query) => query((_strings, ...values) => { updates.push(values[0]); }),
  });
  const result = await getMigration("owner", "deployment");
  assert.equal(result.status, expected, `${before} / ${candidateStatus}`);
  assert.deepEqual(updates, before === expected ? [] : [expected]);
  assert.equal(reads, before === "COMPLETED" ? 0 : 1);
}

console.log("✓ admin customer deployment routes require reauth, stage Gitea migrations before cutover, and audit source changes");
