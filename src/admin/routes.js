import bcrypt from "bcryptjs";
import crypto from "crypto";

// -------------------------------------------------------------- yönetim ---
//
// Bütün yönetim uçları requireAdmin'den geçiyor. Yetkisiz istek 403 değil
// 404 alıyor: 403, "burada bir yönetim ucu var" bilgisini doğrulardı.

const unlockLimiter = rateLimit({ name: "admin-unlock", max: 10, windowSeconds: 900, keyFrom: clientIp });
const mobilePairLimiter = rateLimit({ name: "admin-mobile-pair", max: 8, windowSeconds: 900, keyFrom: clientIp });

/**
 * Hassas bir değişiklik öncesi tazelenmiş kanıt: şifre + TOTP birlikte.
 *
 */
router.post(
  "/admin/reauth",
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
    });
  } catch (error) {
    res.status(500).json({ status: "Error", error: error.message });
  }
});

/** Kodu doğrulayıp kısa ömürlü yönetim kilidini açar. */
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
    try {
      const userId = await admin.getDeploymentOwner(req.params.id);
      if (!userId) return res.status(404).json({ status: "Deployment not found", code: "DEPLOYMENT_NOT_FOUND" });
      const deployment = action === "deploy"
        ? await runDeploy(userId, req.params.id, { force: req.body?.force === true })
      await mobileAudit(req, `MOBILE_DEPLOYMENT_${action.toUpperCase()}`, "deployment", req.params.id, { userId });
      res.json({ status: `Deployment ${action}`, deployment });
    } catch (error) {
      deployErrorResponse(res, error);
    }
  });
}

  try {
  } catch (error) {
  }
});

  try {
  }
});


  res.set("Cache-Control", "no-store");
  try { res.json({status:"ok",report:await resourceUsageReport(req.user.id,String(req.query.range||"24h"))}); }
});

  try {
  } catch (error) {
    console.error("[journey] yönetim raporu oluşturulamadı:", error.message);
    res.status(500).json({ status: "Error loading product journey", code: "JOURNEY_REPORT_FAILED" });
  }
});

  try {
    });
  } catch (error) {
  }
});

  try {
  } catch (error) {
  }
});

  try {
    });
  } catch (error) {
    }
  }
});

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
  try {
    const user = await admin.getUser(req.params.id);
    if (!user) return res.status(404).json({ status: "User not found" });

    await admin.logAdmin(req, "USER_WORKSPACE_VIEW", { targetType: "user", targetId: user.id });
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
    ]);

    await admin.logAdmin(req, "USER_STATUS", {
      targetType: "user",
      targetId: req.params.id,
    });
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

  try {
    const kind = String(req.query.kind || "NOTICE").toUpperCase();
    if (!["MARKETING", "NOTICE"].includes(kind)) return res.status(400).json({ status: "Invalid kind", code: "INVALID_KIND" });
    res.json({ status: "ok", ...(await newsletter.audienceSummary(kind)) });
  } catch (error) { newsletterFailure(res, error); }
});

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
  try {
      liveOnly: req.query.live === "1",
    });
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
 */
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

  try {
  } catch (error) {
    deployErrorResponse(res, error);
  }
});

  try {
    const userId = await admin.getDeploymentOwner(req.params.id);
  } catch (error) {
  }
});

  try {
  } catch (error) {
  }
});

  try {
    });
  } catch (error) {
  }
});

  try {
    });
  } catch (error) {
  }
});

});

  try {
  } catch (error) {
  }
});

  try {
  } catch (error) {
  }
});

  async (req, res) => {
    try {
    } catch (error) {
    }
  },
);

  });

  async (req, res) => {
    try {
    } catch (error) {
    }
  },
);

  async (req, res) => {
    try {
    } catch (error) {
    }
  },
);

router.post(
  async (req, res) => {
    try {

      }
      });
    } catch (error) {
    }
  },
);


  async (req, res) => {
    try {
    } catch (error) {
    }
  },
);

  try {
});

    try {
    } catch (error) {
    }

  try {
    });
  } catch (error) {
  }
});

  try {
  } catch (error) {
  }
});

  try {
  } catch (error) {
  }
});

  try {
  } catch (error) {
  }
});

});

  try {
  } catch (error) {
  }
});

  try {
  } catch (error) {
  }
});

  try {
  } catch (error) {
  }
});

  try {
  } catch (error) {
  }
});

  try {
  } catch (error) {
  }
});

  try {
  } catch (error) {
  }
});

});

  try {
    });
  } catch (error) {
  }
});

  try {
    });
  } catch (error) {
  }
});

  try {
  } catch (error) {
  }
});

  try {
  } catch (error) {
  }
});

});

  try {
  } catch (error) {
  }
});

router.post(
  async (req, res) => {
    try {
    } catch (error) {
        return res.status(400).json({ status: error.message, code: error.code });
      }
    }
  },
);

  async (req, res) => {
    try {
      });
    } catch (error) {
      res.status(500).json({ status: "Error", error: error.message });
    }
  },
);

  try {
  } catch (error) {
  }
});

  try {

    res.json({
    });
  } catch (error) {
  }
});

  try {
  } catch (error) {
  }
});

  }
});
