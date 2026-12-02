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
        discountType: { type: String, enum: ["PERCENTAGE", "FLAT"] },
        value: Number,
        minItems: Number,
        applicableCategories: [{ type: mongoose.Schema.Types.ObjectId, ref: "category" }],
        // BUNDLE offers (LookAI look kits)
        bundlePrice: Number,
        bundleProducts: [{ type: mongoose.Schema.Types.ObjectId, ref: "Product" }],
        validFrom: { type: Date, required: true },
        validTo: { type: Date, required: true },
        isActive: { type: Boolean, default: true },
    },
    { timestamps: true }
);

module.exports = mongoose.model("Offer", offerSchema);
