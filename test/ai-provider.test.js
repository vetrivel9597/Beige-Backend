const assert = require("node:assert/strict");
const { test } = require("node:test");
const { getActiveConcerns, observedConcerns } = require("../services/aiConcerns");
const AIConcernLibrary = require("../models/AIConcernLibrary");

test("every supported concern is returned, strongest evidence first", async (t) => {
  t.mock.method(AIConcernLibrary, "findById", () => ({ lean: async () => null }));
  const concerns = await getActiveConcerns();
  const observed = observedConcerns([
    { key: "acne", score: 0.9, confidence: "low" },
    { key: "redness", score: 0.4, confidence: "high" },
    { key: "oiliness", score: 0.8, confidence: "high" },
    { key: "invented", score: 1, confidence: "high" },
  ], concerns);
  assert.deepEqual(observed.map(({ key }) => key), ["oiliness", "redness", "acne"]);
});
