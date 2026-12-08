const { isObjectIdOrHexString } = require("mongoose");
const { getSettings } = require("../../services/aiAvailability");
const { previewLookShades } = require("../../services/lookShadeMatching");
const { createAuditLog } = require("../../services/auditLogService");
const AIStudioSettings = require("../../models/AIStudioSettings");
const LookRecipe = require("../../models/LookRecipe");

exports.getSettings = async (req, res, next) => {
  try {
    const { shadeMatching, revision } = await getSettings();
    res.set("Cache-Control", "no-store");
    return res.json({ status: true, shadeMatching, revision });
  } catch (error) { return next(error); }
};

exports.updateSettings = async (req, res, next) => {
  const conflict = () => res.status(409).json({ status: false, message: "AI settings changed. Reload and try again." });
  try {
    const { shadeMatching, revision } = req.body || {};
    const { perfectLimit, closeLimit, preferUndertone, neutralFallback, blockCoolOnWarm, alternatives } = shadeMatching || {};
    const validLimit = (value) => Number.isFinite(value) && value >= 0 && value <= 100;
    if (!validLimit(perfectLimit) || !validLimit(closeLimit) || perfectLimit > closeLimit ||
        ![preferUndertone, neutralFallback, blockCoolOnWarm].every((value) => typeof value === "boolean") ||
        !Number.isInteger(alternatives) || alternatives < 0 || alternatives > 10 ||
        !Number.isSafeInteger(revision) || revision < 0) {
      return res.status(400).json({ status: false, message: "Check the ΔE limits, undertone rules and number of alternatives." });
    }
    const before = await getSettings();
    if (revision !== before.revision) return conflict();
    const values = { perfectLimit, closeLimit, preferUndertone, neutralFallback, blockCoolOnWarm, alternatives };
    const saved = revision === 0
      ? await AIStudioSettings.create({ shadeMatching: values })
      : await AIStudioSettings.findOneAndUpdate({ _id: "storefront", revision }, {
        $set: { shadeMatching: values }, $inc: { revision: 1 },
      });
    if (!saved) return conflict();
    const audit = await createAuditLog({
      req, action: "UPDATE", module: "LOOK_AI", targetId: "shade-matching",
      description: "Changed LookAI shade matching", before: before.shadeMatching, after: values,
    });
    return res.json({ status: true, shadeMatching: values, revision: revision + 1, auditRecorded: audit.status });
  } catch (error) {
    if (error.code === 11000) return conflict();
    return next(error);
  }
};

exports.preview = async (req, res, next) => {
  try {
    const { monk, undertone } = req.body || {};
    if (!isObjectIdOrHexString(req.params.id) || !Number.isInteger(monk) || monk < 1 || monk > 10 ||
        !["warm", "neutral", "cool", "olive"].includes(undertone)) {
      return res.status(400).json({ status: false, message: "Select a recipe, Monk tone and undertone." });
    }
    const [recipe, { shadeMatching }] = await Promise.all([
      LookRecipe.findById(req.params.id).select("steps").lean(),
      getSettings(),
    ]);
    if (!recipe) return res.status(404).json({ status: false, message: "Recipe not found." });
    const result = await previewLookShades(recipe, monk, undertone, shadeMatching, { includeManualShades: true });
    res.set("Cache-Control", "no-store");
    return res.json({ status: true, ...result });
  } catch (error) { return next(error); }
};
