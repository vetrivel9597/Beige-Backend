const Product = require("../models/Product");
const ProductAiTags = require("../models/ProductAiTags");
const { loadCatalogVariants } = require("../services/catalogVariants");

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
    }).select("productname variants").lean();
    const variants = await loadCatalogVariants(products);
    const shades = products.flatMap(({ _id, productname }) => {
      const productId = String(_id);
      return variants.get(productId)
        .filter(({ type, stock, color }) => type === "SHADE" && stock > 0 && color)
        .map(({ id, label, color, depth }) => ({
          id,
          role: roles.get(productId),
          name: `${productname} · ${label}`,
          color,
          depth,
        }));
    }).sort((a, b) => (a.depth ?? 0) - (b.depth ?? 0))
      .map(({ depth, ...shade }) => shade);
    return res.json({ status: true, shades });
  } catch (error) {
    return next(error);
  }
};
