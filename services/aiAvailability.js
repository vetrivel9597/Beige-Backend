const { getActiveConcerns } = require("./aiConcerns");
const { getSkinTypes } = require("./aiSkinTypes");
const { getLookCategories, getVisibleCategories } = require("./aiLookCategories");
const { getQuestionBank, publicQuestionBank } = require("./aiQuestions");
const { defaults: defaultCapture } = require("./aiCaptureSettings");
const { monkSwatches } = require("./lookShadeMatching");
const { defaults: defaultUsage } = require("./aiUsageSettings");
const { defaults: defaultReference } = require("./lookReferenceSettings");
const AIStudioSettings = require("../models/AIStudioSettings");

const defaultSkinTexts = {
  intro: "Tell us how your skin feels during an ordinary day.",
  consent: "",
  disclaimer: "This is an AI-generated cosmetic assessment. Consult a dermatologist for severe or persistent concerns.",
  lowConfidence: "Some observations have low confidence. Try another photo in even lighting.",
  referral: "Consider talking with a dermatologist about this concern.",
  noRecommendations: "No product recommendations available yet.",
};

const defaultShadeMatching = {
  perfectLimit: 3, closeLimit: 6, preferUndertone: true, neutralFallback: true,
  blockCoolOnWarm: false, alternatives: 2,
};

// Face images are analysed and discarded; only the scan JSON is kept, for this many months.
const defaultRetention = { scanMonths: 24 };
const defaultRescanDays = 30;

async function getSettings() {
  const settings = await AIStudioSettings.findById("storefront").lean();
  return {
    skinEnabled: settings?.skinEnabled !== false,
    lookEnabled: settings?.lookEnabled !== false,
    revision: settings?.revision || 0,
    skinTexts: { ...defaultSkinTexts, ...settings?.skinTexts },
    reference: { ...defaultReference, ...settings?.reference },
    usage: { ...defaultUsage, ...settings?.usage },
    capture: { ...defaultCapture, ...settings?.capture },
    shadeMatching: { ...defaultShadeMatching, ...settings?.shadeMatching },
    retention: { ...defaultRetention, ...settings?.retention },
    rescanDays: settings?.rescanDays ?? defaultRescanDays,
  };
}

function requireEnabled(module) {
  const field = module === "skin" ? "skinEnabled" : "lookEnabled";
  return async (req, res, next) => {
    try {
      res.set("Cache-Control", "no-store");
      if (!(await getSettings())[field]) {
        return res.status(503).json({ success: false, message: "This AI service is paused. Please try again later." });
      }
      return next();
    } catch (error) { return next(error); }
  };
}

async function publicConfig(req, res, next) {
  try {
    if (req.query.module !== undefined && !["skin", "look"].includes(req.query.module)) {
      return res.status(400).json({ status: false, message: "Choose skin or look." });
    }
    const isSkin = req.query.module === "skin";
    const isLook = req.query.module === "look";
    const [{ skinEnabled, lookEnabled, skinTexts, shadeMatching, capture, reference, rescanDays }, concerns, types, lookCategories, questionBank] = await Promise.all([
      getSettings(),
      isSkin ? getActiveConcerns() : null,
      isSkin ? getSkinTypes() : null,
      isLook ? getLookCategories() : null,
      isSkin || isLook ? getQuestionBank(req.query.module) : null,
    ]);
    res.set("Cache-Control", "no-store");
    return res.json({ status: true, skinEnabled, lookEnabled,
      ...(questionBank ? { questionnaire: publicQuestionBank(questionBank) } : {}), ...(isSkin ? { skinTexts, concerns, capture, rescanDays,
      skinTypes: types.skinTypes.filter(({ active }) => active).map(({ key, name, description }) => ({ key, name, description })),
    } : {}),
      ...(isLook ? { shadeMatching, reference, referenceSwatches: monkSwatches, categories: getVisibleCategories(lookCategories.categories) } : {}) });
  } catch (error) { return next(error); }
}

module.exports = { getSettings, requireEnabled, publicConfig, defaultSkinTexts, defaultRetention, defaultRescanDays };
