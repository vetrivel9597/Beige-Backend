const roles = ["primer", "foundation", "concealer", "contour", "bronzer", "blush", "highlighter",
  "eyeshadow", "eyeliner", "mascara", "brows", "lip_liner", "lipstick", "setting_spray"];
const finishes = ["matte", "satin", "dewy", "shimmer"];
const coverages = ["sheer", "medium", "full"];
const families = ["red", "nude", "berry", "pink", "peach", "coral", "brown", "plum", "bronze", "gold", "neutral"];

const normalize = (value) => typeof value === "string" ? value.trim().toLowerCase().replace(/[\s-]+/g, "_") : "";
function normalizeRole(value) {
  const normalized = normalize(value);
  return ["gloss", "lip_gloss", "lipstick/gloss", "lipstick_gloss"].includes(normalized) ? "lipstick" : normalized;
}

module.exports = { roles, finishes, coverages, families, normalize, normalizeRole };
