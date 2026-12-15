function CheckAdminPermission(moduleName, action) {
  return function (req, res, next) {
    try {
      const admin = req.admin || res.locals.admin;

      if (!admin) {
        return res.status(401).json({
          status: false,
          message: "Admin authentication required.",
        });
      }

      if (String(admin.role).toUpperCase() === "SUPER_ADMIN") {
        return next();
      }

      // The named reviewer account has a blind workspace, including existing accounts.
      if (admin.roleName === "DERMATOLOGIST") {
        if (moduleName === "AI_DERM_AUDIT" && ["view", "edit"].includes(action)) return next();
        return res.status(403).json({ status: false, message: "This account is limited to blind dermatologist review." });
      }

      const permission = admin.permissions?.find(
        (item) =>
          item.module?.toUpperCase() === moduleName.toUpperCase()
      );

      if (!permission || permission[action] !== true) {
        return res.status(403).json({
          status: false,
          message: `You do not have permission to ${action} in ${moduleName}.`,
        });
      }

      next();
    } catch (error) {
      return res.status(500).json({
        status: false,
        message: "Permission validation failed.",
        error: error.message,
      });
    }
  };
}

module.exports = CheckAdminPermission;