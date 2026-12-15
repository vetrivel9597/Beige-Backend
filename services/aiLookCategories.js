const Categories = require("../models/AILookCategories");
const LookRecipe = require("../models/LookRecipe");

const everydayCategory = "everyday";
const celebrityCategory = "celebrity-inspired";
const defaultCategories = [
  [celebrityCategory, "Celebrity-inspired"], ["professional", "Professional / office"],
  [everydayCategory, "Casual / everyday"], ["bridal", "Bridal"],
  ["party", "Party / night out"], ["festive", "Festive"], ["date-night", "Date night"],
  ["no-makeup", "No-makeup makeup"], ["glam", "Glam / editorial"],
  ["monsoon", "Monsoon / sweat-proof"], ["photoshoot", "Photoshoot / HD"],
].map(([key, name]) => ({ key, name, description: "", coverImage: "", active: true, months: [] }));

const indiaMonth = new Intl.DateTimeFormat("en-IN", { month: "numeric", timeZone: "Asia/Kolkata" });

async function getLookCategories() {
  const record = await Categories.findById("look").lean();
  return { revision: record?.revision || 0, categories: record?.categories ?? defaultCategories };
}

function getVisibleCategories(categories, date = new Date()) {
  const month = Number(indiaMonth.format(date));
  return categories.filter(({ active, months = [] }) => active && (!months.length || months.includes(month)));
}

function lookCategoryKey(recipe) {
  return recipe.category || everydayCategory;
}

function canDisplayLook(recipe, visibleKeys) {
  const key = lookCategoryKey(recipe);
  return visibleKeys.has(key) && (key !== celebrityCategory ||
    (recipe.licenseConfirmed === true && Boolean(recipe.inspiredBy) && Boolean(recipe.imageCredit)));
}

async function findPublishedLook(slug, projection) {
  const [recipe, { categories }] = await Promise.all([
    LookRecipe.findOne({ slug, enabled: true })
      .select(projection + " category licenseConfirmed inspiredBy imageCredit").lean(),
    getLookCategories(),
  ]);
  const visibleKeys = new Set(getVisibleCategories(categories).map(({ key }) => key));
  return recipe && canDisplayLook(recipe, visibleKeys) ? recipe : null;
}

function parseImageUrl(value) {
  if (typeof value !== "string" || value.length > 1000) return null;
  if (!value.trim()) return "";
  try {
    const parsed = new URL(value.trim());
    return parsed.protocol === "https:" && !parsed.username && !parsed.password ? parsed.href : null;
  } catch { return null; }
}

module.exports = { everydayCategory, celebrityCategory, getLookCategories, getVisibleCategories,
  lookCategoryKey, canDisplayLook, findPublishedLook, parseImageUrl };
