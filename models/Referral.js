const mongoose = require("mongoose");

const referralSchema = new mongoose.Schema(
    {
        referrer: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
        referee: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, unique: true },
        referralCode: { type: String, required: true },
        status: { type: String, enum: ["PENDING", "REWARDED"], default: "PENDING" },
        rewardAmount: { type: Number, default: 0 },
        rewardedAt: Date,
    },
    { timestamps: true }
);

module.exports = mongoose.model("Referral", referralSchema);
