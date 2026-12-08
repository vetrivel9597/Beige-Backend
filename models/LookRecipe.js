const mongoose = require("mongoose");

const StepSchema = new mongoose.Schema({
  title: { type: String, required: true, maxlength: 100, trim: true },
  instruction: { type: String, required: true, maxlength: 600, trim: true },
  role: { type: String, default: "" },
  required: { type: Boolean, default: true },
  finish: { type: String, default: "" },
  coverage: { type: String, default: "" },
  colorRule: {
    mode: { type: String, enum: ["manual", "skin", "relative", "family"], default: "manual" },
    offset: { type: Number, default: 0 },
    family: { type: String, default: "" },
  },
  placements: [{ _id: false, feature: String, shape: String, instruction: { type: String, maxlength: 400 } }],
  tutorialImage: { type: String, default: "" },
  tutorialVideo: { type: String, default: "" },
  productId: { type: mongoose.Schema.Types.ObjectId, ref: "Product", default: null },
  variantId: { type: mongoose.Schema.Types.ObjectId, default: null },
});

const LookRecipeSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, maxlength: 100 },
  slug: { type: String, required: true, unique: true, match: /^[a-z0-9]+(?:-[a-z0-9]+)*$/ },
  category: { type: String, default: "everyday", index: true },
  description: { type: String, default: "", maxlength: 1000 },
  coverImage: { type: String, default: "" },
  beforeImage: { type: String, default: "" },
  afterImage: { type: String, default: "" },
  difficulty: { type: String, enum: ["beginner", "intermediate", "pro"], default: "beginner" },
  minutes: { type: Number, default: null, min: 1, max: 360 },
  occasionTags: { type: [String], default: [] },
  featured: { type: Boolean, default: false },
  inspiredBy: { type: String, default: "", maxlength: 120 },
  imageCredit: { type: String, default: "", maxlength: 300 },
  licenseConfirmed: { type: Boolean, default: false },
  enabled: { type: Boolean, default: false, index: true },
  steps: {
    type: [StepSchema],
    validate: (steps) => steps.length >= 1 && steps.length <= 12,
  },
}, { timestamps: true });

module.exports = mongoose.model("LookRecipe", LookRecipeSchema);
