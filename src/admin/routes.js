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

  try {
  } catch (error) {
  }
});





});





  }


  });

  try {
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

    }

  try {
  } catch (error) {
  }
});

  async (req, res) => {
    try {
    } catch (error) {
    }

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
      ]);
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
    }
  } catch (error) {
    res.status(500).json({ status: "Error", error: error.message });
  }
});

  try {
  } catch (error) {
  }
});

    }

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
    });
  }
});

  try {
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
