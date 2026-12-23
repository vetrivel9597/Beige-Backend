// Ranks products from the curated catalogue tags and the scan result. The vision model only
// describes the photo; choosing products here is instant and always returns real, tagged items.
const normalizedKey = (value) => String(value || "").trim().toLowerCase().replace(/[\s-]+/g, "_");
// Product tags and older templates use these names for concerns in the library.
const concernAliases = { pores: "enlarged_pores", dullness: "uneven_tone", dryness: "dehydration", aging: "fine_lines" };
const concernKey = (value) => concernAliases[normalizedKey(value)] || normalizedKey(value);

const certainty = { high: 1, medium: 0.75, "self-reported": 0.8 };
const essentials = new Set(["cleanser", "moisturiser", "sunscreen"]);
const usageByStep = {
  cleanser: "Massage onto damp skin, then rinse.",
  toner: "Apply after cleansing, before serum.",
  serum: "Apply a few drops before moisturiser.",
  moisturiser: "Apply after serum as the last step at night, or before sunscreen in the morning.",
  sunscreen: "Apply as the last morning step and reapply during the day.",
  mask: "Use as the label directs, after cleansing.",
  treatment: "Apply a thin layer to the areas that need it.",
  eye_cream: "Pat gently around the eyes.",
  face_oil: "Press in a few drops after moisturiser.",
  exfoliator: "Start with once a week on clean skin.",
  makeup_remover: "Use before your cleanser in the evening.",
};

// How much each observed concern should count, from its strength and how sure the scan was.
// Low-confidence concerns are shown to the customer but never decide a product.
function concernNeeds(observations = []) {
  return new Map(observations.filter(({ confidence }) => certainty[confidence]).map(({ key, concern, score, confidence }) => [concernKey(key), {
    name: concern || key, weight: certainty[confidence] * Math.max(0.2, score ?? 0.6),
  }]));
}

function matchConcerns(tag, needs) {
  const matches = new Map();
  for (const { name, strength } of tag?.concerns || []) {
    const key = concernKey(name);
    if (needs.has(key)) matches.set(key, Math.max(matches.get(key) || 0, strength || 1));
  }
  return matches;
}

const joinNames = (names) => names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
const suitsType = (tag, skinType) => !skinType || (tag?.skinTypes || []).some((value) => normalizedKey(value) === skinType);

function describeMatch(tag, matches, needs, skinTypeName) {
  const names = [...matches.keys()].sort((a, b) => needs.get(b).weight - needs.get(a).weight)
    .slice(0, 2).map((key) => needs.get(key).name.toLowerCase());
  const suits = skinTypeName ? `suits ${skinTypeName.toLowerCase().replace(/ skin$/, "")} skin` : "";
  if (names.length) return `Chosen for ${joinNames(names)}${suits ? `, and ${suits}` : ""}.`;
  return suits ? `This ${normalizedKey(tag?.routineStep).replaceAll("_", " ") || "product"} ${suits}.`
    : "A gentle fit for a daily routine.";
}

const usageFor = (tag) => usageByStep[normalizedKey(tag?.routineStep)] || "Follow the product label instructions.";

function rankSkinProducts({ products, tagsByProduct, ingredientsByProduct, observations, concerns = [], skinType, skinTypeName, limit = 3 }) {
  const needs = concernNeeds(observations);
  const helpful = new Map(concerns.map(({ key, ingredients = [] }) => [key, ingredients.map((name) => name.toLowerCase().trim())]));
  const candidates = products.flatMap((product) => {
    const id = String(product._id);
    const tag = tagsByProduct.get(id);
    if (!tag || !suitsType(tag, skinType)) return [];
    const matches = matchConcerns(tag, needs);
    const names = ingredientsByProduct?.get(id) || [];
    const ingredientScore = [...needs].reduce((sum, [key, { weight }]) =>
      sum + (helpful.get(key)?.some((name) => names.includes(name)) ? weight : 0), 0);
    return [{ id, product, tag, matches, ingredientScore, step: normalizedKey(tag.routineStep) }];
  });
  const picked = [];
  const covered = new Set();
  const steps = new Set();
  while (picked.length < limit && candidates.length) {
    // A concern already handled counts for less, so the picks work together instead of repeating.
    const value = ({ matches, ingredientScore, step }) => [...matches].reduce((sum, [key, strength]) =>
      sum + needs.get(key).weight * strength * (covered.has(key) ? 0.4 : 1), ingredientScore) +
      (essentials.has(step) ? 0.3 : 0) - (step && steps.has(step) ? 2 : 0);
    candidates.sort((a, b) => value(b) - value(a) || a.id.localeCompare(b.id));
    const best = candidates.shift();
    const strongest = Math.max(0, ...[...best.matches].map(([key, strength]) => needs.get(key).weight * strength));
    best.matches.forEach((_, key) => covered.add(key));
    if (best.step) steps.add(best.step);
    const { product, tag, matches, id } = best;
    picked.push({
      _id: id, productname: product.productname, description: product.description || "",
      pagelink: product.pagelink || "", productimages: product.productimages || [],
      price: product.price ?? null, final_price: product.final_price ?? product.price ?? null,
      category: product.category || "", subCategory: product.subCategory || "",
      reason: describeMatch(tag, matches, needs, skinTypeName), usage: usageFor(tag),
      priority: strongest >= 1 ? "high" : strongest > 0 ? "medium" : "low",
    });
  }
  return picked;
}

module.exports = { concernKey, normalizedKey, concernNeeds, matchConcerns, describeMatch, usageFor, suitsType, rankSkinProducts };
