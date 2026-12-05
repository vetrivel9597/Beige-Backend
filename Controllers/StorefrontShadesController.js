const Product = require("../models/Product");
const ProductAiTags = require("../models/ProductAiTags");
const ProductVariant = require("../models/ProductVariant");

exports.list = async (req, res, next) => {
  try {
    const tags = await ProductAiTags.find({
      productType: "BEAUTY",
      includeInAIRecommendations: true,
      "beauty.productRole": { $in: ["FOUNDATION", "LIPSTICK", "foundation", "lipstick"] },
    }).select("productId beauty.productRole").lean();
    const roles = new Map(tags.map(({ productId, beauty }) => [String(productId), beauty.productRole.toLowerCase()]));
    const products = await Product.find({
      _id: { $in: tags.map(({ productId }) => productId) },
      productType: "BEAUTY",
      productStatus: 1,
      quantity: { $gt: 0 },
    }).select("_id productname").lean();
    const productNames = new Map(products.map(({ _id, productname }) => [String(_id), productname]));
    const variants = await ProductVariant.find({
      productId: { $in: products.map(({ _id }) => _id) },
      variantType: "SHADE",
      stock: { $gt: 0 },
      "shadeProfile.hex": { $exists: true },
    }).select("productId variantName shadeProfile.hex shadeProfile.depth").sort({ "shadeProfile.depth": 1 }).lean();
    const shades = variants.map(({ _id, productId, variantName, shadeProfile }) => ({
      id: String(_id),
      role: roles.get(String(productId)),
      name: `${productNames.get(String(productId))} · ${variantName}`,
      color: shadeProfile.hex,
    }));
    return res.json({ status: true, shades });
  } catch (error) {
    return next(error);
  }
};
