const mongoose = require("mongoose");
const { families } = require("../services/lookRecipeOptions");

const finite = { validator: Number.isFinite, message: "Enter a finite LAB value." };
const LabSchema = new mongoose.Schema({
  l: { type: Number, required: true, min: 0, max: 100, validate: finite },
  a: { type: Number, required: true, validate: finite },
  b: { type: Number, required: true, validate: finite },
}, { _id: false });

function isSwatchUrl(value) {
  try {
    return ["https:", "http:"].includes(new URL(value).protocol);
  } catch {
    return false;
  }
}

const ShadeSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, maxlength: 120 },
  code: { type: String, required: true, uppercase: true, trim: true, maxlength: 64 },
  hex: { type: String, required: true, uppercase: true, match: /^#[0-9a-f]{6}$/i },
  lab: { type: LabSchema, required: true },
  undertone: { type: String, required: true, enum: ["warm", "cool", "neutral", "olive"] },
  depth: { type: Number, required: true, min: 1, max: 10, validate: Number.isInteger },
  finish: { type: String, required: true, enum: ["matte", "dewy", "satin", "shimmer", "natural"] },
  colorFamily: { type: String, default: "", enum: ["", ...families] },
  swatchUrl: { type: String, required: true, trim: true, validate: isSwatchUrl },
  // Optional for externally supplied URLs and legacy records; set for Cloudinary uploads.
  swatchPublicId: { type: String, default: "", trim: true },
  // IDs can refer to structured variants or legacy variant subdocuments.
  variantIds: { type: [mongoose.Schema.Types.ObjectId], default: [] },
  legacy: { type: Boolean, default: false },
  deleted: { type: Boolean, default: false },
}, { timestamps: true, optimisticConcurrency: true });

// Must match the index that already exists in MongoDB: { code: 1 }, unique, NOT sparse,
// auto name "code_1". `code` is required, so "sparse" adds nothing here.
ShadeSchema.index({ code: 1 }, { unique: true });

ShadeSchema.index({ variantIds: 1 }, {
  unique: true,
  partialFilterExpression: { "variantIds.0": { $exists: true } },
});

module.exports = mongoose.model("Shade", ShadeSchema);