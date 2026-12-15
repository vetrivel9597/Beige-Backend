const { invalidatePublicConfig } = require("../services/aiConfigCache");
const { isValidObjectId } = require("mongoose");
const LookRecipe = require("../models/LookRecipe");
const Product = require("../models/Product");
const { getCartAttribution, markCartAddition } = require("../services/aiAttribution");
const { addProductsToCart } = require("../services/cartProducts");
const { roles, finishes, coverages, families, featureOptions } = require("../services/lookRecipeOptions");
const { createAuditLog } = require("../services/auditLogService");
const { everydayCategory, celebrityCategory, getLookCategories, getVisibleCategories,
  lookCategoryKey, canDisplayLook, findPublishedLook, parseImageUrl } = require("../services/aiLookCategories");
const { loadKitCatalog, resolveLookSteps, kitAvailable } = require("../services/lookKitCatalog");
const { evaluateLookProducts, applyListRules } = require("../services/aiSafety");
const { getMatchedSelections } = require("../services/lookMatchedKits");
const { loadCatalogVariants } = require("../services/catalogVariants");

const beautyProduct = { productType: "BEAUTY" };

exports.adminList = async (req, res, next) => {
  try {
    const [recipes, products, { categories }] = await Promise.all([
      LookRecipe.find().sort({ name: 1 }).lean(),
      Product.find(beautyProduct).select("productname sku productStatus variants").sort({ productname: 1 }).lean(),
      getLookCategories(),
    ]);
    const variants = await loadCatalogVariants(products);
    return res.json({ status: true, recipes, categories, options: { roles, finishes, coverages, families, featureOptions }, products: products.map(({ variants: embedded, ...product }) => ({
      ...product,
      variants: variants.get(String(product._id)).map(({ id, label, stock }) => ({ id, label, stock })),
    })) });
  } catch (error) { return next(error); }
};

function parseRecipe(body) {
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const { slug, steps, enabled } = body;
  if (!name || name.length > 100 || typeof slug !== "string" || slug.length > 100 ||
      !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || typeof enabled !== "boolean" ||
      !Array.isArray(steps) || steps.length < 1 || steps.length > 12) return null;
  const parsed = [];
  for (const step of steps) {
    const title = typeof step?.title === "string" ? step.title.trim() : "";
    const instruction = typeof step?.instruction === "string" ? step.instruction.trim() : "";
    if (!title || title.length > 100 || !instruction || instruction.length > 600 ||
        (step.productId && (typeof step.productId !== "string" || !isValidObjectId(step.productId))) ||
        (step.variantId && (!step.productId || typeof step.variantId !== "string" || !isValidObjectId(step.variantId)))) return null;
    const { role = "", required = true, finish = "", coverage = "", colorRule = {} } = step;
    const tutorialImage = parseImageUrl(step.tutorialImage ?? "");
    const tutorialVideo = parseImageUrl(step.tutorialVideo ?? "");
    const { mode = "manual", offset = 0, family = "" } = colorRule || {};
    if ((!["", ...roles].includes(role)) || typeof required !== "boolean" || (!["", ...finishes].includes(finish)) ||
        (!["", ...coverages].includes(coverage)) || !["manual", "skin", "relative", "family"].includes(mode) ||
        (mode !== "manual" && !role && !step.productId) ||
        (mode === "relative" && (!Number.isInteger(offset) || offset < -9 || offset > 9)) ||
        (mode === "family" && !families.includes(family)) || tutorialImage === null || tutorialVideo === null) return null;
    const placements = step.placements ?? [];
    const seen = new Set();
    if (!Array.isArray(placements) || placements.length > 12 || placements.some((placement) => {
      const { feature, shape, instruction: text } = placement || {};
      if (typeof feature !== "string" || !Object.hasOwn(featureOptions, feature) ||
          !featureOptions[feature].includes(shape) || typeof text !== "string" || !text.trim() || text.length > 400 ||
          seen.has(feature + "/" + shape)) return true;
      seen.add(feature + "/" + shape);
      return false;
    })) return null;
    parsed.push({
      title, instruction, role, required, finish, coverage, tutorialImage, tutorialVideo,
      placements: placements.map(({ feature, shape, instruction: text }) => ({ feature, shape, instruction: text.trim() })),
      colorRule: { mode, offset: mode === "relative" ? offset : 0, family: mode === "family" ? family : "" },
      productId: step.productId ? step.productId.toLowerCase() : null,
      variantId: step.variantId ? step.variantId.toLowerCase() : null,
    });
  }
  const description = typeof body.description === "string" ? body.description.trim() : null;
  const inspiredBy = typeof body.inspiredBy === "string" ? body.inspiredBy.trim() : null;
  const imageCredit = typeof body.imageCredit === "string" ? body.imageCredit.trim() : null;
  const { category, difficulty, minutes, occasionTags, featured, licenseConfirmed } = body;
  const images = { coverImage: parseImageUrl(body.coverImage), beforeImage: parseImageUrl(body.beforeImage),
    afterImage: parseImageUrl(body.afterImage) };
  if (description === null || description.length > 1000 || inspiredBy === null || inspiredBy.length > 120 ||
      imageCredit === null || imageCredit.length > 300 || typeof category !== "string" || category.length > 48 ||
      !["beginner", "intermediate", "pro"].includes(difficulty) || (minutes !== null &&
      (!Number.isInteger(minutes) || minutes < 1 || minutes > 360)) || typeof featured !== "boolean" ||
      typeof licenseConfirmed !== "boolean" || Object.values(images).includes(null) || !Array.isArray(occasionTags) ||
      occasionTags.length > 12 || occasionTags.some((tag) => typeof tag !== "string" || !tag.trim() || tag.length > 40)) return null;
  return { name, slug, enabled, steps: parsed, description, ...images, category, difficulty, minutes, featured,
    occasionTags: [...new Set(occasionTags.map((tag) => tag.trim()))], inspiredBy, imageCredit, licenseConfirmed };
}

