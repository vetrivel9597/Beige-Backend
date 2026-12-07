const Product = require("../models/Product");
const Variant = require("../models/ProductVariant");
const Warehouse = require("../models/Warehouse");
const Inventory = require("../models/Inventory");
const StockAdjustment = require("../models/StockAdjustment");

async function planOrderStock(items, session, now = new Date()) {
  const requirements = new Map();
  for (const item of items) {
    const key = `${item.productid}:${item.variantId || ""}`;
    const quantity = (item.productdetails || []).reduce((sum, detail) => sum + Number(detail.quantity || 0), 0);
    if (!Number.isSafeInteger(quantity) || quantity < 1) return null;
    const requested = requirements.get(key);
    requirements.set(key, { productId: item.productid, variantId: item.variantId, quantity: (requested?.quantity || 0) + quantity });
  }
  if (!requirements.size) return null;

  const allocations = [];
  for (const { productId, variantId, quantity } of requirements.values()) {
    const product = await Product.findOne({ _id: productId, productStatus: 1 }).select("quantity variants").session(session).lean();
    if (!product) return null;
    if (!variantId) {
      if (Number(product.quantity || 0) < quantity) return null;
      allocations.push({ source: "product", productId, quantity });
      continue;
    }

    const variant = await Variant.findOne({ _id: variantId, productId }).select("stock").session(session).lean();
    const embedded = product.variants?.find((record) =>
      String(record._id) === String(variantId) && (!record.status || record.status === "ACTIVE"));
    if (!variant && !embedded) return null;

    const batches = await Inventory.find({ productId, variantId }).sort({ expiryDate: 1, _id: 1 }).session(session).lean();
    if (!batches.length) {
      if (Number(variant?.stock ?? embedded?.stock ?? 0) < quantity) return null;
      allocations.push({ source: variant ? "variant" : "embedded", productId, variantId, quantity });
      continue;
    }

    const warehouses = new Set((await Warehouse.find({
      _id: { $in: batches.map(({ warehouseId }) => warehouseId) }, status: "ACTIVE",
    }).select("_id").session(session).lean()).map(({ _id }) => String(_id)));
    let remaining = quantity;
    for (const batch of batches) {
      if (!warehouses.has(String(batch.warehouseId)) || batch.expiryDate <= now || batch.status === "OUT_OF_STOCK") continue;
      const usable = Math.min(batch.available, batch.onHand - (batch.reserved ?? 0), remaining);
      if (usable <= 0) continue;
      allocations.push({ source: "batch", batch, quantity: usable });
      remaining -= usable;
      if (!remaining) break;
    }
    if (remaining) return null;
  }
  return allocations;
}

async function applyOrderStock(allocations, orderId, session) {
  for (const entry of allocations) {
    const { productId, variantId, quantity, batch } = entry;
    let result;
    if (entry.source === "product") {
      result = await Product.updateOne({ _id: productId, quantity: { $gte: quantity } }, { $inc: { quantity: -quantity, __v: 1 } }, { session });
    } else if (entry.source === "variant") {
      result = await Variant.updateOne({ _id: variantId, productId, stock: { $gte: quantity } }, { $inc: { stock: -quantity, __v: 1 } }, { session });
    } else if (entry.source === "embedded") {
      result = await Product.updateOne(
        { _id: productId, variants: { $elemMatch: { _id: variantId, stock: { $gte: quantity } } } },
        { $inc: { "variants.$.stock": -quantity, __v: 1 } }, { session }
      );
    } else {
      const available = batch.available - quantity;
      result = await Inventory.updateOne({ _id: batch._id, available: { $gte: quantity } }, {
        $inc: { onHand: -quantity, available: -quantity, __v: 1 },
        $set: { status: available <= 0 ? "OUT_OF_STOCK" : available <= batch.lowStockThreshold ? "LOW_STOCK" : "IN_STOCK" },
      }, { session });
      await StockAdjustment.create([{
        inventoryId: batch._id,
        productId: batch.productId,
        variantId: batch.variantId,
        warehouseId: batch.warehouseId,
        adjustmentType: "REMOVE",
        quantity,
        previousStock: batch.onHand,
        newStock: batch.onHand - quantity,
        reason: "ORDER_PAID",
        notes: `Order ${orderId}`,
        batchNumber: batch.batchNumber,
      }], { session });
    }
    if (result.matchedCount !== 1) throw new Error("Inventory changed while confirming a paid order.");
  }
}

function recordAllocations(allocations) {
  return (allocations || []).map(({ source, batch, productId, variantId, quantity }) => ({
    source,
    productId: batch?.productId || productId,
    variantId: batch?.variantId || variantId,
    inventoryId: batch?._id,
    quantity,
  }));
}

const restockConflict = (message) => Object.assign(new Error(message), { status: 409 });

async function restockReturn(order, items, warehouseId, returnId, adminId, session) {
  const warehouse = await Warehouse.exists({ _id: warehouseId, status: "ACTIVE" }).session(session);
  if (!warehouse) throw restockConflict("Select an active warehouse for restocking.");
  const allocations = order?.stockAllocations.filter(({ source }) => source === "batch") || [];
  const now = new Date();
  for (const item of items) {
    let remaining = item.quantity;
    for (const allocation of allocations) {
      if (String(allocation.productId) !== String(item.productId) || String(allocation.variantId) !== String(item.variantId)) continue;
      const quantity = Math.min(remaining, allocation.quantity - (allocation.returnedQuantity || 0));
      if (quantity <= 0) continue;
      const batch = await Inventory.findOne({
        _id: allocation.inventoryId,
        productId: item.productId,
        variantId: item.variantId,
        warehouseId,
        expiryDate: { $gt: now },
      }).session(session);
      if (!batch) continue;
      const previousStock = batch.onHand;
      batch.onHand += quantity;
      batch.available = batch.onHand - batch.reserved;
      batch.status = batch.available === 0 ? "OUT_OF_STOCK" : batch.available <= batch.lowStockThreshold ? "LOW_STOCK" : "IN_STOCK";
      await batch.save({ session });
      await StockAdjustment.create([{
        inventoryId: batch._id,
        productId: batch.productId,
        variantId: batch.variantId,
        warehouseId: batch.warehouseId,
        adjustmentType: "ADD",
        quantity,
        previousStock,
        newStock: batch.onHand,
        reason: "RETURN_RECEIVED",
        notes: `Return ${returnId}`,
        batchNumber: batch.batchNumber,
        adjustedBy: adminId,
      }], { session });
      allocation.returnedQuantity = (allocation.returnedQuantity || 0) + quantity;
      remaining -= quantity;
      if (!remaining) break;
    }
    if (remaining) throw restockConflict(`The original unexpired batch for ${item.productName} cannot accept this quantity at the selected warehouse.`);
  }
  await order.save({ session });
}

module.exports = { planOrderStock, applyOrderStock, recordAllocations, restockReturn };
