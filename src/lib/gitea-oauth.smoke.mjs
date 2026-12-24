import { appSource } from "./app-source.test-helper.mjs";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { generateDeployKey } from "./gitlab-crypto.js";
import { runInNewContext } from "node:vm";

const source = await readFile(new URL("./gitea-oauth.js", import.meta.url), "utf8");
const routes = appSource;
const deployments = await readFile(new URL("./deployments.js", import.meta.url), "utf8");
const migration = await readFile(new URL("../../db/095_gitea_oauth_connections.sql", import.meta.url), "utf8");
const refreshMigration = await readFile(new URL("../../db/104_gitea_oauth_refresh_tokens.sql", import.meta.url), "utf8");
const webhookMigration = await readFile(new URL("../../db/102_gitea_push_mode_or_allowlist.sql", import.meta.url), "utf8");
assert.match(source, /GETDEL.*gitea:oauth/);
assert.match(source, /read:user read:repository write:repository/);
assert.match(source, /supportsGranularScopes/);
assert.match(source, /connectWithPersonalToken/);
assert.match(source, /request\("\/user", token\)/);
assert.match(source, /personalTokenAvailable: Boolean\(ORIGIN\)/);
assert.match(source, /encrypt\(accessToken, "gitea_connections\.access_token"\)/);
assert.match(source, /grant_type: "refresh_token"/);
assert.match(source, /encrypt\(refreshToken, "gitea_connections\.refresh_token"\)/);
assert.match(source, /access_token_expires_at/);
assert.match(refreshMigration, /ADD COLUMN IF NOT EXISTS refresh_token TEXT/);
assert.match(source, /assertRepositoryAccess/);
assert.match(source, /permissions\.admin/);
assert.match(source, /export async function addPushWebhook/);
assert.match(source, /events: \["push"\]/);
assert.match(source, /config: \{ url: DEPLOY_WEBHOOK_URL, content_type: "json", secret: pushWebhookSecret\(Number\(repo\.id\)\) \}/);
assert.match(source, /export const autoDeployConfigured/);
assert.match(source, /DEPLOY_WEBHOOK_SECRET\)\) return false/);
assert.match(routes, /router\.post\("\/gitea\/connect", requireAuth, requireGiteaConnector, requirePrivilegedAccountUnlock, giteaConnectLimiter/);
assert.match(routes, /router\.post\("\/gitea\/token", requireAuth, requireGiteaConnector, giteaConnectLimiter, reqBody\(\["token"\]\)/);
assert.match(routes, /router\.get\("\/gitea\/repositories", requireAuth, requireGiteaConnector,/);
assert.match(routes, /router\.delete\("\/gitea", requireAuth, requirePrivilegedAccountUnlock, requireAccountReauth,/);
const scopeSource = routes.match(/const ACCOUNT_REAUTH_PATH = (.*);/)[1];
const allowedScope = runInNewContext(scopeSource);
for (const provider of ["github", "gitlab", "gitea"]) assert.equal(allowedScope.test(`/${provider}`), true);
for (const path of ["/gitea/token", "/gitea/other", "/gitea?x=1", "/gitea-other"]) assert.equal(allowedScope.test(path), false);
assert.match(routes, /const connectorAllowed = giteaOAuth\.isConfigured\(\) && await internalGiteaConnectorAllowed\(req.user.id\)/);
assert.match(routes, /if \(!giteaOAuth\.isConfigured\(\)\)/);
assert.match(routes, /if \(!sessionUserId \|\| !giteaOAuth\.isConfigured\(\)\)/);
assert.match(deployments, /export async function internalGiteaConnectorAllowed\(userId\) \{\s*return internalGiteaAllowed\(userId\);/);
assert.match(deployments, /async function internalGiteaAllowed\(userId\) \{\s*if \(internalMode\(\)\) return true;/);
assert.match(deployments, /gitea_push_deployment_targets_v2\(\$\{repoUrl\}, \$\{branch\}, \$\{internalMode\(\)\}\)/);
// Legacy migration keeps auto-deploy only when a webhook was installed, and re-enabling reinstalls it.
assert.match(deployments, /const webhookId = deployment\.auto_deploy === true\s*\?\s*await createGiteaPushWebhook\(/);
assert.match(deployments, /source_webhook_id = \$\{webhookId\}, auto_deploy = \$\{webhookId !== null\}/);
assert.match(deployments, /if \(provider === "GITEA" && enabled\) \{\s*\/\/[^\n]*\s*const webhookId = await refreshGiteaPushWebhook\(userId, deployment\);/);
assert.doesNotMatch(deployments, /GITEA_AUTODEPLOY_UNSUPPORTED", "Bu Gitea dağıtımında/);
assert.match(webhookMigration, /p_internal_mode IS TRUE OR internal_gitea_user_allowed\(d\.user_id\)/);
assert.doesNotMatch(routes, /router\.(?:post|get)\("\/gitea\/(?:connect|repositories)", requireAuth, requirePrivilegedAccountUnlock/);
assert.match(routes, /mfaSetupRequired: !internalMode\(\) && !state\.enabled/);
assert.match(routes, /if \(!internalMode\(\)\) await mfa\.verify\(req\.admin\.id, req\.body\.code\)/);
assert.match(migration, /gitea_connections_self/);
assert.match(migration, /'GITEA'/);

const key = generateDeployKey();
assert.match(key.privateKey, /BEGIN PRIVATE KEY/);
assert.match(key.publicKey, /^ssh-ed25519 /);
assert.ok(Buffer.from(key.publicKey.split(" ")[1], "base64").length >= 40);

assert.match(source, /export async function updatePushWebhook/);
assert.match(source, /method: "PATCH"/);
assert.match(source, /allowLegacyAccess === true && await legacyOAuthAllowed\(userId\)/);
const accessSource = source.match(/(async function legacyOAuthAllowed[\s\S]*?\n})/)[1];
for (const [mode, allowed, expected] of [[true,false,true],[false,true,true],[false,false,false]]) {
  let queries = 0;
  const allowedFor = runInNewContext(`(${accessSource})`, {
    internalMode: () => mode,
    sql: async (_strings, userId) => { assert.equal(userId,'user'); queries++; return [{allowed}]; },
  });
  assert.equal(await allowedFor('user'),expected);
  assert.equal(queries,mode ? 0 : 1);
}
assert.match(source, /if \(granularScopes\) url\.searchParams\.set\("scope"/);
assert.match(routes, /startOAuth\(req\.user\.id, req\.body\?\.allowLegacyAccess === true\)/);
assert.match(deployments, /refreshGiteaPushWebhook\(userId, deployment\)/);
// Bulgu 14: yönetici hesabı için /gitea/connect ve DELETE /gitea de yönetim kilidi ister (GitHub/GitLab ile aynı).
assert.match(routes, /router\.post\("\/gitea\/connect", requireAuth, requireGiteaConnector, requirePrivilegedAccountUnlock,/);
assert.match(routes, /router\.delete\("\/gitea", requireAuth, requirePrivilegedAccountUnlock, requireAccountReauth,/);
console.log("✓ Gitea OAuth state, per-user encrypted credentials, granular scopes and per-repository webhook secret checks");

let allowed=false;
const guardSource=source.match(/async function assertConnectorAllowed[\s\S]*?\n}/)[0];
const connectorGuard=runInNewContext(`(${guardSource})`,{legacyOAuthAllowed:async()=>allowed,GiteaOAuthError:class extends Error{}});
await assert.rejects(connectorGuard('fixture'),/INTERNAL_GIT_ACCESS_FORBIDDEN/);allowed=true;await connectorGuard('fixture');
for(const signature of ['export async function startOAuth(userId, allowLegacyAccess = false)', 'async function validToken(userId)', 'export async function connectWithPersonalToken(userId, rawToken)'])assert.ok(source.includes(signature+' {\n  await assertConnectorAllowed(userId);'));
assert.match(source,/await assertConnectorAllowed\(userId\);\n  const tokens = await exchange/);
