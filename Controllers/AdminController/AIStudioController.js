const { isObjectIdOrHexString } = require("mongoose");
const { viewPortrait } = require("../../services/aiPortraits");
const AIStudioSettings = require("../../models/AIStudioSettings");
const AIAnalysis = require("../../models/AIAnalysis");
const Orders = require("../../models/Orders");
const Admin = require("../../models/adminModule");
const Returns = require("../../models/ReturnModel");
const { publishAvailability, getSettings, defaultSkinTexts } = require("../../services/aiAvailability");
const { createAuditLog } = require("../../services/auditLogService");

const reviewStatuses = ["NEW", "REVIEWED", "ACTION_TAKEN", "NO_ACTION"];
const causes = ["POOR_LIGHTING", "MAKEUP_ON", "WRONG_SKIN_TYPE", "WRONG_CONCERN", "WRONG_SHADE",
  "POOR_PRODUCT_MATCH", "RULE_MISSING", "OTHER"];
const assessments = {
  positive: ["ACCURATE"],
  negative: ["INACCURATE", "SAFETY_CONCERN"],
};

exports.getAvailability = async (req, res, next) => {
  try {
    res.set("Cache-Control", "no-store");
    const { skinEnabled, lookEnabled, revision } = await getSettings();
    return res.json({ status: true, settings: { skinEnabled, lookEnabled, revision } });
  } catch (error) { return next(error); }
};

exports.updateAvailability = async (req, res, next) => {
  const conflict = () => res.status(409).json({ status: false, message: "AI settings changed. Reload and try again." });
  try {
    const { skinEnabled, lookEnabled, revision } = req.body || {};
    if (typeof skinEnabled !== "boolean" || typeof lookEnabled !== "boolean" ||
        !Number.isSafeInteger(revision) || revision < 0) {
      return res.status(400).json({ status: false, message: "Supply both module switches and the current revision." });
    }
    const { skinEnabled: oldSkin, lookEnabled: oldLook, revision: oldRevision } = await getSettings();
    const before = { skinEnabled: oldSkin, lookEnabled: oldLook, revision: oldRevision };
    if (revision !== before.revision) return conflict();
    const values = { skinEnabled, lookEnabled, revision: revision + 1 };
    const result = revision === 0
      ? await AIStudioSettings.create(values)
      : await AIStudioSettings.findOneAndUpdate({ _id: "storefront", revision }, { $set: values });
    if (!result) return conflict();
    publishAvailability(values);
    const audit = await createAuditLog({
      req, action: "UPDATE", module: "AI_SCAN_LOGS", targetId: "storefront",
      description: "Changed storefront AI availability", before, after: values,
    });
    return res.json({ status: true, settings: values, auditRecorded: audit.status });
  } catch (error) {
    if (error.code === 11000) return conflict();
    return next(error);
  }
};

exports.getSkinTexts = async (req, res, next) => {
  try {
    const { skinTexts, revision, rescanDays } = await getSettings();
    res.set("Cache-Control", "no-store");
    return res.json({ status: true, skinTexts, revision, rescanDays });
  } catch (error) { return next(error); }
};

exports.updateSkinTexts = async (req, res, next) => {
  const conflict = () => res.status(409).json({ status: false, message: "AI settings changed. Reload and try again." });
  try {
    const { skinTexts: input, revision, rescanDays } = req.body || {};
    if (rescanDays !== undefined && (!Number.isSafeInteger(rescanDays) || rescanDays < 7 || rescanDays > 365)) {
      return res.status(400).json({ status: false, message: "Set the re-scan reminder between 7 and 365 days." });
    }
    if (!input || !Number.isSafeInteger(revision) || revision < 0) {
      return res.status(400).json({ status: false, message: "Supply the customer text and current revision." });
    }
    const values = {};
    for (const key of Object.keys(defaultSkinTexts)) {
      const value = input[key];
      if (typeof value !== "string" || value.length > 600 || (!value.trim() && key !== "consent")) {
        return res.status(400).json({ status: false, message: "Each text field must contain up to 600 characters." });
      }
      values[key] = value.trim();
    }
    const before = await getSettings();
    if (revision !== before.revision) return conflict();
    const result = revision === 0
      ? await AIStudioSettings.create({ skinTexts: values, ...(rescanDays ? { rescanDays } : {}) })
      : await AIStudioSettings.findOneAndUpdate({ _id: "storefront", revision }, {
        $set: { skinTexts: values, ...(rescanDays ? { rescanDays } : {}) }, $inc: { revision: 1 },
      });
    if (!result) return conflict();
    const audit = await createAuditLog({
      req, action: "UPDATE", module: "SKIN_AI", targetId: "storefront",
      description: "Changed SkinAI customer text",
      before: { ...before.skinTexts, rescanDays: before.rescanDays }, after: { ...values, rescanDays: rescanDays ?? before.rescanDays },
    });
    return res.json({ status: true, skinTexts: values, rescanDays: rescanDays ?? before.rescanDays, revision: revision + 1, auditRecorded: audit.status });
  } catch (error) {
    if (error.code === 11000) return conflict();
    return next(error);
  }
};

