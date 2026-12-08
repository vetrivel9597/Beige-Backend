
const { createAuditLog } = require("../../services/auditLogService");
const { getAdvisor, testAdvisor } = require("../../services/claudeAdvisor");
const SettingsModel = require("../../models/Settings");
const nodemailer = require("nodemailer");


const DEFAULT_SETTINGS = {
  store: {
    storeName: "Beige",
    logo: "",
    contactEmail: "",
    contactPhone: "",
    address: "",
    gstin: "",
    invoicePrefix: "BEI",
    currency: "INR",
    timeZone: "Asia/Kolkata",
  },

  tax: {
    rates: [],
  },

  shipping: {
    zones: [],
    freeShippingThreshold: 999,
    codEnabled: true,
    codLimit: 5000,
    courier: "SHIPROCKET",
    shiprocketEmail: "",
    shiprocketPassword: "",
    pickupLocation: "",
  },

  payments: {
    gateway: "RAZORPAY",
    keyId: "",
    keySecret: "",
    enabledMethods: ["UPI", "CARDS", "NETBANKING", "COD"],
    gatewayEnabled: true,
  },

  integrations: {
    sms: {
      provider: "",
      apiKey: "",
      senderId: "",
      enabled: false,
    },

    whatsapp: {
      provider: "",
      apiKey: "",
      phoneNumberId: "",
      enabled: false,
    },

    email: {
      provider: "SMTP",
      host: "",
      port: 587,
      username: "",
      password: "",
      fromEmail: "",
      enabled: false,
    },

    aiVendor: {
      provider: "",
      apiKey: "",
      endpoint: "",
      enabled: false,
    },

    llm: {
      provider: "",
      model: "",
      apiKey: "",
      endpoint: "",
      enabled: false,
    },

    analytics: {
      provider: "",
      trackingId: "",
      apiKey: "",
      enabled: false,
    },
  },

  policies: {
    returnWindowDays: 7,
    allowCancellation: true,
    cancellationBeforeShipping: true,
    requireUnopenedProducts: true,
    refundProcessingDays: 7,
  },

  privacy: {
    faceImageRetentionDays: 0,
    defaultStorageEnabled: false,
    requireImageConsent: true,
    deleteAfterProcessing: true,
  },
};

const ALLOWED_SECTIONS = [
  "store",
  "tax",
  "shipping",
  "payments",
  "integrations",
  "policies",
  "privacy",
];


const sendResponse = (res, status, message, data = null) => {
  return res.status(status ? 200 : 400).json({
    status,
    message,
    data,
  });
};

const getError = (res, error, message = "Internal server error") => {
  console.error("Settings Controller Error:", error);

  return res.status(500).json({
    status: false,
    message,
    error: error.message,
  });
};


const mergeObjects = (oldData, newData) => {
  const result = { ...(oldData || {}) };

  Object.keys(newData || {}).forEach((key) => {
    const newValue = newData[key];
    const oldValue = result[key];

    if (
      newValue &&
      typeof newValue === "object" &&
      !Array.isArray(newValue) &&
      oldValue &&
      typeof oldValue === "object" &&
      !Array.isArray(oldValue)
    ) {
      result[key] = mergeObjects(oldValue, newValue);
    } else {
      result[key] = newValue;
    }
  });

  return result;
};


const SECRET_FIELDS = [
  "keySecret",
  "shiprocketPassword",
  "apiKey",
  "password",
];

const preserveSecrets = (oldData, newData) => {
  const result = { ...newData };

  Object.keys(result).forEach((key) => {
    if (SECRET_FIELDS.includes(key)) {
      if (result[key] === "" || result[key] === null ||
          result[key] === undefined) {
        result[key] = oldData?.[key] || "";
      }
    } else if (
      result[key] &&
      typeof result[key] === "object" &&
      !Array.isArray(result[key])
    ) {
      result[key] = preserveSecrets(
        oldData?.[key] || {},
        result[key]
      );
    }
  });

  return result;
};


const hideSecrets = (data) => {
  const result = JSON.parse(JSON.stringify(data));

  const hide = (obj) => {
    if (!obj || typeof obj !== "object") return;

    Object.keys(obj).forEach((key) => {
      if (SECRET_FIELDS.includes(key)) {
        obj[key] = "";
      } else if (obj[key] && typeof obj[key] === "object") {
        hide(obj[key]);
      }
    });
  };

  hide(result);
  return result;
};


