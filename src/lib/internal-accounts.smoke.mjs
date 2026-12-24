// Örnek Workspace geçici hesaplar: doğrulama, süre, erişim kapısı, süre dolum işi ve uç bağlantıları. Veritabanısız.
import { appSource } from "./app-source.test-helper.mjs";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  InternalAccountError, normalizeUsername, normalizeRole, resolveCreateExpiry, resolvePatch, generateTemporaryPassword,
  accountStatus, serializeAccount, syntheticEmail, makeInternalAccountService, makeAccessGate, stopExpiredInternalAccounts,
} from "./internal-accounts.js";

const ok = (name) => console.log(`✓ ${name}`);
const DAY = 86_400_000;
const NOW = new Date("2026-12-02T10:00:00Z");
const code = (fn) => { try { fn(); } catch (error) { return error.code; } return null; };
const codeAsync = async (promise) => { try { await promise; } catch (error) { return error.code; } return null; };

// kullanıcı adı
assert.equal(normalizeUsername("  Ali.Veli_1-x "), "ali.veli_1-x");
for (const bad of ["ab", "a".repeat(33), "ali veli", "ali@x", "ğüş", "", null]) assert.equal(code(() => normalizeUsername(bad)), "INVALID_USERNAME", String(bad));
assert.equal(syntheticEmail("ali"), "ali@users.invalid");
ok("username validation");

// süre
assert.equal(resolveCreateExpiry({}, NOW), null, "süre boşsa hesap süresiz");
assert.equal(resolveCreateExpiry({ expiresAt: "" }, NOW), null);
assert.equal(resolveCreateExpiry({ durationDays: 1 }, NOW).getTime(), NOW.getTime() + DAY);
assert.equal(resolveCreateExpiry({ durationDays: 365 }, NOW).getTime(), NOW.getTime() + 365 * DAY);
for (const bad of [0, 366, 1.5, "x", -3]) assert.equal(code(() => resolveCreateExpiry({ durationDays: bad }, NOW)), "INVALID_EXPIRY", String(bad));
assert.equal(code(() => resolveCreateExpiry({ durationDays: 3, expiresAt: "2026-12-10T00:00:00Z" }, NOW)), "INVALID_EXPIRY", "ikisi birden");
assert.equal(code(() => resolveCreateExpiry({ expiresAt: "2026-12-01T00:00:00Z" }, NOW)), "INVALID_EXPIRY", "geçmiş");
assert.equal(code(() => resolveCreateExpiry({ expiresAt: "yarin" }, NOW)), "INVALID_EXPIRY");
assert.equal(resolveCreateExpiry({ expiresAt: "2026-12-10T00:00:00Z" }, NOW).toISOString(), "2026-12-10T00:00:00.000Z");
// PATCH
assert.equal(resolvePatch({ extendDays: 5 }, "2026-12-10T10:00:00Z", NOW).expiresAt.getTime(), new Date("2026-12-10T10:00:00Z").getTime() + 5 * DAY);
assert.equal(resolvePatch({ extendDays: 5 }, "2026-11-01T00:00:00Z", NOW).expiresAt.getTime(), NOW.getTime() + 5 * DAY, "dolmuş hesap şimdiden uzar");
assert.deepEqual(resolvePatch({ disabled: true }, null, NOW), { setExpiry: false, expiresAt: null, setDisabled: true, disabled: true, setRole: false, role: null });
assert.deepEqual(resolvePatch({ expiresAt: null }, "2026-12-10T10:00:00Z", NOW), { setExpiry: true, expiresAt: null, setDisabled: false, disabled: false, setRole: false, role: null }, "null = süresiz");
assert.deepEqual(resolvePatch({ role: "admin" }, null, NOW), { setExpiry: false, expiresAt: null, setDisabled: false, disabled: false, setRole: true, role: "admin" });
assert.equal(code(() => resolvePatch({ role: "root" }, null, NOW)), "INVALID_ROLE");
assert.equal(code(() => resolvePatch({ role: "admin", disabled: true }, null, NOW)), "INVALID_EXPIRY", "tek seferde tek değişiklik");
assert.equal(code(() => normalizeRole("superuser")), "INVALID_ROLE");
assert.equal(normalizeRole(undefined), "user");
assert.equal(code(() => resolvePatch({}, null, NOW)), "INVALID_EXPIRY");
assert.equal(code(() => resolvePatch({ extendDays: 1, disabled: false }, null, NOW)), "INVALID_EXPIRY");
assert.equal(code(() => resolvePatch({ disabled: "yes" }, null, NOW)), "INVALID_EXPIRY");
assert.equal(code(() => resolvePatch({ extendDays: 400 }, null, NOW)), "INVALID_EXPIRY");
ok("expiry resolution");

