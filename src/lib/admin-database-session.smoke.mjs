import { appSource } from "./app-source.test-helper.mjs";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const index = appSource;
const start = index.indexOf('router.post("/admin/managed-databases/:id/session"');
assert.ok(start > 0, "yönetici veritabanı oturum ucu var");
const route = index.slice(start, index.indexOf('router.get("/admin/platform-database/logs"', start));

// Şifre + TOTP onayı zorunlu; yanıt önbelleklenmez.
assert.match(route, /admin\.requireAdminActionReauth/);
assert.match(route, /Cache-Control", "no-store"/);
// Yalnız yönetilen (MANAGED) veritabanı; sahibin kimliğiyle müşteri akışındaki bilet üreticileri kullanılır.
assert.match(route, /item\.source === "MANAGED"/);
for (const fn of ["issueManagedDatabaseSession", "issueManagedMongoSession", "issueManagedRedisSession"]) assert.match(route, new RegExp(`${fn}\\(row\\.user_id`));
// Her bağlantı denetim günlüğüne yazılır, ama günlükte bilet/URL/sır yok.
assert.match(route, /logAdmin\(req, "MANAGED_DATABASE_ADMIN_SESSION"/);
const log = route.slice(route.indexOf("logAdmin("), route.indexOf("res.json("));
assert.doesNotMatch(log, /ticket|url|password/i);
// Yanıtta yalnız URL ve süre döner; bağlantı sırrı alanı yok.
const response = route.slice(route.lastIndexOf("res.json("));
assert.doesNotMatch(response, /password|secret|username|host/i);
console.log("✓ yönetici veritabanı oturumu: reauth, denetim günlüğü, sırsız yanıt");
