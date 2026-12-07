const mongoose = require('mongoose');

const AIAnalysisSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', index: true },
  mode: { type: String, enum: ['skin', 'makeup'], required: true },
  analysis: { type: mongoose.Schema.Types.Mixed, default: null },
  makeup: { type: mongoose.Schema.Types.Mixed, default: null },
  recommendedProducts: { type: [mongoose.Schema.Types.Mixed], default: [] },
  consentedAt: { type: Date, required: true },
  createdAt: { type: Date, default: Date.now, index: true },
  customerOptedIn: { type: Boolean, default: false },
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
