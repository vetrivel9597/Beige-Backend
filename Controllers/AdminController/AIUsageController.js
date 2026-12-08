const AIStudioSettings = require("../../models/AIStudioSettings");
const AIUsageMonth = require("../../models/AIUsageMonth");
const AIAnalysis = require("../../models/AIAnalysis");
const { getSettings } = require("../../services/aiAvailability");
const { currentMonth, validateUsageSettings } = require("../../services/aiUsageSettings");
const { getAssessmentConversions } = require("../../services/aiAttribution");
const { createAuditLog } = require("../../services/auditLogService");
const { enabled: portraitsEnabled } = require("../../services/aiPortraits");
const Orders = require("../../models/Orders");
const { getAdvisor, testAdvisor } = require("../../services/claudeAdvisor");
const { funnelTotals } = require("../../services/aiFunnel");

// LOG-21: revenue from paid orders, counting only the share of each line attributed to an AI scan.
async function aiRevenue(range) {
  const orders = await Orders.find({ paymentStatus: "PAID", orderdate: range.createdAt, purchaseSource: { $ne: "DIRECT" } })
    .select("product.aiAttributions product.productdetails").limit(20000).lean();
  const revenue = { skin: 0, makeup: 0, orders: orders.length };
  for (const order of orders) {
    for (const line of order.product || []) {
      const details = line.productdetails || [];
      const total = details.reduce((sum, item) => sum + (Number(item.total) || 0), 0);
      const quantity = details.reduce((sum, item) => sum + (Number(item.quantity) || 0), 0);
      if (!total || !quantity) continue;
      for (const { mode, quantity: attributed } of line.aiAttributions || []) {
        if (revenue[mode] !== undefined) revenue[mode] += total * Math.min(attributed, quantity) / quantity;
      }
    }
  }
  return { skin: Math.round(revenue.skin), makeup: Math.round(revenue.makeup), total: Math.round(revenue.skin + revenue.makeup), orders: revenue.orders };
}

exports.getSettings = async (req, res, next) => {
  try {
    const month = currentMonth();
    const [{ usage, revision }, totals] = await Promise.all([getSettings(), AIUsageMonth.findById(month).lean()]);
    res.set("Cache-Control", "no-store");
    return res.json({ status: true, usage, revision, month, totals: totals || {},
      advisor: getAdvisor(), provider: { name: "Ollama", model: process.env.OLLAMA_MODEL || "qwen3-vl:2b-instruct" } });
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
  if (["advisor", "claude"].includes(req.body?.provider)) {
    const { name } = getAdvisor();
    try {
      if (await testAdvisor()) return res.json({ status: true, message: `${name} responded and the configured advisor model is available.` });
    } catch { /* The provider is currently unreachable. */ }
    return res.status(503).json({ status: false, message: `Unable to verify the configured ${name} advisor model.` });
  }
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
          // LOG-22: accuracy by skin-tone group (Monk scale, known for LookAI scans).
          feedbackByTone: [
            { $match: { "feedback.assessment": { $exists: true } } },
            { $set: { toneGroup: { $switch: { branches: [
              { case: { $lte: ["$summary.monk", 0] }, then: "Unknown" },
              { case: { $lte: ["$summary.monk", 3] }, then: "Monk 1–3" },
              { case: { $lte: ["$summary.monk", 6] }, then: "Monk 4–6" },
              { case: { $lte: ["$summary.monk", 10] }, then: "Monk 7–10" },
            ], default: "Unknown" } } } },
            { $group: { _id: { tone: "$toneGroup", assessment: "$feedback.assessment" }, count: { $sum: 1 } } },
          ],
          // LOG-23: top detected concerns, most-chosen looks, most-recommended products.
          topConcerns: [
            { $unwind: "$summary.topConcerns" }, { $group: { _id: "$summary.topConcerns", count: { $sum: 1 } } },
            { $sort: { count: -1 } }, { $limit: 10 },
          ],
          topLooks: [
            { $match: { recipeSlug: { $type: "string" } } }, { $group: { _id: "$recipeSlug", count: { $sum: 1 } } },
            { $sort: { count: -1 } }, { $limit: 10 },
          ],
          topProducts: [
            { $unwind: "$recommendedProducts" },
            { $group: { _id: "$recommendedProducts._id", name: { $max: "$recommendedProducts.productname" }, count: { $sum: 1 } } },
            { $sort: { count: -1 } }, { $limit: 10 },
          ],
          topRemoved: [
            { $unwind: "$excluded" },
            { $group: { _id: "$excluded.productId", name: { $max: "$excluded.name" }, count: { $sum: 1 } } },
            { $sort: { count: -1 } }, { $limit: 10 },
          ],
        } },
      ]),
      getAssessmentConversions(range),
      AIUsageMonth.findById(currentMonth()).lean(),
    ]);
    const day = (date) => date.toISOString().slice(0, 10);
    const [funnel, revenue] = await Promise.all([funnelTotals(day(start), day(end)), aiRevenue(range)]);
    const usage = month || {};
    res.set("Cache-Control", "no-store");
    const facets = analytics[0];
    return res.json({ status: true, daily: facets.daily, feedback: facets.feedback, feedbackByTone: facets.feedbackByTone,
      topConcerns: facets.topConcerns, topLooks: facets.topLooks, topProducts: facets.topProducts, topRemoved: facets.topRemoved,
      conversion, funnel, revenue, month: currentMonth(), usage,
      // LOG-24: estimated cost per completed model request this month.
      costPerScanPaise: usage.succeeded ? Math.round((usage.estimatedPaise || 0) / usage.succeeded) : null });
  } catch (error) { return next(error); }
};

