const Product = require("../models/Product");
const Cart = require("../models/usercart");

const cartError = (status, message) => Object.assign(new Error(message), { status });

async function addProductsToCart(userId, productQuantities) {
  const products = await Product.find({ _id: { $in: [...productQuantities.keys()] }, productStatus: 1 })
    .select("quantity productname").lean();
  const byId = new Map(products.map((product) => [String(product._id), product]));

  for (let attempt = 0; attempt < 4; attempt += 1) {
    const existing = await Cart.findOne({ userid: userId });
    const cart = existing || new Cart({ _id: userId, userid: userId });
    for (const [productId, quantity] of productQuantities) {
      const line = cart.product.find((item) => String(item.productid) === productId);
      const total = Number(line?.quantity || 0) + quantity;
      const product = byId.get(productId);
      if (!product || !Number.isSafeInteger(total) || total > Number(product.quantity)) {
        throw cartError(409, product ? `There isn't enough stock for ${product.productname}.` : "A product in this selection is unavailable.");
      }
      if (line) line.quantity = String(total);
      else cart.product.push({ productid: productId, quantity: String(quantity) });
    }

    try {
      await cart.save();
      return { cart, created: !existing };
    } catch (error) {
      if (error.name !== "VersionError" && (existing || error.code !== 11000)) throw error;
    }
  }
  throw cartError(409, "Your bag changed while adding products. Please try again.");
}

module.exports = { addProductsToCart };
