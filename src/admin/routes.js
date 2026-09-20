  } catch (error) {
  }
});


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
  },
);

  try {

  } catch (error) {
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
      }
    } catch (error) {
    }
  },
);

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
    });
  } catch (error) {
  }
});

});

  try {
  } catch (error) {
  }
});

      });
    }

  } catch (error) {
  }
});

  async (req, res) => {
    }
    try {
    } catch (error) {
    }
  },
);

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
  } catch (error) {
    res.status(500).json({ status: "Error", error: error.message });
  }
});

router.post(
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

  try {
  } catch (error) {
  }
});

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
    });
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
