const mongoose = require("mongoose");

const NotificationLogSchema = new mongoose.Schema(
  {
    templateId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "NotificationTemplate",
      default: null,
    },

    customerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },

    customer: {
      type: String,
      default: "",
    },

    email: {
      type: String,
      default: "",
    },

    recipient: {
      type: String,
      required: true,
    },

    event: {
      type: String,
      required: true,
    },

    channel: {
      type: String,
      enum: ["EMAIL", "SMS", "WHATSAPP"],
      required: true,
    },

    status: {
      type: String,
      enum: ["SENT", "DELIVERED", "FAILED"],
      default: "FAILED",
    },

    message: {
      type: String,
      default: "",
    },

    subject: {
      type: String,
      default: "",
    },

    errorMessage: {
      type: String,
      default: "",
    },

    providerMessageId: {
      type: String,
      default: "",
    },

    sentAt: {
      type: Date,
      default: null,
    },

    deliveredAt: {
      type: Date,
      default: null,
    },

    metadata: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
  },
  {
    timestamps: true,
  }
);

module.exports = mongoose.model(
  "NotificationLog",
  NotificationLogSchema
);