// parola
const passwords = new Set(Array.from({ length: 50 }, () => generateTemporaryPassword()));
assert.equal(passwords.size, 50);
for (const password of passwords) {
  assert.ok(password.length >= 14);
  assert.doesNotMatch(password, /[0O1lI]/, "karışabilecek karakter yok");
  assert.match(password, /[A-Z]/); assert.match(password, /[a-z]/); assert.match(password, /[0-9]/);
}
ok("temporary password is strong and random");

// durum
assert.equal(accountStatus({ expiresAt: new Date(NOW - 1), disabled: false }, NOW), "EXPIRED");
assert.equal(accountStatus({ expiresAt: new Date(NOW - 1), disabled: true }, NOW), "DISABLED");
assert.equal(accountStatus({ expiresAt: new Date(+NOW + DAY), disabled: false }, NOW), "ACTIVE");
const row = { id: "u1", username: "ali", email: "ali@users.invalid", name: "Ali", account_expires_at: new Date(+NOW + DAY), account_disabled: false, created_at: NOW, last_login_at: null, project_count: "2" };
assert.deepEqual(serializeAccount(row, NOW), {
  id: "u1", username: "ali", email: "ali@users.invalid", name: "Ali", role: "user", passwordPending: false, expiresAt: new Date(+NOW + DAY).toISOString(),
  status: "ACTIVE", createdAt: NOW.toISOString(), lastLoginAt: null, projectCount: 2,
});
ok("account status and serialization");

// servis (sahte sql)
function fakeSql({ failInsert } = {}) {
  const calls = [];
  const sql = async (strings, ...values) => {
    const text = strings.join("?");
    calls.push({ text, values });
    if (text.includes("auth_email_for_username")) return [{ email: values[0] === "taken" ? "taken@users.invalid" : null }];
    if (text.includes("admin_internal_account_row")) return [row];
    if (text.includes("admin_create_internal_account")) {
      if (failInsert) throw Object.assign(new Error("dup"), failInsert);
      return [{ admin_create_internal_account: "u1" }];
    }
    if (text.includes("admin_update_internal_account")) return [{ admin_update_internal_account: values[0] !== "missing" }];
    if (text.includes("admin_reset_internal_account_password")) return [{ admin_reset_internal_account_password: true }];
    throw new Error(`beklenmeyen sorgu: ${text}`);
  };
  sql.calls = calls;
  return sql;
}
const changes = [];
const service = (sql) => makeInternalAccountService({ sql, hashPassword: async (p) => `hash:${p.length}`, afterAccessChange: async (...a) => { changes.push(a); }, now: () => NOW });

