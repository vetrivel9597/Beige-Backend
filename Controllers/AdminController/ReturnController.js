const mongoose = require("mongoose");
const axios = require("axios");
const Razorpay = require("razorpay");
const ReturnModel = require("../../models/ReturnModel");
const Orders = require("../../models/Orders");
const Warehouse = require("../../models/Warehouse");
const { changeStoreCredit } = require("../../services/storeCredit");
const { createAuditLog } = require("../../services/auditLogService");
const { notifyOrder } = require("../../services/customerNotify");
const { restockReturn } = require("../../services/orderStock");
const PaymentDetail = require("../../models/payment-details"); 

// was missing: used by scheduleReturnPickup
// ---------------------------------------------------------------
// 1) ADD AT THE TOP OF returnAdmin.controller.js
//    (skip the Razorpay instance if you already have one in your project)
// ---------------------------------------------------------------

const razorpay = new Razorpay({
  key_id: process.env.RAZORPAY_KEY_ID,
  key_secret: process.env.RAZORPAY_KEY_SECRET,
});

// Razorpay payment ids always start with "pay_".
// Adjust the field names to match your PaymentDetail / Order schema.

const getRazorpayPaymentId = (...sources) => {
  for (const source of sources) {
    const id =
      source?.razorpay_payment_id ||
      source?.razorpayPaymentId ||
      source?.paymentId ||
      source?.payment_id;

    if (id && String(id).startsWith("pay_")) return String(id);
  }

  return null;
};

// Razorpay refund status -> your refund.status
const mapRefundStatus = (status) =>
  status === "processed" ? "SUCCESS" : status === "failed" ? "FAILED" : "PROCESSING";

const gatewayErrorMessage = (err) =>
  err?.error?.description || err?.message || "Razorpay refund failed";

// ---------------------------------------------------------------
// 2) REPLACE exports.issueReturnRefund WITH THIS
// ---------------------------------------------------------------




const sendError = (res, statusCode, message) =>
  res.status(statusCode).json({ status: false, message });

const sendSuccess = (res, message, data, code = 200) =>
  res.status(code).json({ status: true, message, data });

const isValidId = (id) => mongoose.Types.ObjectId.isValid(id);

const getAdminId = (req) =>
  req.admin?._id || req.admin?.id || req.user?._id || req.user?.id || null;

const round2 = (n) => Math.round(Number(n) * 100) / 100;

// timeline fields must match the schema: status, message, changedBy, changedAt
const addTimeline = (returnDoc, status, message, changedBy = null) => {
  if (!Array.isArray(returnDoc.timeline)) {
    returnDoc.timeline = [];
  }

  returnDoc.timeline.push({
    status,
    message,
    changedBy,
    changedAt: new Date(),
  });
};

const getTotalReturnAmount = (returnDoc) =>
  round2(
    (returnDoc.items || []).reduce(
      (total, item) => total + Number(item.returnAmount || 0),
      0
    )
  );

const getReturnById = async (id) => {
  if (!isValidId(id)) return null;

  return ReturnModel.findById(id);
};

// Shapes the document into what the ViewReturns screen reads
const shapeReturn = (doc) => {
  const r = doc.toObject ? doc.toObject() : doc;

  return {
    ...r,
    returnAmount: getTotalReturnAmount(r),

    // hidden until a refund has actually been started
    refund:
      r.refund && r.refund.status !== "NOT_INITIATED"
        ? { ...r.refund, refundAmount: r.refund.amount }
        : null,

    // the screen reads inspection.{condition, conditionNotes, restocked}
    inspection: r.received?.receivedAt
      ? {
          condition: r.received.condition,
          conditionNotes: r.received.conditionNotes,
          restocked: !!r.received.restock,
        }
      : null,

    // hidden until a pickup exists
    pickup: r.pickup?.pickupDate ? r.pickup : null,
  };
};

// Atomic status change: only succeeds when the return is in the expected status
const transition = ({ id, from, status, message, adminId, set = {} }) =>
  ReturnModel.findOneAndUpdate(
    { _id: id, status: from },
    {
      $set: { ...set, status },
      $push: {
        timeline: {
          status,
          message,
          changedBy: adminId,
          changedAt: new Date(),
        },
      },
    },
    { new: true, runValidators: true }
  );

const handleNotTransitioned = async (res, id, expected) => {
  const exists = await ReturnModel.exists({ _id: id });

  if (!exists) return sendError(res, 404, "Return request not found");

  return sendError(
    res,
    409,
    `Return must be in ${expected} status for this action`
  );
};

