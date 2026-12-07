const jwt = require("jsonwebtoken");
const { evaluateLookProducts } = require("./aiSafety");
const { getSettings } = require("./aiAvailability");
const { previewLookShades } = require("./lookShadeMatching");
const { loadKitCatalog, resolveLookSteps } = require("./lookKitCatalog");

const audience = "look-matched-kit";
const asError = (status, message) => Object.assign(new Error(message), { status });

function allowedCatalog(catalog, budget) {
  return new Set(catalog.eligible.filter(({ _id }) => !budget ||
    String(catalog.tagsByProduct.get(String(_id))?.priceBand || "").toLowerCase() === budget)
    .map(({ _id }) => String(_id)));
}

async function matchLookKit(recipe, { monk, undertone }, answers, preferences, account) {
  const [{ shadeMatching }, safety, catalog] = await Promise.all([
    getSettings(), evaluateLookProducts(answers, undefined, { ...preferences, requireAI: true }), loadKitCatalog([recipe]),
  ]);
  const allowedProducts = allowedCatalog(safety, preferences.budget);
  const matched = await previewLookShades(recipe, monk, undertone, shadeMatching, { allowedProducts, preferences });
  const pins = new Map(resolveLookSteps(recipe.steps, catalog).map((step) => [String(step._id), step]));
  const selections = new Map();
  const steps = matched.steps.map((step) => {
    const manual = pins.get(String(step._id));
    if (preferences.ownedRoles?.includes(manual?.role)) return { ...step, status: "owned" };
    if (["tutorial", "owned"].includes(step.status)) return step;
    const preferred = step.shades.find(({ productId, id }) => !selections.has(productId) || selections.get(productId) === id);
    if (preferred) {
      selections.set(preferred.productId, preferred.id);
      return { ...step, chosen: { productId: preferred.productId, productName: preferred.productName,
        variantId: preferred.id, label: preferred.label, hex: preferred.hex, deltaE: preferred.deltaE } };
    }
    const pinnedId = manual?.product && String(manual.product._id);
    if (step.status === "manual" && pinnedId && allowedProducts.has(pinnedId) &&
        (!selections.has(pinnedId) || selections.get(pinnedId) === manual.cartChoice)) {
      selections.set(pinnedId, manual.cartChoice);
      return { ...step, chosen: { productId: pinnedId, productName: manual.product.productname,
        variantId: manual.cartChoice, label: manual.product.variantLabel } };
    }
    return { ...step, status: step.status === "manual" ? "unavailable" : "no-close-shade" };
  });
  const kitAvailable = selections.size > 0 && steps.every(({ required, chosen, status }) =>
    required === false || chosen || ["tutorial", "owned"].includes(status));
  const safetyAnswers = answers.filter(({ key }) => ["pregnancy", "allergy", "sensitivity", "age"].includes(key));
  const token = kitAvailable ? jwt.sign({
    recipeId: String(recipe._id), updatedAt: recipe.updatedAt?.toISOString() || null,
    account: account ? String(account) : null, selections: [...selections], answers: safetyAnswers,
    flags: preferences.flags || [], exclusions: preferences.exclusions || [], budget: preferences.budget,
  }, process.env.JWT_SECRET, { algorithm: "HS256", audience, expiresIn: "15m" }) : null;
  const safetyMessages = [...new Set(safety.fired.map(({ message }) => message).filter(Boolean))];
  return { result: { monk, undertone, steps, kitAvailable, safetyMessages }, token, excluded: safety.excluded };
}

async function getMatchedSelections(recipe, token, customer) {
  if (typeof token !== "string" || token.length > 16000) throw asError(400, "Invalid shade selection.");
  let match;
  try { match = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ["HS256"], audience }); }
  catch { throw asError(409, "This shade match expired. Preview your shades again."); }
  if (match.recipeId !== String(recipe._id) || match.updatedAt !== (recipe.updatedAt?.toISOString() || null) ||
      (match.account && match.account !== String(customer))) throw asError(409, "This shade match is no longer valid.");
  const ids = match.selections.map(([id]) => id);
  const current = await evaluateLookProducts(match.answers, undefined, { ...match, requireAI: true }, ids);
  const allowed = allowedCatalog(current, match.budget);
  if (ids.some((id) => !allowed.has(id))) throw asError(409, "A matched product is no longer available for this kit.");
  return new Map(match.selections);
}

module.exports = { matchLookKit, getMatchedSelections };
