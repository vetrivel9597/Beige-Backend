const bcrypt = require("bcryptjs");
const { randomBytes } = require("node:crypto");
const mongoose = require("mongoose");
const AdminModel = require("../../models/adminModule");

const MODULES = exports.MODULES = [
  "DASHBOARD",
  "PRODUCT",
  "CATEGORY",
  "COLLECTION",
  "SHADES",
  "INVENTORY",
  "WAREHOUSE",
  "ORDERS",
  "RETURNS",
  "PAYMENTS",
  "CUSTOMERS",
  "REVIEWS",
  "SKIN_AI",
  "LOOK_AI",
  "AI_SAFETY",
  "AI_SCAN_LOGS",
  "AI_DERM_AUDIT",
  "MARKETING",
  "CMS",
  "NOTIFICATIONS",
  "REPORTS",
  "SETTINGS",
  "SUB_ADMIN",
  "AUDIT_LOG",
];

// Named roles from the Admin spec (4.6). Choosing one fills in the permission grid; it can still be adjusted.
const ALL = ["view", "create", "edit", "delete", "export"];
const grant = (actions, ...modules) => modules.map((module) => ({ module, actions }));
const ROLE_PRESETS = exports.ROLE_PRESETS = {
  CATALOG_MANAGER: {
    label: "Catalog Manager",
    description: "Products, categories, collections, shades and stock.",
    grants: [
      ...grant(["view"], "DASHBOARD"),
      ...grant(ALL, "PRODUCT", "CATEGORY", "COLLECTION", "SHADES"),
      ...grant(["view", "create", "edit", "export"], "INVENTORY", "WAREHOUSE"),
      ...grant(["view", "edit"], "REVIEWS"),
      ...grant(["view", "export"], "REPORTS"),
    ],
  },
  ORDER_MANAGER: {
    label: "Order Manager",
    description: "Orders, shipping, returns and refunds.",
    grants: [
      ...grant(["view"], "DASHBOARD", "CUSTOMERS", "INVENTORY", "NOTIFICATIONS"),
      ...grant(["view", "create", "edit", "export"], "ORDERS", "RETURNS"),
      ...grant(["view", "export"], "PAYMENTS", "REPORTS"),
    ],
  },
  SUPPORT: {
    label: "Support",
    description: "Helps customers with orders, returns, reviews and AI results.",
    grants: [
      ...grant(["view"], "DASHBOARD", "AI_SCAN_LOGS"),
      ...grant(["view", "edit"], "ORDERS", "CUSTOMERS", "REVIEWS"),
      ...grant(["view", "create", "edit"], "RETURNS"),
    ],
  },
  AI_MANAGER: {
    label: "AI Manager",
    description: "SkinAI, LookAI, safety rules and scan logs; product AI tags and shades.",
    grants: [
      ...grant(["view"], "DASHBOARD", "REPORTS"),
      ...grant(ALL, "SKIN_AI", "LOOK_AI", "AI_SAFETY"),
      ...grant(["view", "edit", "export"], "AI_SCAN_LOGS"),
      ...grant(["view", "create", "export"], "AI_DERM_AUDIT"),
      ...grant(["view", "edit"], "PRODUCT", "SHADES"),
    ],
  },
  DERMATOLOGIST: {
    label: "Dermatologist",
    description: "Labels opted-in SkinAI photos in blind review batches.",
    grants: [
      ...grant(["view", "edit"], "AI_DERM_AUDIT"),
    ],
  },
};
const presetPermissions = (key) => ROLE_PRESETS[key].grants.map(({ module, actions }) =>
  Object.fromEntries([["module", module], ...ALL.map((action) => [action, actions.includes(action)])]));
const sameGrants = (a, b) => {
  const key = (list) => JSON.stringify([...list].map((p) => [p.module, ...ALL.map((action) => Boolean(p[action]))]).sort());
  return key(a) === key(b);
};

exports.getRolePresets = (req, res) => res.json({
  status: true,
  data: Object.entries(ROLE_PRESETS).map(([key, { label, description }]) => ({ key, label, description, permissions: presetPermissions(key) })),
});

const isValidId = (id) => mongoose.Types.ObjectId.isValid(id);

const adminFilter = {
  role: "SUB_ADMIN",
  isDeleted: { $ne: true },
};

exports.getModules = async (req, res) => {
  try {
    return res.status(200).json({
      status: true,
      message: "Modules fetched successfully",
      data: MODULES,
    });
  } catch (error) {
    console.error("Get Modules Error:", error);
    return res.status(500).json({
      status: false,
      message: "Failed to fetch modules",
    });
  }
};

exports.viewAdmins = async (req, res) => {
  try {
    const admins = await AdminModel.find(adminFilter)
      .select("-password -otp -resetToken -resetOtp")
      .sort({ createdAt: -1 })
      .lean();

    return res.status(200).json({
      status: true,
      message: "Sub-admins fetched successfully",
      data: admins,
    });
  } catch (error) {
    console.error("View Sub Admins Error:", error);
    return res.status(500).json({
      status: false,
      message: "Failed to fetch sub-admins",
    });
  }
};