{
  const sql = fakeSql();
  const created = await service(sql).create("admin1", { username: "Ali", name: "Ali Veli" });
  assert.equal(created.temporaryPassword.length, 16);
  assert.equal(created.account.username, "ali");
  const insert = sql.calls.find((c) => c.text.includes("admin_create_internal_account"));
  assert.equal(insert.values[3], "ali@users.invalid", "e-posta yoksa sentetik adres");
  assert.equal(insert.values[4], "hash:16", "yalnız özet yazılır");
  assert.equal(insert.values[5], null, "süre verilmezse süresiz");
  assert.equal(insert.values[6], "user", "varsayılan rol");
  assert.ok(!JSON.stringify(sql.calls).includes(created.temporaryPassword), "düz parola sorguya girmez");
  const withEmail = fakeSql();
  await service(withEmail).create("admin1", { username: "veli", name: "V", email: "Veli@acme.example", durationDays: 7, role: "admin" });
  assert.equal(withEmail.calls.find((c) => c.text.includes("admin_create_internal_account")).values[6], "admin");
  assert.equal(withEmail.calls.find((c) => c.text.includes("admin_create_internal_account")).values[3], "veli@acme.example");
}
assert.equal(await codeAsync(service(fakeSql()).create("a", { username: "x", name: "N" })), "INVALID_USERNAME");
assert.equal(await codeAsync(service(fakeSql()).create("a", { username: "xyz", name: "" })), "INVALID_NAME");
assert.equal(await codeAsync(service(fakeSql()).create("a", { username: "xyz", name: "N", email: "yok" })), "INVALID_EMAIL");
assert.equal(await codeAsync(service(fakeSql()).create("a", { username: "xyz", name: "N", email: "a@users.invalid" })), "INVALID_EMAIL");
assert.equal(await codeAsync(service(fakeSql()).create("a", { username: "xyz", name: "N", durationDays: 999 })), "INVALID_EXPIRY");
assert.equal(await codeAsync(service(fakeSql()).create("a", { username: "xyz", name: "N", role: "root" })), "INVALID_ROLE");
assert.equal(await codeAsync(service(fakeSql()).create("a", { username: "taken", name: "N" })), "USERNAME_TAKEN", "ön denetim");
assert.equal(await codeAsync(service(fakeSql({ failInsert: { code: "23505", constraint_name: "users_username_unique" } })).create("a", { username: "xyz", name: "N" })), "USERNAME_TAKEN");
assert.equal(await codeAsync(service(fakeSql({ failInsert: { code: "23505", constraint_name: "users_email_key" } })).create("a", { username: "xyz", name: "N" })), "EMAIL_TAKEN");
{
  const updated = await service(fakeSql()).update("u1", { extendDays: 3 });
  assert.equal(updated.account.id, "u1");
  assert.deepEqual(changes.at(-1), ["u1", { revokeSessions: false }]);
  await service(fakeSql()).update("u1", { disabled: true });
  assert.deepEqual(changes.at(-1), ["u1", { revokeSessions: true }], "devre dışı bırakınca oturumlar düşer");
  const roleChange = await service(fakeSql()).update("u1", { role: "admin" });
  assert.deepEqual(changes.at(-1), ["u1", { revokeSessions: true }], "rol değişince oturumlar düşer");
  assert.equal(roleChange.previous.role, "user");
  assert.equal(await codeAsync(service(fakeSql()).update("u1", { disabled: true }, { actorId: "u1" })), "SELF_CHANGE_FORBIDDEN", "yönetici kendini değiştiremez");
  assert.equal(await codeAsync(service(fakeSql()).resetPassword("u1", { actorId: "u1" })), "SELF_CHANGE_FORBIDDEN");
  const reset = await service(fakeSql()).resetPassword("u1");
  assert.equal(reset.temporaryPassword.length, 16);
  assert.deepEqual(changes.at(-1), ["u1", { revokeSessions: true }]);
  const empty = makeInternalAccountService({ sql: async () => [], hashPassword: async () => "h" });
  assert.equal(await codeAsync(empty.update("nope", { extendDays: 1 })), "ACCOUNT_NOT_FOUND");
  assert.equal(await codeAsync(empty.resetPassword("nope")), "ACCOUNT_NOT_FOUND");
}
ok("account service validation and error codes");

