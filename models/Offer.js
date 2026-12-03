const mongoose = require("mongoose");

const offerSchema = new mongoose.Schema(
    {
        name: { type: String, required: true, trim: true },
        description: { type: String, trim: true, default: "" },
        offerType: { type: String, enum: ["AUTOMATIC", "BUNDLE"], required: true },
        target: {
            type: String,
            enum: ["SKINAI_ROUTINE", "LOOKAI_KIT", "CATEGORY", "PRODUCTS", "CART"],
            required: true,
        },
        // AUTOMATIC offers
        discountType: {
            type: String,
            enum: ["PERCENTAGE", "FLAT"],
            required: function () { return this.offerType === "AUTOMATIC"; },
        },
        value: {
            type: Number,
            min: 0,
            required: function () { return this.offerType === "AUTOMATIC"; },
        },
        maxDiscount: { type: Number, min: 0 },
        minItems: { type: Number, min: 1 },
        applicableProducts: {
            type: [{ type: mongoose.Schema.Types.ObjectId, ref: "Product" }],
            default: [],
        },
        applicableCategories: {
            type: [{ type: mongoose.Schema.Types.ObjectId, ref: "category" }],
            default: [],
        },
        // BUNDLE offers (LookAI look kits)
        bundlePrice: {
            type: Number,
            min: 0,
            required: function () { return this.offerType === "BUNDLE"; },
        },
        bundleProducts: {
            type: [{ type: mongoose.Schema.Types.ObjectId, ref: "Product" }],
            default: [],
        },
        validFrom: { type: Date, required: true },
        validTo: { type: Date, required: true },
        isActive: { type: Boolean, default: true },
    },
    { timestamps: true }
);

module.exports = mongoose.model("Offer", offerSchema);
