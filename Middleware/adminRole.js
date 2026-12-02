
const allowedRoles = new Set([
  "SUPER_ADMIN",
  "ADMIN",
  "SUB_ADMIN",
]);

function requireAdminRole(...roles) {
  const permitted = new Set(
    roles.map((role) => String(role).toUpperCase())
  );

  return function enforceAdminRole(req, res, next) {
    const admin = res.locals.admin || req.admin;

    if (!admin) {
      return res.status(401).json({
        status: false,
        message: "Admin authentication required.",
      });
    }

    const role = String(admin.role || "").toUpperCase();

    if (!allowedRoles.has(role)) {
      return res.status(403).json({
        status: false,
        message: "Invalid admin role.",
      });
    }

    if (role === "SUPER_ADMIN") {
      return next();
    }

    if (permitted.size > 0 && !permitted.has(role)) {
      return res.status(403).json({
        status: false,
        message: "Your admin role does not allow this action.",
      });
    }

    return next();
  };
}

module.exports = requireAdminRole;
