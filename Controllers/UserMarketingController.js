const crypto = require("crypto");
const Coupon = require("../models/Coupon");
const Offer = require("../models/Offer");
const Referral = require("../models/Referral");
const ReferralSettings = require("../models/RefferalSetting");
const User = require("../models/User");
const UserCart = require("../models/usercart");
const { deliveryPincode } = require("../services/checkoutShipping");
const { getCheckoutQuote } = require("../services/checkoutQuote");

exports.getRewards = async (_req, res) => {
  try {
    const now = new Date();
    const [couponRows, offers] = await Promise.all([
      Coupon.find({ isActive: true, validFrom: { $lte: now }, validTo: { $gte: now } })
        .select("code type value buyQty getQty minOrderValue maxDiscount validFrom validTo totalUsageLimit usedCount perCustomerLimit firstOrderOnly")
        .sort({ validTo: 1 })
        .lean(),
      Offer.find({ isActive: true, validFrom: { $lte: now }, validTo: { $gte: now } })
        .select("name description offerType target discountType value minItems maxDiscount applicableProducts applicableCategories bundlePrice bundleProducts validFrom validTo")
        .populate("applicableProducts", "productname")
        .populate("applicableCategories", "name categoryname")
        .populate("bundleProducts", "productname")
        .sort({ validTo: 1 })
        .lean(),
    ]);

    const coupons = couponRows.filter(
      (coupon) => !coupon.totalUsageLimit || coupon.usedCount < coupon.totalUsageLimit
    );

    return res.json({ status: true, data: { coupons, offers } });
  } catch (error) {
    console.error("GET CUSTOMER REWARDS ERROR:", error);
    return res.status(500).json({ status: false, message: "Unable to load current offers." });
  }
};

exports.getReferralSummary = async (req, res) => {
  try {
    const userId = res.locals.user_id;
    const [settings, user] = await Promise.all([
      ReferralSettings.findOne().lean(),
      User.findById(userId).select("_id referralCode"),
    ]);

    if (!user) {
      return res.status(404).json({ status: false, message: "Account not found." });
    }

    const enabled = settings?.isEnabled === true;
    if (enabled && !user.referralCode) {
      let code;
      let exists = true;
      while (exists) {
        code = `BEIGE-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
        exists = Boolean(await User.exists({ referralCode: code }));
      }
      user.referralCode = code;
      await user.save();
    }

    const [totalReferrals, rewardedReferrals] = await Promise.all([
      Referral.countDocuments({ referrer: userId }),
      Referral.countDocuments({ referrer: userId, status: "REWARDED" }),
    ]);

    return res.json({
      status: true,
      data: {
        enabled,
        referralCode: enabled ? user.referralCode : null,
        totalReferrals,
        rewardedReferrals,
        referrerRewardType: settings?.referrerRewardType || "FLAT",
        referrerRewardValue: settings?.referrerRewardValue || 0,
        refereeRewardType: settings?.refereeRewardType || "FLAT",
        refereeRewardValue: settings?.refereeRewardValue || 0,
      },
    });
  } catch (error) {
    console.error("GET CUSTOMER REFERRAL ERROR:", error);
    return res.status(500).json({ status: false, message: "Unable to load your referral details." });
  }
};

exports.applyCoupon = async (req, res) => {
  try {
    const code = String(req.body?.data?.code ?? req.body?.code ?? "").trim().toUpperCase();
    if (!code) {
      await UserCart.updateOne(
        { userid: res.locals.user_id },
        { $set: { promoCode: "", CouponDiscount: 0 } }
      );
      return res.json({
        status: true,
        message: "Coupon removed.",
        data: { coupon: null, subtotal: 0, shippingCharge: 0, effectiveShippingCharge: 0, discountAmount: 0, totalAmount: 0 },
      });
    }
    const { pincode } = req.body?.data || req.body || {};
    const quote = await getCheckoutQuote(res.locals.user_id, code, { pincode: deliveryPincode({ pincode }) });
    quote.cart.promoCode = quote.coupon?.code || "";
    quote.cart.CouponDiscount = quote.coupon?.type === "PERCENTAGE" ? quote.couponDiscount : 0;
    await quote.cart.save();

    return res.json({
      status: true,
      message: "Coupon applied successfully.",
      data: {
        coupon: quote.coupon ? { code: quote.coupon.code, type: quote.coupon.type, value: quote.coupon.value } : null,
        subtotal: quote.subtotal,
        offerDiscount: quote.offerDiscount,
        shippingCharge: quote.shippingCharge,
        effectiveShippingCharge: quote.effectiveShippingCharge,
        discountAmount: quote.discountAmount,
        totalAmount: quote.totalAmount,
      },
    });
  } catch (error) {
    console.error("APPLY COUPON ERROR:", error);
    return res.status(error.status || 400).json({ status: false, message: error.message || "Unable to apply coupon." });
  }
};
