const Settings = require("../models/Settings");
const SiteSetting = require("../models/siteSetting");

const DEFAULT_FREE_SHIPPING = 1499;
const validPincode = /^[1-9]\d{5}$/;

function deliveryPincode(address = {}) {
  const explicit =
    typeof address.pincode === "string" ? address.pincode.trim() : "";
  if (explicit) return validPincode.test(explicit) ? explicit : "";
  return (
    String(address.address || "")
      .match(/\b[1-9]\d{5}\b/g)
      ?.at(-1) || ""
  );
}

async function getShippingOptions(
  pincode,
  { requireServiceable = false } = {},
) {
  const [settings, legacy] = await Promise.all([
    Settings.findOne({ settingsKey: "BEIGE" }).select("shipping").lean(),
    SiteSetting.findOne({}).select("ShippingCharge tax_Rate").lean(),
  ]);
  const shipping = settings?.shipping || {};
  const configuredMinimum = shipping.freeShippingThreshold;
  const minimum =
    configuredMinimum === undefined || configuredMinimum === ""
      ? DEFAULT_FREE_SHIPPING
      : Number(configuredMinimum);
  const freeShippingThreshold =
    Number.isFinite(minimum) && minimum >= 0 ? minimum : DEFAULT_FREE_SHIPPING;
  const zones = (Array.isArray(shipping.zones) ? shipping.zones : []).filter(
    ({ status }) => status === "ACTIVE",
  );
  const zone =
    pincode &&
    zones.find(({ pincodes }) =>
      String(pincodes || "")
        .split(/[\s,]+/)
        .includes(pincode),
    );
  const serviceable = zones.length === 0 || (pincode ? Boolean(zone) : null);
  if (requireServiceable && serviceable !== true) {
    const message =
      serviceable === false
        ? "Delivery is unavailable for this pincode."
        : "Enter a six-digit delivery pincode.";
    throw Object.assign(new Error(message), { status: 400 });
  }
  const rate = Number(zone?.shippingRate ?? legacy?.ShippingCharge ?? 0);
  return {
    shippingRate: Number.isFinite(rate) && rate >= 0 ? rate : 0,
    freeShippingThreshold,
    serviceable,
    requiresPincode: zones.length > 0,
    gst: legacy?.tax_Rate || 0,
  };
}

async function checkoutSettings(req, res, next) {
  try {
    const pincode = deliveryPincode({ pincode: req.query.pincode });
    const {
      shippingRate,
      freeShippingThreshold,
      serviceable,
      requiresPincode,
      gst,
    } = await getShippingOptions(pincode);
    res.set("Cache-Control", "no-store");
    return res.json({
      status: true,
      Shipping: shippingRate,
      Gst: gst,
      freeShippingThreshold,
      serviceable,
      requiresPincode,
      razorpayKeyId: process.env.RAZORPAY_KEY_ID || "",
    });
  } catch (error) {
    return next(error);
  }
}

module.exports = { getShippingOptions, deliveryPincode, checkoutSettings };
