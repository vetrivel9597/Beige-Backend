const AISafetyRules = require("../../models/AISafetyRules");
const AIAnalysis = require("../../models/AIAnalysis");
const { isObjectIdOrHexString } = require("mongoose");
const { evaluateSkincareProducts, evaluateLookProducts, normalizeSafetyTerm, safetyQuestions } = require("../../services/aiSafety");
const { createAuditLog } = require("../../services/auditLogService");

const conditions = ["ALWAYS", "PREGNANCY", "SENSITIVITY"];
const targets = ["INGREDIENT", "CONTRAINDICATION"];

exports.getRules = async (req, res, next) => {
  try {
    const record = await AISafetyRules.findById("recommendations").lean();
    return res.json({ status: true, rules: record?.rules || [], revision: record?.revision || 0 });
  } catch (error) { return next(error); }
};

exports.setRules = async (req, res, next) => {
  try {
    const { rules, revision } = req.body || {};
    if (!Array.isArray(rules) || rules.length > 100 || !Number.isSafeInteger(revision) || revision < 0) {
      return res.status(400).json({ status: false, message: "Supply up to 100 safety rules." });
    }
    const values = validateRules(rules);
    if (!values) return res.status(400).json({ status: false, message: "Each rule needs a unique condition, field and search term." });
    const before = await AISafetyRules.findById("recommendations").lean();
    if (revision !== (before?.revision || 0)) {
      return res.status(409).json({ status: false, message: "Safety rules changed. Reload the current rules and try again." });
    }
    const updated = before
      ? await AISafetyRules.findOneAndUpdate({ _id: before._id, revision }, { $set: { rules: values }, $inc: { revision: 1 } }, { new: true, runValidators: true })
      : await AISafetyRules.create({ rules: values });
    if (!updated) return res.status(409).json({ status: false, message: "Safety rules changed. Reload and try again." });
    const audit = await createAuditLog({
      req, action: "UPDATE", module: "AI_SAFETY", targetId: updated.id,
      description: "Updated AI recommendation exclusions",
      before: before?.rules || [],
      after: values,
    });
    return res.json({
      status: true, rules: values, revision: updated.revision,
      auditRecorded: audit.status,
    });
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ status: false, message: "Safety rules changed. Reload and try again." });
    return next(error);
  }
};

function validateRules(rules) {
  if (!Array.isArray(rules) || rules.length > 100) return null;
  const seen = new Set();
  const values = [];
  for (const entry of rules) {
    const module = entry?.module ?? "skin";
    const term = typeof entry?.term === "string" ? normalizeSafetyTerm(entry.term) : "";
    if (!["skin", "look", "both"].includes(module) || !conditions.includes(entry?.condition) || !targets.includes(entry?.target) ||
        typeof entry.enabled !== "boolean" || term.length < 2 || term.length > 100) return null;
    const key = JSON.stringify([module, entry.condition, entry.target, term]);
    if (seen.has(key)) return null;
    seen.add(key);
    values.push({ module, condition: entry.condition, target: entry.target, term, enabled: entry.enabled });
  }
  return values;
}

exports.testRules = async (req, res, next) => {
  try {
    const { rules, pregnancy, sensitivity, allergy = "", module = "skin" } = req.body || {};
    const draft = rules === undefined ? undefined : validateRules(rules);
    if (!["skin", "look"].includes(module) || draft === null || !["Yes", "No", "Prefer not to say"].includes(pregnancy) ||
        !["Rarely", "Sometimes", "Often"].includes(sensitivity) ||
        typeof allergy !== "string" || allergy.length > 500) {
      return res.status(400).json({ status: false, message: "Enter valid sample answers and complete each rule." });
    }
    const inputs = { pregnancy, sensitivity, allergy };
    const answers = Object.entries(safetyQuestions).map(([key, question]) => ({ category: "Skin", question, answer: inputs[key] }));
    const test = module === "look" ? evaluateLookProducts : evaluateSkincareProducts;
    const { eligible, excluded } = await test(answers, draft);
    res.set("Cache-Control", "no-store");
    return res.json({
      status: true, eligibleCount: eligible.length, excludedCount: excluded.length,
      eligible: eligible.slice(0, 50).map(({ _id, productname }) => ({ productId: _id, name: productname })),
      excluded: excluded.slice(0, 50),
    });
  } catch (error) { return next(error); }
};

exports.replayScan = async (req, res, next) => {
  try {
    const { scanId } = req.params;
    const draft = validateRules(req.body?.rules);
    if (!isObjectIdOrHexString(scanId) || !draft) {
      return res.status(400).json({ status: false, message: "Enter a valid scan ID and complete each rule." });
    }
    const scan = await AIAnalysis.findOne({
      _id: scanId, customerOptedIn: true, "answers.0": { $exists: true },
    }).select("mode answers recommendedProducts safetyPreferences").lean();
    if (!scan) return res.status(404).json({ status: false, message: "No opted-in scan with saved answers was found." });

    const products = new Map(scan.recommendedProducts
      .filter(({ _id }) => isObjectIdOrHexString(_id))
      .map(({ _id, productname }) => [String(_id), productname || "Previous recommendation"]));
    const candidateIds = [...products.keys()];
    const evaluate = scan.mode === "skin" ? evaluateSkincareProducts : evaluateLookProducts;
    const preferences = { ...scan.safetyPreferences, requireAI: scan.mode === "makeup" };
    const [current, proposed] = await Promise.all([
      evaluate(scan.answers, undefined, preferences, candidateIds),
      evaluate(scan.answers, draft, preferences, candidateIds),
    ]);
    const currentExcluded = new Map(current.excluded.map(({ productId, reasons }) => [productId, reasons]));
    const proposedExcluded = new Map(proposed.excluded.map(({ productId, reasons }) => [productId, reasons]));
    const available = new Set(proposed.eligible.map(({ _id }) => String(_id)));
    res.set("Cache-Control", "no-store");
    return res.json({
      status: true,
      products: [...products].map(([productId, name]) => ({
        productId, name,
        available: available.has(productId) || proposedExcluded.has(productId),
        currentReasons: currentExcluded.get(productId) || [],
        proposedReasons: proposedExcluded.get(productId) || [],
      })),
    });
  } catch (error) { return next(error); }
};
