const { Types } = require("mongoose");

const AuditLog = require("../models/AuditLog");


const sensitiveFields = [
  "password",
  "shiprocketpassword",
  "keysecret",
  "apikey",
  "accesstoken",
  "refreshtoken",
  "token",
  "authorization",
  "secret",
  "clientsecret",
  "otp",
  "resettoken",
];

const sanitizeData = (value) => {
  if (value === null || value === undefined) {
    return value;
  }

  if (Array.isArray(value)) {
    return value.map((item) => sanitizeData(item));
  }

  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString();
  }

  if (value instanceof Types.ObjectId) {
    return value.toHexString();
  }

  if (typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [
      key, sensitiveFields.includes(key.toLowerCase()) ? "[REDACTED]" : sanitizeData(entry),
    ]));
  }

  return value;
};


const createAuditLog = async ({
  req,
  admin,
  action,
  module,
  description,
  targetId = "",
  targetName = "",
  before = null,
  after = null,
}) => {
  try {
    const currentAdmin =
      admin ||
      req?.admin ||
      req?.user ||
      req?.adminData ||
      {};

    const forwardedIp = req?.headers?.["x-forwarded-for"];

    const ipAddress = forwardedIp
      ? String(forwardedIp).split(",")[0].trim()
      : req?.ip || req?.socket?.remoteAddress || "";

    const auditRecord = {
      adminId:
        currentAdmin?._id ||
        currentAdmin?.id ||
        currentAdmin?.adminId ||
        null,

      adminName:
        currentAdmin?.name ||
        currentAdmin?.adminName ||
        currentAdmin?.username ||
        "Unknown User",

      adminEmail:
        currentAdmin?.email ||
        currentAdmin?.adminEmail ||
        "",

      adminRole:
        currentAdmin?.role ||
        "",

      action: String(action || "UNKNOWN").toUpperCase(),

      module: String(module || "UNKNOWN").toUpperCase(),

      description: description || "",

      targetId: targetId ? String(targetId) : "",

      targetName: targetName || "",

      before: sanitizeData(before),

      after: sanitizeData(after),

      ipAddress,

      userAgent: req?.headers?.["user-agent"] || "",

      requestMethod: req?.method || "",

      requestUrl: req?.originalUrl || req?.url || "",
    };

    const savedLog = await AuditLog.create(auditRecord);

    return {
      status: true,
      data: savedLog,
    };
  } catch (error) {
    console.error("Create Audit Log Error:", error);

    // Audit failures should be visible to the calling controller.
    return {
      status: false,
      message: error.message,
    };
  }
};

module.exports = {
  createAuditLog,
  sanitizeData,
};