// erişim kapısı
{
  let nowMs = NOW.getTime();
  const store = new Map();
  const redis = { get: async (k) => store.get(k) ?? null, set: async (k, v) => { store.set(k, v); }, del: async (k) => { store.delete(k); } };
  let reads = 0;
  let state = { account_expires_at: new Date(nowMs + 1000), account_disabled: false };
  const sql = async () => { reads += 1; return [state]; };
  const gate = makeAccessGate({ sql, redis, now: () => nowMs });
  assert.equal(await gate.blockedReason("u1"), null);
  assert.equal(await gate.blockedReason("u1"), null);
  assert.equal(reads, 1, "ikinci istek önbellekten");
  nowMs += 2000;
  assert.equal(await gate.blockedReason("u1"), "ACCOUNT_EXPIRED", "doğal süre dolumu TTL beklemez");
  state = { account_expires_at: new Date(nowMs + DAY), account_disabled: false };
  await gate.invalidate("u1");
  assert.equal(await gate.blockedReason("u1"), null, "uzatma sonrası giriş açılır");
  state = { account_expires_at: null, account_disabled: true };
  await gate.invalidate("u1");
  assert.equal(await gate.blockedReason("u1"), "ACCOUNT_DISABLED");
  assert.equal(await makeAccessGate({ sql: async () => [], redis }).blockedReason("yok"), null);
  assert.equal(await gate.blockedReason(null), null);
  await assert.rejects(makeAccessGate({ sql: async () => { throw new Error("db"); }, redis: null }).blockedReason("u9"), /db/, "veri tabanı hatasında kapalı başarısız");
}
ok("access gate: expiry, disabled, cache, invalidation");

const index0 = appSource;
// süre dolum işi
{
  const log = [];
  const rows = [
    { id: "a", username: "ali", account_expires_at: NOW, created_by_admin_id: "adm" },
    { id: "b", username: "bob", account_expires_at: NOW, created_by_admin_id: null },
    { id: "c", username: "cem", account_expires_at: NOW, created_by_admin_id: "adm" },
  ];
  const deps = {
    sql: async (strings, ...values) => (strings.join("?").includes("to_stop") ? rows : (log.push(["mark", values[0]]), [])),
    revokeAccess: async (id) => log.push(["revoke", id]),
    listServices: async () => [{ id: "svc" }],
    stopDeployments: async (u, s) => log.push(["stopDeploy", u, s]),
    stopDatabases: async (u, s) => log.push(["stopDb", u, s]),
    stopAccountDeployments: async (id) => (id === "c" ? [{ status: "rejected" }] : [{ status: "fulfilled" }]),
    audit: async (adm, action, id) => log.push(["audit", adm, action, id]),
    logger: { warn: () => {} },
  };
  const result = await stopExpiredInternalAccounts(deps);
  assert.deepEqual(result, { checked: 3, stopped: 2, failed: 1 });
  assert.ok(log.some((e) => e[0] === "stopDeploy" && e[1] === "a"));
  assert.ok(log.some((e) => e[0] === "audit" && e[2] === "INTERNAL_ACCOUNT_EXPIRED_STOP" && e[3] === "a"));
  assert.ok(!log.some((e) => e[0] === "audit" && e[3] === "b"), "denetim sahibi olmayan hesap yalnız günlüğe yazılır");
  assert.ok(!log.some((e) => e[0] === "mark" && e[1] === "c"), "durdurulamayan hesap işaretlenmez, yeniden denenir");
  assert.ok(log.some((e) => e[0] === "mark" && e[1] === "b"));
  assert.ok(!JSON.stringify(log).match(/DELETE|delete/), "veri silinmez");
}
ok("expiry job stops deployments, audits, never deletes");

// Bulgu 1/7: iç (kaynak başına) ret ve denetim hatası hesabı işaretletmez
{
  const marks = [];
  const base = {
    sql: async (strings, ...values) => (strings.join("?").includes("to_stop")
      ? [{ id: "d", username: "dan", account_expires_at: NOW, created_by_admin_id: "adm" }]
      : (marks.push(values[0]), [])),
    revokeAccess: async () => {},
    listServices: async () => [{ id: "svc" }],
    stopDeployments: async () => [{ status: "fulfilled" }],
    stopDatabases: async () => [{ status: "rejected", reason: new Error("db stop") }],
    stopAccountDeployments: async () => [],
    audit: async () => {},
    logger: { warn: () => {} },
  };
  assert.deepEqual(await stopExpiredInternalAccounts(base), { checked: 1, stopped: 0, failed: 1 });
  assert.equal(marks.length, 0, "veritabanı durdurulamadıysa hesap işaretlenmez");
  const auditFails = { ...base, stopDatabases: async () => [{ status: "fulfilled" }], audit: async () => { throw new Error("audit"); } };
  assert.deepEqual(await stopExpiredInternalAccounts(auditFails), { checked: 1, stopped: 0, failed: 1 });
  assert.equal(marks.length, 0, "denetim yazılamadıysa hesap işaretlenmez, kayıt kaybolmaz");
  const thrown = { ...base, stopDatabases: async () => { throw new Error("çöktü"); } };
  assert.equal((await stopExpiredInternalAccounts(thrown)).failed, 1);
  assert.ok(index0.includes("SELECT id FROM services WHERE user_id = ${userId}`),"), "süre dolumu tüm hizmetleri tarar");
}
ok("expiry job: inner rejections and audit failure keep the account retryable; all services scanned");

