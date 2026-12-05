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