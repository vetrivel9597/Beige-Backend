const crypto = require("node:crypto");
const bcrypt = require("bcryptjs");
const User = require("../models/User");
const Token = require("../models/authToken");
const OTP = require("../models/Otp");
const sendEmail = require("../utils/sendEmail");

const expiryMinutes = 30;
const digest = (token) => crypto.createHash("sha256").update(token).digest("hex");

async function sendPasswordReset(user) {
  const token = crypto.randomBytes(32).toString("hex");
  const hash = digest(token);
  const result = await User.updateOne(
    { _id: user._id, isBlocked: { $ne: true } },
    { $set: { passwordResetTokenHash: hash, passwordResetExpires: new Date(Date.now() + expiryMinutes * 60000) } }
  );
  if (!result.matchedCount) return false;
  const link = new URL("/reset-password", process.env.FRONTEND_URL);
  link.searchParams.set("token", token);
  try {
    await sendEmail({
      to: user.email,
      subject: "Reset your Beige password",
      text: `Open this link to choose a new password: ${link}\n\nThis link expires in ${expiryMinutes} minutes and works once.`,
    });
    return true;
  } catch (error) {
    await User.updateOne({ _id: user._id, passwordResetTokenHash: hash }, {
      $unset: { passwordResetTokenHash: 1, passwordResetExpires: 1 },
    });
    throw error;
  }
}

async function resetPassword(token, password) {
  if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token)) return false;
  const filter = () => ({
    passwordResetTokenHash: digest(token),
    passwordResetExpires: { $gt: new Date() },
    isBlocked: { $ne: true },
  });
  if (!(await User.exists(filter()))) return false;
  const hash = await bcrypt.hash(password, 12);
  const user = await User.findOneAndUpdate(filter(), {
    $set: { password: hash },
    $inc: { authVersion: 1 },
    $unset: { passwordResetTokenHash: 1, passwordResetExpires: 1 },
  }).select("_id email");
  if (!user) return false;
  const cleanup = await Promise.allSettled([
    Token.deleteMany({ userId: user._id }),
    OTP.deleteMany({ email: user.email, type: "login" }),
  ]);
  for (const result of cleanup) {
    if (result.status === "rejected") console.error("Password reset cleanup failed:", result.reason.message);
  }
  return true;
}

module.exports = { sendPasswordReset, resetPassword };
