import bcrypt from "bcryptjs";
import crypto from "crypto";




/**
 *
 */


  try {
  }


  }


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


  }


    }

  try {
    }
  }
});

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

  try {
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
    res.status(500).json({ status: "Error", error: error.message });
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
    });
  } catch (error) {
  }
});

  try {
  } catch (error) {
    res.status(500).json({ status: "Error", error: error.message });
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

/**
 */
  try {
    const user = await admin.getUser(req.params.id);
    if (!user) return res.status(404).json({ status: "User not found" });

  } catch (error) {
    res.status(500).json({ status: "Error", error: error.message });
  }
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

/** Tüm dağıtımlar; ?live=1 yalnızca yayında olanlar. */
  try {
      liveOnly: req.query.live === "1",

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

  try {
  } catch (error) {
    res.status(500).json({ status: "Error", error: error.message });
  }
});


/**
 */

  try {
  } catch (error) {
  }
});

    }

  try {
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
      return res.status(400).json({ status: error.message, code: error.code });
    }
    res.status(500).json({ status: "Error", error: error.message });
  }
});

  try {
  } catch (error) {
  }
});


});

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

    res.json({
    });
  } catch (error) {
  }
});

});
