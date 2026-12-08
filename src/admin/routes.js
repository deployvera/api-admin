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
  }
});

  try {
  } catch (error) {
    res.status(500).json({ status: "Error", error: error.message });
  }
});

    });
  } catch (error) {
    res.status(500).json({ status: "Error", error: error.message });
  }
});

/**
 */
      });
    }

  try {

  } catch (error) {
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

  async (req, res) => {
    try {
    } catch (error) {
    }
  },
);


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
    }
  },
});
  }
  try {
});

});
  try {
});

  try {
});


  }

    });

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
});

  try {
  } catch (error) {
  }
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
  }
});

  try {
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

  try {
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
  } catch (error) {
    deployErrorResponse(res, error);
  }
});

  try {
  } catch (error) {
    deployErrorResponse(res, error);
  }
});

});

  try {
  } catch (error) {
    deployErrorResponse(res, error);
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

/**
 *
 */



  try {
  } catch (error) {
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
    }
});

router.post(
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
  reqBody(["message"]),
  async (req, res) => {
    try {
      });
      res.status(201).json({ status: "Reply sent", ticket });
    } catch (error) {
      if (error instanceof TicketError) {
        return res.status(error.code === "TICKET_NOT_REPLYABLE" ? 409 : 400)
          .json({ status: error.message, code: error.code });
      }
      res.status(500).json({ status: "Error", error: error.message });
    }
  },
);

/**
 *
 */
  try {

  } catch (error) {
    });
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
  try {
    });
    res.set("Cache-Control", "no-store");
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




  }

    try {
      });
    } catch (error) {
    }
}

}

  }
}


    try {
    } catch (error) {
    }
);

    try {
      }

    } catch (error) {
    }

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
    });
  } catch (error) {
  }
});

  try {
  } catch (error) {
  }
});

router.get("/admin/feedback", admin.requireAdminRead, async (req, res) => {
  try {
    const reviews = await withUser(req.admin.id, (tx) => tx`SELECT * FROM admin_list_deployment_reviews(50)`);
  } catch (error) {
    console.error("[admin/feedback] yorumlar yüklenemedi:", error.message);
    return res.status(500).json({ status: "Failed to load admin reviews", code: "ADMIN_FEEDBACK_FAILED", error: error.message });
  }
});
