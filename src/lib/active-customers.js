// "En aktif müşteriler" (db/178): yönetici listesi. Skor ve hariç tutma kuralları SQL'dedir (active_customers_core);
// burada yalnız sorgu doğrulama, kaynak kullanımı özeti, indirim kodu yapılandırması ve maskeleme vardır.
import sql from "../config/db.js";
import { resourceUsageReport } from "./resource-usage.js";

export const ACTIVE_DAYS = [7, 14, 30];

export function parseActiveQuery(query = {}) {
  const days = Math.trunc(Number(query.days));
  const limit = Math.trunc(Number(query.limit));
  return {
    days: Number.isFinite(days) ? Math.min(90, Math.max(1, days)) : 14,
    limit: Number.isFinite(limit) ? Math.min(100, Math.max(1, limit)) : 25,
    includePaid: query.includePaid === "1" || query.includePaid === "true",
  };
}

/** UPGRADE_DISCOUNT_CODE yoksa null: panel indirim cümlesini hiç eklemez. */
export function upgradeDiscountCode(env = process.env) {
  const code = String(env.UPGRADE_DISCOUNT_CODE ?? "").trim();
  return /^[A-Za-z0-9_-]{2,40}$/.test(code) ? code : null;
}

/** ab***@alanadi.com: MCP'ye yalnız maskeli adres gider. */
export function maskEmail(email) {
  const [local = "", domain = ""] = String(email ?? "").split("@");
  if (!domain) return "***";
  return `${local.slice(0, Math.min(2, local.length))}***@${domain}`;
}

const MEM_WARN = 0.8;
/** Sentinel müşteri satırı + plan belleği -> {memoryMb, cpuPercent, memoryRatio, warn}. Veri yoksa null. */
export function resourceSummary(customer, memoryMbLimit) {
  if (!customer) return null;
  const memoryMb = customer.currentMemoryMb ?? null;
  const ratio = memoryMb !== null && memoryMbLimit > 0 ? memoryMb / memoryMbLimit : null;
  return {
    memoryMb: memoryMb === null ? null : Math.round(memoryMb),
    cpuPercent: customer.averageCpuPercent === null || customer.averageCpuPercent === undefined ? null : Math.round(customer.averageCpuPercent * 10) / 10,
    memoryRatio: ratio === null ? null : Math.round(ratio * 100) / 100,
    warn: ratio !== null && ratio >= MEM_WARN,
  };
}

export function shapeRow(row, resource) {
  const pressure = row.limit_pressure === "LIMIT" || row.limit_pressure === "NEAR" || resource?.warn ? (row.limit_pressure === "LIMIT" ? "LIMIT" : "NEAR") : "NONE";
  return {
    userId: row.user_id, name: row.name || null, email: row.email, countryCode: row.country_code || null,
    planId: row.plan_id || null, signedUpAt: row.signed_up_at, lastSeenAt: row.last_seen_at,
    liveDeployments: Number(row.live_deployments), failedDeployments: Number(row.failed_deployments),
    recentBuilds: Number(row.recent_builds), appQuota: Number(row.app_quota), appsUsed: Number(row.apps_used),
    hasCustomDomain: !!row.has_custom_domain, limitPressure: pressure, openTickets: Number(row.open_tickets),
    isPaid: !!row.is_paid, projectNames: row.project_names ?? [], score: Number(row.score), resource: resource ?? null,
  };
}

export function excludeDomains(env = process.env) {
  const extra = String(env.ACTIVE_CUSTOMERS_EXCLUDE_DOMAINS ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  return [...new Set(["deployvera.com", "example.com", "example.org", "example.net", "test.com", ...extra])];
}

export async function listActiveCustomers(adminId, { days, limit, includePaid }, { withResources = true } = {}) {
  const rows = await sql`SELECT * FROM admin_active_customers(${adminId}::uuid, ${days}, ${limit}, ${includePaid}, ${sql.array(excludeDomains())})`;
  let customers = new Map();
  if (withResources && rows.length) {
    try {
      const report = await Promise.race([resourceUsageReport(adminId, "24h"), new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), 4000))]);
      customers = new Map(report.customers.map((c) => [c.id, c]));
    } catch { /* kaynak verisi isteğe bağlıdır */ }
  }
  return rows.map((r) => shapeRow(r, resourceSummary(customers.get(r.user_id), Number(r.memory_mb_limit))));
}
