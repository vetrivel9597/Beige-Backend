const { isValidObjectId } = require("mongoose");
const LookRecipe = require("../models/LookRecipe");
const Product = require("../models/Product");
const { addProductsToCart } = require("../services/cartProducts");

const beautyProduct = { productType: "BEAUTY" };
const publishedProduct = { ...beautyProduct, productStatus: 1, quantity: { $gt: 0 } };

exports.adminList = async (req, res, next) => {
  try {
    const [recipes, products] = await Promise.all([
      LookRecipe.find().sort({ name: 1 }).lean(),
      Product.find(beautyProduct).select("productname sku productStatus").sort({ productname: 1 }).lean(),
    ]);
    return res.json({ status: true, recipes, products });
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
        (step.productId && (typeof step.productId !== "string" || !isValidObjectId(step.productId)))) return null;
    parsed.push({ title, instruction, productId: step.productId || null });
  }
  return { name, slug, enabled, steps: parsed };
}

exports.save = async (req, res, next) => {
  try {
    const { id } = req.params;
    const recipe = parseRecipe(req.body || {});
    if (!recipe || (id && !isValidObjectId(id))) {
      return res.status(400).json({ status: false, message: "Enter a valid name, slug and at least one complete step." });
    }
    const ids = [...new Set(recipe.steps.map((step) => step.productId).filter(Boolean))];
    if (recipe.enabled && !ids.length) {
      return res.status(400).json({ status: false, message: "Link at least one beauty product before publishing." });
    }
    const count = await Product.countDocuments({ ...beautyProduct, _id: { $in: ids } });
    if (count !== ids.length) {
      return res.status(400).json({ status: false, message: "Each linked product must be a beauty product in the catalog." });
    }
    const saved = id
      ? await LookRecipe.findByIdAndUpdate(id, recipe, { new: true, runValidators: true })
      : await LookRecipe.create(recipe);
    if (!saved) return res.status(404).json({ status: false, message: "Recipe not found." });
    return res.status(id ? 200 : 201).json({ status: true, recipe: saved });
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ status: false, message: "A recipe already uses that slug." });
    return next(error);
  }
};

exports.publicList = async (req, res, next) => {
  try {
    const records = await LookRecipe.find({ enabled: true }).select("name slug steps").sort({ name: 1 }).lean();
    const ids = [...new Set(records.flatMap((recipe) =>
      recipe.steps.map((step) => step.productId && String(step.productId)).filter(Boolean)
    ))];
    const available = await Product.find({ ...publishedProduct, _id: { $in: ids } })
      .select("productname").lean();
    const byId = new Map(available.map((product) => [String(product._id), product]));
    const recipes = records.map(({ name, slug, steps }) => ({
      name, slug,
      kitAvailable: steps.some((step) => step.productId) &&
        steps.every((step) => !step.productId || byId.has(String(step.productId))),
      steps: steps.map(({ _id, title, instruction, productId }) => ({
        _id, title, instruction,
        product: productId ? byId.get(String(productId)) || null : null,
        hasProduct: Boolean(productId),
      })),
    }));
    return res.json({ status: true, recipes });
  } catch (error) { return next(error); }
};

exports.addKit = async (req, res, next) => {
  try {
    const recipe = await LookRecipe.findOne({ slug: req.params.slug, enabled: true }).select("steps").lean();
    if (!recipe) return res.status(404).json({ status: false, message: "Recipe not found." });
    const ids = [...new Set(recipe.steps.map((step) => step.productId && String(step.productId)).filter(Boolean))];
    const available = await Product.countDocuments({ ...publishedProduct, _id: { $in: ids } });
    if (!ids.length || available !== ids.length) {
      return res.status(409).json({ status: false, message: "Some products in this kit are unavailable." });
    }
    const { cart } = await addProductsToCart(res.locals.user_id, new Map(ids.map((id) => [id, 1])));
    return res.json({ status: true, count: ids.length, cart });
  } catch (error) { return next(error); }
};