// Uç bağlantıları (kaynak denetimi)
const index = appSource;
const migration = await readFile(new URL("../../db/209_internal_accounts.sql", import.meta.url), "utf8");
const migration212 = await readFile(new URL("../../db/212_internal_accounts_role_permanent.sql", import.meta.url), "utf8");
for (const route of [
  'router.get("/admin/internal-accounts", internalModeOnly, admin.requireAdminUnlocked',
  'router.post("/admin/internal-accounts", internalModeOnly, admin.requireAdminActionReauth',
  'router.patch("/admin/internal-accounts/:id", internalModeOnly, admin.requireAdminActionReauth',
  'router.post("/admin/internal-accounts/:id/reset-password", internalModeOnly, admin.requireAdminActionReauth',
]) assert.ok(index.includes(route), route);
for (const action of ["INTERNAL_ACCOUNT_CREATE", "INTERNAL_ACCOUNT_RESET_PASSWORD"]) assert.ok(index.includes(`admin.logAdmin(req, "${action}"`), action);
assert.match(index, /const internalModeOnly = \(_req, res, next\) => \(internalMode\(\) \? next\(\) : res\.status\(404\)/);
// kullanıcı adıyla giriş + süre dolum reddi + yenileme reddi + kayıt kapısı + oturum alanları
assert.match(index, /!email\.includes\("@"\)[\s\S]{0,200}auth_email_for_username/);
assert.match(index, /internalAccountGate\.blockedReason\(user\.id\)[\s\S]{0,500}code: blocked/);
assert.match(index, /internalAccountGate\.blockedReason\(result\.user\.id\)[\s\S]{0,400}revokeAllSessions\(result\.user\.id\)/);
assert.match(index, /router\.post\("\/login", internalLoginIdentifier, tarpitEmail\("login"\), loginIpLimiter, internalResolveLoginUsername, loginAccountLimiter/);
for (const action of ["INTERNAL_ACCOUNT_ROLE_CHANGE", "INTERNAL_ACCOUNT_DISABLE", "INTERNAL_ACCOUNT_ENABLE", "INTERNAL_ACCOUNT_EXPIRY_CHANGE"]) assert.ok(index.includes(`"${action}"`), action);
assert.match(index, /brandName: internalBrandName\(\),\s+selfSignup: false,\s+pm2Enabled: internalPm2Enabled\(\)/);
assert.match(index, /setAccessTokenRevocationLookup\(async \(payload\) => \{[\s\S]{0,200}internalAccountGate\.blockedReason\(payload\.sub\)/);
assert.match(index, /scheduleInternalAccountExpiry\(\);\n/);
assert.ok(index.indexOf("app.use(internalVeyraBlockMiddleware)") < index.indexOf('app.use("/api/assistant/v1"'), "Veyra kapısı asistan uçlarından önce");
// Migrasyon: işlevler ve kısıtlar
for (const fn of ["auth_email_for_username", "auth_account_access", "admin_create_internal_account", "admin_update_internal_account", "admin_reset_internal_account_password", "admin_internal_accounts_to_stop"]) {
  assert.match(migration, new RegExp(`GRANT EXECUTE ON FUNCTION ${fn}\\(`), fn);
}
assert.match(migration, /users_username_format[\s\S]{0,120}\[a-z0-9\._-\]\{3,32\}/);
ok("routes, login, refresh, signup gate and migration wiring");
process.exit(0);
