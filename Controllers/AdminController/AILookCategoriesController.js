const { invalidatePublicConfig } = require("../../services/aiConfigCache");
const Categories = require("../../models/AILookCategories");
const LookRecipe = require("../../models/LookRecipe");
const { getLookCategories, parseImageUrl, everydayCategory, celebrityCategory } = require("../../services/aiLookCategories");
const { createAuditLog } = require("../../services/auditLogService");

exports.list = async (req, res, next) => {
  try {
    res.set("Cache-Control", "no-store");
    return res.json({ status: true, ...await getLookCategories() });
  } catch (error) { return next(error); }
};

exports.update = async (req, res, next) => {
  const conflict = () => res.status(409).json({ status: false, message: "Look categories changed. Reload and try again." });
  try {
    const { revision, categories: input } = req.body || {};
    if (!Number.isSafeInteger(revision) || revision < 0 || !Array.isArray(input) || input.length > 100) {
      return res.status(400).json({ status: false, message: "Supply the current revision and up to 100 categories." });
    }
    const before = await getLookCategories();
    if (before.revision !== revision) return conflict();
    const categories = [];
    const keys = new Set();
    for (const entry of input) {
      const { key, name, description = "", coverImage = "", active, months = [] } = entry || {};
      const image = parseImageUrl(coverImage);
      if (typeof key !== "string" || key.length > 48 || !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(key) || keys.has(key) ||
          typeof name !== "string" || !name.trim() || name.length > 80 || typeof description !== "string" ||
          description.length > 500 || typeof active !== "boolean" || image === null || !Array.isArray(months) ||
          months.length > 12 || months.some((month) => !Number.isInteger(month) || month < 1 || month > 12)) {
        return res.status(400).json({ status: false, message: "Each category needs a unique key, a name and valid display settings." });
      }
      keys.add(key);
      categories.push({ key, name: name.trim(), description: description.trim(), coverImage: image, active,
        months: [...new Set(months)].sort((a, b) => a - b) });
    }
    if (![everydayCategory, celebrityCategory].every((key) => keys.has(key))) {
      return res.status(400).json({ status: false, message: "Keep the Casual / everyday and Celebrity-inspired category keys. You can deactivate them." });
    }
    const removed = before.categories.filter(({ key }) => !keys.has(key)).map(({ key }) => key);
    if (removed.length && await LookRecipe.exists({ category: { $in: removed } })) {
      return res.status(409).json({ status: false, message: "Move looks to another category before removing their category." });
    }
    const values = { categories, revision: revision + 1 };
    const saved = revision === 0 ? await Categories.create(values)
      : await Categories.findOneAndUpdate({ _id: "look", revision }, { $set: values }, { runValidators: true });
    if (!saved) return conflict();
    await invalidatePublicConfig();
    const audit = await createAuditLog({
      req, action: "UPDATE", module: "LOOK_AI", targetId: "look-categories",
      description: "Changed LookAI categories", before: before.categories, after: categories,
    });
    return res.json({ status: true, ...values, auditRecorded: audit.status });
  } catch (error) {
    if (error.code === 11000) return conflict();
    return next(error);
  }
};
