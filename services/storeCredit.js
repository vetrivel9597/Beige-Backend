const User = require("../models/User");
const StoreCreditEntry = require("../models/StoreCreditEntry");

const creditError = (status, message) => Object.assign(new Error(message), { status });

async function changeStoreCredit({ key, userId, orderId, returnId, amountPaise, type }, session) {
  if (!session?.inTransaction() || !Number.isSafeInteger(amountPaise) || amountPaise === 0 ||
      (type === "PURCHASE" ? amountPaise > 0 : amountPaise < 0)) {
    throw new Error("Invalid store credit transaction.");
  }
  const user = await User.findOneAndUpdate({
    _id: userId,
    ...(amountPaise < 0 ? { storeCreditPaise: { $gte: -amountPaise }, isBlocked: { $ne: true } } : {}),
  }, { $inc: { storeCreditPaise: amountPaise } }, { session, new: true }).select("storeCreditPaise");
  if (!user) throw creditError(409, amountPaise < 0
    ? "Your store credit no longer covers this order. Refresh your bag or choose online payment."
    : "The customer account is unavailable for a store-credit refund.");
  await StoreCreditEntry.create([{ _id: key, userId, orderId, returnId, amountPaise, type }], { session });
  return user.storeCreditPaise;
}

async function getBalance(req, res, next) {
  try {
    const user = await User.findById(res.locals.user_id).select("storeCreditPaise").lean();
    if (!user) return res.sendStatus(404);
    res.set("Cache-Control", "no-store");
    return res.json({ status: true, balancePaise: user.storeCreditPaise || 0 });
  } catch (error) { return next(error); }
}

module.exports = { changeStoreCredit, getBalance };