// ===============================================================
// GET /get-returns
// ===============================================================

exports.getReturns = async (req, res) => {
  try {
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 10, 1), 100);
    const skip = (page - 1) * limit;

    const { search, status, startDate, endDate } = req.query;

    const filter = {};

    if (status) {
      filter.status = status.toUpperCase();
    }

    if (startDate || endDate) {
      filter.createdAt = {};

      if (startDate) {
        const fromDate = new Date(`${startDate}T00:00:00.000Z`);

        if (Number.isNaN(fromDate.getTime())) {
          return sendError(res, 400, "Invalid start date");
        }

        filter.createdAt.$gte = fromDate;
      }

      if (endDate) {
        const toDate = new Date(`${endDate}T23:59:59.999Z`);

        if (Number.isNaN(toDate.getTime())) {
          return sendError(res, 400, "Invalid end date");
        }

        filter.createdAt.$lte = toDate;
      }
    }

    if (search && search.trim()) {
      const searchRegex = new RegExp(
        search.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
        "i"
      );

      filter.$or = [
        { returnId: searchRegex },
        { orderNumber: searchRegex },
        { reason: searchRegex },
        { description: searchRegex },
      ];
    }

    // Totals per status ignore the status filter, so they stay the same on every page.
    const { status: _status, ...summaryFilter } = filter;

    const [returns, totalRecords, statusCounts] = await Promise.all([
      ReturnModel.find(filter)
        .populate("userid", "username name lastname firstname email mobile")
        .populate("orderId", "orderId invoiceId orderStatus paymentStatus")
        .populate("items.productId", "productname productimages")
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),

      ReturnModel.countDocuments(filter),

      ReturnModel.aggregate([{ $match: summaryFilter }, { $group: { _id: "$status", count: { $sum: 1 } } }]),
    ]);

    return sendSuccess(res, "Returns fetched successfully", {
      returns: returns.map(shapeReturn),
      summary: {
        total: statusCounts.reduce((sum, { count }) => sum + count, 0),
        byStatus: Object.fromEntries(statusCounts.map(({ _id, count }) => [_id, count])),
      },
      pagination: {
        page,
        limit,
        total: totalRecords,
        totalPages: Math.ceil(totalRecords / limit),
      },
    });
  } catch (error) {
    console.error("getReturns error:", error);

    return sendError(res, 500, error.message || "Failed to fetch returns");
  }
};

// ===============================================================
// GET /get-return/:id
// ===============================================================

exports.getReturn = async (req, res) => {
  try {
    if (!isValidId(req.params.id)) {
      return sendError(res, 400, "Invalid return id");
    }

    const returnDoc = await ReturnModel.findById(req.params.id)
      .populate("userid", "username name lastname firstname email mobile")
      .populate("orderId")
      .populate("items.productId", "productname productimages")
      .populate("received.warehouseId", "name code");

    if (!returnDoc) {
      return sendError(res, 404, "Return request not found");
    }

    return sendSuccess(res, "Return details fetched successfully", {
      return: shapeReturn(returnDoc),
    });
  } catch (error) {
    console.error("getReturn error:", error);

    return sendError(res, 500, error.message || "Failed to fetch return details");
  }
};

// ===============================================================
// PUT /approve-return/:id        REQUESTED -> APPROVED
// ===============================================================

exports.approveReturn = async (req, res) => {
  try {
    const returnDoc = await getReturnById(req.params.id);

    if (!returnDoc) {
      return sendError(res, 404, "Return request not found");
    }

    if (returnDoc.status !== "REQUESTED") {
      return sendError(
        res,
        400,
        `Cannot approve a return with status ${returnDoc.status}`
      );
    }

    returnDoc.status = "APPROVED";

    addTimeline(
      returnDoc,
      "APPROVED",
      "Return request approved by admin",
      getAdminId(req)
    );

    await returnDoc.save();

    return sendSuccess(res, "Return approved successfully", {
      return: shapeReturn(returnDoc),
    });
  } catch (error) {
    console.error("approveReturn error:", error);

    return sendError(res, 500, error.message || "Failed to approve return");
  }
};

// ===============================================================
// PUT /reject-return/:id         REQUESTED | APPROVED -> REJECTED
// ===============================================================