exports.getSettings = async (req, res) => {
  try {
    let settings = await SettingsModel.findOne({
      settingsKey: "BEIGE",
    });


    if (!settings) {
      settings = await SettingsModel.create({
        settingsKey: "BEIGE",
        ...DEFAULT_SETTINGS,
        createdBy: req.admin?._id || null,
      });
    }

    const safeSettings = hideSecrets(settings.toObject());

    return res.status(200).json({
      status: true,
      message: "Settings fetched successfully",
      data: {
        settings: safeSettings,
      },
    });
  } catch (error) {
    return getError(res, error, "Failed to fetch settings");
  }
};


exports.updateSettings = async (req, res) => {
  try {
    const { section, settings } = req.body;

    if (!section || !ALLOWED_SECTIONS.includes(section)) {
      return res.status(400).json({
        status: false,
        message: "Invalid settings section",
      });
    }

    if (
      !settings ||
      typeof settings !== "object" ||
      Array.isArray(settings) ||
      !settings[section] ||
      typeof settings[section] !== "object" ||
      Array.isArray(settings[section])
    ) {
      return res.status(400).json({
        status: false,
        message: "Valid section settings are required",
      });
    }

    let existingSettings = await SettingsModel.findOne({
      settingsKey: "BEIGE",
    });

    if (!existingSettings) {
      existingSettings = await SettingsModel.create({
        settingsKey: "BEIGE",
        ...DEFAULT_SETTINGS,
        createdBy: req.admin?._id || null,
      });
    }

    const oldSection = existingSettings[section]?.toObject
      ? existingSettings[section].toObject()
      : existingSettings[section] || {};

    // Preserve credentials if blank values are submitted.

    const submittedSection = preserveSecrets(
      oldSection,
      settings[section]
    );

    // Merge the submitted data with existing settings.

    const updatedSection = mergeObjects(
      oldSection,
      submittedSection
    );

    // Basic section validations.

    if (
      section === "store" &&
      (!updatedSection.storeName || !updatedSection.invoicePrefix)
    ) {
      return res.status(400).json({
        status: false,
        message: "Store name and invoice prefix are required",
      });
    }

    if (section === "tax") {
      if (!Array.isArray(updatedSection.rates)) {
        return res.status(400).json({
          status: false,
          message: "Tax rates must be an array",
        });
      }

      for (const rate of updatedSection.rates) {
        if (
          Number(rate.gstRate) < 0 ||
          Number(rate.gstRate) > 100
        ) {
          return res.status(400).json({
            status: false,
            message: "GST rate must be between 0 and 100",
          });
        }
      }
    }

    if (section === "shipping") {
      if (String(updatedSection.freeShippingThreshold ?? "").trim() === "" ||
          !Number.isFinite(Number(updatedSection.freeShippingThreshold)) || Number(updatedSection.freeShippingThreshold) < 0) {
        return res.status(400).json({ status: false, message: "Enter a valid free shipping threshold." });
      }
      if (!Array.isArray(updatedSection.zones)) {
        return res.status(400).json({
          status: false,
          message: "Shipping zones must be an array",
        });
      }

      for (const zone of updatedSection.zones) {
        const pincodes = String(zone.pincodes || "").split(/[\s,]+/).filter(Boolean);
        if (zone.status === "ACTIVE" && (!pincodes.length || pincodes.some((pincode) => !/^[1-9]\d{5}$/.test(pincode)))) {
          return res.status(400).json({ status: false, message: "Enter valid six-digit pincodes for active zones." });
        }
        if (!Number.isFinite(Number(zone.shippingRate)) || Number(zone.shippingRate) < 0) {
          return res.status(400).json({
            status: false,
            message: "Shipping rate cannot be negative",
          });
        }
      }
    }

    existingSettings.set(section, updatedSection);

    existingSettings.updatedBy = req.admin?._id || null;

    existingSettings.markModified(section);

    await existingSettings.save();
    const audit = await createAuditLog({
      req, action: "UPDATE", module: "SETTINGS", targetId: existingSettings._id,
      targetName: section, description: `Updated ${section} settings`,
      before: hideSecrets(oldSection), after: hideSecrets(existingSettings[section]),
    });

    return res.status(200).json({
      status: true,
      message: `${section} settings updated successfully`,
      data: {
        section,
        settings: hideSecrets(existingSettings.toObject()),
        auditRecorded: audit.status,
      },
    });
  } catch (error) {
    return getError(res, error, "Failed to update settings");
  }
};


