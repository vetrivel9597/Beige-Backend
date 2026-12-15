const AIQuestionBank = require("../models/AIQuestionBank");
const { safetyQuestions } = require("./aiSafety");
const { skinTypeQuestions } = require("./aiSkinTypes");

const types = ["single", "multi", "yes_no", "slider", "text"];
const effects = {
  skin: ["skin_type", "add_concern", "remove_concern", "exclude_ingredient", "budget", "flag"],
  look: ["coverage", "finish", "longevity", "skill", "budget", "owned_role", "exclude_ingredient", "flag"],
};
const effectValues = {
  budget: ["budget", "mid", "premium"],
  flag: ["pregnant", "sensitive"],
  coverage: ["sheer", "medium", "full"],
  finish: ["matte", "satin", "dewy", "shimmer"],
  longevity: ["short", "all_day"],
  skill: ["beginner", "intermediate", "pro"],
};
const keyPattern = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/;
const answerOptions = (values) => values.map((value) => ({ value, label: value, effect: null }));
const choice = (key, text, values, extra = {}) => ({
  key, text, type: "single", help: "", active: true, required: false, options: answerOptions(values),
  categories: [], condition: null, ...extra,
});
const freeText = (key, text, extra = {}) => choice(key, text, [], { type: "text", ...extra });
const choicesWithEffect = (key, text, values, type, extra) => choice(key, text, [], {
  ...extra, options: values.map(([value, label]) => ({ value, label, effect: { type, value } })),
});
const budget = () => choicesWithEffect("budget", "What is your budget?", [
  ["budget", "Budget"], ["mid", "Mid-range"], ["premium", "Premium"],
], "budget");
const [cleansing, midday] = Object.keys(skinTypeQuestions);
const coreSafety = [
  choice("pregnancy", safetyQuestions.pregnancy, ["No", "Yes", "Prefer not to say"], { required: true }),
  freeText("allergy", safetyQuestions.allergy, { required: true, help: "Separate ingredient names with commas. Enter None if you have no known allergies." }),
  choice("sensitivity", safetyQuestions.sensitivity, skinTypeQuestions[safetyQuestions.sensitivity], { required: true }),
];

const defaults = {
  skin: [
    ...coreSafety,
    choice("age", "What is your age range?", ["Under 18", "18–24", "25–34", "35–44", "45 or older", "Prefer not to say"]),
    choice("cleansing", cleansing, skinTypeQuestions[cleansing]),
    choice("midday", midday, skinTypeQuestions[midday]),
    budget(),
    freeText("actives", "Which active ingredients do you already use?"),
    choice("climate", "What is your climate like?", ["Humid", "Dry", "Temperate", "Cold"]),
  ],
  look: [
    ...coreSafety,


    choicesWithEffect("coverage", "How much coverage do you prefer?", [["sheer", "Sheer"], ["medium", "Medium"], ["full", "Full"]], "coverage"),
    choicesWithEffect("owned", "Which products do you already own?", [
      ["foundation", "Foundation"], ["concealer", "Concealer"], ["lipstick", "Lipstick"], ["blush", "Blush"],
    ], "owned_role", { type: "multi" }),
    budget(),
    choicesWithEffect("longevity", "How long does it need to last?", [["short", "A few hours"], ["all_day", "All day"]], "longevity", {
      categories: ["party", "bridal", "festive"],
    }),
    choicesWithEffect("skill", "How comfortable are you applying makeup?", [["beginner", "Beginner"], ["intermediate", "Intermediate"], ["pro", "Pro"]], "skill"),
    choice("occasion", "What is the occasion?", ["Everyday", "Work", "Party", "Wedding", "Other"]),
    choice("timing", "When will you wear this look?", ["Day", "Night"]),
  ],
};

const scoreConditions = new Set(["concern_score", "concern_confidence"]);
const comparisons = {
  gt: (left, right) => left > right, gte: (left, right) => left >= right,
  lt: (left, right) => left < right, lte: (left, right) => left <= right,
};
const isScoreQuestion = ({ condition }) => scoreConditions.has(condition?.kind);

