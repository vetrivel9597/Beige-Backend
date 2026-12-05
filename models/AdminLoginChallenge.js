const mongoose = require("mongoose");

const schema = new mongoose.Schema({
  _id: { type: mongoose.Schema.Types.ObjectId, ref: "Admin" },
  tokenHash: { type: String, required: true, unique: true },
  stage: { type: String, enum: ["email", "authenticator"], required: true },
  sessionVersion: { type: Number, required: true },
  emailCodeHash: String,
  pendingSecret: String,
  attempts: { type: Number, required: true },
  retryAt: { type: Date, required: true },
  expiresAt: { type: Date, required: true, expires: 0 },
});

module.exports = mongoose.model("AdminLoginChallenge", schema);
