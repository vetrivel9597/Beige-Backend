const mongoose = require("mongoose");
const nodemailer = require("nodemailer");
const CouponModel = require("../../models/Coupon");
const CouponUsageModel = require("../../models/CouponUsage");
const OfferModel = require("../../models/Offer");
const AbandonedCartModel = require("../../models/AbandonedCart");
const ReferralModel = require("../../models/Referral");
const ReferralSettingsModel = require("../../models/RefferalSetting");
const ProductModel = require("../../models/Product");
const CategoryModel = require("../../models/Category");
const UserModel = require("../../models/User");
const CartModel = require("../../models/Cart");


const isValidObjectId = (id) =>
  mongoose.Types.ObjectId.isValid(id);

const fail = (res, code, message) =>
  res.status(code).json({
    status: false,
    message,
  });

const toNumber = (value) =>
  value === "" || value === null || value === undefined
    ? undefined
    : Number(value);

const escapeRegex = (value) =>
  String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const isValidDateString = (value) =>
  /^\d{4}-\d{2}-\d{2}$/.test(String(value || "")) &&
  !Number.isNaN(new Date(`${value}T00:00:00.000Z`).getTime());


const startOfDay = (value) => new Date(`${value}T00:00:00.000Z`);
const endOfDay = (value) => new Date(`${value}T23:59:59.999Z`);

const parseIds = (value) => {
  if (Array.isArray(value)) return [...new Set(value.map(String))];

  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? [...new Set(parsed.map(String))] : null;
    } catch (error) {
      return null;
    }
  }

  return [];
};

const validateIds = async (Model, ids, label) => {
  if (ids === null) {
    return { valid: false, message: `Invalid ${label} data` };
  }

  if (ids.some((id) => !isValidObjectId(id))) {
    return { valid: false, message: `Invalid ${label} ID` };
  }

  if (ids.length) {
    const count = await Model.countDocuments({ _id: { $in: ids } });

    if (count !== ids.length) {
      return { valid: false, message: `One or more selected ${label}s are invalid` };
    }
  }

  return { valid: true, ids };
};

const getValidityStatus = (item) => {
  if (!item.isActive) return "INACTIVE";

  const now = Date.now();

  if (item.validTo && new Date(item.validTo).getTime() < now) return "EXPIRED";
  if (item.validFrom && new Date(item.validFrom).getTime() > now) return "SCHEDULED";

  return "ACTIVE";
};


const COUPON_TYPES = ["PERCENTAGE", "FLAT", "FREE_SHIPPING", "BUY_X_GET_Y"];

const validateCouponBody = async (body) => {
  const code = String(body.code || "").trim().toUpperCase();

  if (!code) {
    return { valid: false, message: "Coupon code is required" };
  }

  if (/\s/.test(code)) {
    return { valid: false, message: "Coupon code cannot contain spaces" };
  }

  if (!COUPON_TYPES.includes(body.type)) {
    return { valid: false, message: "Invalid coupon type" };
  }


  const payload = {
    code,
    type: body.type,
    value: undefined,
    buyQty: undefined,
    getQty: undefined,
    maxDiscount: undefined,
  };

  if (body.type === "PERCENTAGE" || body.type === "FLAT") {
    const value = toNumber(body.value);

    if (!value || Number.isNaN(value) || value <= 0) {
      return { valid: false, message: "Please enter a valid discount value" };
    }

    if (body.type === "PERCENTAGE" && value > 100) {
      return { valid: false, message: "Percentage cannot be more than 100" };
    }

    payload.value = value;
  }

  if (body.type === "PERCENTAGE") {
    const maxDiscount = toNumber(body.maxDiscount);

    if (maxDiscount !== undefined && (Number.isNaN(maxDiscount) || maxDiscount < 0)) {
      return { valid: false, message: "Max discount must be a positive number" };
    }

    payload.maxDiscount = maxDiscount || undefined;
  }

  if (body.type === "BUY_X_GET_Y") {
    const buyQty = toNumber(body.buyQty);
    const getQty = toNumber(body.getQty);

    if (
      !Number.isInteger(buyQty) || buyQty < 1 ||
      !Number.isInteger(getQty) || getQty < 1
    ) {
      return {
        valid: false,
        message: "Buy and get quantities must be whole numbers of at least 1",
      };
    }

    payload.buyQty = buyQty;
    payload.getQty = getQty;
  }

  if (!isValidDateString(body.validFrom) || !isValidDateString(body.validTo)) {
    return { valid: false, message: "Please provide valid start and end dates" };
  }

  if (body.validTo < body.validFrom) {
    return { valid: false, message: "Valid-to date cannot be before valid-from date" };
  }

  const minOrderValue = toNumber(body.minOrderValue);
  const totalUsageLimit = toNumber(body.totalUsageLimit);
  const perCustomerLimit = toNumber(body.perCustomerLimit);

  if (
    [minOrderValue, totalUsageLimit, perCustomerLimit].some(
      (item) => item !== undefined && (Number.isNaN(item) || item < 0)
    )
  ) {
    return { valid: false, message: "Order value and usage limits must be positive numbers" };
  }

  const products = await validateIds(
    ProductModel,
    parseIds(body.applicableProducts),
    "product"
  );

  if (!products.valid) return products;

  const categories = await validateIds(
    CategoryModel,
    parseIds(body.applicableCategories),
    "category"
  );

  if (!categories.valid) return categories;

  payload.validFrom = startOfDay(body.validFrom);
  payload.validTo = endOfDay(body.validTo);
  payload.minOrderValue = minOrderValue || 0;
  payload.totalUsageLimit = totalUsageLimit || undefined;
  payload.perCustomerLimit = perCustomerLimit || undefined;
  payload.applicableProducts = products.ids;
  payload.applicableCategories = categories.ids;
  payload.firstOrderOnly = Boolean(body.firstOrderOnly);
  payload.isActive = body.isActive !== false;

  return { valid: true, payload };
};


