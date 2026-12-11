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

module.exports = { hexToLab, isLab };
