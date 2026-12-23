const { hexToLab, isLab } = require("../utils/shadeColor");
const { deltaE2000 } = require("../utils/ciede2000");
const Product = require("../models/Product");
const ProductAiTags = require("../models/ProductAiTags");
const { normalize, normalizeRole } = require("./lookRecipeOptions");
const { loadCatalogVariants } = require("./catalogVariants");
const { isMatchingShade, shadeRevision } = require("./shadeLibrary");

// Monk Skin Tone Scale by Ellis Monk, made available by Google under CC BY 4.0.
// https://skintone.google/
const monkSwatches = [
  "#F6EDE4", "#F3E7DB", "#F7EAD0", "#EADABA", "#D7BD96",
  "#A07E56", "#825C43", "#604134", "#3A312A", "#292420",
];

function rankShades(options, target, settings) {
  const { family, depth, finish } = target;
  return options.flatMap(({ id, label, type, stock, shadeProfile, productId, productName }) => {
    if (type !== "SHADE" || stock <= 0 || !isMatchingShade(shadeProfile)) return [];
    const { lab, undertone, hex } = shadeProfile;
    if ((finish && shadeProfile.finish !== finish) || (family && shadeProfile.colorFamily !== family)) return [];
    if ((settings.blockCoolOnWarm && target.undertone === "warm" && undertone === "cool") ||
        (!settings.neutralFallback && target.undertone !== "neutral" && undertone === "neutral")) return [];
    const deltaE = family ? null : deltaE2000(target.lab, lab);
    if (deltaE !== null && (!Number.isFinite(deltaE) || deltaE > settings.closeLimit)) return [];
    return [{
      id, label, hex, undertone, deltaE, productId, productName,
      shadeCode: shadeProfile.code, swatchUrl: shadeProfile.swatchUrl, shadeProfile,
      shadeDepth: shadeProfile.depth,
      match: family ? "family" : deltaE <= settings.perfectLimit ? "perfect" : "close",
    }];
  }).sort((left, right) => {
    const preference = (shade) => shade.undertone === target.undertone ? 0 : shade.undertone === "neutral" ? 1 : 2;
    return (settings.preferUndertone ? preference(left) - preference(right) : 0)
      || (family ? Math.abs(left.shadeDepth - depth) - Math.abs(right.shadeDepth - depth) : left.deltaE - right.deltaE)
      || left.id.localeCompare(right.id);
  }).slice(0, 1 + settings.alternatives)
    .map(({ deltaE, shadeDepth, shadeProfile, ...shade }) => ({
      ...shade, deltaE: deltaE === null ? null : Number(deltaE.toFixed(2)), shadeRevision: shadeRevision(shadeProfile),
    }));
}

