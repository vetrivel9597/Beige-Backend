const assert = require("node:assert/strict");
const { randomBytes } = require("node:crypto");
const { once } = require("node:events");
const { mkdtemp, writeFile, rm } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const express = require("express");
const mongoose = require("mongoose");
const Product = require("../models/Product");
const { productPage } = require("../services/productPage");

const uri = process.env.BEIGE_TEST_MONGO_URI;

test("product pages render public content and structured data before the storefront loads", { skip: !uri }, async (t) => {
  await mongoose.connect(uri, { dbName: "test_product_page_" + randomBytes(8).toString("hex") });
  t.after(async () => {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
  process.env.FRONTEND_URL = "https://beige.example.test";
  process.env.BACKEND_URL = "https://api.example.test";
  const build = await mkdtemp(path.join(tmpdir(), "beige-product-page-"));
  t.after(() => rm(build, { recursive: true, force: true }));
  await writeFile(path.join(build, "index.html"),
    '<!doctype html><html lang="en"><head><title>Beige</title><meta name="description" content="Shop Beige"></head><body><div id="root"></div></body></html>');
  const app = express();
  app.get("/products/:slug", productPage(build));
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const url = `http://127.0.0.1:${server.address().port}/products/`;
  const product = await Product.create({
    slug: "cleanser", productname: "Cleanser </script>", description: "<p>Gentle wash</p>",
    productimages: [{ media: "/products/cleanser.jpg" }], productStatus: 1, price: "500", quantity: 3,
  });
  await Product.create({ slug: "draft", productname: "Draft", productStatus: 0 });

  for (const key of [product.slug, product.id]) {
    const response = await fetch(url + key);
    assert.equal(response.status, 200);
    const page = await response.text();
    assert.match(page, /<h1>Cleanser &lt;\/script&gt;<\/h1>/);
    assert.match(page, /Gentle wash/);
    assert.match(page, /https:\/\/api.example.test\/products\/cleanser.jpg/);
    assert.match(page, /https:\/\/beige.example.test\/products\/cleanser/);
    const json = JSON.parse(page.match(/application\/ld\+json">([^<]+)<\/script>/)[1]);
    assert.equal(json.name, "Cleanser </script>");
    assert.equal(json.offers.lowPrice, 500);
    assert.equal(json.offers.availability, "https://schema.org/InStock");
  }
  assert.equal((await fetch(url + "draft")).status, 404);
});
