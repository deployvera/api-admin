/**
 * Admin uçları (tek tıkla serbest bırak / etiket değiştir / allowlist). Yetki: requireAdminUnlocked;
 * SQL fonksiyonları ayrıca yönetici oturumunu doğrular ve admin_log'a yazar.
 */
import { CLASSIFICATIONS } from "./runtime.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function registerAbuseSignalRoutes(router, { admin, sql, withUser }) {
  const guard = [admin.requireAdminUnlocked];
  const fail = (res) => res.status(503).json({ status: "Abuse signals unavailable", code: "ABUSE_SIGNALS_UNAVAILABLE" });

  router.get("/admin/abuse-signals", ...guard, async (req, res) => {
    try {
      const status = ["OPEN", "RELEASED", "DISMISSED"].includes(req.query.status) ? req.query.status : "OPEN";
      const limit = Math.min(500, Math.max(1, Math.trunc(Number(req.query.limit)) || 100));
      const rows = await withUser(req.user.id, (tx) => tx`SELECT * FROM admin_abuse_signal_list(${status}, ${limit})`);
      res.json({ status: "ok", signals: rows });
    } catch { fail(res); }
  });

  router.post("/admin/abuse-signals/:id/classify", ...guard, async (req, res) => {
    const classification = String(req.body?.classification || "");
    if (!UUID.test(req.params.id) || !CLASSIFICATIONS.has(classification)) return res.status(400).json({ code: "INVALID_REQUEST" });
    try {
      const [row] = await withUser(req.user.id, (tx) => tx`SELECT admin_abuse_signal_classify(${req.params.id}::uuid, ${classification}) AS ok`);
      res.status(row?.ok ? 200 : 404).json({ status: row?.ok ? "ok" : "not-found" });
    } catch { fail(res); }
  });

  // action: RELEASE (karantinayı kaldır, bildirimi çöz) | DISMISS (yok say); allowlist:true -> aynı kural bir daha tetiklemez.
  router.post("/admin/abuse-signals/:id/resolve", ...guard, async (req, res) => {
    const action = String(req.body?.action || "").toUpperCase();
    if (!UUID.test(req.params.id) || !["RELEASE", "DISMISS"].includes(action)) return res.status(400).json({ code: "INVALID_REQUEST" });
    const allowlist = req.body?.allowlist === true;
    const reason = typeof req.body?.reason === "string" ? req.body.reason.slice(0, 200) : null;
    try {
      const [row] = await withUser(req.user.id, (tx) => tx`
        SELECT admin_abuse_signal_resolve(${req.params.id}::uuid, ${action}, ${allowlist}, ${reason}) AS ok`);
      res.status(row?.ok ? 200 : 404).json({ status: row?.ok ? "ok" : "not-found-or-closed" });
    } catch { fail(res); }
  });

  router.get("/admin/abuse-signals/allowlist", ...guard, async (req, res) => {
    try {
      res.json({ status: "ok", allowlist: await withUser(req.user.id, (tx) => tx`SELECT * FROM admin_abuse_allowlist_list()`) });
    } catch { fail(res); }
  });

  router.delete("/admin/abuse-signals/allowlist/:id", ...guard, async (req, res) => {
    if (!UUID.test(req.params.id)) return res.status(400).json({ code: "INVALID_REQUEST" });
    try {
      const [row] = await withUser(req.user.id, (tx) => tx`SELECT admin_abuse_allowlist_remove(${req.params.id}::uuid) AS ok`);
      res.status(row?.ok ? 200 : 404).json({ status: row?.ok ? "ok" : "not-found" });
    } catch { fail(res); }
  });
}
