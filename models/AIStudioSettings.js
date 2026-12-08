const mongoose = require("mongoose");

const schema = new mongoose.Schema({
  _id: { type: String, default: "storefront" },
  skinEnabled: { type: Boolean, default: true },
  lookEnabled: { type: Boolean, default: true },
  skinTexts: {
    intro: String,
    consent: String,
    disclaimer: String,
    lowConfidence: String,
    referral: String,
    noRecommendations: String,
  },
  shadeMatching: {
    perfectLimit: Number,
    closeLimit: Number,
    preferUndertone: Boolean,
    neutralFallback: Boolean,
    blockCoolOnWarm: Boolean,
    alternatives: Number,
  },
  capture: {
    minimumQuality: Number, angles: String, minimumBrightness: Number, maximumBrightness: Number,
    minimumSharpness: Number, minimumFaceSize: Number, maximumFaceSize: Number, maximumAngle: Number,
    allowUpload: Boolean, retakeLimit: Number, retakeMessage: String,
  },
  usage: {
    monthlyScans: Number, monthlyBudgetPaise: Number, estimatedPaisePerScan: Number,
    pauseOnLimit: Boolean, alertEmail: String,
  },
  // LOG-27: saved scan results are deleted after this many months.
  retention: { scanMonths: Number, photoDays: Number },
  // SKN-29: days until the customer is invited to re-scan.
  rescanDays: Number,
  reference: { enabled: Boolean, attributes: { type: [String], default: undefined }, disclaimer: String },
  revision: { type: Number, default: 1 },
});

module.exports = mongoose.model("AIStudioSettings", schema);
