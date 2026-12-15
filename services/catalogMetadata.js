const { loadCatalogVariants } = require("./catalogVariants");
const ProductAiTags = require("../models/ProductAiTags");
const ProductBasics = require("../models/ProductBasics");
const ProductIngredients = require("../models/ProductIngredients");
const Review = require("../models/Review");

async function getCatalogMetadata(products) {
  const ids = products.map(({ _id }) => _id);
  const [tags, basics, ingredients, ratings, variants] = await Promise.all([
    ProductAiTags.find({ productId: { $in: ids } }).select("productId skinTypes concerns.name beauty.suitableLooks").lean(),
    ProductBasics.find({ productId: { $in: ids } }).select("productId shortDescription howToUse").lean(),
    ProductIngredients.find({ productId: { $in: ids } }).select("productId ingredientList").lean(),
    Review.aggregate([
      { $match: { productId: { $in: ids }, status: "APPROVED" } },
      { $group: { _id: "$productId", average: { $avg: "$rating" }, count: { $sum: 1 } } },
    ]),
    loadCatalogVariants(products),
  ]);

  const byProduct = (records, field) => new Map(records.map((item) => [String(item[field]), item]));
  const tagsById = byProduct(tags, "productId");
  const basicsById = byProduct(basics, "productId");
  const ingredientsById = byProduct(ingredients, "productId");
  const ratingsById = byProduct(ratings, "_id");

  return products.map((product) => {
    const id = String(product._id);
    const catalogTags = tagsById.get(id);
    const details = basicsById.get(id);
    const ingredientList = ingredientsById.get(id)?.ingredientList || (product.ingredients || [])
      .map((item) => item.name).filter(Boolean);
    const rating = ratingsById.get(id);
    return {
      ...product,
      sellableVariants: variants.get(id) || [],
      description: details?.shortDescription || product.description,
      howToUse: details?.howToUse || "",
      ingredientList,
      skinTypes: catalogTags?.skinTypes || [],
      concerns: (catalogTags?.concerns || []).map(({ name }) => name),
      looks: catalogTags?.beauty?.suitableLooks || [],
      averageRating: rating?.average || 0,
      reviewCount: rating?.count || 0,
    };
  });
}

module.exports = { getCatalogMetadata };
