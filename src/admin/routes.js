// Yönetim (/admin, /mobile/admin) HTTP uçları; ortak nesneler index.js'ten deps ile gelir.
import { validSecurityAdvisory } from "../lib/security-advisories.js";
import emailOutbox, { isFailureSpike } from "../lib/email-outbox.js";
import { retryOne } from "../lib/email-outbox-retry.js";
import * as userIpAudit from "../lib/user-ip-audit.js";
import * as activeCustomers from "../lib/active-customers.js";
import * as cityDrilldown from "../lib/city-drilldown.js";
import { getArchiveEntry } from "../lib/log-archive.js";
import { LogArchiveRequestError, auditableFilters, exportBundle, listForAdmin, parseArchiveFilters } from "../lib/log-archive-admin.js";
import { withUser } from "../lib/db-context.js";
import { revokeAllAgentCredentials } from "../lib/agent-credentials-revocation.js";
import { stripInternalDeploymentFields } from "../lib/customer-deployment-view.js";
import { issueHandoff, handoffUrl } from "../lib/veyra-handoff.js";
import * as newsletter from "../lib/newsletter.js";
import { validateCampaignContent, NEWSLETTER_LANGUAGES, SUBJECT_MAX, BODY_MAX } from "../lib/newsletter-content.js";
import { translateCopy, TranslationError, isTranslationSource } from "../lib/deepl.js";
import { getLiveFxRates, convertRevenueSummary } from "../lib/fx-rates.js";
import { resourceUsageReport } from "../lib/resource-usage.js";
import { createReportCache } from "../lib/report-cache.js";
import { behaviorReportKey, behaviorReportQuery, journeyReportKey, reportDays } from "../lib/report-query.js";
import { matchesInvoiceDescription } from "../lib/bank-transfer.js";
import { databaseLogLines, sanitizeDatabaseLogs } from "../lib/database-logs.js";
import bcrypt from "bcryptjs";
import crypto from "crypto";
import sql from "../config/db.js";
import { registerAbuseSignalRoutes } from "../lib/abuse-signals/routes.js";
import { reqBody } from "../middlewares/auth.js";
import { revokeAllAccessTokensForUser } from "../lib/access-token-revocation.js";
import { revokeAllSessions, deviceInfoFrom } from "../lib/refresh-tokens.js";
import { clampListLimit } from "../lib/list-limit.js";
import { rateLimit, clientIp } from "../lib/rate-limit.js";
import { TAILNET_REQUEST, TAILNET_SESSION_TTL_SECONDS, isTailnetSession } from "../lib/tailnet-auth.js";
import { backfillMissingIpGeo } from "../lib/geo-ip.js";
import { productJourneyReport } from "../lib/product-journey.js";
import { syncPaddleAll } from "../lib/paddle-transactions.js";
import { parseUsageQuery, readUsageRows, buildUsageReport } from "../lib/error-tracking/usage.js";
import { behaviorEnabled } from "../lib/visitor-behavior.js";
import { behaviorReport } from "../lib/visitor-behavior-db.js";
import { growthReport, measurementStatus } from "../lib/analytics-growth.js";
import { runBillingCycle } from "../lib/billing-cron.js";
import { notifyInvoiceEvent } from "../lib/billing-notices.js";
import { sendAdminMobilePairingMail, sendLoginAlertMail, sendDeploymentSupportMail } from "../lib/mailer.js";
import { requestReset, assignTempPassword, verifyCurrentPassword, verifyCurrentCredential, ResetError } from "../lib/password-reset.js";
import { internalMode, internalBrandName, internalPm2Enabled } from "../lib/internal-mode.js";
import { makeAdoptedResources, makeEnsureTargetService, AdoptError } from "../lib/adopted-resources.js";
import * as coolifyClient from "../lib/coolify.js";
import { buildDriftReport, readCoolifySnapshot } from "../lib/coolify-drift-report.js";
import { makeInternalAccountService, InternalAccountError } from "../lib/internal-accounts.js";
import { controlPm2Process, readPm2Logs, listPm2Hosts, resolveHost, validateKind, pm2ErrorResponse, pm2Hosts } from "../lib/pm2-proxy.js";
import { makeAccessMap, sqlRunner, AccessError } from "../lib/access-map-service.js";
import { makeGeoLookup } from "../lib/access-geo.js";
import * as admin from "../lib/admin.js";
import * as adminMobile from "../lib/admin-mobile.js";
import * as adminPush from "../lib/admin-push.js";
import * as mfa from "../lib/mfa.js";
import { findService, createInternalProject } from "../lib/services.js";
import { IyzicoError } from "../lib/iyzico.js";
import { PaddleError } from "../lib/paddle-billing.js";
import { adminListDomainPrices, adminSetDomainPrice, adminListDomainRegistrations, adminRetryDomainRegistration } from "../lib/domain-registrations.js";
import { customDomainUrls as customDomainUrlList } from "../lib/custom-domains.js";
import * as coolifyApi from "../lib/coolify.js";
import { makePublicExposure, PublicExposureError, publicAppView } from "../lib/internal-public-exposure.js";
import { createDeployment, findDeployment, updateAdminPublicDeploymentSource, switchDeploymentRuntime, deploymentReadinessReport, startAdminGiteaSourceMigration, getAdminSourceMigration, completeAdminSourceMigration, deploy as runDeploy, getDeploymentBuildSettings, updateDeploymentBuildSettings, control as controlDeployment, logs as deploymentLogs, listBuilds, listRepositoryCommits, deployRepositoryCommit, getBuild, stopAllForService, stopAllForAccount, reconcileInternalPublicExposure } from "../lib/deployments.js";
import { getDeploymentSecurity } from "../lib/image-scan.js";
import { adminBackupOverview } from "../lib/project-backups-service.js";
import { grantAdminReauth } from "../lib/admin-reauth-grant.js";
import { listActiveOwnedServices, suspendServicesForUser } from "../lib/user-suspension.js";
import { sweepSuspendedAccountResources } from "../lib/suspended-resource-sweeper.js";
import { getResourceLogs as coolifyResourceLogs } from "../lib/coolify.js";
import { assertPurchaseProfileComplete, getBillingProfile, ProfileError } from "../lib/profile.js";
import { isTurkeyCountry } from "../lib/billing-region.js";
import { adminListTickets, adminFindTicket, addAdminReply, setAdminTicketStatus, adminFindAttachment, TicketError } from "../lib/tickets.js";
import { adminCreateConnection as adminCreateDatabaseConnection, adminDeleteConnection as adminDeleteDatabaseConnection, adminListConnections as adminListDatabaseConnections, adminGetServiceOwner, DatabaseConnectionError } from "../lib/database-connections.js";
import { managedDatabaseLogs, issueManagedDatabaseSession, issueManagedMongoSession, issueManagedRedisSession, stopAllManagedDatabasesForService } from "../lib/managed-databases.js";
import { databaseAdminBase } from "../lib/db-admin-url.js";
import { databaseSessionTool } from "../lib/managed-database.js";

