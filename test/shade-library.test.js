const assert = require("node:assert/strict");
const { randomBytes } = require("node:crypto");
const { test } = require("node:test");
const { Writable } = require("node:stream");
const express = require("express");
const mongoose = require("mongoose");
const sharp = require("sharp");
const admin = require("../Controllers/AdminController/ShadeController");
const storefront = require("../Controllers/StorefrontShadesController");
const cloudinary = require("../config/cloudinary");
const Product = require("../models/Product");
const ProductVariant = require("../models/ProductVariant");
const ProductAiTags = require("../models/ProductAiTags");
const Shade = require("../models/Shade");
const { loadCatalogVariants, resolveCartVariant } = require("../services/catalogVariants");
const { previewLookShades, monkSwatches } = require("../services/lookShadeMatching");
const { matchLookKit, getMatchedSelections } = require("../services/lookMatchedKits");
const { hexToLab, labToHex, isLabConsistent } = require("../utils/shadeColor");
const { deltaE2000 } = require("../utils/ciede2000");
const { inspectSwatch } = require("../utils/swatchPhoto");

const uri = process.env.BEIGE_TEST_MONGO_URI;

test("HEX and LAB conversions round-trip and reject out-of-gamut LAB", () => {
  const hex = "#AD7353";
  const lab = hexToLab(hex);
  assert.equal(labToHex(lab), hex);
  assert.equal(deltaE2000(hexToLab(labToHex(lab)), lab), 0);
  assert.equal(isLabConsistent(hex, lab), true);
  assert.equal(isLabConsistent("#FFFFFF", lab), false);
  assert.equal(labToHex({ l: 50, a: 200, b: 200 }), null);
});

test("swatch measurement samples the centre and rejects transparent or invalid images", async () => {
  const centre = await sharp({ create: { width: 4, height: 4, channels: 3, background: "#AD7353" } }).png().toBuffer();
  const photo = await sharp({ create: { width: 20, height: 20, channels: 3, background: "#0000FF" } })
    .composite([{ input: centre, gravity: "centre" }]).png().toBuffer();
  const measured = await inspectSwatch(photo);
  assert.equal(measured.hex, "#AD7353");
  assert.deepEqual(measured.lab, hexToLab("#AD7353"));

  const transparent = await sharp({ create: { width: 4, height: 4, channels: 4, background: "#0000" } }).png().toBuffer();
  await assert.rejects(inspectSwatch(transparent), /Transparent/);
  await assert.rejects(inspectSwatch(Buffer.from("not an image")));
});

