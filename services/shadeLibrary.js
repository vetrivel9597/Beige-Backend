const { createHash } = require("node:crypto");
const Shade = require("../models/Shade");
const Product = require("../models/Product");
const ProductVariant = require("../models/ProductVariant");
const { isLab } = require("../utils/shadeColor");

function legacyShade(variant) {
  return {
    ...variant.shadeProfile,
    _id: variant._id,
    name: variant.variantName || variant.sku || "Shade",
    code: variant.sku || "",
    variantIds: [variant._id],
    legacy: true,
  };
}

function publicShade(shade, variantIds = shade.variantIds) {
  const { _id, name, code, hex, lab, undertone, depth, finish, colorFamily, swatchUrl, legacy } = shade;
  return { _id, name, code, hex, lab, undertone, depth, finish, colorFamily, swatchUrl, variantIds, legacy };
}

async function loadVariantShades(variants, { session } = {}) {
  if (!variants.length) return new Map();
  const ids = variants.map(({ _id }) => _id);
  const legacyIds = variants.filter(({ shadeProfile }) => shadeProfile).map(({ _id }) => _id);
  // A central record with the original variant ID supersedes that variant's old profile.
  // Keep that marker even after unlinking or deleting an adopted shade.
  const query = Shade.find({ $or: [{ variantIds: { $in: ids }, "variantIds.0": { $exists: true } }, { _id: { $in: legacyIds } }] }).lean();
  const shades = await (session ? query.session(session) : query);
  const superseded = new Set(shades.map(({ _id }) => String(_id)));
  const byVariant = new Map();
  for (const shade of shades) {
    if (!shade.deleted) {
      const profile = publicShade(shade);
      for (const id of shade.variantIds) byVariant.set(String(id), profile);
    }
  }
  for (const variant of variants) {
    const id = String(variant._id);
    if (variant.shadeProfile && !superseded.has(id) && !byVariant.has(id)) {
      byVariant.set(id, legacyShade(variant));
    }
  }
  return byVariant;
}

async function beautyShadeVariants(ids) {
  if (ids?.length === 0) return [];
  const structuredOwners = ids && await ProductVariant.distinct("productId", { _id: { $in: ids } });
  const products = await Product.find({
    productType: "BEAUTY",
    ...(ids ? { $or: [{ _id: { $in: structuredOwners } }, { "variants._id": { $in: ids } }] } : {}),
  }).select("productname productType variants").lean();
  const structured = await ProductVariant.find({ productId: { $in: products.map(({ _id }) => _id) } })
    .select("variantName variantType sku productId shadeProfile").sort({ _id: 1 }).lean();
  const byProduct = new Map();
  for (const variant of structured) {
    const id = String(variant.productId);
    if (!byProduct.has(id)) byProduct.set(id, []);
    byProduct.get(id).push(variant);
  }
  const selected = ids && new Set(ids.map(String));
  return products.flatMap(({ variants, ...productId }) => {
    const records = byProduct.get(String(productId._id)) || [];
    const seen = new Set(records.map(({ sku }) => sku).filter(Boolean));
    const linked = [...records];
    for (const variant of variants || []) {
      if (variant.status && variant.status !== "ACTIVE" || variant.sku && seen.has(variant.sku)) continue;
      linked.push({ ...variant, variantName: variant.name || variant.shade || "Default" });
      if (variant.sku) seen.add(variant.sku);
    }
    return linked.filter(({ _id, variantType }) => String(variantType).toUpperCase() === "SHADE" &&
      (!selected || selected.has(String(_id)))).map((variant) => ({ ...variant, productId }));
  });
}

function isMatchingShade(profile) {
  return isLab(profile?.lab) && /^#[a-f0-9]{6}$/i.test(profile.hex);
}

function shadeRevision(profile) {
  if (!isMatchingShade(profile)) return null;
  const { _id, name, code, hex, lab: { l, a, b }, undertone, depth, finish, colorFamily, swatchUrl } = profile;
  return createHash("sha256").update(JSON.stringify([
    _id, name, code, hex, l, a, b, undertone, depth, finish, colorFamily, swatchUrl,
  ])).digest("base64url");
}

module.exports = { legacyShade, publicShade, loadVariantShades, beautyShadeVariants, isMatchingShade, shadeRevision };
