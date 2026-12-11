const jwt = require("jsonwebtoken");
const { evaluateLookProducts, applyListRules } = require("./aiSafety");
const { getSettings } = require("./aiAvailability");
const { normalize } = require("./lookRecipeOptions");
const { previewLookShades } = require("./lookShadeMatching");
const { loadKitCatalog, resolveLookSteps } = require("./lookKitCatalog");
const { loadCatalogVariants } = require("./catalogVariants");
const { shadeRevision } = require("./shadeLibrary");
const Product = require("../models/Product");

const audience = "look-matched-kit";
const asError = (status, message) => Object.assign(new Error(message), { status });

function allowedCatalog(catalog, budget) {
  return new Set(catalog.eligible.filter(({ _id }) => !budget ||
    String(catalog.tagsByProduct.get(String(_id))?.priceBand || "").toLowerCase() === budget)
    .map(({ _id }) => String(_id)));
}

async function matchLookKit(recipe, { monk, undertone, lab, estimated }, answers, preferences, account, features = {}) {
  const [{ shadeMatching }, safety, catalog] = await Promise.all([
    getSettings(), evaluateLookProducts(answers, undefined, { ...preferences, requireAI: true }), loadKitCatalog([recipe]),
  ]);
  const allowedProducts = allowedCatalog(safety, preferences.budget);
  const matched = await previewLookShades(recipe, monk, undertone, shadeMatching, { allowedProducts, preferences, referenceLab: lab });
  const pins = new Map(resolveLookSteps(recipe.steps, catalog).map((step) => [String(step._id), step]));
  const selections = new Map();
  const steps = matched.steps.map((matchedStep) => {
    const manual = pins.get(String(matchedStep._id));
    const step = { ...matchedStep, instruction: manual?.instruction, tutorialImage: manual?.tutorialImage,
      tutorialVideo: manual?.tutorialVideo,
      placementNotes: (manual?.placements || [])
        .filter(({ feature, shape }) => normalize(features[feature]) === shape)
        .map(({ instruction }) => instruction),
    };
    if (preferences.ownedRoles?.includes(manual?.role)) return { ...step, status: "owned" };
    if (["tutorial", "owned"].includes(step.status)) return step;
    const preferred = step.shades.find(({ productId, id }) => !selections.has(productId) || selections.get(productId) === id);
    if (preferred) {
      selections.set(preferred.productId, preferred.id);
      return { ...step, chosen: { productId: preferred.productId, productName: preferred.productName,
        variantId: preferred.id, label: preferred.label, hex: preferred.hex, deltaE: preferred.deltaE,
        shadeCode: preferred.shadeCode, swatchUrl: preferred.swatchUrl, shadeRevision: preferred.shadeRevision } };
    }
    const pinnedId = manual?.product && String(manual.product._id);
    if (step.status === "manual" && pinnedId && allowedProducts.has(pinnedId) &&
        (!selections.has(pinnedId) || selections.get(pinnedId) === manual.cartChoice)) {
      selections.set(pinnedId, manual.cartChoice);
      const variant = catalog.variants.get(pinnedId)?.find(({ id }) => id === manual.cartChoice);
      const revision = shadeRevision(variant?.shadeProfile);
      return { ...step, chosen: { productId: pinnedId, productName: manual.product.productname,
        variantId: manual.cartChoice, label: manual.product.variantLabel,
        ...(revision && { hex: variant.color, shadeCode: variant.shadeCode, swatchUrl: variant.swatchUrl,
          shadeRevision: revision }) } };
    }
    return { ...step, status: step.status === "manual" ? "unavailable" : step.status };
  });
  const byId = new Map(safety.eligible.map((product) => [String(product._id), product]));
  const list = applyListRules([...selections.keys()].map((id) => byId.get(id)), safety);
  const kept = new Map(list.products.map((product) => [String(product._id), product]));
  const recommended = steps.map((step) => {
    const chosen = step.chosen && kept.get(step.chosen.productId);
    if (!chosen) return { ...step, chosen: undefined, shades: [],
      ...(step.chosen ? { status: "safety-blocked", product: null } : {}) };
    const shades = step.shades.filter(({ productId }) => {
      if (productId === step.chosen.productId) return true;
      const alternative = [...kept.values()].filter(({ _id }) => String(_id) !== step.chosen.productId);
      if (!alternative.some(({ _id }) => String(_id) === productId)) alternative.push(byId.get(productId));
      return applyListRules(alternative, safety).products.length === alternative.length;
    });
    return { ...step, shades, chosen: { ...step.chosen, safetyNotes: chosen.safetyNotes } };
  });
  for (const id of selections.keys()) if (!kept.has(id)) selections.delete(id);
  const kitAvailable = selections.size > 0 && recommended.every(({ required, chosen, status }) =>
    required === false || chosen || ["tutorial", "owned"].includes(status));
  const shadeRevisions = recommended.flatMap(({ chosen }) =>
    chosen?.shadeRevision ? [[chosen.productId, chosen.variantId, chosen.shadeRevision]] : []);
  const token = selections.size ? jwt.sign({
    recipeId: String(recipe._id), updatedAt: recipe.updatedAt?.toISOString() || null,
    account: account ? String(account) : null, selections: [...selections], shadeRevisions, kitAvailable, answers,
    flags: preferences.flags || [], exclusions: preferences.exclusions || [], budget: preferences.budget,
  }, process.env.JWT_SECRET, { algorithm: "HS256", audience, expiresIn: "15m" }) : null;
  return { result: { monk, undertone, estimated, steps: recommended, kitAvailable, safetyMessages: [...new Set([...list.messages, ...list.warnings])],
    dermBanner: list.dermBanner }, token, excluded: [...safety.excluded, ...list.removed] };
}

