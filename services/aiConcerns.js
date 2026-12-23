const sanitizeHtml = require("sanitize-html");
const AIConcernLibrary = require("../models/AIConcernLibrary");

const names = {
  acne: "Acne",
  dark_spots: "Dark spots",
  pigmentation: "Pigmentation",
  redness: "Redness",
  enlarged_pores: "Enlarged pores",
  fine_lines: "Fine lines",
  dark_circles: "Dark circles",
  uneven_tone: "Dullness or uneven tone",
  dehydration: "Dehydration",
  oiliness: "Oiliness",
};
const severities = ["Mild", "Moderate", "Severe"];
const defaultConcerns = Object.entries(names).map(([key, name]) => ({
  key, name, active: true, explanation: "", icon: "", ingredients: [],
  bands: [0, 0.4, 0.7].map((minimum) => ({ minimum, text: "" })),
  referralThreshold: null,
}));

const invalid = (message) => Object.assign(new Error(message), { status: 400 });
const shortText = (input, size) => typeof input === "string" && input.length <= size ? input.trim() : null;
const validScore = (value) => Number.isFinite(value) && value >= 0 && value <= 1;

function validateConcern(input) {
  const key = shortText(input?.key, 48);
  const name = shortText(input?.name, 80);
  const icon = shortText(input?.icon ?? "", 15);
  const explanation = shortText(input?.explanation ?? "", 4000);
  const { bands, active, referralThreshold = null, ingredients = [] } = input || {};
  if (!key || key === "reorder" || !/^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/.test(key) || !name ||
      icon === null || explanation === null || typeof active !== "boolean") {
    throw invalid("Enter a lowercase concern key and display name.");
  }
  if (!Array.isArray(bands) || bands.length !== 3 || bands[0]?.minimum !== 0 ||
      bands.some((band, index) => !validScore(band?.minimum) || shortText(band.text, 400) === null ||
        (index > 0 && band.minimum <= bands[index - 1].minimum))) {
    throw invalid("Severity bands must start at 0 and increase through a maximum score of 1.");
  }
  if (referralThreshold !== null && !validScore(referralThreshold)) {
    throw invalid("Enter a referral threshold between 0 and 1, or leave it blank.");
  }
  if (!Array.isArray(ingredients) || ingredients.length > 20 || ingredients.some((value) => !shortText(value, 80))) {
    throw invalid("Enter up to 20 ingredient names of 80 characters each.");
  }
  return {
    key, name, active, icon, referralThreshold,
    explanation: sanitizeHtml(explanation, {
      allowedTags: ["p", "br", "strong", "em", "ul", "ol", "li"],
      allowedAttributes: {},
    }),
    bands: bands.map(({ minimum, text }) => ({ minimum, text: text.trim() })),
    ingredients: [...new Set(ingredients.map((value) => value.trim()))],
  };
}

async function getConcernLibrary() {
  const library = await AIConcernLibrary.findById("skin").lean();
  return { revision: library?.revision || 0, concerns: library?.concerns ?? defaultConcerns };
}

async function getActiveConcerns() {
  const { concerns } = await getConcernLibrary();
  return concerns.filter(({ active }) => active);
}

function observedConcerns(entries, concerns) {
  if (!Array.isArray(entries)) return [];
  const normalize = (value) => typeof value === "string"
    ? value.toLowerCase().trim().replace(/[^a-z0-9]+/g, "_").replace(/_$/, "") : "";
  const aliases = { pores: "enlarged_pores", dullness: "uneven_tone", dryness: "dehydration", oily_skin: "oiliness" };
  const byKey = new Map(concerns.map((entry) => [entry.key, entry]));
  const byName = new Map(concerns.map((entry) => [normalize(entry.name), entry]));
  const found = new Map();
  for (const entry of entries) {
    const label = normalize(entry?.key || entry?.concern || (typeof entry === "string" ? entry : ""));
    const concern = byKey.get(label) || byName.get(label) || byKey.get(aliases[label]);
    if (!concern || found.has(concern.key)) continue;
    const confidence = ["low", "medium", "high"].includes(entry?.confidence) ? entry.confidence : "low";
    const score = validScore(entry?.score) ? entry.score : null;
    const level = score !== null && confidence !== "low"
      ? concern.bands.findLastIndex(({ minimum }) => score >= minimum) : -1;
    found.set(concern.key, {
      key: concern.key, concern: concern.name, explanation: concern.explanation, icon: concern.icon,
      observation: typeof entry?.observation === "string" ? entry.observation.trim().slice(0, 350) : "",
      confidence, score, confidenceScore: validScore(entry?.confidenceScore) ? entry.confidenceScore : null,
      severity: level >= 0 ? severities[level] : null,
      severityText: level >= 0 ? concern.bands[level].text : "",
      referral: confidence === "high" && score !== null && concern.referralThreshold !== null && score > concern.referralThreshold,
    });
  }
  // Strongest evidence first; ties keep the order set in the concern library.
  const certainty = { high: 2, medium: 1, low: 0 };
  return concerns.flatMap(({ key }) => found.has(key) ? [found.get(key)] : [])
    .sort((a, b) => certainty[b.confidence] - certainty[a.confidence] || (b.score ?? 0) - (a.score ?? 0));
}

module.exports = { getConcernLibrary, getActiveConcerns, validateConcern, observedConcerns };
