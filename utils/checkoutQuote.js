const Usercart = require("../models/usercart");
const Coupon = require("../models/Coupon"); // adjust to your coupon model
const { getLiveOffers, priceLine } = require("./cartPricing");

// Match these to your real shipping rules
const FREE_SHIPPING_THRESHOLD = 1499;
const SHIPPING_CHARGE = 99;

const httpError = (status, message) => Object.assign(new Error(message), { status });

const getCheckoutQuote = async (userId, { promoCode } = {}) => {
  const cart = await Usercart.findOne({ userid: userId }).populate("product.productid");
  const items = (cart?.product || []).filter((i) => i.productid && i.productid._id);
  if (!items.length) throw httpError(400, "Your cart is empty");

  const offers = await getLiveOffers();

  // 1) Lines priced with offers
  let originalSubtotal = 0;
  let offerDiscount = 0;
  let subtotal = 0; // AFTER offers

  const lines = items.map((item) => {
    const product = item.productid;
    const quantity = Math.max(1, Number(item.quantity) || 1);
    const pricing = priceLine(product, quantity, offers);
    originalSubtotal += pricing.originalTotal;
    offerDiscount += pricing.totalDiscount;
    subtotal += pricing.lineTotal;
    return { product, quantity, unitPrice: pricing.offerPrice, pricing };
  });

  // 2) Coupon on the after-offer subtotal
  const code = String(promoCode ?? cart.promoCode ?? "").trim().toUpperCase();
  let coupon = null;
  let couponDiscount = 0;

  if (code) {
    const now = new Date();
    coupon = await Coupon.findOne({
      code,
      isActive: true,
      validFrom: { $lte: now },
      validTo: { $gte: now },
    }).lean();
    if (!coupon) throw httpError(400, "This coupon is not valid");
    if (subtotal < (Number(coupon.minOrderValue) || 0)) {
      throw httpError(400, `Minimum order value for this coupon is ₹${coupon.minOrderValue}`);
    }

    if (coupon.type === "PERCENTAGE") {
      couponDiscount = (subtotal * Number(coupon.value || 0)) / 100;
    } else if (coupon.type === "FLAT") {
      couponDiscount = Number(coupon.value || 0);
    }
    if (coupon.maxDiscount) couponDiscount = Math.min(couponDiscount, Number(coupon.maxDiscount));
    couponDiscount = Math.min(subtotal, Math.round(couponDiscount));
  }

  // 3) Shipping on the amount after offers and coupon
  const afterDiscount = subtotal - couponDiscount;
  const shippingCharge = SHIPPING_CHARGE;
  const freeShipping = afterDiscount >= FREE_SHIPPING_THRESHOLD || coupon?.type === "FREE_SHIPPING";
  const effectiveShippingCharge = freeShipping ? 0 : shippingCharge;

  const totalAmount = Math.max(0, afterDiscount + effectiveShippingCharge);

  return {
    lines,
    originalSubtotal,
    offerDiscount,
    subtotal,                       // after offers, before coupon
    discountAmount: couponDiscount, // coupon discount
    couponDiscount,
    couponDiscountType: coupon?.type || "",
    coupon,
    promoCode: coupon ? coupon.code : "",
    shippingCharge,
    effectiveShippingCharge,
    totalAmount,
  };
};

module.exports = { getCheckoutQuote };