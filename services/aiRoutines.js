const AIRoutineTemplates = require("../models/AIRoutineTemplates");

const roles = ["cleanser", "toner", "serum", "moisturiser", "sunscreen", "mask", "treatment",
  "eye_cream", "face_oil", "exfoliator", "makeup_remover"];
// Fewest and most steps allowed for each routine size, in the order customers see them.
const stepLimits = { basic: [3, 5], complete: [5, 5], standard: [6, 9], advanced: [6, 12] };
const sizes = Object.keys(stepLimits);
const budgets = ["budget", "mid", "premium"];

async function getRoutineTemplates() {
  const document = await AIRoutineTemplates.findById("skin").lean();
  return { templates: document?.templates || [], revision: document?.revision || 0 };
}

const invalid = (message) => Object.assign(new Error(message), { status: 400 });

// savedConcerns: concerns that saved templates already use, which may since have left the library.
function validateTemplates(input, skinTypes, concerns, savedConcerns = []) {
  if (!Array.isArray(input) || input.length > 60) throw invalid("Supply up to 60 routine templates.");
  const typeKeys = new Set(skinTypes.map(({ key }) => key));
  const concernKeys = new Set([...concerns.map(({ key }) => key), ...savedConcerns]);
  const uniqueKeys = new Set();
  const selectors = new Set();
  return input.map((template) => {
    const { key, name, skinType = "", concern = "", size, steps } = template || {};
    if (typeof key !== "string" || key.length > 48 || !/^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/.test(key) ||
        uniqueKeys.has(key) || typeof name !== "string" || !name.trim() || name.length > 80 ||
        !sizes.includes(size) ||
        (skinType !== "" && !typeKeys.has(skinType)) || (concern !== "" && !concernKeys.has(concern))) {
      throw invalid("Enter a unique template key, name and valid skin type, concern and size.");
    }
    const selector = JSON.stringify([skinType, concernKey(concern), size]);
    if (selectors.has(selector)) throw invalid("Only one template can use each skin type, concern and size combination.");
    const [least, most] = stepLimits[size];
    if (!Array.isArray(steps) || steps.length < least || steps.length > most) {
      throw invalid("Basic routines need 3 to 5 steps, Complete needs 5, Standard needs 6 to 9, and Advanced needs 6 to 12.");
    }
    const cleanSteps = steps.map((step) => {
      const { role, period, required, count } = step || {};
      if (!roles.includes(role) || !["AM", "PM"].includes(period) || typeof required !== "boolean" ||
          ![1, 2].includes(count)) throw invalid("Each step needs a period, role, and one or two products.");
      return { role, period, required, count };
    });
    uniqueKeys.add(key);
    selectors.add(selector);
    return { key, name: name.trim(), skinType, concern, size, isDefault: !skinType && !concern, steps: cleanSteps };
  });
}

function selectTemplate(templates, size, { skinType, concern }) {
  return templates.filter((template) => template.size === size &&
    (!template.skinType || template.skinType === skinType) && (!template.concern || concernKey(template.concern) === concernKey(concern)))
    .sort((a, b) => specificity(b) - specificity(a))[0];
}

const specificity = (template) => Number(Boolean(template.skinType)) + 2 * Number(Boolean(template.concern));
const normalizedKey = (value) => String(value || "").trim().toLowerCase().replace(/[\s-]+/g, "_");
const concernAliases = { pores: "enlarged_pores", dullness: "uneven_tone", dryness: "dehydration", aging: "fine_lines" };
const concernKey = (value) => concernAliases[normalizedKey(value)] || normalizedKey(value);

function buildRoutine(template, { skinType, concern, budget }, catalog) {
  const products = new Map();
  const byPeriod = { AM: [], PM: [] };
  const used = { AM: new Set(), PM: new Set() };
  for (const { role, period, required, count } of template.steps) {
    const available = catalog.eligible.flatMap((product) => {
      const id = String(product._id);
      const tag = catalog.tagsByProduct.get(id);
      if (!tag || used[period].has(id) || tag.routineStep?.toLowerCase() !== role ||
          !["BOTH", period].includes(String(tag.timeOfUse || "BOTH").toUpperCase()) ||
          (skinType && !tag.skinTypes.some((value) => normalizedKey(value) === skinType)) ||
          (budget && normalizedKey(tag.priceBand) !== budget)) return [];
      const score = (tag.concerns || []).reduce((best, item) => {
        return concernKey(item.name) === concernKey(concern) ? Math.max(best, item.strength) : best;
      }, 0);
      return [{ id, product, score }];
    }).sort((a, b) => b.score - a.score || a.id.localeCompare(b.id)).slice(0, count);
    for (const { id, product, score } of available) {
      used[period].add(id);
      if (!products.has(id)) products.set(id, { ...product, _id: id, reason: score > 0
        ? "Catalog tags match your main concern." : "Matches this step in your routine.", usage: "" });
    }
    byPeriod[period].push({ role, required, count, productIds: available.map(({ id }) => id),
      missing: available.length < count });
  }
  return { key: template.key, name: template.name, size: template.size, steps: byPeriod, products: [...products.values()] };
}

function buildMatchingRoutines(templates, profile, catalog) {
  return sizes.flatMap((size) => {
    const template = selectTemplate(templates, size, profile);
    return template ? [buildRoutine(template, profile, catalog)] : [];
  });
}

module.exports = { getRoutineTemplates, validateTemplates, buildRoutine, buildMatchingRoutines, roles, sizes, stepLimits, budgets };
