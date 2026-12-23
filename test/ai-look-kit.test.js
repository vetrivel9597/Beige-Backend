const assert = require("node:assert/strict");
const { randomBytes } = require("node:crypto");
const { test } = require("node:test");
const mongoose = require("mongoose");
const Product = require("../models/Product");
const ProductAiTags = require("../models/ProductAiTags");
const ProductVariant = require("../models/ProductVariant");
const Ingredients = require("../models/ProductIngredients");
const Safety = require("../models/AISafetyRules");
const { defaultRules } = require("../services/aiSafety");
const { matchLookKit, getMatchedSelections } = require("../services/lookMatchedKits");
const { monkSwatches, previewLookShades } = require("../services/lookShadeMatching");
const { hexToLab } = require("../utils/shadeColor");

const uri = process.env.BEIGE_TEST_MONGO_URI;

test("LookAI filters unsafe and unavailable picks and rechecks list rules at add to cart", { skip: !uri }, async (t) => {
  process.env.JWT_SECRET = randomBytes(32).toString("hex");
  await mongoose.connect(uri, { dbName: "test_look_kit_" + randomBytes(8).toString("hex") });
  t.after(async () => {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });

  async function addProduct(name, role, { tags = [], shade, stock = 3 } = {}) {
    const product = await Product.create({ productname: name, productType: "BEAUTY", productStatus: 1,
      pagelink: name, quantity: stock });
    await ProductAiTags.create({ productId: product._id, productType: "BEAUTY", beauty: { productRole: role }, safetyTags: tags });
    await Ingredients.create({ productId: product._id, ingredientList: ["Water"] });
    if (shade) {
      await ProductVariant.create({ productId: product._id, variantType: "SHADE", variantName: name,
        sku: name, price: 100, stock, shadeProfile: {
          hex: shade, lab: hexToLab(shade), undertone: "neutral", finish: "matte", depth: 5,
        },
      });
    }
    return product;
  }

  const first = await addProduct("first", "primer", { tags: ["strong-exfoliant"] });
  const second = await addProduct("second", "blush", { tags: ["strong-exfoliant"] });
  const unsafe = await addProduct("unsafe", "lipstick", { tags: ["retinoid"] });
  await addProduct("empty", "foundation", { shade: monkSwatches[4], stock: 0 });
  await addProduct("wrong", "foundation", { shade: "#FFFFFF" });
  const pin = (product, role, required) => ({ _id: new mongoose.Types.ObjectId(),
    title: role, productId: product._id, role, required, colorRule: { mode: "manual" } });
  const recipe = { _id: new mongoose.Types.ObjectId(), updatedAt: new Date(), steps: [
    pin(first, "primer", true), pin(second, "blush", false),
    pin(unsafe, "lipstick", false), { _id: new mongoose.Types.ObjectId(), title: "Foundation",
      role: "foundation", required: false, colorRule: { mode: "skin" } },
  ] };
  const profile = { flags: ["pregnant"] };
  const tone = { monk: 5, undertone: "neutral" };
  recipe.steps[0].placements = [
    { feature: "eyeShape", shape: "hooded", instruction: "Blend with the eye open." },
    { feature: "eyeShape", shape: "almond", instruction: "Blend along the outer edge." },
  ];
  const before = await matchLookKit(recipe, tone, [], profile, null, { eyeShape: "Hooded" });
  assert.deepEqual(before.result.steps[0].placementNotes, ["Blend with the eye open."]);
  assert.equal(before.result.steps[2].chosen, undefined);
  assert.equal(before.result.steps[3].status, "no-close-shade");
  assert.ok(before.token);

  await Safety.create({ _id: "recommendations", version: 2, revision: 1, rules: [
    ...defaultRules(), { id: "look-one", name: "One exfoliant", module: "look", active: true,
      condition: { logic: "all", groups: [] }, actions: [{ type: "keep_one", values: ["strong exfoliant"] }] },
  ] });
  await assert.rejects(getMatchedSelections(recipe, before.token, new mongoose.Types.ObjectId()), { status: 409 });
  const after = await matchLookKit(recipe, tone, [], profile, null);
  assert.equal(after.result.steps[0].chosen.productId, first.id);
  assert.equal(after.result.steps[1].status, "safety-blocked");
  assert.ok(after.excluded.some(({ ruleIds }) => ruleIds.includes("look-one")));
  assert.equal((await getMatchedSelections(recipe, after.token, new mongoose.Types.ObjectId())).size, 1);
  const withoutTone = await matchLookKit(recipe, { monk: null, undertone: null }, [], profile, null);
  assert.equal(withoutTone.result.steps[3].status, "tone-required");
  assert.equal(withoutTone.result.steps[2].chosen, undefined);
  recipe.steps[3].required = true;
  const incomplete = await matchLookKit(recipe, { monk: null, undertone: null }, [], profile, null);
  assert.equal(incomplete.result.kitAvailable, false);
  await assert.rejects(getMatchedSelections(recipe, incomplete.token, new mongoose.Types.ObjectId()), { status: 409 });
  assert.equal((await getMatchedSelections(recipe, incomplete.token, new mongoose.Types.ObjectId(), first.id)).size, 1);
  await assert.rejects(getMatchedSelections(recipe, incomplete.token, new mongoose.Types.ObjectId(), unsafe.id), { status: 400 });

  const [available, unavailable] = await Promise.all([
    addProduct("preview-lip", "lipstick", { shade: "#94334B" }),
    addProduct("preview-sold-out", "lipstick", { shade: "#75302A", stock: 0 }),
  ]);
  const manualSteps = await Promise.all([available, unavailable].map(async (product) => ({
    ...pin(product, "lipstick", true),
    variantId: (await ProductVariant.findOne({ productId: product._id }))._id,
  })));
  const adminPreview = await previewLookShades({ steps: manualSteps }, tone.monk, tone.undertone, {}, { includeManualShades: true });
  assert.equal(adminPreview.steps[0].shades[0].hex, "#94334B");
  assert.deepEqual(adminPreview.steps[1].shades, []);
  const publicMatch = await previewLookShades({ steps: manualSteps }, tone.monk, tone.undertone, {});
  assert.deepEqual(publicMatch.steps.map(({ shades }) => shades), [[], []]);

  // A pinned shade that does not suit gives way to an in-stock match, even with another finish.
  const [pinned, better] = await Promise.all([
    addProduct("pinned-base", "foundation", { shade: "#292420" }),
    addProduct("better-base", "foundation", { shade: monkSwatches[4] }),
  ]);
  const step = { ...pin(pinned, "foundation", true), finish: "dewy", colorRule: { mode: "skin" },
    variantId: (await ProductVariant.findOne({ productId: pinned._id }))._id };
  const limits = { perfectLimit: 3, closeLimit: 6, alternatives: 2, neutralFallback: true };
  const allowedProducts = new Set([pinned.id, better.id]);
  const swapped = await previewLookShades({ steps: [step] }, 5, "neutral", limits, { allowedProducts });
  assert.equal(swapped.steps[0].shades[0].productId, better.id);
  assert.equal(swapped.steps[0].product, "better-base");
  const kept = await previewLookShades({ steps: [step] }, 10, "neutral", limits, { allowedProducts });
  assert.equal(kept.steps[0].shades[0].productId, pinned.id);
  const blocked = await previewLookShades({ steps: [step] }, 5, "neutral", limits, { allowedProducts: new Set() });
  assert.equal(blocked.steps[0].status, "unavailable");
});