export function registerAdminRoutes({
  adminReportCache,
  adminReportWarmup,
  assistantTokenStore,
  bridgeItemOwners,
  deployErrorResponse,
  domainErrorResponse,
  internalModeOnly,
  errorTracking,
  internalAccountGate,
  managedDatabaseErrorResponse,
  normalizeRequestedScope,
  router,
  sendResourceMonitorFailure,
  tarpitUser,
  uuidParam,
  veyraConfig,
}) {
// -------------------------------------------------------------- yönetim ---
//
// Bütün yönetim uçları requireAdmin'den geçiyor. Yetkisiz istek 403 değil
// 404 alıyor: 403, "burada bir yönetim ucu var" bilgisini doğrulardı.

/** Genel adresten her yönetim girişi (kilit açma) kurucuya e-posta olarak bildirilir; tailnet hariç. */
function notifyPublicAdminLogin(req) {
  if (req[TAILNET_REQUEST] === true || !req.user?.email) return;
  void sendLoginAlertMail({ to: req.user.email, admin: true, signedInAt: new Date(), ...deviceInfoFrom(req) })
    .catch((error) => console.warn(`[mail] yönetim girişi uyarısı gönderilemedi: ${error.message}`));
}

const unlockLimiter = rateLimit({ name: "admin-unlock", max: 10, windowSeconds: 900, keyFrom: clientIp });
const mobilePairLimiter = rateLimit({ name: "admin-mobile-pair", max: 8, windowSeconds: 900, keyFrom: clientIp });

/**
 * Hassas bir değişiklik öncesi tazelenmiş kanıt: şifre + TOTP birlikte.
 *
 * Kilit (admin/unlock) açık olmasa da çalışır: şifre + TOTP, kilidin
 * istediği TOTP'den daha güçlü bir kanıttır. Kilit açık değilse aynı doğrulama
 * 30 dakikalık kilidi de açar (`unlock`); böylece panel işlem sırasında tek
 * pencere gösterir. Dönen jeton yalnızca requireAdminReauth /
 * requireAdminActionReauth uçlarında, kısa bir pencerede geçerli. Yanlış
 * kod denemesi mfa.verify içindeki kullanıcı başına kilitlenmeye takılır.
 */
router.post(
  "/admin/reauth",
  admin.requireAdmin,
  tarpitUser("admin-reauth"),
  reqBody(["password"]),
  async (req, res) => {
    try {
      const credential = await verifyCurrentCredential(req.admin.id, req.body.password);
      if (!credential) {
        await admin.logAdmin(req, "ADMIN_REAUTH_FAILED", { detail: { success: false, reason: "WRONG_PASSWORD" } })
          .catch((auditError) => console.error("[admin] başarısız reauth kaydedilemedi:", auditError.message));
        return res.status(400).json({ status: "Wrong password", code: "WRONG_PASSWORD" });
      }

      if (!internalMode()) await mfa.verify(req.admin.id, req.body.code);
      const actionRequested = req.body.method !== undefined || req.body.path !== undefined;
      const scope = actionRequested ? normalizeRequestedScope(req.body, { adminAction: true }) : null;
      const pairingCredential = scope?.method === "POST" && scope.path === "/admin/mobile-devices/pairing"
        ? credential : undefined;
      const grant = await grantAdminReauth(req.admin.id, scope, pairingCredential, mfa);
      // Kilit zaten açıksa süresi uzatılmaz (30 dk pencere korunur). Mobil cihaz kilit kullanmaz.
      let unlock;
      if (!req.mobileDevice && !(await mfa.checkUnlock(req.admin.id, req.headers["x-admin-unlock"]))) {
        const opened = await mfa.grantUnlock(req.admin.id);
        try {
          await admin.logAdmin(req, "ADMIN_UNLOCK", { detail: { method: "REAUTH" } });
          notifyPublicAdminLogin(req);
        } catch (auditError) {
          // Kayıtsız kilit bırakılmaz.
          await mfa.revokeUnlock(req.admin.id).catch(() => {});
          throw auditError;
        }
        unlock = { token: opened.token, expiresInSeconds: opened.expiresInSeconds };
      }
      res.json({ status: "ok", ...grant, ...(unlock ? { unlock } : {}) });
    } catch (error) {
      if (error instanceof mfa.MfaError || error instanceof ResetError) {
        await admin.logAdmin(req, "ADMIN_REAUTH_FAILED", { detail: { success: false, reason: error.code } })
          .catch((auditError) => console.error("[admin] başarısız reauth kaydedilemedi:", auditError.message));
        return res.status(400).json({ status: error.message, code: error.code });
      }
      console.error("[admin] reauth başarısız", error);
      res.status(500).json({ status: "Error", code: "REAUTH_UNAVAILABLE" });
    }
  },
);

/**
 * Yönetim alanının durumu. Kilit İSTEMEZ — panel "kod gir" ekranını
 * gösterebilmek için önce buraya soruyor.
 */
router.get("/admin/session", admin.requireAdmin, async (req, res) => {
  try {
    const state = await mfa.getState(req.user.id);
    res.json({
      status: "ok",
      mfaEnabled: !internalMode() && state.enabled,
      mfaSetupRequired: !internalMode() && !state.enabled,
      internalMode: internalMode(),
      ...(internalMode() ? {
        brandName: internalBrandName(),
        selfSignup: false,
        pm2Enabled: internalPm2Enabled(),
      } : {}),
      ...(isTailnetSession(req) ? {
        unlocked: true,
        // Panelin kilit sayacı için yer tutucu; sunucu tailnet oturumunda kilidi zaten aramaz.
        unlock: { token: "tailnet", expiresInSeconds: TAILNET_SESSION_TTL_SECONDS },
      } : { unlocked: await mfa.checkUnlock(req.user.id, req.headers["x-admin-unlock"]) }),
    });
  } catch (error) {
    res.status(500).json({ status: "Error", error: error.message });
  }
});

/** Kodu doğrulayıp kısa ömürlü yönetim kilidini açar. */
router.post("/admin/unlock", unlockLimiter, admin.requireAdmin, tarpitUser("admin-unlock"), async (req, res) => {
  try {
    const result = internalMode()
      ? await verifyCurrentPassword(req.user.id, req.body.password)
        ? { method: "PASSWORD" }
        : null
      : await mfa.verify(req.user.id, req.body.code);
    if (!result) return res.status(400).json({ status: "Wrong password", code: "WRONG_PASSWORD" });
    const grant = await mfa.grantUnlock(req.user.id);

    // `{ ...req }` ile sahte bir istek kopyalamak yerine gerçek req
    // kullanılıyor: Express'in req'i çoğaltmak headers/socket gibi alanları
    // kaybediyor ve clientIp() sessizce patlıyordu — kayıt hiç yazılmıyordu.
    req.admin = { id: req.user.id };
    await admin.logAdmin(req, "ADMIN_UNLOCK", { detail: { method: result.method } });
    notifyPublicAdminLogin(req);

    res.json({ status: "Unlocked", ...grant });
  } catch (error) {
    if (error instanceof mfa.MfaError) {
      await admin.logAdmin(req, "ADMIN_UNLOCK_FAILED", { detail: { success: false, reason: error.code } })
        .catch((auditError) => console.error("[admin] başarısız kilit açma kaydedilemedi:", auditError.message));
      return res.status(400).json({ status: error.message, code: error.code });
    }
    res.status(500).json({ status: "Error", error: error.message });
  }
});

/** Kilidi elle kapatır. */
router.post("/admin/lock", admin.requireAdmin, async (req, res) => {
  await mfa.revokeUnlock(req.user.id);
  await admin.logAdmin(req, "ADMIN_LOCK");
  res.json({ status: "Locked" });
});

/** Tek kullanımlık kod, mevcut yönetici doğrulamasından sonra telefona verilir. */
router.post("/admin/mobile-devices/pairing", admin.requireAdminActionReauth, async (req, res) => {
  try {
    const pairing = await adminMobile.createPairing(req.admin.id, {
      credential: req.pairingCredential, deviceId: req.mobileDevice?.id,
    });
    await admin.logAdmin(req, "MOBILE_DEVICE_PAIRING_CREATED", { detail: { expiresAt: pairing.expiresAt } });
    void sendAdminMobilePairingMail({
      adminEmail: req.admin.email,
      expiresAt: pairing.expiresAt,
      replacedPending: pairing.replacedPending,
    }).catch((error) => console.error("[mobile-admin] eşleme bildirimi gönderilemedi:", error.message));
    res.status(201).json({ status: "Mobile pairing created", pairing });
  } catch (error) {
    console.error("[mobile-admin] eşleme kodu oluşturulamadı:", error.message);
    res.status(503).json({ status: "Mobile pairing unavailable", code: "MOBILE_PAIRING_UNAVAILABLE" });
  }
});

/** Kod tek kullanımda cihaz belirtecine dönüşür. */
router.post("/mobile/admin/pair", mobilePairLimiter, reqBody(["code", "publicKey"]), async (req, res) => {
  try {
    const result = await adminMobile.enroll(req.body.code, req.body.label, req.body.publicKey);
    if (!result) return res.status(400).json({ status: "Pairing code is invalid or expired", code: "PAIRING_INVALID" });
    res.status(201).json({
      status: "Mobile device paired",
      device: { id: result.device.id, label: result.device.label, createdAt: result.device.created_at },
      token: result.token,
      dashboardToken: result.dashboardToken,
    });
  } catch (error) {
    console.error("[mobile-admin] telefon eşlemesi başarısız:", error.message);
    res.status(503).json({ status: "Mobile pairing unavailable", code: "MOBILE_PAIRING_UNAVAILABLE" });
  }
});

const mobileAdmin = [adminMobile.requireMobileAdmin];
const mobileAudit = (req, action, targetType, targetId, detail = {}) =>
  admin.logAdmin(req, action, { targetType, targetId, detail: { ...detail, mobileDeviceId: req.mobileDevice.id } });

router.get("/mobile/admin/dashboard", adminMobile.requireMobileDashboard, async (req, res) => {
  try {
    const counts = await admin.counts();
    // Müşteri kimliği, gelir, depo ve bağlantı bilgisi bu yetkiyle dönmez.
    const [support] = await sql`SELECT admin_mobile_support_count() AS waiting_support`;
    res.json({ status: "ok", counts: { ...adminMobile.dashboardCounts(counts), waiting_support: support.waiting_support } });
  } catch (error) {
    console.error("[mobile-admin] dashboard unavailable:", error.message);
    res.status(503).json({ status: "Overview unavailable", code: "MOBILE_OVERVIEW_UNAVAILABLE" });
  }
});

router.post("/mobile/admin/dashboard-session", ...mobileAdmin, async (req, res) => {
  res.json({ dashboardToken: await adminMobile.createDashboardSession(req) });
});

router.get("/mobile/admin/push", adminMobile.requireMobileDashboard, async (req, res) => {
  res.json(await adminPush.pushStatus(req.mobileDevice.id));
});
router.put("/mobile/admin/push", ...mobileAdmin, admin.requireAdminActionReauth, async (req, res) => {
  if (!await adminPush.registerPush(req.mobileDevice.id, req.body.token)) {
    return res.status(400).json({ code: "PUSH_TOKEN_INVALID", status: "Invalid notification token" });
  }
  res.json({ status: "ok" });
});
const pushTestLimiter = rateLimit({ name: "mobile-push-test", max: 3, windowSeconds: 300, keyFrom: (req) => req.mobileDevice.id });
router.post("/mobile/admin/push/test", ...mobileAdmin, admin.requireAdminActionReauth, pushTestLimiter, async (req, res) => {
  const device = await adminPush.pushStatus(req.mobileDevice.id);
  if (!device.enabled) return res.status(409).json({ code: "PUSH_NOT_REGISTERED", status: "Önce bildirimleri etkinleştirin." });
  await adminPush.enqueueTest(req.mobileDevice.id);
  res.status(202).json({ status: "queued" });
});

const mobileChallengeLimiter = rateLimit({ name: "mobile-action-challenge", max: 20, windowSeconds: 300,
  keyFrom: (req) => req.mobileDevice.id });

router.post("/mobile/admin/challenge", ...mobileAdmin, mobileChallengeLimiter,
  reqBody(["method", "path", "bodyHash"]), async (req, res) => {
    try {
      res.json(await adminMobile.createActionChallenge(req, req.body.method, req.body.path, req.body.bodyHash));
    } catch (error) {
      const status = error.code === "MOBILE_SIGNING_REQUIRED" ? 428 : 400;
      res.status(status).json({ code: error.code || "INVALID_ACTION_SCOPE", status: error.message });
    }
  });

/** Yalnız biyometriyle açılan cihaz anahtarının imzası işlem kanıtı üretir. */
router.post("/mobile/admin/authorize", ...mobileAdmin, async (req, res) => {
  try {
    if (!req.body?.nonce || !req.body?.signature) {
      const method = String(req.body?.method || "").toUpperCase();
      const path = String(req.body?.path || "");
      const legacyDeadline = req.mobileDevice.legacyAuthorizeUntil
        ? new Date(req.mobileDevice.legacyAuthorizeUntil).getTime() : 0;
      if (req.mobileDevice.publicKeyPem || legacyDeadline <= Date.now()
        || path === "/admin/mobile-devices/pairing"
        || !adminMobile.validActionScope(method, path)) {
        return res.status(428).json({ code: "MOBILE_SIGNING_REQUIRED", status: "Biometric device signing is required" });
      }
      await mobileAudit(req, "MOBILE_LEGACY_ACTION_APPROVAL", "route", null,
        { method, path, legacyAuthorizeUntil: req.mobileDevice.legacyAuthorizeUntil });
      return res.json(await mfa.grantActionReauth(req.admin.id, method, path));
    }
    const challenge = await adminMobile.verifyActionChallenge(req, req.body.nonce, req.body.signature);
    if (!challenge) return res.status(401).json({ code: "MOBILE_SIGNATURE_INVALID", status: "Device signature invalid or expired" });
    await mobileAudit(req, "MOBILE_ACTION_APPROVAL", "route", null,
      { method: challenge.method, path: challenge.path, bodyHash: challenge.bodyHash });
    res.json(await mfa.grantActionReauth(
      req.admin.id, challenge.method, challenge.path, undefined, challenge.bodyHash,
    ));
  } catch {
    res.status(503).json({ code: "AUDIT_UNAVAILABLE", status: "Action approval unavailable" });
  }
});

/**
 * Okuma penceresi: açılış biyometriğiyle (challenge → authorize, yol /mobile/admin/read-window)
 * alınan tek kullanımlık eylem kanıtı bu ucu açar; dönen jeton yalnız salt okuma uçlarında
 * X-Admin-Read-Window olarak geçerlidir. Kapatma ayrıcalık düşürür, kanıt istemez.
 */
router.post("/mobile/admin/read-window", ...mobileAdmin, admin.requireAdminActionReauth, async (req, res) => {
  try {
    const opened = await adminMobile.openReadWindow(req);
    await mobileAudit(req, "MOBILE_READ_WINDOW_OPENED", "mobile_device", req.mobileDevice.id,
      { windowId: opened.windowId, ttlSeconds: opened.expiresInSeconds });
    res.status(201).json({ status: "ok", ...opened });
  } catch (error) {
    console.error("[mobile-admin] okuma penceresi açılamadı:", error.message);
    await adminMobile.closeReadWindow(req.mobileDevice.id).catch(() => {});
    res.status(503).json({ status: "Read window unavailable", code: "READ_WINDOW_UNAVAILABLE" });
  }
});

router.delete("/mobile/admin/read-window", ...mobileAdmin, async (req, res) => {
  try {
    const closed = await adminMobile.closeReadWindow(req.mobileDevice.id);
    if (closed) await mobileAudit(req, "MOBILE_READ_WINDOW_CLOSED", "mobile_device", req.mobileDevice.id, closed);
    res.json({ status: "ok", closed: Boolean(closed) });
  } catch (error) {
    console.error("[mobile-admin] okuma penceresi kapatılamadı:", error.message);
    res.status(503).json({ status: "Read window unavailable", code: "READ_WINDOW_UNAVAILABLE" });
  }
});

router.get("/mobile/admin/session", ...mobileAdmin, async (req, res) => {
  res.json({ status: "ok", device: { id: req.mobileDevice.id, label: req.mobileDevice.label }, admin: { email: req.admin.email } });
});

router.get("/mobile/admin/alerts", ...mobileAdmin, async (req, res) => {
  try {
    // ponytail: küçük kurulum kuyruğu; 200+ kayıtta API filtreli sayfalama ekle.
    const [deployments, users, tickets] = await Promise.all([
      admin.listDeployments({ limit: 200 }), admin.listUsers({ limit: 200, scope: "PENDING" }),
      adminListTickets({ status: "WAITING_SUPPORT", limit: 100 }),
    ]);
    const alerts = [
      ...deployments.filter((d) => d.status === "FAILED").map((d) => ({ kind: "deployments", id: d.id,
        title: `${d.name} • Dağıtım başarısız`, description: d.user_email })),
      ...users.map((u) => ({ kind: "users", id: u.id, title: "Hesap doğrulama bekliyor", description: u.email })),
      ...tickets.map((t) => ({ kind: "tickets", id: t.id, title: t.subject, description: "Açık destek talebi" })),
    ];
    res.json({ alerts });
  } catch (error) {
    console.error("[mobile-admin] alerts unavailable:", error.message);
    res.status(503).json({ status: "Notifications unavailable", code: "MOBILE_ALERTS_UNAVAILABLE" });
  }
});

/** Mobil ayrıntı ekranı, liste sayfasının ilk 200 kaydına bağımlı kalmaz. */
router.get("/mobile/admin/records/:kind/:id", ...mobileAdmin, async (req, res) => {
  try {
    let record;
    if (req.params.kind === "invoices") record = await admin.getInvoice(req.params.id);
    else if (req.params.kind === "services") {
      const userId = await adminGetServiceOwner(req.params.id);
      if (userId) record = (await admin.getUserWorkspace(userId)).services.find((s) => s.id === req.params.id);
    } else return res.status(404).json({ status: "Record not found" });
    if (!record) return res.status(404).json({ status: "Record not found" });
    await mobileAudit(req, "MOBILE_RECORD_VIEW", req.params.kind, req.params.id);
    res.json({ record });
  } catch {
    res.status(503).json({ status: "Record unavailable" });
  }
});

router.delete("/mobile/admin/session", ...mobileAdmin, admin.requireAdminActionReauth, async (req, res) => {
  await adminMobile.revokeOwnDevice(req);
  await mobileAudit(req, "MOBILE_DEVICE_REVOKED", "mobile_device", req.mobileDevice.id);
  res.json({ status: "Mobile device revoked" });
});

router.get("/mobile/admin/overview", ...mobileAdmin, async (req, res) => {
  try {
    const [counts, deployments] = await Promise.all([
      admin.counts(),
      admin.listDeployments({ limit: 12 }),
    ]);
    await mobileAudit(req, "MOBILE_OVERVIEW_VIEW", "mobile_device", req.mobileDevice.id);
    res.json({ status: "ok", counts, deployments });
  } catch (error) {
    console.error("[mobile-admin] özet yüklenemedi:", error.message);
    res.status(503).json({ status: "Mobile administration unavailable", code: "MOBILE_OVERVIEW_UNAVAILABLE" });
  }
});

router.get("/mobile/admin/deployments", ...mobileAdmin, async (req, res) => {
  try {
    const deployments = await admin.listDeployments({ limit: Math.min(Number(req.query.limit) || 100, 100) });
    await mobileAudit(req, "MOBILE_DEPLOYMENT_LIST_VIEW", "mobile_device", req.mobileDevice.id, { count: deployments.length });
    res.json({ status: "ok", deployments: req.pat ? deployments.filter((d) => d.user_id === req.user.id) : deployments });
  } catch (error) {
    console.error("[mobile-admin] dağıtımlar yüklenemedi:", error.message);
    res.status(503).json({ status: "Mobile administration unavailable", code: "MOBILE_DEPLOYMENTS_UNAVAILABLE" });
  }
});

router.get("/mobile/admin/deployments/:id/repository-commits", ...mobileAdmin, async (req, res) => {
  try {
    const userId = await admin.getDeploymentOwner(req.params.id);
    if (!userId) return res.status(404).json({ status: "Deployment not found", code: "DEPLOYMENT_NOT_FOUND" });
    const commits = await listRepositoryCommits(userId, req.params.id);
    await mobileAudit(req, "MOBILE_REPOSITORY_COMMITS_VIEW", "deployment", req.params.id, { userId, count: commits.length });
    res.json({ status: "ok", commits });
  } catch (error) {
    deployErrorResponse(res, error);
  }
});

router.post("/mobile/admin/deployments/:id/repository-commits/:sha/deploy", ...mobileAdmin, admin.requireAdminActionReauth, async (req, res) => {
  try {
    const userId = await admin.getDeploymentOwner(req.params.id);
    if (!userId) return res.status(404).json({ status: "Deployment not found", code: "DEPLOYMENT_NOT_FOUND" });
    const deployment = await deployRepositoryCommit(userId, req.params.id, req.params.sha);
    await mobileAudit(req, "MOBILE_COMMIT_DEPLOY", "deployment", req.params.id, { userId, sha: req.params.sha });
    res.json({ status: "Commit deployment triggered", deployment });
  } catch (error) {
    deployErrorResponse(res, error);
  }
});

for (const action of ["deploy", "start", "stop", "restart"]) {
  router.post(`/mobile/admin/deployments/:id/${action}`, ...mobileAdmin, admin.requireAdminActionReauth, async (req, res) => {
    try {
      const userId = await admin.getDeploymentOwner(req.params.id);
      if (!userId) return res.status(404).json({ status: "Deployment not found", code: "DEPLOYMENT_NOT_FOUND" });
      const deployment = action === "deploy"
        ? await runDeploy(userId, req.params.id, { force: req.body?.force === true })
        : await controlDeployment(userId, req.params.id, action, { byUser: true });
      await mobileAudit(req, `MOBILE_DEPLOYMENT_${action.toUpperCase()}`, "deployment", req.params.id, { userId });
      res.json({ status: `Deployment ${action}`, deployment });
    } catch (error) {
      deployErrorResponse(res, error);
    }
  });
}

/**
 * Veyra yönetici alanı (docs/veyra-admin.md). Durum: kilit açık yönetici okur (jeton önekleri, anahtar yok).
 * Açma: kilit + taze yeniden doğrulama ister; 60 sn ömürlü, tek kullanımlık imzalı bağlantı döner (Veyra `/handoff`).
 * Mobil cihaz kimliği bu uçta geçmez.
 */
router.get("/admin/veyra", admin.requireAdminRead, async (req, res) => {
  try {
    res.json({ status: "ok", enabled: veyraConfig.enabled, tokens: veyraConfig.enabled ? await assistantTokenStore.listPlatform(req.admin.id) : [] });
  } catch (error) {
    console.error(`[veyra] yönetici durumu okunamadı: ${error?.code ?? error?.name}`);
    res.status(500).json({ status: "Veyra status failed", code: "VEYRA_ADMIN_FAILED" });
  }
});

// Veyra salt okunurdur ve aynı verileri panel kilit açıkken zaten gösterir: kilit yeter, ayrıca şifre+TOTP istenmez
// (istek üzerine açılır). Mobil cihaz kilidi atladığı için aşağıda ayrıca reddedilir; her açılış denetime yazılır.
router.post("/admin/veyra/open", admin.requireAdminUnlocked,
  rateLimit({ name: "admin-veyra-open", max: 20, windowSeconds: 3600, keyFrom: (req) => req.admin.id }),
  async (req, res) => {
    if (req.mobileDevice) return res.status(403).json({ status: "Not available for mobile devices", code: "VEYRA_OPEN_FORBIDDEN" });
    if (!veyraConfig.enabled) return res.status(503).json({ status: "Veyra is disabled", code: "VEYRA_DISABLED" });
    try {
      const { grant, expiresAt } = issueHandoff(veyraConfig.serviceKey);
      await admin.logAdmin(req, "VEYRA_OPEN", { targetType: "veyra", detail: { expiresAt } });
      res.json({ status: "ok", url: handoffUrl(veyraConfig, grant), expiresAt });
    } catch (error) {
      console.error(`[veyra] yönetici bağlantısı üretilemedi: ${error?.code ?? error?.name}`);
      res.status(500).json({ status: "Veyra open failed", code: "VEYRA_ADMIN_FAILED" });
    }
  });

router.get("/admin/overview", admin.requireAdminRead, async (req, res) => {
  try {
    // Ciro rakamları da counts içinde: ayrı bir sorgu RLS yüzünden sıfır
    // dönüyordu (bkz. lib/invoices.js'teki not).
    const [counts, fxRates] = await Promise.all([
      admin.counts(),
      getLiveFxRates().catch(() => null),
    ]);
    res.json({
      status: "ok",
      counts,
      fx: convertRevenueSummary(counts, fxRates),
    });
  } catch (error) {
    res.status(500).json({ status: "Error", error: error.message });
  }
});

registerAbuseSignalRoutes(router, { admin, sql, withUser });

router.get("/admin/resource-usage", admin.requireAdminRead, async (req, res) => {
  res.set("Cache-Control", "no-store");
  try { res.json({status:"ok",report:await resourceUsageReport(req.user.id,String(req.query.range||"24h"))}); }
  catch(error) { sendResourceMonitorFailure(res, error, { status: "Resource monitoring unavailable" }); }
});

// Yolculuk ve davranış raporları olay tablolarını tarar; panel bunları 30-60 sn'de bir yokluyordu ve her yoklama
// sorguları baştan çalıştırıyordu. 1 dk önbellek + tek uçuş; bayat değer anında döner, yenisi arka planda hesaplanır.
const ADMIN_LIVE_REPORT_TTL_MS = 60_000;
const ADMIN_LIVE_REPORT_STALE_MS = 24 * 60 * 60 * 1000;
const adminLiveReportCache = createReportCache({ ttlMs: ADMIN_LIVE_REPORT_TTL_MS, staleMs: ADMIN_LIVE_REPORT_STALE_MS });

router.get("/admin/product-journey", admin.requireAdminRead, async (req, res) => {
  try {
    const days = reportDays(req.query.days);
    const { value: report, generatedAt, refreshing } = await adminLiveReportCache.get(
      journeyReportKey(days), () => productJourneyReport(days, req.user.id), { fresh: req.query.fresh === "1" });
    res.json({ status: "ok", report, generatedAt: new Date(generatedAt).toISOString(), refreshing });
  } catch (error) {
    console.error("[journey] yönetim raporu oluşturulamadı:", error.message);
    res.status(500).json({ status: "Error loading product journey", code: "JOURNEY_REPORT_FAILED" });
  }
});

router.get("/admin/visitor-behavior", admin.requireAdminRead, async (req, res) => {
  try {
    const query = behaviorReportQuery(req.query);
    const { value, generatedAt, refreshing } = await adminLiveReportCache.get(behaviorReportKey(query), async () => {
      const [report, measurement] = await Promise.all([
        behaviorReport(query.days, req.user.id, query.path, query.device),
        measurementStatus(req.user.id, { enabled: behaviorEnabled() }).catch(() => null),
      ]);
      return { report, measurement };
    }, { fresh: req.query.fresh === "1" });
    res.json({
      status: "ok", enabled: behaviorEnabled(), report: value.report, measurement: value.measurement,
      generatedAt: new Date(generatedAt).toISOString(), refreshing,
    });
  } catch (error) {
    console.error("[behavior] yönetim raporu oluşturulamadı:", error.message);
    res.status(500).json({ status: "Error loading visitor behavior", code: "BEHAVIOR_REPORT_FAILED" });
  }
});

router.get("/admin/analytics/growth", admin.requireAdminRead, async (req, res) => {
  try {
    const days = Math.min(Math.max(Number(req.query.days) || 30, 1), 365);
    void adminReportWarmup.remember(req.admin.id);
    const { value, generatedAt, refreshing } = await adminReportCache.get(`growth:${days}`, () => growthReport(days, req.admin.id), { fresh: req.query.fresh === "1" });
    res.json({ status: "ok", report: value, generatedAt: new Date(generatedAt).toISOString(), refreshing });
  } catch (error) {
    console.error("[growth] rapor oluşturulamadı:", error.message);
    res.status(500).json({ status: "Error loading growth report", code: "GROWTH_REPORT_FAILED" });
  }
});

router.get("/admin/analytics/audience", admin.requireAdminRead, async (req, res) => {
  try {
    const days = Math.min(Math.max(Number(req.query.days) || 30, 1), 365);
    void backfillMissingIpGeo({ limit: 25 });
    void adminReportWarmup.remember(req.admin.id);
    const { value: report, generatedAt, refreshing } = await adminReportCache.get(`audience:${days}`, () => admin.audienceReport(req.admin.id, days), { fresh: req.query.fresh === "1" });
    res.json({ status: "ok", report, generatedAt: new Date(generatedAt).toISOString(), refreshing });
  } catch (error) {
    res.status(500).json({ status: "Error loading audience report", error: error.message });
  }
});

// Şehir kırılımı (db/180): kişi listesi maskeli e-posta içerir; her çağrı admin_audit'e yazılır (ülke kodu + adet; şehir adı, e-posta, ham IP yazılmaz).
router.get("/admin/analytics/audience/city", admin.requireAdminRead, async (req, res) => {
  const q = cityDrilldown.parseCityQuery(req.query);
  if (!q) return res.status(400).json({ status: "Invalid request", code: "CITY_QUERY_INVALID" });
  try {
    const report = await cityDrilldown.cityDrilldown(req.admin.id, q);
    await admin.logAdmin(req, "ANALYTICS_CITY_VIEW", {
      targetType: "analytics_city", detail: { country: q.country, count: report.people.length, days: q.days },
    });
    res.set("Cache-Control", "no-store");
    res.json({ status: "ok", report });
  } catch (error) {
    console.error("[analytics] şehir kırılımı okunamadı:", error.code || "UNKNOWN");
    res.status(500).json({ status: "Error", code: "CITY_DRILLDOWN_UNAVAILABLE" });
  }
});

router.get("/admin/users", admin.requireAdminRead, async (req, res) => {
  try {
    const scope = String(req.query.scope || "VERIFIED").toUpperCase();
    if (!["VERIFIED", "PENDING", "ALL"].includes(scope)) {
      return res.status(400).json({ status: "Invalid user scope", code: "INVALID_USER_SCOPE" });
    }
    const users = await admin.listUsers({
      limit: Math.min(Number(req.query.limit) || 50, 200),
      offset: Number(req.query.offset) || 0,
      search: req.query.q ? String(req.query.q).slice(0, 100) : null,
      scope,
    });
    const geoMap = await admin.listUsersGeoMap(req.admin.id, users.map((u) => u.id)).catch(() => new Map());
    const enriched = users.map((u) => {
      const geo = geoMap.get(u.id);
      return geo ? { ...u, ...geo } : u;
    });
    res.json({ status: "ok", users: enriched });
  } catch (error) {
    res.status(500).json({ status: "Error", error: error.message });
  }
});

router.get("/admin/design-partner-pilots", admin.requireAdminRead, async (_req, res) => {
  try {
    const [pilot, customers] = await Promise.all([
      admin.designPartnerPilotStatus(),
      admin.listDesignPartnerPilots(),
    ]);
    res.json({ status: "ok", pilot, customers });
  } catch (error) {
    res.status(500).json({ status: "Error", code: "PILOT_LIST_FAILED" });
  }
});

router.post(
  "/admin/users/:id/design-partner-pilot",
  admin.requireAdminActionReauth,
  reqBody(["projectName", "repoUrl"]),
  async (req, res) => {
    try {
      const purchaseProfile = await getBillingProfile(req.params.id);
      assertPurchaseProfileComplete(purchaseProfile);
      const result = await admin.grantDesignPartnerPilot(req.admin.id, req.params.id, {
        projectName: String(req.body.projectName || "").trim(),
        repoUrl: String(req.body.repoUrl || "").trim(),
        stack: req.body.stack == null ? null : String(req.body.stack).trim(),
        targetLaunchDate: req.body.targetLaunchDate || null,
      });
      await admin.logAdmin(req, "DESIGN_PARTNER_PILOT_GRANT", {
        targetType: "service",
        targetId: result.service.id,
        detail: {
          userId: req.params.id,
          projectName: result.pilot.project_name,
          repoUrl: result.pilot.repo_url,
          endsAt: result.pilot.ends_at,
        },
      });
      res.status(201).json({ status: "Design partner pilot granted", ...result });
    } catch (error) {
      if (error instanceof ProfileError && error.code === "PURCHASE_PROFILE_INCOMPLETE") {
        return res.status(400).json({
          status: error.message,
          code: error.code,
          missingFields: error.missingFields,
        });
      }
      const code = String(error.message || "PILOT_GRANT_FAILED").split("\n", 1)[0];
      const known = new Set([
        "VERIFIED_ACTIVE_CUSTOMER_REQUIRED", "GITHUB_CONNECTION_REQUIRED", "FIRST_SERVICE_REQUIRED",
        "PILOT_ALREADY_GRANTED", "PILOT_FULL", "INVALID_PROJECT_NAME",
        "INVALID_GITHUB_REPOSITORY", "INVALID_STACK", "PILOT_PLAN_UNAVAILABLE",
      ]);
      res.status(code === "PILOT_FULL" ? 409 : 400).json({
        status: "Pilot could not be granted",
        code: known.has(code) ? code : "PILOT_GRANT_FAILED",
      });
    }
  },
);

/**
 * Tek kullanıcının operasyon profili. Kimlik/vergi numarası bu rutin
 * yanıtta çözülmez veya tarayıcıya gönderilmez.
 */
router.get("/admin/users/:id", admin.requireAdminReadWindow(admin.requireAdminRead), async (req, res) => {
  try {
    const user = await admin.getUser(req.params.id);
    if (!user) return res.status(404).json({ status: "User not found" });

    await admin.logAdmin(req, "USER_VIEW", { targetType: "user", targetId: user.id });
    res.json({ status: "ok", user });
  } catch (error) {
    res.status(500).json({ status: "Error", error: error.message });
  }
});

/**
 * Güvenlik/denetim: kullanıcının kullandığı tüm IP'ler. Her görüntüleme denetim kaydına yazılır
 * (IP değerleri kayda yazılmaz; yalnız adet). Müşteri paneline açılmaz.
 */
router.get("/admin/users/:id/ip-history", admin.requireAdminRead, async (req, res) => {
  try {
    const user = await admin.getUser(req.params.id);
    if (!user) return res.status(404).json({ status: "User not found" });
    const ips = await userIpAudit.listUserIps(req.admin.id, user.id, Math.min(Number(req.query.limit) || 200, 500));
    await admin.logAdmin(req, "USER_IP_HISTORY_VIEW", { targetType: "user", targetId: user.id, detail: { count: ips.length } });
    res.json({ status: "ok", retentionDays: userIpAudit.ipRetentionDays(), ips });
  } catch (error) {
    res.status(500).json({ status: "Error", error: error.message });
  }
});

/**
 * Bir IP'yi kullanan hesaplar (çoklu hesap/proxy tespiti). Tam IP eşleşmesi.
 * Denetim kaydına ham IP yazılmaz; aranan IP'nin kısa SHA-256 özeti yazılır.
 */
router.get("/admin/ip-lookup", admin.requireAdminRead, async (req, res) => {
  try {
    const ip = userIpAudit.normalizeIpQuery(req.query.ip);
    if (!ip) return res.status(400).json({ status: "A full IPv4 or IPv6 address is required", code: "INVALID_IP" });
    const accounts = await userIpAudit.listIpAccounts(req.admin.id, ip, Math.min(Number(req.query.limit) || 100, 200));
    await admin.logAdmin(req, "IP_ACCOUNTS_LOOKUP", {
      targetType: "ip_lookup",
      targetId: crypto.createHash("sha256").update(ip).digest("hex").slice(0, 16),
      detail: { count: accounts.length },
    });
    res.json({ status: "ok", ip, accounts });
  } catch (error) {
    res.status(500).json({ status: "Error", error: error.message });
  }
});

/**
 * Şifreli kimlik/vergi bilgisini yalnız doğrulanmış bir resmi talep veya
 * hukuki yükümlülük için, yeniden doğrulama ve zorunlu referansla çözer.
 * Hassas değer denetim kaydına asla yazılmaz.
 */
router.post(
  "/admin/users/:id/identity-disclosure",
  admin.requireAdminActionReauth,
  reqBody(["legalReference"]),
  async (req, res) => {
    try {
      const legalReference = String(req.body.legalReference || "").trim().slice(0, 500);
      if (legalReference.length < 10) {
        return res.status(400).json({
          status: "A specific legal request reference is required",
          code: "LEGAL_REFERENCE_REQUIRED",
        });
      }

      const user = await admin.getUser(req.params.id, { includeSensitiveIdentity: true });
      if (!user) return res.status(404).json({ status: "User not found" });

      await admin.logAdmin(req, "IDENTITY_DISCLOSURE", {
        targetType: "user",
        targetId: user.id,
        detail: { legalReference },
      });

      res.json({
        status: "ok",
        identity: {
          type: isTurkeyCountry(user.country) ? "TCKN" : "IDENTITY_OR_TAX_ID",
          value: user.social_security_number,
        },
      });
    } catch (error) {
      res.status(500).json({ status: "Error", error: error.message });
    }
  },
);

/** Müşterinin hizmet, dağıtım, ödeme ve erişim geçmişini tek ekranda toplar. */
router.get("/admin/users/:id/workspace", admin.requireAdminReadWindow(admin.requireAdminRead), async (req, res) => {
  try {
    const user = await admin.getUser(req.params.id);
    if (!user) return res.status(404).json({ status: "User not found" });

    const [workspace, audience] = await Promise.all([
      admin.getUserWorkspace(user.id),
      admin.getUserGeoDetail(req.admin.id, user.id).catch(() => null),
    ]);
    await admin.logAdmin(req, "USER_WORKSPACE_VIEW", { targetType: "user", targetId: user.id });
    res.json({ status: "ok", user, audience, ...workspace });
  } catch (error) {
    res.status(500).json({ status: "Error", error: error.message });
  }
});

/**
 * Destek ekibi müşterinin etkin konteyner hizmetine, onun hesabına geçmeden
 * yalnız public/kurum içi bir kaynaktan yeni uygulama ekleyebilir.
 * GitHub/GitLab özel kaynakları müşterinin kendi bağlantısıyla kalır.
 */
router.post(
  "/admin/users/:id/deployments",
  admin.requireAdminActionReauth,
  reqBody(["serviceId", "repoUrl"]),
  async (req, res) => {
    try {
      const user = await admin.getUser(req.params.id);
      if (!user) return res.status(404).json({ status: "User not found", code: "USER_NOT_FOUND" });

      const created = await createDeployment(user.id, req.body.serviceId, {
        ...req.body,
        // Yönetici, müşterinin özel Git sağlayıcı erişimini devralmaz.
        source: "public",
      }, { publicOnly: true });
      // Yeni uygulama yalnız Coolify kaydı olarak kalmasın: aynı, taze
      // yönetici onayıyla ilk derlemeyi de başlat. Böylece destek ekibinin
      // ayrıca ikinci bir "deploy" işlemi yapması gerekmez.
      const deployment = await runDeploy(user.id, created.id);
      await admin.logAdmin(req, "DEPLOYMENT_CREATE_FOR_CUSTOMER", {
        targetType: "deployment",
        targetId: deployment.id,
        detail: {
          userId: user.id,
          serviceId: deployment.service_id,
          source: deployment.source_provider,
          initialDeploy: true,
        },
      });
      res.status(201).json({ status: "Deployment created and build started", deployment });
    } catch (error) {
      deployErrorResponse(res, error);
    }
  },
);

/** Yönetici, sahipliği değiştirmeden müşterinin uygulama kaynağını günceller. */
router.patch(
  "/admin/deployments/:id/source",
  admin.requireAdminActionReauth,
  reqBody(["name", "repoUrl", "branch"]),
  async (req, res) => {
    try {
      const userId = await admin.getDeploymentOwner(req.params.id);
      if (!userId) {
        return res.status(404).json({ status: "Deployment not found", code: "DEPLOYMENT_NOT_FOUND" });
      }
      const before = await findDeployment(userId, req.params.id);
      if (!before) {
        return res.status(404).json({ status: "Deployment not found", code: "DEPLOYMENT_NOT_FOUND" });
      }
      const deployment = await updateAdminPublicDeploymentSource(userId, req.params.id, req.body);
      await admin.logAdmin(req, "DEPLOYMENT_SOURCE_UPDATE", {
        targetType: "deployment",
        targetId: deployment.id,
        detail: {
          userId,
          source: deployment.source_provider,
          from: { repoUrl: before.repo_url, branch: before.branch },
          to: { repoUrl: deployment.repo_url, branch: deployment.branch },
        },
      });
      res.json({ status: "Deployment updated", deployment });
    } catch (error) {
      deployErrorResponse(res, error);
    }
  },
);

/**
 * Yönetici elle çalışma zamanı geçişi (COOLIFY <-> ENGINE). Bayrak kapalıysa (ENGINE_RUNTIME_ENABLED) reddedilir.
 * ENGINE'e geçiş yalnız iş yükünü kurar; Coolify'a dokunmaz, trafik taşımaz. confirm = dağıtım adı.
 * Kalıcı depolaması olan projede ilk istek 409 + volumes döner; veri sunucuda kopyalanınca volumesCopied: true ile yinelenir.
 */
router.post(
  "/admin/deployments/:id/runtime",
  admin.requireAdminActionReauth,
  reqBody(["runtime", "confirm"]),
  async (req, res) => {
    try {
      const userId = await admin.getDeploymentOwner(req.params.id);
      if (!userId) return res.status(404).json({ status: "Deployment not found", code: "DEPLOYMENT_NOT_FOUND" });
      const result = await switchDeploymentRuntime(userId, req.params.id, {
        runtime: req.body.runtime, confirm: req.body.confirm, volumesCopied: req.body.volumesCopied === true,
      });
      await admin.logAdmin(req, "DEPLOYMENT_RUNTIME_SWITCH", {
        targetType: "deployment", targetId: req.params.id,
        detail: { userId, runtime: result.runtime, workloadId: result.workloadId, changed: result.changed },
      });
      res.json({ status: "Runtime updated", ...result });
    } catch (error) {
      if (error?.name === "RuntimeSwitchError") {
        return res.status(error.status).json({ status: error.message, code: error.code, ...(error.blockers ? { blockers: error.blockers } : {}), ...(error.volumes ? { volumes: error.volumes } : {}) });
      }
      deployErrorResponse(res, error);
    }
  },
);

/** Her projenin motora geçip geçemeyeceği ve engelleri. Salt okunur; arka planda toplanır, `complete: false` iken yeniden çağrılır. */
const READINESS_LIST_LIMIT = 10_000;
const runtimeReadiness = deploymentReadinessReport(() => admin.listDeployments({ limit: READINESS_LIST_LIMIT }));
router.get("/admin/runtime-readiness", admin.requireAdminRead, async (req, res) => {
  try {
    const report = await runtimeReadiness();
    await admin.logAdmin(req, "RUNTIME_READINESS_VIEW", { targetType: "runtime_readiness", detail: report.totals });
    res.set("Cache-Control", "no-store");
    res.json({ status: "ok", ...report });
  } catch (error) {
    console.error("[runtime-readiness] rapor okunamadı:", error.code || error.message);
    res.status(500).json({ status: "Error", code: "RUNTIME_READINESS_UNAVAILABLE" });
  }
});

/** GitHub/GitLab bağlantısını Gitea adayına güvenle geçirir; ilk istek trafik değiştirmez. */
router.post(
  "/admin/deployments/:id/source-migrations",
  admin.requireAdminActionReauth,
  reqBody(["repoUrl", "branch"]),
  async (req, res) => {
    try {
      const userId = await admin.getDeploymentOwner(req.params.id);
      if (!userId) return res.status(404).json({ status: "Deployment not found", code: "DEPLOYMENT_NOT_FOUND" });
      const migration = await startAdminGiteaSourceMigration(userId, req.params.id, req.body);
      await admin.logAdmin(req, "DEPLOYMENT_SOURCE_MIGRATION_START", {
        targetType: "deployment", targetId: req.params.id,
        detail: { userId, repoUrl: migration.source_repo_url, branch: migration.source_branch },
      });
      res.status(201).json({ status: "Gitea candidate build started", migration });
    } catch (error) {
      deployErrorResponse(res, error);
    }
  },
);

router.get("/admin/deployments/:id/source-migration", admin.requireAdminRead, async (req, res) => {
  try {
    const userId = await admin.getDeploymentOwner(req.params.id);
    if (!userId) return res.status(404).json({ status: "Deployment not found", code: "DEPLOYMENT_NOT_FOUND" });
    res.json({ migration: await getAdminSourceMigration(userId, req.params.id) });
  } catch (error) {
    deployErrorResponse(res, error);
  }
});

/** Aday build sağlıklıysa alan adlarını yeni Gitea uygulamasına aktarır. */
router.post(
  "/admin/deployments/:id/source-migration/cutover",
  admin.requireAdminActionReauth,
  async (req, res) => {
    try {
      const userId = await admin.getDeploymentOwner(req.params.id);
      if (!userId) return res.status(404).json({ status: "Deployment not found", code: "DEPLOYMENT_NOT_FOUND" });
      const deployment = await completeAdminSourceMigration(userId, req.params.id);
      await admin.logAdmin(req, "DEPLOYMENT_SOURCE_MIGRATION_CUTOVER", {
        targetType: "deployment", targetId: deployment.id, detail: { userId },
      });
      res.json({ status: "Gitea source migration completed", deployment });
    } catch (error) {
      deployErrorResponse(res, error);
    }
  },
);

const publicExposure = makePublicExposure({
  getOwner: (deploymentId) => admin.getDeploymentOwner(deploymentId),
  findDeployment,
  withUser,
  takenHosts: (hosts) => sql`SELECT host FROM public_domains_taken(${sql.array(hosts)})`,
  coolify: coolifyApi,
  baseDomainsFor: (deployment) => (deployment.custom_domain
    ? customDomainUrlList(deployment.custom_domain, deployment.domain, { includeWww: deployment.custom_domain_www !== false })
    : [String(deployment.domain).replace(/\/+$/, "")]),
});

const publicExposureFailure = (res, error) => {
  if (error instanceof PublicExposureError) {
    return res.status(error.status).json({ status: error.message, code: error.code, ...error.extra });
  }
  return deployErrorResponse(res, error);
};

// Yalnız yönetici + tazelenmiş işlem kanıtı (requireAdminActionReauth) + denetim kaydı. Internal dışında 404.
router.post("/admin/deployments/:id/public", internalModeOnly, admin.requireAdminActionReauth, async (req, res) => {
  try {
    const body = req.body ?? {};
    if (typeof body.enabled !== "boolean") {
      return res.status(400).json({ status: "enabled must be true or false", code: "PUBLIC_EXPOSURE_INVALID" });
    }
    if (body.subdomain !== undefined && body.subdomain !== null && typeof body.subdomain !== "string") {
      return res.status(400).json({ status: "Invalid subdomain", code: "PUBLIC_SUBDOMAIN_INVALID" });
    }
    const result = body.enabled
      ? await publicExposure.enable(req.admin.id, req.params.id, { subdomain: body.subdomain || undefined })
      : await publicExposure.disable(req.admin.id, req.params.id);
    if (result.changed) {
      await admin.logAdmin(req, body.enabled ? "DEPLOYMENT_PUBLIC_EXPOSE" : "DEPLOYMENT_PUBLIC_UNEXPOSE", {
        targetType: "deployment", targetId: req.params.id,
        detail: { publicUrl: result.publicUrl ?? null, previousHost: result.previousHost ?? null },
      });
    }
    res.json({ status: body.enabled ? "Public access enabled" : "Public access disabled", publicUrl: result.publicUrl ?? null, deployment: stripInternalDeploymentFields(result.deployment) });
  } catch (error) { publicExposureFailure(res, error); }
});

router.get("/admin/public-apps", internalModeOnly, admin.requireAdminUnlocked, async (req, res) => {
  try {
    await reconcileInternalPublicExposure();
    const rows = await sql`SELECT * FROM admin_list_public_apps()`;
    res.set("Cache-Control", "no-store");
    res.json({ apps: rows.map((row) => publicAppView(row)) });
  } catch (error) {
    console.error("[public-apps]", error?.message);
    res.status(500).json({ status: "Error", code: "PUBLIC_APPS_FAILED" });
  }
});

const internalAccounts = makeInternalAccountService({
  sql,
  hashPassword: (password) => bcrypt.hash(password, 10),
  afterAccessChange: async (userId, { revokeSessions }) => {
    await internalAccountGate.invalidate(userId);
    if (!revokeSessions) return;
    await Promise.all([
      revokeAllSessions(userId),
      revokeAllAccessTokensForUser(userId),
      mfa.revokeUnlock(userId),
      mfa.revokeReauth(userId),
      revokeAllAgentCredentials(userId),
    ]);
  },
});

const internalAccountFailure = (res, error) => {
  if (error instanceof InternalAccountError) {
    return res.status(error.status).json({ status: error.message === error.code ? error.code : error.message, code: error.code });
  }
  console.error("[internal-accounts]", error?.message);
  return res.status(500).json({ status: "Error", code: "INTERNAL_ACCOUNT_FAILED" });
};
const uuidOnly = (value) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(value));

