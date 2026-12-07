const Product = require("../models/Product");
const ProductAiTags = require("../models/ProductAiTags");
const Ingredients = require("../models/ProductIngredients");
const AISafetyRules = require("../models/AISafetyRules");
const { hasCatalogStock, loadCatalogVariants } = require("./catalogVariants");

const normalizeSafetyTerm = (value) => String(value || "").normalize("NFKC").toLowerCase().replace(/[_-]/g, " ").replace(/\s+/g, " ").trim();
const safetyQuestions = {
  pregnancy: "Are you pregnant or breastfeeding?",
  sensitivity: "How often do products cause stinging or irritation?",
  allergy: "Any known ingredient allergies?",
};
const pregnancyContraindications = /pregnan|retinoid|retinol|high dose salicylic acid|hydroquinone/;
const pregnancyIngredients = /retinoid|retinol|hydroquinone/;

function getSafetyProfile(answers) {
  const answerFor = (key) => answers.find((item) =>
    ["Skin", "Look"].includes(item.category) && item.question === safetyQuestions[key]
  )?.answer;
  const allergies = (answerFor("allergy") || "").split(/[,;\n]/).map(normalizeSafetyTerm);
  return {
    pregnancy: normalizeSafetyTerm(answerFor("pregnancy")) !== "no",
    sensitivity: normalizeSafetyTerm(answerFor("sensitivity")) !== "rarely",
    allergies: allergies.filter((value) => value && value !== "none"),
  };
}

function getExclusionReasons(tags, ingredientNames, profile, rules) {
  const { pregnancy, sensitivity, allergies } = profile;
  const reasons = new Set();
  if (pregnancy && (tags.some((value) => pregnancyContraindications.test(value)) ||
      ingredientNames.some((name) => pregnancyIngredients.test(name)))) reasons.add("Pregnancy or breastfeeding");
  if (sensitivity && tags.some((value) => value.includes("sensitive"))) reasons.add("Skin sensitivity");
  if (allergies.length && (!ingredientNames.length ||
      allergies.some((term) => ingredientNames.some((name) => name.includes(term))))) reasons.add("Ingredient allergy");
  for (const { target, term } of rules) {
    const values = target === "INGREDIENT" ? ingredientNames : tags;
    if ((target === "INGREDIENT" && !values.length) || values.some((value) => value.includes(term))) {
      reasons.add((target === "INGREDIENT" ? "Ingredient contains " : "Contraindication contains ") + term);
    }
  }
  return [...reasons];
}

async function evaluateProducts(module, answers, draft, preferences = {}, candidateIds) {
  const profile = getSafetyProfile(answers);
  if (preferences.flags?.includes("pregnant")) profile.pregnancy = true;
  if (preferences.flags?.includes("sensitive")) profile.sensitivity = true;
  profile.allergies.push(...(preferences.exclusions || []).map(normalizeSafetyTerm).filter(Boolean));
  const [tags, configuration] = await Promise.all([
    ProductAiTags.find({
      productType: module === "skin" ? "SKIN_CARE" : "BEAUTY",
      ...(candidateIds ? { productId: { $in: candidateIds } } : {}),
      ...(module === "look" && preferences.requireAI ? { includeInAIRecommendations: true } : {}),
      ...(module === "skin" ? {
        includeInAIRecommendations: true, "skinTypes.0": { $exists: true }, "concerns.0": { $exists: true },
      } : {}),
    }).select("productId contraindications skinTypes concerns routineStep timeOfUse priceBand").lean(),
    draft ? { rules: draft } : AISafetyRules.findById("recommendations").lean(),
  ]);
  const applicable = (configuration?.rules || []).filter(({ enabled, condition, module: applies = "skin" }) =>
    enabled && (applies === module || applies === "both") && (condition === "ALWAYS" || (condition === "PREGNANCY" && profile.pregnancy) ||
      (condition === "SENSITIVITY" && profile.sensitivity))
  );
  const requireTags = module === "skin" || preferences.requireAI;
  const ids = (!requireTags && candidateIds) || tags.map(({ productId }) => productId);
  const [candidates, ingredients] = await Promise.all([
    Product.find({ _id: { $in: ids }, productStatus: 1,
      ...(module === "look" ? { productType: "BEAUTY" } : {}),
    })
      .select("productname description pagelink productimages price final_price category subCategory size shade productStatus quantity variants ingredients keyActives")
      .sort({ _id: 1 }).lean(),
    Ingredients.find({ productId: { $in: ids } }).select("productId ingredientList keyActives.name").lean(),
  ]);
  const variants = await loadCatalogVariants(candidates);
  const detailsById = new Map(ingredients.map((entry) => [String(entry.productId), entry]));
  const tagsByProduct = new Map(tags.map((tag) => [String(tag.productId), tag]));
  const eligible = [];
  const ingredientsByProduct = new Map();
  const excluded = [];
  for (const { ingredients: legacyIngredients, keyActives, variants: _variants, ...product } of candidates) {
    const productId = String(product._id);
    if (!hasCatalogStock(product, variants.get(productId))) continue;
    const details = detailsById.get(productId);
    const names = [
      ...(details?.ingredientList || []),
      ...(details?.keyActives || []).map((item) => item?.name),
      ...(Array.isArray(legacyIngredients) ? legacyIngredients : [legacyIngredients]).map((item) => item?.name || item),
      ...(Array.isArray(keyActives) ? keyActives : []).map((item) => item?.name),
    ].map(normalizeSafetyTerm).filter(Boolean);
    const contraindications = tagsByProduct.get(productId)?.contraindications || [];
    const reasons = getExclusionReasons(contraindications.map(normalizeSafetyTerm), names, profile, applicable);
    if (reasons.length) excluded.push({ productId, name: product.productname, reasons });
    else {
      eligible.push(product);
      ingredientsByProduct.set(productId, names);
    }
  }
  return { eligible, excluded, ingredientsByProduct, tagsByProduct };
}

const evaluateSkincareProducts = (answers, draft, preferences, candidateIds) => evaluateProducts("skin", answers, draft, preferences, candidateIds);
const evaluateLookProducts = (answers, draft, preferences, candidateIds) => evaluateProducts("look", answers, draft, preferences, candidateIds);

module.exports = { evaluateSkincareProducts, evaluateLookProducts, normalizeSafetyTerm, safetyQuestions };