test("shade CRUD keeps the storefront, purchase options and LookAI in sync", { skip: !uri }, async (t) => {
  process.env.JWT_SECRET = randomBytes(32).toString("hex");
  await mongoose.connect(uri, { dbName: "test_shade_library_" + randomBytes(8).toString("hex") });
  t.after(async () => {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });

  t.mock.method(cloudinary.uploader, "upload_stream", (_options, callback) => new Writable({
    write(chunk, _encoding, done) {
      assert.ok(chunk.length > 0);
      done();
    },
    final(done) {
      callback(null, { secure_url: "https://images.example.com/uploaded.png", public_id: "test/swatch" });
      done();
    },
  }));

  const app = express();
  app.use(express.json());
  app.get("/shades", admin.list);
  app.get("/shades/:id", admin.get);
  app.post("/shades/measure", admin.upload, admin.measure);
  app.post("/shades", admin.upload, admin.create);
  app.put("/shades/:id", admin.upload, admin.update);
  app.delete("/shades/:id", admin.remove);
  app.get("/products/:productId/variants", storefront.productVariants);
  app.get("/try-on", storefront.list);
  app.use((error, req, res, next) => res.status(error.status || 500).json({ status: false, message: error.message }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));

  async function request(path, method = "GET", body) {
    const multipart = body instanceof FormData;
    const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      method,
      ...(body && { body: multipart ? body : JSON.stringify(body) }),
      ...(body && !multipart && { headers: { "Content-Type": "application/json" } }),
    });
    return { status: response.status, data: await response.json() };
  }

  const product = await Product.create({
    productname: "Test Foundation", productType: "BEAUTY", productStatus: 1, pagelink: "test-foundation",
    ingredients: [{ name: "Water" }],
    variants: [{ name: "Embedded", variantType: "SHADE", sku: "EMBEDDED", stock: 3, price: 34 }],
  });
  const skinCare = await Product.create({ productname: "Skin Care", productType: "SKIN_CARE" });
  const [variant, legacyVariant, nonBeauty] = await Promise.all([
    ProductVariant.create({ productId: product._id, variantName: "Original", sku: "SKU1", variantType: "SHADE", stock: 5, price: 120 }),
    ProductVariant.create({ productId: product._id, variantName: "Legacy", sku: "LEGACY", variantType: "SHADE", stock: 2, price: 85,
      shadeProfile: { hex: "#000000", lab: hexToLab("#000000"), undertone: "neutral", finish: "satin", depth: 10 } }),
    ProductVariant.create({ productId: skinCare._id, variantName: "Other", sku: "SKU2", variantType: "SHADE", stock: 1, price: 1 }),
    ProductAiTags.create({ productId: product._id, productType: "BEAUTY", beauty: { productRole: "foundation" } }),
  ]);
  const legacyId = legacyVariant.id;
  const embeddedId = product.variants[0].id;
  const lab = hexToLab(monkSwatches[4]);
  const draft = {
    name: "Honey", code: " H05 ", depth: 5, undertone: "neutral", finish: "satin",
    hex: monkSwatches[4], lab, swatchUrl: "https://images.example.com/honey.png", variantIds: [variant.id, embeddedId],
  };
  const settings = { perfectLimit: 3, closeLimit: 6, neutralFallback: true, alternatives: 0 };
  const recipe = { _id: new mongoose.Types.ObjectId(), updatedAt: new Date(), steps: [
    { _id: new mongoose.Types.ObjectId(), productId: product._id, variantId: variant._id,
      title: "Foundation", role: "foundation", required: true, colorRule: { mode: "skin" } },
  ] };
  const preview = () => previewLookShades(recipe, 5, "neutral", settings);
  const currentVariant = async () => (await request(`/products/${product.id}/variants`))
    .data.product.sellableVariants.find(({ id }) => id === variant.id);

  assert.equal((await request("/shades", "POST", { ...draft, lab: { l: "", a: 0, b: 0 } })).status, 400);
  assert.equal((await request("/shades", "POST", { ...draft, hex: "#FFFFFF" })).status, 400);
  assert.equal((await request("/shades", "POST", { ...draft, swatchUrl: "" })).status, 400);
  assert.equal((await request("/shades", "POST", { ...draft, depth: 5.5 })).status, 400);
  assert.equal((await request("/shades", "POST", { ...draft, variantIds: [nonBeauty.id] })).status, 400);
  assert.equal((await request("/shades", "POST", { ...draft, variantIds: [legacyId] })).status, 409);
  assert.equal((await preview()).steps[0].status, "no-close-shade");
  assert.equal((await request("/shades")).data.shades[0]._id, legacyId);

  const photo = await sharp({ create: { width: 4, height: 4, channels: 3, background: "#AD7353" } }).png().toBuffer();
  const form = new FormData();
  form.append("swatch", new Blob([photo], { type: "image/png" }), "swatch.png");
  const measurement = await request("/shades/measure", "POST", form);
  assert.equal(measurement.status, 200, measurement.data.message);
  assert.deepEqual(measurement.data.lab, hexToLab("#AD7353"));
  form.append("shade", JSON.stringify(draft));
  const created = await request("/shades", "POST", form);
  assert.equal(created.status, 201, created.data.message);
  const { shade } = created.data;
  assert.equal(shade.swatchUrl, "https://images.example.com/uploaded.png");
  assert.equal(shade.swatchPublicId, "test/swatch");
  assert.deepEqual(shade.lab, lab);
  assert.deepEqual((await request(`/shades/${shade._id}`)).data.shade, shade);
  assert.deepEqual((await request("/shades")).data.shades.map(({ depth }) => depth), [5, 10]);
  assert.equal((await request("/shades", "POST", { ...draft, variantIds: [] })).status, 409);
  assert.equal((await request("/shades", "POST", { ...draft, code: "Other" })).status, 409);
  for (const code of ["Free1", "Free2"]) {
    assert.equal((await request("/shades", "POST", { ...draft, code, variantIds: [] })).status, 201);
  }

  const storefrontVariant = await currentVariant();
  assert.equal(storefrontVariant.id, variant.id);
  assert.equal(storefrontVariant.sku, "SKU1");
  assert.equal(storefrontVariant.price, 120);
  assert.equal(storefrontVariant.stock, 5);
  assert.equal(storefrontVariant.label, "Honey");
  assert.equal(storefrontVariant.shadeCode, "H05");
  assert.equal((await request("/try-on")).data.shades[0].swatchUrl, shade.swatchUrl);
  const firstResult = (await preview()).steps[0];
  assert.equal(firstResult.shades[0].deltaE, 0);
  assert.equal(firstResult.shades[0].id, variant.id);
  const match = await matchLookKit(recipe, { monk: 5, undertone: "neutral" }, [], {});
  assert.ok(match.token, JSON.stringify(match));
  assert.equal((await getMatchedSelections(recipe, match.token, null)).get(product.id), variant.id);
  const manualRecipe = { ...recipe, steps: [{ ...recipe.steps[0], colorRule: { mode: "manual" } }] };
  const manualMatch = await matchLookKit(manualRecipe, { monk: 5, undertone: "neutral" }, [], {});
  assert.equal(manualMatch.result.steps[0].chosen.shadeCode, "H05");

  const updated = await request(`/shades/${shade._id}`, "PUT", {
    ...shade, name: "New shade name", hex: "#000000", lab: hexToLab("#000000"), variantIds: [variant.id],
  });
  assert.equal(updated.status, 200, updated.data.message);
  assert.equal((await currentVariant()).label, "New shade name");
  assert.equal((await preview()).steps[0].status, "no-close-shade");
  await assert.rejects(getMatchedSelections(recipe, match.token, null), { status: 409 });
  assert.equal((await request(`/shades/${shade._id}`, "DELETE", { version: shade.version })).status, 409);
  assert.equal((await request(`/shades/${shade._id}`, "DELETE", { version: updated.data.shade.version })).status, 409);
  const unlinked = await request(`/shades/${shade._id}`, "PUT", {
    ...updated.data.shade, variantIds: [], version: updated.data.shade.version,
  });
  assert.equal(unlinked.status, 200, unlinked.data.message);
  assert.equal((await request(`/shades/${shade._id}`, "DELETE", { version: unlinked.data.shade.version })).status, 200);
  assert.equal((await currentVariant()).label, "Original");
  assert.equal((await currentVariant()).color, null);
  assert.equal((await request(`/shades/${shade._id}`)).status, 404);
  assert.equal(await Shade.exists({ _id: shade._id }), null);
  const catalog = await loadCatalogVariants([product]);
  assert.equal(resolveCartVariant(product, catalog.get(product.id), variant.id).stock, 5);
  assert.equal(catalog.get(product.id).find(({ id }) => id === embeddedId).label, "Embedded");

  const adopted = await request(`/shades/${legacyId}`, "PUT", {
    ...draft, code: "LEGACY", variantIds: [], version: null,
  });
  assert.equal(adopted.status, 200, adopted.data.message);
  assert.deepEqual((await request("/try-on")).data.shades, []);
  assert.equal((await request(`/shades/${legacyId}`, "DELETE", { version: adopted.data.shade.version })).status, 200);
  assert.equal((await request(`/shades/${legacyId}`)).status, 404);
  assert.deepEqual((await request("/try-on")).data.shades, []);
  const simultaneous = await Promise.all(["LEGACY", "CLAIM"].map((code) =>
    request("/shades", "POST", { ...draft, code, variantIds: [legacyId] })));
  assert.deepEqual(simultaneous.map(({ status }) => status).sort(), [201, 409]);
});
