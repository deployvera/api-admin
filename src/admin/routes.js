
  try {
  } catch (error) {
  }
});


});

  }

  try {
});

  try {
  } catch (error) {
  }
});

});

  }

  try {
});

  try {
});

  try {
  try {
});

});

});

});

});
});
});

  try {
    });
});

});

  try {
});

  try {

});

  try {
});

});

  try {
    }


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

  try {
  } catch (error) {
  }
});

});

  try {
});

});

});

});

  try {
});

  try {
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
  }
});

  try {
});

  try {
});

}

  try {
  } catch (error) {
  }
});

    try {
    } catch (error) {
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


  } catch (error) {
  }
});


  try {
});

/**
 */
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

  async (req, res) => {
    }
    try {
    } catch (error) {
      if (error instanceof TicketError) {
      }
      res.status(500).json({ status: "Error", code: "TICKET_CREATE_FAILED" });
    }
  },
);

router.post(
  async (req, res) => {
    try {
    } catch (error) {
      if (error instanceof TicketError) {
      }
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

}

}

}


  }
    }


    try {
      });
    } catch (error) {
    }

    try {
      });

      });

    } catch (error) {
    }

    try {

      });
    } catch (error) {
    }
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
    const uiFeedback = await withUser(req.admin.id, (tx) => tx`SELECT * FROM admin_list_ui_feedback(50)`).catch(() => []);
    return res.json({ reviews, uiFeedback });
  } catch (error) {
    console.error("[admin/feedback] yorumlar yüklenemedi:", error.message);
    return res.status(500).json({ status: "Failed to load admin reviews", code: "ADMIN_FEEDBACK_FAILED", error: error.message });
  }
});