function scanFilters(query) {
  const match = {};
  if (query.mode) {
    if (!["skin", "makeup"].includes(query.mode)) return null;
    match.mode = query.mode;
  }
  for (const [key, operator] of [["from", "$gte"], ["to", "$lt"]]) {
    if (query[key] === undefined) continue;
    const value = query[key];
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    const date = new Date(value + "T00:00:00.000Z");
    if (Number.isNaN(date.valueOf()) || date.toISOString().slice(0, 10) !== value) return null;
    if (key === "to") date.setUTCDate(date.getUTCDate() + 1);
    match.createdAt = { ...match.createdAt, [operator]: date };
  }
  if (match.createdAt?.$gte >= match.createdAt?.$lt) return null;
  if (query.feedback) {
    if (["positive", "negative"].includes(query.feedback)) {
      match["feedback.assessment"] = { $in: assessments[query.feedback] };
    } else if (query.feedback === "none") {
      match["feedback.assessment"] = { $exists: false };
    } else return null;
  }
  if (query.model) {
    if (typeof query.model !== "string" || query.model.length > 120) return null;
    match.model = query.model;
  }
  for (const [key, operator] of [["qualityMin", "$gte"], ["qualityMax", "$lte"]]) {
    if (query[key] === undefined) continue;
    const raw = query[key];
    const value = typeof raw === "string" && raw.trim() ? Number(raw) : NaN;
    if (!Number.isFinite(value) || value < 0 || value > 1) return null;
    match.captureQuality = { ...match.captureQuality, [operator]: value };
  }
  if (match.captureQuality?.$gte > match.captureQuality?.$lte) return null;
  // LOG-02: confidence range filter on the scan summary.
  for (const [key, operator] of [["confidenceMin", "$gte"], ["confidenceMax", "$lte"]]) {
    if (query[key] === undefined) continue;
    const raw = query[key];
    const value = typeof raw === "string" && raw.trim() ? Number(raw) : NaN;
    if (!Number.isFinite(value) || value < 0 || value > 1) return null;
    match["summary.averageConfidence"] = { ...match["summary.averageConfidence"], [operator]: value };
  }
  if (match["summary.averageConfidence"]?.$gte > match["summary.averageConfidence"]?.$lte) return null;
  return match;
}

function outcomeLookup() {
  return { $lookup: {
    from: Orders.collection.name,
    localField: "_id",
    foreignField: "product.aiAttributions.scanId",
    pipeline: [{ $match: { paymentStatus: "PAID" } }, { $project: { orderId: 1 } }, { $limit: 1 }],
    as: "paidOrders",
  } };
}

function flagFilter(flagged) {
  if (flagged === "yes") {
    return { $or: [{ flaggedAt: { $type: "date" } }, { "feedback.assessment": "SAFETY_CONCERN" }] };
  }
  return { flaggedAt: { $exists: false }, "feedback.assessment": { $ne: "SAFETY_CONCERN" } };
}

function queueFilter() {
  return { $or: [{ flaggedAt: { $type: "date" } }, { "feedback.assessment": { $in: assessments.negative } }] };
}

function queueAndFlagFilters(queue, flagged) {
  return [
    ...(queue ? [{ $match: queueFilter() }] : []),
    ...(flagged ? [{ $match: flagFilter(flagged) }] : []),
  ];
}

const assessmentLabels = { ACCURATE: "Accurate", INACCURATE: "Inaccurate", SAFETY_CONCERN: "Safety concern" };

function validConversion(value) {
  return value === undefined || ["yes", "no"].includes(value);
}

function conversionFilter(converted) {
  return { $match: { "paidOrders.0": { $exists: converted === "yes" } } };
}

