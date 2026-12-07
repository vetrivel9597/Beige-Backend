const AIRoutineTemplates = require("../models/AIRoutineTemplates");

const roles = ["cleanser", "toner", "serum", "moisturiser", "sunscreen", "mask", "treatment"];
const sizes = ["basic", "complete", "advanced"];
const budgets = ["budget", "mid", "premium"];

async function getRoutineTemplates() {
  const document = await AIRoutineTemplates.findById("skin").lean();
  return { templates: document?.templates || [], revision: document?.revision || 0 };
}

const invalid = (message) => Object.assign(new Error(message), { status: 400 });

function validateTemplates(input, skinTypes, concerns) {
  if (!Array.isArray(input) || input.length > 60) throw invalid("Supply up to 60 routine templates.");
  const typeKeys = new Set(skinTypes.map(({ key }) => key));
  const concernKeys = new Set(concerns.map(({ key }) => key));
  const uniqueKeys = new Set();
  const selectors = new Set();
  return input.map((template) => {
    const { key, name, skinType = "", concern = "", size, isDefault, steps } = template || {};
    if (typeof key !== "string" || key.length > 48 || !/^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/.test(key) ||
        uniqueKeys.has(key) || typeof name !== "string" || !name.trim() || name.length > 80 ||
        typeof isDefault !== "boolean" || !sizes.includes(size) ||
        (skinType !== "" && !typeKeys.has(skinType)) || (concern !== "" && !concernKeys.has(concern))) {
      throw invalid("Enter a unique template key, name and valid skin type, concern and size.");
    }
    if (isDefault !== (!skinType && !concern)) {
      throw invalid("Default templates apply to all skin types and concerns. Other templates need a skin type or concern.");
    }
    const selector = JSON.stringify([skinType, concern, size]);
    if (selectors.has(selector)) throw invalid("Only one template can use each skin type, concern and size combination.");
    const limits = { basic: [3, 3], complete: [5, 5], advanced: [6, 12] }[size];
    if (!Array.isArray(steps) || steps.length < limits[0] || steps.length > limits[1]) {
      throw invalid("Basic routines need 3 steps, Complete needs 5, and Advanced needs 6 to 12.");
    }
    const cleanSteps = steps.map((step) => {
      const { role, period, required, count } = step || {};
      if (!roles.includes(role) || !["AM", "PM"].includes(period) || typeof required !== "boolean" ||
          ![1, 2].includes(count)) throw invalid("Each step needs a period, role, and one or two products.");
      return { role, period, required, count };
    });
    uniqueKeys.add(key);
    selectors.add(selector);
    return { key, name: name.trim(), skinType, concern, size, isDefault, steps: cleanSteps };
  });
}

function selectTemplate(templates, size, { skinType, concern }) {
  return templates.filter((template) => template.size === size &&
    (!template.skinType || template.skinType === skinType) && (!template.concern || template.concern === concern))
    .sort((a, b) => specificity(b) - specificity(a))[0];
}

const specificity = (template) => Number(Boolean(template.skinType)) + 2 * Number(Boolean(template.concern));
const normalizedKey = (value) => String(value || "").trim().toLowerCase().replace(/[\s-]+/g, "_");
const concernAliases = { pores: "enlarged_pores", dullness: "uneven_tone", dryness: "dehydration" };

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
        const key = normalizedKey(item.name);
        return key === concern || concernAliases[key] === concern ? Math.max(best, item.strength) : best;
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

module.exports = { getRoutineTemplates, validateTemplates, buildRoutine, buildMatchingRoutines, roles, sizes, budgets };
