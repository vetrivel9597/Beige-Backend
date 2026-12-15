// Courier tracking webhook (Admin spec 3.2 "courier status updates"), in Shiprocket's format:
// header x-api-key = COURIER_WEBHOOK_TOKEN, body { awb, current_status, scans? }.
// Status changes only move forward, so repeated or out-of-order deliveries are harmless.
const crypto = require("crypto");
const Order = require("../models/Orders");
const { markReturnedToOrigin } = require("./orderCancellation");
const { notifyOrder } = require("./customerNotify");

function sameToken(given, expected) {
  const a = Buffer.from(String(given || ""));
  const b = Buffer.from(String(expected || ""));
  return a.length === b.length && a.length > 0 && crypto.timingSafeEqual(a, b);
}

const trackedCodes = {
  6: "IN_TRANSIT", 7: "DELIVERED", 9: "RTO_IN_TRANSIT", 10: "RTO", 17: "OUT_FOR_DELIVERY",
  18: "IN_TRANSIT", 38: "IN_TRANSIT", 42: "IN_TRANSIT", 46: "RTO_IN_TRANSIT",
};

function classify(status, code) {
  const text = String(status || "").toUpperCase().replace(/[_-]+/g, " ").trim();
  if (/^RTO (DELIVERED|RECEIVED)/.test(text)) return "RTO";
  if (text.startsWith("RTO")) return "RTO_IN_TRANSIT";
  if (text === "DELIVERED") return "DELIVERED";
  if (text === "OUT FOR DELIVERY") return "OUT_FOR_DELIVERY";
  if (["SHIPPED", "IN TRANSIT", "PICKED UP", "REACHED AT DESTINATION HUB"].includes(text)) return "IN_TRANSIT";
  return trackedCodes[Number(code)] || null;
}

const note = (status, comment, now) => ({ status, comment: comment.slice(0, 300), changedAt: now });

async function handleCourierWebhook(req, res) {
  if (!process.env.COURIER_WEBHOOK_TOKEN) return res.status(503).json({ status: false, message: "Courier webhook is not configured." });
  if (!sameToken(req.get("x-api-key"), process.env.COURIER_WEBHOOK_TOKEN)) return res.status(401).json({ status: false });
  const body = req.body?.data && !req.body.awb ? req.body.data : req.body || {};
  const awb = String(body.awb || body.awb_code || "").trim();
  const raw = String(body.current_status || body.shipment_status || "").trim();
  const code = body.current_status_id ?? body.shipment_status_id;
  if (!awb || (!raw && code === undefined)) return res.status(200).json({ status: true, ignored: "Missing awb or status." });
  const kind = classify(raw, code);
  // Always answer 200 so the courier does not retry an update we deliberately ignore.
  if (!kind) return res.json({ status: true, ignored: `Status "${raw.slice(0, 60)}" needs no action.` });
  const order = await Order.findOne({ $or: [{ trackingNumber: awb }, { "shipment.trackingNumber": awb }] }).select("_id orderStatus");
  if (!order) return res.json({ status: true, ignored: "No order has this tracking number." });
  const now = new Date();
  const comment = `Courier update: ${raw || kind}`;
  try {
    if (kind === "OUT_FOR_DELIVERY") {
      await Order.updateOne({ _id: order._id, orderStatus: "SHIPPED" }, {
        $set: { orderStatus: "OUT_FOR_DELIVERY", productStatus: "OUT_FOR_DELIVERY", deliveryStatus: "OUT_FOR_DELIVERY" },
        $push: { statusHistory: note("OUT_FOR_DELIVERY", comment, now) } });
    } else if (kind === "DELIVERED") {
      const delivered = await Order.findOneAndUpdate({ _id: order._id, orderStatus: { $in: ["SHIPPED", "OUT_FOR_DELIVERY"] } }, {
        $set: { orderStatus: "DELIVERED", productStatus: "DELIVERED", deliveryStatus: "DELIVERED", deliveredAt: now, deliveryDate: now, "shipment.deliveredAt": now },
        $push: { statusHistory: note("DELIVERED", comment, now) } }, { new: true });
      if (delivered) notifyOrder("DELIVERED", delivered).catch(() => {});
    } else if (kind === "RTO") {
      if (["SHIPPED", "OUT_FOR_DELIVERY"].includes(order.orderStatus)) await markReturnedToOrigin({ orderId: order._id, reason: comment });
    } else if (["SHIPPED", "OUT_FOR_DELIVERY"].includes(order.orderStatus)) {
      // In transit or RTO started: keep a trail without changing the status.
      await Order.updateOne({ _id: order._id, "statusHistory.comment": { $ne: comment.slice(0, 300) } },
        { $push: { statusHistory: note(order.orderStatus, comment, now) } });
    }
    return res.json({ status: true });
  } catch (error) {
    console.error("Courier webhook failed:", error.message);
    return res.status(500).json({ status: false });
  }
}

module.exports = { handleCourierWebhook, classify };
