const { reserveScan, finishScan } = require("./aiUsage");

const baseUrl = "https://api.anthropic.com/v1";

const ollamaBase = (process.env.OLLAMA_URL || "http://localhost:11434").replace(/\/+$/, "");

const systemPrompt = "You write cautious cosmetic scan summaries. Use only the supplied observations. Do not diagnose, suggest treatment, invent observations, mention products or recommend ingredients. Select only supplied optional question keys that would clarify low-confidence findings. Required questions are handled separately. Write one brief summary in plain language. Leave it empty when evidence is weak.";

const resultSchema = {
  type: "object", properties: {
    summary: { type: "string" }, questionKeys: { type: "array", items: { type: "string" } },
  }, required: ["summary", "questionKeys"], additionalProperties: false,
};

// Claude is used when its key is set; otherwise a free local Ollama model runs on our own server.
function getAdvisor() {
  const claudeModel = process.env.CLAUDE_ADVISOR_MODEL?.trim();
  if (claudeModel && process.env.ANTHROPIC_API_KEY) {
    return { name: "Claude", provider: "claude", model: claudeModel, configured: true, local: false };
  }
  const ollamaModel = process.env.OLLAMA_ADVISOR_MODEL?.trim();
  if (ollamaModel) return { name: "Ollama", provider: "ollama", model: ollamaModel, configured: true, local: true };
  return { name: "Claude", provider: "claude", model: claudeModel || null, configured: false, local: false };
}

function ollamaTimeout() {
  const value = Number(process.env.OLLAMA_ADVISOR_TIMEOUT_MS);
  return Number.isFinite(value) && value > 0 ? value : 45000;
}

function headers() {
  return {
    "x-api-key": process.env.ANTHROPIC_API_KEY,
    "anthropic-version": "2023-06-01",
    "content-type": "application/json",
  };
}

async function testAdvisor(request = fetch) {
  const { model, configured, provider } = getAdvisor();
  if (!configured) return false;
  if (provider === "ollama") {
    const response = await request(`${ollamaBase}/api/tags`, { signal: AbortSignal.timeout(4000) });
    if (!response.ok) return false;
    const { models = [] } = await response.json();
    const wanted = model.includes(":") ? model : `${model}:latest`;
    return models.some(({ name }) => name === model || name === wanted);
  }
  const response = await request(`${baseUrl}/models/${encodeURIComponent(model)}`, {
    headers: headers(), signal: AbortSignal.timeout(4000),
  });
  return response.ok;
}

async function askClaude(model, content, request) {
  const response = await request(`${baseUrl}/messages`, {
    method: "POST", headers: headers(), signal: AbortSignal.timeout(3500),
    body: JSON.stringify({
      model, max_tokens: 360, system: systemPrompt,
      messages: [{ role: "user", content }],
      output_config: { format: { type: "json_schema", schema: resultSchema } },
    }),
  });
  if (!response.ok) return null;
  const data = await response.json();
  return {
    model: data.model || model,
    usage: { inputTokens: data.usage?.input_tokens, outputTokens: data.usage?.output_tokens },
    raw: data.content?.find(({ type }) => type === "text")?.text,
  };
}

async function askOllama(model, content, request) {
  const response = await request(`${ollamaBase}/api/chat`, {
    method: "POST", headers: { "content-type": "application/json" }, signal: AbortSignal.timeout(ollamaTimeout()),
    body: JSON.stringify({
      model, stream: false, format: resultSchema, keep_alive: "30m",
      // Same context size as the scan: a different one makes Ollama reload the model.
      options: { temperature: 0, num_predict: 360, num_ctx: Number(process.env.OLLAMA_NUM_CTX) || 8192 },
      messages: [{ role: "system", content: systemPrompt }, { role: "user", content }],
    }),
  });
  if (!response.ok) return null;
  const data = await response.json();
  return {
    model: data.model || model,
    usage: { inputTokens: data.prompt_eval_count, outputTokens: data.eval_count },
    raw: data.message?.content,
  };
}

async function adviseSkin({ observations, questions }, request = fetch) {
  const { model, configured, provider } = getAdvisor();
  if (!configured || (!observations.length && !questions.length)) return null;
  let month;
  let usage;
  try {
    month = await reserveScan("skin", provider);
    const content = JSON.stringify({
      observations: observations.map(({ key, concern, score, confidence }) => ({ key, concern, score, confidence })),
      optionalQuestions: questions.filter(({ required }) => !required).map(({ key, text, condition }) => ({ key, text, condition })),
    });
    const reply = provider === "ollama"
      ? await askOllama(model, content, request) : await askClaude(model, content, request);
    if (!reply) return null;
    usage = reply.usage;
    const data = { model: reply.model };
    const result = JSON.parse(reply.raw);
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