exports.rejectReturn = async (req, res) => {
  try {
    const { rejectionReason } = req.body;

    if (!rejectionReason || !rejectionReason.trim()) {
      return sendError(res, 400, "Rejection reason is required");
    }

    const returnDoc = await getReturnById(req.params.id);

    if (!returnDoc) {
      return sendError(res, 404, "Return request not found");
    }

    if (!["REQUESTED", "APPROVED"].includes(returnDoc.status)) {
      return sendError(
        res,
        400,
        `Cannot reject a return with status ${returnDoc.status}`
      );
    }

    returnDoc.status = "REJECTED";
    returnDoc.rejectionReason = rejectionReason.trim();

    addTimeline(
      returnDoc,
      "REJECTED",
      `Return rejected: ${rejectionReason.trim()}`,
      getAdminId(req)
    );

    await returnDoc.save();

    return sendSuccess(res, "Return rejected successfully", {
      return: shapeReturn(returnDoc),
    });
  } catch (error) {
    console.error("rejectReturn error:", error);

    return sendError(res, 500, error.message || "Failed to reject return");
  }
};

// ===============================================================
// SHIPROCKET API
// ===============================================================

const SHIPROCKET_URL = "https://apiv2.shiprocket.in/v1/external";

// token is valid for about 10 days, so it is cached in memory
let cachedToken = { value: null, expiresAt: 0 };

const getShiprocketToken = async () => {
  if (cachedToken.value && Date.now() < cachedToken.expiresAt) {
    return cachedToken.value;
  }

  const { data } = await axios.post(`${SHIPROCKET_URL}/auth/login`, {
    email: process.env.SHIPROCKET_EMAIL, // API user email (not your panel login)
    password: process.env.SHIPROCKET_PASSWORD,
  });

  if (!data?.token) {
    throw new Error("Shiprocket: login failed, no token returned");
  }

  cachedToken = {
    value: data.token,
    expiresAt: Date.now() + 9 * 24 * 60 * 60 * 1000,
  };

  return cachedToken.value;
};

const shiprocketRequest = async (method, path, data, canRetry = true) => {
  try {
    const token = await getShiprocketToken();

    const response = await axios({
      method,
      url: `${SHIPROCKET_URL}${path}`,
      data,
      timeout: 20000,
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
    });

    return response.data;
  } catch (err) {
    // expired token: clear the cache and try once more
    if (err.response?.status === 401 && canRetry) {
      cachedToken = { value: null, expiresAt: 0 };
      return shiprocketRequest(method, path, data, false);
    }

    const body = err.response?.data;

    const message =
      body?.message ||
      (body?.errors ? JSON.stringify(body.errors) : "") ||
      err.message;

    throw new Error(`Shiprocket: ${message}`);
  }
};

// step 1: create the return order -> { orderId, shipmentId }
const createReturnOrder = async (payload) => {
  const data = await shiprocketRequest("POST", "/orders/create/return", payload);

  if (!data?.shipment_id) {
    throw new Error(
      `Shiprocket: return order was not created (${data?.message || "no shipment id"})`
    );
  }

  return { orderId: data.order_id, shipmentId: data.shipment_id };
};

// step 2: assign courier + AWB -> { awbCode, courierName }
const assignReturnAwb = async (shipmentId, courierId) => {
  const data = await shiprocketRequest("POST", "/courier/assign/awb", {
    shipment_id: shipmentId,
    is_return: 1,
    ...(courierId ? { courier_id: courierId } : {}),
  });

  const awb = data?.response?.data;

  if (!awb?.awb_code) {
    throw new Error(
      `Shiprocket: AWB was not assigned (${
        data?.message || awb?.error_message || "no AWB returned"
      })`
    );
  }

  return {
    awbCode: String(awb.awb_code),
    courierName: awb.courier_name || "",
  };
};

// step 3: request the pickup -> { pickupScheduledDate, tokenNumber }
const generatePickup = async (shipmentId, pickupDate) => {
  const data = await shiprocketRequest("POST", "/courier/generate/pickup", {
    shipment_id: [shipmentId],
    ...(pickupDate ? { pickup_date: [pickupDate] } : {}), // "YYYY-MM-DD"
  });

  const info = data?.response || {};

  if (data?.pickup_status === 0 && !info.pickup_scheduled_date) {
    throw new Error(
      `Shiprocket: pickup was not scheduled (${data?.message || info.data || "unknown error"})`
    );
  }

  return {
    pickupScheduledDate: info.pickup_scheduled_date || null,
    tokenNumber: info.pickup_token_number || "",
  };
};

const getTrackingUrl = (awbCode) => `https://shiprocket.co/tracking/${awbCode}`;

const splitName = (fullName = "") => {
  const parts = String(fullName).trim().split(/\s+/);

  return { first: parts[0] || "Customer", last: parts.slice(1).join(" ") };
};