router.get("/admin/internal-accounts", internalModeOnly, admin.requireAdminUnlocked, async (req, res) => {
  try {
    return res.json({ accounts: await internalAccounts.list() });
  } catch (error) { return internalAccountFailure(res, error); }
});

router.post("/admin/internal-accounts", internalModeOnly, admin.requireAdminActionReauth, async (req, res) => {
  try {
    const result = await internalAccounts.create(req.admin.id, req.body ?? {});
    await admin.logAdmin(req, "INTERNAL_ACCOUNT_CREATE", {
      targetType: "user", targetId: result.account.id,
      detail: { username: result.account.username, role: result.account.role, expiresAt: result.account.expiresAt },
    });
    res.set("Cache-Control", "no-store");
    return res.status(201).json(result);
  } catch (error) { return internalAccountFailure(res, error); }
});

router.patch("/admin/internal-accounts/:id", internalModeOnly, admin.requireAdminActionReauth, async (req, res) => {
  try {
    if (!uuidOnly(req.params.id)) throw new InternalAccountError("ACCOUNT_NOT_FOUND", 404);
    const { account, patch, previous } = await internalAccounts.update(req.params.id, req.body ?? {}, { actorId: req.admin.id });
    const action = patch.setRole ? "INTERNAL_ACCOUNT_ROLE_CHANGE"
      : patch.setDisabled ? (patch.disabled ? "INTERNAL_ACCOUNT_DISABLE" : "INTERNAL_ACCOUNT_ENABLE")
        : "INTERNAL_ACCOUNT_EXPIRY_CHANGE";
    await admin.logAdmin(req, action, {
      targetType: "user", targetId: account.id,
      detail: patch.setRole ? { username: account.username, from: previous.role, to: account.role }
        : patch.setDisabled ? { username: account.username, disabled: patch.disabled }
          : { username: account.username, from: previous.expiresAt, to: account.expiresAt },
    });
    return res.json({ account });
  } catch (error) { return internalAccountFailure(res, error); }
});

