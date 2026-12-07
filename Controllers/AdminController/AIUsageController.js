const AIStudioSettings = require("../../models/AIStudioSettings");
const AIUsageMonth = require("../../models/AIUsageMonth");
const AIAnalysis = require("../../models/AIAnalysis");
const { getSettings } = require("../../services/aiAvailability");
const { currentMonth, validateUsageSettings } = require("../../services/aiUsageSettings");
const { getAssessmentConversions } = require("../../services/aiAttribution");
const { createAuditLog } = require("../../services/auditLogService");

exports.getSettings = async (req, res, next) => {
  try {
    const month = currentMonth();
    const [{ usage, revision }, totals] = await Promise.all([getSettings(), AIUsageMonth.findById(month).lean()]);
    res.set("Cache-Control", "no-store");
    return res.json({ status: true, usage, revision, month, totals: totals || {},
      provider: { name: "Ollama", model: process.env.OLLAMA_MODEL || "qwen3-vl:2b-instruct" } });
  } catch (error) { return next(error); }
};

exports.updateSettings = async (req, res, next) => {
  const conflict = () => res.status(409).json({ status: false, message: "AI settings changed. Reload and try again." });
  try {
    const { usage: input, revision } = req.body || {};
    const usage = validateUsageSettings(input);
    if (!usage || !Number.isSafeInteger(revision) || revision < 0) {
      return res.status(400).json({ status: false, message: "Check the limits and alert email. A spend limit needs a positive estimate per request." });
    }
    const before = await getSettings();
    if (before.revision !== revision) return conflict();
    const saved = revision === 0 ? await AIStudioSettings.create({ usage })
      : await AIStudioSettings.findOneAndUpdate({ _id: "storefront", revision }, {
        $set: { usage }, $inc: { revision: 1 },
      });
    if (!saved) return conflict();
    const audit = await createAuditLog({
      req, action: "UPDATE", module: "AI_SCAN_LOGS", targetId: "usage-limits", description: "Changed AI usage limits",
      before: before.usage, after: usage,
    });
    return res.json({ status: true, usage, revision: revision + 1, auditRecorded: audit.status });
  } catch (error) {
    if (error.code === 11000) return conflict();
    return next(error);
  }
};

exports.testModel = async (req, res) => {
  try {
    const base = (process.env.OLLAMA_URL || "http://localhost:11434").replace(/\/+$/, "");
    const model = process.env.OLLAMA_MODEL || "qwen3-vl:2b-instruct";
    const response = await fetch(base + "/api/tags", { signal: AbortSignal.timeout(5000) });
    if (!response.ok) throw new Error();
    const data = await response.json();
    if (!Array.isArray(data.models) || !data.models.some(({ name }) => name === model || name === model + ":latest")) {
      return res.status(409).json({ status: false, message: "Ollama responded, but the configured model is unavailable." });
    }
    return res.json({ status: true, message: "Ollama responded and the configured model is available." });
  } catch {
    return res.status(503).json({ status: false, message: "Unable to reach the configured Ollama service." });
  }
};

exports.metrics = async (req, res, next) => {
  try {
    const parse = (value) => {
      if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
      const date = new Date(value + "T00:00:00.000Z");
      return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value ? null : date;
    };
    const now = new Date();
    const end = req.query.to === undefined ? new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())) : parse(req.query.to);
    const start = req.query.from === undefined && end ? new Date(end.getTime() - 29 * 86400000) : parse(req.query.from);
    if (!start || !end || end < start || end.getTime() - start.getTime() > 366 * 86400000) {
      return res.status(400).json({ status: false, message: "Choose a date range of up to 367 days." });
    }
    const range = { createdAt: { $gte: start, $lt: new Date(end.getTime() + 86400000) } };
    const [analytics, conversion, month] = await Promise.all([
      AIAnalysis.aggregate([
        { $match: range },
        { $facet: {
          daily: [
            { $group: { _id: { date: { $dateToString: { format: "%Y-%m-%d", date: "$createdAt" } }, mode: "$mode" },
              scans: { $sum: 1 }, averageQuality: { $avg: "$captureQuality" } } },
            { $sort: { "_id.date": 1, "_id.mode": 1 } },
          ],
          feedback: [
            { $match: { "feedback.assessment": { $exists: true } } },
            { $group: { _id: { mode: "$mode", assessment: "$feedback.assessment" }, count: { $sum: 1 } } },
          ],
        } },
      ]),
      getAssessmentConversions(range),
      AIUsageMonth.findById(currentMonth()).lean(),
    ]);
    res.set("Cache-Control", "no-store");
    return res.json({ status: true, daily: analytics[0].daily, feedback: analytics[0].feedback, conversion,
      month: currentMonth(), usage: month || {} });
  } catch (error) { return next(error); }
};

// LOG-27: how long scan results are kept. Changing it re-dates the expiry of existing scans.
exports.getRetention = async (req, res, next) => {
  try {
    const { retention, revision } = await getSettings();
    res.set("Cache-Control", "no-store");
    return res.json({ status: true, retention, revision, imagesStored: false });
  } catch (error) { return next(error); }
};

exports.updateRetention = async (req, res, next) => {
  const conflict = () => res.status(409).json({ status: false, message: "AI settings changed. Reload and try again." });
  try {
    const { scanMonths, revision } = req.body || {};
    if (!Number.isSafeInteger(scanMonths) || scanMonths < 1 || scanMonths > 120 || !Number.isSafeInteger(revision) || revision < 0) {
      return res.status(400).json({ status: false, message: "Keep scans for 1 to 120 months." });
    }
    const before = await getSettings();
    if (before.revision !== revision) return conflict();
    const retention = { scanMonths };
    const saved = revision === 0 ? await AIStudioSettings.create({ retention })
      : await AIStudioSettings.findOneAndUpdate({ _id: "storefront", revision }, { $set: { retention }, $inc: { revision: 1 } });
    if (!saved) return conflict();
    const keepUntil = { $dateAdd: { startDate: "$createdAt", unit: "month", amount: scanMonths } };
    await Promise.all([
      AIAnalysis.updateMany({ customerOptedIn: true }, [{ $set: { expiresAt: keepUntil } }]),
      AIAnalysis.updateMany({ customerOptedIn: { $ne: true } }, [{ $set: { expiresAt: { $min: [keepUntil,
        { $dateAdd: { startDate: "$createdAt", unit: "day", amount: 90 } }] } } }]),
    ]);
    const audit = await createAuditLog({
      req, action: "UPDATE", module: "AI_SCAN_LOGS", targetId: "retention", description: "Changed AI scan retention",
      before: before.retention, after: retention,
    });
    return res.json({ status: true, retention, revision: revision + 1, auditRecorded: audit.status });
  } catch (error) {
    if (error.code === 11000) return conflict();
    return next(error);
  }
};
