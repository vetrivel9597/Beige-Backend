const Product = require("../models/Product");
const ProductAiTags = require("../models/ProductAiTags");
const { loadCatalogVariants } = require("../services/catalogVariants");
const { isMatchingShade } = require("../services/shadeLibrary");
const { isObjectIdOrHexString } = require("mongoose");

exports.list = async (req, res, next) => {
  try {
    res.set("Cache-Control", "no-store");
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
    }).select("productname productType variants").lean();
    const variants = await loadCatalogVariants(products);
    const shades = products.flatMap(({ _id, productname }) => {
      const productId = String(_id);
      return variants.get(productId)
        .filter(({ type, stock, shadeProfile }) => type === "SHADE" && stock > 0 && isMatchingShade(shadeProfile))
        .map(({ id, label, color, depth, swatchUrl, shadeCode }) => ({
          id,
          role: roles.get(productId),
          name: `${productname} · ${label}`,
          color,
          swatchUrl,
          shadeName: label,
          shadeCode,
          depth,
        }));
    }).sort((a, b) => (a.depth ?? 0) - (b.depth ?? 0))
      .map(({ depth, ...shade }) => shade);
    return res.json({ status: true, shades });
  } catch (error) {
    return next(error);
  }
};

exports.productVariants = async (req, res, next) => {
  try {
    const { productId } = req.params;
    if (!isObjectIdOrHexString(productId)) return res.status(400).json({ status: false, message: "Invalid product ID." });
    const product = await Product.findOne({ _id: productId, productStatus: 1 })
      .select("variants productType sellingPrice discount_price final_price price size shade shadeColor quantity").lean();
    if (!product) return res.status(404).json({ status: false, message: "Product not found." });
    const variants = await loadCatalogVariants([product]);
    res.set("Cache-Control", "no-store");
    return res.json({ status: true, product: { ...product, sellableVariants: variants.get(productId.toLowerCase()) } });
  } catch (error) {
    return next(error);
  }
};