const toPhone = (value) => String(value || "").replace(/\D/g, "").slice(-10);

// Your order stores one address string, so city / state / pincode are read
// from it when the separate fields are empty. Expects "street, city, state, 600040".
// Saving city, state and pincode separately at checkout is safer.
const buildPickupAddress = (addr = {}) => {
  const text = String(addr.address || "").trim();

  const pincode = addr.pincode || (text.match(/\b\d{6}\b/) || [])[0] || "";

  const parts = text
    .split(",")
    .map((p) => p.trim())
    .filter((p) => p && p !== pincode);

  const hasStructured = addr.city && addr.state && addr.pincode;

  return {
    street: hasStructured ? text : parts.slice(0, -2).join(", ") || text,
    city: addr.city || parts[parts.length - 2] || "",
    state: addr.state || parts[parts.length - 1] || "",
    pincode,
  };
};

const buildShiprocketReturnPayload = (ret, order) => {
  const customer = order.delivery_Address || {};
  const address = buildPickupAddress(customer);
  const name = splitName(customer.name);

  const subTotal = getTotalReturnAmount(ret);

  return {
    order_id: ret.returnId, // must be unique in Shiprocket
    order_date: new Date().toISOString().slice(0, 16).replace("T", " "),
    channel_id: "",

    // where the courier collects from (the customer)
    pickup_customer_name: name.first,
    pickup_last_name: name.last,
    company_name: "",
    pickup_address: address.street,
    pickup_address_2: "",
    pickup_city: address.city,
    pickup_state: address.state,
    pickup_country: "India",
    pickup_pincode: Number(address.pincode),
    pickup_email: customer.email || "",
    pickup_phone: toPhone(customer.mobile),
    pickup_isd_code: "91",

    // where the parcel is delivered (your warehouse)
    shipping_customer_name: process.env.SHIPROCKET_RETURN_NAME,
    shipping_last_name: "",
    shipping_address: process.env.SHIPROCKET_RETURN_ADDRESS,
    shipping_address_2: "",
    shipping_city: process.env.SHIPROCKET_RETURN_CITY,
    shipping_state: process.env.SHIPROCKET_RETURN_STATE,
    shipping_country: "India",
    shipping_pincode: Number(process.env.SHIPROCKET_RETURN_PINCODE),
    shipping_email: process.env.SHIPROCKET_RETURN_EMAIL,
    shipping_phone: toPhone(process.env.SHIPROCKET_RETURN_PHONE),
    shipping_isd_code: "91",

    order_items: (ret.items || []).map((item) => ({
      name: item.productName,
      sku: String(item.productId), // sku is empty in your orders, so product id is used
      units: item.quantity,
      selling_price: item.unitPrice,
      discount: "",
      hsn: "",
      qc_enable: false,
    })),

    payment_method: "PREPAID",
    total_discount: "0",
    sub_total: subTotal,

    length: Number(process.env.SHIPROCKET_DEFAULT_LENGTH || 10),
    breadth: Number(process.env.SHIPROCKET_DEFAULT_BREADTH || 10),
    height: Number(process.env.SHIPROCKET_DEFAULT_HEIGHT || 10),
    weight: Number(process.env.SHIPROCKET_DEFAULT_WEIGHT || 0.5),
  };
};

// ===============================================================
// POST /schedule-return-pickup/:id        APPROVED -> PICKUP_SCHEDULED
// courierName "Shiprocket" (default) -> created through the Shiprocket API
// any other courier                  -> saved manually
// ===============================================================

