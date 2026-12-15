const { invalidatePublicConfig } = require("../../services/aiConfigCache");
const AIQuestionBank = require("../../models/AIQuestionBank");
const { getQuestionBank, validateBank, types, effects, effectValues, mandatory } = require("../../services/aiQuestions");
const { getSkinTypes } = require("../../services/aiSkinTypes");
const { getConcernLibrary } = require("../../services/aiConcerns");
const { getLookCategories } = require("../../services/aiLookCategories");
const { roles } = require("../../services/lookRecipeOptions");
const { createAuditLog } = require("../../services/auditLogService");

async function references(module) {
  if (module === "look") {
    const { categories } = await getLookCategories();
    return { categories, roles, skinTypes: [], concerns: [] };
  }
  const [{ skinTypes }, { concerns }] = await Promise.all([getSkinTypes(), getConcernLibrary()]);
  return { categories: [], roles: [], skinTypes, concerns };
}

exports.list = async (req, res, next) => {
  try {
    const module = req.query.module;
    const [bank, data] = await Promise.all([getQuestionBank(module), references(module)]);
    res.set("Cache-Control", "no-store");
    return res.json({ status: true, ...bank, data, types, effects: effects[module], effectValues,
      locked: [...mandatory] });
  } catch (error) { return next(error); }
};

exports.save = async (req, res, next) => {
  const conflict = () => res.status(409).json({ status: false, message: "The question bank changed. Reload it and try again." });
  try {
    const module = req.query.module;
    const { revision, maximum, questions: input } = req.body || {};
    if (!Number.isSafeInteger(revision) || revision < 0) {
      return res.status(400).json({ status: false, message: "Supply the current question bank revision." });
    }
    const [before, data] = await Promise.all([getQuestionBank(module), references(module)]);
    if (before.revision !== revision) return conflict();
    const questions = validateBank(module, maximum, input, {
      categories: data.categories.map(({ key }) => key), roles: data.roles,
      skinTypes: data.skinTypes.map(({ key }) => key), concerns: data.concerns.map(({ key }) => key),
    });
    const values = { maximum, revision: revision + 1, questions };
    const saved = revision === 0 ? await AIQuestionBank.create({ _id: module, ...values })
      : await AIQuestionBank.findOneAndUpdate({ _id: module, revision }, { $set: values }, { runValidators: true });
    if (!saved) return conflict();
    await invalidatePublicConfig();
    const audit = await createAuditLog({
      req, action: "UPDATE", module: module === "skin" ? "SKIN_AI" : "LOOK_AI", targetId: "questions",
      description: "Updated the AI question bank", before, after: values,
    });
    return res.json({ status: true, ...values, auditRecorded: audit.status });
  } catch (error) {
    if (error.code === 11000) return conflict();
    return next(error);
  }
};
