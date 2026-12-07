const { getAssessmentConversions } = require("../../services/aiAttribution");
const { Types } = require("mongoose");
const Admin = require("../../models/adminModule");
const Product = require("../../models/Product");
const Category = require("../../models/Category");
const Collection = require("../../models/Collection");
const Warehouse = require("../../models/Warehouse");
const Orders = require("../../models/Orders");
const User = require("../../models/User");
const Return = require("../../models/ReturnModel");
const Review = require("../../models/Review");
const AIAnalysis = require("../../models/AIAnalysis");

const dayMs = 86400000;
const offsetMs = 19800000;
const dayLabel = (now) => new Date(now + offsetMs).toISOString().slice(0, 10);

function parseDay(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return NaN;
  const time = Date.parse(`${value}T00:00:00+05:30`);
  return Number.isFinite(time) && dayLabel(time) === value ? time : NaN;
}

function dateRange({ period = "30", from, to }) {
  const today = parseDay(dayLabel(Date.now()));
  const days = { "1": 1, "7": 7, "30": 30 }[period];
  const start = period === "custom" ? parseDay(from) : today - (days - 1) * dayMs;
  const end = (period === "custom" ? parseDay(to) : today) + dayMs;
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start || end > today + dayMs || end - start > 366 * dayMs) {
    return null;
  }
  return { from: dayLabel(start), to: dayLabel(end - dayMs), query: { $gte: new Date(start), $lt: new Date(end) } };
}

const available = { productStatus: 1 };
const lowStock = {
  ...available,
  quantity: { $gt: 0 },
  $expr: { $lte: ["$quantity", { $ifNull: ["$lowStockThreshold", 5] }] },
};
const dayGroup = (field) => ({ $dateToString: { date: field, format: "%Y-%m-%d", timezone: "Asia/Kolkata" } });
const groupCount = (key) => ({ $group: { _id: key, count: { $sum: 1 } } });

exports.dashboard = async (req, res, next) => {
  try {
    const range = dateRange(req.query);
    if (!range) return res.status(400).json({ status: false, message: "Choose a valid date range of up to 366 days." });
    const { role, permissions = [] } = req.admin;
    const isSuperAdmin = role === "SUPER_ADMIN";
    const canView = (module) => isSuperAdmin || permissions.some((grant) => grant.module === module && grant.view === true);
    const seeOrders = canView("ORDERS");
    const seeFinance = canView("PAYMENTS");
    const seeAI = canView("AI_SCAN_LOGS");
    const { query, from, to } = range;

    const [totalProducts, totalCategories, totalCollections, totalWarehouses, totalSubAdmins, inventory,
      lowStockItems, outOfStockItems, orders, revenue, scanDays, newCustomers, dispatches, returns, reviews, flags, conversions] =
      await Promise.all([
        canView("PRODUCT") ? Product.countDocuments() : undefined,
        canView("CATEGORY") ? Category.countDocuments() : undefined,
        canView("COLLECTION") ? Collection.countDocuments() : undefined,
        canView("WAREHOUSE") ? Warehouse.countDocuments() : undefined,
        isSuperAdmin ? Admin.countDocuments({ role: "SUB_ADMIN", isDeleted: { $ne: true } }) : undefined,
        canView("INVENTORY") ? Product.aggregate([{ $match: available }, { $group: { _id: null, total: { $sum: "$quantity" } } }]) : undefined,
        canView("INVENTORY") ? Product.countDocuments(lowStock) : undefined,
        canView("INVENTORY") ? Product.countDocuments({ ...available, quantity: { $lte: 0 } }) : undefined,
        seeOrders ? Orders.aggregate([
          { $match: { orderdate: query } }, groupCount({ $ifNull: ["$orderStatus", "UNKNOWN"] }), { $sort: { count: -1 } },
        ]) : undefined,
        seeFinance ? Orders.aggregate([
          { $match: { orderdate: query, paymentStatus: "PAID" } },
          { $facet: {
            days: [
              { $group: { _id: dayGroup("$orderdate"), total: { $sum: "$amount" }, count: { $sum: 1 } } },
              { $sort: { _id: 1 } },
            ],
            products: [
              { $unwind: "$product" }, { $unwind: "$product.productdetails" },
              { $group: { _id: "$product.productname", count: { $sum: "$product.productdetails.quantity" } } },
              { $sort: { count: -1, _id: 1 } }, { $limit: 10 },
            ],
          } },
        ]) : undefined,
        seeAI ? AIAnalysis.aggregate([
          { $match: { createdAt: query } },
          groupCount({ day: dayGroup("$createdAt"), mode: "$mode" }),
          { $sort: { "_id.day": 1 } },
        ]) : undefined,
        canView("CUSTOMERS") ? User.countDocuments({
          _id: { $gte: Types.ObjectId.createFromTime(query.$gte.getTime() / 1000), $lt: Types.ObjectId.createFromTime(query.$lt.getTime() / 1000) },
        }) : undefined,
        seeOrders ? Orders.countDocuments({ orderStatus: { $in: ["CONFIRMED", "PROCESSING", "PACKED"] } }) : undefined,
        canView("RETURNS") ? Return.countDocuments({ status: "REQUESTED" }) : undefined,
        canView("REVIEWS") ? Review.countDocuments({ status: "PENDING" }) : undefined,
        seeAI ? AIAnalysis.countDocuments({ "feedback.assessment": { $in: ["INACCURATE", "SAFETY_CONCERN"] } }) : undefined,
        seeAI ? getAssessmentConversions({ createdAt: query }) : undefined,
      ]);

    const revenueDays = revenue?.[0]?.days || [];
    const paidCount = revenueDays.reduce((sum, row) => sum + row.count, 0);
    const revenueTotal = revenueDays.reduce((sum, row) => sum + row.total, 0);
    const scansByDay = new Map();
    for (const row of scanDays || []) scansByDay.set(row._id.day, (scansByDay.get(row._id.day) || 0) + row.count);
    const scanTotal = (mode) => scanDays?.filter((row) => row._id.mode === mode).reduce((sum, row) => sum + row.count, 0);

    return res.json({
      status: true,
      data: {
        role, permissions: isSuperAdmin ? [] : permissions,
        range: { from, to },
        stats: {
          totalProducts, totalCategories, totalCollections, totalWarehouses, totalSubAdmins,
          totalInventory: inventory && (inventory[0]?.total || 0), lowStockItems, outOfStockItems,
          orders: orders?.reduce((sum, row) => sum + row.count, 0),
          paidRevenue: seeFinance ? revenueTotal : undefined,
          averageOrderValue: seeFinance ? (paidCount ? revenueTotal / paidCount : 0) : undefined,
          newCustomers, skinScans: scanTotal("skin"), makeupScans: scanTotal("makeup"),
          scanToCart: conversions?.scanToCart, scanToPurchase: conversions?.scanToPurchase,
        },
        charts: {
          orders: orders?.map((row) => ({ label: row._id, value: row.count })),
          revenue: seeFinance ? revenueDays.map((row) => ({ label: row._id, value: row.total })) : undefined,
          products: revenue?.[0]?.products.map((row) => ({ label: row._id || "Unnamed product", value: row.count })),
          scans: seeAI ? [...scansByDay].map(([label, value]) => ({ label, value })) : undefined,
        },
        actions: { dispatches, returns, reviews, flags, lowStockItems },
      },
    });
  } catch (error) {
    return next(error);
  }
};