exports.scheduleReturnPickup = async (req, res) => {
  try {
    const { id } = req.params;

    const courierName = String(req.body?.courierName || "Shiprocket").trim();
    const trackingNumber = String(req.body?.trackingNumber || "").trim();
    const trackingUrl = String(req.body?.trackingUrl || "").trim();
    const notes = String(req.body?.notes || "").trim();
    const requestedDate = String(req.body?.pickupDate || "").trim(); // YYYY-MM-DD
    const courierId = req.body?.courierId; // optional Shiprocket courier id

    if (!isValidId(id)) return sendError(res, 400, "Invalid return id");

    const ret = await ReturnModel.findById(id);

    if (!ret) return sendError(res, 404, "Return request not found");

    if (ret.status !== "APPROVED") {
      return sendError(res, 409, "Return must be in APPROVED status for this action");
    }

    // ---------- manual courier ----------
    if (courierName.toLowerCase() !== "shiprocket") {
      const pickupDate = new Date(requestedDate);

      if (Number.isNaN(pickupDate.getTime())) {
        return sendError(res, 400, "A valid pickup date is required");
      }

      const updated = await transition({
        id,
        from: "APPROVED",
        status: "PICKUP_SCHEDULED",
        message: `Pickup scheduled with ${courierName}`,
        adminId: getAdminId(req),
        set: {
          "pickup.courierName": courierName,
          "pickup.pickupDate": pickupDate,
          "pickup.trackingNumber": trackingNumber,
          "pickup.trackingUrl": trackingUrl,
          "pickup.notes": notes,
        },
      });

      if (!updated) return handleNotTransitioned(res, id, "APPROVED");

      return sendSuccess(res, "Return pickup scheduled successfully", {
        return: shapeReturn(updated),
      });
    }

    // ---------- Shiprocket ----------
    const order = await Orders.findById(ret.orderId)
      .select("delivery_Address orderId")
      .lean();

    if (!order) return sendError(res, 404, "Order not found");

    const payload = buildShiprocketReturnPayload(ret, order);

    if (!payload.pickup_pincode || !payload.pickup_city || !payload.pickup_state) {
      return sendError(
        res,
        400,
        "Customer address needs a city, state and 6 digit pincode for Shiprocket pickup"
      );
    }

    if (payload.pickup_phone.length !== 10) {
      return sendError(
        res,
        400,
        "Customer mobile number must be 10 digits for Shiprocket pickup"
      );
    }

    let shipmentId = ret.pickup?.shiprocketShipmentId;
    let awbCode = ret.pickup?.trackingNumber;
    let assignedCourier = ret.pickup?.courierName;

    // step 1: create the return order (skipped when retrying after a later failure)
    if (!shipmentId) {
      const created = await createReturnOrder(payload);

      shipmentId = created.shipmentId;

      await ReturnModel.updateOne(
        { _id: id },
        {
          $set: {
            "pickup.shiprocketOrderId": String(created.orderId),
            "pickup.shiprocketShipmentId": String(created.shipmentId),
          },
        }
      );
    }

    // step 2: assign courier and AWB (this is the Tracking Number)
    if (!awbCode) {
      const awb = await assignReturnAwb(shipmentId, courierId);

      awbCode = awb.awbCode;
      assignedCourier = awb.courierName;

      await ReturnModel.updateOne(
        { _id: id },
        {
          $set: {
            "pickup.trackingNumber": awbCode,
            "pickup.courierName": assignedCourier || "Shiprocket",
          },
        }
      );
    }

    // step 3: request the pickup (this returns the Pickup Date)
    const pickup = await generatePickup(shipmentId, requestedDate || undefined);

    const scheduled = pickup.pickupScheduledDate
      ? new Date(String(pickup.pickupScheduledDate).replace(" ", "T"))
      : new Date(requestedDate);

    const updated = await transition({
      id,
      from: "APPROVED",
      status: "PICKUP_SCHEDULED",
      message: `Pickup scheduled via Shiprocket${
        assignedCourier ? ` (${assignedCourier})` : ""
      }, AWB ${awbCode}`,
      adminId: getAdminId(req),
      set: {
        "pickup.courierName": assignedCourier
          ? `${assignedCourier} (Shiprocket)`
          : "Shiprocket",
        "pickup.pickupDate": Number.isNaN(scheduled.getTime()) ? new Date() : scheduled,
        "pickup.trackingNumber": awbCode,
        "pickup.trackingUrl": getTrackingUrl(awbCode),
        "pickup.notes": notes || pickup.tokenNumber,
      },
    });

    if (!updated) return handleNotTransitioned(res, id, "APPROVED");

    return sendSuccess(res, "Return pickup scheduled with Shiprocket", {
      return: shapeReturn(updated),
    });
  } catch (error) {
    console.error("scheduleReturnPickup error:", error);

    const isGatewayError = String(error.message).startsWith("Shiprocket:");

    return sendError(res, isGatewayError ? 502 : 500, error.message);
  }
};

// ===============================================================
// PUT /receive-return/:id        PICKUP_SCHEDULED -> RECEIVED
// ===============================================================

// screen value -> value allowed by the schema enum
const CONDITION_MAP = {
  GOOD: "UNOPENED",
  DAMAGED: "DAMAGED",
  OPENED: "OPENED",
  DEFECTIVE: "DEFECTIVE",
};