exports.exportScans = async (req, res, next) => {
  try {
    const match = scanFilters(req.query);
    const { converted, queue, flagged } = req.query;
    if (!match || !validConversion(converted) || !validConversion(flagged) || (queue !== undefined && queue !== "true")) {
      return res.status(400).json({ status: false, message: "Invalid scan filters." });
    }
    const scans = await AIAnalysis.aggregate([
      { $match: match }, ...queueAndFlagFilters(queue, flagged),
      { $sort: { createdAt: -1, _id: -1 } },
      { $project: {
        mode: 1, createdAt: 1, firstCartAt: 1, captureQuality: 1, "feedback.assessment": 1, recipeSlug: 1,
        "summary.topConcerns": 1, "summary.averageConfidence": 1,
        recommendedCount: { $size: { $ifNull: ["$recommendedProducts", []] } },
      } },
      ...(converted === undefined ? [] : [outcomeLookup(), conversionFilter(converted)]),
      { $limit: 10001 },
      ...(converted === undefined ? [outcomeLookup()] : []),
    ]);
    if (scans.length > 10000) return res.status(400).json({ status: false, message: "Choose a shorter date range to export at most 10,000 scans." });
    const audit = await createAuditLog({
      req, action: "EXPORT", module: "AI_SCAN_LOGS", description: "Exported AI scans",
      after: { count: scans.length },
    });
    if (!audit.status) return res.status(503).json({ status: false, message: "Unable to record this export in the audit log." });
    const rows = scans.map((scan) => [
      String(scan._id), scan.mode === "skin" ? "SkinAI" : "LookAI", scan.createdAt.toISOString(),
      scan.captureQuality?.toFixed(2) || "",
      (scan.mode === "skin" ? (scan.summary?.topConcerns || []).join(" ") : scan.recipeSlug || "").replace(/[^\w -]/g, ""),
      scan.summary?.averageConfidence?.toFixed(2) || "", scan.recommendedCount, scan.firstCartAt || scan.paidOrders.length ? "Yes" : "No",
      scan.paidOrders.length ? "Yes" : "No", assessmentLabels[scan.feedback?.assessment] || "",
    ].join(","));
    res.set("Cache-Control", "no-store");
    return res.attachment("ai-scans.csv").type("text/csv").send([
      "Scan ID,Module,Date (UTC),Capture quality,Top concerns or look,Average confidence,Products,Added to cart,Purchased,Feedback", ...rows,
    ].join("\r\n") + "\r\n");
  } catch (error) { return next(error); }
};

async function listScans(req, res, next, queue = false) {
  try {
    const { converted, flagged } = req.query;
    const page = Number(req.query.page ?? 1);
    const match = scanFilters(req.query);
    if (!match || !Number.isSafeInteger(page) || page < 1 || page > 10000 ||
        !validConversion(converted) || !validConversion(flagged)) {
      return res.status(400).json({ status: false, message: "Invalid scan filters." });
    }
    const fields = {
      mode: 1, userId: 1, createdAt: 1, recipeSlug: 1, model: 1, firstCartAt: 1, flaggedAt: 1, captureQuality: 1,
      "summary.topConcerns": 1, "summary.averageConfidence": 1,
      "feedback.assessment": 1, "feedback.reviewStatus": 1, "feedback.assignee": 1, "feedback.part": 1,
      recommendedCount: { $size: { $ifNull: ["$recommendedProducts", []] } },
    };
    const sort = { createdAt: -1, _id: -1 };
    const skip = (page - 1) * 25;
    const [result] = await AIAnalysis.aggregate([
      { $match: match }, ...queueAndFlagFilters(queue, flagged), { $sort: sort }, { $project: fields },
      ...(converted === undefined ? [] : [
        outcomeLookup(), conversionFilter(converted),
      ]),
      { $facet: {
        scans: [{ $skip: skip }, { $limit: 25 }, ...(converted === undefined ? [outcomeLookup()] : [])],
        total: [{ $count: "count" }],
      } },
    ]);
    // LOG-14: staff who can be assigned feedback (those who can edit scan logs).
    const staff = await Admin.find({ status: "ACTIVE", $or: [{ role: "SUPER_ADMIN" },
      { permissions: { $elemMatch: { module: "AI_SCAN_LOGS", edit: true } } }] }).select("name").sort({ name: 1 }).limit(200).lean();
    res.set("Cache-Control", "no-store");
    return res.json({ status: true, scans: result.scans, total: result.total[0]?.count || 0, page,
      staff: staff.map(({ _id, name }) => ({ id: String(_id), name })) });
  } catch (error) { return next(error); }
}