function withDefaults(current, input) {
  return { category: everydayCategory, description: "", coverImage: "", beforeImage: "", afterImage: "",
    difficulty: "beginner", minutes: null, featured: false, occasionTags: [], inspiredBy: "", imageCredit: "",
    licenseConfirmed: false, ...current,
    steps: current?.steps?.map(({ productId, variantId, ...step }) => ({
      ...step, productId: productId ? String(productId) : null, variantId: variantId ? String(variantId) : null,
    })),
    ...input };
}

exports.save = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (id && !isValidObjectId(id)) return res.status(400).json({ status: false, message: "Invalid look ID." });
    const [before, { categories }] = await Promise.all([id ? LookRecipe.findById(id).lean() : null, getLookCategories()]);
    if (id && !before) return res.status(404).json({ status: false, message: "Recipe not found." });
    const input = req.body || {};
    const recipe = parseRecipe(withDefaults(before, input));
    if (!recipe || !categories.some(({ key }) => key === recipe.category)) {
      return res.status(400).json({ status: false, message: "Check the look name, category, steps and metadata. Image URLs must use HTTPS." });
    }
    const licenceFields = ["category", "coverImage", "beforeImage", "afterImage", "inspiredBy", "imageCredit"];
    if (recipe.category === celebrityCategory && input.licenseConfirmed !== true &&
        licenceFields.some((key) => (before?.[key] || "") !== recipe[key])) {
      recipe.licenseConfirmed = false;
    }
    if (recipe.enabled && recipe.category === celebrityCategory &&
        (!recipe.licenseConfirmed || !recipe.inspiredBy || !recipe.imageCredit)) {
      return res.status(400).json({ status: false, message: "Confirm the image licence, inspired-by name and image credit before publishing." });
    }
    const ids = [...new Set(recipe.steps.map((step) => step.productId).filter(Boolean))];
    if (recipe.enabled && !ids.length && !recipe.steps.some(({ role, colorRule }) => role && colorRule.mode !== "manual")) {
      return res.status(400).json({ status: false, message: "Configure a product or an automatic shade match before publishing." });
    }
    const products = await Product.find({ ...beautyProduct, _id: { $in: ids } }).select("variants").lean();
    if (products.length !== ids.length) {
      return res.status(400).json({ status: false, message: "Each linked product must be a beauty product in the catalog." });
    }
    const variants = await loadCatalogVariants(products);
    const selections = new Map();
    for (const { productId, variantId } of recipe.steps) {
      if (!productId || !variantId) continue;
      const options = variants.get(productId);
      if (!options?.some(({ id }) => id === variantId) ||
          (selections.has(productId) && selections.get(productId) !== variantId)) {
        return res.status(400).json({ status: false, message: "Choose one matching variant per linked product." });
      }
      selections.set(productId, variantId);
    }
    const saved = id
      ? await LookRecipe.findByIdAndUpdate(id, recipe, { new: true, runValidators: true })
      : await LookRecipe.create(recipe);
    if (!saved) return res.status(404).json({ status: false, message: "Recipe not found." });
    await invalidatePublicConfig();
    const audit = await createAuditLog({
      req, action: id ? "UPDATE" : "CREATE", module: "LOOK_AI", targetId: saved.id, targetName: saved.name,
      description: id ? "Updated a LookAI look" : "Created a LookAI look", before, after: recipe,
    });
    return res.status(id ? 200 : 201).json({ status: true, recipe: saved, auditRecorded: audit.status });
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ status: false, message: "A recipe already uses that slug." });
    return next(error);
  }
};

