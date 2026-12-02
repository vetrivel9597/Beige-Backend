const mongoose = require("mongoose");

// Single-document collection: there is only ever one program configuration.
const referralSettingsSchema = new mongoose.Schema(
    {
        isEnabled: { type: Boolean, default: false },
        referrerRewardType: { type: String, enum: ["FLAT", "PERCENTAGE"], default: "FLAT" },
        referrerRewardValue: Number,
        refereeRewardType: { type: String, enum: ["FLAT", "PERCENTAGE"], default: "FLAT" },
        refereeRewardValue: Number,
        minOrderValue: Number,
        maxReferralsPerUser: Number,
    },
    { timestamps: true }
);

module.exports = mongoose.model("ReferralSettings", referralSettingsSchema);
