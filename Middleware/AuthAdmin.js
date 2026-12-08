
const jwt = require("jsonwebtoken");
const AdminModel = require("../models/adminModule");
const { checkSession } = require("../Controllers/AdminController/StaffSecurityController");

const reviewerAccountRoutes = new Set([
  "/auth/me", "/admin-auth", "/admin-check-auth", "/admin-logout", "/admin-change-password", "/sidebar-modules",
  "/sessions/me", "/sessions/me/:sid",
]);
const aiRoutePrefixes = new Set(["/api/admin/v1/ai", "/admin/api/admin/v1/ai"]);

const adminAuth = async (req, res, next) => {
  try {
    const token = req.cookies.admin_auth_token;

    if (!token) {
      return res.status(401).json({
        status: false,
        message: "Authentication required",
      });
    }

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    if (decoded.purpose !== "admin-session" || decoded.mfa !== true || !decoded.adminId) {
      return res.status(401).json({ status: false, message: "Sign in with your authenticator to continue." });
    }

    const admin = await AdminModel.findById(decoded.adminId);

    if (!admin || admin.isDeleted) {
      return res.status(401).json({
        status: false,
        message: "Admin not found",
      });
    }

    if (
      admin.sessionVersion !== decoded.sessionVersion ||
      admin.status !== "ACTIVE"
    ) {
      return res.status(401).json({
        status: false,
        message: "Session expired. Please login again.",
      });
    }

    // Tokens issued since session tracking carry a session id that can be signed out on its own.
    if (decoded.sid && !(await checkSession(decoded.sid, admin._id))) {
      return res.status(401).json({ status: false, message: "Session expired. Please login again." });
    }

    if (admin.roleName === "DERMATOLOGIST" && admin.role !== "SUPER_ADMIN") {
      const path = req.route?.path;
      const blindReview = aiRoutePrefixes.has(req.baseUrl) && typeof path === "string" &&
        (path === "/audits" || path.startsWith("/audits/"));
      if (!blindReview && !(req.baseUrl === "/admin" && reviewerAccountRoutes.has(path))) {
        return res.status(403).json({ status: false, message: "This account is limited to blind dermatologist review." });
      }
    }

    req.admin = admin;
    req.adminSessionId = decoded.sid;
    res.locals.admin = admin;
    res.locals.admin_id = admin._id;
    next();

  } catch (error) {
    return res.status(401).json({
      status: false,
      message: "Invalid or expired token",
    });
  }
};

module.exports = adminAuth;