exports.listRestockWarehouses = async (req, res, next) => {
  try {
    const warehouses = await Warehouse.find({ status: "ACTIVE" })
      .select("warehouseName warehouseCode").sort({ warehouseName: 1 }).lean();
    return sendSuccess(res, "Restock warehouses retrieved", warehouses);
  } catch (error) { return next(error); }
};

exports.receiveReturn = async (req, res) => {
  try {
    const { condition, conditionNotes, restock, warehouseId } = req.body || {};

    const mappedCondition = CONDITION_MAP[condition];

    if (!mappedCondition) {
      return sendError(
        res,
        400,
        "Valid product condition is required (GOOD, DAMAGED, OPENED or DEFECTIVE)"
      );
    }

    if (!isValidId(req.params.id)) {
      return sendError(res, 404, "Return request not found");
    }

    const shouldRestock = restock === true || restock === "true";

    if (shouldRestock && condition !== "GOOD") {
      return sendError(res, 400, "Only products in GOOD condition can be restocked");
    }

    if (shouldRestock && !warehouseId) {
      return sendError(res, 400, "Warehouse is required for restocking");
    }

    if (shouldRestock && !isValidId(warehouseId)) {
      return sendError(res, 400, "Invalid warehouse ID");
    }

    const outcome = await mongoose.connection.transaction(async (session) => {
      const returnDoc = await ReturnModel.findById(req.params.id).session(session);
      if (!returnDoc) return { code: 404, message: "Return request not found" };
      if (returnDoc.status !== "PICKUP_SCHEDULED") {
        return { code: 400, message: "Only scheduled returns can be marked as received" };
      }
      if (shouldRestock) {
        const order = await Orders.findById(returnDoc.orderId).session(session);
        await restockReturn(order, returnDoc.items, warehouseId, returnDoc.returnId, getAdminId(req), session);
      }
      returnDoc.received = {
        receivedAt: new Date(),
        condition: mappedCondition,
        conditionNotes: typeof conditionNotes === "string" ? conditionNotes.trim() : "",
        restock: shouldRestock,
        warehouseId: shouldRestock ? warehouseId : null,
      };
      for (const item of returnDoc.items) {
        item.condition = mappedCondition;
        item.isOpened = condition !== "GOOD";
        item.restocked = shouldRestock;
        item.restockedQuantity = shouldRestock ? item.quantity : 0;
      }
      returnDoc.status = "RECEIVED";
      addTimeline(returnDoc, "RECEIVED", `Returned product received. Condition: ${mappedCondition}`, getAdminId(req));
      await returnDoc.save({ session });
      return { returnDoc };
    });
    if (outcome.code) return sendError(res, outcome.code, outcome.message);

    return sendSuccess(res, "Return received successfully", {
      return: shapeReturn(outcome.returnDoc),
    });
  } catch (error) {
    if (error.status === 409) return sendError(res, 409, error.message);
    console.error("receiveReturn error:", error);

    return sendError(res, 500, "Failed to receive return");
  }
};

// ===============================================================
// POST /issue-return-refund/:id        RECEIVED -> refund
// ===============================================================

// A write to the order serializes refund claims for different returns against the same order.
async function claimReturnRefund(returnDoc, refund, session) {
  const order = await Orders.findOneAndUpdate({ _id: returnDoc.orderId, userid: returnDoc.userid },
    { $inc: { returnRefundRevision: 1 } }, { session, new: true });
  if (!order) throw Object.assign(new Error("Order not found"), { status: 404 });
  if (refund.refundMethod === "STORE_CREDIT" && order.paymentStatus !== "PAID") {
    throw Object.assign(new Error("The order must be paid before issuing store credit."), { status: 409 });
  }
  const booked = await ReturnModel.find({
    orderId: order._id, _id: { $ne: returnDoc._id },
    "refund.status": { $in: ["PROCESSING", "SUCCESS"] },
  }).select("refund.amount").session(session).lean();
  const remaining = Math.round(order.amount * 100) -
    booked.reduce((sum, item) => sum + Math.round((item.refund.amount || 0) * 100), 0);
  if (Math.round(refund.amount * 100) > remaining) {
    throw Object.assign(new Error(`Remaining refundable order balance is ₹${(Math.max(0, remaining) / 100).toFixed(2)}.`), { status: 409 });
  }
  const claimed = await ReturnModel.findOneAndUpdate({
    _id: returnDoc._id, status: "RECEIVED", "refund.status": { $nin: ["PROCESSING", "SUCCESS"] },
  }, { $set: { refund: { ...refund, status: "PROCESSING" } } }, { session, new: true });
  if (!claimed) throw Object.assign(new Error("A refund has already been initiated for this return."), { status: 409 });
  return { claimed, order };
}