router.post("/admin/internal-accounts/:id/reset-password", internalModeOnly, admin.requireAdminActionReauth, async (req, res) => {
  try {
    if (!uuidOnly(req.params.id)) throw new InternalAccountError("ACCOUNT_NOT_FOUND", 404);
    const result = await internalAccounts.resetPassword(req.params.id, { actorId: req.admin.id });
    await admin.logAdmin(req, "INTERNAL_ACCOUNT_RESET_PASSWORD", { targetType: "user", targetId: req.params.id, detail: { sessionsRevoked: true } });
    res.set("Cache-Control", "no-store");
    return res.json(result);
  } catch (error) { return internalAccountFailure(res, error); }
});

// Mevcut Coolify kaynağını (n8n, GlitchTip, Uptime Kuma ...) bir panel kullanıcısına bağlama. Bağlama yalnız panel satırı
// ekler; "kaldır" yalnız o satırı siler. Coolify'a hiçbir yazma/silme çağrısı yapılmaz (yalnız okuma).
const adoptedResources = makeAdoptedResources({
  sql,
  withUser,
  coolify: coolifyClient,
  ensureTargetService: makeEnsureTargetService({ sql, withUser, createProject: createInternalProject }),
});

const adoptFailure = (res, error) => {
  if (error instanceof AdoptError) return res.status(error.status).json({ status: error.message, code: error.code });
  if (error?.name === "CoolifyError") {
    console.error(`[adopt] coolify ${error.status} ${error.message}`);
    return res.status(502).json({ status: "Coolify unavailable", code: "COOLIFY_UNAVAILABLE" });
  }
  console.error("[adopt]", error?.message);
  return res.status(500).json({ status: "Error", code: "ADOPT_FAILED" });
};

router.get("/admin/adoptable", internalModeOnly, admin.requireAdminUnlocked, async (_req, res) => {
  try {
    const [adoptable, adopted] = await Promise.all([adoptedResources.listAdoptable(), adoptedResources.listAdopted()]);
    return res.json({ adoptable, adopted });
  } catch (error) { return adoptFailure(res, error); }
});

router.post("/admin/adopt", internalModeOnly, admin.requireAdminUnlocked, async (req, res) => {
  try {
    const body = req.body ?? {};
    const result = await adoptedResources.adopt({
      coolifyUuid: body.coolify_uuid, kind: body.kind, userId: body.user_id, name: body.name,
    });
    await admin.logAdmin(req, "RESOURCE_ADOPT", {
      targetType: "deployment", targetId: result.id,
      detail: { userId: result.userId, kind: result.kind, coolifyUuid: result.coolifyUuid, name: result.name },
    });
    return res.status(201).json({ deployment: result });
  } catch (error) { return adoptFailure(res, error); }
});

router.delete("/admin/adopt/:deploymentId", internalModeOnly, admin.requireAdminUnlocked, async (req, res) => {
  try {
    const result = await adoptedResources.detach(req.params.deploymentId);
    await admin.logAdmin(req, "RESOURCE_DETACH", {
      targetType: "deployment", targetId: result.id,
      detail: { userId: result.userId, coolifyUuid: result.coolifyUuid, name: result.name },
    });
    return res.json({ status: "Detached", id: result.id });
  } catch (error) { return adoptFailure(res, error); }
});

router.get("/admin/pm2/hosts", internalModeOnly, admin.requireAdminUnlocked, async (_req, res) => {
  try {
    return res.json({ hosts: await listPm2Hosts() });
  } catch (error) { return pm2ErrorResponse(res, error); }
});

router.get("/admin/pm2/processes", internalModeOnly, admin.requireAdminUnlocked, async (req, res) => {
  try {
    const host = resolveHost(req.query.host);
    return res.json(await bridgeItemOwners.adminList(host.id));
  } catch (error) { return pm2ErrorResponse(res, error); }
});

// Sahiplik: yönetici bir makinedeki pm2 sürecini / Windows servisini bir kullanıcıya atar; kullanıcı kendi öğelerini /my/host-services'ten yönetir.
router.put("/admin/pm2/owner", internalModeOnly, admin.requireAdminUnlocked, async (req, res) => {
  try {
    const body = req.body ?? {};
    const userId = body.user_id === undefined || body.user_id === null || body.user_id === "" ? null : String(body.user_id);
    const result = await bridgeItemOwners.assign({ host: body.host, kind: body.kind, name: body.name, userId, adminId: req.admin.id });
    await admin.logAdmin(req, userId ? "PM2_OWNER_ASSIGN" : "PM2_OWNER_CLEAR", {
      targetType: "pm2", targetId: result.name, detail: { host: result.host, kind: result.kind, userId },
    });
    return res.json(result);
  } catch (error) { return pm2ErrorResponse(res, error); }
});

router.post("/admin/pm2/owner/bulk", internalModeOnly, admin.requireAdminUnlocked, async (req, res) => {
  try {
    const body = req.body ?? {};
    const result = await bridgeItemOwners.assignAll({ host: body.host, kind: body.kind, userId: body.user_id ? String(body.user_id) : null, adminId: req.admin.id });
    await admin.logAdmin(req, "PM2_OWNER_ASSIGN_BULK", {
      targetType: "pm2", targetId: result.host, detail: { host: result.host, kind: result.kind, userId: String(body.user_id), count: result.count, names: result.names.slice(0, 200) },
    });
    return res.json({ host: result.host, kind: result.kind, count: result.count });
  } catch (error) { return pm2ErrorResponse(res, error); }
});

router.post("/admin/pm2/processes/:name/:action", internalModeOnly, admin.requireAdminActionReauth, async (req, res) => {
  try {
    const host = resolveHost(req.body?.host ?? req.query.host);
    const kind = validateKind(req.body?.kind ?? req.query.kind);
    await admin.logAdmin(req, "PM2_PROCESS_CONTROL", {
      targetType: "pm2", targetId: req.params.name, detail: { host: host.id, kind, action: req.params.action },
    });
    return res.json(await controlPm2Process(req.params.name, req.params.action, { host: host.id, kind }));
  } catch (error) { return pm2ErrorResponse(res, error); }
});

router.get("/admin/pm2/processes/:name/logs", internalModeOnly, admin.requireAdminReadWindow(admin.requireAdminRead), async (req, res) => {
  try {
    const host = resolveHost(req.query.host);
    const kind = validateKind(req.query.kind);
    await admin.logAdmin(req, "PM2_LOGS_READ", { targetType: "pm2", targetId: req.params.name, detail: { host: host.id, kind } });
    return res.json(await readPm2Logs(req.params.name, req.query.lines, { host: host.id, kind }));
  } catch (error) { return pm2ErrorResponse(res, error); }
});

// Erişim haritası (Internal): kim hangi projeye/servise nereden ve nasıl eriştiği. Yalnız yönetici; IP'ler kişisel veridir
// (KVKK: 30 gün saklanır, ACCESS_RETENTION_DAYS). Veri köprülerden gelir (access-poller.js); yapılandırma yoksa boş döner.
const accessMap = makeAccessMap({
  run: sqlRunner(sql),
  geo: makeGeoLookup(),
  hostNames: () => new Map(pm2Hosts().map((host) => [host.id, host.name])),
});
const accessFailure = (res, error) => {
  if (error instanceof AccessError) return res.status(error.status).json({ status: error.code, code: error.code });
  console.error("[access]", error?.message);
  return res.status(500).json({ status: "Error", code: "ACCESS_FAILED" });
};
const accessRange = (req) => (["24h", "7d", "30d"].includes(String(req.query.range)) ? String(req.query.range) : "24h");

router.get("/admin/access/summary", internalModeOnly, admin.requireAdminUnlocked, async (req, res) => {
  try {
    const range = accessRange(req);
    await admin.logAdmin(req, "ACCESS_MAP_VIEW", { targetType: "access", targetId: "summary", detail: { range } });
    res.set("Cache-Control", "no-store");
    return res.json(await accessMap.summary(range));
  } catch (error) { return accessFailure(res, error); }
});

router.get("/admin/access/project/:deploymentId", internalModeOnly, admin.requireAdminUnlocked, async (req, res) => {
  try {
    if (!uuidOnly(req.params.deploymentId)) throw new AccessError("PROJECT_NOT_FOUND", 404);
    const range = accessRange(req);
    await admin.logAdmin(req, "ACCESS_MAP_VIEW", { targetType: "deployment", targetId: req.params.deploymentId, detail: { range } });
    res.set("Cache-Control", "no-store");
    return res.json(await accessMap.project(req.params.deploymentId, range));
  } catch (error) { return accessFailure(res, error); }
});

