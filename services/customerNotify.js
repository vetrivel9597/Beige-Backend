// Sends a customer notification from the active EMAIL template for an event and records it in the
// notification log. Never throws: a missing template, missing SMTP settings or a send failure is logged.
const User = require("../models/User");
const NotificationTemplate = require("../models/NotificationTemplate");
const NotificationLog = require("../models/NotificationLog");
const { sendNotification } = require("./NotificationService");

const storefront = () => (process.env.FRONTEND_URL || "").replace(/\/$/, "");

function customerName(user) {
  return [user?.username || user?.firstname, user?.lastname].filter(Boolean).join(" ").trim() || "there";
}

async function notifyCustomer(event, { customerId, email, name, variables = {} }) {
  let recipient = email;
  let user = null;
  try {
    if (customerId && (!recipient || !name)) {
      user = await User.findById(customerId).select("username firstname lastname email").lean();
      recipient ||= user?.email;
    }
    if (!recipient) return { status: "SKIPPED", reason: "No email address for this customer." };
    const template = await NotificationTemplate.findOne({ event, channel: "EMAIL", active: true }).sort({ updatedAt: -1 }).lean();
    if (!template) return { status: "SKIPPED", reason: `No active email template for ${event}.` };
    const values = { customer_name: name || customerName(user), ...variables };
    let result = null;
    let errorMessage = "";
    try {
      result = await sendNotification({ template, recipient, variables: values });
    } catch (error) {
      errorMessage = error.message;
    }
    await NotificationLog.create({
      templateId: template._id, customerId: customerId || null, customer: values.customer_name, email: recipient, recipient,
      event, channel: "EMAIL", status: result ? "SENT" : "FAILED", subject: result?.subject || template.subject,
      message: result?.message || "", errorMessage, providerMessageId: result?.providerMessageId || "",
      sentAt: result ? new Date() : null,
    }).catch((error) => console.error("Failed to record notification:", error.message));
    return result ? { status: "SENT" } : { status: "FAILED", reason: errorMessage };
  } catch (error) {
    console.error(`Notification ${event} failed:`, error.message);
    return { status: "FAILED", reason: error.message };
  }
}

function orderVariables(order) {
  return {
    order_id: order.orderId || String(order._id),
    order_total: `₹${(Number(order.amount) || 0).toFixed(2)}`,
    tracking_number: order.trackingNumber || order.shipment?.trackingNumber || "",
    tracking_url: order.trackingUrl || "",
    refund_amount: order.refundAmount ? `₹${Number(order.refundAmount).toFixed(2)}` : "",
  };
}

function notifyOrder(event, order) {
  return notifyCustomer(event, {
    customerId: order.userid, email: order.deliveryAddress?.email || order.delivery_Address?.email,
    variables: orderVariables(order),
  });
}

module.exports = { notifyCustomer, notifyOrder, orderVariables, storefront };
