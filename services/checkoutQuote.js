const { loadCatalogVariants, resolveCartVariant, stockKey } = require("./catalogVariants");
const Coupon = require("../models/Coupon");
const CouponUsage = require("../models/CouponUsage");
const UserCart = require("../models/usercart");
const Orders = require("../models/Orders");
const { getLiveOffers, priceLine, productPrice } = require("../utils/cartPricing");
const SiteSetting = require("../models/siteSetting");

const FREE_SHIPPING_THRESHOLD = 1499;

const quoteError = (message, status = 400) => Object.assign(new Error(message), { status });

const eligibleLine = (line, coupon) => {
  const { product } = line;
  const productIds = (coupon.applicableProducts || []).map(String);
  const categoryIds = (coupon.applicableCategories || []).map(String);
  if (productIds.length && !productIds.includes(String(product?._id))) return false;
  if (categoryIds.length && !categoryIds.includes(String(product?.categoryId?._id || product?.categoryId))) return false;
  return true;
};

async function getCheckoutQuote(userId, requestedCode) {
  const cart = await UserCart.findOne({ userid: userId }).populate("product.productid");
  if (!cart?.product?.length) throw quoteError("Your cart is empty.");

  const [offers, variants] = await Promise.all([
    getLiveOffers(), loadCatalogVariants(cart.product.map(({ productid }) => productid).filter(Boolean)),
  ]);
  const requestedStock = new Map();
  const lines = [];
  let subtotal = 0;
  let originalSubtotal = 0;
  for (const item of cart.product) {
    const product = item.productid;
    const quantity = Number(item.quantity);
    if (!product || product.productStatus !== 1 || !Number.isInteger(quantity) || quantity < 1) {
      throw quoteError("A cart item is no longer available. Refresh your cart.", 409);
    }
    const variant = resolveCartVariant(product, variants.get(String(product._id)), item.variantId);
    if (!variant) throw quoteError(`Select an available size or shade for ${product.productname}.`, 409);
    const key = stockKey(product._id, variant);
    const totalQuantity = (requestedStock.get(key) || 0) + quantity;
    if (totalQuantity > variant.stock) {
      throw quoteError(`${product.productname} · ${variant.label} does not have enough stock.`, 409);
    }
    requestedStock.set(key, totalQuantity);
    const price = productPrice(product, variant);
    if (!Number.isFinite(price) || price < 0) throw quoteError("A cart item has an invalid price.", 409);
    const pricing = priceLine(product, quantity, offers, variant);
    subtotal += pricing.lineTotal;
    originalSubtotal += pricing.originalTotal;
    lines.push({ item, product, variant, quantity, unitPrice: pricing.offerPrice, pricing });
  }
  subtotal = Number(subtotal.toFixed(2));
  originalSubtotal = Number(originalSubtotal.toFixed(2));

  const setting = await SiteSetting.findOne({}).select("ShippingCharge").lean();
  const configuredShipping = Number(setting?.ShippingCharge || 0);
  const shippingCharge = subtotal >= FREE_SHIPPING_THRESHOLD ? 0 : configuredShipping;
  const code = String(requestedCode === undefined ? cart.promoCode || "" : requestedCode).trim().toUpperCase();

  let coupon = null;
  let discountAmount = 0;
  let couponDiscount = 0;
  let couponDiscountType = "";

  if (code) {
    coupon = await Coupon.findOne({ code });
    if (!coupon) {
      if (requestedCode !== undefined) throw quoteError("Coupon code is invalid.");
      couponDiscount = Math.min(100, Math.max(0, Number(cart.CouponDiscount || 0)));
      discountAmount = Number((subtotal * couponDiscount / 100).toFixed(2));
      couponDiscountType = couponDiscount ? "PERCENTAGE" : "";
    } else {
      const now = new Date();
      if (!coupon.isActive) throw quoteError("This coupon is inactive.");
      if (now < coupon.validFrom || now > coupon.validTo) throw quoteError("This coupon is outside its valid dates.");
      if (subtotal < Number(coupon.minOrderValue || 0)) throw quoteError(`Minimum order value is ${coupon.minOrderValue}.`);
      if (coupon.totalUsageLimit && coupon.usedCount >= coupon.totalUsageLimit) throw quoteError("This coupon has reached its usage limit.");

      const [customerUses, paidOrders] = await Promise.all([
        CouponUsage.countDocuments({ couponId: coupon._id, userId }),
        coupon.firstOrderOnly ? Orders.countDocuments({ userid: userId, $or: [{ paymentStatus: "PAID" }, { productStatus: "Order Confirmed" }, { productStatus: "Confirmed" }] }) : 0,
      ]);
      if (coupon.perCustomerLimit && customerUses >= coupon.perCustomerLimit) throw quoteError("You have reached this coupon's usage limit.");
      if (coupon.firstOrderOnly && paidOrders > 0) throw quoteError("This coupon is available only on your first order.");

      const qualifyingLines = lines.filter((line) => eligibleLine(line, coupon));
      if ((coupon.applicableProducts.length || coupon.applicableCategories.length) && !qualifyingLines.length) {
        throw quoteError("This coupon does not apply to the items in your cart.");
      }
      const eligibleSubtotal = qualifyingLines.reduce((sum, line) => sum + line.unitPrice * line.quantity, 0);

      switch (coupon.type) {
        case "PERCENTAGE":
          couponDiscount = Number(coupon.value || 0);
          discountAmount = eligibleSubtotal * couponDiscount / 100;
          if (coupon.maxDiscount) discountAmount = Math.min(discountAmount, coupon.maxDiscount);
          break;
        case "FLAT":
          discountAmount = Math.min(Number(coupon.value || 0), eligibleSubtotal);
          break;
        case "FREE_SHIPPING":
          discountAmount = shippingCharge;
          break;
        case "BUY_X_GET_Y": {
          const groupSize = Number(coupon.buyQty || 0) + Number(coupon.getQty || 0);
          if (!groupSize || !coupon.buyQty || !coupon.getQty) throw quoteError("This coupon is configured incorrectly.", 409);
          discountAmount = qualifyingLines.reduce((sum, line) => {
            const freeUnits = Math.floor(line.quantity / groupSize) * Number(coupon.getQty);
            return sum + freeUnits * line.unitPrice;
          }, 0);
          break;
        }
        default:
          throw quoteError("This coupon type is not supported.", 409);
      }
      discountAmount = Number(Math.min(subtotal + shippingCharge, Math.max(0, discountAmount)).toFixed(2));
      couponDiscountType = coupon.type;
    }
  }

  const totalAmount = Number(Math.max(0, subtotal + shippingCharge - discountAmount).toFixed(2));
  if (totalAmount <= 0) throw quoteError("The checkout total must be greater than zero.");

  return {
    cart,
    lines,
    subtotal,
    originalSubtotal,
    offerDiscount: Number((originalSubtotal - subtotal).toFixed(2)),
    shippingCharge: Number(shippingCharge.toFixed(2)),
    effectiveShippingCharge: Number(Math.max(0, shippingCharge - (coupon?.type === "FREE_SHIPPING" ? discountAmount : 0)).toFixed(2)),
    originalShippingCharge: shippingCharge,
    discountAmount,
    totalAmount,
    coupon,
    couponDiscount,
    couponDiscountType,
    promoCode: coupon?.code || code,
  };
}

module.exports = { getCheckoutQuote };
