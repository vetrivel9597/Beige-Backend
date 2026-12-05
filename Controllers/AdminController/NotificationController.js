const mongoose = require("mongoose");

const NotificationTemplate = require("../../models/NotificationTemplate");
const NotificationLog = require("../../models/NotificationLog");

const { sendNotification } = require("../../services/NotificationService");

/* -------------------------------------------------------
   COMMON HELPERS
------------------------------------------------------- */

const escapeRegex = (value = "") => {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
};

const formatTemplate = (item) => {
  const data = item.toObject ? item.toObject() : item;

  return {
    ...data,
    id: data._id.toString(),
  };
};

const formatLog = (item) => {
  const data = item.toObject ? item.toObject() : item;

  return {
    ...data,
    id: data._id.toString(),
    date: data.createdAt,
  };
};

const getPagination = (req) => {
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 10));

  return {
    page,
    limit,
    skip: (page - 1) * limit,
  };
};

/* -------------------------------------------------------
   GET NOTIFICATION TEMPLATES
   GET /admin/notifications/templates
------------------------------------------------------- */

exports.getTemplates = async (req, res) => {
  try {
    const { page, limit, skip } = getPagination(req);

    const { search, event, channel, active } = req.query;

    const query = {};

    if (event && event !== "ALL") {
      query.event = event;
    }

    if (channel && channel !== "ALL") {
      query.channel = channel;
    }

    if (active !== undefined && active !== "ALL") {
      query.active = active === "true";
    }

    if (search) {
      const regex = new RegExp(escapeRegex(search), "i");

      query.$or = [
        { name: regex },
        { event: regex },
        { subject: regex },
        { providerTemplateName: regex },
      ];
    }

    const [templates, total] = await Promise.all([
      NotificationTemplate.find(query)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit),

      NotificationTemplate.countDocuments(query),
    ]);

    return res.status(200).json({
      status: true,
      message: "Notification templates fetched successfully",
      data: templates.map(formatTemplate),
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    });
  } catch (error) {
    console.error("getTemplates error:", error);

    return res.status(500).json({
      status: false,
      message: "Unable to fetch notification templates",
      error: error.message,
    });
  }
};

/* -------------------------------------------------------
   CREATE NOTIFICATION TEMPLATE
   POST /admin/notifications/templates
------------------------------------------------------- */

exports.createTemplate = async (req, res) => {
  try {
    const {
      event,
      channel,
      name,
      subject,
      body,
      active,
      providerTemplateName,
      providerTemplateId,
      language,
    } = req.body;

    if (!event || !channel || !name || !body) {
      return res.status(400).json({
        status: false,
        message: "Event, channel, name and body are required",
      });
    }

    if (channel === "EMAIL" && !subject?.trim()) {
      return res.status(400).json({
        status: false,
        message: "Email subject is required",
      });
    }

    if (channel !== "EMAIL" && !providerTemplateName?.trim()) {
      return res.status(400).json({
        status: false,
        message: "Approved provider template name is required",
      });
    }

    const template = await NotificationTemplate.create({
      event,
      channel,
      name: name.trim(),
      subject: subject || "",
      body,
      active: active !== undefined ? active : true,
      providerTemplateName: providerTemplateName || "",
      providerTemplateId: providerTemplateId || "",
      language: language || "en",
      createdBy: req.admin?._id || req.user?._id || null,
    });

    return res.status(201).json({
      status: true,
      message: "Notification template created successfully",
      data: formatTemplate(template),
    });
  } catch (error) {
    console.error("createTemplate error:", error);

    return res.status(500).json({
      status: false,
      message:
        error.name === "ValidationError"
          ? error.message
          : "Unable to create notification template",
      error: error.message,
    });
  }
};

/* -------------------------------------------------------
   GET SINGLE TEMPLATE
   GET /admin/notifications/templates/:id
------------------------------------------------------- */

exports.getTemplateById = async (req, res) => {
  try {
    const { id } = req.params;

    console.log("id--------------", id);

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        status: false,
        message: "Invalid template ID",
      });
    }

    const template = await NotificationTemplate.findById(id);

    if (!template) {
      return res.status(404).json({
        status: false,
        message: "Notification template not found",
      });
    }

    return res.status(200).json({
      status: true,
      message: "Notification template fetched successfully",
      data: formatTemplate(template),
    });
  } catch (error) {
    console.error("getTemplateById error:", error);

    return res.status(500).json({
      status: false,
      message: "Unable to fetch notification template",
      error: error.message,
    });
  }
};

