
const mongoose = require("mongoose");
const AuditLog = require("../../models/AuditLog");

// ================= GET ALL AUDIT LOGS =================

exports.getAuditLogs = async (req, res) => {
  try {
    const {
      page = 1,
      limit = 10,
      user = "",
      module = "",
      action = "",
      fromDate = "",
      toDate = "",
      search = "",
    } = req.query;

    const currentPage = Math.max(parseInt(page, 10) || 1, 1);
    const perPage = Math.min(
      Math.max(parseInt(limit, 10) || 10, 1),
      100
    );

    const filter = {};

    // ================= USER FILTER =================

    if (user.trim()) {
      const userSearch = user.trim();

      if (mongoose.Types.ObjectId.isValid(userSearch)) {
        filter.adminId = userSearch;
      } else {
        filter.$or = [
          { adminName: { $regex: userSearch, $options: "i" } },
          { adminEmail: { $regex: userSearch, $options: "i" } },
        ];
      }
    }

    // ================= MODULE FILTER =================

    if (module.trim()) {
      filter.module = module.trim().toUpperCase();
    }

    // ================= ACTION FILTER =================

    if (action.trim()) {
      filter.action = action.trim().toUpperCase();
    }

    // ================= DATE FILTER =================

    if (fromDate || toDate) {
      filter.createdAt = {};

      if (fromDate) {
        const startDate = new Date(`${fromDate}T00:00:00.000Z`);

        if (Number.isNaN(startDate.getTime())) {
          return res.status(400).json({
            status: false,
            message: "Invalid from date",
          });
        }

        filter.createdAt.$gte = startDate;
      }

      if (toDate) {
        const endDate = new Date(`${toDate}T23:59:59.999Z`);

        if (Number.isNaN(endDate.getTime())) {
          return res.status(400).json({
            status: false,
            message: "Invalid to date",
          });
        }

        filter.createdAt.$lte = endDate;
      }
    }

    // ================= SEARCH FILTER =================

    if (search.trim()) {
      const searchRegex = {
        $regex: search.trim(),
        $options: "i",
      };

      const searchConditions = [
        { adminName: searchRegex },
        { adminEmail: searchRegex },
        { description: searchRegex },
        { module: searchRegex },
        { action: searchRegex },
        { targetName: searchRegex },
        { targetId: searchRegex },
        { ipAddress: searchRegex },
      ];

      if (filter.$or) {
        filter.$and = [
          { $or: filter.$or },
          { $or: searchConditions },
        ];

        delete filter.$or;
      } else {
        filter.$or = searchConditions;
      }
    }

    // ================= FETCH DATA =================

    const skip = (currentPage - 1) * perPage;

    const [logs, totalRows] = await Promise.all([
      AuditLog.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(perPage)
        .lean(),

      AuditLog.countDocuments(filter),
    ]);

    return res.status(200).json({
      status: true,
      message: "Audit logs fetched successfully",
      data: {
        logs,
        totalRows,
        currentPage,
        perPage,
        totalPages: Math.ceil(totalRows / perPage),
      },
    });
  } catch (error) {
    console.error("Get Audit Logs Error:", error);

    return res.status(500).json({
      status: false,
      message: "Failed to fetch audit logs",
      error: error.message,
    });
  }
};

// ================= GET SINGLE AUDIT LOG =================

exports.getAuditLogById = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        status: false,
        message: "Invalid audit log ID",
      });
    }

    const log = await AuditLog.findById(id).lean();

    if (!log) {
      return res.status(404).json({
        status: false,
        message: "Audit log not found",
      });
    }

    return res.status(200).json({
      status: true,
      message: "Audit log details fetched successfully",
      data: {
        log,
      },
    });
  } catch (error) {
    console.error("Get Audit Log Details Error:", error);

    return res.status(500).json({
      status: false,
      message: "Failed to fetch audit log details",
      error: error.message,
    });
  }
};
