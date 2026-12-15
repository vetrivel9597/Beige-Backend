const AIStudioSettings = require("../../models/AIStudioSettings");
const { getSettings } = require("../../services/aiAvailability");
const { attributes, validateReferenceSettings } = require("../../services/lookReferenceSettings");
const { createAuditLog } = require("../../services/auditLogService");

exports.list = async (req, res, next) => {
  try {
    const { reference, revision } = await getSettings();
    res.set("Cache-Control", "no-store");
    return res.json({ status: true, reference, revision, attributes });
  } catch (error) { return next(error); }
};

exports.update = async (req, res, next) => {
  const conflict = () => res.status(409).json({ status: false, message: "AI settings changed. Reload and try again." });
  try {
    const { reference: input, revision } = req.body || {};
    const reference = validateReferenceSettings(input);
    if (!reference || !Number.isSafeInteger(revision) || revision < 0) {
      return res.status(400).json({ status: false, message: "Select the makeup attributes and enter the upload disclaimer." });
    }
    const before = await getSettings();
    if (before.revision !== revision) return conflict();
    const saved = revision === 0 ? await AIStudioSettings.create({ reference })
      : await AIStudioSettings.findOneAndUpdate({ _id: "storefront", revision }, {
        $set: { reference }, $inc: { revision: 1 },
      });
    if (!saved) return conflict();
    const audit = await createAuditLog({
      req, action: "UPDATE", module: "LOOK_AI", targetId: "reference-images",
      description: "Changed LookAI reference image settings", before: before.reference, after: reference,
    });
    return res.json({ status: true, reference, revision: revision + 1, auditRecorded: audit.status });
  } catch (error) {
    if (error.code === 11000) return conflict();
    return next(error);
  }
};
