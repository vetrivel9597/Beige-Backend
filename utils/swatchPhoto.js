const sharp = require("sharp");
const { hexToLab } = require("./shadeColor");

async function inspectSwatch(buffer) {
  const image = sharp(buffer, { limitInputPixels: 24_000_000 });
  const { format, pages } = await image.metadata();
  if (!["jpeg", "png", "webp"].includes(format) || pages > 1) throw new Error("Unsupported swatch format");

  const { data, info } = await image.autoOrient().resize({
    width: 1200, height: 1200, fit: "inside", withoutEnlargement: true,
  }).toColourspace("srgb").png().toBuffer({ resolveWithObject: true });
  const width = Math.max(1, Math.floor(info.width / 5));
  const height = Math.max(1, Math.floor(info.height / 5));
  const { data: pixels } = await sharp(data).extract({
    left: Math.floor((info.width - width) / 2),
    top: Math.floor((info.height - height) / 2),
    width,
    height,
  }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const totals = [0, 0, 0];
  let weight = 0;
  for (let index = 0; index < pixels.length; index += 4) {
    const alpha = pixels[index + 3];
    weight += alpha;
    for (let channel = 0; channel < 3; channel++) totals[channel] += pixels[index + channel] * alpha;
  }
  if (!weight) throw new Error("Transparent swatch");
  const hex = "#" + totals.map((total) => Math.round(total / weight).toString(16).padStart(2, "0")).join("").toUpperCase();
  return { hex, lab: hexToLab(hex), image: data };
}

module.exports = { inspectSwatch };
