const AIUsageMonth = require("../models/AIUsageMonth");
const NotificationLog = require("../models/NotificationLog");
const notifications = require("./NotificationService");
const { getSettings } = require("./aiAvailability");
const { currentMonth } = require("./aiUsageSettings");

function consumedRatio(usage, settings) {
  return Math.max(
    settings.monthlyScans ? usage.requests / settings.monthlyScans : 0,
    settings.monthlyBudgetPaise ? usage.estimatedPaise / settings.monthlyBudgetPaise : 0,
  );
}

async function sendUsageAlerts(usage, settings) {
  if (!usage || !settings.alertEmail) return;
  for (const threshold of [80, 100]) {
    if (consumedRatio(usage, settings) < threshold / 100) continue;
    const sent = "alert" + threshold + "SentAt";
    const leased = "alert" + threshold + "ClaimedAt";
    const now = new Date();
    const claim = await AIUsageMonth.findOneAndUpdate({
      _id: usage._id, [sent]: null,
      $or: [{ [leased]: null }, { [leased]: { $lt: new Date(now.getTime() - 10 * 60000) } }],
    }, { $set: { [leased]: now } });
    if (!claim) continue;
    const subject = "Beige AI usage reached " + threshold + "%";
    const message = "Month " + usage._id + ": " + usage.requests + " AI requests. Estimated spend ₹" +
      (usage.estimatedPaise / 100).toFixed(2) + ".";
    let result;
    try {
      result = await notifications.sendNotification({
        template: { channel: "EMAIL", subject, body: message }, recipient: settings.alertEmail,
      });
      await AIUsageMonth.updateOne({ _id: usage._id, [leased]: now }, { $set: { [sent]: new Date() } });
    } catch (error) {
      await AIUsageMonth.updateOne({ _id: usage._id, [leased]: now }, { $unset: { [leased]: "" } });
      await logAlert(settings.alertEmail, threshold, subject, message, null, error.message);
      continue;
    }
    await logAlert(settings.alertEmail, threshold, subject, message, result);
  }
}

async function logAlert(recipient, threshold, subject, message, result, errorMessage = "") {
  await NotificationLog.create({
    recipient, email: recipient, event: "AI_USAGE_" + threshold, channel: "EMAIL",
    status: result ? "SENT" : "FAILED", subject, message, errorMessage,
    providerMessageId: result?.providerMessageId || "", sentAt: result ? new Date() : null,
  }).catch((error) => console.error("Failed to record AI usage alert:", error.message));
}

async function reserveScan(module, provider) {
  const { usage: settings } = await getSettings();
  const month = currentMonth();
  try { await AIUsageMonth.updateOne({ _id: month }, { $setOnInsert: { _id: month } }, { upsert: true }); }
  catch (error) { if (error.code !== 11000) throw error; }
  const charge = settings.estimatedPaisePerScan;
  const query = { _id: month };
  if (settings.pauseOnLimit && settings.monthlyScans) query.requests = { $lt: settings.monthlyScans };
  if (settings.pauseOnLimit && settings.monthlyBudgetPaise) query.estimatedPaise = { $lte: settings.monthlyBudgetPaise - charge };
  const reservation = await AIUsageMonth.findOneAndUpdate(query,
    { $inc: { requests: 1, [module]: 1, estimatedPaise: charge, ...(["claude", "ollama"].includes(provider) ? { advisorRequests: 1 } : {}) } }, { new: true }).lean();
  const usage = reservation || await AIUsageMonth.findById(month).lean();
  void sendUsageAlerts(usage, settings).catch((error) => console.error("AI usage alert error:", error.message));
  if (!reservation) {
    throw Object.assign(new Error("This month's AI limit was reached. Please try again later."), { status: 503 });
  }
  return month;
}

async function finishScan(month, result) {
  const amount = (value) => Number.isSafeInteger(value) && value >= 0 ? value : 0;
  await AIUsageMonth.updateOne({ _id: month }, { $inc: result
    ? { succeeded: 1, inputTokens: amount(result.inputTokens), outputTokens: amount(result.outputTokens) }
    : { failed: 1 } });
}

module.exports = { reserveScan, finishScan };
