const mongoose = require("mongoose");

const ProductVariantSchema = new mongoose.Schema(
  {
    productId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Product",
      required: true,
    },
    variantType: {
      type: String,
      enum: ["SIZE", "VOLUME", "SHADE"],
      required: true,
      uppercase: true,
      trim: true,
    },
    variantName: {
      type: String,
      required: true,
      trim: true,
    },
    sku: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
    },
    price: {
      type: Number,
      required: true,
      min: 0,
    },
    stock: {
      type: Number,
      default: 0,
      min: 0,
    },
    shadeProfile: {
      type: new mongoose.Schema({
        hex: { type: String, required: true, match: /^#[0-9a-f]{6}$/i },
        lab: {
          l: { type: Number, required: true, min: 0, max: 100 },
          a: { type: Number, required: true },
          b: { type: Number, required: true },
        },
        undertone: { type: String, required: true, enum: ["warm", "cool", "neutral", "olive"] },
        colorFamily: { type: String, default: "" },
        depth: { type: Number, required: true, min: 1, max: 10 },
        finish: { type: String, required: true, enum: ["matte", "dewy", "satin", "shimmer", "natural"] },
        swatchUrl: { type: String, default: "" },
      }, { _id: false }),
      default: undefined,
    },
    barcode: {
      type: String,
      trim: true,
      default: "",
    },
  },
  {
    timestamps: true,
    optimisticConcurrency: true,
  }
);

ProductVariantSchema.index(
  { productId: 1, sku: 1 },
  { unique: true }
);

module.exports = mongoose.model("ProductVariant", ProductVariantSchema);
