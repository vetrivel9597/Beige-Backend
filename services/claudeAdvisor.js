const { reserveScan, finishScan } = require("./aiUsage");

const baseUrl = "https://api.anthropic.com/v1";

function getAdvisor() {
  const model = process.env.CLAUDE_ADVISOR_MODEL?.trim();
  const configured = Boolean(model && process.env.ANTHROPIC_API_KEY);
  return { name: "Claude", model: model || null, configured };
}

function headers() {
  return {
    "x-api-key": process.env.ANTHROPIC_API_KEY,
    "anthropic-version": "2023-06-01",
    "content-type": "application/json",
  };
}

async function testAdvisor(request = fetch) {
  const { model, configured } = getAdvisor();
  if (!configured) return false;
  const response = await request(`${baseUrl}/models/${encodeURIComponent(model)}`, {
    headers: headers(), signal: AbortSignal.timeout(4000),
  });
  return response.ok;
}

async function adviseSkin({ observations, questions }, request = fetch) {
  const { model, configured } = getAdvisor();
  if (!configured || (!observations.length && !questions.length)) return null;
  let month;
  let usage;
  try {
    month = await reserveScan("skin", "claude");
    const response = await request(`${baseUrl}/messages`, {
      method: "POST", headers: headers(), signal: AbortSignal.timeout(3500),
      body: JSON.stringify({
        model, max_tokens: 360,
        system: "You write cautious cosmetic scan summaries. Use only the supplied observations. Do not diagnose, suggest treatment, invent observations, mention products or recommend ingredients. Select only supplied optional question keys that would clarify low-confidence findings. Required questions are handled separately. Write one brief summary in plain language. Leave it empty when evidence is weak.",
        messages: [{ role: "user", content: JSON.stringify({
          observations: observations.map(({ key, concern, score, confidence }) => ({ key, concern, score, confidence })),
          optionalQuestions: questions.filter(({ required }) => !required).map(({ key, text, condition }) => ({ key, text, condition })),
        }) }],
        output_config: { format: { type: "json_schema", schema: {
          type: "object", properties: {
            summary: { type: "string" }, questionKeys: { type: "array", items: { type: "string" } },
          }, required: ["summary", "questionKeys"], additionalProperties: false,
        } } },
      }),
    });
    if (!response.ok) return null;
    const data = await response.json();
    usage = { inputTokens: data.usage?.input_tokens, outputTokens: data.usage?.output_tokens };
    const raw = data.content?.find(({ type }) => type === "text")?.text;
    const result = JSON.parse(raw);
    if (typeof result.summary !== "string" || !Array.isArray(result.questionKeys)) return null;
    const allowed = new Set(questions.map(({ key }) => key));
    const keys = new Set([...questions.filter(({ required }) => required).map(({ key }) => key),
      ...result.questionKeys.filter((key) => allowed.has(key))]);
    return { model: data.model || model, summary: result.summary.trim().slice(0, 400), questionKeys: [...keys] };
  } catch {
    // Existing validated questions and observations remain available during a provider outage.
    return null;
  } finally {
    if (month) await finishScan(month, usage).catch(() => {});
  }
}

module.exports = { getAdvisor, testAdvisor, adviseSkin };
