const assert = require("node:assert/strict");
const { test } = require("node:test");
const { rankSkinProducts } = require("../services/skinRanking");
const { hairFromAnswers } = require("../services/skinAdvice");
const { buildMatchingRoutines } = require("../services/aiRoutines");

const item = (_id, routineStep, concerns, skinTypes = ["oily"]) => ({
  product: { _id, productname: _id }, tag: { routineStep, skinTypes, timeOfUse: "BOTH",
    concerns: Object.entries(concerns).map(([name, strength]) => ({ name, strength })) } });
const catalog = (...items) => ({ products: items.map(({ product }) => product), eligible: items.map(({ product }) => product),
  tagsByProduct: new Map(items.map(({ product, tag }) => [product._id, tag])) });
const seen = (key, score, confidence = "high") => ({ key, concern: key, score, confidence });
const ids = (list) => list.map(({ _id }) => _id);

test("products follow the strongest concern, under either tag name, and never the wrong skin type", () => {
  const picks = rankSkinProducts({ ...catalog(item("a", "serum", { redness: 1 }), item("b", "treatment", { dullness: 3 }),
    item("c", "cleanser", { dullness: 3 }, ["dry"])), skinType: "oily", skinTypeName: "Oily",
    observations: [seen("uneven_tone", 0.8), seen("redness", 0.3)] });
  assert.deepEqual(ids(picks), ["b", "a"]);
  assert.match(picks[0].reason, /uneven_tone, and suits oily skin/);
  assert.equal(picks[0].priority, "high");
});

test("picks cover different concerns and steps before repeating one", () => {
  const picks = rankSkinProducts({ ...catalog(item("a", "serum", { acne: 3 }), item("b", "serum", { acne: 3 }),
    item("c", "moisturiser", { redness: 2 })), observations: [seen("acne", 0.9), seen("redness", 0.5)], limit: 2 });
  assert.deepEqual(ids(picks), ["a", "c"]);
});

test("a clear face still gets everyday basics", () => {
  const picks = rankSkinProducts({ ...catalog(item("a", "mask", { acne: 3 }), item("b", "cleanser", { acne: 1 })),
    observations: [seen("acne", 0.2, "low")], limit: 1 });
  assert.deepEqual(ids(picks), ["b"]);
  assert.equal(picks[0].priority, "low");
});

test("routine steps weigh every concern, not only the main one", () => {
  const templates = [{ key: "daily", name: "Daily", size: "basic", skinType: "", concern: "",
    steps: [{ role: "serum", period: "AM", required: true, count: 1 }] }];
  const [routine] = buildMatchingRoutines(templates, { skinType: "oily", concern: "acne",
    observations: [seen("acne", 0.6), seen("redness", 0.5)] },
  catalog(item("a", "serum", { acne: 2 }), item("b", "serum", { acne: 2, redness: 2 })));
  assert.deepEqual(routine.steps.AM[0].productIds, ["b"]);
});

test("hair results come from the customer's answers", () => {
  const hair = (question, answer) => ({ category: "Hair", question, answer });
  const { analysis, routine } = hairFromAnswers([
    hair("What is your natural hair pattern, without styling?", "Wavy"),
    hair("How does your scalp usually feel between washes?", "Oily"),
    hair("How do your lengths and ends usually feel?", "Not sure"),
    hair("Is your hair coloured or chemically treated?", "Yes"),
  ]);
  assert.deepEqual(analysis, { hairType: "Wavy", scalpCondition: "Oily", hairCondition: "coloured or treated",
    summary: "From your answers, scalp: oily; coloured or chemically treated." });
  assert.equal(routine.length, 2);
});