const mandatory = new Set(coreSafety.map(({ key }) => key));
const bad = (message) => Object.assign(new Error(message), { status: 400 });

async function getQuestionBank(module) {
  const bank = await AIQuestionBank.findById(module).lean();
  const stored = bank?.questions ?? defaults[module];
  return {
    revision: bank?.revision || 0,
    maximum: Math.max(3, bank?.maximum ?? 6),
    questions: [...coreSafety, ...stored.filter(({ key }) => !mandatory.has(key))],
  };
}

function publicQuestionBank(bank) {
  return { maximum: bank.maximum, revision: bank.revision, questions: bank.questions.filter(({ active }) => active)
    .map(({ options, ...question }) => ({
      ...question, options: options.map(({ value, label }) => ({ value, label })),
    })) };
}

function validateBank(module, maximum, input, references) {
  if (!Number.isInteger(maximum) || maximum < 3 || maximum > 15 ||
      !Array.isArray(input) || input.length > 80) throw bad("Enter a valid maximum and up to 80 questions.");
  const questions = [...coreSafety];
  const byKey = new Map(questions.map((question) => [question.key, question]));
  for (const entry of input) {
    const { key, text, type, help = "", active, required, options = [], condition = null, categories = [] } = entry || {};
    if (mandatory.has(key)) continue;
    if (typeof key !== "string" || key.length > 48 || !keyPattern.test(key) || byKey.has(key) ||
        typeof text !== "string" || !text.trim() || text.length > 250 || typeof help !== "string" || help.length > 400 ||
        !types.includes(type) || typeof active !== "boolean" || typeof required !== "boolean" ||
        !Array.isArray(options) || options.length > 30 || !Array.isArray(categories) ||
        (categories.length && (module !== "look" || categories.some((key) => !references.categories.includes(key))))) {
      throw bad("Check the question key, text, type, options and categories.");
    }
    let cleanCondition = null;
    if (condition !== null) {
      if (isScoreQuestion({ condition })) {
        if (module !== "skin" || !references.concerns.includes(condition.concern) ||
            !Object.hasOwn(comparisons, condition.operator) || !Number.isFinite(condition.threshold) ||
            condition.threshold < 0 || condition.threshold > 1) throw bad("Choose a concern, comparison and threshold between 0 and 1.");
        cleanCondition = { kind: condition.kind, concern: condition.concern,
          operator: condition.operator, threshold: condition.threshold };
      } else {
        const previous = byKey.get(condition.question);
        if (!previous || isScoreQuestion(previous) || typeof condition.answer !== "string" ||
            !previous.options.some(({ value }) => value === condition.answer)) {
          throw bad("A conditional question must reference an option from an earlier question.");
        }
        cleanCondition = { kind: "answer", question: previous.key, answer: condition.answer };
      }
    }
    const values = new Set();
    const parsedOptions = options.map((option) => {
      const { value, label, effect = null } = option || {};
      if (typeof value !== "string" || !value.trim() || value.length > 80 || values.has(value) ||
          typeof label !== "string" || !label.trim() || label.length > 120) throw bad("Each option needs a unique value and a label.");
      values.add(value);
      if (effect !== null) {
        const { type, value } = effect;
        if (!effects[module].includes(type) || typeof value !== "string" || !value.trim() || value.length > 80 ||
            (effectValues[type] && !effectValues[type].includes(value)) ||
            (type === "skin_type" && !references.skinTypes.includes(value)) ||
            (["add_concern", "remove_concern"].includes(type) && !references.concerns.includes(value)) ||
            (type === "owned_role" && !references.roles.includes(value))) throw bad("Choose a valid answer effect and value.");
      }
      return { value, label: label.trim(), effect: effect === null ? null : { type: effect.type, value: effect.value.trim() } };
    });
    if ((["single", "multi"].includes(type) && parsedOptions.length < 2) ||
        (type === "yes_no" && (parsedOptions.length !== 2 || !values.has("yes") || !values.has("no"))) ||
        (["slider", "text"].includes(type) && parsedOptions.length > 0)) throw bad("Provide the options required for the selected answer type.");
    const question = { key, text: text.trim(), type, help: help.trim(), active, required, options: parsedOptions,
      categories: [...new Set(categories)], condition: cleanCondition };
    questions.push(question);
    byKey.set(key, question);
  }
  return questions;
}

