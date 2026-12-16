const { deltaE2000 } = require("./ciede2000");

// Convert sRGB to CIELAB with the D65 reference white.
// https://www.oceanopticsbook.info/view/photometry-and-visibility/from-xyz-to-rgb
function hexToLab(hex) {
  if (typeof hex !== "string" || !/^#[a-f\d]{6}$/i.test(hex)) return null;
  const linear = hex.slice(1).match(/../g).map((part) => {
    const channel = parseInt(part, 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  const xyz = [
    [0.4124564, 0.3575761, 0.1804375],
    [0.2126729, 0.7151522, 0.0721750],
    [0.0193339, 0.1191920, 0.9503041],
  ].map((row) => row.reduce((sum, weight, index) => sum + weight * linear[index], 0));
  const referenceWhite = [0.95047, 1, 1.08883];
  const delta = 6 / 29;
  const [x, y, z] = xyz.map((component, index) => {
    const ratio = component / referenceWhite[index];
    return ratio > delta ** 3 ? Math.cbrt(ratio) : ratio / (3 * delta ** 2) + 4 / 29;
  });
  const round = (value) => Math.round(value * 100) / 100 || 0;
  return { l: Math.min(100, round(116 * y - 16)), a: round(500 * (x - y)), b: round(200 * (y - z)) };
}

function isLab(lab) {
  return Boolean(lab && [lab.l, lab.a, lab.b].every(Number.isFinite) && lab.l >= 0 && lab.l <= 100);
}

// Inverse of the same sRGB/D65 conversion. Returns null when LAB is outside sRGB.
function labToHex(lab) {
  if (!isLab(lab)) return null;
  const delta = 6 / 29;
  const inverse = (value) => value > delta ? value ** 3 : 3 * delta ** 2 * (value - 4 / 29);
  const fy = (lab.l + 16) / 116;
  const xyz = [inverse(fy + lab.a / 500) * 0.95047, inverse(fy), inverse(fy - lab.b / 200) * 1.08883];
  const linear = [
    3.2404542 * xyz[0] - 1.5371385 * xyz[1] - 0.4985314 * xyz[2],
    -0.969266 * xyz[0] + 1.8760108 * xyz[1] + 0.041556 * xyz[2],
    0.0556434 * xyz[0] - 0.2040259 * xyz[1] + 1.0572252 * xyz[2],
  ];
  if (linear.some((channel) => channel < -0.0005 || channel > 1.0005)) return null;
  const srgb = linear.map((channel) => {
    const bounded = Math.max(0, Math.min(1, channel));
    return Math.round(255 * (bounded <= 0.0031308 ? 12.92 * bounded : 1.055 * bounded ** (1 / 2.4) - 0.055));
  });
  return `#${srgb.map((channel) => channel.toString(16).padStart(2, "0")).join("").toUpperCase()}`;
}

function isLabConsistent(hex, lab, maxDeltaE = 2) {
  const converted = hexToLab(hex);
  return Boolean(converted && isLab(lab) && deltaE2000(converted, lab) <= maxDeltaE);
}

module.exports = { hexToLab, labToHex, isLab, isLabConsistent };
