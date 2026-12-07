const attributes = ["lipColor", "eyeColor", "blushColor", "linerStyle", "finish"];
const colors = ["red", "nude", "berry", "pink", "peach", "coral", "brown", "plum", "bronze", "gold",
  "black", "white", "blue", "green", "purple", "silver", "gray", "clear"];
const values = {
  lipColor: colors, eyeColor: colors, blushColor: colors,
  linerStyle: ["none", "winged", "tightline", "smudged", "graphic", "waterline", "classic"],
  finish: ["matte", "satin", "dewy", "shimmer", "glossy"],
};
const isColor = new Set(["lipColor", "eyeColor", "blushColor"]);

function extractReferenceStyle(result, fields) {
  return Object.fromEntries(fields.flatMap((key) => {
    const raw = result?.[key];
    if (typeof raw !== "string") return [];
    const value = raw.trim().toLowerCase();
    return values[key].includes(value) || (isColor.has(key) && /^#[a-f0-9]{6}$/.test(value)) ? [[key, value]] : [];
  }));
}

const defaults = {
  enabled: false, attributes,
  disclaimer: "We use this reference only to describe makeup colours and style. The image is discarded after processing.",
};

function validateReferenceSettings(input) {
  const { enabled, attributes: fields, disclaimer } = input || {};
  if (typeof enabled !== "boolean" || !Array.isArray(fields) || fields.some((key) => !attributes.includes(key)) ||
      (enabled && !fields.length) || typeof disclaimer !== "string" || !disclaimer.trim() || disclaimer.length > 400) return null;
  return { enabled, attributes: [...new Set(fields)], disclaimer: disclaimer.trim() };
}

module.exports = { attributes, defaults, values, extractReferenceStyle, validateReferenceSettings };
