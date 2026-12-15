const Audit = require("../../models/AIDermAudit");
const AIAnalysis = require("../../models/AIAnalysis");
const { getActiveConcerns } = require("../../services/aiConcerns");
const { getSkinTypes } = require("../../services/aiSkinTypes");
const { enabled, retained, viewPortrait } = require("../../services/aiPortraits");
const { monkGroup } = require("../../services/aiScanSummary");
const { createAuditLog } = require("../../services/auditLogService");

function validId(id) { return /^[a-f0-9]{24}$/i.test(id); }
const levels = ["None", "Mild", "Moderate", "Severe", "Cannot assess"];
const publicBatch = ({ _id, createdAt, cases }) => ({
  _id, createdAt, size: cases.length, completed: cases.filter(({ label }) => label).length,
});

async function findBatch(id) {
  return validId(id) ? Audit.findById(id).lean() : null;
}

exports.list = async (req, res, next) => {
  try {
    const batches = await Audit.find().sort({ createdAt: -1 }).limit(100).lean();
    return res.json({ status: true, batches: batches.map(publicBatch) });
  } catch (error) { return next(error); }
};

exports.create = async (req, res, next) => {
  const { size } = req.body || {};
  if (!Number.isSafeInteger(size) || size < 1 || size > 100) {
    return res.status(400).json({ status: false, message: "Choose a batch size between 1 and 100." });
  }
  if (!enabled()) return res.status(503).json({ status: false, message: "Photo retention is unavailable." });
  try {
    const ranges = [[1, 3], [4, 6], [7, 10], null];
    const base = { mode: "skin", ...retained() };
    const [concerns, { skinTypes }, groups] = await Promise.all([
      getActiveConcerns(), getSkinTypes(),
      Promise.all(ranges.map((range) => AIAnalysis.aggregate([
        { $match: { ...base, "summary.monk": range ? { $gte: range[0], $lte: range[1] } : null } },
        { $project: { _id: 1 } }, { $sample: { size } },
      ]))),
    ]);
    const samples = [];
    while (samples.length < size && groups.some((group) => group.length)) {
      const known = groups.slice(0, 3).some((group) => group.length);
      for (const group of known ? groups.slice(0, 3) : groups.slice(3)) {
        if (group.length && samples.length < size) samples.push({ scan: group.pop()._id });
      }
    }
    if (!samples.length || !concerns.length || !skinTypes.some(({ active }) => active)) {
      return res.status(409).json({ status: false, message: "A batch needs eligible SkinAI photos, active concerns, and active skin types." });
    }
    const batch = await Audit.create({
      concerns: concerns.map(({ key, name }) => ({ key, name })),
      skinTypes: skinTypes.filter(({ active }) => active).map(({ key, name }) => ({ key, name })),
      cases: samples,
    });
    const audit = await createAuditLog({ req, module: "AI_DERM_AUDIT", action: "CREATE",
      targetId: batch._id, description: "Created a dermatologist review batch", after: { size: samples.length } });
    return res.status(201).json({ status: true, batch: publicBatch(batch), auditRecorded: audit.status });
  } catch (error) { return next(error); }
};

exports.detail = async (req, res, next) => {
  try {
    const batch = await findBatch(req.params.id);
    if (!batch) return res.sendStatus(404);
    const available = await AIAnalysis.find({ _id: { $in: batch.cases.map(({ scan }) => scan) }, ...retained() })
      .select("_id").lean();
    const ids = new Set(available.map(({ _id }) => String(_id)));
    return res.json({ status: true, batch: { ...publicBatch(batch), concerns: batch.concerns, skinTypes: batch.skinTypes,
      cases: batch.cases.map(({ _id, scan, label }) => ({ _id, completed: Boolean(label), available: ids.has(String(scan)) })),
    } });
  } catch (error) { return next(error); }
};

exports.image = async (req, res, next) => {
  try {
    const batch = await findBatch(req.params.id);
    const entry = batch?.cases.find(({ _id }) => String(_id) === req.params.caseId);
    if (!entry || entry.label) return res.sendStatus(404);
    return await viewPortrait(req, res, entry.scan);
  } catch (error) { return next(error); }
};

