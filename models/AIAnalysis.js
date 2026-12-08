const mongoose = require('mongoose');

const AIAnalysisSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', index: true },
  mode: { type: String, enum: ['skin', 'makeup'], required: true },
  analysis: { type: mongoose.Schema.Types.Mixed, default: null },
  makeup: { type: mongoose.Schema.Types.Mixed, default: null },
  recommendedProducts: { type: [mongoose.Schema.Types.Mixed], default: [] },
  consentedAt: { type: Date, required: true },
  createdAt: { type: Date, default: Date.now, index: true },
  encryptedPhoto: { type: String, select: false },
  photoExpiresAt: { type: Date, index: true },
  customerOptedIn: { type: Boolean, default: false },
  // Customer emails: "AI results ready" and the re-scan reminder are each sent at most once per scan.
  resultsNotifiedAt: { type: Date, default: null },
  rescanRemindedAt: { type: Date, default: null },
  recipeSlug: String,
  model: String,
  processingMs: Number,
  captureQuality: Number,
  capturedAngles: { type: [String], default: undefined },
  answers: { type: [mongoose.Schema.Types.Mixed], default: undefined },
  safetyPreferences: {
    flags: { type: [String], default: undefined },
    exclusions: { type: [String], default: undefined },
  },
  excluded: { type: [mongoose.Schema.Types.Mixed], default: undefined },
  // Image-free summary kept for every scan, for scan logs and metrics.
  summary: {
    topConcerns: { type: [String], default: undefined },
    averageConfidence: Number,
    skinType: String,
    monk: Number,
    undertone: String,
  },
  client: { browser: String, os: String, device: String },
  expiresAt: Date,
  firstCartAt: Date,
  flaggedAt: Date,
  feedback: {
    assessment: { type: String, enum: ['ACCURATE', 'INACCURATE', 'SAFETY_CONCERN'] },
    submittedAt: Date,
    part: String,
    comment: String,
    reviewStatus: String,
    cause: String,
    reviewNotes: String,
    reviewedAt: Date,
    assignee: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin' },
  },
});

AIAnalysisSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
AIAnalysisSchema.index({ createdAt: -1, _id: -1 });

module.exports = mongoose.model('AIAnalysis', AIAnalysisSchema);
