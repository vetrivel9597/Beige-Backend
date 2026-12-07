const Variant = require("../models/ProductVariant");
const Inventory = require("../models/Inventory");
const Warehouse = require("../models/Warehouse");

const stockUnits = (value) => Math.max(0, Math.floor(Number(value) || 0));
const split = (value) => String(value || "").split(/[,|/]/).map((name) => name.trim()).filter(Boolean);

function variantRecord(variant) {
  const type = String(variant.variantType || "").toUpperCase();
  return {
    id: String(variant._id),
    variantId: variant._id,
    type,
    label: variant.variantName || variant.name || variant.shade || variant.size || "Default",
    size: variant.size || (["SIZE", "VOLUME"].includes(type) ? variant.variantName || variant.name || "" : ""),
    shade: variant.shade || (type === "SHADE" ? variant.variantName || variant.name || "" : ""),
    sku: variant.sku || "",
    price: variant.price,
    color: variant.shadeProfile?.hex || null,
    depth: variant.shadeProfile?.depth ?? null,
    shadeProfile: variant.shadeProfile,
    stock: stockUnits(variant.stock),
  };
}

async function loadCatalogVariants(products, { session, now = new Date() } = {}) {
  const ids = products.map(({ _id }) => _id);
  const structuredQuery = Variant.find({ productId: { $in: ids } })
    .select("productId variantName variantType stock sku price shadeProfile")
    .sort({ _id: 1 }).lean();
  const structured = await (session ? structuredQuery.session(session) : structuredQuery);
  const byProduct = new Map();
  for (const variant of structured) {
    const id = String(variant.productId);
    if (!byProduct.has(id)) byProduct.set(id, []);
    byProduct.get(id).push(variantRecord(variant));
  }

  for (const product of products) {
    const id = String(product._id);
    const records = byProduct.get(id) || [];
    const seen = new Set(records.map(({ sku }) => sku).filter(Boolean));
    for (const variant of product.variants || []) {
      if (variant.status && variant.status !== "ACTIVE") continue;
      if (variant.sku && seen.has(variant.sku)) continue;
      records.push(variantRecord(variant));
      if (variant.sku) seen.add(variant.sku);
    }
    byProduct.set(id, records);
  }

  const variantIds = [...byProduct.values()].flat().map(({ variantId }) => variantId);
  if (!variantIds.length) return byProduct;

  const batchesQuery = Inventory.find({ productId: { $in: ids }, variantId: { $in: variantIds } })
    .select("variantId productId warehouseId expiryDate available onHand reserved status").lean();
  const batches = await (session ? batchesQuery.session(session) : batchesQuery);
  const warehouseQuery = Warehouse.find({ _id: { $in: batches.map(({ warehouseId }) => warehouseId) }, status: "ACTIVE" })
    .select("_id").lean();
  const warehouses = new Set((await (session ? warehouseQuery.session(session) : warehouseQuery)).map(({ _id }) => String(_id)));
  const stockByVariant = new Map();
  for (const batch of batches) {
    const key = `${batch.productId}:${batch.variantId}`;
    const usable = batch.expiryDate > now && batch.status !== "OUT_OF_STOCK" && warehouses.has(String(batch.warehouseId));
    const available = Math.min(batch.available, batch.onHand - (batch.reserved ?? 0));
    stockByVariant.set(key, (stockByVariant.get(key) || 0) + (usable ? stockUnits(available) : 0));
  }
  for (const [productId, records] of byProduct) {
    for (const record of records) {
      const key = `${productId}:${record.variantId}`;
      if (stockByVariant.has(key)) record.stock = stockByVariant.get(key);
    }
  }
  return byProduct;
}

function legacyOptions(product) {
  const sizes = split(product.size);
  const shades = split(product.shade);
  const choices = sizes.length ? sizes : shades;
  return (choices.length ? choices : ["Default"]).map((label, index) => ({
    id: `${product._id}-${index}`,
    label,
    size: sizes.length ? label : "",
    shade: !sizes.length && shades.length ? label : "",
    color: !sizes.length && shades.length ? product.shadeColor || null : null,
    sku: product.sku || "",
    stock: stockUnits(product.quantity),
  }));
}

function resolveCartVariant(product, variants, selection = "") {
  const id = String(selection || "");
  const options = variants?.length ? variants : legacyOptions(product);
  if (id) return options.find((option) => option.id === id) || null;
  if (!variants?.length || variants.length === 1) return options[0];
  const available = options.filter((option) => option.stock > 0);
  return available.length === 1 ? available[0] : null;
}

function stockKey(productId, variant) {
  return `${productId}:${variant?.variantId || ""}`;
}

function hasCatalogStock(product, variants) {
  return variants?.length ? variants.some(({ stock }) => stock > 0) : stockUnits(product.quantity) > 0;
}

module.exports = { hasCatalogStock, loadCatalogVariants, resolveCartVariant, stockKey };