exports.label = async (req, res, next) => {
  try {
    const batch = await findBatch(req.params.id);
    const entry = batch?.cases.find(({ _id }) => String(_id) === req.params.caseId);
    if (!entry) return res.sendStatus(404);
    const { skinType, monk, concerns } = req.body || {};
    if (!batch.skinTypes.some(({ key }) => key === skinType) || !Number.isInteger(monk) || monk < 1 || monk > 10 ||
        !concerns || typeof concerns !== "object" || Array.isArray(concerns) ||
        !batch.concerns.every(({ key }) => Object.hasOwn(concerns, key) && levels.includes(concerns[key]))) {
      return res.status(400).json({ status: false, message: "Select the skin type, Monk level, and a label for every concern." });
    }
    if (!await AIAnalysis.exists({ _id: entry.scan, ...retained() })) return res.sendStatus(404);
    const label = { skinType, monk, concerns: batch.concerns.map(({ key }) => ({ key, severity: concerns[key] })),
      reviewer: req.admin._id, submittedAt: new Date() };
    const changed = await Audit.updateOne({ _id: batch._id, cases: { $elemMatch: { _id: entry._id, label: null } } },
      { $set: { "cases.$.label": label } });
    if (!changed.modifiedCount) return res.status(409).json({ status: false, message: "This case has already been labelled." });
    const audit = await createAuditLog({ req, module: "AI_DERM_AUDIT", action: "UPDATE",
      targetId: entry._id, description: "Submitted a blind dermatologist label", after: { batchId: batch._id } });
    return res.json({ status: true, auditRecorded: audit.status });
  } catch (error) { return next(error); }
};

async function getReportScans(batches) {
  const ids = batches.flatMap(({ cases }) => cases.filter(({ label }) => label).map(({ scan }) => scan));
  const scans = await AIAnalysis.find({ _id: { $in: ids }, ...retained() })
    .select("analysis.skinAnalysis").lean();
  return new Map(scans.map((scan) => [String(scan._id), scan.analysis?.skinAnalysis]));
}

function agreementRows(batch, byId) {
  const labelled = batch.cases.filter(({ label }) => label);
  const results = new Map();
  function record(group, concern, agrees) {
    const key = group + "/" + concern;
    const row = results.get(key) || { group, concern, assessed: 0, agreed: 0 };
    row.assessed += 1;
    if (agrees) row.agreed += 1;
    results.set(key, row);
  }
  for (const { scan, label } of labelled) {
    const skin = byId.get(String(scan));
    if (!skin) continue;
    const group = monkGroup(label.monk);
    if (skin.skinTypeKey) record(group, "Skin type", skin.skinTypeKey === label.skinType);
    const observations = new Map((skin.visibleConcerns || []).filter(({ confidence }) => confidence !== "low")
      .map(({ key, severity }) => [key, severity]));
    for (const { key, severity } of label.concerns) {
      if (severity === "Cannot assess") continue;
      const observed = observations.get(key);
      if (!levels.slice(0, 4).includes(observed)) continue;
      record(group, batch.concerns.find((concern) => concern.key === key)?.name || key, observed === severity);
    }
  }
  return [...results.values()];
}

exports.report = async (req, res, next) => {
  try {
    const batch = await findBatch(req.params.id);
    if (!batch) return res.sendStatus(404);
    return res.json({ status: true, rows: agreementRows(batch, await getReportScans([batch])) });
  } catch (error) { return next(error); }
};

exports.trend = async (req, res, next) => {
  try {
    const batches = await Audit.find({ "cases.label.submittedAt": { $exists: true } })
      .sort({ createdAt: -1 }).limit(12).lean();
    const scans = await getReportScans(batches);
    return res.json({ status: true, batches: batches.map((batch) => ({
      ...publicBatch(batch), rows: agreementRows(batch, scans),
    })) });
  } catch (error) { return next(error); }
};
