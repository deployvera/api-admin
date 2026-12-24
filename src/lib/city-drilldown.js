// Kitle haritası şehir kırılımı (db/180): sorgu doğrulama ve yanıt biçimi. Maskeleme SQL'dedir (ham e-posta uygulamaya gelmez).
import sql from "../config/db.js";

export function parseCityQuery(query = {}) {
  const country = String(query.country ?? "").trim().toUpperCase();
  const city = String(query.city ?? "").trim().slice(0, 120);
  const days = Math.trunc(Number(query.days));
  if (!/^[A-Z]{2}$/.test(country) || !city) return null;
  return { country, city, days: Number.isFinite(days) ? Math.min(365, Math.max(1, days)) : 30 };
}

/** j***@gmail.com: yerel kısmın ilk harfi. SQL ile aynı kural (yedek/test). */
export function maskPersonEmail(email) {
  const value = String(email ?? "");
  const at = value.indexOf("@");
  return at > 0 ? `${value[0]}***@${value.slice(at + 1)}` : "***";
}

export async function cityDrilldown(adminId, { country, city, days }) {
  const [row] = await sql`SELECT admin_city_drilldown(${adminId}, ${country}, ${city}, ${days}) AS report`;
  const report = row?.report ?? {};
  report.people = Array.isArray(report.people) ? report.people.slice(0, 20) : [];
  return report;
}
