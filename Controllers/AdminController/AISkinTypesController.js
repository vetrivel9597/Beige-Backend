const { invalidatePublicConfig } = require("../../services/aiConfigCache");
const AISkinTypes = require("../../models/AISkinTypes");
const { getRoutineTemplates } = require("../../services/aiRoutines");
const { getConcernLibrary } = require("../../services/aiConcerns");
const { getSkinTypes, validateSkinTypes, skinTypeQuestions } = require("../../services/aiSkinTypes");
const { createAuditLog } = require("../../services/auditLogService");

exports.list = async (req, res, next) => {
  try {
    const [data, { concerns }] = await Promise.all([getSkinTypes(), getConcernLibrary()]);
    res.set("Cache-Control", "no-store");
    return res.json({ status: true, ...data, questions: skinTypeQuestions,
      concerns: concerns.map(({ key, name, active }) => ({ key, name, active })) });
  } catch (error) { return next(error); }
};

exports.update = async (req, res, next) => {
  const conflict = () => res.status(409).json({ status: false, message: "Skin types changed. Reload them and try again." });
  try {
    const { skinTypes: input, revision } = req.body || {};
    if (!Number.isSafeInteger(revision) || revision < 0) {
      return res.status(400).json({ status: false, message: "Supply the current skin type revision." });
    }
    const [before, { concerns }, { templates }] = await Promise.all([getSkinTypes(), getConcernLibrary(), getRoutineTemplates()]);
    if (revision !== before.revision) return conflict();
    const skinTypes = validateSkinTypes(input, concerns);
    const keys = new Set(skinTypes.map(({ key }) => key));
    if (templates.some(({ skinType }) => skinType && !keys.has(skinType))) {
      return res.status(409).json({ status: false, message: "Update routine templates before removing a skin type they use." });
    }
    const values = { skinTypes, revision: revision + 1 };
    const saved = revision === 0
      ? await AISkinTypes.create(values)
      : await AISkinTypes.findOneAndUpdate({ _id: "skin", revision }, { $set: values }, { runValidators: true });
    if (!saved) return conflict();
    await invalidatePublicConfig();
    const audit = await createAuditLog({
      req, action: "UPDATE", module: "SKIN_AI", targetId: "skin-types",
      description: "Changed SkinAI skin types and decision rules", before: before.skinTypes, after: skinTypes,
    });
    return res.json({ status: true, ...values, auditRecorded: audit.status });
  } catch (error) {
    if (error.code === 11000) return conflict();
    return next(error);
  }
};
