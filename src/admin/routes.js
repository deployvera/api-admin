import bcrypt from "bcryptjs";
import crypto from "crypto";


}

      }
    }

/**
 */




  try {
  }

  }


  }
});

});




  }

/**
 */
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

  }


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
    res.status(500).json({ status: "Error", error: error.message });
  }
});

  try {
    });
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
  try {
  } catch (error) {
  }
});

  try {

});

});

  try {
});

  try {
});

  try {

});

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

  try {
      liveOnly: req.query.live === "1",
    });
    res.json({ status: "ok", deployments });
  } catch (error) {
    res.status(500).json({ status: "Error", error: error.message });
  }
});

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
  reqBody(["status"]),
  async (req, res) => {
    const status = String(req.body.status).toUpperCase();
    try {
      const service = await admin.setServiceStatus(req.params.id, status);

      if (status === "SUSPENDED" || status === "TERMINATED") {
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
  async (req, res) => {
    try {
      const reference = String(req.body.reference ?? "").trim();
      const invoice = await admin.markInvoicePaid(req.admin.id, req.params.id, reference);
      await admin.logAdmin(req, "INVOICE_TRANSFER_APPROVE", {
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

  try {
  } catch (error) {
    res.status(400).json({ status: "Error", error: error.message });
  }
});

  try {
    }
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

});

router.post(
  async (req, res) => {
    }

    try {
    } catch (error) {
    }
  },
);

/**
 *
 */
  try {
  } catch (error) {
  }
});

  try {
  } catch (error) {
  }
});

  } catch (error) {
  }
});

    });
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

  }

  try {
  } catch (error) {
  }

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
  } catch (error) {
  }
});


  async (req, res) => {
    try {
    } catch (error) {
    }
  },
);

router.post(
  async (req, res) => {
    try {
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
