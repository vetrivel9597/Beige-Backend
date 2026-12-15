const { Schema, model } = require("mongoose");

module.exports = model("StoreCreditEntry", new Schema({
  _id: String,
  userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
  orderId: { type: Schema.Types.ObjectId, ref: "Order", required: true },
  returnId: { type: Schema.Types.ObjectId, ref: "Return", default: null },
  amountPaise: { type: Number, required: true },
  type: { type: String, enum: ["RETURN_REFUND", "PURCHASE", "ORDER_REFUND"], required: true },
}, { timestamps: true }));