router.get("/admin/access/connections", internalModeOnly, admin.requireAdminUnlocked, async (req, res) => {
  try {
    const range = accessRange(req);
    await admin.logAdmin(req, "ACCESS_MAP_VIEW", { targetType: "access", targetId: "connections", detail: { range } });
    res.set("Cache-Control", "no-store");
    return res.json(await accessMap.connections(range));
  } catch (error) { return accessFailure(res, error); }
});

router.post("/admin/users/:id/status", admin.requireAdminActionReauth, reqBody(["status"]), async (req, res) => {
  const status = String(req.body.status).toUpperCase();

  try {
    // Yönetici kendi hesabını askıya alıp kendini kilitlemesin.
    if (req.params.id === req.admin.id && status !== "ACTIVE") {
      return res.status(400).json({
        status: "You cannot suspend your own account",
        code: "SELF_SUSPEND",
      });
    }

    const ok = await admin.setUserStatus(req.params.id, status);
    if (!ok) return res.status(404).json({ status: "User not found" });

    // Durum değişikliği mevcut tüm cihazları anında keser. Özellikle askıya
    // alınmış bir yönetici eski access token/kilit ile devam edememeli.
    await Promise.all([
      revokeAllSessions(req.params.id),
      revokeAllAccessTokensForUser(req.params.id),
      mfa.revokeUnlock(req.params.id),
      mfa.revokeReauth(req.params.id),
      revokeAllAgentCredentials(req.params.id),
    ]);

    // Askıdaki hesabın hizmetleri de durur; yeniden açılışta yönetici tek tek açar.
    const suspendedServiceIds = await suspendServicesForUser(req.params.id, status, {
      listServices: (userId) => listActiveOwnedServices(withUser, userId),
      setServiceStatus: admin.setServiceStatus,
      stopDeployments: stopAllForService,
      stopAccountDeployments: stopAllForAccount,
      stopDatabases: stopAllManagedDatabasesForService,
      sweepAccount: (userId) => sweepSuspendedAccountResources({ userId }),
    });

    await admin.logAdmin(req, "USER_STATUS", {
      targetType: "user",
      targetId: req.params.id,
      detail: { status, suspendedServiceIds },
    });
    res.json({ status: "Status updated", suspendedServiceIds });
  } catch (error) {
    res.status(400).json({ status: "Error", error: error.message });
  }
});

/**
 * Yöneticiden şifre sıfırlama — iki yol:
 *   `link`  : kullanıcıya standart sıfırlama bağlantısı gider (önerilen;
 *             hiçbir yerde düz metin şifre durmaz)
 *   `temp`  : geçici şifre atanır, YALNIZCA yöneticiye bir kez gösterilir,
 *             kullanıcı ilk girişte değiştirmek zorunda kalır
 *
 * İkisinde de kullanıcının tüm oturumları düşüyor ve kendisine bildirim
 * e-postası gidiyor.
 */
router.post("/admin/users/:id/reset-password", admin.requireAdminActionReauth, async (req, res) => {
  const mode = req.body?.mode === "temp" ? "temp" : "link";

  try {
    const user = await admin.getUser(req.params.id);
    if (!user) return res.status(404).json({ status: "User not found" });

    if (mode === "temp") {
      const { tempPassword } = await assignTempPassword(user.id);
      await admin.logAdmin(req, "PASSWORD_RESET", {
        targetType: "user",
        targetId: user.id,
        detail: { mode: "temp" },
      });
      // Geçici şifre yalnızca bu yanıtta; hiçbir yere kaydedilmiyor.
      return res.json({ status: "Temporary password created", tempPassword });
    }

    await requestReset(user.email, { ip: clientIp(req) });
    await admin.logAdmin(req, "PASSWORD_RESET", {
      targetType: "user",
      targetId: user.id,
      detail: { mode: "link" },
    });
    res.json({ status: "Reset link sent" });
  } catch (error) {
    console.error("[admin] şifre sıfırlanamadı:", error);
    res.status(500).json({ status: "Error" });
  }
});

const newsletterFailure = (res, error) => {
  if (error instanceof newsletter.NewsletterError) return res.status(error.status).json({ status: "Error", code: error.code });
  console.error(`[newsletter] ${error.message}`);
  return res.status(500).json({ status: "Error", code: "NEWSLETTER_FAILED" });
};

router.get("/admin/newsletter/audience", admin.requireAdminRead, async (req, res) => {
  try {
    const kind = String(req.query.kind || "NOTICE").toUpperCase();
    if (!["MARKETING", "NOTICE"].includes(kind)) return res.status(400).json({ status: "Invalid kind", code: "INVALID_KIND" });
    res.json({ status: "ok", ...(await newsletter.audienceSummary(kind)) });
  } catch (error) { newsletterFailure(res, error); }
});

const newsletterTranslateLimiter = rateLimit({
  name: "newsletter-translate", max: 30, windowSeconds: 3600, keyFrom: (req) => req.admin?.id ?? clientIp(req),
});
router.post("/admin/newsletter/translate", admin.requireAdminUnlocked, newsletterTranslateLimiter, reqBody(["sourceLang", "subject", "body"]), async (req, res) => {
  const { sourceLang, subject, body, targets } = req.body;
  if (typeof sourceLang !== "string" || !isTranslationSource(sourceLang)) return res.status(400).json({ status: "Invalid language", code: "INVALID_LANGUAGE" });
  if (typeof subject !== "string" || typeof body !== "string" || !subject.trim() || !body.trim()) return res.status(400).json({ status: "Invalid content", code: "CONTENT_REQUIRED" });
  if (subject.length > SUBJECT_MAX || body.length > BODY_MAX) return res.status(400).json({ status: "Invalid content", code: "CONTENT_TOO_LONG" });
  if (targets !== undefined && (!Array.isArray(targets) || targets.some((lang) => !NEWSLETTER_LANGUAGES.includes(lang)))) {
    return res.status(400).json({ status: "Invalid language", code: "INVALID_LANGUAGE" });
  }
  try {
    const translations = await translateCopy({ sourceLang, subject: subject.trim(), body, targets });
    res.json({ status: "ok", translations });
  } catch (error) {
    if (error instanceof TranslationError) return res.status(error.status).json({ status: "Error", code: error.code });
    console.error(`[newsletter] çeviri hatası: ${error.name}`);
    res.status(502).json({ status: "Error", code: "TRANSLATION_FAILED" });
  }
});

router.get("/admin/newsletter/campaigns", admin.requireAdminRead, async (_req, res) => {
  try { res.json({ status: "ok", campaigns: (await newsletter.listCampaigns()).map((row) => ({ ...row, running: newsletter.isRunning(row.id) })) }); } catch (error) { newsletterFailure(res, error); }
});

router.post("/admin/newsletter/campaigns", admin.requireAdminUnlocked, reqBody(["kind", "subjects", "bodies"]), async (req, res) => {
  const content = validateCampaignContent({ kind: String(req.body.kind).toUpperCase(), subjects: req.body.subjects, bodies: req.body.bodies });
  if (!content.ok) return res.status(400).json({ status: "Invalid campaign", code: content.code });
  try {
    const campaign = await newsletter.createCampaign({ kind: String(req.body.kind).toUpperCase(), subjects: content.subjects, bodies: content.bodies, adminId: req.admin.id });
    await admin.logAdmin(req, "NEWSLETTER_DRAFT", { targetType: "newsletter_campaign", targetId: campaign.id });
    res.status(201).json({ status: "ok", campaign });
  } catch (error) { newsletterFailure(res, error); }
});

router.post("/admin/newsletter/campaigns/:id/test", admin.requireAdminActionReauth, async (req, res) => {
  if (!uuidParam.test(req.params.id)) return res.status(404).json({ status: "Not found" });
  try {
    const campaign = await newsletter.getCampaign(req.params.id);
    if (!campaign) return res.status(404).json({ status: "Not found" });
    // Test postası yalnızca yöneticinin kendi doğrulanmış adresine gider.
    const language = ["tr", "en", "zh", "de", "fr"].includes(req.body?.language) ? req.body.language : "tr";
    const result = await newsletter.sendTest(campaign, { to: req.admin.email, language });
    await admin.logAdmin(req, "NEWSLETTER_TEST", { targetType: "newsletter_campaign", targetId: campaign.id, detail: { language: result.language } });
    res.json({ status: "Test sent", language: result.language });
  } catch (error) { newsletterFailure(res, error); }
});

router.post("/admin/newsletter/campaigns/:id/cancel", admin.requireAdminActionReauth, async (req, res) => {
  if (!uuidParam.test(req.params.id)) return res.status(404).json({ status: "Not found" });
  try {
    await newsletter.cancelCampaign(req.params.id);
    await admin.logAdmin(req, "NEWSLETTER_CANCEL", { targetType: "newsletter_campaign", targetId: req.params.id });
    res.json({ status: "Cancelled" });
  } catch (error) { newsletterFailure(res, error); }
});

router.delete("/admin/newsletter/campaigns/:id", admin.requireAdminActionReauth, async (req, res) => {
  if (!uuidParam.test(req.params.id)) return res.status(404).json({ status: "Not found" });
  try {
    await newsletter.deleteCampaign(req.params.id);
    await admin.logAdmin(req, "NEWSLETTER_DELETE", { targetType: "newsletter_campaign", targetId: req.params.id });
    res.json({ status: "Deleted" });
  } catch (error) { newsletterFailure(res, error); }
});

router.post("/admin/newsletter/campaigns/:id/send", admin.requireAdminActionReauth, async (req, res) => {
  if (!uuidParam.test(req.params.id)) return res.status(404).json({ status: "Not found" });
  try {
    const campaign = await newsletter.getCampaign(req.params.id);
    if (!campaign) return res.status(404).json({ status: "Not found" });
    const audience = await newsletter.audienceSummary(campaign.kind);
    await newsletter.startCampaign(campaign.id);
    await admin.logAdmin(req, "NEWSLETTER_SEND", { targetType: "newsletter_campaign", targetId: campaign.id, detail: { kind: campaign.kind, recipients: audience.total } });
    res.status(202).json({ status: "Sending", recipients: audience.total });
  } catch (error) { newsletterFailure(res, error); }
});

router.get("/admin/services", admin.requireAdminRead, async (req, res) => {
  try {
    const services = await admin.listServices({
      limit: Number(req.query.limit) || 100,
      offset: Number(req.query.offset) || 0,
      status: req.query.status || null,
    });
    res.json({ status: "ok", services });
  } catch (error) {
    res.status(500).json({ status: "Error", error: error.message });
  }
});

router.get("/admin/backups", admin.requireAdminRead, async (req, res) => {
  if (process.env.PROJECT_BACKUPS_ENABLED !== "true") return res.status(404).json({ status: "Proje yedekleri henüz açık değil", code: "FEATURE_DISABLED" });
  res.set("Cache-Control", "no-store");
  try { res.json({ status: "ok", ...(await adminBackupOverview()) }); }
  catch (error) {
    console.error("[admin] yedek görünümü yüklenemedi:", error.message);
    res.status(503).json({ status: "Backup overview unavailable" });
  }
});

router.get("/admin/databases", admin.requireAdminRead, async (req, res) => {
  try {
    const databases = await admin.listDatabases();
    const engines = {};
    for (const database of databases) engines[database.engine] = (engines[database.engine] || 0) + 1;
    res.json({ status: "ok", databases, total: databases.length, engines, platformLogsAvailable: Boolean(process.env.COOLIFY_POSTGRES_UUID) });
  } catch (error) {
    console.error("[admin] veritabanı envanteri yüklenemedi:", error.message);
    res.status(503).json({ status: "Database inventory unavailable" });
  }
});

/**
 * Yönetici, müşterinin yönetilen veritabanına tarayıcı aracıyla (Adminer / phpMyAdmin / Mongo / Redis) bağlanır.
 * Bağlantı sırrı tarayıcıya verilmez: müşteri akışıyla aynı kısa ömürlü, tek kullanımlık bilet kullanılır.
 * Her bağlantı denetim günlüğüne yazılır; şifre + TOTP onayı (requireAdminActionReauth) zorunludur.
 */
router.post("/admin/managed-databases/:id/session", admin.requireAdminActionReauth, async (req, res) => {
  res.set("Cache-Control", "no-store");
  try {
    const row = (await admin.listDatabases()).find((item) => item.source === "MANAGED" && item.id === req.params.id);
    if (!row) return res.status(404).json({ status: "Database not found", code: "DATABASE_NOT_FOUND" });

    let ticket;
    let url;
    if (row.engine === "MONGODB") {
      const base = databaseAdminBase(req, "MONGO_ADMIN_URL");
      if (!base) return res.status(503).json({ status: "Mongo admin panel not configured", code: "ADMINER_NOT_CONFIGURED" });
      ({ ticket } = await issueManagedMongoSession(row.user_id, row.id));
      url = `${base}/mongo/?ticket=${encodeURIComponent(ticket)}`;
    } else if (row.engine === "REDIS") {
      const base = databaseAdminBase(req, "REDIS_ADMIN_URL");
      if (!base) return res.status(503).json({ status: "Redis admin panel not configured", code: "ADMINER_NOT_CONFIGURED" });
      ({ ticket } = await issueManagedRedisSession(row.user_id, row.id));
      url = `${base}/redis/?ticket=${encodeURIComponent(ticket)}`;
    } else {
      const tool = databaseSessionTool(req.body?.tool ?? "adminer");
      if (!tool) return res.status(400).json({ status: "Unsupported database admin tool", code: "DATABASE_ADMIN_TOOL_INVALID" });
      const base = databaseAdminBase(req, tool === "phpmyadmin" ? "PHPMYADMIN_URL" : "");
      if (!base) return res.status(503).json({ status: "Database admin panel not configured", code: "ADMINER_NOT_CONFIGURED" });
      ({ ticket } = await issueManagedDatabaseSession(row.user_id, row.id, tool));
      url = `${base}/${tool === "phpmyadmin" ? "pma-launch.php" : "launch.php"}?ticket=${encodeURIComponent(ticket)}`;
    }
    await admin.logAdmin(req, "MANAGED_DATABASE_ADMIN_SESSION", {
      targetType: "managed_database",
      targetId: row.id,
      detail: { engine: row.engine, ownerId: row.user_id },
    });
    res.json({ status: "ok", url, expiresInSeconds: Number(process.env.DB_ADMIN_TICKET_TTL_SECONDS || 45) });
  } catch (error) {
    managedDatabaseErrorResponse(res, error);
  }
});

router.get("/admin/platform-database/logs", admin.requireAdminReadWindow(admin.requireAdminRead), async (req, res) => {
  res.set("Cache-Control", "no-store");
  const uuid = process.env.COOLIFY_POSTGRES_UUID;
  if (!uuid) return res.status(503).json({ status: "Database logs unavailable", code: "DATABASE_BACKEND_UNAVAILABLE" });
  try {
    const lines = databaseLogLines(req.query.lines);
    const result = await coolifyResourceLogs("DATABASE", uuid, lines);
    const raw = typeof result === "string" ? result : result?.logs;
    if (typeof raw !== "string") throw new Error("Invalid log response");
    await admin.logAdmin(req, "PLATFORM_DATABASE_LOG_VIEW", { targetType: "platform_database", detail: { lines } });
    res.json({ status: "ok", logs: sanitizeDatabaseLogs(raw, "POSTGRESQL"), lines, fetchedAt: new Date().toISOString() });
  } catch {
    res.status(503).json({ status: "Database logs unavailable", code: "DATABASE_BACKEND_UNAVAILABLE" });
  }
});

router.get("/admin/managed-databases/:id/logs", admin.requireAdminReadWindow(admin.requireAdminRead), async (req, res) => {
  res.set("Cache-Control", "no-store");
  try {
    const row = (await admin.listDatabases()).find((row) => row.source === "MANAGED" && row.id === req.params.id);
    if (!row) return res.status(404).json({ status: "Database not found", code: "DATABASE_NOT_FOUND" });
    const result = await managedDatabaseLogs(row.user_id, row.id, req.query.lines);
    await admin.logAdmin(req, "DATABASE_LOG_VIEW", { targetType: "managed_database", targetId: row.id, detail: { lines: result.lines } });
    res.json({ status: "ok", ...result });
  } catch (error) { managedDatabaseErrorResponse(res, error); }
});

