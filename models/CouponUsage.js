const mongoose = require("mongoose");

const couponUsageSchema = new mongoose.Schema(
    {
        couponId: { type: mongoose.Schema.Types.ObjectId, ref: "Coupon", required: true, index: true },
        userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
        orderId: { type: mongoose.Schema.Types.ObjectId, ref: "Order" },
        orderNumber: String,
        discountAmount: { type: Number, default: 0 },
        usedAt: { type: Date, default: Date.now },
    },
    { timestamps: true }
);

couponUsageSchema.index({ couponId: 1, userId: 1 });

module.exports = mongoose.model("CouponUsage", couponUsageSchema);
