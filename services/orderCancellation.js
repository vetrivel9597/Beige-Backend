// Cancels an order for an admin or the customer: puts reserved stock back and refunds a paid
// online payment through Razorpay (Admin spec 3.1 "cancel with reason, auto-refund if paid").
const mongoose = require("mongoose");
const Razorpay = require("razorpay");
const Order = require("../models/Orders");
const PaymentDetail = require("../models/payment-details");
const Product = require("../models/Product");
const Variant = require("../models/ProductVariant");
const Inventory = require("../models/Inventory");
const StockAdjustment = require("../models/StockAdjustment");
const Settings = require("../models/Settings");
const { pendingShipmentMs } = require("./shiprocket");
const { changeStoreCredit } = require("./storeCredit");
const { notifyOrder } = require("./customerNotify");

const fail = (status, message) => Object.assign(new Error(message), { status });
// Customers may cancel only before the order is packed; staff may cancel until it ships.
const customerCancellable = ["PENDING", "CONFIRMED", "PROCESSING"];
const adminCancellable = ["PENDING", "CONFIRMED", "PROCESSING", "PACKED"];

function razorpayPaymentId(...sources) {
  for (const source of sources) {
    const id = source?.razorpay_payment_id || source?.razorpayPaymentId || source?.paymentId || source?.payment_id;
    if (id && String(id).startsWith("pay_")) return String(id);
  }
  return null;
}

async function releaseStock(order, actorId, session) {
  for (const allocation of order.stockAllocations || []) {
    const quantity = allocation.quantity - (allocation.returnedQuantity || 0);
    if (quantity <= 0) continue;
    const { source, productId, variantId, inventoryId } = allocation;
    if (source === "product") {
      await Product.updateOne({ _id: productId }, { $inc: { quantity } }, { session });
    } else if (source === "variant") {
      await Variant.updateOne({ _id: variantId, productId }, { $inc: { stock: quantity } }, { session });
    } else if (source === "embedded") {
      await Product.updateOne({ _id: productId, "variants._id": variantId }, { $inc: { "variants.$.stock": quantity } }, { session });
    } else if (inventoryId) {
      const batch = await Inventory.findById(inventoryId).session(session);
      if (!batch) continue;
      const previousStock = batch.onHand;
      batch.onHand += quantity;
      batch.available = batch.onHand - batch.reserved;
      batch.status = batch.available <= 0 ? "OUT_OF_STOCK" : batch.available <= batch.lowStockThreshold ? "LOW_STOCK" : "IN_STOCK";
      await batch.save({ session });
      await StockAdjustment.create([{
        inventoryId: batch._id, productId: batch.productId, variantId: batch.variantId, warehouseId: batch.warehouseId,
        adjustmentType: "ADD", quantity, previousStock, newStock: batch.onHand, reason: "ORDER_CANCELLED",
        notes: `Order ${order.orderId || order._id} cancelled`, batchNumber: batch.batchNumber, adjustedBy: actorId || undefined,
      }], { session });
    }
    allocation.returnedQuantity = allocation.quantity;
  }
}

async function cancellationPolicy() {
  const settings = await Settings.findOne().select("policies").lean();
  return { allowCancellation: true, ...(settings?.policies || {}) };
}

// Refunds a cancelled, paid, online order once. Safe to call again after a failure.
async function refundCancelledOrder(orderId, razorpay) {
  const creditOrder = await Order.exists({ _id: orderId, paymentMethod: "STORE_CREDIT" });
  if (creditOrder) {
    const result = await mongoose.connection.transaction(async (session) => {
      const order = await Order.findOne({
        _id: orderId, orderStatus: { $in: ["CANCELLED", "RTO"] }, paymentStatus: "PAID",
      }).session(session);
      if (!order) return null;
      const amountPaise = Math.round(order.amount * 100);
      await changeStoreCredit({
        key: `cancel:${order.orderId}`, userId: order.userid, orderId: order._id,
        amountPaise, type: "ORDER_REFUND",
      }, session);
      const refundDate = new Date();
      order.refundAmount = amountPaise / 100;
      order.refundStatus = "SUCCESS";
      order.refundDate = refundDate;
      order.paymentStatus = "REFUNDED";
      await order.save({ session });
      await PaymentDetail.updateOne({ _id: order.paymentDetailId }, { $set: {
        paymentStatus: "REFUNDED", refundAmount: order.refundAmount, refundDate,
      } }, { session });
      return order;
    });
    if (result) notifyOrder("REFUND_ISSUED", result).catch(() => {});
    return result ? { status: "SUCCESS", amount: result.refundAmount } : null;
  }
  const order = await Order.findOneAndUpdate(
    { _id: orderId, orderStatus: { $in: ["CANCELLED", "RTO"] }, paymentStatus: "PAID", refundStatus: { $in: [null, "FAILED"] } },
    { $set: { refundStatus: "PROCESSING", refundError: "" } }, { new: true });
  if (!order) return null;
  try {
    if (String(order.paymentMethod).toUpperCase() === "COD") throw fail(400, "Cash on delivery orders have nothing to refund.");
    const payment = order.paymentDetailId ? await PaymentDetail.findById(order.paymentDetailId).lean() : null;
    const paymentId = razorpayPaymentId(payment, order);
    if (!paymentId) throw fail(400, "Razorpay payment id was not found for this order.");
    const amount = Number(order.amount) || 0;
    if (amount <= 0) throw fail(400, "Order amount is zero.");
    const refund = await (razorpay || defaultRazorpay()).payments.refund(paymentId, {
      amount: Math.round(amount * 100), speed: "normal",
      notes: { orderId: String(order.orderId || order._id), reason: order.orderStatus === "RTO" ? "Returned to origin" : "Order cancelled" },
    });
    const done = refund.status === "processed";
    await Order.updateOne({ _id: order._id }, { $set: {
      refundStatus: done ? "SUCCESS" : "PENDING", gatewayRefundId: refund.id, refundAmount: amount,
      ...(done ? { refundDate: new Date(), paymentStatus: "REFUNDED" } : {}),
    } });
    if (done) notifyOrder("REFUND_ISSUED", { ...order.toObject(), refundAmount: amount }).catch(() => {});
    return { status: done ? "SUCCESS" : "PENDING", amount, refundId: refund.id };
  } catch (error) {
    const message = error?.error?.description || error.message || "Refund failed";
    await Order.updateOne({ _id: order._id }, { $set: { refundStatus: "FAILED", refundError: String(message).slice(0, 300) } });
    return { status: "FAILED", error: message };
  }
}