/** Tüm dağıtımlar; ?live=1 yalnızca yayında olanlar. */
router.get("/admin/deployments", admin.requireAdminRead, async (req, res) => {
  try {
    // ?status=FAILED&limit=3: yönetici özet kartı gibi küçük görünümler için süzme sunucuda yapılır;
    // yavaş bağlantıda tüm listeyi indirip istemcide 3 satır seçmek gerekmez.
    const status = typeof req.query.status === "string" ? req.query.status.trim().toUpperCase() : "";
    if (status && !/^[A-Z_]{2,20}$/.test(status)) return res.status(400).json({ code: "DEPLOYMENT_STATUS_INVALID" });
    const limit = clampListLimit(req.query.limit);
    const rows = await admin.listDeployments({
      limit: status ? clampListLimit(Number.MAX_SAFE_INTEGER) : limit,
      offset: status ? 0 : Number(req.query.offset) || 0,
      liveOnly: req.query.live === "1",
    });
    const deployments = status ? rows.filter((row) => String(row.status).toUpperCase() === status).slice(0, limit) : rows;
    res.json({ status: "ok", deployments });
  } catch (error) {
    res.status(500).json({ status: "Error", error: error.message });
  }
});

async function adminDeploymentContext(deploymentId) {
  const userId = await admin.getDeploymentOwner(deploymentId);
  if (!userId) return null;
  const workspace = await admin.getUserWorkspace(userId);
  const deployment = workspace.deployments.find((item) => item.id === deploymentId);
  if (!deployment) return null;
  return {
    userId,
    deployment,
    service: workspace.services.find((item) => item.id === deployment.service_id) ?? null,
    tickets: workspace.tickets.filter((item) => item.deployment_id === deploymentId),
  };
}

/**
 * Tek dağıtımın yönetici operasyon ekranı.
 *
 * Hesap bilgisi (e-posta, kaynak deposu, durum, destek talepleri) gezinme
 * için kilitsiz okunur (requireAdminRead); sır, ham log ve yazma yok.
 * Ham loglar /logs ve /builds/:buildId uçlarında kilit + reauth ister.
 */
router.get("/admin/deployments/:id", admin.requireAdminRead, async (req, res) => {
  try {
    const context = await adminDeploymentContext(req.params.id);
    if (!context) return res.status(404).json({ status: "Deployment not found", code: "DEPLOYMENT_NOT_FOUND" });
    await admin.logAdmin(req, "DEPLOYMENT_DETAIL_VIEW", {
      targetType: "deployment", targetId: req.params.id, detail: { userId: context.userId },
    });
    res.json({ status: "ok", ...context });
  } catch (error) {
    res.status(500).json({ status: "Error", error: error.message });
  }
});

/** Teknik destek mesajı; içerik HTML olarak yorumlanmaz ve denetim kaydı tutulur. */
router.post(
  "/admin/deployments/:id/contact",
  admin.requireAdminActionReauth,
  reqBody(["subject", "message"]),
  async (req, res) => {
    const subject = String(req.body.subject ?? "").replace(/[\r\n]+/g, " ").trim();
    const message = String(req.body.message ?? "").trim();
    if (subject.length < 3 || subject.length > 160 || message.length < 10 || message.length > 4000) {
      return res.status(400).json({ status: "Invalid message", code: "INVALID_SUPPORT_MESSAGE" });
    }

    try {
      const context = await adminDeploymentContext(req.params.id);
      if (!context) return res.status(404).json({ status: "Deployment not found", code: "DEPLOYMENT_NOT_FOUND" });
      const result = await sendDeploymentSupportMail({
        to: context.deployment.user_email,
        deployment: context.deployment,
        subject,
        message,
      });
      await admin.logAdmin(req, "DEPLOYMENT_CUSTOMER_EMAIL", {
        targetType: "deployment", targetId: req.params.id,
        detail: { userId: context.userId, subject, delivered: result.delivered },
      });
      if (!result.delivered) {
        return res.status(503).json({ status: "Mail delivery unavailable", code: "MAIL_DELIVERY_UNAVAILABLE" });
      }
      res.json({ status: "sent", delivered: true });
    } catch (error) {
      console.error(`[admin] teknik destek e-postası gönderilemedi: ${error.message}`);
      res.status(502).json({ status: "Mail delivery failed", code: "MAIL_DELIVERY_FAILED" });
    }
  },
);

/** Teknik destek için müşteri dağıtımının çalışma kayıtlarını okur. */
router.get("/admin/deployments/:id/logs", admin.requireAdminReadWindow(admin.requireAdminRead), async (req, res) => {
  try {
    const userId = await admin.getDeploymentOwner(req.params.id);
    if (!userId) return res.status(404).json({ status: "Deployment not found", code: "DEPLOYMENT_NOT_FOUND" });
    const lines = Math.min(Number(req.query.lines) || 300, 1000);
    const logs = await deploymentLogs(userId, req.params.id, lines);
    await admin.logAdmin(req, "DEPLOYMENT_LOG_VIEW", {
      targetType: "deployment", targetId: req.params.id, detail: { userId, lines },
    });
    res.json({ status: "ok", logs });
  } catch (error) {
    deployErrorResponse(res, error);
  }
});

/** Proje bazlı Traefik edge trafik analitiği (istek sayısı, ülke, IP, durum kodu). */
router.get("/admin/deployments/:id/traffic", admin.requireAdminRead, async (req, res) => {
  try {
    const days = Math.max(1, Math.min(Number(req.query.days) || 30, 365));
    const report = await admin.deploymentTrafficReport(req.admin.id, days, req.params.id);
    const project = Array.isArray(report?.projects) ? report.projects[0] || null : null;
    if (!project) return res.status(404).json({ status: "Deployment not found", code: "DEPLOYMENT_NOT_FOUND" });
    void backfillMissingIpGeo({ limit: 35 });
    res.json({ status: "ok", traffic: project, days });
  } catch (error) {
    deployErrorResponse(res, error);
  }
});

/** Teknik destek için müşterinin derleme denemelerini listeler. */
/** Tam güvenlik taraması: müşteriye gösterilmeyen platform tabanı bulguları dahil. */
router.get("/admin/deployments/:id/security", admin.requireAdminRead, async (req, res) => {
  try {
    const userId = await admin.getDeploymentOwner(req.params.id);
    if (!userId) return res.status(404).json({ status: "Deployment not found", code: "DEPLOYMENT_NOT_FOUND" });
    const result = await getDeploymentSecurity(userId, req.params.id, { admin: true });
    if (!result.found) return res.status(404).json({ code: "DEPLOYMENT_NOT_FOUND" });
    res.json({ status: "ok", security: { latest: result.latest, history: result.history } });
  } catch (error) {
    deployErrorResponse(res, error);
  }
});

/** Platform tabanı eski kalan Nixpacks dağıtımları; sahip hangilerini yeniden dağıtacağına karar verir. */
router.get("/admin/security/stale-platform-bases", admin.requireAdminRead, async (req, res) => {
  try {
    const days = Math.min(365, Math.max(1, Math.trunc(Number(req.query.days)) || 14));
    res.json({ status: "ok", days, deployments: await admin.listStalePlatformBases(days) });
  } catch (error) {
    deployErrorResponse(res, error);
  }
});

router.get("/admin/deployments/:id/builds", admin.requireAdminRead, async (req, res) => {
  try {
    const userId = await admin.getDeploymentOwner(req.params.id);
    if (!userId) return res.status(404).json({ status: "Deployment not found", code: "DEPLOYMENT_NOT_FOUND" });
    const builds = await listBuilds(userId, req.params.id, req.query);
    await admin.logAdmin(req, "DEPLOYMENT_BUILD_HISTORY_VIEW", {
      targetType: "deployment", targetId: req.params.id, detail: { userId, count: builds.length },
    });
    res.json({ status: "ok", builds });
  } catch (error) {
    deployErrorResponse(res, error);
  }
});

/** Tek denemenin sırları maskelenmiş derleme logunu döndürür. */
router.get("/admin/deployments/:id/builds/:buildId", admin.requireAdminReadWindow(admin.requireAdminRead), async (req, res) => {
  try {
    const userId = await admin.getDeploymentOwner(req.params.id);
    if (!userId) return res.status(404).json({ status: "Deployment not found", code: "DEPLOYMENT_NOT_FOUND" });
    const build = await getBuild(userId, req.params.id, req.params.buildId);
    await admin.logAdmin(req, "DEPLOYMENT_BUILD_LOG_VIEW", {
      targetType: "deployment", targetId: req.params.id,
      detail: { userId, buildId: build.id },
    });
    res.json({ status: "ok", build });
  } catch (error) {
    deployErrorResponse(res, error);
  }
});

const adminDeploymentMutationLimiter = rateLimit({
  name: "admin-deployment-mutation", max: 60, windowSeconds: 600,
  keyFrom: (req) => req.admin.id,
});

/** Teknik destek, müşterinin çalışma/derleme ayarlarını hesabına geçmeden yönetir. */
router.get("/admin/deployments/:id/build-settings", admin.requireAdminRead, async (req, res) => {
  try {
    const userId = await admin.getDeploymentOwner(req.params.id);
    if (!userId) return res.status(404).json({ status: "Deployment not found", code: "DEPLOYMENT_NOT_FOUND" });
    const settings = await getDeploymentBuildSettings(userId, req.params.id);
    await admin.logAdmin(req, "DEPLOYMENT_BUILD_SETTINGS_VIEW", {
      targetType: "deployment", targetId: req.params.id, detail: { userId },
    });
    res.json({ status: "ok", settings });
  } catch (error) {
    deployErrorResponse(res, error);
  }
});

router.patch(
  "/admin/deployments/:id/build-settings",
  admin.requireAdminActionReauth,
  adminDeploymentMutationLimiter,
  async (req, res) => {
    try {
      const userId = await admin.getDeploymentOwner(req.params.id);
      if (!userId) return res.status(404).json({ status: "Deployment not found", code: "DEPLOYMENT_NOT_FOUND" });
      const settings = await updateDeploymentBuildSettings(userId, req.params.id, req.body);
      const deployment = req.body?.redeploy === true
        ? await runDeploy(userId, req.params.id)
        : undefined;
      await admin.logAdmin(req, "DEPLOYMENT_BUILD_SETTINGS_UPDATE", {
        targetType: "deployment",
        targetId: req.params.id,
        detail: { userId, redeploy: req.body?.redeploy === true },
      });
      res.json({ status: "Build settings saved", settings, ...(deployment ? { deployment } : {}) });
    } catch (error) {
      deployErrorResponse(res, error);
    }
  },
);

router.get("/admin/deployments/:id/security-notice", admin.requireAdminRead, async (req, res) => {
  res.set("Cache-Control", "no-store");
  try {
    const owner = await admin.getDeploymentOwner(req.params.id);
    if (!owner) return res.status(404).json({ code: "DEPLOYMENT_NOT_FOUND" });
    const [notice] = await withUser(owner, tx => tx`
      SELECT state,
             CASE WHEN advisory_reviewed_at >= detected_at THEN
               jsonb_build_object('cve', advisory_cve, 'component', advisory_component,
                                  'fixedVersion', advisory_fixed_version)
             END AS advisory
      FROM deployment_security_notices WHERE deployment_id = ${req.params.id}::uuid`);
    res.json({ state: notice?.state ?? null, advisory: notice?.advisory ?? null });
  } catch (error) {
    if (error.code === "22P02") return res.status(404).json({ code: "DEPLOYMENT_NOT_FOUND" });
    res.status(503).json({ code: "SECURITY_NOTICES_UNAVAILABLE" });
  }
});

router.patch(
  "/admin/deployments/:id/security-notice",
  admin.requireAdminActionReauth,
  adminDeploymentMutationLimiter,
  async (req, res) => {
    const state = req.body?.state;
    if (!["INVESTIGATING", "CONTAINED", "RESOLVED"].includes(state)) {
      return res.status(400).json({ code: "INVALID_SECURITY_NOTICE_STATE" });
    }
    const advisory = req.body?.advisory;
    if (advisory !== undefined && advisory !== null && !validSecurityAdvisory(advisory)) {
      return res.status(400).json({ code: "INVALID_SECURITY_ADVISORY" });
    }
    try {
      const [result] = await withUser(req.admin.id, tx => advisory === undefined
        ? tx`SELECT admin_set_deployment_security_notice(${req.params.id}::uuid, ${state}::text) AS found`
        : tx`SELECT admin_set_deployment_security_advisory(${req.params.id}::uuid, ${state}::text,
            ${advisory?.cve ?? null}::text, ${advisory?.component ?? null}::text,
            ${advisory?.fixedVersion ?? null}::text) AS found`);
      if (!result?.found) return res.status(404).json({ code: "DEPLOYMENT_NOT_FOUND" });
      res.json({ state });
    } catch (error) {
      if (error.code === "22P02") return res.status(404).json({ code: "DEPLOYMENT_NOT_FOUND" });
      res.status(503).json({ code: "SECURITY_NOTICES_UNAVAILABLE" });
    }
  },
);

/** Yeniden dağıtım ile başlat/durdur/yeniden başlat işlemleri taze yönetici onayı ister. */
for (const action of ["deploy", "start", "stop", "restart"]) {
  router.post(`/admin/deployments/:id/${action}`, admin.requireAdminActionReauth, async (req, res) => {
    try {
      const userId = await admin.getDeploymentOwner(req.params.id);
      if (!userId) return res.status(404).json({ status: "Deployment not found", code: "DEPLOYMENT_NOT_FOUND" });
      const deployment = action === "deploy"
        ? await runDeploy(userId, req.params.id, { force: req.body?.force === true })
        : await controlDeployment(userId, req.params.id, action, { byUser: true });
      await admin.logAdmin(req, `DEPLOYMENT_${action.toUpperCase()}`, {
        targetType: "deployment", targetId: req.params.id, detail: { userId },
      });
      res.json({ status: `Deployment ${action}`, deployment });
    } catch (error) {
      deployErrorResponse(res, error);
    }
  });
}

/** Tüm faturalar — hangi müşteri ne almış, ödedi mi. */
router.get("/admin/invoices", admin.requireAdminRead, async (req, res) => {
  try {
    const invoices = await admin.listInvoices({
      limit: Number(req.query.limit) || 100,
      offset: Number(req.query.offset) || 0,
      status: req.query.status || null,
    });
    res.json({ status: "ok", invoices });
  } catch (error) {
    res.status(500).json({ status: "Error", error: error.message });
  }
});

/** Aylık ciro dökümü. */
router.get("/admin/revenue", admin.requireAdminRead, async (req, res) => {
  try {
    res.json({ status: "ok", months: await admin.revenueMonths(Number(req.query.months) || 12) });
  } catch (error) {
    res.status(500).json({ status: "Error", error: error.message });
  }
});

/** Paketleri (aktif olmayanlar dahil) listeler — yönetim ekranı için. */
router.get("/admin/plans", admin.requireAdminRead, async (req, res) => {
  try {
    res.json({ status: "ok", plans: await admin.listPlansAll() });
  } catch (error) {
    res.status(500).json({ status: "Error", error: error.message });
  }
});

/** Fiyat, yayın durumu ve kaynak limitlerini günceller. */
router.post(
  "/admin/plans/:id",
  admin.requireAdminActionReauth,
  reqBody(["monthlyPrice", "yearlyPrice", "monthlyPriceUsd", "yearlyPriceUsd", "active"]),
  async (req, res) => {
    try {
      const plan = await admin.updatePlan(req.params.id, req.body);
      await admin.logAdmin(req, "PLAN_UPDATE", { targetType: "plan", targetId: req.params.id, detail: req.body });
      res.json({ status: "Plan updated", plan });
    } catch (error) {
      console.error("[admin] plan güncellenemedi:", error.message);
      res.status(400).json({ status: "Error", error: error.message });
    }
  },
);

router.post(
  "/admin/plans/:id/paddle",
  admin.requireAdminActionReauth,
  async (req, res) => {
    try {
      const plan = await admin.setPlanPaddle(req.admin.id, req.params.id, {
        productId: req.body?.productId ?? null,
        monthlyPriceId: req.body?.monthlyPriceId ?? null,
        yearlyPriceId: req.body?.yearlyPriceId ?? null,
      });
      if (!plan) return res.status(404).json({ status: "Plan not found" });
      await admin.logAdmin(req, "PLAN_PADDLE_UPDATE", { targetType: "plan", targetId: req.params.id, detail: req.body });
      res.json({ status: "Plan Paddle IDs updated", plan });
    } catch (error) {
      res.status(400).json({ status: "Error", error: error.message });
    }
  },
);

/**
 * Bir müşterinin hizmetini askıya alır / yeniden açar / kapatır.
 *
 * Askıya alınan bir konteyner hizmetinin çalışan dağıtımları varsa, en
 * iyi çaba ile durduruluyor: müşteri askıdayken hizmeti kullanmaya devam
 * edemesin. Coolify'a ulaşılamazsa işlem yine de tamamlanır — durum
 * değişikliği veritabanında kalıcı olmalı, dış servisin o an ayakta
 * olmasına bağlı olmamalı.
 */
