const { loadCatalogVariants, resolveCartVariant } = require("../services/catalogVariants");
const Usercart = require("../models/usercart"); // adjust paths
const Offer = require("../models/Offer");

const productPrice = (product, variant) => Number(variant?.price ?? (product.sellingPrice || product.discount_price || product.final_price || product.price || 0));
const money = (amount) => Math.round((amount + Number.EPSILON) * 100) / 100;

const getLiveOffers = () => {
  const now = new Date();
  return Offer.find({
    isActive: true,
    offerType: "AUTOMATIC",
    validFrom: { $lte: now },
    validTo: { $gte: now },
  }).lean();
};

// Pricing for one cart line. One offer wins (biggest discount; on a tie a product offer beats a category offer).
const priceLine = (product, qty, offers, variant) => {
  const price = productPrice(product, variant);
  const pid = String(product._id);
  const cid = String(product.categoryId || "");

  const calc = (o) => {
    const value = Math.max(0, Number(o.value) || 0);
    let d =
      o.discountType === "PERCENTAGE" ? (price * value) / 100
      : o.discountType === "FLAT" ? value
      : 0;
    if (o.maxDiscount != null && Number.isFinite(Number(o.maxDiscount))) {
      d = Math.min(d, Number(o.maxDiscount));
    }
    d = Math.min(price, money(d));
    return { discountAmount: d, offerPrice: money(price - d) };
  };

  const best = offers
    .filter((o) => qty >= (Number(o.minItems) || 1))
    .filter((o) =>
      o.target === "PRODUCTS"
        ? (o.applicableProducts || []).some((id) => String(id) === pid)
        : o.target === "CATEGORY" || o.target === "CATEGORIES"
        ? (o.applicableCategories || []).some((id) => String(id) === cid)
        : false
    )
    .map((o) => ({ offer: o, ...calc(o) }))
    .filter((x) => x.discountAmount > 0)
    .sort(
      (a, b) =>
        b.discountAmount - a.discountAmount ||
        (b.offer.target === "PRODUCTS") - (a.offer.target === "PRODUCTS")
    )[0];

  if (!best) {
    return {
      offer: "no", price, quantity: qty, discountAmount: 0, offerPrice: price,
      totalDiscount: 0, originalTotal: price * qty, lineTotal: price * qty,
    };
  }
  return {
    offer: "yes",
    offerId: best.offer._id,
    offerName: best.offer.name,
    offerDescription: best.offer.description,
    offerType: best.offer.offerType,
    maxDiscount: best.offer.maxDiscount,
    offerValidFrom: best.offer.validFrom,
    offerTarget: best.offer.target,
    discountType: best.offer.discountType,
    offerValue: best.offer.value,
    minItems: best.offer.minItems || 1,
    offerValidTo: best.offer.validTo,
    price,
    quantity: qty,
    discountAmount: best.discountAmount,
    offerPrice: best.offerPrice,
    totalDiscount: best.discountAmount * qty,
    originalTotal: price * qty,
    lineTotal: best.offerPrice * qty,
  };
};

// Used by cart "get"/"update"
const priceCart = async (userid) => {
  const cart = await Usercart.findOne({ userid }).populate("product.productid");
  if (!cart) return null;

  const cartObj = cart.toObject();
  const [offers, variants] = await Promise.all([
    getLiveOffers(), loadCatalogVariants(cartObj.product.map(({ productid }) => productid).filter(Boolean)),
  ]);
  let originalSubtotal = 0, offerDiscount = 0, payableSubtotal = 0;

  cartObj.product = cartObj.product.map((item) => {
    const p = item.productid;
    if (!p || !p._id) return item;
    const qty = Math.max(1, Number(item.quantity) || 1);
    const variant = resolveCartVariant(p, variants.get(String(p._id)), item.variantId);
    const pricing = priceLine(p, qty, offers, variant);
    originalSubtotal += pricing.originalTotal;
    offerDiscount += pricing.totalDiscount;
    payableSubtotal += pricing.lineTotal;
    return { ...item, variant, pricing, available: p.productStatus === 1 && Boolean(variant && qty <= variant.stock) };
  });

  return {
    cart: cartObj,
    summary: { subtotal: originalSubtotal, totalDiscount: offerDiscount, finalAmount: payableSubtotal },
  };
};

module.exports = { getLiveOffers, priceLine, priceCart, productPrice };