exports.getCoupons = async (req, res) => {
  try {
    const { search } = req.query;
    const filter = {};

    if (search?.trim()) {
      filter.code = new RegExp(escapeRegex(search.trim()), "i");
    }

    const coupons = await CouponModel.find(filter)
      .sort({ createdAt: -1 })
      .lean();

    return res.status(200).json({
      status: true,
      message: "Coupons fetched successfully",
      data: coupons,
    });
  } catch (error) {
    console.error("GET COUPONS ERROR:", error);

    return fail(res, 500, error.message || "Failed to fetch coupons");
  }
};

exports.getCouponById = async (req, res) => {
  try {
    const { id } = req.params;

    if (!isValidObjectId(id)) {
      return fail(res, 400, "Invalid coupon ID");
    }

    const coupon = await CouponModel.findById(id)
      .populate("applicableProducts", "name sku image price status")
      .populate("applicableCategories", "name")
      .lean();

    if (!coupon) {
      return fail(res, 404, "Coupon not found");
    }

    return res.status(200).json({
      status: true,
      message: "Coupon fetched successfully",
      data: coupon,
    });
  } catch (error) {
    console.error("GET COUPON ERROR:", error);

    return fail(res, 500, error.message || "Failed to fetch coupon");
  }
};

exports.createCoupon = async (req, res) => {
  try {
    const validation = await validateCouponBody(req.body);

    if (!validation.valid) {
      return fail(res, 400, validation.message);
    }

    const existingCoupon = await CouponModel.findOne({
      code: validation.payload.code,
    });

    if (existingCoupon) {
      return fail(res, 409, "Coupon code already exists");
    }

    const coupon = await CouponModel.create(validation.payload);

    return res.status(201).json({
      status: true,
      message: "Coupon created successfully",
      data: coupon,
    });
  } catch (error) {
    console.error("CREATE COUPON ERROR:", error);

    if (error.code === 11000) {
      return fail(res, 409, "Coupon code already exists");
    }

    return fail(res, 500, error.message || "Failed to create coupon");
  }
};

exports.updateCoupon = async (req, res) => {
  try {
    const { id } = req.params;

    if (!isValidObjectId(id)) {
      return fail(res, 400, "Invalid coupon ID");
    }

    const coupon = await CouponModel.findById(id);

    if (!coupon) {
      return fail(res, 404, "Coupon not found");
    }

    const validation = await validateCouponBody(req.body);

    if (!validation.valid) {
      return fail(res, 400, validation.message);
    }

    const duplicate = await CouponModel.findOne({
      _id: { $ne: id },
      code: validation.payload.code,
    });

    if (duplicate) {
      return fail(res, 409, "Coupon code already exists");
    }

    coupon.set(validation.payload);
    await coupon.save();

    return res.status(200).json({
      status: true,
      message: "Coupon updated successfully",
      data: coupon,
    });
  } catch (error) {
    console.error("UPDATE COUPON ERROR:", error);

    if (error.code === 11000) {
      return fail(res, 409, "Coupon code already exists");
    }

    return fail(res, 500, error.message || "Failed to update coupon");
  }
};