router.post(
  "/admin/services/:id/status",
  admin.requireAdminActionReauth,
  reqBody(["status"]),
  async (req, res) => {
    const status = String(req.body.status).toUpperCase();
    try {
      const service = await admin.setServiceStatus(req.params.id, status);

      if (status === "SUSPENDED" || status === "TERMINATED") {
        await Promise.all([
          stopAllForService(service.user_id, service.id),
          stopAllManagedDatabasesForService(service.user_id, service.id),
        ]);
      }

      await admin.logAdmin(req, "SERVICE_STATUS", {
        targetType: "service",
        targetId: req.params.id,
        detail: { status, userId: service.user_id },
      });
      res.json({ status: "Service status updated", service });
    } catch (error) {
      if (error.message === "SERVICE_TERMINATED") {
        return res.status(409).json({ status: "A terminated service cannot be reopened", code: "SERVICE_TERMINATED" });
      }
      res.status(400).json({ status: "Error", error: error.message });
    }
  },
);

/** Ödenmemiş, hatalı kesilmiş bir faturayı iptal eder. */
router.post("/admin/invoices/:id/cancel", admin.requireAdminActionReauth, async (req, res) => {
  try {
    const invoice = await admin.cancelInvoice(req.params.id);
    await admin.logAdmin(req, "INVOICE_CANCEL", { targetType: "invoice", targetId: req.params.id });
    res.json({ status: "Invoice cancelled", invoice });
  } catch (error) {
    res.status(400).json({ status: "Error", error: error.message });
  }
});

/** Banka hareketi yönetici tarafından görüldükten sonra faturayı kapatır. */
router.post(
  "/admin/invoices/:id/approve-transfer",
  admin.requireAdminActionReauth,
  reqBody(["reference", "transferDescription"]),
  async (req, res) => {
    try {
      const reference = String(req.body.reference ?? "").trim();
      const transferDescription = typeof req.body.transferDescription === "string"
        ? req.body.transferDescription.trim() : "";
      const pendingInvoice = await admin.getInvoice(req.params.id);
      if (!pendingInvoice || !matchesInvoiceDescription(transferDescription, pendingInvoice.number)) {
        return res.status(400).json({
          status: "Transfer description must exactly match the invoice number",
          code: "TRANSFER_DESCRIPTION_MISMATCH",
        });
      }
      const invoice = await admin.markInvoicePaid(req.admin.id, req.params.id, reference);
      void notifyInvoiceEvent(invoice?.id ?? req.params.id);
      await admin.logAdmin(req, "INVOICE_TRANSFER_APPROVE", {
        // Banka referansı ve açıklaması denetim akışına kopyalanmaz; hedef
        // fatura ile eşleşmenin başarılı olması operasyon kanıtı için yeterli.
        targetType: "invoice", targetId: req.params.id, detail: { descriptionMatched: true },
      });
      res.json({ status: "Transfer approved", invoice });
    } catch (error) {
      res.status(400).json({ status: "Error", error: error.message });
    }
  },
);

/** Yanlış manuel havale onayını ödeme kaydını koruyarak geri alır. */
router.post("/admin/invoices/:id/mark-unpaid", admin.requireAdminActionReauth, reqBody(["reason"]), async (req, res) => {
  try {
    const invoice = await admin.markInvoiceUnpaid(req.admin.id, req.params.id, String(req.body.reason ?? ""));
    if (invoice.service_id) {
      const service = await findService(invoice.user_id, invoice.service_id);
      if (service && (service.status !== "ACTIVE" || service.payment_overdue)) {
        await Promise.all([stopAllForService(invoice.user_id, service.id), stopAllManagedDatabasesForService(invoice.user_id, service.id)]);
      }
    }
    await admin.logAdmin(req, "INVOICE_MARK_UNPAID", { targetType: "invoice", targetId: req.params.id });
    res.json({ status: "Invoice marked unpaid", invoice });
  } catch (error) { res.status(400).json({ status: "Error", error: error.message }); }
});

/** Seçilen müşteriye paket limitlerini koruyan ücretsiz hizmet tanımlar. */
router.post(
  "/admin/users/:id/complimentary-service",
  admin.requireAdminActionReauth,
  reqBody(["planId", "duration"]),
  async (req, res) => {
    try {
      const duration = String(req.body.duration).toUpperCase();
      // MONTHS/YEARS için `amount` zorunlu tam sayıdır (1-36 ay, 1-3 yıl); aralığı SQL de doğrular.
      const amount = req.body.amount == null ? null : Number(req.body.amount);
      if (amount != null && !Number.isInteger(amount)) return res.status(400).json({ status: "Error", error: "INVALID_GRANT_DURATION" });
      const service = await admin.grantComplimentaryService(req.admin.id, req.params.id, {
        planId: String(req.body.planId),
        label: req.body.label == null ? null : String(req.body.label),
        duration,
        amount,
      });
      await admin.logAdmin(req, "SERVICE_COMPLIMENTARY_GRANT", {
        targetType: "service", targetId: service.id,
        detail: { userId: req.params.id, planId: service.plan_id, duration, amount, endsAt: service.period_ends_at },
      });
      res.status(201).json({ status: "Complimentary service granted", service });
    } catch (error) {
      res.status(400).json({ status: "Error", error: error.message });
    }
  },
);

/**
 * Hediye (ücretsiz) hizmeti bildirimle geri alır: ücretsiz dönem en geç 30 gün sonra biter, müşteriye e-posta gider,
 * sonrasında hizmet ücretli aboneliğe geçer. Hizmet hemen durdurulmaz. Ücretli hizmete dokunmaz.
 */
router.post("/admin/services/:id/revoke-complimentary", admin.requireAdminActionReauth, async (req, res) => {
  try {
    const { service, notified } = await admin.revokeComplimentaryService(req.admin.id, req.params.id);
    await admin.logAdmin(req, "SERVICE_COMPLIMENTARY_REVOKE", {
      targetType: "service", targetId: service.id,
      detail: { userId: service.user_id, planId: service.plan_id, endsAt: service.period_ends_at, customerNotified: notified },
    });
    res.json({ status: "Complimentary service revoked", service, customerNotified: notified });
  } catch (error) {
    const known = { SERVICE_NOT_FOUND: 404, NOT_COMPLIMENTARY: 409, SERVICE_TERMINATED: 409, SERVICE_NOT_ACTIVE: 409 };
    const code = Object.keys(known).find((key) => String(error.message).includes(key));
    if (code) return res.status(known[code]).json({ status: "Error", code });
    res.status(400).json({ status: "Error", error: error.message });
  }
});

/** Ödenmiş bir faturayı iade edilmiş işaretler. */
router.post("/admin/invoices/:id/refund", admin.requireAdminActionReauth, async (req, res) => {
  try {
    const invoice = await admin.refundInvoice(req.params.id, { ip: clientIp(req), reason: req.body?.reason });
    await admin.logAdmin(req, "INVOICE_REFUND", { targetType: "invoice", targetId: req.params.id, detail: { refund_status: invoice.refund_status, adjustment: invoice.paddle_adjustment_id ?? null } });
    res.json({ status: invoice.refund_status === "approved" ? "Invoice refunded" : "Refund requested", invoice });
  } catch (error) {
    if (error instanceof IyzicoError) {
      console.error("[iyzico] iade başarısız:", error.message);
      return res.status(502).json({ status: "Sağlayıcı iadeyi reddetti", code: "PAYMENT_PROVIDER_ERROR" });
    }
    if (error instanceof PaddleError) {
      console.error(`[paddle] iade başarısız: ${error.code ?? error.name}`);
      return res.status(502).json({ status: "Paddle iadeyi reddetti", code: "PAYMENT_PROVIDER_ERROR", detail: error.message });
    }
    res.status(400).json({ status: "Error", error: error.message });
  }
});

/** Destek kuyruğu: yanıt bekleyen talepler önce gelir. */
router.get("/admin/tickets", admin.requireAdminRead, async (req, res) => {
  try {
    const status = req.query.status ? String(req.query.status).toUpperCase() : null;
    const tickets = await adminListTickets({ status, limit: Number(req.query.limit) || 100 });
    res.json({ status: "ok", tickets });
  } catch (error) {
    if (error instanceof TicketError) {
      return res.status(400).json({ status: error.message, code: error.code });
    }
    res.status(500).json({ status: "Error", error: error.message });
  }
});

router.get("/admin/tickets/:id", admin.requireAdminRead, async (req, res) => {
  try {
    const ticket = await adminFindTicket(req.params.id);
    if (!ticket) return res.status(404).json({ status: "Ticket not found", code: "TICKET_NOT_FOUND" });
    res.json({ status: "ok", ticket });
  } catch (error) {
    res.status(500).json({ status: "Error", error: error.message });
  }
});

router.get(
  "/admin/tickets/:id/attachments/:attachmentId",
  admin.requireAdminUnlocked,
  async (req, res) => {
    try {
      const attachment = await adminFindAttachment(req.params.id, req.params.attachmentId);
      if (!attachment) return res.status(404).json({ status: "Attachment not found", code: "ATTACHMENT_NOT_FOUND" });
      res.set("Cache-Control", "private, no-store");
      res.set("X-Content-Type-Options", "nosniff");
      res.attachment(attachment.filename);
      res.type(attachment.mime_type);
      res.send(attachment.content);
    } catch (error) {
      console.error("[tickets] yönetici eki okunamadı", error);
      res.status(500).json({ status: "Error", code: "ATTACHMENT_UNAVAILABLE" });
    }
  },
);

const adminTicketReplyLimiter = rateLimit({
  name: "admin-ticket-reply", max: 60, windowSeconds: 600,
  keyFrom: (req) => `${req.user.id}:${req.params.id}`,
});

router.post(
  "/admin/tickets/:id/replies",
  admin.requireAdminRead,
  adminTicketReplyLimiter,
  reqBody(["message"]),
  async (req, res) => {
    try {
      const ticket = await addAdminReply(req.admin.id, req.params.id, req.body.message, {
        theme: req.body.theme,
      });
      await admin.logAdmin(req, "TICKET_REPLY", {
        targetType: "ticket", targetId: req.params.id, detail: { userId: ticket.user_id },
      });
      res.status(201).json({ status: "Reply sent", ticket });
    } catch (error) {
      if (error instanceof TicketError) {
        return res.status(error.code === "TICKET_NOT_REPLYABLE" ? 409 : 400)
          .json({ status: error.message, code: error.code });
      }
      res.status(500).json({ status: "Error", code: "TICKET_CREATE_FAILED" });
    }
  },
);

router.post(
  "/admin/tickets/:id/status",
  admin.requireAdminRead,
  reqBody(["status"]),
  async (req, res) => {
    try {
      const ticket = await setAdminTicketStatus(req.params.id, req.body.status);
      await admin.logAdmin(req, "TICKET_STATUS", {
        targetType: "ticket", targetId: req.params.id, detail: { status: ticket.status },
      });
      res.json({ status: "Ticket status updated", ticket });
    } catch (error) {
      if (error instanceof TicketError) {
        return res.status(error.code === "TICKET_NOT_FOUND" ? 404 : 400)
          .json({ status: error.message, code: error.code });
      }
      res.status(500).json({ status: "Error", error: error.message });
    }
  },
);

/** Kullanıcıların giriş denemeleri — başarılı ve başarısız, IP'siyle. */
/**
 * Faturalama döngüsünü elle tetikler — zamanlanmış çalışmayı beklemeden.
 *
 * Fatura kesip para ödediği (auto-approve açıkken) ve hizmet askıya
 * alabildiği için reauth istiyor, salt-okunur admin uçları gibi yalnızca
 * kilit yetmiyor.
 */
/** Paddle'daki tamamlanmış işlemleri (fatura no, komisyon, net kazanç) yerel kayda çeker; idempotent. */
router.post("/admin/paddle/sync", admin.requireAdminActionReauth, async (req, res) => {
  try {
    const summary = await syncPaddleAll();
    await admin.logAdmin(req, "PADDLE_SYNC", { detail: summary });
    res.json({ status: "ok", summary });
  } catch (error) {
    console.error(`[paddle] senkron başarısız: ${error?.code ?? error?.name}`);
    res.status(502).json({ status: "Error", code: "PADDLE_SYNC_FAILED" });
  }
});

router.post("/admin/cron/run", admin.requireAdminActionReauth, async (req, res) => {
  try {
    const summary = await runBillingCycle();
    await admin.logAdmin(req, "BILLING_CRON_RUN", { detail: summary });
    res.json({ status: "ok", summary });
  } catch (error) {
    console.error("[billing] cron elle tetiklenemedi", error);
    res.status(500).json({ status: "Error", code: "BILLING_CRON_FAILED" });
  }
});

// ---------------------------------------------- giden e-posta izleme (db/170) ---
//
// Tür/duruma göre sayılar, başarısız gönderim listesi ve tek tıkla yeniden deneme. Adres
// dönmez: yalnız hash'in kısa hali ve alan adı. Yeniden deneme yalnız içeriği durumdan
// üretilebilen türlerde mümkündür (OTP/şifre sıfırlama asla).
router.get("/admin/emails", admin.requireAdminRead, async (req, res) => {
  try {
    const limit = Math.max(1, Math.min(Math.trunc(Number(req.query.limit) || 50), 200));
    const offset = Math.max(0, Math.trunc(Number(req.query.offset) || 0));
    const [summary, failed, lastHour] = await Promise.all([
      emailOutbox.summary(),
      emailOutbox.listFailed({ limit: limit + 1, offset }),
      emailOutbox.failureRate({ windowMinutes: 60 }),
    ]);
    res.set("Cache-Control", "no-store");
    res.json({
      status: "ok",
      summary,
      failed: failed.slice(0, limit),
      hasMore: failed.length > limit,
      lastHour: { ...lastHour, spike: isFailureSpike(lastHour) },
    });
  } catch (error) {
    console.error("[mail-outbox] yönetici özeti okunamadı:", error.code || "UNKNOWN");
    res.status(500).json({ status: "Error", code: "EMAIL_OUTBOX_UNAVAILABLE" });
  }
});

// ---------------------------------------------- en aktif müşteriler (db/178) ---
// Kişisel veri (e-posta, ad) içerir: yalnız kilidi açık yönetici; her çağrı admin_audit'e yazılır
// (adet + pencere; ham e-posta denetime yazılmaz).
router.get("/admin/active-customers", admin.requireAdminRead, async (req, res) => {
  try {
    const q = activeCustomers.parseActiveQuery(req.query);
    const customers = await activeCustomers.listActiveCustomers(req.admin.id, q);
    await admin.logAdmin(req, "ACTIVE_CUSTOMERS_VIEW", {
      targetType: "active_customers", detail: { count: customers.length, days: q.days, includePaid: q.includePaid },
    });
    res.set("Cache-Control", "no-store");
    res.json({ status: "ok", days: q.days, customers, offer: { discountCode: activeCustomers.upgradeDiscountCode() } });
  } catch (error) {
    console.error("[active-customers] liste okunamadı:", error.code || "UNKNOWN");
    res.status(500).json({ status: "Error", code: "ACTIVE_CUSTOMERS_UNAVAILABLE" });
  }
});

// ---------------------------------------------- Coolify kayma raporu (db/261, salt okunur) ---
// DB ile Coolify arasındaki fark: durum uyuşmazlığı, yalnız-API, yalnız-Coolify. Yalnız uuid/ad/durum; yazma yok. 60 sn önbellek.
let driftReportCache = { at: 0, report: null };
router.get("/admin/coolify-drift", admin.requireAdminRead, async (req, res) => {
  try {
    if (!driftReportCache.report || Date.now() - driftReportCache.at > 60_000) {
      const [rows, snapshot] = await Promise.all([
        sql`SELECT * FROM admin_coolify_drift_rows()`, readCoolifySnapshot(coolifyClient),
      ]);
      driftReportCache = { at: Date.now(), report: buildDriftReport({ rows, ...snapshot }) };
    }
    const { report } = driftReportCache;
    await admin.logAdmin(req, "COOLIFY_DRIFT_VIEW", { targetType: "coolify_drift", detail: report.summary });
    res.set("Cache-Control", "no-store");
    res.json({ status: "ok", generatedAt: new Date(driftReportCache.at).toISOString(), ...report });
  } catch (error) {
    console.error("[coolify-drift] rapor okunamadı:", error.code || error.message);
    res.status(500).json({ status: "Error", code: "COOLIFY_DRIFT_UNAVAILABLE" });
  }
});