async function previewLookShades(recipe, monk, undertone, settings,
  { allowedProducts, preferences = {}, referenceLab, includeManualShades = false } = {}) {
  const reference = monkSwatches[monk - 1];
  const pinnedIds = recipe.steps.map(({ productId }) => productId).filter(Boolean);
  // Colour-matched steps may need another product of the same role when the pinned shade does not suit.
  const automaticRoles = new Set(recipe.steps.filter(({ role, colorRule }) =>
    role && colorRule?.mode && colorRule.mode !== "manual").map(({ role }) => role));
  const tagQuery = { includeInAIRecommendations: true, productType: "BEAUTY" };
  if (!automaticRoles.size) tagQuery.productId = { $in: pinnedIds };
  const tags = await ProductAiTags.find(tagQuery).select("productId beauty").lean();
  const chosenTags = tags.filter(({ productId, beauty }) =>
    pinnedIds.some((pinned) => String(pinned) === String(productId)) || automaticRoles.has(normalizeRole(beauty?.productRole)));
  const tagByProduct = new Map(chosenTags.map(({ productId, beauty }) => [String(productId), beauty]));
  const products = await Product.find({ _id: { $in: [...pinnedIds, ...chosenTags.map(({ productId }) => productId)] },
    productStatus: 1, productType: "BEAUTY" }).select("productname productType variants").lean();
  const variants = await loadCatalogVariants(products);
  const productNames = new Map(products.map(({ _id, productname }) => [String(_id), productname]));
  const candidatesByRole = new Map();
  for (const [productId, beauty] of tagByProduct) {
    if (!productNames.has(productId)) continue;
    const role = normalizeRole(beauty?.productRole);
    if (!candidatesByRole.has(role)) candidatesByRole.set(role, []);
    candidatesByRole.get(role).push(productId);
  }
  const steps = recipe.steps.map(({ _id, title, productId, variantId, role, required, finish, coverage, colorRule }) => {
    const id = productId ? String(productId) : null;
    const name = id ? productNames.get(id) || null : null;
    const chosenRole = role || normalizeRole(tagByProduct.get(id)?.productRole);
    const base = ["foundation", "concealer"].includes(chosenRole);
    const mode = !role && base && (!colorRule?.mode || colorRule.mode === "manual") ? "skin" : colorRule?.mode || "manual";
    if (preferences.ownedRoles?.includes(chosenRole)) return { _id, title, role: chosenRole, product: null, status: "owned", shades: [], required };
    const pinUsable = !id || (name && (!allowedProducts || allowedProducts.has(id)));
    if (!pinUsable && (mode === "manual" || !role)) return { _id, title, role: chosenRole, product: null, status: "unavailable", shades: [], required };
    if (mode === "manual") {
      const pinned = includeManualShades && id && variantId && variants.get(id)?.find((option) =>
        option.id === String(variantId) && option.type === "SHADE" && option.stock > 0 &&
        isMatchingShade(option.shadeProfile));
      const shades = pinned ? [{ id: pinned.id, label: pinned.label, hex: pinned.color,
        shadeCode: pinned.shadeCode, swatchUrl: pinned.swatchUrl }] : [];
      return { _id, title, role: chosenRole, product: name, status: id ? "manual" : "tutorial", shades, required };
    }
    if (!reference) return { _id, title, role: chosenRole, product: name, status: "tone-required", shades: [], required };
    const depth = mode === "relative" ? Math.max(1, Math.min(10, monk + (colorRule.offset || 0))) : monk;
    const target = { lab: mode === "skin" && isLab(referenceLab) ? referenceLab : hexToLab(monkSwatches[depth - 1]), depth, undertone, finish: finish || preferences.finish, family: mode === "family" ? colorRule.family : "" };
    const desiredCoverage = coverage || (base ? preferences.coverage : "");
    const findShades = (productIds, { onlyPinned = false, exact = true } = {}) => {
      const candidates = productIds.flatMap((sourceId) => {
        const tag = tagByProduct.get(sourceId);
        if (!tag || (allowedProducts && !allowedProducts.has(sourceId)) ||
            (exact && desiredCoverage && normalize(tag.coverage) !== desiredCoverage)) return [];
        return (variants.get(sourceId) || []).filter((variant) => !onlyPinned || variant.id === String(variantId))
          .map((variant) => ({ ...variant, productId: sourceId, productName: productNames.get(sourceId) }));
      });
      return rankShades(candidates, exact ? target : { ...target, finish: "" },
        { ...settings, blockCoolOnWarm: base && settings.blockCoolOnWarm });
    };
    const sameRole = candidatesByRole.get(chosenRole) || [];
    // The look's own shade first, then its other shades, then the same kind of product.
    // Finish and coverage give way last: a shade that suits the skin matters more.
    const searches = [
      ...(id && variantId ? [() => findShades([id], { onlyPinned: true })] : []),
      ...(id ? [() => findShades([id])] : []),
      ...(role || !id ? [() => findShades(sameRole), () => findShades(sameRole, { exact: false })] : []),
    ];
    let shades = [];
    for (const search of searches) if (!shades.length) shades = search();
    if (!shades.length && !pinUsable) return { _id, title, role: chosenRole, product: null, status: "unavailable", shades: [], required };
    if (shades.length && id && !shades.some(({ productId: shadeProduct }) => shadeProduct === id))
      return { _id, title, role: chosenRole, product: shades[0].productName, status: "matched", shades, required };
    return { _id, title, role: chosenRole, product: name, status: shades.length ? "matched" : "no-close-shade", shades, required };
  });
  return { reference, steps };
}

module.exports = { rankShades, previewLookShades, monkSwatches };
