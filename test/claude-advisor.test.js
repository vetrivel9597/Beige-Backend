const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomBytes } = require("node:crypto");
const mongoose = require("mongoose");
const AIUsageMonth = require("../models/AIUsageMonth");
const { currentMonth } = require("../services/aiUsageSettings");
const { adviseSkin, testAdvisor } = require("../services/claudeAdvisor");

const uri = process.env.BEIGE_TEST_MONGO_URI;

test("Claude only receives configured optional questions and cannot remove required questions", { skip: !uri }, async (t) => {
  process.env.CLAUDE_ADVISOR_MODEL = "claude-test-model";
  process.env.ANTHROPIC_API_KEY = "unused-test-key";
  await mongoose.connect(uri, { dbName: "test_claude_" + randomBytes(8).toString("hex") });
  t.after(async () => {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
  const input = {
    observations: [{ key: "redness", score: 0.3, confidence: "low", observation: "Private note" }],
    questions: [{ key: "required", required: true, text: "Required prompt" },
      { key: "optional", required: false, text: "Optional prompt" }],
    account: "Never sent",
  };
  const decision = await adviseSkin(input, async (url, request) => {
    assert.equal(url, "https://api.anthropic.com/v1/messages");
    const payload = JSON.parse(request.body);
    const sent = JSON.parse(payload.messages[0].content);
    assert.equal(sent.observations[0].observation, undefined);
    assert.equal(sent.account, undefined);
    assert.deepEqual(sent.optionalQuestions.map(({ key }) => key), ["optional"]);
    return { ok: true, json: async () => ({
      model: "claude-test-version",
      usage: { input_tokens: 12, output_tokens: 7 },
      content: [{ type: "text", text: JSON.stringify({ summary: "Lighting can affect this estimate.", questionKeys: ["invented", "optional"] }) }],
    }) };
  });
  assert.deepEqual(decision.questionKeys, ["required", "optional"]);
  assert.equal(decision.model, "claude-test-version");
  assert.equal(await testAdvisor(async () => ({ ok: true })), true);
  assert.equal(await adviseSkin(input, async () => ({ ok: false })), null);
  const month = await AIUsageMonth.findById(currentMonth()).lean();
  assert.equal(month.advisorRequests, 2);
  assert.equal(month.failed, 1);
  assert.equal(month.inputTokens, 12);
});
