// Staff session list, sign-out and forced password reset (Admin spec 3.10 staff and security).
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const mongoose = require("mongoose");
const AdminModel = require("../../models/adminModule");
const AdminSession = require("../../models/AdminSession");
const { describeClient } = require("../../services/aiScanSummary");
const { sendNotification } = require("../../services/NotificationService");
const { createAuditLog } = require("../../services/auditLogService");

const SESSION_MS = 24 * 60 * 60 * 1000;
const RESET_MS = 24 * 60 * 60 * 1000;

async function startSession(admin, req) {
  const sid = crypto.randomBytes(18).toString("base64url");
  await AdminSession.create({
    _id: sid, adminId: admin._id, ip: String(req.ip || "").slice(0, 64),
    client: describeClient(req.headers["user-agent"]), expiresAt: new Date(Date.now() + SESSION_MS),
  });
  return sid;
}

// Called by the auth middleware for tokens that carry a session id.
async function checkSession(sid, adminId) {
  const session = await AdminSession.findOne({ _id: sid, adminId, revokedAt: null, expiresAt: { $gt: new Date() } })
    .select("lastSeenAt").lean();
  if (!session) return false;
  if (Date.now() - new Date(session.lastSeenAt).getTime() > 5 * 60000) {
    AdminSession.updateOne({ _id: sid }, { $set: { lastSeenAt: new Date() } }).catch(() => {});
  }
  return true;
}

const listFor = (adminId, currentSid) => AdminSession.find({ adminId, revokedAt: null, expiresAt: { $gt: new Date() } })
  .sort({ lastSeenAt: -1 }).limit(50).lean()
  .then((rows) => rows.map(({ _id, ip, client, createdAt, lastSeenAt }) => ({
    id: _id, ip, client, createdAt, lastSeenAt, current: _id === currentSid,
  })));

const validStaff = async (res, id) => {
  if (!mongoose.isValidObjectId(id)) { res.status(400).json({ status: false, message: "Invalid staff ID" }); return null; }
  const staff = await AdminModel.findOne({ _id: id, isDeleted: { $ne: true } });
  if (!staff) { res.status(404).json({ status: false, message: "Staff member not found" }); return null; }
  return staff;
};

exports.startSession = startSession;
exports.checkSession = checkSession;

exports.mySessions = async (req, res, next) => {
  try {
    res.set("Cache-Control", "no-store");
    return res.json({ status: true, sessions: await listFor(req.admin._id, req.adminSessionId) });
  } catch (error) { return next(error); }
};

exports.endMySession = async (req, res, next) => {
  try {
    const result = await AdminSession.updateOne({ _id: req.params.sid, adminId: req.admin._id, revokedAt: null }, { $set: { revokedAt: new Date() } });
    if (!result.modifiedCount) return res.status(404).json({ status: false, message: "Session not found" });
    return res.json({ status: true, message: "Session signed out" });
  } catch (error) { return next(error); }
};

exports.staffSessions = async (req, res, next) => {
  try {
    const staff = await validStaff(res, req.params.id);
    if (!staff) return;
    res.set("Cache-Control", "no-store");
    return res.json({ status: true, sessions: await listFor(staff._id, req.adminSessionId) });
  } catch (error) { return next(error); }
};

async function signOutEverywhere(staff) {
  await AdminModel.updateOne({ _id: staff._id }, { $inc: { sessionVersion: 1 } });
  await AdminSession.updateMany({ adminId: staff._id, revokedAt: null }, { $set: { revokedAt: new Date() } });
}

exports.endStaffSession = async (req, res, next) => {
  try {
    const staff = await validStaff(res, req.params.id);
    if (!staff) return;
    const result = await AdminSession.updateOne({ _id: req.params.sid, adminId: staff._id, revokedAt: null }, { $set: { revokedAt: new Date() } });
    if (!result.modifiedCount) return res.status(404).json({ status: false, message: "Session not found" });
    await createAuditLog({ req, action: "UPDATE", module: "STAFF", targetId: String(staff._id), description: `Signed out a session of ${staff.email}` });
    return res.json({ status: true, message: "Session signed out" });
  } catch (error) { return next(error); }
};

exports.endAllStaffSessions = async (req, res, next) => {
  try {
    const staff = await validStaff(res, req.params.id);
    if (!staff) return;
    await signOutEverywhere(staff);
    await createAuditLog({ req, action: "UPDATE", module: "STAFF", targetId: String(staff._id), description: `Signed out ${staff.email} everywhere` });
    return res.json({ status: true, message: `${staff.name || staff.email} is signed out everywhere.` });
  } catch (error) { return next(error); }
};

// The old password stops working at once, every session ends, and a reset link valid for 24 hours is emailed.
exports.forcePasswordReset = async (req, res, next) => {
  try {
    const staff = await validStaff(res, req.params.id);
    if (!staff) return;
    if (String(staff._id) === String(req.admin._id)) {
      return res.status(400).json({ status: false, message: "Use the forgotten-password link to reset your own password." });
    }
    if (!process.env.ADMIN_URL) return res.status(500).json({ status: false, message: "ADMIN_URL is not configured, so no reset link can be sent." });
    const rawToken = crypto.randomBytes(32).toString("hex");
    const unusable = await bcrypt.hash(crypto.randomBytes(32).toString("hex"), 12);
    await AdminModel.updateOne({ _id: staff._id }, { $set: {
      password: unusable, resetToken: crypto.createHash("sha256").update(rawToken).digest("hex"),
      resetTokenExpires: new Date(Date.now() + RESET_MS),
    } });
    await signOutEverywhere(staff);
    const link = `${process.env.ADMIN_URL}/resetpassword/${rawToken}`;
    let emailed = true;
    try {
      await sendNotification({ recipient: staff.email, template: { channel: "EMAIL", subject: "Reset your Beige admin password",
        body: `Hello ${staff.name || ""},\n\nAn administrator has asked you to set a new password. Your previous password no longer works.\n\nSet a new password within 24 hours: ${link}\n` } });
    } catch (error) {
      emailed = false;
      console.error("Forced reset email failed:", error.message);
    }
    await createAuditLog({ req, action: "UPDATE", module: "STAFF", targetId: String(staff._id),
      description: `Forced a password reset for ${staff.email}${emailed ? "" : " (email failed)"}` });
    return res.json({ status: true, emailed, message: emailed
      ? `${staff.name || staff.email} is signed out and has been emailed a reset link.`
      : `${staff.name || staff.email} is signed out, but the reset email could not be sent. Ask them to use "Forgot password".` });
  } catch (error) { return next(error); }
};
