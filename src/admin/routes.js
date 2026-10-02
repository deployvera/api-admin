import bcrypt from "bcryptjs";
import crypto from "crypto";

// -------------------------------------------------------------- yönetim ---
//
// Bütün yönetim uçları requireAdmin'den geçiyor. Yetkisiz istek 403 değil
// 404 alıyor: 403, "burada bir yönetim ucu var" bilgisini doğrulardı.

const unlockLimiter = rateLimit({ name: "admin-unlock", max: 10, windowSeconds: 900, keyFrom: clientIp });

/**
 * Hassas bir değişiklik öncesi tazelenmiş kanıt: şifre + TOTP birlikte.
 *
 */
router.post(
  "/admin/reauth",
  async (req, res) => {
    try {
        await admin.logAdmin(req, "ADMIN_REAUTH_FAILED", { detail: { success: false, reason: "WRONG_PASSWORD" } })
          .catch((auditError) => console.error("[admin] başarısız reauth kaydedilemedi:", auditError.message));
        return res.status(400).json({ status: "Wrong password", code: "WRONG_PASSWORD" });
      }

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
    });
  } catch (error) {
    res.status(500).json({ status: "Error", error: error.message });
  }
});

/** Kodu doğrulayıp kısa ömürlü yönetim kilidini açar. */
  try {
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

  try {
  } catch (error) {
    res.status(500).json({ status: "Error", error: error.message });
  }
});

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
  } catch (error) {
    res.status(500).json({ status: "Error", error: error.message });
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
});

  try {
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
});

  try {
  } catch (error) {
  }
});


  try {
});


  try {
});

  try {
});

  try {
});

  try {
      limit: Number(req.query.limit) || 100,
      offset: Number(req.query.offset) || 0,
      status: req.query.status || null,
    });
  } catch (error) {
    res.status(500).json({ status: "Error", error: error.message });
  }
});

  }
});

  try {
  } catch (error) {
  }
});

/**
 */
  try {

    }
  }
});

  try {
  }
});

  try {
  } catch (error) {
  }
});

/**
 *
 */
  try {
    });
  } catch (error) {
    res.status(500).json({ status: "Error", error: error.message });
  }
});

router.post(
  async (req, res) => {
    }

    try {
    } catch (error) {
    }
  },
);

  }

  }

  try {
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

    try {
    } catch (error) {
    }

    });

router.post(
  async (req, res) => {
    try {
  },
);

router.post(
  async (req, res) => {
    try {
      });
    } catch (error) {
    }
  },
);

      }

      });
    } catch (error) {
    }
  },
);

  try {
  } catch (error) {
  }
});


  try {
});

    try {
    } catch (error) {
    }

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
  } catch (error) {
  }
});

  try {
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


});
});

  try {
  } catch (error) {
  }
});

    try {

  try {
  } catch (error) {
  }
});

router.post(
  async (req, res) => {
    try {
      });
    } catch (error) {
      }
      res.status(500).json({ status: "Error", error: error.message });
    }
  },
);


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
