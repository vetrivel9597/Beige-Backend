const fs = require("node:fs/promises");
const path = require("node:path");
const sanitizeHtml = require("sanitize-html");
const { isObjectIdOrHexString } = require("mongoose");
const Product = require("../models/Product");
const { getCatalogMetadata } = require("./catalogMetadata");

const escape = (text) => String(text ?? "").replace(/[&<>"']/g, (character) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]);
const plain = (value) => sanitizeHtml(String(value || ""), { allowedTags: [], allowedAttributes: {} })
  .replace(/&(amp|lt|gt);/g, (_, entity) => ({ amp: "&", lt: "<", gt: ">" })[entity])
  .replace(/\s+/g, " ").trim();

function publicImage(product, origin) {
  const source = product.productimages?.find(({ media }) => media)?.media;
  if (!source) return "";
  try {
    const url = new URL(source, origin);
    return /^https?:$/.test(url.protocol) ? url.href : "";
  } catch { return ""; }
}

function render(template, product, origin, assetOrigin) {
  const url = `${origin}/products/${encodeURIComponent(product.slug || String(product._id))}`;
  const title = product.metaTitle || product.pagemetatitle || `${product.productname} | Beige`;
  const description = plain(product.metaDescription || product.pagemetadescription || product.description).slice(0, 160);
  const image = publicImage(product, assetOrigin);
  const retail = product.sellingPrice || product.final_price || product.price;
  const variants = product.sellableVariants.length ? product.sellableVariants : [{ price: retail, stock: product.quantity }];
  const priced = variants.filter(({ price }) => Number.isFinite(Number(price ?? retail)) && Number(price ?? retail) > 0);
  const prices = priced.map(({ price }) => Number(price ?? retail));
  const available = variants.some(({ stock }) => Number(stock) > 0);
  const data = {
    "@context": "https://schema.org", "@type": "Product", name: product.productname, url,
    brand: { "@type": "Brand", name: "Beige" },
    ...(description && { description }), ...(image && { image: [image] }), ...(product.sku && { sku: product.sku }),
    ...(prices.length && { offers: { "@type": "AggregateOffer", priceCurrency: "INR", lowPrice: Math.min(...prices),
      highPrice: Math.max(...prices), offerCount: prices.length, availability: "https://schema.org/" + (available ? "InStock" : "OutOfStock"), url } }),
    ...(product.reviewCount > 0 && { aggregateRating: { "@type": "AggregateRating", ratingValue: Number(product.averageRating.toFixed(1)),
      reviewCount: product.reviewCount } }),
  };
  const meta = (key, content, attribute = "property") => content
    ? `<meta data-beige-product-head ${attribute}="${key}" content="${escape(content)}">` : "";
  const tags = [
    `<title data-beige-product-head>${escape(title)}</title>`,
    meta("description", description, "name"),
    `<link data-beige-product-head rel="canonical" href="${escape(url)}">`,
    meta("og:type", "product"), meta("og:title", title), meta("og:url", url),
    meta("og:description", description), meta("og:image", image),
    `<script data-beige-product-head type="application/ld+json">${JSON.stringify(data).replace(/</g, "\\u003c")}</script>`,
  ].join("\n");
  const money = new Intl.NumberFormat("en-IN", { currency: "INR", style: "currency" });
  const body = `<main><a href="/">Beige</a><h1>${escape(product.productname)}</h1>
    ${image ? `<img src="${escape(image)}" width="320" alt="${escape(product.productname)}">` : ""}
    ${description ? `<p>${escape(plain(product.description) || description)}</p>` : ""}
    ${prices.length ? `<p>${escape(money.format(Math.min(...prices)))}</p>` : ""}
    <p>${available ? "In stock" : "Out of stock"}</p>
    ${product.howToUse ? `<h2>How to use</h2><p>${escape(plain(product.howToUse))}</p>` : ""}
    ${product.ingredientList.length ? `<h2>Ingredients</h2><p>${escape(product.ingredientList.join(", "))}</p>` : ""}
  </main>`;
  // Retain the generic metadata so SPA navigation can restore it when leaving the product.
  return template.replace(/<title>([^<]*)<\/title>/, '<meta data-beige-default-title content="$1">')
    .replace(/<meta name="description" content="([^"]*)"\s*\/?>/, '<meta data-beige-default content="$1">')
    .replace("</head>", () => tags + "</head>")
    .replace('<div id="root"></div>', () => '<div id="root">' + body + '</div>');
}

function productPage(storefrontBuild) {
  return async (req, res, next) => {
    if (!req.accepts("html")) return next();
    const slug = req.params.slug;
    try {
      const match = /^[a-z0-9-]{1,140}$/.test(slug) ? { slug } : null;
      let item = match && await Product.findOne({ ...match, productStatus: 1 }).select("-costPrice").lean();
      if (!item && isObjectIdOrHexString(slug)) {
        item = await Product.findOne({ _id: slug, productStatus: 1 }).select("-costPrice").lean();
      }
      if (!item) return res.status(404).type("html").send('<!doctype html><html lang="en"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Product unavailable | Beige</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f7f3ed;color:#2f2822;font-family:system-ui,sans-serif;text-align:center}h1{font:400 32px Georgia,serif}a{display:inline-block;margin-top:8px;padding:12px 24px;border-radius:99px;background:#6f533b;color:#fff;text-decoration:none}</style><main><h1>Product unavailable</h1><a href="/">Browse Beige</a></main></html>');
      const [template, [product]] = await Promise.all([
        fs.readFile(path.join(storefrontBuild, "index.html"), "utf8"), getCatalogMetadata([item]),
      ]);
      const origin = new URL(process.env.FRONTEND_URL).origin;
      const assetOrigin = new URL(process.env.BACKEND_URL || origin).origin;
      return res.type("html").send(render(template, product, origin, assetOrigin));
    } catch (error) {
      if (error.code === "ENOENT") return next();
      return next(error);
    }
  };
}

module.exports = { productPage };
