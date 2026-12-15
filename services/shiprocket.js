const randomUUID = require("node:crypto").randomUUID;
const Order = require("../models/Orders");
const Settings = require("../models/Settings");
const { deliveryPincode } = require("./checkoutShipping");

const base = "https://apiv2.shiprocket.in/v1/external";
const error = (status, message) => Object.assign(new Error(message), { status });
const pendingShipmentMs = 90000;

async function call(request, path, payload, token) {
  let response;
  try {
    response = await request(base + path, {
      method: payload ? "POST" : "GET",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) },
      ...(payload ? { body: JSON.stringify(payload) } : {}), signal: AbortSignal.timeout(8000),
    });
  } catch { throw error(502, "Shiprocket did not respond. Check the order in Shiprocket before retrying."); }
  if (!response.ok) throw error(502, "Shiprocket rejected this request. Check the order reference and settings in Shiprocket.");
  return response.json();
}

function prepareOrder(order, parcel, pickupLocation) {
  const { address, email, name, mobile, addressLine2 } = order.delivery_Address || {};
  const city = String(parcel.city || order.delivery_Address?.city || "").trim();
  const state = String(parcel.state || order.delivery_Address?.state || "").trim();
  const pincode = deliveryPincode({ address, pincode: parcel.pincode || order.delivery_Address?.pincode });
  const phone = String(mobile || "").replace(/\D/g, "").replace(/^91(?=\d{10}$)/, "");
  const dimensions = Object.fromEntries(["length", "breadth", "height", "weight"].map((key) => [key, Number(parcel[key])]));
  if (!name || !city || city.length > 30 || !state || !address || !email || !pincode || !/^\d{10}$/.test(phone)) {
    throw error(400, "Shiprocket requires a customer name, email, Indian phone, address, city, state and pincode.");
  }
  if (Object.entries(dimensions).some(([key, size]) => !Number.isFinite(size) || size <= (key === "weight" ? 0 : 0.5))) {
    throw error(400, "Enter the packed parcel dimensions in centimetres and the weight in kilograms.");
  }
  const orderItems = order.product.flatMap((item) => item.productdetails.map((detail) => ({
    name: item.productname || "Product", sku: item.sku || String(item.productid),
    units: detail.quantity, selling_price: detail.total > 0 ? Number((detail.total / detail.quantity).toFixed(2)) : detail.price,
  })));
  if (!orderItems.length) throw error(400, "This order has no items to ship.");
  return {
    order_id: "BEI-" + order._id, order_date: order.orderdate.toISOString().slice(0, 10), pickup_location: pickupLocation,
    billing_customer_name: name, billing_address: address, billing_address_2: addressLine2 || "",
    billing_city: city, billing_state: state, billing_pincode: Number(pincode), billing_country: "India",
    billing_phone: Number(phone), billing_email: email, shipping_is_billing: true, order_items: orderItems,
    payment_method: "Prepaid", sub_total: Math.max(0, Number((order.amount - (order.shippingCharge || 0)).toFixed(2))),
    shipping_charges: order.shippingCharge || 0, ...dimensions,
  };
}

async function createShiprocketShipment(orderId, parcel, actor, request = fetch) {
  const settings = await Settings.findOne({ settingsKey: "BEIGE" }).select("shipping").lean();
  const { shiprocketEmail, shiprocketPassword, pickupLocation } = settings?.shipping || {};
  if (!shiprocketEmail || !shiprocketPassword || !pickupLocation) {
    throw error(409, "Configure the Shiprocket API credentials and a pickup location in Shipping Settings.");
  }
  const now = new Date();
  const lease = randomUUID();
  const order = await Order.findOneAndUpdate({
    _id: orderId, orderStatus: "PACKED", paymentStatus: "PAID",
    $or: [{ shiprocketClaimedAt: null }, { shiprocketClaimedAt: { $lt: new Date(now - pendingShipmentMs) } }],
  }, { $set: { shiprocketClaimedAt: now, shiprocketClaim: lease } }, { new: true }).select("+shiprocketClaim");
  if (!order) throw error(409, "Pack the paid order before creating its shipment. A shipment may already be processing.");
  try {
    const payload = prepareOrder(order, parcel, pickupLocation);
    const login = await call(request, "/auth/login", { email: shiprocketEmail, password: shiprocketPassword });
    if (!login.token) throw error(502, "Shiprocket authentication failed.");
    let shipmentId = order.shiprocketShipmentId;
    if (!shipmentId) {
      let created;
      try {
        created = await call(request, "/orders/create/adhoc", payload, login.token);
      } catch (createError) {
        const query = new URLSearchParams({ filter_by: "channel_order_id", filter: payload.order_id });
        const recovered = await call(request, "/orders?" + query, null, login.token).catch(() => null);
        const matching = Array.isArray(recovered?.data)
          ? recovered.data.find((record) => String(record.channel_order_id) === payload.order_id) : null;
        if (!matching?.shipments?.id) throw createError;
        created = { order_id: matching.id, shipment_id: matching.shipments.id };
      }
      shipmentId = Number(created.shipment_id);
      if (!Number.isSafeInteger(shipmentId) || shipmentId <= 0) {
        throw error(502, "Shiprocket did not return a shipment ID. Check the order in Shiprocket.");
      }
      await Order.updateOne({ _id: orderId, shiprocketClaim: lease }, { $set: {
        shiprocketShipmentId: shipmentId, shiprocketOrderId: Number(created.order_id) || undefined,
      } });
    }
    const result = await call(request, "/courier/assign/awb", { shipment_id: shipmentId }, login.token).catch(() => null);
    let data = result?.response?.data;
    if (!data?.awb_code) {
      const recovered = await call(request, `/shipments/${shipmentId}`, null, login.token).catch(() => null);
      if (recovered?.data?.awb) data = { awb_code: recovered.data.awb, courier_name: recovered.data.courier };
    }
    if (!data?.awb_code) throw error(502, "Shiprocket created the shipment but could not assign a courier or AWB. Retry once service is available.");
    const trackingNumber = String(data.awb_code);
    const courierName = String(data.courier_name || "Shiprocket");
    const trackingUrl = "https://shiprocket.co/tracking/" + encodeURIComponent(trackingNumber);
    const shippedAt = new Date();
    const updated = await Order.findOneAndUpdate({
      _id: orderId, orderStatus: "PACKED", shiprocketClaim: lease,
    }, { $set: {
      shipment: { shipmentId: String(shipmentId), trackingNumber, courierName, trackingUrl, shippedAt },
      courierName, trackingNumber, trackingUrl, shippedAt, orderStatus: "SHIPPED", productStatus: "SHIPPED", deliveryStatus: "SHIPPED",
    }, $push: { statusHistory: { status: "SHIPPED", comment: `Shiprocket assigned AWB ${trackingNumber}`, changedBy: actor, changedAt: shippedAt } } },
    { new: true });
    if (!updated) throw error(409, "The order changed after Shiprocket assigned the AWB. Reconcile the shipment using the order reference.");
    return updated;
  } finally {
    await Order.updateOne({ _id: orderId, shiprocketClaim: lease }, { $unset: { shiprocketClaim: "", shiprocketClaimedAt: "" } });
  }
}

module.exports = { createShiprocketShipment, pendingShipmentMs };