exports.updateCouponStatus = async (req, res) => {
  try {
    const { id } = req.params;

    if (!isValidObjectId(id)) {
      return fail(res, 400, "Invalid coupon ID");
    }

    const coupon = await CouponModel.findById(id);

    if (!coupon) {
      return fail(res, 404, "Coupon not found");
    }

    coupon.isActive =
      typeof req.body.isActive === "boolean"
        ? req.body.isActive
        : !coupon.isActive;

    await coupon.save();

    return res.status(200).json({
      status: true,
      message: coupon.isActive ? "Coupon activated" : "Coupon deactivated",
      data: coupon,
    });
  } catch (error) {
    console.error("UPDATE COUPON STATUS ERROR:", error);

    return fail(res, 500, error.message || "Failed to update coupon status");
  }
};

exports.deleteCoupon = async (req, res) => {
  try {
    const { id } = req.params;

    if (!isValidObjectId(id)) {
      return fail(res, 400, "Invalid coupon ID");
    }

    const coupon = await CouponModel.findById(id);

    if (!coupon) {
      return fail(res, 404, "Coupon not found");
    }

    // Keep the usage report intact for coupons that were redeemed.
    if (coupon.usedCount > 0) {
      return fail(
        res,
        400,
        "This coupon has been used, so it cannot be deleted. Deactivate it instead."
      );
    }

    await CouponModel.findByIdAndDelete(id);

    return res.status(200).json({
      status: true,
      message: "Coupon deleted successfully",
    });
  } catch (error) {
    console.error("DELETE COUPON ERROR:", error);

    return fail(res, 500, error.message || "Failed to delete coupon");
  }
};

exports.getCouponUsageReport = async (req, res) => {
  try {
    const { id } = req.params;

    if (!isValidObjectId(id)) {
      return fail(res, 400, "Invalid coupon ID");
    }

    const coupon = await CouponModel.findById(id).select("_id code").lean();

    if (!coupon) {
      return fail(res, 404, "Coupon not found");
    }

    const usages = await CouponUsageModel.find({ couponId: id })
      .populate("userId", "name username firstname lastname email")
      .sort({ usedAt: -1 })
      .lean();

    const summary = {
      totalUses: usages.length,
      uniqueCustomers: new Set(usages.map((item) => String(item.userId?._id))).size,
      totalDiscount: usages.reduce(
        (sum, item) => sum + (item.discountAmount || 0),
        0
      ),
    };

    return res.status(200).json({
      status: true,
      message: "Coupon usage report fetched successfully",
      data: { summary, usages },
    });
  } catch (error) {
    console.error("COUPON USAGE REPORT ERROR:", error);

    return fail(res, 500, error.message || "Failed to fetch usage report");
  }
};


const OFFER_TYPES = ["AUTOMATIC", "BUNDLE"];
const OFFER_TARGETS = ["SKINAI_ROUTINE", "LOOKAI_KIT", "CATEGORY", "PRODUCTS", "CART"];

