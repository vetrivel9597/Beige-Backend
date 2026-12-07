const mongoose = require("mongoose");
const ProductVariant = require("../../models/ProductVariant");
const { families } = require("../../services/lookRecipeOptions");
const { hexToLab } = require("../../utils/shadeColor");

exports.list = async (req, res, next) => {
  try {
    const variants = await ProductVariant.find({ variantType: "SHADE" })
      .populate("productId", "productname productType")
      .sort({ "shadeProfile.depth": 1, variantName: 1 })
      .lean();
    const shades = variants.filter(({ productId }) => productId?.productType === "BEAUTY");
    return res.json({ status: true, shades, families });
  } catch (error) {
    return next(error);
  }
};

exports.update = async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ status: false, message: "Invalid shade variant." });
    }
    const { hex, undertone, finish, colorFamily } = req.body;
    const swatchUrl = typeof req.body.swatchUrl === "string" ? req.body.swatchUrl.trim() : "";
    const depth = Number(req.body.depth);
    const lab = hexToLab(hex);
    if (!lab || !["warm", "cool", "neutral", "olive"].includes(undertone) ||
      !["matte", "dewy", "satin", "shimmer"].includes(finish) ||
      (colorFamily !== undefined && colorFamily !== "" && !families.includes(colorFamily)) ||
      !Number.isInteger(depth) || depth < 1 || depth > 10 ||
      (swatchUrl && !URL.canParse(swatchUrl)) ||
      (swatchUrl && !["https:", "http:"].includes(new URL(swatchUrl).protocol))) {
      return res.status(400).json({ status: false, message: "Enter a valid colour, undertone, finish, shade depth and swatch URL." });
    }
    const variant = await ProductVariant.findOne({ _id: req.params.id, variantType: "SHADE" })
      .populate("productId", "productType");
    if (variant?.productId?.productType !== "BEAUTY") {
      return res.status(404).json({ status: false, message: "Beauty shade variant not found." });
    }
    const shadeProfile = { hex: hex.toUpperCase(), lab, undertone, finish, depth, swatchUrl,
      colorFamily: colorFamily ?? variant.shadeProfile?.colorFamily ?? "" };
    const result = await ProductVariant.updateOne({ _id: variant._id, variantType: "SHADE" },
      { $set: { shadeProfile } }, { runValidators: true });
    if (!result.matchedCount) return res.status(404).json({ status: false, message: "Shade variant not found." });
    return res.json({ status: true, shadeProfile });
  } catch (error) {
    return next(error);
  }
};
