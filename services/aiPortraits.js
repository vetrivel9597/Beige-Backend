const { createCipheriv, createDecipheriv, randomBytes } = require("node:crypto");
const sharp = require("sharp");
const AIAnalysis = require("../models/AIAnalysis");
const { createAuditLog } = require("./auditLogService");

const key = () => /^[a-f0-9]{64}$/i.test(process.env.AI_PORTRAIT_KEY || "")
  ? Buffer.from(process.env.AI_PORTRAIT_KEY, "hex") : null;

const enabled = () => Boolean(key());
const retained = (now = new Date()) => ({ customerOptedIn: true, photoExpiresAt: { $gt: now } });

async function preparePortrait(req, frame) {
  if (!enabled() || !req.authUserId || req.body.saveResult !== "true" ||
      req.body.savePhoto !== "true" || req.body.consent !== "true") return undefined;
  const image = await sharp(frame).resize({ width: 224, height: 224, fit: "inside" })
    .jpeg({ quality: 65 }).toBuffer();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  cipher.setAAD(Buffer.from(String(req.authUserId)));
  const ciphertext = Buffer.concat([cipher.update(image), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString("base64");
}

async function viewPortrait(req, res, scanId) {
  res.set("Cache-Control", "no-store");
  if (!enabled()) return res.status(503).json({ status: false, message: "Photo retention is unavailable." });
  const scan = await AIAnalysis.findOne({ _id: scanId, ...retained() })
    .select("userId +encryptedPhoto").lean();
  if (!scan?.encryptedPhoto) return res.status(404).json({ status: false, message: "The photo has expired or been removed." });
  const encrypted = Buffer.from(scan.encryptedPhoto, "base64");
  const decipher = createDecipheriv("aes-256-gcm", key(), encrypted.subarray(0, 12));
  decipher.setAAD(Buffer.from(String(scan.userId)));
  decipher.setAuthTag(encrypted.subarray(12, 28));
  const image = Buffer.concat([decipher.update(encrypted.subarray(28)), decipher.final()]);
  const watermark = Buffer.from('<svg width="224" height="32"><rect width="224" height="32" fill="black" opacity=".65"/><text x="112" y="21" text-anchor="middle" fill="white" font-family="sans-serif" font-size="11">BEIGE · PRIVATE REVIEW</text></svg>');
  const watermarked = await sharp(image)
    .resize(224, 224, { fit: "contain", background: "#171717" })
    .composite([{ input: watermark, gravity: "south" }]).jpeg().toBuffer();
  const audit = await createAuditLog({ req, module: "AI_SCAN_LOGS", action: "VIEW",
    targetId: scanId, description: "Viewed an opted-in scan photo" });
  if (!audit.status) return res.status(503).json({ status: false, message: "The photo could not be opened because the view could not be logged." });
  return res.json({ status: true, image: watermarked.toString("base64") });
}

function purgeExpiredPortraits(now = new Date()) {
  return AIAnalysis.updateMany({ photoExpiresAt: { $lte: now } },
    { $unset: { encryptedPhoto: "", photoExpiresAt: "" } });
}

module.exports = { enabled, retained, preparePortrait, viewPortrait, purgeExpiredPortraits };