exports.issueReturnRefund = async (req, res) => {
  try {
    const { refundType, refundMethod, refundAmount, reason } = req.body;

    if (!["FULL", "PARTIAL"].includes(refundType)) {
      return sendError(res, 400, "Invalid refund type");
    }

    if (!["GATEWAY", "STORE_CREDIT"].includes(refundMethod)) {
      return sendError(res, 400, "Invalid refund method");
    }

    if (typeof reason !== "string" || !reason.trim() || reason.length > 1000) {
      return sendError(res, 400, "Refund reason is required");
    }

    const requestedAmount = round2(refundAmount);

    if (!Number.isFinite(requestedAmount) || requestedAmount <= 0) {
      return sendError(res, 400, "Enter a valid refund amount");
    }

    const returnDoc = await getReturnById(req.params.id);

    if (!returnDoc) {
      return sendError(res, 404, "Return request not found");
    }

    if (returnDoc.status !== "RECEIVED") {
      return sendError(
        res,
        400,
        "Product must be received before processing a refund"
      );
    }

    if (["PROCESSING", "SUCCESS"].includes(returnDoc.refund?.status)) {
      return sendError(
        res,
        400,
        "A refund has already been initiated for this return"
      );
    }

    const maximumAmount = getTotalReturnAmount(returnDoc);

    if (requestedAmount > maximumAmount) {
      return sendError(
        res,
        400,
        `Refund cannot exceed ₹${maximumAmount.toFixed(2)}`
      );
    }

    if (refundType === "FULL" && Math.abs(requestedAmount - maximumAmount) > 0.01) {
      return sendError(
        res,
        400,
        "Full refund amount must match the return amount"
      );
    }

    const refund = { refundType, refundMethod, amount: requestedAmount, reason: reason.trim() };
    if (refundMethod === "STORE_CREDIT") {
      const { claimed, order } = await mongoose.connection.transaction(async (session) => {
        const result = await claimReturnRefund(returnDoc, refund, session);
        await changeStoreCredit({
          key: `return:${returnDoc._id}`, userId: returnDoc.userid, orderId: result.order._id,
          returnId: returnDoc._id, type: "RETURN_REFUND", amountPaise: Math.round(requestedAmount * 100),
        }, session);
        result.claimed.refund.status = "SUCCESS";
        result.claimed.refund.processedAt = new Date();
        result.claimed.status = "REFUNDED";
        addTimeline(result.claimed, "REFUNDED", `₹${requestedAmount.toFixed(2)} issued as store credit`, getAdminId(req));
        await result.claimed.save({ session });
        await Orders.updateOne({ _id: result.order._id }, { $inc: { refundAmount: requestedAmount } }, { session });
        return result;
      });
      const audit = await createAuditLog({ req, action: "REFUND", module: "RETURNS", targetId: claimed._id,
        description: "Issued a return refund as store credit", before: returnDoc.toObject().refund,
        after: claimed.toObject().refund });
      notifyOrder("REFUND_ISSUED", { ...order.toObject(), refundAmount: requestedAmount }).catch(() => {});
      return sendSuccess(res, "Refund issued as store credit", { return: shapeReturn(claimed), auditRecorded: audit.status });
    }

    // ---------- find the Razorpay payment ----------
    const order = await Orders.findById(returnDoc.orderId)
      .select("paymentDetailId razorpay_payment_id paymentId")
      .lean();

    if (!order) return sendError(res, 404, "Order not found");

    const payment = order.paymentDetailId
      ? await PaymentDetail.findById(order.paymentDetailId).lean()
      : null;

    const paymentId = getRazorpayPaymentId(payment, order);

    if (!paymentId) {
      return sendError(
        res,
        400,
        "Razorpay payment id was not found for this order"
      );
    }

    await mongoose.connection.transaction((session) => claimReturnRefund(returnDoc, refund, session));

    // ---------- call Razorpay ----------
    try {
      const gatewayRefund = await razorpay.payments.refund(paymentId, {
        amount: Math.round(requestedAmount * 100), // paise
        speed: "normal",
        receipt: returnDoc.returnId,
        notes: {
          returnId: returnDoc.returnId,
          orderId: returnDoc.orderNumber || "",
          reason: reason.trim().slice(0, 200),
        },
      });

      const refundStatus = mapRefundStatus(gatewayRefund.status);

      if (refundStatus === "FAILED") {
        throw new Error("Razorpay marked the refund as failed");
      }

      const set = {
        "refund.gatewayRefundId": gatewayRefund.id,
        "refund.status": refundStatus,
      };

      if (refundStatus === "SUCCESS") {
        set["refund.processedAt"] = new Date();
        set.status = "REFUNDED";
      }

      const updated = await ReturnModel.findByIdAndUpdate(
        returnDoc._id,
        {
          $set: set,
          $push: {
            timeline: {
              status: refundStatus === "SUCCESS" ? "REFUNDED" : "REFUND_PROCESSING",
              message: `Refund of ₹${requestedAmount.toFixed(2)} ${
                refundStatus === "SUCCESS" ? "completed" : "initiated"
              } through Razorpay (${gatewayRefund.id})`,
              changedBy: getAdminId(req),
              changedAt: new Date(),
            },
          },
        },
        { new: true }
      );

      await Orders.updateOne(
        { _id: returnDoc.orderId },
        { $inc: { refundAmount: requestedAmount } }
      );

      return sendSuccess(
        res,
        refundStatus === "SUCCESS"
          ? "Refund processed successfully"
          : "Refund initiated. Razorpay is still processing it",
        { return: shapeReturn(updated) }
      );
    } catch (gatewayError) {
      // release the lock so the admin can try again
      await ReturnModel.findByIdAndUpdate(returnDoc._id, {
        $set: { "refund.status": "FAILED" },
        $push: {
          timeline: {
            status: "REFUND_FAILED",
            message: `Refund failed: ${gatewayErrorMessage(gatewayError)}`,
            changedBy: getAdminId(req),
            changedAt: new Date(),
          },
        },
      });

      return sendError(res, 502, gatewayErrorMessage(gatewayError));
    }
  } catch (error) {
    if (error.status) return sendError(res, error.status, error.message);
    console.error("issueReturnRefund error:", error);
    return sendError(res, 500, "Failed to process return refund");
  }
};

