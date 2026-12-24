import { appSource } from "./app-source.test-helper.mjs";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { customerView } from "./tickets.js";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");
const migration = await read("../../db/258_ticket_customer_seen.sql");
const code = migration.split("\n").filter((line) => !line.trimStart().startsWith("--")).join("\n");
const tickets = await read("./tickets.js");
const index = appSource;

// Müşteri yükü: sütun hiçbir zaman dönmez.
const row = { id: "t1", subject: "x", customer_last_seen_at: new Date() };
assert.deepEqual(customerView(row), { id: "t1", subject: "x" });
assert.ok(!("customer_last_seen_at" in customerView(row)));
const customerFns = tickets.match(/export async function (listTickets|findTicket)[\s\S]*?\n}\n/g);
assert.equal(customerFns.length, 2);
assert.ok(customerFns.every((fn) => fn.includes("customerView")), "müşteri okuyucuları customerView kullanır");
console.log("✓ müşteri talep yükünde customer_last_seen_at yok");

// Yazan fonksiyon: yalnız sahip (oturum bağlamı), yalnız ileri.
const mark = code.match(/CREATE OR REPLACE FUNCTION ticket_mark_customer_seen[\s\S]*?\$\$;/)[0];
assert.match(mark, /user_id = app_current_user_id\(\)/, "yalnız talep sahibi");
assert.match(mark, /GREATEST\(COALESCE\(customer_last_seen_at, '-infinity'\), now\(\)\)/, "yalnız ileri");
assert.match(code, /GRANT EXECUTE ON FUNCTION ticket_mark_customer_seen\(uuid\) TO hosting_app/);
assert.match(code, /ADD COLUMN IF NOT EXISTS customer_last_seen_at timestamptz;/);
assert.ok(!/\bTRUNCATE\b|DROP (TABLE|COLUMN)/i.test(code), "yıkıcı ifade yok");
// Yönetici fonksiyonları sütunu döner.
for (const fn of ["admin_list_tickets", "admin_get_ticket"]) {
  const body = code.match(new RegExp(`CREATE FUNCTION ${fn}[\\s\\S]*?\\$\\$;`))[0];
  assert.ok((body.match(/customer_last_seen_at/g) || []).length >= 2, `${fn} sütunu döner`);
}
console.log("✓ db/258: yalnız sahip, yalnız ileri, admin fonksiyonları sütunu döner");

// Rota: yalnız müşteri detay ucu yazar; yönetici hesabı ve PAT sayılmaz; yönetici uçları yazmaz.
const detail = index.match(/router\.get\("\/tickets\/:id", requireAuth[\s\S]*?\n\}\);/)[0];
assert.match(detail, /req\.user\.role !== "admin" && !req\.pat\) void markTicketSeen/);
assert.equal((index.match(/markTicketSeen\(/g) || []).length, 1, "tek çağrı yeri");
const adminDetail = index.match(/router\.get\("\/admin\/tickets\/:id", admin\.requireAdminRead[\s\S]*?\n\}\);/)[0];
assert.ok(!adminDetail.includes("markTicketSeen"));
console.log("✓ yalnız müşteri detay ucu kaydeder; admin/PAT kaydetmez");
