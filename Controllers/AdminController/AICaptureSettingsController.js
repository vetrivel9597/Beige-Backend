const AIStudioSettings = require("../../models/AIStudioSettings");
const { getSettings } = require("../../services/aiAvailability");
const { validateCaptureSettings } = require("../../services/aiCaptureSettings");
const { createAuditLog } = require("../../services/auditLogService");

exports.list = async (req, res, next) => {
  try {
    const { capture, revision } = await getSettings();
    res.set("Cache-Control", "no-store");
    return res.json({ status: true, capture, revision });
  } catch (error) { return next(error); }
};

exports.update = async (req, res, next) => {
  const conflict = () => res.status(409).json({ status: false, message: "AI settings changed. Reload and try again." });
  try {
    const { capture: input, revision } = req.body || {};
    const capture = validateCaptureSettings(input);
    if (!capture || !Number.isSafeInteger(revision) || revision < 0) {
      return res.status(400).json({ status: false, message: "Check the capture thresholds, angles and retake settings." });
    }
    const before = await getSettings();
    if (revision !== before.revision) return conflict();
    const saved = revision === 0 ? await AIStudioSettings.create({ capture }) :
      await AIStudioSettings.findOneAndUpdate({ _id: "storefront", revision }, { $set: { capture }, $inc: { revision: 1 } });
    if (!saved) return conflict();
    const audit = await createAuditLog({
      req, action: "UPDATE", module: "SKIN_AI", targetId: "capture-settings", description: "Changed SkinAI capture settings",
      before: before.capture, after: capture,
    });
    return res.json({ status: true, capture, revision: revision + 1, auditRecorded: audit.status });
  } catch (error) {
    if (error.code === 11000) return conflict();
    return next(error);
  }
};