function getApplicableQuestions(bank, values, category, observations) {
  const available = bank.questions.filter((question) => question.active &&
    (!question.categories?.length || question.categories.includes(category)));
  const scoreQuestions = available.filter(isScoreQuestion);
  const requiredBefore = available.filter((question) => question.required && !isScoreQuestion(question)).length;
  const reserved = Math.min(scoreQuestions.length, Math.max(0, bank.maximum - requiredBefore));
  const before = [];
  for (const question of available) {
    if (before.length >= bank.maximum - reserved) break;
    if (isScoreQuestion(question)) continue;
    const condition = question.condition;
    if (condition) {
      const previous = values[condition.question];
      if (!before.some(({ key }) => key === condition.question) ||
          !(Array.isArray(previous) ? previous.includes(condition.answer) : previous === condition.answer)) continue;
    }
    before.push(question);
  }
  if (!observations) return before;
  const byConcern = new Map(observations.map((observation) => [observation.key, observation]));
  const followUps = scoreQuestions.filter(({ condition }) => {
    const observation = byConcern.get(condition.concern);
    const value = condition.kind === "concern_confidence" ? observation?.confidenceScore : observation?.score;
    return Number.isFinite(value) && comparisons[condition.operator](value, condition.threshold);
  }).slice(0, bank.maximum - before.length);
  return [...before, ...followUps];
}

function validateSubmission(bank, input, category, module, observations) {
  let values;
  try { values = typeof input === "string" ? JSON.parse(input) : input; }
  catch { throw bad("Questionnaire answers must be valid JSON."); }
  if (!values || typeof values !== "object" || Array.isArray(values) || Object.keys(values).length > 80) {
    throw bad("Provide valid questionnaire answers.");
  }
  const answers = [];
  const cleanValues = {};
  const preferences = { exclusions: [], concernsToAdd: [], concernsToRemove: [], ownedRoles: [], flags: [] };
  for (const question of getApplicableQuestions(bank, values, category, observations)) {
    const { key, type, options, required, text, condition } = question;
    const value = Object.hasOwn(values, key) ? values[key] : undefined;
    if (value === undefined || value === "" || (Array.isArray(value) && !value.length)) {
      if (required) throw bad("Answer all required questions before continuing.");
      continue;
    }
    const byValue = new Map(options.map((option) => [option.value, option]));
    const selected = type === "multi" ? value : [value];
    const valid = type === "text" ? typeof value === "string" && value.trim() && value.length <= 500
      : type === "slider" ? Number.isInteger(value) && value >= 0 && value <= 10
      : (type !== "multi" || Array.isArray(value)) && selected.length <= 30 &&
        new Set(selected).size === selected.length && selected.every((entry) => byValue.has(entry));
    if (!valid) throw bad("A questionnaire answer is invalid. Reload the questionnaire and try again.");
    Object.defineProperty(cleanValues, key, { value, enumerable: true });
    answers.push({ key, question: text, category: module === "skin" ? "Skin" : "Look",
      answer: options.length ? selected.map((entry) => byValue.get(entry).label).join(", ") : String(value).trim(),
      reason: isScoreQuestion(question) ? "Concern observation met the condition"
        : condition ? "Previous answer met the condition" : required ? "Required question" : "Question enabled" });
    for (const selection of selected) {
      const effect = byValue.get(selection)?.effect;
      if (!effect) continue;
      const list = { exclude_ingredient: "exclusions", add_concern: "concernsToAdd", remove_concern: "concernsToRemove",
        owned_role: "ownedRoles", flag: "flags" }[effect.type];
      if (list) preferences[list].push(effect.value);
      else preferences[effect.type] = effect.value;
    }
  }
  return { answers, preferences, values: cleanValues };
}

module.exports = { getQuestionBank, publicQuestionBank, validateBank, validateSubmission, getApplicableQuestions, isScoreQuestion, types, effects, effectValues, mandatory };