exports.listScans = (req, res, next) => listScans(req, res, next);
exports.listFeedback = (req, res, next) => listScans(req, res, next, true);

exports.getScan = async (req, res, next) => {
  try {
    if (!isObjectIdOrHexString(req.params.id)) return res.sendStatus(404);
    const scan = await AIAnalysis.findById(req.params.id)
      .select("mode userId analysis makeup recommendedProducts createdAt consentedAt recipeSlug firstCartAt flaggedAt feedback model processingMs captureQuality capturedAngles answers excluded summary client customerOptedIn photoExpiresAt")
      .lean();
    if (!scan) return res.sendStatus(404);
    const paidOrders = await Orders.find({ "product.aiAttributions.scanId": scan._id, paymentStatus: "PAID" })
      .select("orderId").limit(25).lean();
    // LOG-08: returns raised against orders that came from this scan.
    const returns = paidOrders.length ? await Returns.find({ orderId: { $in: paidOrders.map(({ _id }) => _id) } })
      .select("returnId status").limit(25).lean() : [];
    res.set("Cache-Control", "no-store");
    const { customerOptedIn, photoExpiresAt, ...details } = scan;
    return res.json({ status: true, scan: { ...details, paidOrders, returns,
      hasPhoto: customerOptedIn === true && photoExpiresAt > new Date() } });
  } catch (error) { return next(error); }
};

exports.reviewFeedback = async (req, res, next) => {
  try {
    if (!isObjectIdOrHexString(req.params.id)) return res.sendStatus(404);
    const { reviewStatus, cause = "", reviewNotes = "", assignee = null } = req.body || {};
    if (!reviewStatuses.includes(reviewStatus) || (cause !== "" && !causes.includes(cause)) ||
        typeof reviewNotes !== "string" || reviewNotes.length > 1000 ||
        (assignee !== null && !isObjectIdOrHexString(assignee))) {
      return res.status(400).json({ status: false, message: "Choose a review status and enter up to 1,000 characters of notes." });
    }
    if (assignee && !(await Admin.exists({ _id: assignee, status: "ACTIVE" }))) {
      return res.status(400).json({ status: false, message: "Assign the feedback to an active team member." });
    }
    const filter = { _id: req.params.id, ...queueFilter() };
    const changes = { reviewStatus, cause, reviewNotes: reviewNotes.trim(), reviewedAt: new Date(), assignee: assignee || null };
    const before = await AIAnalysis.findOneAndUpdate(filter, {
      $set: Object.fromEntries(Object.entries(changes).map(([key, value]) => ["feedback." + key, value])),
    }).select("feedback").lean();
    if (!before) return res.sendStatus(404);
    const audit = await createAuditLog({
      req, action: "UPDATE", module: "AI_SCAN_LOGS", targetId: req.params.id,
      description: "Reviewed AI scan feedback",
      before: { reviewStatus: before.feedback?.reviewStatus, cause: before.feedback?.cause, reviewNotes: before.feedback?.reviewNotes,
        assignee: before.feedback?.assignee || null },
      after: changes,
    });
    return res.json({ status: true, feedback: { ...before.feedback, ...changes }, auditRecorded: audit.status });
  } catch (error) { return next(error); }
};

exports.updateFlag = async (req, res, next) => {
  try {
    const { flagged } = req.body || {};
    if (typeof flagged !== "boolean" || !isObjectIdOrHexString(req.params.id)) {
      return res.status(400).json({ status: false, message: "Supply a scan and flag status." });
    }
    const flaggedAt = flagged ? new Date() : null;
    const query = flagged ? { $set: { flaggedAt } } : { $unset: { flaggedAt: "" } };
    const before = await AIAnalysis.findByIdAndUpdate(req.params.id, query).select("flaggedAt").lean();
    if (!before) return res.sendStatus(404);
    const audit = await createAuditLog({
      req, action: "UPDATE", module: "AI_SCAN_LOGS", targetId: req.params.id,
      description: flagged ? "Flagged AI scan for review" : "Removed staff flag from AI scan",
      before: { flaggedAt: before.flaggedAt || null }, after: { flaggedAt },
    });
    return res.json({ status: true, flaggedAt, auditRecorded: audit.status });
  } catch (error) { return next(error); }
};

exports.getScanImage = async (req, res, next) => {
  if (!/^[a-f0-9]{24}$/i.test(req.params.id)) return res.sendStatus(404);
  try { return await viewPortrait(req, res, req.params.id); } catch (error) { return next(error); }
};
