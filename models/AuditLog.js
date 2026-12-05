const mongoose = require("mongoose");

const AuditLogSchema = new mongoose.Schema(
  {
    adminId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Admin",
      default: null,
      index: true,
    },

    adminName: {
      type: String,
      trim: true,
      default: "Unknown User",
    },

    adminEmail: {
      type: String,
      trim: true,
      lowercase: true,
      default: "",
    },

    adminRole: {
      type: String,
      trim: true,
      default: "",
    },

    action: {
      type: String,
      required: true,
      uppercase: true,
      trim: true,
      index: true,
    },

    module: {
      type: String,
      required: true,
      uppercase: true,
      trim: true,
      index: true,
    },

    description: {
      type: String,
      trim: true,
      default: "",
    },

    targetId: {
      type: String,
      default: "",
      index: true,
    },

    targetName: {
      type: String,
      trim: true,
      default: "",
    },

    before: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },

    after: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },

    ipAddress: {
      type: String,
      default: "",
    },

    userAgent: {
      type: String,
      default: "",
    },

    requestMethod: {
      type: String,
      default: "",
    },

    requestUrl: {
      type: String,
      default: "",
    },
  },
  {
    timestamps: true,
    versionKey: false,
  },
);

AuditLogSchema.index({ createdAt: -1 });
AuditLogSchema.index({ adminId: 1, createdAt: -1 });
AuditLogSchema.index({ module: 1, action: 1, createdAt: -1 });

// Prevent editing an existing audit record using save().
AuditLogSchema.pre("save", function (next) {
  if (!this.isNew) {
    return next(new Error("Audit logs cannot be modified."));
  }

  next();
});

// Prevent query-based updates.
[
  "updateOne",
  "updateMany",
  "findOneAndUpdate",
  "replaceOne",
  "findOneAndReplace",
].forEach((method) => {
  AuditLogSchema.pre(method, function (next) {
    next(new Error("Audit logs cannot be modified."));
  });
});

["deleteOne", "deleteMany", "findOneAndDelete"].forEach((method) => {
  AuditLogSchema.pre(method, function (next) {
    next(new Error("Audit logs cannot be deleted."));
  });
});

module.exports =
  mongoose.models.AuditLog || mongoose.model("AuditLog", AuditLogSchema);
