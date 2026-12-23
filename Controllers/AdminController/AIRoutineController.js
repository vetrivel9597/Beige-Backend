const AIRoutineTemplates = require("../../models/AIRoutineTemplates");
const { getConcernLibrary } = require("../../services/aiConcerns");
const { getSkinTypes } = require("../../services/aiSkinTypes");
const { getRoutineTemplates, validateTemplates, buildRoutine, roles, sizes, stepLimits, budgets } = require("../../services/aiRoutines");
const { evaluateSkincareProducts, safetyQuestions } = require("../../services/aiSafety");
const { createAuditLog } = require("../../services/auditLogService");

exports.list = async (req, res, next) => {
  try {
    const [data, { skinTypes }, { concerns }] = await Promise.all([getRoutineTemplates(), getSkinTypes(), getConcernLibrary()]);
    const label = ({ key, name, active }) => ({ key, name, active });
    res.set("Cache-Control", "no-store");
    return res.json({ status: true, ...data, skinTypes: skinTypes.map(label), concerns: concerns.map(label), roles, sizes, stepLimits, budgets });
  } catch (error) { return next(error); }
};

exports.update = async (req, res, next) => {
  const conflict = () => res.status(409).json({ status: false, message: "Routine templates changed. Reload them and try again." });
  try {
    const { templates: input, revision } = req.body || {};
    if (!Number.isSafeInteger(revision) || revision < 0) {
      return res.status(400).json({ status: false, message: "Supply the current template revision." });
    }
    const [before, { skinTypes }, { concerns }] = await Promise.all([getRoutineTemplates(), getSkinTypes(), getConcernLibrary()]);
    if (revision !== before.revision) return conflict();
    const templates = validateTemplates(input, skinTypes, concerns, before.templates.map(({ concern }) => concern).filter(Boolean));
    const values = { templates, revision: revision + 1 };
    const saved = revision === 0 ? await AIRoutineTemplates.create(values)
      : await AIRoutineTemplates.findOneAndUpdate({ _id: "skin", revision }, { $set: values }, { runValidators: true });
    if (!saved) return conflict();
    const audit = await createAuditLog({
      req, action: "UPDATE", module: "SKIN_AI", targetId: "routine-templates",
      description: "Changed SkinAI routine templates", before: before.templates, after: templates,
    });
    return res.json({ status: true, ...values, auditRecorded: audit.status });
  } catch (error) {
    if (error.code === 11000) return conflict();
    return next(error);
  }
};

exports.preview = async (req, res, next) => {
  try {
    const { templateKey, skinType = "", concern = "", budget = "", pregnancy = "Prefer not to say",
      sensitivity = "Often", allergy = "None" } = req.body || {};
    const [{ templates }, { skinTypes }, { concerns }] = await Promise.all([
      getRoutineTemplates(), getSkinTypes(), getConcernLibrary(),
    ]);
    const template = templates.find(({ key }) => key === templateKey);
    if (!template) return res.status(404).json({ status: false, message: "Save a routine template before previewing it." });
    if ((skinType && !skinTypes.some(({ key }) => key === skinType)) || (concern && !concerns.some(({ key }) => key === concern)) ||
        (budget && !budgets.includes(budget)) || !["Yes", "No", "Prefer not to say"].includes(pregnancy) ||
        !["Rarely", "Sometimes", "Often"].includes(sensitivity) || typeof allergy !== "string" || allergy.length > 500) {
      return res.status(400).json({ status: false, message: "Choose a valid sample profile and budget." });
    }
    const profile = { pregnancy, sensitivity, allergy };
    const answers = Object.entries(safetyQuestions).map(([key, question]) => ({ question, category: "Skin", answer: profile[key] }));
    const catalog = await evaluateSkincareProducts(answers);
    res.set("Cache-Control", "no-store");
    return res.json({ status: true, routine: buildRoutine(template, { skinType: skinType || template.skinType, concern: concern || template.concern, budget }, catalog) });
  } catch (error) { return next(error); }
};
