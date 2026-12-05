const mongoose = require("mongoose");

const NotificationTemplateSchema = new mongoose.Schema(
  {
    event: {
      type: String,
      required: true,
      enum: [
        "OTP",
        "WELCOME",
        "ORDER_CONFIRMED",
        "SHIPPED",
        "DELIVERED",
        "CANCELLED",
        "REFUND_ISSUED",
        "RETURN_UPDATES",
        "ABANDONED_CART",
        "AI_RESULTS_READY",
        "RE_SCAN_REMINDER",
      ],
    },

    channel: {
      type: String,
      required: true,
      enum: ["EMAIL", "SMS", "WHATSAPP"],
    },

    name: {
      type: String,
      required: true,
      trim: true,
    },

    subject: {
      type: String,
      default: "",
    },

    body: {
      type: String,
      required: true,
    },

    active: {
      type: Boolean,
      default: true,
    },

    providerTemplateName: {
      type: String,
      default: "",
    },

    providerTemplateId: {
      type: String,
      default: "",
    },

    language: {
      type: String,
      default: "en",
    },

    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Admin",
      default: null,
    },

    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Admin",
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

module.exports = mongoose.model(
  "NotificationTemplate",
  NotificationTemplateSchema
);