const assert = require("node:assert/strict");
const { randomBytes } = require("node:crypto");
const { once } = require("node:events");
const { test } = require("node:test");
const express = require("express");
const multer = require("multer");
const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");
const sharp = require("sharp");
const User = require("../models/User");
const Token = require("../models/authToken");
const Analysis = require("../models/AIAnalysis");
const Bank = require("../models/AIQuestionBank");
const Product = require("../models/Product");
const ProductAiTags = require("../models/ProductAiTags");
const Ingredients = require("../models/ProductIngredients");
const { getQuestionBank, publicQuestionBank, getApplicableQuestions, validateSubmission } = require("../services/aiQuestions");
const { evaluateSkincareProducts } = require("../services/aiSafety");
const optionalAuth = require("../Middleware/optionalAuth");
const userAuth = require("../Middleware/auth");
const { removeAll } = require("../Controllers/AIAnalysisController");

const uri = process.env.BEIGE_TEST_MONGO_URI;

test("SkinAI follow-up saves a portrait only with explicit consent and deletes it with history", { skip: !uri }, async (t) => {
  await mongoose.connect(uri, { dbName: "test_skin_scan_" + randomBytes(8).toString("hex") });
  t.after(async () => {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
  const listen = async (app) => {
    const server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    t.after(() => new Promise((resolve) => server.close(resolve)));
    return `http://127.0.0.1:${server.address().port}`;
  };

  const vision = express();
  let visionRequest;
  let cutOff = true;
  vision.use(express.json({ limit: "5mb" }));
  vision.post("/api/chat", (req, res) => {
    visionRequest = req.body;
    // The first answer is cut off mid-JSON, as the small model sometimes does.
    if (cutOff) {
      cutOff = false;
      return res.json({ done_reason: "length", message: { content: '{"skinAnalysis":{"summary":"Vis' } });
    }
    return res.json({
    message: { content: JSON.stringify({ summary: "Some blemishes.", skinType: "oily", skinTone: "medium", imageQuality: "clear",
      concerns: { acne: "strong", dark_circles: "moderate", redness: "none", oiliness: "unsure" },
      areas: { forehead: "clear", t_zone: "redness", left_cheek: "acne", right_cheek: "clear", chin: "clear", under_eyes: "dark_circles" },
    }) },
  }); });
  process.env.OLLAMA_URL = await listen(vision);
  process.env.JWT_SECRET = randomBytes(32).toString("hex");
  process.env.AI_PORTRAIT_KEY = randomBytes(32).toString("hex");

  await Bank.create({ _id: "skin", revision: 1, maximum: 4, questions: [{
    key: "follow_up", text: "Was this area recently irritated?", options: [{ value: "No", label: "No" }],
    type: "single", required: true, active: true, condition: { kind: "concern_score", concern: "acne", operator: "gte", threshold: 0.6 },
  }] });
  const user = await User.create({ email: "user@example.test", password: "fixture" });
  const token = jwt.sign({ userId: user.id }, process.env.JWT_SECRET);
  await Token.create({ token, userId: user._id });

  const controller = require("../Controllers/AiController");
  const app = express();
  app.use(express.json());
  app.post("/skin", optionalAuth, multer({ storage: multer.memoryStorage() }).single("image"), controller.SkinAnalyze);
  app.post("/follow-up", optionalAuth, controller.finishSkinFollowUp);
  app.delete("/history", userAuth, removeAll);
  const url = await listen(app);
  const image = await sharp({ create: { width: 200, height: 300, channels: 3, background: "#995533" } }).jpeg().toBuffer();
  const headers = { Authorization: "Bearer " + token };

  for (const savePhoto of ["false", "true"]) {
    const form = new FormData();
    form.set("image", new Blob([image], { type: "image/jpeg" }), "portrait.jpg");
    form.set("consent", "true");
    form.set("saveResult", "true");
    form.set("savePhoto", savePhoto);
    form.set("cheekColour", "153,85,51");
    form.set("questionRevision", "1");
    form.set("questionnaire", JSON.stringify({ pregnancy: "No", allergy: "None", sensitivity: "Rarely" }));
    const first = await fetch(url + "/skin", { method: "POST", body: form, headers });
    assert.equal(first.status, 200, await first.clone().text());
    const { followUp } = await first.json();
    assert.deepEqual(followUp.questions.map(({ key }) => key), ["follow_up"]);
    const second = await fetch(url + "/follow-up", { method: "POST", headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({ token: followUp.token, answers: { follow_up: "No" } }) });
    assert.equal(second.status, 200, await second.clone().text());
    const { savedAnalysisId, data } = await second.json();
    assert.ok(data.skinAnalysis.tone.monk >= 1);
    assert.deepEqual(data.skinAnalysis.visibleConcerns.map(({ key, confidence }) => [key, confidence]),
      [["acne", "high"], ["dark_circles", "medium"], ["oiliness", "low"]]);
    assert.deepEqual(data.skinAnalysis.zoneFindings.map(({ zone }) => zone), ["left_cheek", "under_eyes"]);
    assert.ok(visionRequest.format.properties.areas.required.includes("under_eyes"));
    assert.ok(visionRequest.messages[1].content.length < visionRequest.options.num_ctx * 3, "the prompt must fit the context window");
    const record = await Analysis.findById(savedAnalysisId).select("+encryptedPhoto").lean();
    assert.equal(Boolean(record.encryptedPhoto), savePhoto === "true");
  }

  assert.equal(cutOff, false, "an unreadable answer is retried instead of failing the scan");
  const strings = [];
  JSON.stringify(visionRequest.format, (_, value) => { if (value?.type === "string") strings.push(value); return value; });
  assert.ok(strings.every((value) => value.enum || value.maxLength), "every string the model writes must be bounded");

  assert.equal((await fetch(url + "/history", { method: "DELETE", headers })).status, 200);
  assert.equal(await Analysis.countDocuments({ userId: user._id }), 0);
});

test("default SkinAI asks for age within the question limit and filters teen products", { skip: !uri }, async (t) => {
  await mongoose.connect(uri, { dbName: "test_skin_age_" + randomBytes(8).toString("hex") });
  t.after(async () => {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });

  const bank = await getQuestionBank("skin");
  const displayed = getApplicableQuestions(publicQuestionBank(bank), {});
  assert.equal(displayed.length, 6);
  assert.ok(displayed.find(({ key }) => key === "age")?.options.some(({ value }) => value === "Under 18"));

  const products = await Promise.all(["retinoid", "strong peel", "moisturiser"].map(async (tag) => {
    const product = await Product.create({
      productname: tag, pagelink: tag.replaceAll(" ", "-"), productType: "SKIN_CARE", productStatus: 1, quantity: 3,
    });
    await ProductAiTags.create({ productId: product._id, productType: "SKIN_CARE", includeInAIRecommendations: true,
      skinTypes: ["normal"], concerns: [{ name: "acne", strength: 1 }], safetyTags: [tag] });
    await Ingredients.create({ productId: product._id, ingredientList: ["Water"] });
    return product.id;
  }));

  const answers = { pregnancy: "No", allergy: "None", sensitivity: "Rarely" };
  const teen = validateSubmission(bank, { ...answers, age: "Under 18" }, undefined, "skin");
  const teenResult = await evaluateSkincareProducts(teen.answers, undefined, teen.preferences);
  assert.deepEqual(teenResult.eligible.map(({ _id }) => String(_id)), [products[2]]);
  assert.deepEqual(new Set(teenResult.excluded.map(({ productId }) => productId)), new Set(products.slice(0, 2)));
  assert.ok(teenResult.fired.some(({ ruleId }) => ruleId === "default-teen"));

  for (const age of ["18–24", "Prefer not to say", undefined]) {
    const submission = validateSubmission(bank, { ...answers, age }, undefined, "skin");
    const result = await evaluateSkincareProducts(submission.answers, undefined, submission.preferences);
    assert.equal(result.eligible.length, products.length);
    assert.ok(!result.fired.some(({ ruleId }) => ruleId === "default-teen"));
  }
});
