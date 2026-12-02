const mongoose = require("mongoose");

const cartItemSchema = new mongoose.Schema(
  {
    productId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Product",
      required: true,
    },
    variantId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "ProductVariant",
    },
    quantity: {
      type: Number,
      required: true,
      min: 1,
      default: 1,
    },
    // Unit price at the time the item was added to the cart
    price: {
      type: Number,
      required: true,
      min: 0,
    },
  },
  { _id: true }
);

const cartSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      unique: true, // one active cart per customer
      index: true,
    },
    items: [cartItemSchema],
  },
  { timestamps: true } // updatedAt is what the abandoned-cart sync reads
);

module.exports = mongoose.model("Cart", cartSchema);