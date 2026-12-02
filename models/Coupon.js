const mongoose = require("mongoose");

const couponSchema = new mongoose.Schema(
    {
        code: {
            type: String,
            required: true,
            unique: true,
            uppercase: true,
            trim: true,
        },
        type: {
            type: String,
            enum: ["PERCENTAGE", "FLAT", "FREE_SHIPPING", "BUY_X_GET_Y"],
            required: true,
        },
        value: Number,
        buyQty: Number,
        getQty: Number,
        minOrderValue: { type: Number, default: 0 },
        maxDiscount: Number,
        validFrom: { type: Date, required: true },
        validTo: { type: Date, required: true },
        totalUsageLimit: Number,
        perCustomerLimit: Number,
        usedCount: { type: Number, default: 0 },
        applicableProducts: [{ type: mongoose.Schema.Types.ObjectId, ref: "Product" }],
        applicableCategories: [{ type: mongoose.Schema.Types.ObjectId, ref: "category" }],
        firstOrderOnly: { type: Boolean, default: false },
        isActive: { type: Boolean, default: true },
    },
    { timestamps: true }
);

module.exports = mongoose.model("Coupon", couponSchema);