// LOG-27: how long scan results are kept. Changing it re-dates the expiry of existing scans.
exports.getRetention = async (req, res, next) => {
  try {
    const { retention, revision } = await getSettings();
    res.set("Cache-Control", "no-store");
    return res.json({ status: true, retention, revision, imagesStored: portraitsEnabled() });
  } catch (error) { return next(error); }
};

exports.updateRetention = async (req, res, next) => {
  const conflict = () => res.status(409).json({ status: false, message: "AI settings changed. Reload and try again." });
  try {
    const { scanMonths, photoDays, revision } = req.body || {};
    if (!Number.isSafeInteger(scanMonths) || scanMonths < 1 || scanMonths > 120 || !Number.isSafeInteger(revision) || revision < 0) {
      return res.status(400).json({ status: false, message: "Keep scans for 1 to 120 months." });
    }
    const before = await getSettings();
    if (before.revision !== revision) return conflict();
    if (photoDays !== undefined && (!Number.isSafeInteger(photoDays) || photoDays < 1 || photoDays > 365)) {
      return res.status(400).json({ status: false, message: "Keep opted-in photos for 1 to 365 days." });
    }
    const retention = { scanMonths, photoDays: photoDays ?? before.retention.photoDays };
    const saved = revision === 0 ? await AIStudioSettings.create({ retention })
      : await AIStudioSettings.findOneAndUpdate({ _id: "storefront", revision }, { $set: { retention }, $inc: { revision: 1 } });
    if (!saved) return conflict();
    const keepUntil = { $dateAdd: { startDate: "$createdAt", unit: "month", amount: scanMonths } };
    await Promise.all([
      AIAnalysis.updateMany({ customerOptedIn: true }, [{ $set: { expiresAt: keepUntil,
        photoExpiresAt: { $cond: [
          { $gt: ["$photoExpiresAt", new Date()] },
          { $min: ["$photoExpiresAt", keepUntil, { $dateAdd: { startDate: "$createdAt", unit: "day", amount: retention.photoDays } }] },
          { $ifNull: ["$photoExpiresAt", "$$REMOVE"] },
        ] },
      } }]),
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
