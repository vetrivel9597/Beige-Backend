const mongoose = require("mongoose");

const PrivacyRequestSchema = new mongoose.Schema(
  {
    requestId: {
      type: String,
      default: () =>
        `PR-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`,
    },

    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },

    type: {
      type: String,
      enum: ["EXPORT", "DELETE"],
      required: true,
    },

    status: {
      type: String,
      enum: ["PENDING", "COMPLETED", "REJECTED"],
      default: "PENDING",
      index: true,
    },

    requestedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Admin",
      default: null,
    },

    filePath: { type: String, default: "" },
    downloadTokenHash: { type: String, default: "", index: true },
    downloadExpiresAt: { type: Date, default: null },
    downloadedAt: { type: Date, default: null },

    processedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Admin",
      default: null,
    },
    completedAt: { type: Date, default: null },
    remarks: { type: String, default: "" },
  },
  { timestamps: true }
);

PrivacyRequestSchema.index(
  { requestId: 1 },
  { unique: true, partialFilterExpression: { requestId: { $type: "string" } } }
);

module.exports =
  mongoose.models.PrivacyRequest ||
  mongoose.model("PrivacyRequest", PrivacyRequestSchema);