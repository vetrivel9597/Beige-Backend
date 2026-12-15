const AIFunnelDay = require("../models/AIFunnelDay");

const steps = ["started", "consent", "capture", "questions", "results", "retakes"];

// Public: the storefront reports each step it reaches. Counts only, nothing about the customer.
async function recordEvent(req, res) {
  const { module, step } = req.body?.data || req.body || {};
  if (!["skin", "look"].includes(module) || !steps.includes(step)) {
    return res.status(400).json({ status: false, message: "Unknown AI event." });
  }
  const date = new Date().toISOString().slice(0, 10);
  try {
    await AIFunnelDay.updateOne({ _id: `${date}:${module}` }, { $setOnInsert: { date, module }, $inc: { [step]: 1 } }, { upsert: true });
  } catch (error) {
    if (error.code !== 11000) console.error("Unable to record AI event:", error.message);
  }
  return res.status(204).end();
}

async function funnelTotals(from, to) {
  const rows = await AIFunnelDay.aggregate([
    { $match: { date: { $gte: from, $lte: to } } },
    { $group: { _id: "$module", ...Object.fromEntries(steps.map((step) => [step, { $sum: "$" + step }])) } },
  ]);
  return Object.fromEntries(["skin", "look"].map((module) => {
    const row = rows.find(({ _id }) => _id === module) || {};
    const totals = Object.fromEntries(steps.map((step) => [step, row[step] || 0]));
    return [module, { ...totals, retakeRate: totals.capture ? 100 * totals.retakes / (totals.capture + totals.retakes) : 0 }];
  }));
}

module.exports = { recordEvent, funnelTotals, steps };
