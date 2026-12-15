const AISkinTypes = require("../models/AISkinTypes");
const { safetyQuestions } = require("./aiSafety");

const skinTypeQuestions = {
  "After cleansing, how does your skin usually feel?": [
    "Comfortable", "Tight or dry", "Oily", "Dry in some areas, oily in others",
  ],
  "Where do you notice shine during the day?": [
    "Little or none", "Mostly forehead, nose and chin", "Across most of my face",
  ],
  [safetyQuestions.sensitivity]: ["Rarely", "Sometimes", "Often"],
};

const defaults = ["Oily", "Dry", "Combination", "Normal", "Sensitive"].map((name) => ({
  key: name.toLowerCase(), name, description: "", active: true, rules: [],
}));

async function getSkinTypes() {
  const saved = await AISkinTypes.findById("skin").lean();
  return { revision: saved?.revision || 0, skinTypes: saved?.skinTypes ?? defaults };
}

const invalid = (message) => Object.assign(new Error(message), { status: 400 });

function validateSkinTypes(input, concerns) {
  if (!Array.isArray(input) || input.length > 20) throw invalid("Supply a list of up to 20 skin types.");
  const concernKeys = new Set(concerns.map(({ key }) => key));
  const keys = new Set();
  return input.map((type) => {
    const { key, name, description = "", active, rules } = type || {};
    if (typeof key !== "string" || key.length > 48 || !/^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/.test(key) ||
        keys.has(key) || typeof name !== "string" || !name.trim() || name.length > 80 ||
        typeof description !== "string" || description.length > 500 ||
        typeof active !== "boolean" || !Array.isArray(rules) || rules.length > 12) {
      throw invalid("Enter a unique key, a display name, and up to 12 rules per skin type.");
    }
    keys.add(key);
    return { key, name: name.trim(), description: description.trim(), active, rules: rules.map((rule) => {
      const { question = "", answer = "", concern = "", operator = "", score } = rule || {};
      if (typeof question !== "string" || typeof concern !== "string" || (!question && !concern) ||
          (question && (!Object.hasOwn(skinTypeQuestions, question) || !skinTypeQuestions[question].includes(answer))) ||
          (concern && (!concernKeys.has(concern) || !["gt", "gte", "lt", "lte"].includes(operator) ||
            !Number.isFinite(score) || score < 0 || score > 1))) {
        throw invalid("Each rule needs a valid question answer, concern score, or both.");
      }
      return {
        question, answer: question ? answer : "", concern, operator: concern ? operator : "",
        score: concern ? score : null,
      };
    }) };
  });
}

const comparisons = {
  gt: (left, right) => left > right,
  gte: (left, right) => left >= right,
  lt: (left, right) => left < right,
  lte: (left, right) => left <= right,
};

function classifySkinType(types, answers, concerns, modelType) {
  const active = types.filter((type) => type.active);
  const values = new Map(answers.filter(({ category }) => category === "Skin").map(({ question, answer }) => [question, answer]));
  const scores = new Map(concerns.filter(({ score, confidence }) => Number.isFinite(score) && confidence !== "low")
    .map(({ key, score }) => [key, score]));
  const matched = active.find(({ rules }) => rules.some(({ question, answer, concern, operator, score }) => (
    (!question || values.get(question) === answer) &&
    (!concern || (scores.has(concern) && comparisons[operator]?.(scores.get(concern), score)))
  )));
  const normalize = (value) => typeof value === "string"
    ? value.trim().toLowerCase().replace(/ skin$/, "").replace(/\s+/g, "_")
    : "";
  const normalized = normalize(modelType);
  const result = matched || active.find(({ key, name }) => normalized === key || normalized === normalize(name));
  return result ? { key: result.key, name: result.name, description: result.description, source: matched ? "rule" : "model" } : null;
}

module.exports = { getSkinTypes, validateSkinTypes, classifySkinType, skinTypeQuestions };
