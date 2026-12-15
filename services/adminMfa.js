const crypto = require("node:crypto");
const { Secret, TOTP } = require("otpauth");
const Admin = require("../models/adminModule");
const Challenge = require("../models/AdminLoginChallenge");

const challengeLifetime = 10 * 60 * 1000;
const cooldown = 60 * 1000;
const maxAttempts = 6;
const stepMs = 30 * 1000;

const mfaError = (status, message) => Object.assign(new Error(message), { status });

function derivedKey(purpose) {
  return crypto.createHmac("sha256", process.env.CRYPTO_SECRET).update(`beige-admin-mfa:${purpose}`).digest();
}

function hash(purpose, value) {
  return crypto.createHmac("sha256", derivedKey(purpose)).update(value).digest("hex");
}

function seal(secret, adminId) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", derivedKey("authenticator"), iv);
  cipher.setAAD(Buffer.from(String(adminId)));
  const ciphertext = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), ciphertext].map((part) => part.toString("base64url")).join(".");
}

function unseal(secret, adminId) {
  const [iv, tag, ciphertext] = secret.split(".").map((part) => Buffer.from(part, "base64url"));
  const decipher = crypto.createDecipheriv("aes-256-gcm", derivedKey("authenticator"), iv);
  decipher.setAAD(Buffer.from(String(adminId)));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
}

async function begin(admin, sendEmailCode) {
  const token = crypto.randomBytes(32).toString("hex");
  const tokenHash = hash("challenge", token);
  const now = Date.now();
  const stage = admin.mfaSecret ? "authenticator" : "email";
  const emailCode = stage === "email" ? String(crypto.randomInt(0, 1000000)).padStart(6, "0") : "";
  try {
    await Challenge.updateOne(
      { _id: admin._id, $or: [{ retryAt: { $lte: new Date(now) } }, { sessionVersion: { $ne: admin.sessionVersion || 0 } }] },
      {
        $set: {
          tokenHash, stage, attempts: 0, sessionVersion: admin.sessionVersion || 0,
          expiresAt: new Date(now + challengeLifetime), retryAt: new Date(now + cooldown),
          emailCodeHash: emailCode ? hash("email-code", `${tokenHash}:${emailCode}`) : "",
        },
        $unset: { pendingSecret: 1 },
      },
      { upsert: true }
    );
  } catch (error) {
    if (error.code === 11000) throw mfaError(429, "Wait a minute before starting another sign-in attempt.");
    throw error;
  }

  if (emailCode) {
    try {
      await sendEmailCode(admin.email, emailCode);
    } catch (error) {
      await Challenge.deleteOne({ _id: admin._id, tokenHash });
      console.error("Admin enrollment email failed:", error.code || error.name);
      throw mfaError(503, "Unable to send your setup code. Please try again.");
    }
  }
  return { token, stage };
}

function verifyTotp(secret, adminId, code, timestamp) {
  if (!/^\d{6}$/.test(code)) return null;
  const totp = new TOTP({ secret: Secret.fromBase32(unseal(secret, adminId)) });
  const delta = totp.validate({ token: code, timestamp, window: 1 });
  return delta === null ? null : Math.floor(timestamp / stepMs) + delta;
}

async function advance(token, rawCode) {
  if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token) || typeof rawCode !== "string") {
    throw mfaError(400, "Enter a valid verification code.");
  }
  const code = rawCode.trim();
  const time = Date.now();
  const tokenHash = hash("challenge", token);
  const filter = { tokenHash, expiresAt: { $gt: new Date(time) } };
  const challenge = await Challenge.findOneAndUpdate(
    { ...filter, attempts: { $lt: maxAttempts } }, { $inc: { attempts: 1 } }, { new: true }
  ).lean();
  if (!challenge) throw mfaError(401, "Your verification attempt expired. Sign in again.");

  const admin = await Admin.findById(challenge._id).select("+mfaSecret +mfaLastStep +mfaRecoveryHashes");
  if (!admin || admin.status !== "ACTIVE" || admin.isDeleted || (admin.sessionVersion || 0) !== challenge.sessionVersion) {
    throw mfaError(401, "Your verification attempt expired. Sign in again.");
  }
  const wrongCode = () => mfaError(401, "That verification code is invalid or has already been used.");

  if (challenge.stage === "email") {
    const expected = Buffer.from(challenge.emailCodeHash, "hex");
    const provided = Buffer.from(hash("email-code", `${tokenHash}:${code}`), "hex");
    if (!/^\d{6}$/.test(code) || !crypto.timingSafeEqual(expected, provided)) throw wrongCode();
    const secret = new Secret({ size: 20 }).base32;
    const updated = await Challenge.updateOne(
      { ...filter, stage: "email" },
      { $set: { stage: "authenticator", pendingSecret: seal(secret, admin._id), attempts: 0 }, $unset: { emailCodeHash: 1 } }
    );
    if (!updated.matchedCount) throw wrongCode();
    return { stage: "authenticator", setupKey: secret };
  }

  const secret = admin.mfaSecret || challenge.pendingSecret;
  if (!secret) throw wrongCode();
  const enrolling = !admin.mfaSecret;
  const step = verifyTotp(secret, admin._id, code, time);
  const recover = !enrolling && /^[a-f\d]{24}$/i.test(code);
  const recoveryHash = recover ? hash("recovery", `${admin.id}:${code.toLowerCase()}`) : null;
  if (step === null ? !recoveryHash || !admin.mfaRecoveryHashes.includes(recoveryHash) : step <= (admin.mfaLastStep ?? -1)) {
    throw wrongCode();
  }

  const consumed = await Challenge.deleteOne({ ...filter, stage: "authenticator" });
  if (!consumed.deletedCount) throw wrongCode();
  const recoveryCodes = enrolling ? Array.from({ length: 8 }, () => crypto.randomBytes(12).toString("hex")) : undefined;
  const guard = { _id: admin._id, status: "ACTIVE", isDeleted: { $ne: true } };
  if (challenge.sessionVersion === 0) {
    guard.$and = [{ $or: [{ sessionVersion: 0 }, { sessionVersion: { $exists: false } }] }];
  } else {
    guard.sessionVersion = challenge.sessionVersion;
  }
  const update = { $inc: { sessionVersion: 1 }, $set: { lastLogin: new Date(time) } };
  if (step !== null) {
    guard.$or = [{ mfaLastStep: { $exists: false } }, { mfaLastStep: null }, { mfaLastStep: { $lt: step } }];
    update.$set.mfaLastStep = step;
  } else {
    guard.mfaRecoveryHashes = recoveryHash;
    update.$pull = { mfaRecoveryHashes: recoveryHash };
  }
  if (enrolling) {
    update.$set.mfaSecret = secret;
    update.$set.mfaRecoveryHashes = recoveryCodes.map((item) => hash("recovery", `${admin.id}:${item}`));
  }

  const verified = await Admin.findOneAndUpdate(guard, update, { new: true });
  if (!verified) throw wrongCode();
  return { admin: verified, recoveryCodes };
}

module.exports = { begin, advance };