async function getMatchedSelections(recipe, token, customer, productId) {
  if (typeof token !== "string" || token.length > 65000) throw asError(400, "Invalid shade selection.");
  let match;
  try { match = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ["HS256"], audience }); }
  catch { throw asError(409, "This shade match expired. Preview your shades again."); }
  if (match.recipeId !== String(recipe._id) || match.updatedAt !== (recipe.updatedAt?.toISOString() || null) ||
      (match.account && match.account !== String(customer))) throw asError(409, "This shade match is no longer valid.");
  if (productId === undefined && match.kitAvailable === false) {
    throw asError(409, "Some required products are unavailable for this kit.");
  }
  const ids = match.selections.map(([id]) => id);
  if (productId !== undefined && !ids.includes(productId)) {
    throw asError(400, "Choose a product from the matched look.");
  }
  const current = await evaluateLookProducts(match.answers, undefined, { ...match, requireAI: true }, ids);
  const allowed = allowedCatalog(current, match.budget);
  const byId = new Map(current.eligible.map((product) => [String(product._id), product]));
  if (ids.some((id) => !allowed.has(id)) || applyListRules(ids.map((id) => byId.get(id)), current).removed.length) {
    throw asError(409, "A matched product is no longer available for this kit.");
  }
  if (match.shadeRevisions?.length) {
    const products = await Product.find({ _id: { $in: match.shadeRevisions.map(([id]) => id) },
      productType: "BEAUTY", productStatus: 1 }).select("productType variants").lean();
    const variants = await loadCatalogVariants(products);
    for (const [id, variantId, revision] of match.shadeRevisions) {
      if (productId !== undefined && productId !== id) continue;
      const option = variants.get(id)?.find(({ id }) => id === variantId);
      if (!option?.stock || shadeRevision(option.shadeProfile) !== revision) {
        throw asError(409, "A matched shade changed. Preview your shades again.");
      }
    }
  }
  return new Map(productId === undefined ? match.selections : match.selections.filter(([id]) => id === productId));
}

module.exports = { matchLookKit, getMatchedSelections };