exports.publicList = async (req, res, next) => {
  try {
    const [published, { categories }] = await Promise.all([
      LookRecipe.find({ enabled: true }).sort({ featured: -1, name: 1 }).lean(),
      getLookCategories(),
    ]);
    const visibleCategories = getVisibleCategories(categories);
    const visibleKeys = new Set(visibleCategories.map(({ key }) => key));
    const categoryOrder = new Map(visibleCategories.map(({ key }, index) => [key, index]));
    const records = published.filter((record) => canDisplayLook(record, visibleKeys))
      .sort((a, b) => categoryOrder.get(lookCategoryKey(a)) - categoryOrder.get(lookCategoryKey(b)));
    const pinnedIds = [...new Set(records.flatMap(({ steps }) => steps.flatMap(({ productId }) =>
      productId ? [String(productId)] : [])))];
    const [catalog, safety] = await Promise.all([loadKitCatalog(records), evaluateLookProducts([], undefined, {}, pinnedIds)]);
    const eligible = new Map(safety.eligible.map((product) => [String(product._id), product]));
    const recipes = records.map((record) => {
      const { name, slug, steps, description, coverImage, beforeImage, afterImage, difficulty, minutes,
        occasionTags, featured, inspiredBy, imageCredit } = record;
      const resolved = resolveLookSteps(steps, catalog);
      const ids = [...new Set(resolved.flatMap(({ product }) => product ? [String(product._id)] : []))];
      const kept = applyListRules(ids.map((id) => eligible.get(id)).filter(Boolean), safety);
      const safeIds = new Set(kept.products.map(({ _id }) => String(_id)));
      const listed = resolved.map((step) => step.product && !safeIds.has(String(step.product._id))
        ? { ...step, product: null, cartChoice: null } : step);
      return {
        name, slug, category: lookCategoryKey(record), description, coverImage, beforeImage, afterImage,
        difficulty, minutes, occasionTags, featured,
        ...(lookCategoryKey(record) === celebrityCategory ? { inspiredBy, imageCredit } : {}),
        kitAvailable: kitAvailable(listed),
        steps: listed.map(({ cartChoice, ...step }) => step),
      };
    });
    res.set("Cache-Control", "no-store");
    return res.json({ status: true, recipes, categories: visibleCategories });
  } catch (error) { return next(error); }
};

exports.addKit = async (req, res, next) => {
  try {
    const recipe = await findPublishedLook(req.params.slug, "steps updatedAt");
    if (!recipe) return res.status(404).json({ status: false, message: "Recipe not found." });
    const { scanId, ownedRoles = [], matchToken, productId } = req.body?.data || req.body || {};
    if (!Array.isArray(ownedRoles) || ownedRoles.length > roles.length ||
        ownedRoles.some((role) => !roles.includes(role))) {
      return res.status(400).json({ status: false, message: "Choose valid categories for products you already own." });
    }
    if (productId !== undefined && (!matchToken || typeof productId !== "string" || !/^[a-f0-9]{24}$/i.test(productId))) {
      return res.status(400).json({ status: false, message: "Choose a product from a current look match." });
    }
    let selections;
    if (matchToken) {
      selections = await getMatchedSelections(recipe, matchToken, res.locals.user_id, productId);
    } else {
      const catalog = await loadKitCatalog([recipe]);
      const pinned = recipe.steps.flatMap(({ productId }) => productId ? [productId] : []);
      const safety = await evaluateLookProducts([], undefined, {}, pinned);
      const eligible = new Map(safety.eligible.map((product) => [String(product._id), product]));
      const resolved = resolveLookSteps(recipe.steps, catalog).filter(({ role }) => !ownedRoles.includes(role));
      const orderedIds = [...new Set(resolved.flatMap(({ product }) => product ? [String(product._id)] : []))];
      const kept = applyListRules(orderedIds.map((id) => eligible.get(id)).filter(Boolean), safety);
      const safeIds = new Set(kept.products.map(({ _id }) => String(_id)));
      const steps = resolved.map((step) => step.product && !safeIds.has(String(step.product._id)) ? { ...step, product: null } : step);
      if (!kitAvailable(steps)) {
        return res.status(409).json({ status: false, message: "Some required products in this kit are unavailable." });
      }
      selections = new Map(steps.flatMap(({ product, cartChoice }) =>
        product ? [[String(product._id), cartChoice]] : []));
    }
    const userId = res.locals.user_id;
    const assessmentId = await getCartAttribution(userId, scanId, { recipeSlug: req.params.slug });
    const { cart } = await addProductsToCart(userId, new Map([...selections.keys()].map((id) => [id, 1])), assessmentId, selections);
    await markCartAddition(userId, assessmentId);
    return res.json({ status: true, count: selections.size, cart });
  } catch (error) { return next(error); }
};

exports.remove = async (req, res, next) => {
  try {
    if (!isValidObjectId(req.params.id)) return res.status(400).json({ status: false, message: "Invalid look ID." });
    const before = await LookRecipe.findByIdAndDelete(req.params.id).lean();
    if (!before) return res.status(404).json({ status: false, message: "Recipe not found." });
    await invalidatePublicConfig();
    const audit = await createAuditLog({
      req, action: "DELETE", module: "LOOK_AI", targetId: req.params.id, targetName: before.name,
      description: "Deleted a LookAI look", before,
    });
    return res.json({ status: true, auditRecorded: audit.status });
  } catch (error) { return next(error); }
};
