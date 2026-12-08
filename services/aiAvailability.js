const { getActiveConcerns } = require("./aiConcerns");
const { getSkinTypes } = require("./aiSkinTypes");
const { getLookCategories, getVisibleCategories, canDisplayLook, lookCategoryKey } = require("./aiLookCategories");
const { getQuestionBank, publicQuestionBank } = require("./aiQuestions");
const { defaults: defaultCapture } = require("./aiCaptureSettings");
const { monkSwatches } = require("./lookShadeMatching");
const { defaults: defaultUsage } = require("./aiUsageSettings");
const { defaults: defaultReference } = require("./lookReferenceSettings");
const { enabled: portraitsEnabled } = require("./aiPortraits");
const LookRecipe = require("../models/LookRecipe");

// Loaded on use: claudeAdvisor indirectly requires this module.
function claudeAdvisorEnabled() {
  const { provider, configured } = require("./claudeAdvisor").getAdvisor();
  return provider === "claude" && configured;
}
const { readCachedConfig } = require("./aiConfigCache");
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

// Photos have a separate, shorter retention period and require explicit consent.
const defaultRetention = { scanMonths: 24, photoDays: 180 };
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

async function getPublicAiLists(module) {
  if (module === "skin") {
    const [concerns, { skinTypes }, bank] = await Promise.all([
      getActiveConcerns(), getSkinTypes(), getQuestionBank(module),
    ]);
    return { concerns, questionnaire: publicQuestionBank(bank),
      skinTypes: skinTypes.filter(({ active }) => active).map(({ key, name, description }) => ({ key, name, description })) };
  }
  const [{ categories }, looks, bank] = await Promise.all([
    getLookCategories(),
    LookRecipe.find({ enabled: true }).select("slug name category coverImage difficulty featured licenseConfirmed inspiredBy imageCredit")
      .sort({ featured: -1, name: 1 }).lean(),
    getQuestionBank(module),
  ]);
  return { categories, looks, questionnaire: publicQuestionBank(bank) };
}

async function publicConfig(req, res, next) {
  try {
    if (req.query.module !== undefined && !["skin", "look"].includes(req.query.module)) {
      return res.status(400).json({ status: false, message: "Choose skin or look." });
    }
    const module = req.query.module;
    const [settings, data] = await Promise.all([
      getSettings(),
      module ? readCachedConfig(module, () => getPublicAiLists(module)) : {},
    ]);
    const { skinEnabled, lookEnabled, skinTexts, shadeMatching, capture, reference, rescanDays, retention } = settings;
    res.set("Cache-Control", "no-store");
    const result = { status: true, skinEnabled, lookEnabled };
    if (module) {
      result.questionnaire = data.questionnaire;
      result.photoRetentionDays = portraitsEnabled() ? retention.photoDays : null;
    }
    if (module === "skin") Object.assign(result, {
      skinTexts, capture, rescanDays, concerns: data.concerns, skinTypes: data.skinTypes,
      claudeAdvisorEnabled: claudeAdvisorEnabled(),
    });
    if (module === "look") {
      const categories = getVisibleCategories(data.categories);
      const visible = new Set(categories.map(({ key }) => key));
      const looks = data.looks.filter((look) => canDisplayLook(look, visible))
        .map(({ slug, name, coverImage, difficulty, featured, ...look }) => ({
          slug, name, coverImage, difficulty, featured, category: lookCategoryKey(look),
        }));
      Object.assign(result, { shadeMatching, reference, referenceSwatches: monkSwatches, categories, looks });
    }
    return res.json(result);
  } catch (error) { return next(error); }
}

const availabilityClients = new Set();
let availabilityTimer;
let availabilityPending = false;
let availabilitySnapshot;
let availabilityVersion = 0;
let heartbeatAt = 0;

function publishAvailability({ skinEnabled, lookEnabled }) {
  const next = JSON.stringify({ skinEnabled, lookEnabled });
  if (next === availabilitySnapshot) return;
  availabilitySnapshot = next;
  availabilityVersion += 1;
  for (const client of availabilityClients) {
    if (!client.write(`data: ${next}\n\n`)) client.end();
  }
}

async function pollAvailability() {
  if (availabilityPending) return;
  availabilityPending = true;
  const version = availabilityVersion;
  try {
    const settings = await getSettings();
    if (version === availabilityVersion && availabilityClients.size) publishAvailability(settings);
    if (Date.now() - heartbeatAt >= 15000) {
      heartbeatAt = Date.now();
      for (const client of availabilityClients) if (!client.write(": keepalive\n\n")) client.end();
    }
  } catch {
    // Analysis endpoints still enforce current settings before accepting a scan.
  } finally { availabilityPending = false; }
}

function streamAvailability(req, res) {
  res.set({ "Content-Type": "text/event-stream", "Cache-Control": "no-store, no-transform", "X-Accel-Buffering": "no" });
  res.flushHeaders();
  availabilityClients.add(res);
  if (availabilitySnapshot) res.write(`data: ${availabilitySnapshot}\n\n`);
  if (!availabilityTimer) {
    void pollAvailability();
    availabilityTimer = setInterval(pollAvailability, 2000);
    availabilityTimer.unref();
  }
  res.on("close", () => {
    availabilityClients.delete(res);
    if (availabilityClients.size === 0) {
      clearInterval(availabilityTimer);
      availabilityTimer = undefined;
      availabilitySnapshot = undefined;
    }
  });
}

module.exports = { getSettings, requireEnabled, publicConfig, streamAvailability, publishAvailability, defaultSkinTexts, defaultRetention, defaultRescanDays };