/* -------------------------------------------------------
   UPDATE TEMPLATE
   PUT /admin/notifications/templates/:id
------------------------------------------------------- */

exports.updateTemplate = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        status: false,
        message: "Invalid template ID",
      });
    }

    const allowedFields = [
      "event",
      "channel",
      "name",
      "subject",
      "body",
      "active",
      "providerTemplateName",
      "providerTemplateId",
      "language",
    ];

    const updateData = {};

    allowedFields.forEach((field) => {
      if (req.body[field] !== undefined) {
        updateData[field] = req.body[field];
      }
    });

    if (
      updateData.channel === "EMAIL" &&
      updateData.subject !== undefined &&
      !updateData.subject.trim()
    ) {
      return res.status(400).json({
        status: false,
        message: "Email subject is required",
      });
    }

    if (
      updateData.channel &&
      updateData.channel !== "EMAIL" &&
      !(updateData.providerTemplateName || req.body.providerTemplateName)
    ) {
      return res.status(400).json({
        status: false,
        message: "Approved provider template name is required",
      });
    }

    updateData.updatedBy = req.admin?._id || req.user?._id || null;

    const template = await NotificationTemplate.findByIdAndUpdate(
      id,
      { $set: updateData },
      {
        new: true,
        runValidators: true,
      },
    );

    if (!template) {
      return res.status(404).json({
        status: false,
        message: "Notification template not found",
      });
    }

    return res.status(200).json({
      status: true,
      message: "Notification template updated successfully",
      data: formatTemplate(template),
    });
  } catch (error) {
    console.error("updateTemplate error:", error);

    return res.status(500).json({
      status: false,
      message: "Unable to update notification template",
      error: error.message,
    });
  }
};

/* -------------------------------------------------------
   ACTIVE / INACTIVE TEMPLATE
   PATCH /admin/notifications/templates/:id/status
------------------------------------------------------- */

exports.toggleTemplateStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const { active } = req.body;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        status: false,
        message: "Invalid template ID",
      });
    }

    if (typeof active !== "boolean") {
      return res.status(400).json({
        status: false,
        message: "Active must be true or false",
      });
    }

    const template = await NotificationTemplate.findByIdAndUpdate(
      id,
      {
        $set: {
          active,
          updatedBy: req.admin?._id || req.user?._id || null,
        },
      },
      { new: true },
    );

    if (!template) {
      return res.status(404).json({
        status: false,
        message: "Notification template not found",
      });
    }

    return res.status(200).json({
      status: true,
      message: "Template status updated successfully",
      data: formatTemplate(template),
    });
  } catch (error) {
    console.error("toggleTemplateStatus error:", error);

    return res.status(500).json({
      status: false,
      message: "Unable to update template status",
      error: error.message,
    });
  }
};

/* -------------------------------------------------------
   DELETE TEMPLATE
   DELETE /admin/notifications/templates/:id
------------------------------------------------------- */

exports.deleteTemplate = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        status: false,
        message: "Invalid template ID",
      });
    }

    const template = await NotificationTemplate.findByIdAndDelete(id);

    if (!template) {
      return res.status(404).json({
        status: false,
        message: "Notification template not found",
      });
    }

    return res.status(200).json({
      status: true,
      message: "Notification template deleted successfully",
      data: {
        id: template._id.toString(),
      },
    });
  } catch (error) {
    console.error("deleteTemplate error:", error);

    return res.status(500).json({
      status: false,
      message: "Unable to delete notification template",
      error: error.message,
    });
  }
};

/* -------------------------------------------------------
   GET DELIVERY LOGS
   GET /admin/notifications/logs
------------------------------------------------------- */

exports.getDeliveryLogs = async (req, res) => {
  try {
    const { page, limit, skip } = getPagination(req);

    const { search, event, channel, status } = req.query;

    const query = {};

    if (event && event !== "ALL") {
      query.event = event;
    }

    if (channel && channel !== "ALL") {
      query.channel = channel;
    }

    if (status && status !== "ALL") {
      query.status = status;
    }

    if (search) {
      const regex = new RegExp(escapeRegex(search), "i");

      query.$or = [
        { customer: regex },
        { email: regex },
        { recipient: regex },
        { message: regex },
        { event: regex },
      ];
    }

    const [logs, total] = await Promise.all([
      NotificationLog.find(query)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit),

      NotificationLog.countDocuments(query),
    ]);

    return res.status(200).json({
      status: true,
      message: "Notification delivery logs fetched successfully",
      data: logs.map(formatLog),
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    });
  } catch (error) {
    console.error("getDeliveryLogs error:", error);

    return res.status(500).json({
      status: false,
      message: "Unable to fetch delivery logs",
      error: error.message,
    });
  }
};