const validateOfferBody = async (body) => {
  const name = String(body.name || "").trim();

  if (!name) {
    return { valid: false, message: "Offer name is required" };
  }

  if (!OFFER_TYPES.includes(body.offerType)) {
    return { valid: false, message: "Invalid offer type" };
  }

  const isBundle = body.offerType === "BUNDLE";
  const target = isBundle ? "LOOKAI_KIT" : body.target;

  if (!OFFER_TARGETS.includes(target)) {
    return { valid: false, message: "Invalid offer target" };
  }

  if (!isValidDateString(body.validFrom) || !isValidDateString(body.validTo)) {
    return { valid: false, message: "Please provide valid start and end dates" };
  }

  if (body.validTo < body.validFrom) {
    return { valid: false, message: "Valid-to date cannot be before valid-from date" };
  }

  const payload = {
    name,
    description: String(body.description || "").trim(),
    offerType: body.offerType,
    target,
    discountType: undefined,
    value: undefined,
    minItems: undefined,
    applicableProducts: [],
    applicableCategories: [],
    bundlePrice: undefined,
    bundleProducts: [],
    validFrom: startOfDay(body.validFrom),
    validTo: endOfDay(body.validTo),
    isActive: body.isActive !== false,
  };

  if (isBundle) {
    const bundlePrice = toNumber(body.bundlePrice);
    const products = await validateIds(
      ProductModel,
      parseIds(body.bundleProducts),
      "product"
    );

    if (!products.valid) return products;

    if (products.ids.length < 2) {
      return { valid: false, message: "Select at least two products for the bundle" };
    }

    if (!bundlePrice || Number.isNaN(bundlePrice) || bundlePrice <= 0) {
      return { valid: false, message: "Please enter a valid bundle price" };
    }

    payload.bundlePrice = bundlePrice;
    payload.bundleProducts = products.ids;
  } else {
    const value = toNumber(body.value);

    if (!["PERCENTAGE", "FLAT"].includes(body.discountType)) {
      return { valid: false, message: "Invalid discount type" };
    }

    if (!value || Number.isNaN(value) || value <= 0) {
      return { valid: false, message: "Please enter a valid discount value" };
    }

    if (body.discountType === "PERCENTAGE" && value > 100) {
      return { valid: false, message: "Percentage cannot be more than 100" };
    }

    payload.discountType = body.discountType;
    payload.value = value;
    const minItems = toNumber(body.minItems);
    if (minItems !== undefined && (Number.isNaN(minItems) || minItems < 1)) {
      return { valid: false, message: "Minimum items must be a positive whole number" };
    }
    if (minItems !== undefined && !Number.isInteger(minItems)) {
      return { valid: false, message: "Minimum items must be a positive whole number" };
    }
    payload.minItems = minItems || undefined;

    if (target === "CATEGORY") {
      const categories = await validateIds(
        CategoryModel,
        parseIds(body.applicableCategories),
        "category"
      );

      if (!categories.valid) return categories;

      if (!categories.ids.length) {
        return { valid: false, message: "Select at least one category" };
      }

      payload.applicableCategories = categories.ids;
    }

    if (target === "PRODUCTS") {
      const products = await validateIds(
        ProductModel,
        parseIds(body.applicableProducts),
        "product"
      );

      if (!products.valid) return products;
      if (!products.ids.length) {
        return { valid: false, message: "Select at least one product" };
      }
      payload.applicableProducts = products.ids;
    }
  }

  return { valid: true, payload };
};


exports.getOffers = async (req, res) => {
  try {
    const { search } = req.query;
    const filter = {};

    if (search?.trim()) {
      filter.name = new RegExp(escapeRegex(search.trim()), "i");
    }

    const offers = await OfferModel.find(filter)
      .populate("applicableProducts", "productname")
      .populate("applicableCategories", "name")
      .populate("bundleProducts", "productname")
      .sort({ createdAt: -1 })
      .lean();

    return res.status(200).json({
      status: true,
      message: "Offers fetched successfully",
      data: offers,
    });
  } catch (error) {
    console.error("GET OFFERS ERROR:", error);

    return fail(res, 500, error.message || "Failed to fetch offers");
  }
};

exports.createOffer = async (req, res) => {
  try {
    const validation = await validateOfferBody(req.body);

    if (!validation.valid) {
      return fail(res, 400, validation.message);
    }

    const offer = await OfferModel.create(validation.payload);

    return res.status(201).json({
      status: true,
      message: "Offer created successfully",
      data: offer,
    });
  } catch (error) {
    console.error("CREATE OFFER ERROR:", error);

    return fail(res, 500, error.message || "Failed to create offer");
  }
};

exports.updateOffer = async (req, res) => {
  try {
    const { id } = req.params;

    if (!isValidObjectId(id)) {
      return fail(res, 400, "Invalid offer ID");
    }

    const offer = await OfferModel.findById(id);

    if (!offer) {
      return fail(res, 404, "Offer not found");
    }

    const validation = await validateOfferBody(req.body);

    if (!validation.valid) {
      return fail(res, 400, validation.message);
    }

    offer.set(validation.payload);
    await offer.save();

    return res.status(200).json({
      status: true,
      message: "Offer updated successfully",
      data: offer,
    });
  } catch (error) {
    console.error("UPDATE OFFER ERROR:", error);

    return fail(res, 500, error.message || "Failed to update offer");
  }
};

