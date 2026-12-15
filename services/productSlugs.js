// Product page URLs (/products/<slug>). New products get a slug from the admin form; this fills in
// any product that has none, and lists active products for the sitemap.
const Product = require("../models/Product");

const toSlug = (text) => String(text || "").toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "")
  .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 120) || "product";

// Gives every product without a slug a unique one; returns how many were set.
async function ensureProductSlugs(limit = 500) {
  const missing = await Product.find({ $or: [{ slug: "" }, { slug: null }, { slug: { $exists: false } }] })
    .select("productname sku").limit(limit).lean();
  let updated = 0;
  for (const product of missing) {
    const base = toSlug(product.productname);
    const candidates = [base, product.sku && `${base}-${toSlug(product.sku)}`, `${base}-${String(product._id).slice(-6)}`].filter(Boolean);
    for (const slug of candidates) {
      if (await Product.exists({ slug, _id: { $ne: product._id } })) continue;
      const result = await Product.updateOne({ _id: product._id, $or: [{ slug: "" }, { slug: null }, { slug: { $exists: false } }] }, { $set: { slug } });
      updated += result.modifiedCount;
      break;
    }
  }
  return updated;
}

async function productSitemapEntries(origin) {
  const products = await Product.find({ productStatus: 1, slug: { $type: "string", $gt: "" } })
    .select("slug updatedAt").sort({ updatedAt: -1 }).limit(45000).lean();
  return products.map(({ slug, updatedAt }) => ({
    loc: `${origin}/products/${encodeURIComponent(slug)}`,
    lastmod: updatedAt ? new Date(updatedAt).toISOString().slice(0, 10) : undefined,
  }));
}

module.exports = { ensureProductSlugs, productSitemapEntries, toSlug };