/* -------------------------------------------------------
   SEND TEST NOTIFICATION
   POST /admin/notifications/send-test
------------------------------------------------------- */

exports.sendTestNotification = async (req, res) => {
  let log = null;

  try {
    const { templateId, recipient } = req.body;

    if (!templateId || !recipient?.trim()) {
      return res.status(400).json({
        status: false,
        message: "Template ID and recipient are required",
      });
    }

    if (!mongoose.Types.ObjectId.isValid(templateId)) {
      return res.status(400).json({
        status: false,
        message: "Invalid template ID",
      });
    }

    const template = await NotificationTemplate.findById(templateId);

    if (!template) {
      return res.status(404).json({
        status: false,
        message: "Notification template not found",
      });
    }

    const testVariables = {
      customer_name: "Test Customer",
      otp: "123456",
      expiry_minutes: "5",
      order_id: "ORD-TEST-1001",
      order_total: "₹999",
      courier_name: "Test Courier",
      tracking_number: "TEST123456",
      tracking_url: "https://example.com/track",
      cancellation_reason: "Test cancellation",
      refund_amount: "₹999",
      refund_id: "REF-TEST-1001",
      return_id: "RET-TEST-1001",
      return_status: "Approved",
      cart_total: "₹999",
      cart_url: "https://example.com/cart",
      store_url: "https://example.com",
      ai_type: "SkinAI",
      results_url: "https://example.com/results",
      weeks_since_scan: "5",
      scan_url: "https://example.com/scan",
    };

    const logData = {
      templateId: template._id,
      customer: "Test Customer",
      email: template.channel === "EMAIL" ? recipient : "",
      recipient,
      event: template.event,
      channel: template.channel,
      status: "FAILED",
      subject: template.subject || "",
      message: "",
    };

    try {
      const result = await sendNotification({
        template,
        recipient,
        variables: testVariables,
      });

      log = await NotificationLog.create({
        ...logData,
        status: result.status,
        subject: result.subject,
        message: result.message,
        providerMessageId: result.providerMessageId,
        sentAt: new Date(),
      });

      return res.status(200).json({
        status: true,
        message: "Test notification accepted by provider",
        data: formatLog(log),
      });
    } catch (sendError) {
      log = await NotificationLog.create({
        ...logData,
        errorMessage: sendError.message,
      });

      return res.status(502).json({
        status: false,
        message: sendError.message || "Unable to send test notification",
        data: formatLog(log),
      });
    }
  } catch (error) {
    console.error("sendTestNotification error:", error);

    return res.status(500).json({
      status: false,
      message: "Unable to process test notification",
      error: error.message,
    });
  }
};

/* -------------------------------------------------------
   NOTIFICATION STATISTICS
   GET /admin/notifications/stats
------------------------------------------------------- */

exports.getNotificationStats = async (req, res) => {
  try {
    const [
      totalTemplates,
      activeTemplates,
      inactiveTemplates,
      delivered,
      sent,
      failed,
    ] = await Promise.all([
      NotificationTemplate.countDocuments(),

      NotificationTemplate.countDocuments({
        active: true,
      }),

      NotificationTemplate.countDocuments({
        active: false,
      }),

      NotificationLog.countDocuments({
        status: "DELIVERED",
      }),

      NotificationLog.countDocuments({
        status: "SENT",
      }),

      NotificationLog.countDocuments({
        status: "FAILED",
      }),
    ]);

    return res.status(200).json({
      status: true,
      message: "Notification statistics fetched successfully",
      data: {
        total: totalTemplates,
        active: activeTemplates,
        inactive: inactiveTemplates,
        delivered,
        sent,
        failed,
      },
    });
  } catch (error) {
    console.error("getNotificationStats error:", error);

    return res.status(500).json({
      status: false,
      message: "Unable to fetch notification statistics",
      error: error.message,
    });
  }
};
