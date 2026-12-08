const Product = require("../models/Product");
const { loadCatalogVariants, resolveCartVariant, stockKey } = require("./catalogVariants");
const Cart = require("../models/usercart");

const cartError = (status, message) => Object.assign(new Error(message), { status });

async function addProductsToCart(userId, productQuantities, scanId, selections = new Map()) {
  const products = await Product.find({ _id: { $in: [...productQuantities.keys()] }, productStatus: 1 })
    .select("quantity productname variants size shade sku").lean();
  const byId = new Map(products.map((product) => [String(product._id), product]));
  const options = await loadCatalogVariants(products);

  for (let attempt = 0; attempt < 4; attempt += 1) {
    const existing = await Cart.findOne({ userid: userId });
    const cart = existing || new Cart({ _id: userId, userid: userId });
    for (const [productId, quantity] of productQuantities) {
      const product = byId.get(productId);
      if (!product) throw cartError(409, "A product in this selection is unavailable.");
      const option = resolveCartVariant(product, options.get(productId), selections.get(productId));
      if (!option) throw cartError(409, `Choose an available size or shade for ${product.productname}.`);

      const matches = cart.product.filter((item) => String(item.productid) === productId);
      const line = matches.find((item) => {
        const existing = resolveCartVariant(product, options.get(productId), item.variantId);
        return existing?.id === option.id;
      });
      const shared = matches.reduce((total, item) => {
        const existing = resolveCartVariant(product, options.get(productId), item.variantId);
        return existing && stockKey(productId, existing) === stockKey(productId, option)
          ? total + (Number(item.quantity) || 0)
          : total;
      }, 0);
      const total = Number(line?.quantity || 0) + quantity;
      if (!Number.isSafeInteger(total) || shared + quantity > option.stock) {
        throw cartError(409, `There isn't enough stock for ${product.productname} · ${option.label}.`);
      }
      if (line) {
        line.quantity = String(total);
        line.variantId = option.id;
        if (scanId) {
          const attribution = line.aiAttributions.find((entry) => String(entry.scanId) === String(scanId));
          if (attribution) attribution.quantity += quantity;
          else line.aiAttributions.push({ scanId, quantity });
        }
      } else {
        cart.product.push({
          productid: productId,
          variantId: option.id,
          quantity: String(quantity),
          aiAttributions: scanId ? [{ scanId, quantity }] : [],
        });
      }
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

function trimAttributions(line, remaining) {
  let limit = remaining;
  line.aiAttributions = (line.aiAttributions || []).flatMap((entry) => {
    const quantity = Math.min(entry.quantity, limit);
    limit -= quantity;
    return quantity > 0 ? [{ scanId: entry.scanId, quantity }] : [];
  });
}

async function removePurchasedItems(userId, checkoutId, snapshot, session) {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const cart = await Cart.findOne({ userid: userId }).session(session || null).select("+processedCheckoutIds");
    if (!cart || cart.processedCheckoutIds.includes(checkoutId)) return;
    const purchased = new Map((snapshot.cartItems || []).map((item) => [String(item.lineId), item]));
    const legacy = new Map((snapshot.product || []).map((item) => [String(item.productid), {
      quantity: (item.productdetails || []).reduce((total, entry) => total + (Number(entry.quantity) || 0), 0),
      aiAttributions: [],
    }]));
    for (const line of [...cart.product]) {
      const item = snapshot.cartItems ? purchased.get(String(line._id)) : legacy.get(String(line.productid));
      if (!item) continue;
      const quantity = Number(line.quantity) - item.quantity;
      if (quantity <= 0) {
        cart.product.pull(line._id);
        continue;
      }
      line.quantity = String(quantity);
      const byScan = new Map((item.aiAttributions || []).map((entry) => [String(entry.scanId), entry.quantity]));
      line.aiAttributions = (line.aiAttributions || []).flatMap((entry) => {
        const remaining = entry.quantity - (byScan.get(String(entry.scanId)) || 0);
        return remaining > 0 ? [{ scanId: entry.scanId, quantity: remaining }] : [];
      });
      trimAttributions(line, quantity);
    }
    if (!cart.product.length || cart.promoCode === snapshot.promoCode) {
      cart.promoCode = "";
      cart.CouponDiscount = 0;
    }
    cart.processedCheckoutIds.push(checkoutId);
    try {
      await cart.save({ session });
      return;
    } catch (error) {
      if (error.name !== "VersionError") throw error;
    }
  }
  throw cartError(409, "The bag changed while checkout was being completed.");
}

module.exports = { addProductsToCart, trimAttributions, removePurchasedItems };
