const mongoose = require('mongoose');

const UsercartSchema = new mongoose.Schema({
    userid: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
    },
    product: [
        {
            productid: {
                type: mongoose.Schema.Types.ObjectId,
                ref: 'Product',
            },
            variantId: { type: String, default: "" },
            aiAttributions: [{
                _id: false,
                scanId: { type: mongoose.Schema.Types.ObjectId, ref: "AIAnalysis", required: true },
                quantity: { type: Number, required: true, min: 1 },
            }],
            quantity: {
                type: String,
                default: "1"
            },
        }
    ],
    processedCheckoutIds: { type: [String], select: false, default: [] },
    promoCode: {
        type: String,
        default: ""

    },
    CouponDiscount: {
        type: Number,
        default: 0
    },
    createdAt: {
        type: Date,
        default: Date.now
    }
}, { optimisticConcurrency: true });
module.exports = mongoose.model("Usercart", UsercartSchema);