// ---------------------------------------------- hata takibi kullanımı (db/230, yalnız operatör) ---
// Kim/hangi hizmette/ne kadar. Tam e-posta içerir: yalnız kilidi açık yönetici, her çağrı admin_audit'e (yalnız adet) yazılır.
router.get("/admin/error-tracking-usage", admin.requireAdminRead, async (req, res) => {
  try {
    const q = parseUsageQuery(req.query);
    const report = await buildUsageReport(await readUsageRows(sql, q), {
      client: errorTracking.client, withUsage: q.usage, contact: (email) => ({ email }),
    }, q);
    await admin.logAdmin(req, "ERROR_TRACKING_USAGE_VIEW", {
      targetType: "error_tracking_usage", detail: { count: report.services.length, offset: q.offset },
    });
    res.set("Cache-Control", "no-store");
    res.json({ status: "ok", ...report });
  } catch (error) {
    console.error("[error-tracking] kullanım görünümü okunamadı:", error.code || "UNKNOWN");
    res.status(500).json({ status: "Error", code: "ERROR_TRACKING_USAGE_UNAVAILABLE" });
  }
});

router.post("/admin/emails/:id/retry", admin.requireAdminUnlocked, async (req, res) => {
  const id = String(req.params.id || "");
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    return res.status(400).json({ status: "Invalid request", code: "EMAIL_ID_INVALID" });
  }
  try {
    const result = await retryOne(id);
    if (!result.found) return res.status(404).json({ status: "Not found", code: "EMAIL_NOT_FOUND" });
    if (!result.retryable) return res.status(409).json({ status: "Not retryable", code: "EMAIL_NOT_RETRYABLE" });
    await admin.logAdmin(req, "EMAIL_RETRY", { targetType: "email_outbox", targetId: id, detail: { outcome: result.outcome } });
    res.json({ status: "ok", outcome: result.outcome });
  } catch (error) {
    console.error("[mail-outbox] yeniden deneme başarısız:", error.code || "UNKNOWN");
    res.status(500).json({ status: "Error", code: "EMAIL_RETRY_FAILED" });
  }
});

router.get("/admin/logins", admin.requireAdminRead, async (req, res) => {
  try {
    const logins = await admin.listLogins({
      limit: Number(req.query.limit) || 100,
      offset: Number(req.query.offset) || 0,
      successOnly: req.query.success === "1",
    });
    res.json({ status: "ok", logins });
  } catch (error) {
    res.status(500).json({ status: "Error", error: error.message });
  }
});

router.get("/admin/audit", admin.requireAdminRead, async (req, res) => {
  try {
    const source = String(req.query.source || "ALL"), result = String(req.query.result || "ALL");
    if (!["ALL","USER","LOGIN","ADMIN"].includes(source) || !["ALL","SUCCESS","FAILED"].includes(result)) return res.status(400).json({code:"AUDIT_FILTER_INVALID"});
    const limit = Math.max(1, Math.min(Math.trunc(Number(req.query.limit) || 200), 500));
    const entries = await admin.listActivity(limit + 1, {
      excludeActor: req.query.includeOwn === "1" ? null : req.user.id,
      offset: Math.max(0, Math.trunc(Number(req.query.offset) || 0)),
      source: source === "ALL" ? null : source,
      success: result === "ALL" ? null : result === "SUCCESS",
      search: String(req.query.search || "").trim().slice(0,200),
    });
    res.json({ status: "ok", entries: entries.slice(0,limit), hasMore: entries.length > limit });
  } catch (error) {
    res.status(500).json({ status: "Error", error: error.message });
  }
});

// ------------------------------------------- hukuki log arşivi (1 yıl) ---
//
// Maskelenmiş, zincirli operasyon logları (db/133, docs/ops/log-archive.md).
// Her okuma ÖNCE denetim kaydına yazılır; kayıt yazılamıyorsa veri verilmez.
// Liste/indirme: kilit + taze şifre/TOTP. Dışa aktarma: işleme özel tek kullanımlık
// onay + zorunlu hukuki dayanak (kimlik ifşası ucuyla aynı kural).

// Biyometrik mobil cihaz jetonları yeniden doğrulamayı atlayabiliyor; hukuki arşiv yalnız web yöneticisine açık.
const webAdminOnly = (req, res, next) => (req.mobileDevice ? res.status(404).json({ status: "Not found" }) : next());

// ----------------------------------- yönetici MCP yazma onayları (db/150) ---
//
// scripts/ops/admin-mcp.mjs yazma araçları (yeniden dağıt, yeniden başlat, derleme iptali, destek yanıtı)
// kurucunun tarayıcı onayı olmadan çalışmaz. Tablo yalnız SECURITY DEFINER fonksiyonlarla erişilir;
// jeton/PAT bu uçlara ulaşamaz (izin listesinde /admin yok), mobil cihaz kimliği de kabul edilmez.
const ADMIN_MCP_APPROVAL_ID = /^apr_admin_[A-Za-z0-9_-]{20,40}$/;
const adminMcpReadLimiter = rateLimit({
  name: "admin-mcp-approval-read", max: 60, windowSeconds: 600, keyFrom: (req) => req.user.id,
});
const adminMcpDecideLimiter = rateLimit({
  name: "admin-mcp-approval-decide", max: 20, windowSeconds: 600, keyFrom: (req) => req.user.id,
});
const adminMcpApprovalIdGuard = (req, res, next) => (
  ADMIN_MCP_APPROVAL_ID.test(String(req.params.id))
    ? next()
    : res.status(404).json({ status: "Approval not found", code: "APPROVAL_NOT_FOUND" })
);
const publicAdminMcpApproval = (row) => ({
  id: row.id,
  action: row.action,
  targetId: row.target_id,
  payload: row.payload ?? {},
  summary: row.summary,
  status: row.status,
  createdAt: row.created_at,
  expiresAt: row.expires_at,
  decidedAt: row.decided_at,
});

router.get("/admin/mcp-approvals/:id", admin.requireAdminRead, webAdminOnly, adminMcpApprovalIdGuard, adminMcpReadLimiter, async (req, res) => {
  try {
    const [row] = await sql`SELECT * FROM admin_mcp_approval_get(${req.params.id}, ${req.admin.id})`;
    if (!row) return res.status(404).json({ status: "Approval not found", code: "APPROVAL_NOT_FOUND" });
    res.set("Cache-Control", "no-store");
    res.json({ status: "ok", approval: publicAdminMcpApproval(row) });
  } catch (error) {
    console.error("[admin-mcp-approval] okunamadı:", error.message);
    res.status(500).json({ status: "Error", code: "APPROVAL_UNAVAILABLE" });
  }
});

for (const [verb, decision] of [["approve", "approved"], ["deny", "denied"]]) {
  router.post(`/admin/mcp-approvals/:id/${verb}`, admin.requireAdminActionReauth, webAdminOnly, adminMcpApprovalIdGuard, adminMcpDecideLimiter, async (req, res) => {
    try {
      const [{ outcome }] = await sql`SELECT admin_mcp_approval_decide(${req.params.id}, ${req.admin.id}, ${decision}) AS outcome`;
      if (outcome === "not_found") return res.status(404).json({ status: "Approval not found", code: "APPROVAL_NOT_FOUND" });
      if (outcome === "expired") return res.status(410).json({ status: "Approval expired", code: "APPROVAL_EXPIRED" });
      if (outcome === "not_pending") return res.status(409).json({ status: "Approval already decided", code: "APPROVAL_NOT_PENDING" });
      await admin.logAdmin(req, verb === "approve" ? "MCP_APPROVAL_APPROVED" : "MCP_APPROVAL_DENIED", {
        targetType: "admin_mcp_approval", targetId: req.params.id,
        detail: { source: "admin-mcp", via: req.tailnet ? "tailscale" : "web", ...(req.tailnet ? { tailscale_login: req.tailnet.login, user_agent: String(req.headers["user-agent"] || "").slice(0, 160) } : {}) },
      });
      res.json({ status: outcome === "approved" ? "Approved" : "Denied", decision: outcome });
    } catch (error) {
      console.error("[admin-mcp-approval] karar yazılamadı:", error.message);
      res.status(500).json({ status: "Error", code: "APPROVAL_UNAVAILABLE" });
    }
  });
}

function logArchiveErrorResponse(res, error) {
  if (error instanceof LogArchiveRequestError) {
    return res.status(error.status).json({ status: "Invalid request", code: error.code });
  }
  console.error("[log-archive] yönetici isteği başarısız:", error.message);
  return res.status(500).json({ status: "Error", code: "LOG_ARCHIVE_UNAVAILABLE" });
}

async function auditArchiveRead(req, res, action, targetId, detail) {
  try {
    await admin.logAdmin(req, action, { targetType: "log_archive", targetId, detail });
    return true;
  } catch (error) {
    console.error("[log-archive] denetim kaydı yazılamadı:", error.message);
    res.status(503).json({ status: "Audit logging unavailable", code: "AUDIT_UNAVAILABLE" });
    return false;
  }
}

router.get("/admin/log-archive", admin.requireAdminReadWindow(admin.requireAdminRead), async (req, res) => {
  try {
    const filters = parseArchiveFilters(req.query);
    if (!filters.deploymentId && !filters.userId) throw new LogArchiveRequestError("LOG_ARCHIVE_SCOPE_REQUIRED");
    const limit = Number(req.query.limit) || 100;
    const offset = Number(req.query.offset) || 0;
    if (!await auditArchiveRead(req, res, "LOG_ARCHIVE_LIST", filters.deploymentId || filters.userId, { ...auditableFilters(filters), limit, offset })) return;
    res.set("Cache-Control", "no-store");
    res.json({ status: "ok", ...await listForAdmin(filters, { limit, offset }) });
  } catch (error) {
    logArchiveErrorResponse(res, error);
  }
});

router.get("/admin/log-archive/:id", admin.requireAdminReadWindow(admin.requireAdminRead), async (req, res) => {
  try {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(req.params.id)) {
      throw new LogArchiveRequestError("LOG_ARCHIVE_FILTER_INVALID");
    }
    if (!await auditArchiveRead(req, res, "LOG_ARCHIVE_ENTRY_DOWNLOAD", req.params.id, null)) return;
    const entry = await getArchiveEntry(req.params.id);
    if (!entry) return res.status(404).json({ status: "Not found", code: "LOG_ARCHIVE_ENTRY_NOT_FOUND" });
    res.set({
      "Content-Type": "text/plain; charset=utf-8",
      "Content-Disposition": `attachment; filename="log-archive-${entry.id}.txt"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "X-Content-SHA256": entry.contentSha256,
      "X-Chain-SHA256": entry.chainSha256,
      "X-Content-Verified": String(entry.contentVerified),
    });
    res.send(entry.content);
  } catch (error) {
    logArchiveErrorResponse(res, error);
  }
});

router.post("/admin/log-archive/export", admin.requireAdminActionReauth, webAdminOnly, reqBody(["legalReference"]), async (req, res) => {
  try {
    const legalReference = String(req.body.legalReference || "").trim().slice(0, 500);
    if (legalReference.length < 10) {
      return res.status(400).json({ status: "A specific legal request reference is required", code: "LEGAL_REFERENCE_REQUIRED" });
    }
    const filters = parseArchiveFilters(req.body);
    if (!filters.deploymentId && !filters.userId) throw new LogArchiveRequestError("LOG_ARCHIVE_SCOPE_REQUIRED");
    const includeContent = req.body.includeContent === true;
    if (!await auditArchiveRead(req, res, "LOG_ARCHIVE_EXPORT", filters.deploymentId || filters.userId, { ...auditableFilters(filters), includeContent, legalReference })) return;
    const manifest = await exportBundle(filters, { requestedBy: req.admin.email, legalReference, includeContent });
    res.set("Cache-Control", "no-store");
    res.json({ status: "ok", bundle: manifest });
  } catch (error) {
    logArchiveErrorResponse(res, error);
  }
});

// --------------------------------------- veritabanı bağlantıları (Adminer) ---
//
// Sunucu adresi kullanıcıdan ASLA alınmaz — yalnız operatör, hizmeti kendi
// doğruladıktan sonra kaydeder (bkz. db/031_database_connections.sql).
// Kayıt/silme bu yüzden requireAdminReauth: kimlik bilgisi yazan her uç
// gibi (bkz. reset-password) kısa ömürlü yeniden kimlik doğrulama ister.

router.get(
  "/admin/services/:id/database-connections",
  admin.requireAdminUnlocked,
  async (req, res) => {
    try {
      res.json({
        status: "ok",
        connections: await adminListDatabaseConnections(req.params.id),
      });
    } catch (error) {
      res.status(500).json({ status: "Error", error: error.message });
    }
  },
);

router.post(
  "/admin/services/:id/database-connections",
  admin.requireAdminActionReauth,
  reqBody(["engine", "host", "port", "databaseName", "username", "password"]),
  async (req, res) => {
    try {
      const userId = await adminGetServiceOwner(req.params.id);
      if (!userId) {
        return res.status(404).json({ status: "Service not found", code: "SERVICE_NOT_FOUND" });
      }

      const connection = await adminCreateDatabaseConnection({
        userId,
        serviceId: req.params.id,
        deploymentId: req.body.deploymentId ?? null,
        label: req.body.label ?? null,
        engine: req.body.engine,
        host: req.body.host,
        port: req.body.port,
        databaseName: req.body.databaseName,
        username: req.body.username,
        password: req.body.password,
      });

      await admin.logAdmin(req, "DATABASE_CONNECTION_CREATE", {
        targetType: "service",
        targetId: req.params.id,
        // Şifre/host BİLEREK kaydedilmiyor — audit log da hassas bağlantı
        // bilgisini taşımamalı, yalnızca "ne yapıldığı" biliniyor olsun.
        detail: { connectionId: connection.id, engine: connection.engine },
      });

      res.status(201).json({ status: "Database connection created", connection });
    } catch (error) {
      if (error instanceof DatabaseConnectionError) {
        return res.status(400).json({ status: error.message, code: error.code });
      }
      console.error("[admin] veritabanı bağlantısı oluşturulamadı:", error);
      res.status(500).json({ status: "Error", error: error.message });
    }
  },
);

router.delete(
  "/admin/database-connections/:id",
  admin.requireAdminActionReauth,
  async (req, res) => {
    try {
      const ok = await adminDeleteDatabaseConnection(req.params.id);
      if (!ok) return res.status(404).json({ status: "Not found" });

      await admin.logAdmin(req, "DATABASE_CONNECTION_DELETE", {
        targetType: "database_connection",
        targetId: req.params.id,
      });
      res.json({ status: "Database connection deleted" });
    } catch (error) {
      console.error("[admin] veritabanı bağlantısı silinemedi:", error);
      res.status(500).json({ status: "Error", error: error.message });
    }
  },
);

/** Satış fiyatları + registrar maliyeti (yalnız yönetici). */
router.get("/admin/domain-prices", admin.requireAdminRead, async (req, res) => {
  try {
    res.json({ status: "ok", ...(await adminListDomainPrices(req.admin.id)) });
  } catch (error) {
    domainErrorResponse(res, error);
  }
});

router.put("/admin/domain-prices/:tld", admin.requireAdminActionReauth, async (req, res) => {
  try {
    const price = await adminSetDomainPrice(req.admin.id, req.params.tld, req.body ?? {});
    await admin.logAdmin(req, "DOMAIN_PRICE_SET", {
      targetType: "domain_tld", targetId: price.tld,
      detail: { currency: price.currency, registerPrice: price.registerPrice, renewPrice: price.renewPrice, active: price.active },
    });
    res.json({ status: "Domain price saved", price });
  } catch (error) {
    domainErrorResponse(res, error);
  }
});

router.get("/admin/domain-registrations", admin.requireAdminRead, async (req, res) => {
  try {
    const status = typeof req.query.status === "string" ? req.query.status.toUpperCase() : undefined;
    res.json({
      status: "ok",
      registrations: await adminListDomainRegistrations(req.admin.id, { status, limit: req.query.limit }),
    });
  } catch (error) {
    domainErrorResponse(res, error);
  }
});

router.post("/admin/domain-registrations/:id/retry", admin.requireAdminActionReauth, async (req, res) => {
  try {
    const registration = await adminRetryDomainRegistration(req.admin.id, req.params.id);
    await admin.logAdmin(req, "DOMAIN_REGISTRATION_RETRY", { targetType: "domain_registration", targetId: req.params.id });
    res.json({ status: "Registration queued", registration });
  } catch (error) {
    domainErrorResponse(res, error);
  }
});

router.get("/admin/feedback", admin.requireAdminRead, async (req, res) => {
  try {
    const reviews = await withUser(req.admin.id, (tx) => tx`SELECT * FROM admin_list_deployment_reviews(50)`);
    const uiFeedback = await withUser(req.admin.id, (tx) => tx`SELECT * FROM admin_list_ui_feedback(50)`).catch(() => []);
    return res.json({ reviews, uiFeedback });
  } catch (error) {
    console.error("[admin/feedback] yorumlar yüklenemedi:", error.message);
    return res.status(500).json({ status: "Failed to load admin reviews", code: "ADMIN_FEEDBACK_FAILED", error: error.message });
  }
});
}
