import bcrypt from "bcryptjs";
import crypto from "crypto";


}


/**
 *
 */
  async (req, res) => {
    try {

    } catch (error) {
    }
  },
);

  } catch (error) {
  }
});





});





  }


  });

  try {
  } catch (error) {
  }

  }
});

});

  }

  try {
  } catch {
  }


  }

  try {
  } catch (error) {
  }
});

  try {
  }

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

    });
  }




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

    }

/**
 */
  try {

  } catch (error) {
    res.status(500).json({ status: "Error", error: error.message });
  }
});

  try {
  } catch (error) {
    res.status(500).json({ status: "Error", error: error.message });
  }
});

/**
 */
  try {
  } catch (error) {
    res.status(500).json({ status: "Error", error: error.message });
  }
});

router.post(
  async (req, res) => {
    try {
      }


    } catch (error) {
    }
  },
);

  try {

  } catch (error) {
    res.status(500).json({ status: "Error", error: error.message });
  }
});

/**
 */
router.post(
  async (req, res) => {
    try {

    } catch (error) {
      }
    }
  },
);

/**
 */
    }

  try {
  } catch (error) {
  }
});

router.post(
  admin.requireAdminActionReauth,
  async (req, res) => {
    try {
      });
    } catch (error) {
    }
  },
);

  try {
  } catch (error) {
  }
});

router.post(
  admin.requireAdminActionReauth,
  async (req, res) => {
    try {
      });
    } catch (error) {
    }
  },
);

  try {

  } catch (error) {
  }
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

/** Teknik destek için müşterinin derleme denemelerini listeler. */
  try {
    const userId = await admin.getDeploymentOwner(req.params.id);
    if (!userId) return res.status(404).json({ status: "Deployment not found", code: "DEPLOYMENT_NOT_FOUND" });
    await admin.logAdmin(req, "DEPLOYMENT_BUILD_HISTORY_VIEW", {
      targetType: "deployment", targetId: req.params.id, detail: { userId, count: builds.length },
    });
    res.json({ status: "ok", builds });
  } catch (error) {
    deployErrorResponse(res, error);
  }
});

/** Tek denemenin sırları maskelenmiş derleme logunu döndürür. */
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

/** Yeniden dağıtım ile başlat/durdur/yeniden başlat işlemleri taze yönetici onayı ister. */
for (const action of ["deploy", "start", "stop", "restart"]) {
  router.post(`/admin/deployments/:id/${action}`, admin.requireAdminActionReauth, async (req, res) => {
    try {
      const userId = await admin.getDeploymentOwner(req.params.id);
      if (!userId) return res.status(404).json({ status: "Deployment not found", code: "DEPLOYMENT_NOT_FOUND" });
      const deployment = action === "deploy"
        ? await runDeploy(userId, req.params.id, { force: req.body?.force === true })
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
  try {
    res.json({ status: "ok", months: await admin.revenueMonths(Number(req.query.months) || 12) });
  } catch (error) {
    res.status(500).json({ status: "Error", error: error.message });
  }
});

/** Paketleri (aktif olmayanlar dahil) listeler — yönetim ekranı için. */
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

/** Seçilen müşteriye paket limitlerini koruyan ücretsiz hizmet tanımlar. */
router.post(
  "/admin/users/:id/complimentary-service",
  admin.requireAdminActionReauth,
  reqBody(["planId", "duration"]),
  async (req, res) => {
    try {
      const service = await admin.grantComplimentaryService(req.admin.id, req.params.id, {
        planId: String(req.body.planId),
        label: req.body.label == null ? null : String(req.body.label),
      });
      await admin.logAdmin(req, "SERVICE_COMPLIMENTARY_GRANT", {
        targetType: "service", targetId: service.id,
      });
      res.status(201).json({ status: "Complimentary service granted", service });
    } catch (error) {
      res.status(400).json({ status: "Error", error: error.message });
    }
  },
);

/** Ödenmiş bir faturayı iade edilmiş işaretler. */
router.post("/admin/invoices/:id/refund", admin.requireAdminActionReauth, async (req, res) => {
  try {
  } catch (error) {
    if (error instanceof IyzicoError) {
      console.error("[iyzico] iade başarısız:", error.message);
      return res.status(502).json({ status: "Sağlayıcı iadeyi reddetti", code: "PAYMENT_PROVIDER_ERROR" });
    }
    res.status(400).json({ status: "Error", error: error.message });
  }
});

/** Destek kuyruğu: yanıt bekleyen talepler önce gelir. */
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

  try {
    const ticket = await adminFindTicket(req.params.id);
    if (!ticket) return res.status(404).json({ status: "Ticket not found", code: "TICKET_NOT_FOUND" });
    res.json({ status: "ok", ticket });
  } catch (error) {
    res.status(500).json({ status: "Error", error: error.message });
  }
});

const adminTicketReplyLimiter = rateLimit({
  name: "admin-ticket-reply", max: 60, windowSeconds: 600,
  keyFrom: (req) => `${req.user.id}:${req.params.id}`,
});

router.post(
  "/admin/tickets/:id/replies",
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

  try {
  } catch (error) {
    res.status(500).json({ status: "Error", error: error.message });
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
    res.json({
      status: "ok",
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
}
