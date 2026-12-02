const mongoose = require("mongoose");

const abandonedCartSchema = new mongoose.Schema(
    {
        userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
        cartId: { type: mongoose.Schema.Types.ObjectId, ref: "Cart", required: true, unique: true },
        items: [
            {
                productId: { type: mongoose.Schema.Types.ObjectId, ref: "Product" },
                quantity: { type: Number, default: 1 },
                price: { type: Number, default: 0 },
            },
        ],
        cartValue: { type: Number, default: 0 },
        lastActivityAt: { type: Date, required: true, index: true },
        status: {
            type: String,
            enum: ["ABANDONED", "REMINDED", "RECOVERED"],
            default: "ABANDONED",
            index: true,
        },
        reminderCount: { type: Number, default: 0 },
        lastReminderAt: Date,
        reminders: [
            {
                channel: { type: String, enum: ["EMAIL", "WHATSAPP"] },
                sentAt: { type: Date, default: Date.now },
                sentBy: { type: mongoose.Schema.Types.ObjectId, ref: "Admin" },
            },
        ],
        recoveredAt: Date,
        recoveredOrderId: { type: mongoose.Schema.Types.ObjectId, ref: "Order" },
    },
    { timestamps: true }
);

module.exports = mongoose.model("AbandonedCart", abandonedCartSchema);
