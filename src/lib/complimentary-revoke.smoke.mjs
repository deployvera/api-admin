import { appSource } from "./app-source.test-helper.mjs";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const sql = (await readFile(new URL("../../db/255_complimentary_notice_and_conversion.sql", import.meta.url), "utf8"))
  .split("\n").filter((line) => !line.trimStart().startsWith("--")).join("\n");
const body = (name) => sql.match(new RegExp(`FUNCTION ${name}\\s*\\([\\s\\S]*?\\n\\$\\$;`))?.[0] ?? assert.fail(`${name} yok`);

const revoke = body("admin_revoke_complimentary_service");
assert.match(revoke, /<> 'admin' THEN\s+RAISE EXCEPTION 'ADMIN_REQUIRED'/, "yalnız yönetici");
assert.match(revoke, /FOR UPDATE/, "satır kilidi");
assert.match(revoke, /is_complimentary_grant IS NOT TRUE THEN\s+RAISE EXCEPTION 'NOT_COMPLIMENTARY'/, "yalnız hediye hizmet");
assert.match(revoke, /LEAST\(COALESCE\(period_ends_at, 'infinity'::timestamptz\), NOW\(\) \+ interval '30 days'\)/, "30 güne kısaltır, uzatmaz");
assert.match(revoke, /COALESCE\(complimentary_revoked_at, NOW\(\)\)/, "ilk geri alma zamanı korunur");
assert.match(revoke, /COALESCE\(complimentary_revoked_by, p_admin_id\)/, "kim geri aldı kaydı");
assert.doesNotMatch(revoke, /admin_set_service_status|SUSPENDED'\)|TERMINATED'\)/, "hemen askıya almaz");

const grant = body("admin_grant_complimentary_service");
assert.match(grant, /'MONTHS'[\s\S]*BETWEEN 1 AND 36/, "1-36 ay");
assert.match(grant, /'YEARS'[\s\S]*BETWEEN 1 AND 3/, "1-3 yıl");
assert.match(sql, /DROP FUNCTION IF EXISTS admin_grant_complimentary_service\(uuid, uuid, text, text, text\)/, "eski imza düşer (belirsiz çağrı olmasın)");
assert.match(grant, /'MONTH' THEN NOW\(\) \+ interval '1 month'/, "eski MONTH korunur");

const convert = body("complimentary_service_convert");
assert.match(convert, /is_complimentary_grant = false/);
assert.match(convert, /s\.is_complimentary_grant IS TRUE/, "kilit altında yeniden doğrular");
assert.match(convert, /s\.period_ends_at <= NOW\(\)/);
assert.match(body("complimentary_services_to_convert"), /NOT EXISTS \(SELECT 1 FROM design_partner_pilots/, "pilotlar çevrilmez");
assert.doesNotMatch(body("complimentary_service_reminders_due"), /GRACE/, "24 saatlik ek süre yok");

const claim = body("complimentary_revoke_claim_notice");
assert.match(claim, /complimentary_revoke_notified_at IS NULL/, "e-posta tek seferlik");

const index = appSource;
assert.match(index, /"\/admin\/services\/:id\/revoke-complimentary", admin\.requireAdminActionReauth/, "yeniden doğrulama zorunlu");
assert.match(index, /SERVICE_COMPLIMENTARY_REVOKE/, "denetim kaydı");
const route = index.slice(index.indexOf('"/admin/services/:id/revoke-complimentary"'));
assert.doesNotMatch(route.slice(0, 900), /stopAllForService/, "geri alma uygulamaları durdurmaz");

const cron = await readFile(new URL("./billing-cron.js", import.meta.url), "utf8");
assert.match(cron, /autoPay: false/, "otomatik tahsilat yok");
assert.match(cron, /complimentary_service_convert/);
console.log("✓ hediye hizmet: özel süre, 30 gün bildirimli geri alma, süre sonunda ücretli aboneliğe geçiş");
