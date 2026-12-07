// One row per admin sign-in, so staff sessions can be listed and signed out one at a time.
const mongoose = require("mongoose");

const AdminSessionSchema = new mongoose.Schema({
  _id: { type: String },
  adminId: { type: mongoose.Schema.Types.ObjectId, ref: "Admin", required: true, index: true },
  ip: { type: String, default: "" },
  client: { browser: String, os: String, device: String },
  lastSeenAt: { type: Date, default: Date.now },
  revokedAt: { type: Date, default: null },
  expiresAt: { type: Date, required: true },
}, { timestamps: { createdAt: true, updatedAt: false }, versionKey: false });

AdminSessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.models.AdminSession || mongoose.model("AdminSession", AdminSessionSchema);