// ---------------------------------------------------------------
// 3) OPTIONAL BUT RECOMMENDED: finish refunds Razorpay left "pending"
//    POST /sync-return-refund/:id
//    Checks the refund with Razorpay and moves the return to REFUNDED
//    (or marks it FAILED so it can be retried).
// ---------------------------------------------------------------

exports.syncReturnRefund = async (req, res) => {
  try {
    const returnDoc = await getReturnById(req.params.id);

    if (!returnDoc) {
      return sendError(res, 404, "Return request not found");
    }

    const gatewayRefundId = returnDoc.refund?.gatewayRefundId;

    if (returnDoc.refund?.status !== "PROCESSING" || !gatewayRefundId) {
      return sendSuccess(res, "No pending refund to sync", {
        return: shapeReturn(returnDoc),
      });
    }

    const gatewayRefund = await razorpay.refunds.fetch(gatewayRefundId);
    const refundStatus = mapRefundStatus(gatewayRefund.status);

    if (refundStatus === "PROCESSING") {
      return sendSuccess(res, "Refund is still processing at Razorpay", {
        return: shapeReturn(returnDoc),
      });
    }

    const update =
      refundStatus === "SUCCESS"
        ? {
            $set: {
              "refund.status": "SUCCESS",
              "refund.processedAt": new Date(),
              status: "REFUNDED",
            },
            $push: {
              timeline: {
                status: "REFUNDED",
                message: `Refund confirmed by Razorpay (${gatewayRefundId})`,
                changedBy: getAdminId(req),
                changedAt: new Date(),
              },
            },
          }
        : {
            $set: { "refund.status": "FAILED" },
            $push: {
              timeline: {
                status: "REFUND_FAILED",
                message: `Razorpay reported the refund as failed (${gatewayRefundId})`,
                changedBy: getAdminId(req),
                changedAt: new Date(),
              },
            },
          };

    const updated = await ReturnModel.findByIdAndUpdate(returnDoc._id, update, {
      new: true,
    });

    if (refundStatus === "FAILED") {
      // the amount was added to the order when the refund started
      await Orders.updateOne(
        { _id: returnDoc.orderId },
        { $inc: { refundAmount: -Number(returnDoc.refund.amount || 0) } }
      );
    }

    return sendSuccess(
      res,
      refundStatus === "SUCCESS"
        ? "Refund confirmed and return marked as refunded"
        : "Refund failed at Razorpay. You can try again",
      { return: shapeReturn(updated) }
    );
  } catch (error) {
    console.error("syncReturnRefund error:", error);

    return sendError(res, 500, gatewayErrorMessage(error));
  }
};