exports.uploadLogo = async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({
        status: false,
        message: "Please select a logo image",
      });
    }

    // Cloudinary multer storage normally provides path.

    const logoUrl = req.file.path || req.file.secure_url;

    if (!logoUrl) {
      return res.status(400).json({
        status: false,
        message: "Logo upload failed",
      });
    }

    let settings = await SettingsModel.findOne({
      settingsKey: "BEIGE",
    });

    if (!settings) {
      settings = await SettingsModel.create({
        settingsKey: "BEIGE",
        ...DEFAULT_SETTINGS,
      });
    }

    const previousLogo = settings.store?.logo || "";
    settings.store = {
      ...settings.store,
      logo: logoUrl,
    };

    settings.updatedBy = req.admin?._id || null;

    settings.markModified("store");

    await settings.save();
    const audit = await createAuditLog({
      req, action: "UPDATE", module: "SETTINGS", targetId: settings._id,
      targetName: "Store logo", description: "Updated storefront logo",
      before: { logo: previousLogo }, after: { logo: logoUrl },
    });

    return res.status(200).json({
      status: true,
      message: "Store logo uploaded successfully",
      data: {
        logo: logoUrl,
        auditRecorded: audit.status,
      },
    });
  } catch (error) {
    return getError(res, error, "Failed to upload store logo");
  }
};


exports.testConnection = async (req, res) => {
  try {
    const { integration, config } = req.body;

    const allowedIntegrations = [
      "sms",
      "whatsapp",
      "email",
      "aiVendor",
      "llm",
      "analytics",
    ];

    if (!allowedIntegrations.includes(integration)) {
      return res.status(400).json({
        status: false,
        message: "Invalid integration type",
      });
    }

    if (!config || typeof config !== "object") {
      return res.status(400).json({
        status: false,
        message: "Integration configuration is required",
      });
    }

    // EMAIL SMTP CONNECTION TEST

    if (integration === "email") {
      const { host, port, username, password } = config;

      if (!host || !port || !username || !password) {
        return res.status(400).json({
          status: false,
          message: "SMTP host, port, username and password are required",
        });
      }

      const transporter = nodemailer.createTransport({
        host,
        port: Number(port),
        secure: Number(port) === 465,
        auth: {
          user: username,
          pass: password,
        },
        connectionTimeout: 10000,
        greetingTimeout: 10000,
        socketTimeout: 15000,
      });

      await transporter.verify();

      transporter.close();

      return res.status(200).json({
        status: true,
        message: "SMTP connection successful",
        data: {
          success: true,
          connected: true,
        },
      });
    }

    if (integration === "llm" && ["claude", "anthropic"].includes(String(config.provider || "").trim().toLowerCase())) {
      const { configured, model } = getAdvisor();
      if (!configured || (config.model && config.model !== model)) {
        return res.status(409).json({ status: false, message: "Set the Claude model and credentials on the backend before testing." });
      }
      if (await testAdvisor().catch(() => false)) {
        return res.json({ status: true, message: "Claude responded and the configured model is available.",
          data: { success: true, connected: true } });
      }
      return res.status(503).json({ status: false, message: "Unable to verify the configured Claude model." });
    }

    // Other providers require their own API-specific
    // authentication and health-check implementation.

    const requiredFields = {
      sms: ["provider", "apiKey", "senderId"],
      whatsapp: ["provider", "apiKey", "phoneNumberId"],
      aiVendor: ["provider", "apiKey", "endpoint"],
      llm: ["provider", "model", "apiKey"],
      analytics: ["provider", "trackingId"],
    };

    const missingFields = requiredFields[integration].filter(
      (field) => !config[field]
    );

    if (missingFields.length > 0) {
      return res.status(400).json({
        status: false,
        message: `Missing required fields: ${missingFields.join(", ")}`,
      });
    }

    return res.status(501).json({
      status: false,
      message:
        "Configuration is complete, but a provider-specific live connection test has not been implemented.",
      data: {
        success: false,
        connected: false,
        integration,
      },
    });
  } catch (error) {
    console.error("Integration test error:", error);

    return res.status(400).json({
      status: false,
      message: error.message || "Connection test failed",
      data: {
        success: false,
        connected: false,
      },
    });
  }
};
