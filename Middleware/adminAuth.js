require('../config/environment');
const jwt = require('jsonwebtoken');
const adminCollection = require('../models/adminModule');

async function verifyToken(req, res, next) {
  const authorization = req.headers.authorization;
  try {
    // Admin login uses an HTTP-only cookie. Marketing requests use the same
    // session, while retaining Bearer-token support for legacy callers.
    if (!authorization) {
      const cookieToken = req.cookies?.admin_auth_token;
      if (!cookieToken) {
        return res.status(401).json({ status: false, message: 'Admin session is missing. Please login again.' });
      }
      if (!process.env.JWT_SECRET) {
        console.error('JWT_SECRET is not configured.');
        return res.status(503).json({ status: false, message: 'Admin authentication is unavailable.' });
      }

      const decoded = jwt.verify(cookieToken, process.env.JWT_SECRET);
      const adminId = decoded.adminId || decoded.id;
      if (!adminId) {
        return res.status(401).json({ status: false, message: 'Invalid admin session.' });
      }
      const admin = await adminCollection.findById(adminId).select('_id email name role status sessionVersion permissions');
      if (!admin || admin.status !== 'ACTIVE' || (decoded.sessionVersion !== undefined && admin.sessionVersion !== decoded.sessionVersion)) {
        return res.status(401).json({ status: false, message: 'Admin session has expired. Please login again.' });
      }
      if (!admin.role) admin.role = 'super_admin';
      res.locals.admin_id = admin._id;
      res.locals.admin = admin;
      req.admin = admin;
      return next();
    }

    const [scheme, token, extra] = authorization.trim().split(/\s+/);
    if (scheme?.toLowerCase() !== 'bearer' || !token || extra) {
      return res.status(401).json({ status: false, message: 'Invalid admin token.' });
    }
    if (!process.env.JWT_ADMIN_SECRET) {
      console.error('JWT_ADMIN_SECRET is not configured.');
      return res.status(503).json({ status: false, message: 'Admin authentication is unavailable.' });
    }

    const decoded = jwt.verify(token, process.env.JWT_ADMIN_SECRET);
    if (!decoded.id) return res.status(401).json({ status: false, message: 'Invalid admin token.' });
    const admin = await adminCollection.findById(decoded.id).select('_id email name role status sessionVersion permissions');
    if (!admin) {
      return res.status(401).json({ status: false, message: 'Admin session has expired.' });
    }
    res.locals.admin_id = admin._id;
    // Legacy admin accounts predate the role field and retain full access.
    if (!admin.role) admin.role = 'super_admin';
    res.locals.admin = admin;
    return next();
  } catch (error) {
    if (error.name === 'JsonWebTokenError' || error.name === 'TokenExpiredError' || error.name === 'NotBeforeError') {
      return res.status(401).json({ status: false, message: 'Admin session is invalid or expired.' });
    }
    console.error('Admin authentication lookup failed:', error);
    return res.status(500).json({ status: false, message: 'Unable to verify the admin session.' });
  }
}

module.exports = verifyToken;





