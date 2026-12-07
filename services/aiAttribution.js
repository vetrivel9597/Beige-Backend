const { isObjectIdOrHexString } = require("mongoose");
const AIAnalysis = require("../models/AIAnalysis");
const Orders = require("../models/Orders");

function attributionError(status, message) {
  return Object.assign(new Error(message), { status });
}

async function getCartAttribution(userId, scanId, { products, recipeSlug } = {}) {
  if (scanId == null || scanId === "") return null;
  if (!isObjectIdOrHexString(scanId)) throw attributionError(400, "Invalid assessment reference.");
  const scan = await AIAnalysis.findOne({ _id: scanId, userId, customerOptedIn: true })
    .select("mode recipeSlug recommendedProducts").lean();
  if (!scan) throw attributionError(404, "Saved assessment not found.");

  if (recipeSlug) {
    if (scan.mode !== "makeup" || scan.recipeSlug !== recipeSlug) {
      throw attributionError(400, "That kit was not linked to the saved look.");
    }
  } else {
    const recommended = new Set((scan.recommendedProducts || [])
      .filter(Boolean).map((product) => String(product._id || product.productId || "")));
    if (scan.mode !== "skin" || products.some((id) => !recommended.has(id))) {
      throw attributionError(400, "That product was not recommended in the saved assessment.");
    }
  }
  return scan._id;
}

async function markCartAddition(userId, scanId) {
  if (!scanId) return;
  try {
    await AIAnalysis.updateOne({ _id: scanId, userId }, { $min: { firstCartAt: new Date() } });
  } catch (error) {
    // The cart is already updated. Verified purchases still count towards conversion.
    console.error("Could not record AI cart conversion:", error.message);
  }
}

async function getCheckoutAttribution(userId, lines) {
  const ids = lines.flatMap(({ item }) => (item.aiAttributions || []).map(({ scanId }) => scanId));
  const scans = ids.length ? await AIAnalysis.find({
    _id: { $in: ids }, userId, customerOptedIn: true,
  }).select("mode").lean() : [];
  const modes = new Map(scans.map(({ _id, mode }) => [String(_id), mode]));
  const sources = new Set();
  const perLine = new Map();
  for (const { item } of lines) {
    const entries = (item.aiAttributions || []).flatMap(({ scanId, quantity }) => {
      const mode = modes.get(String(scanId));
      if (!mode || !Number.isSafeInteger(quantity) || quantity < 1) return [];
      sources.add(mode);
      return [{ scanId, mode, quantity }];
    });
    perLine.set(String(item._id), entries);
  }
  const source = sources.size === 2 ? "MIXED" : sources.has("skin") ? "SKIN_AI" : sources.has("makeup") ? "LOOK_AI" : "DIRECT";
  return { source, perLine };
}

async function getAssessmentConversions(match) {
  const [counts] = await AIAnalysis.aggregate([
    { $match: { ...match, customerOptedIn: true } },
    { $lookup: {
      from: Orders.collection.name,
      localField: "_id",
      foreignField: "product.aiAttributions.scanId",
      pipeline: [{ $match: { paymentStatus: "PAID" } }, { $limit: 1 }, { $project: { _id: 1 } }],
      as: "paid",
    } },
    { $set: { purchased: { $gt: [{ $size: "$paid" }, 0] } } },
    { $group: {
      _id: null,
      scans: { $sum: 1 },
      added: { $sum: { $cond: [{ $or: ["$purchased", { $gt: ["$firstCartAt", null] }] }, 1, 0] } },
      purchased: { $sum: { $cond: ["$purchased", 1, 0] } },
    } },
  ]);
  const scans = counts?.scans || 0;
  return {
    savedScans: scans,
    withCart: counts?.added || 0,
    withPurchase: counts?.purchased || 0,
    scanToCart: scans ? 100 * counts.added / scans : 0,
    scanToPurchase: scans ? 100 * counts.purchased / scans : 0,
  };
}

module.exports = { getCartAttribution, markCartAddition, getCheckoutAttribution, getAssessmentConversions };
