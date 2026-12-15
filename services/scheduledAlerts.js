// Hourly background checks. Each job claims its work in the database first, so several server
// instances never send the same alert twice.
//  - Low-stock digest to the store (Admin spec 3.4: "alert on dashboard and email"), once a day.
//  - Expiry digest for lots expiring within 90 days (Admin spec 3.4), once a day.
//  - Re-scan reminder to customers whose saved skin scan is older than the re-scan interval (SKN-29).
const mongoose = require("mongoose");
const Product = require("../models/Product");
const Inventory = require("../models/Inventory");
const Settings = require("../models/Settings");
const { purgeExpiredPortraits } = require("./aiPortraits");
const AIAnalysis = require("../models/AIAnalysis");
const NotificationLog = require("../models/NotificationLog");
const { sendNotification } = require("./NotificationService");
const { notifyCustomer, storefront } = require("./customerNotify");
const { getSettings } = require("./aiAvailability");
const { ensureProductSlugs } = require("./productSlugs");

const JobRun = mongoose.models.JobRun || mongoose.model("JobRun",
  new mongoose.Schema({ _id: String, startedAt: Date }, { versionKey: false }));

const dayKey = (date = new Date()) => date.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const DAY = 86400000;

// True for the first caller of a job on a given day.
async function claimDaily(job, now) {
  try {
    await JobRun.create({ _id: `${job}:${dayKey(now)}`, startedAt: now });
    return true;
  } catch (error) {
    if (error.code === 11000) return false;
    throw error;
  }
}

async function storeAlertEmail() {
  if (process.env.INVENTORY_ALERT_EMAIL) return process.env.INVENTORY_ALERT_EMAIL;
  const settings = await Settings.findOne().select("store.contactEmail").lean();
  return settings?.store?.contactEmail || "";
}

async function sendDigest(event, recipient, subject, lines) {
  let result = null;
  let errorMessage = "";
  const body = lines.join("\n");
  try {
    result = await sendNotification({ template: { channel: "EMAIL", subject, body }, recipient });
  } catch (error) {
    errorMessage = error.message;
  }
  await NotificationLog.create({
    recipient, email: recipient, event, channel: "EMAIL", status: result ? "SENT" : "FAILED", subject, message: body,
    errorMessage, providerMessageId: result?.providerMessageId || "", sentAt: result ? new Date() : null,
  }).catch((error) => console.error(`Failed to record ${event}:`, error.message));
  return Boolean(result);
}

async function lowStockDigest(now = new Date()) {
  const recipient = await storeAlertEmail();
  if (!recipient || !(await claimDaily("low-stock", now))) return null;
  const products = await Product.find({
    productStatus: 1, $expr: { $lte: ["$quantity", { $ifNull: ["$lowStockThreshold", 5] }] },
  }).select("productname sku quantity lowStockThreshold").sort({ quantity: 1 }).limit(200).lean();
  const batches = await Inventory.aggregate([
    { $match: { expiryDate: { $gt: now } } },
    { $group: { _id: { productId: "$productId", variantId: "$variantId" }, available: { $sum: "$available" },
      threshold: { $max: "$lowStockThreshold" } } },
    { $match: { $expr: { $lte: ["$available", { $ifNull: ["$threshold", 5] }] } } },
    { $lookup: { from: "products", localField: "_id.productId", foreignField: "_id", as: "product" } },
    { $sort: { available: 1 } }, { $limit: 200 },
  ]);
  if (!products.length && !batches.length) return { sent: false, items: 0 };
  const lines = ["These items are at or below their low-stock threshold:", ""];
  for (const { productname, sku, quantity, lowStockThreshold } of products) {
    lines.push(`- ${productname}${sku ? ` (${sku})` : ""}: ${quantity} left, threshold ${lowStockThreshold ?? 5}`);
  }
  for (const { product, available, threshold } of batches) {
    lines.push(`- ${product[0]?.productname || "Product"} (variant stock): ${available} available, threshold ${threshold ?? 5}`);
  }
  const items = products.length + batches.length;
  return { sent: await sendDigest("LOW_STOCK_ALERT", recipient, `Beige low-stock alert: ${items} item${items === 1 ? "" : "s"}`, lines), items };
}

async function expiryDigest(now = new Date()) {
  const recipient = await storeAlertEmail();
  if (!recipient || !(await claimDaily("expiry", now))) return null;
  const lots = await Inventory.find({ onHand: { $gt: 0 }, expiryDate: { $gt: now, $lte: new Date(now.getTime() + 90 * DAY) } })
    .populate("productId", "productname").select("productId batchNumber expiryDate onHand").sort({ expiryDate: 1 }).limit(300).lean();
  if (!lots.length) return { sent: false, items: 0 };
  const lines = ["These lots expire within 90 days:", ""];
  for (const { productId, batchNumber, expiryDate, onHand } of lots) {
    const days = Math.ceil((new Date(expiryDate) - now) / DAY);
    lines.push(`- ${productId?.productname || "Product"}, batch ${batchNumber}: ${onHand} units, expires in ${days} day${days === 1 ? "" : "s"}${days <= 30 ? " (critical)" : ""}`);
  }
  return { sent: await sendDigest("EXPIRY_ALERT", recipient, `Beige expiry alert: ${lots.length} lot${lots.length === 1 ? "" : "s"} within 90 days`, lines), items: lots.length };
}

async function rescanReminders(now = new Date()) {
  const { rescanDays } = await getSettings();
  const due = new Date(now.getTime() - rescanDays * DAY);
  // Skip scans more than two weeks past due, so turning this on does not email every old customer.
  const oldest = new Date(due.getTime() - 14 * DAY);
  const scans = await AIAnalysis.find({
    mode: "skin", customerOptedIn: true, userId: { $ne: null }, createdAt: { $gte: oldest, $lte: due }, rescanRemindedAt: null,
  }).select("userId createdAt").sort({ createdAt: 1 }).limit(200).lean();
  let sent = 0;
  for (const scan of scans) {
    // Mark first; a scan is reminded at most once, even if the email fails.
    const claim = await AIAnalysis.updateOne({ _id: scan._id, rescanRemindedAt: null }, { $set: { rescanRemindedAt: now } });
    if (!claim.modifiedCount) continue;
    const newer = await AIAnalysis.exists({ userId: scan.userId, mode: "skin", createdAt: { $gt: scan.createdAt } });
    if (newer) continue;
    const result = await notifyCustomer("RE_SCAN_REMINDER", {
      customerId: scan.userId, variables: { results_url: `${storefront()}/?open=skin-test` },
    });
    if (result.status === "SENT") sent += 1;
  }
  return { due: scans.length, sent };
}

async function runAll(now = new Date()) {
  for (const [name, job] of [["product slugs", () => ensureProductSlugs()], ["low-stock", lowStockDigest], ["expiry", expiryDigest], ["re-scan", rescanReminders], ["scan photo expiry", purgeExpiredPortraits]]) {
    try { await job(now); } catch (error) { console.error(`Scheduled ${name} alert failed:`, error.message); }
  }
}

let timer;
function startScheduledAlerts() {
  if (timer || process.env.DISABLE_SCHEDULED_ALERTS === "true") return;
  const run = () => { if (mongoose.connection.readyState === 1) runAll(); };
  setTimeout(run, 60000).unref();
  timer = setInterval(run, 3600000);
  timer.unref();
}

module.exports = { startScheduledAlerts, runAll, lowStockDigest, expiryDigest, rescanReminders, dayKey };