let razorpayClient;
function defaultRazorpay() {
  razorpayClient ||= new Razorpay({ key_id: process.env.RAZORPAY_KEY_ID, key_secret: process.env.RAZORPAY_KEY_SECRET });
  return razorpayClient;
}

// A shipment returned to the warehouse undelivered (RTO): stock comes back and a prepaid order is refunded.
async function markReturnedToOrigin({ orderId, reason, actor, razorpay }) {
  if (!mongoose.isValidObjectId(orderId)) throw fail(400, "Invalid order ID");
  const text = String(reason || "").trim().slice(0, 300) || "Returned to origin by the courier";
  const session = await mongoose.startSession();
  let order;
  try {
    await session.withTransaction(async () => {
      order = await Order.findById(orderId).session(session);
      if (!order) throw fail(404, "Order not found");
      if (!["SHIPPED", "OUT_FOR_DELIVERY"].includes(order.orderStatus)) throw fail(400, "Only shipped orders can be marked as returned to origin.");
      const now = new Date();
      await releaseStock(order, actor, session);
      order.orderStatus = "RTO";
      order.productStatus = "RTO";
      order.deliveryStatus = "RTO";
      order.statusHistory.push({ status: "RTO", comment: text, changedBy: actor, changedAt: now });
      await order.save({ session });
    });
  } finally {
    await session.endSession();
  }
  const refund = order.paymentStatus === "PAID" && String(order.paymentMethod).toUpperCase() !== "COD"
    ? await refundCancelledOrder(order._id, razorpay) : null;
  return { order, refund };
}

async function cancelOrder({ orderId, reason, actor, customerId, razorpay }) {
  if (!mongoose.isValidObjectId(orderId)) throw fail(400, "Invalid order ID");
  const byCustomer = Boolean(customerId);
  if (byCustomer) {
    const policy = await cancellationPolicy();
    if (policy.allowCancellation === false) throw fail(403, "Orders cannot be cancelled online. Please contact support.");
  }
  const text = String(reason || "").trim().slice(0, 300) || (byCustomer ? "Cancelled by customer" : "Cancelled by admin");
  const session = await mongoose.startSession();
  let order;
  try {
    await session.withTransaction(async () => {
      order = await Order.findOne({ _id: orderId, ...(byCustomer ? { userid: customerId } : {}) }).session(session);
      if (!order) throw fail(404, "Order not found");
      if (order.shiprocketShipmentId || (order.shiprocketClaimedAt && Date.now() - order.shiprocketClaimedAt.getTime() < pendingShipmentMs)) {
        throw fail(409, "This order is registered with Shiprocket. Reconcile the shipment before cancelling.");
      }
      const allowed = byCustomer ? customerCancellable : adminCancellable;
      if (!allowed.includes(order.orderStatus)) {
        throw fail(400, byCustomer ? "This order can no longer be cancelled online." : "Shipped, delivered or cancelled orders cannot be cancelled.");
      }
      const now = new Date();
      await releaseStock(order, byCustomer ? null : actor, session);
      order.orderStatus = "CANCELLED";
      order.productStatus = "CANCELLED";
      order.deliveryStatus = "CANCELLED";
      order.cancelReason = text;
      order.cancelledAt = now;
      order.statusHistory.push({ status: "CANCELLED", comment: text, changedBy: byCustomer ? undefined : actor, changedAt: now });
      await order.save({ session });
    });
  } finally {
    await session.endSession();
  }
  notifyOrder("CANCELLED", order).catch(() => {});
  const refund = order.paymentStatus === "PAID" && String(order.paymentMethod).toUpperCase() !== "COD"
    ? await refundCancelledOrder(order._id, razorpay) : null;
  return { order, refund };
}

// Customer-facing route: POST /api/v1/orders/:id/cancel
async function customerCancel(req, res) {
  try {
    const { order, refund } = await cancelOrder({ orderId: req.params.id, reason: req.body?.data?.reason ?? req.body?.reason, customerId: res.locals.user_id });
    return res.json({ status: true, message: refund?.status === "FAILED"
      ? "Your order is cancelled. Our team will process your refund shortly."
      : refund ? "Your order is cancelled and your refund has been started." : "Your order is cancelled.",
    orderStatus: order.orderStatus });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ status: false, message: error.message });
    console.error("Customer cancel error:", error);
    return res.status(500).json({ status: false, message: "Unable to cancel the order. Please try again." });
  }
}

module.exports = { customerCancel, cancelOrder, markReturnedToOrigin, refundCancelledOrder, customerCancellable, adminCancellable };