exports.updateOfferStatus = async (req, res) => {
  try {
    const { id } = req.params;

    if (!isValidObjectId(id)) {
      return fail(res, 400, "Invalid offer ID");
    }

    const offer = await OfferModel.findById(id);

    if (!offer) {
      return fail(res, 404, "Offer not found");
    }

    offer.isActive =
      typeof req.body.isActive === "boolean"
        ? req.body.isActive
        : !offer.isActive;

    await offer.save();

    return res.status(200).json({
      status: true,
      message: offer.isActive ? "Offer activated" : "Offer deactivated",
      data: offer,
    });
  } catch (error) {
    console.error("UPDATE OFFER STATUS ERROR:", error);

    return fail(res, 500, error.message || "Failed to update offer status");
  }
};

exports.deleteOffer = async (req, res) => {
  try {
    const { id } = req.params;

    if (!isValidObjectId(id)) {
      return fail(res, 400, "Invalid offer ID");
    }

    const offer = await OfferModel.findById(id);

    if (!offer) {
      return fail(res, 404, "Offer not found");
    }

    await OfferModel.findByIdAndDelete(id);

    return res.status(200).json({
      status: true,
      message: "Offer deleted successfully",
    });
  } catch (error) {
    console.error("DELETE OFFER ERROR:", error);

    return fail(res, 500, error.message || "Failed to delete offer");
  }
};


const ABANDONED_AFTER_HOURS = Number(process.env.ABANDONED_CART_AFTER_HOURS || 2);
const REMINDER_COOLDOWN_HOURS = Number(process.env.CART_REMINDER_COOLDOWN_HOURS || 6);
const SYNC_INTERVAL_MS = 2 * 60 * 1000;

let lastSyncAt = 0;

const cartValueOf = (items = []) =>
  items.reduce(
    (sum, item) => sum + (Number(item.price) || 0) * (Number(item.quantity) || 1),
    0
  );


const syncAbandonedCarts = async () => {
  const cutoff = new Date(Date.now() - ABANDONED_AFTER_HOURS * 60 * 60 * 1000);

  const idleCarts = await CartModel.find({
    updatedAt: { $lt: cutoff },
    "items.0": { $exists: true },
    userId: { $exists: true, $ne: null },
  }).lean();

  if (idleCarts.length) {
    await AbandonedCartModel.bulkWrite(
      idleCarts.map((cart) => ({
        updateOne: {
          filter: { cartId: cart._id },
          update: {
            $set: {
              userId: cart.userId,
              items: cart.items.map((item) => ({
                productId: item.productId,
                quantity: item.quantity,
                price: item.price,
              })),
              cartValue: cartValueOf(cart.items),
              lastActivityAt: cart.updatedAt,
            },
            $setOnInsert: { status: "ABANDONED", reminderCount: 0 },
          },
          upsert: true,
        },
      }))
    );
  }

  const activeCartIds = await CartModel.find({
    updatedAt: { $gte: cutoff },
  }).distinct("_id");

  await AbandonedCartModel.deleteMany({
    cartId: { $in: activeCartIds },
    status: { $ne: "RECOVERED" },
  });
};

exports.markCartRecovered = (userId, orderId) =>
  AbandonedCartModel.updateMany(
    { userId, status: { $in: ["ABANDONED", "REMINDED"] } },
    {
      $set: {
        status: "RECOVERED",
        recoveredAt: new Date(),
        recoveredOrderId: orderId,
      },
    }
  );

const formatCart = (cart) => ({
  ...cart,
  items: (cart.items || []).map((item) => ({
    ...item,
    productName: item.productId?.name || item.productId?.productname || "Item",
  })),
});

exports.getAbandonedCarts = async (req, res) => {
  try {
    const { search, status, startDate, endDate } = req.query;

    if (Date.now() - lastSyncAt > SYNC_INTERVAL_MS) {
      lastSyncAt = Date.now();

      try {
        await syncAbandonedCarts();
      } catch (syncError) {
        console.error("ABANDONED CART SYNC ERROR:", syncError);
      }
    }

    const filter = {};

    if (status) {
      if (!["ABANDONED", "REMINDED", "RECOVERED"].includes(status)) {
        return fail(res, 400, "Invalid status");
      }

      filter.status = status;
    }

    if (startDate || endDate) {
      filter.lastActivityAt = {};

      if (startDate && isValidDateString(startDate)) {
        filter.lastActivityAt.$gte = startOfDay(startDate);
      }

      if (endDate && isValidDateString(endDate)) {
        filter.lastActivityAt.$lte = endOfDay(endDate);
      }
    }

    if (search?.trim()) {
      const regex = new RegExp(escapeRegex(search.trim()), "i");

      const users = await UserModel.find({
        $or: [
          { username: regex },
          { name: regex },
          { firstname: regex },
          { lastname: regex },
          { email: regex },
        ],
      }).select("_id");

      filter.userId = { $in: users.map((user) => user._id) };
    }

    const carts = await AbandonedCartModel.find(filter)
      .populate("userId", "name username firstname lastname email phone mobile mobilenumber")
      .populate("items.productId", "name productname sku image price")
      .sort({ lastActivityAt: -1 })
      .lean();

    return res.status(200).json({
      status: true,
      message: "Abandoned carts fetched successfully",
      data: carts.map(formatCart),
    });
  } catch (error) {
    console.error("GET ABANDONED CARTS ERROR:", error);

    return fail(res, 500, error.message || "Failed to fetch abandoned carts");
  }
};