exports.getAdminById = async (req, res) => {
  try {
    const { id } = req.params;

    if (!isValidId(id)) {
      return res.status(400).json({
        status: false,
        message: "Invalid sub-admin ID",
      });
    }

    const admin = await AdminModel.findOne({
      _id: id,
      ...adminFilter,
    })
      .select("-password -otp -resetToken -resetOtp")
      .lean();

    if (!admin) {
      return res.status(404).json({
        status: false,
        message: "Sub-admin not found",
      });
    }

    return res.status(200).json({
      status: true,
      message: "Sub-admin fetched successfully",
      data: admin,
    });
  } catch (error) {
    console.error("Get Sub Admin Error:", error);
    return res.status(500).json({
      status: false,
      message: "Failed to fetch sub-admin",
    });
  }
};

function readStaffDetails(body) {
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const { status, permissions } = body;
  if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw Object.assign(new Error("A name and valid email are required"), { status: 400 });
  }
  if (!["ACTIVE", "INACTIVE"].includes(status) || !Array.isArray(permissions)) {
    throw Object.assign(new Error("Select a valid status and permissions"), { status: 400 });
  }

  const seen = new Set();
  const grants = permissions.map((permission) => {
    const module = permission?.module;
    if (!MODULES.includes(module) || seen.has(module)) {
      throw Object.assign(new Error("Each permission must use a distinct, valid module"), { status: 400 });
    }
    seen.add(module);
    const { create, edit, delete: remove, export: download } = permission;
    return {
      module,
      view: [permission.view, create, edit, remove, download].includes(true),
      create: create === true,
      edit: edit === true,
      delete: remove === true,
      export: download === true,
    };
  }).filter((permission) => permission.view);
  if (!grants.length) {
    throw Object.assign(new Error("Select at least one module permission"), { status: 400 });
  }
  const roleName = typeof body.roleName === "string" && body.roleName ? body.roleName : "";
  if (roleName && !ROLE_PRESETS[roleName]) {
    throw Object.assign(new Error("Select a valid role"), { status: 400 });
  }
  return { name, email, status, permissions: grants, roleName,
    roleCustomised: Boolean(roleName) && !sameGrants(grants, presetPermissions(roleName)) };
}

exports.createAdmin = async (req, res, next) => {
  try {
    const details = readStaffDetails(req.body);
    const admin = await AdminModel.create({
      ...details,
      role: "SUB_ADMIN",
      createdBy: req.admin._id,
      password: await bcrypt.hash(randomBytes(32).toString("hex"), 12),
    });
    return res.status(201).json({
      status: true,
      message: "Sub-admin created. They can set a password using Forgot Password.",
      data: { id: admin.id },
    });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({ status: false, message: "Email address already exists" });
    }
    return next(error);
  }
};

exports.updateAdmin = async (req, res) => {
  try {
    const { id } = req.params;
    if (!isValidId(id)) {
      return res.status(400).json({ status: false, message: "Invalid sub-admin ID" });
    }
    const details = readStaffDetails(req.body);

    const admin = await AdminModel.findOne({
      _id: id,
      ...adminFilter,
    });

    if (!admin) {
      return res.status(404).json({
        status: false,
        message: "Sub-admin not found",
      });
    }

    const duplicateEmail = await AdminModel.findOne({
      email: details.email,
      _id: { $ne: id },
      isDeleted: { $ne: true },
    });

    if (duplicateEmail) {
      return res.status(409).json({
        status: false,
        message: "Email address already exists",
      });
    }

    admin.set(details);
    admin.sessionVersion += 1;

    await admin.save();

    const updatedAdmin = await AdminModel.findById(id)
      .select("-password -otp -resetToken -resetOtp")
      .lean();

    return res.status(200).json({
      status: true,
      message: "Sub-admin updated successfully",
      data: updatedAdmin,
    });
  } catch (error) {
    console.error("Update Sub Admin Error:", error);

    if (error.code === 11000) {
      return res.status(409).json({
        status: false,
        message: "Email address already exists",
      });
    }

    if (error.status === 400 || error.name === "ValidationError") {
      return res.status(400).json({
        status: false,
        message: error.message,
      });
    }

    return res.status(500).json({
      status: false,
      message: "Failed to update sub-admin",
    });
  }
};

exports.deleteAdmin = async (req, res) => {
  try {
    const { id } = req.params;

    if (!isValidId(id)) {
      return res.status(400).json({
        status: false,
        message: "Invalid sub-admin ID",
      });
    }

    const admin = await AdminModel.findOne({
      _id: id,
      ...adminFilter,
    });

    if (!admin) {
      return res.status(404).json({
        status: false,
        message: "Sub-admin not found",
      });
    }

    admin.isDeleted = true;
    admin.status = "INACTIVE";
    admin.sessionVersion = (admin.sessionVersion || 0) + 1;

    await admin.save();

    return res.status(200).json({
      status: true,
      message: "Sub-admin deleted successfully",
    });
  } catch (error) {
    console.error("Delete Sub Admin Error:", error);
    return res.status(500).json({
      status: false,
      message: "Failed to delete sub-admin",
    });
  }
};