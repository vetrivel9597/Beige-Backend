// AI safety rules admin API (spec module 13: SAF-01 to SAF-14).
const AISafetyRules = require("../../models/AISafetyRules");
const AIAnalysis = require("../../models/AIAnalysis");
const { isObjectIdOrHexString } = require("mongoose");
const {
  evaluateSkincareProducts, evaluateLookProducts, applyListRules, loadRuleSet, validateRule, buildFacts,
  factsFromProfile, fields, operators, actionTypes,
} = require("../../services/aiSafety");
const { createAuditLog } = require("../../services/auditLogService");

const conflict = (res) => res.status(409).json({ status: false, message: "Safety rules changed. Reload the current rules and try again." });

exports.getRules = async (req, res, next) => {
  try {
    const { rules, revision } = await loadRuleSet();
    res.set("Cache-Control", "no-store");
    return res.json({ status: true, rules, revision, fields, operators, actionTypes });
  } catch (error) { return next(error); }
};

// Writes the whole ordered list with optimistic concurrency on `revision`, then audits before/after (SAF-12).
async function saveRules(req, res, { revision, rules, before, description, targetId, auditBefore, auditAfter, action = "UPDATE" }) {
  const updated = before.record
    ? await AISafetyRules.findOneAndUpdate({ _id: "recommendations", revision },
      { $set: { rules, version: 2 }, $inc: { revision: 1 } }, { new: true })
    : await AISafetyRules.create({ rules, version: 2, revision: 1 });
  if (!updated) return conflict(res);
  const audit = await createAuditLog({ req, action, module: "AI_SAFETY", targetId, description, before: auditBefore, after: auditAfter });
  return res.json({ status: true, rules: updated.rules, revision: updated.revision, auditRecorded: audit.status });
}

const editor = (req) => {
  const admin = req.admin || {};
  return { updatedBy: admin.name || admin.email || "Admin", updatedAt: new Date().toISOString() };
};

function readRevision(req, res, before) {
  const { revision } = req.body || {};
  if (!Number.isSafeInteger(revision) || revision < 0) {
    res.status(400).json({ status: false, message: "Supply the current revision." });
    return null;
  }
  if (revision !== before.revision) { conflict(res); return null; }
  return revision;
}

exports.createRule = async (req, res, next) => {
  try {
    const before = await loadRuleSet();
    const revision = readRevision(req, res, before);
    if (revision === null) return;
    if (before.rules.length >= 100) return res.status(400).json({ status: false, message: "Up to 100 rules are allowed." });
    const rule = { ...validateRule({ ...req.body.rule, id: undefined }), ...editor(req) };
    return await saveRules(req, res, { revision, before, rules: [...before.rules, rule], action: "CREATE",
      targetId: rule.id, description: `Created AI safety rule "${rule.name}"`, auditBefore: null, auditAfter: rule });
  } catch (error) {
    if (error.status === 400) return res.status(400).json({ status: false, message: error.message });
    if (error.code === 11000) return conflict(res);
    return next(error);
  }
};

exports.updateRule = async (req, res, next) => {
  try {
    const before = await loadRuleSet();
    const revision = readRevision(req, res, before);
    if (revision === null) return;
    const index = before.rules.findIndex(({ id }) => id === req.params.id);
    if (index < 0) return res.status(404).json({ status: false, message: "Rule not found." });
    const old = before.rules[index];
    const rule = { ...validateRule(req.body.rule, old), ...editor(req) };
    const rules = before.rules.map((entry, position) => position === index ? rule : entry);
    return await saveRules(req, res, { revision, before, rules, targetId: rule.id,
      description: `${old.active && !rule.active ? "Turned off" : !old.active && rule.active ? "Turned on" : "Updated"} AI safety rule "${rule.name}"`,
      auditBefore: old, auditAfter: rule });
  } catch (error) {
    if (error.status === 400) return res.status(400).json({ status: false, message: error.message });
    if (error.code === 11000) return conflict(res);
    return next(error);
  }
};

exports.deleteRule = async (req, res, next) => {
  try {
    const before = await loadRuleSet();
    const revision = readRevision(req, res, before);
    if (revision === null) return;
    const old = before.rules.find(({ id }) => id === req.params.id);
    if (!old) return res.status(404).json({ status: false, message: "Rule not found." });
    // SAF-14: core rules can be edited or turned off but never deleted.
    if (old.locked) return res.status(403).json({ status: false, message: "Core safety rules can be edited but not deleted." });
    return await saveRules(req, res, { revision, before, rules: before.rules.filter(({ id }) => id !== old.id), action: "DELETE",
      targetId: old.id, description: `Deleted AI safety rule "${old.name}"`, auditBefore: old, auditAfter: null });
  } catch (error) {
    if (error.code === 11000) return conflict(res);
    return next(error);
  }
};

