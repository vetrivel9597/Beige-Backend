const { invalidatePublicConfig } = require("../../services/aiConfigCache");
const AIConcernLibrary = require("../../models/AIConcernLibrary");
const { getSkinTypes } = require("../../services/aiSkinTypes");
const { getRoutineTemplates } = require("../../services/aiRoutines");
const { getConcernLibrary, validateConcern } = require("../../services/aiConcerns");
const { createAuditLog } = require("../../services/auditLogService");

exports.list = async (req, res, next) => {
  try {
    res.set("Cache-Control", "no-store");
    return res.json({ status: true, ...await getConcernLibrary() });
  } catch (error) { return next(error); }
};

function changeConcern(action) {
  return async (req, res, next) => {
    const conflict = () => res.status(409).json({ status: false, message: "The concern library changed. Reload it and try again." });
    try {
      const { revision, concern: input, keys } = req.body || {};
      const current = await getConcernLibrary();
      if (!Number.isSafeInteger(revision) || revision < 0) {
        return res.status(400).json({ status: false, message: "Supply the current concern library revision." });
      }
      if (revision !== current.revision) return conflict();
      const { key } = req.params;
      const before = current.concerns.find((entry) => entry.key === key);
      if (["UPDATE", "DELETE"].includes(action) && !before) {
        return res.status(404).json({ status: false, message: "Concern not found." });
      }
      let concerns;
      let after = null;
      if (action === "REORDER") {
        const byKey = new Map(current.concerns.map((entry) => [entry.key, entry]));
        if (!Array.isArray(keys) || keys.length !== byKey.size ||
            new Set(keys).size !== byKey.size || keys.some((item) => !byKey.has(item))) {
          return res.status(400).json({ status: false, message: "Supply each concern key once in the new order." });
        }
        concerns = keys.map((item) => byKey.get(item));
      } else if (action === "DELETE") {
        const [{ skinTypes }, { templates }] = await Promise.all([getSkinTypes(), getRoutineTemplates()]);
        if (skinTypes.some(({ rules }) => rules.some(({ concern }) => concern === key)) ||
            templates.some(({ concern }) => concern === key)) {
          return res.status(409).json({ status: false, message: "Update the decision rules or routine templates that use this concern before deleting it." });
        }
        concerns = current.concerns.filter((entry) => entry.key !== key);
      } else {
        after = validateConcern(action === "UPDATE" ? { ...before, ...input, key } : input);
        if (action === "CREATE" && (current.concerns.length >= 100 || current.concerns.some((entry) => entry.key === after.key))) {
          return res.status(400).json({ status: false, message: "Use a unique key and keep the library within 100 concerns." });
        }
        concerns = action === "CREATE"
          ? [...current.concerns, after]
          : current.concerns.map((entry) => entry.key === key ? after : entry);
      }
      const values = { revision: revision + 1, concerns };
      const saved = revision === 0
        ? await AIConcernLibrary.create(values)
        : await AIConcernLibrary.findOneAndUpdate({ _id: "skin", revision }, { $set: values }, { runValidators: true });
      if (!saved) return conflict();
      await invalidatePublicConfig();
      const audit = await createAuditLog({
        req, action, module: "SKIN_AI", targetId: key || after?.key || "concerns",
        targetName: after?.name || before?.name || "Concern library",
        description: action === "REORDER" ? "Reordered the SkinAI concern library" : "Changed a SkinAI concern",
        before: action === "REORDER" ? current.concerns.map((entry) => entry.key) : before,
        after: action === "REORDER" ? keys : after,
      });
      return res.status(action === "CREATE" ? 201 : 200).json({ status: true, ...values, auditRecorded: audit.status });
    } catch (error) {
      if (error.code === 11000) return conflict();
      return next(error);
    }
  };
}

exports.create = changeConcern("CREATE");
exports.update = changeConcern("UPDATE");
exports.remove = changeConcern("DELETE");
exports.reorder = changeConcern("REORDER");