exports.getAbandonedCartById = async (req, res) => {
  try {
    const { id } = req.params;

    if (!isValidObjectId(id)) {
      return fail(res, 400, "Invalid cart ID");
    }

    const cart = await AbandonedCartModel.findById(id)
      .populate("userId", "name username firstname lastname email phone mobile mobilenumber")
      .populate("items.productId", "name productname sku image price")
      .lean();

    if (!cart) {
      return fail(res, 404, "Cart not found");
    }

    return res.status(200).json({
      status: true,
      message: "Abandoned cart fetched successfully",
      data: formatCart(cart),
    });
  } catch (error) {
    console.error("GET ABANDONED CART ERROR:", error);

    return fail(res, 500, error.message || "Failed to fetch abandoned cart");
  }
};


let transporter;

const sendEmail = async ({ to, subject, html }) => {
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT || 587),
      secure: process.env.SMTP_SECURE === "true",
      auth: {
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS,
      },
    });
  }

  return transporter.sendMail({
    from: process.env.MAIL_FROM || process.env.SMTP_USER,
    to,
    subject,
    html,
  });
};


const sendWhatsApp = async ({ to, params }) => {
  const response = await fetch(
    `https://graph.facebook.com/v20.0/${process.env.WHATSAPP_PHONE_NUMBER_ID}/messages`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.WHATSAPP_TOKEN}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        to: String(to).replace(/\D/g, ""),
        type: "template",
        template: {
          name: process.env.WHATSAPP_CART_TEMPLATE || "cart_reminder",
          language: { code: process.env.WHATSAPP_TEMPLATE_LANG || "en" },
          components: [
            {
              type: "body",
              parameters: params.map((text) => ({ type: "text", text: String(text) })),
            },
          ],
        },
      }),
    }
  );

  if (!response.ok) {
    const body = await response.json().catch(() => ({}));

    throw new Error(body?.error?.message || "WhatsApp message failed");
  }
};

const money = (value) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(Number(value) || 0);

const getCustomerName = (user) =>
  user?.username ||
  user?.name ||
  [user?.firstname, user?.lastname].filter(Boolean).join(" ") ||
  "there";