// SAF-03: rules run in priority order; the client sends the full list of ids in the new order.
exports.reorderRules = async (req, res, next) => {
  try {
    const before = await loadRuleSet();
    const revision = readRevision(req, res, before);
    if (revision === null) return;
    const { order } = req.body;
    const byId = new Map(before.rules.map((rule) => [rule.id, rule]));
    if (!Array.isArray(order) || order.length !== byId.size || new Set(order).size !== order.length || order.some((id) => !byId.has(id))) {
      return res.status(400).json({ status: false, message: "Send every rule id once in the new order." });
    }
    return await saveRules(req, res, { revision, before, rules: order.map((id) => byId.get(id)), targetId: "order",
      description: "Reordered AI safety rules", auditBefore: before.rules.map(({ id }) => id), auditAfter: order });
  } catch (error) {
    if (error.code === 11000) return conflict(res);
    return next(error);
  }
};

function draftRules(input) {
  if (input === undefined) return undefined;
  if (!Array.isArray(input) || input.length > 100) throw Object.assign(new Error("Send up to 100 rules."), { status: 400 });
  return input.map((rule) => ({ ...validateRule(rule, rule), locked: Boolean(rule.locked) }));
}

// SAF-09: test a sample profile against the saved rules, or against unsaved draft rules.
exports.testRules = async (req, res, next) => {
  try {
    const { module = "skin", profile = {} } = req.body || {};
    if (!["skin", "look"].includes(module) || typeof profile !== "object") {
      return res.status(400).json({ status: false, message: "Choose a module and enter a sample profile." });
    }
    const draft = draftRules(req.body.rules);
    const facts = factsFromProfile(profile);
    const evaluate = module === "look" ? evaluateLookProducts : evaluateSkincareProducts;
    const result = await evaluate([], draft, { facts });
    const list = applyListRules(result.eligible.slice(0, 20), result);
    res.set("Cache-Control", "no-store");
    return res.json({
      status: true, eligibleCount: result.eligible.length, excludedCount: result.excluded.length,
      eligible: result.eligible.slice(0, 50).map(({ _id, productname }) => ({ productId: _id, name: productname })),
      excluded: result.excluded.slice(0, 50),
      firedRules: [...new Map([...result.fired, ...list.firedRules].map((entry) => [entry.ruleId, entry])).values()],
      listRemoved: list.removed, notes: list.products.filter(({ safetyNotes }) => safetyNotes)
        .map(({ _id, productname, safetyNotes }) => ({ productId: _id, name: productname, notes: safetyNotes })),
      warnings: list.warnings, dermBanner: list.dermBanner, messages: list.messages,
    });
  } catch (error) {
    if (error.status === 400) return res.status(400).json({ status: false, message: error.message });
    return next(error);
  }
};

// SAF-10: replay a real opted-in scan with the saved rules and with the proposed rules to see what changes.
exports.replayScan = async (req, res, next) => {
  try {
    const { scanId } = req.params;
    if (!isObjectIdOrHexString(scanId)) return res.status(400).json({ status: false, message: "Enter a valid scan ID." });
    const draft = draftRules(req.body?.rules);
    const scan = await AIAnalysis.findOne({ _id: scanId, customerOptedIn: true, "answers.0": { $exists: true } })
      .select("mode answers recommendedProducts safetyPreferences analysis").lean();
    if (!scan) return res.status(404).json({ status: false, message: "No opted-in scan with saved answers was found." });

    const products = new Map(scan.recommendedProducts
      .filter(({ _id }) => isObjectIdOrHexString(_id))
      .map(({ _id, productname }) => [String(_id), productname || "Previous recommendation"]));
    const candidateIds = [...products.keys()];
    const concerns = scan.analysis?.skinAnalysis?.visibleConcerns || [];
    const context = {
      skinType: scan.analysis?.skinAnalysis?.skinTypeKey || undefined,
      scores: Object.fromEntries(concerns.filter(({ score }) => Number.isFinite(score)).map(({ key, score }) => [key, score])),
      referral: concerns.some(({ referral }) => referral === true),
    };
    const evaluate = scan.mode === "skin" ? evaluateSkincareProducts : evaluateLookProducts;
    const preferences = { ...scan.safetyPreferences, requireAI: scan.mode === "makeup" };
    const [current, proposed] = await Promise.all([
      evaluate(scan.answers, undefined, preferences, candidateIds, context),
      evaluate(scan.answers, draft, preferences, candidateIds, context),
    ]);
    const reasonsFor = (result) => {
      const list = applyListRules(result.eligible, result);
      return new Map([...result.excluded, ...list.removed].map(({ productId, reasons }) => [productId, reasons]));
    };
    const currentExcluded = reasonsFor(current);
    const proposedExcluded = reasonsFor(proposed);
    const available = new Set([...proposed.eligible.map(({ _id }) => String(_id)), ...proposed.excluded.map(({ productId }) => productId)]);
    res.set("Cache-Control", "no-store");
    return res.json({
      status: true,
      products: [...products].map(([productId, name]) => ({
        productId, name, available: available.has(productId),
        currentReasons: currentExcluded.get(productId) || [],
        proposedReasons: proposedExcluded.get(productId) || [],
      })),
    });
  } catch (error) {
    if (error.status === 400) return res.status(400).json({ status: false, message: error.message });
    return next(error);
  }
};

exports.buildFacts = buildFacts;
