import { appSource } from "./app-source.test-helper.mjs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import { ipRetentionDays, normalizeIpQuery, pruneUserIpHistory } from "./user-ip-audit.js";

assert.equal(ipRetentionDays({}), 365);
assert.equal(ipRetentionDays({ USER_IP_HISTORY_RETENTION_DAYS: "10" }), 365, "30 günden kısa değer reddedilir");
assert.equal(ipRetentionDays({ USER_IP_HISTORY_RETENTION_DAYS: "180" }), 180);

assert.equal(normalizeIpQuery(" 203.0.113.7 "), "203.0.113.7");
assert.equal(normalizeIpQuery("::ffff:203.0.113.7"), "203.0.113.7");
assert.equal(normalizeIpQuery("2001:DB8::1"), "2001:db8::1");
for (const bad of ["", "203.0.113", "203.0.113.%", "' OR 1=1 --", null, undefined]) {
  assert.equal(normalizeIpQuery(bad), null, `reddedilmeli: ${bad}`);
}

let seen;
const deleted = await pruneUserIpHistory({ days: 200, run: async (d) => { seen = d; return [{ n: 7 }]; } });
assert.equal(deleted, 7);
assert.equal(seen, 200);

// Migration: admin yetkisi, dizinler ve yetki kısıtı bulunmalı.
const migration = readFileSync(fileURLToPath(new URL("../../db/169_admin_ip_audit_and_retention.sql", import.meta.url)), "utf8");
assert.equal((migration.match(/auth_user_role\(p_admin_id\) IS DISTINCT FROM 'admin'/g) || []).length, 2);
assert.match(migration, /REVOKE ALL ON FUNCTION user_ip_history_prune/);
assert.match(migration, /SERVER_ONLY/);

// Route: her görüntüleme denetime yazılmalı ve ham IP denetim kaydına girmemeli.
const index = appSource;
assert.match(index, /"USER_IP_HISTORY_VIEW"/);
assert.match(index, /"IP_ACCOUNTS_LOOKUP"[\s\S]{0,200}createHash\("sha256"\)/);

console.log("user-ip-audit smoke ok");