exports.sendAbandonedCartReminder = async (req, res) => {
  try {
    const { id } = req.params;
    const { channel, message } = req.body;

    if (!isValidObjectId(id)) {
      return fail(res, 400, "Invalid cart ID");
    }

    if (!["EMAIL", "WHATSAPP"].includes(channel)) {
      return fail(res, 400, "Choose email or WhatsApp");
    }

    const cart = await AbandonedCartModel.findById(id)
      .populate("userId", "name username firstname lastname email phone mobile mobilenumber")
      .populate("items.productId", "name productname");

    if (!cart) {
      return fail(res, 404, "Cart not found");
    }

    if (cart.status === "RECOVERED") {
      return fail(res, 400, "This cart has already been recovered");
    }

    if (cart.lastReminderAt) {
      const hoursSince = (Date.now() - cart.lastReminderAt.getTime()) / 36e5;

      if (hoursSince < REMINDER_COOLDOWN_HOURS) {
        return fail(
          res,
          429,
          `A reminder was sent recently. Try again in ${Math.ceil(
            REMINDER_COOLDOWN_HOURS - hoursSince
          )} hour(s).`
        );
      }
    }

    const customer = cart.userId;
    const name = getCustomerName(customer);
    const cartUrl = `${process.env.FRONTEND_URL || ""}/cart`;

    if (channel === "EMAIL") {
      if (!customer?.email) {
        return fail(res, 400, "This customer has no email address");
      }

      const itemsHtml = cart.items
        .map(
          (item) =>
            `<li>${item.productId?.name || item.productId?.productname || "Item"} × ${item.quantity} — ${money(
              item.price * item.quantity
            )}</li>`
        )
        .join("");

      await sendEmail({
        to: customer.email,
        subject: "You left something in your cart",
        html: `
          <p>Hi ${name},</p>
          <p>${message?.trim() || "You still have items waiting in your cart:"}</p>
          <ul>${itemsHtml}</ul>
          <p><strong>Total: ${money(cart.cartValue)}</strong></p>
          <p><a href="${cartUrl}">Return to your cart</a></p>
        `,
      });
    }

    if (channel === "WHATSAPP") {
      const phone = customer?.phone || customer?.mobile || customer?.mobilenumber;
      if (!phone) {
        return fail(res, 400, "This customer has no phone number");
      }

      await sendWhatsApp({
        to: phone,
        params: [
          name,
          message?.trim() || `You have ${cart.items.length} item(s) in your cart`,
          cartUrl,
        ],
      });
    }

    cart.reminderCount += 1;
    cart.lastReminderAt = new Date();
    cart.status = "REMINDED";
    cart.reminders.push({
      channel,
      sentAt: new Date(),
      sentBy: res.locals.admin?._id,
    });

    await cart.save();

    return res.status(200).json({
      status: true,
      message: `Reminder sent by ${channel === "EMAIL" ? "email" : "WhatsApp"}`,
      data: cart,
    });
  } catch (error) {
    console.error("SEND CART REMINDER ERROR:", error);

    return fail(res, 500, error.message || "Failed to send reminder");
  }
};


exports.getReferralSettings = async (req, res) => {
  try {
    const settings = await ReferralSettingsModel.findOne().lean();

    return res.status(200).json({
      status: true,
      message: "Referral settings fetched successfully",
      data: settings || { isEnabled: false },
    });
  } catch (error) {
    console.error("GET REFERRAL SETTINGS ERROR:", error);

    return fail(res, 500, error.message || "Failed to fetch referral settings");
  }
};

exports.saveReferralSettings = async (req, res) => {
  try {
    const body = req.body;
    const rewardTypes = ["FLAT", "PERCENTAGE"];

    const payload = {
      isEnabled: Boolean(body.isEnabled),
      referrerRewardType: body.referrerRewardType,
      referrerRewardValue: toNumber(body.referrerRewardValue),
      refereeRewardType: body.refereeRewardType,
      refereeRewardValue: toNumber(body.refereeRewardValue),
      minOrderValue: toNumber(body.minOrderValue),
      maxReferralsPerUser: toNumber(body.maxReferralsPerUser),
    };

    if (
      !rewardTypes.includes(payload.referrerRewardType) ||
      !rewardTypes.includes(payload.refereeRewardType)
    ) {
      return fail(res, 400, "Invalid reward type");
    }

    if (payload.isEnabled && (!payload.referrerRewardValue || !payload.refereeRewardValue)) {
      return fail(res, 400, "Please enter both reward values");
    }

    if (
      (payload.referrerRewardType === "PERCENTAGE" && payload.referrerRewardValue > 100) ||
      (payload.refereeRewardType === "PERCENTAGE" && payload.refereeRewardValue > 100)
    ) {
      return fail(res, 400, "Percentage cannot be more than 100");
    }

    const settings = await ReferralSettingsModel.findOneAndUpdate({}, payload, {
      new: true,
      upsert: true,
      setDefaultsOnInsert: true,
    });

    return res.status(200).json({
      status: true,
      message: "Referral settings saved",
      data: settings,
    });
  } catch (error) {
    console.error("SAVE REFERRAL SETTINGS ERROR:", error);

    return fail(res, 500, error.message || "Failed to save referral settings");
  }
};

exports.getReferrals = async (req, res) => {
  try {
    const referrals = await ReferralModel.find()
      .populate("referrer", "name username email")
      .populate("referee", "name username email")
      .sort({ createdAt: -1 })
      .lean();

    return res.status(200).json({
      status: true,
      message: "Referrals fetched successfully",
      data: referrals,
    });
  } catch (error) {
    console.error("GET REFERRALS ERROR:", error);

    return fail(res, 500, error.message || "Failed to fetch referrals");
  }
};
