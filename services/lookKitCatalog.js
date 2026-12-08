const Product = require("../models/Product");
const ProductAiTags = require("../models/ProductAiTags");
const { normalizeRole } = require("./lookRecipeOptions");
const { loadCatalogVariants, resolveCartVariant } = require("./catalogVariants");

async function loadKitCatalog(recipes) {
  const ids = [...new Set(recipes.flatMap(({ steps }) => steps.flatMap(({ productId }) =>
    productId ? [String(productId)] : [])))];
  const [products, tags] = await Promise.all([
    Product.find({ productType: "BEAUTY", productStatus: 1, _id: { $in: ids } }).select("productname quantity size shade variants").lean(),
    ProductAiTags.find({ productId: { $in: ids } }).select("productId beauty.productRole").lean(),
  ]);
  return { roles: new Map(tags.map(({ productId, beauty }) => [String(productId), normalizeRole(beauty?.productRole)])), byId: new Map(products.map((product) => [String(product._id), product])),
    variants: await loadCatalogVariants(products) };
}

function resolveLookSteps(steps, { byId, variants, roles }) {
  const selections = new Map(steps.filter(({ variantId }) => variantId)
    .map(({ productId, variantId }) => [String(productId), String(variantId)]));
  return steps.map(({ _id, title, instruction, productId, role, required, tutorialImage, tutorialVideo, placements, colorRule }) => {
    const id = String(productId);
    const product = byId.get(id);
    const choice = product && resolveCartVariant(product, variants.get(id), selections.get(id));
    const awaitingMatch = !productId && Boolean(colorRule?.mode && colorRule.mode !== "manual");
    return {
      _id, title, instruction, role: role || roles.get(id), required, tutorialImage, tutorialVideo, placements, awaitingMatch,
      hasProduct: Boolean(productId) || awaitingMatch,
      product: choice?.stock > 0 ? {
        _id: product._id, productname: product.productname, variantLabel: choice.variantId ? choice.label : null,
      } : null,
      cartChoice: choice?.stock > 0 ? choice.id : null,
    };
  });
}

function kitAvailable(steps) {
  return steps.some(({ product }) => product) && steps.every(({ hasProduct, required, product }) =>
    !hasProduct || required === false || product);
}

module.exports = { loadKitCatalog, resolveLookSteps, kitAvailable };
