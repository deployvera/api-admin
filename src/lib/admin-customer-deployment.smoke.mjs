import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const deployments = await readFile(new URL("./deployments.js", import.meta.url), "utf8");

assert.match(source, /router\.post\(\s*"\/admin\/users\/:id\/deployments",\s*admin\.requireAdminActionReauth/);
assert.match(source, /source: "public"/);
assert.match(source, /const deployment = await runDeploy\(user\.id, created\.id\)/);
assert.match(source, /router\.patch\(\s*"\/admin\/deployments\/:id\/source",\s*admin\.requireAdminActionReauth/);
assert.match(source, /updateAdminPublicDeploymentSource\(userId, req\.params\.id, req\.body\)/);
assert.match(source, /from: \{ repoUrl: before\.repo_url, branch: before\.branch \}/);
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

console.log("✓ admin customer deployment routes require reauth, stage Gitea migrations before cutover, and audit source changes");
