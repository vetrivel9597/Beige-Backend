const mongoose = require("mongoose");

const Order = require("../../models/Orders");
const Product = require("../../models/Product");
const User = require("../../models/User");
const Inventory = require("../../models/Inventory");
const Coupon = require("../../models/Coupon");
const CouponUsage = require("../../models/CouponUsage");
const Offer = require("../../models/Offer");

let SkinAI = null;
let LookAI = null;

try {
  SkinAI = require("../../models/SkinAI");
} catch (error) {
  console.log("SkinAI model not found - AI scan report will be empty");
}

try {
  LookAI = require("../../models/LookAI");
} catch (error) {
  console.log("LookAI model not found - LookAI report will be empty");
}


const getValue = (obj, keys, fallback = 0) => {
  for (const key of keys) {
    const value = key.split(".").reduce((acc, part) => acc?.[part], obj);
    if (value !== undefined && value !== null && value !== "") {
      return value;
    }
  }
  return fallback;
};

const toNumber = (value) => {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
};

const getDateFilter = (req) => {
  const filter = {};

  if (req.query.startDate || req.query.endDate) {
    filter.$gte = req.query.startDate
      ? new Date(`${req.query.startDate}T00:00:00.000Z`)
      : new Date("2000-01-01T00:00:00.000Z");

    filter.$lte = req.query.endDate
      ? new Date(`${req.query.endDate}T23:59:59.999Z`)
      : new Date();
  }

  return filter;
};

const getDateQuery = (req, fields = ["createdAt", "orderDate"]) => {
  const dateFilter = getDateFilter(req);

  if (!Object.keys(dateFilter).length) return {};

  return {
    $or: fields.map((field) => ({
      [field]: dateFilter,
    })),
  };
};

const getOrders = async (req) => {
  return Order.find(getDateQuery(req))
    .sort({ createdAt: -1 })
    .lean();
};

const getOrderTotal = (order) =>
  toNumber(
    getValue(order, [
      "totalAmount",
      "grandTotal",
      "total",
      "finalAmount",
      "amount",
      "total_price",
    ])
  );

const getOrderStatus = (order) =>
  String(getValue(order, ["orderStatus", "status", "paymentStatus"], "UNKNOWN"))
    .toUpperCase();

const isCancelled = (order) =>
  ["CANCELLED", "CANCELED", "PAYMENT FAILED", "PAYMENT_FAILED"].includes(
    getOrderStatus(order)
  );

const getOrderItems = (order) => {
  const items = getValue(order, ["products", "items", "orderItems", "product"], []);
  return Array.isArray(items) ? items : [];
};

const getItemName = (item) =>
  getValue(item, [
    "productname",
    "productName",
    "name",
    "productdetails.productname",
    "productdetails.productName",
    "product.name",
  ], "Unknown Product");

const getItemQuantity = (item) =>
  toNumber(getValue(item, ["quantity", "qty", "count"], 1));

const getItemPrice = (item) =>
  toNumber(
    getValue(item, [
      "price",
      "sellingPrice",
      "productPrice",
      "productdetails.price",
      "product.price",
    ])
  );

const getCustomerName = (order) =>
  getValue(order, [
    "customerName",
    "userName",
    "name",
    "customer.name",
    "user.name",
    "shippingAddress.name",
  ], "Guest");

const getChannel = (order) =>
  String(getValue(order, ["source", "channel", "orderSource"], "WEBSITE")).toUpperCase();

const getDateLabel = (value) => {
  if (!value) return "Unknown";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Unknown" : date.toISOString().slice(0, 10);
};

const sendReport = (res, summary, rows) => {
  return res.status(200).json({
    status: true,
    message: "Report fetched successfully",
    data: {
      summary,
      rows,
    },
  });
};

const handleError = (res, error, message) => {
  console.error(message, error);
  return res.status(500).json({
    status: false,
    message,
    error: error.message,
  });
};

// ================= SALES REPORT =================

exports.getSalesReport = async (req, res) => {
  try {
    const orders = await getOrders(req);

    const validOrders = orders.filter((order) => !isCancelled(order));

    const totalRevenue = validOrders.reduce(
      (sum, order) => sum + getOrderTotal(order),
      0
    );

    const totalOrders = validOrders.length;

    const totalDiscount = validOrders.reduce(
      (sum, order) =>
        sum +
        toNumber(
          getValue(order, ["discount", "discountAmount", "couponDiscount"])
        ),
      0
    );

    const rows = validOrders.map((order) => ({
      orderId: getValue(order, ["orderId", "orderNumber", " _id"], String(order._id)),
      orderDate: getDateLabel(getValue(order, ["orderDate", "createdAt"])),
      customerName: getCustomerName(order),
      channel: getChannel(order),
      totalAmount: getOrderTotal(order),
      discount: toNumber(
        getValue(order, ["discount", "discountAmount", "couponDiscount"])
      ),
      status: getOrderStatus(order),
    }));

    return sendReport(
      res,
      {
        totalRevenue,
        totalOrders,
        averageOrderValue: totalOrders ? totalRevenue / totalOrders : 0,
        totalDiscount,
      },
      rows
    );
  } catch (error) {
    return handleError(res, error, "Failed to fetch sales report");
  }
};

// ================= PRODUCT REPORT =================

exports.getProductsReport = async (req, res) => {
  try {
    const [products, inventory, orders] = await Promise.all([
      Product.find({}).lean(),
      Inventory.find({}).lean(),
      getOrders(req),
    ]);

    const salesMap = {};

    orders.filter((order) => !isCancelled(order)).forEach((order) => {
      getOrderItems(order).forEach((item) => {
        const productId = String(
          getValue(item, [
            "productId",
            "product",
            "productdetails._id",
            "_id",
          ], getItemName(item))
        );

        if (!salesMap[productId]) {
          salesMap[productId] = {
            productName: getItemName(item),
            quantitySold: 0,
            revenue: 0,
          };
        }

        salesMap[productId].quantitySold += getItemQuantity(item);
        salesMap[productId].revenue +=
          getItemPrice(item) * getItemQuantity(item);
      });
    });

    const inventoryMap = {};

    inventory.forEach((item) => {
      const id = String(getValue(item, ["productId", "product", "_id"], ""));
      inventoryMap[id] =
        (inventoryMap[id] || 0) +
        toNumber(getValue(item, ["quantity", "stock", "availableStock"]));
    });

    const rows = products.map((product) => {
      const id = String(product._id);
      const sales = salesMap[id] || {};
      const stock = inventoryMap[id] ?? toNumber(
        getValue(product, ["stock", "quantity", "availableStock"])
      );

      return {
        productId: id,
        productName: getValue(product, ["productname", "productName", "name"], "Unknown"),
        category: getValue(product, ["categoryName", "category.name", "category"], "Uncategorized"),
        price: toNumber(getValue(product, ["price", "sellingPrice"])),
        quantitySold: sales.quantitySold || 0,
        revenue: sales.revenue || 0,
        stock,
        stockValue:
          stock * toNumber(getValue(product, ["purchasePrice", "costPrice", "price"])),
        status: getValue(product, ["productStatus", "status"], "ACTIVE"),
      };
    });

    const bestSellers = [...rows].sort(
      (a, b) => b.quantitySold - a.quantitySold
    );

    const totalStock = rows.reduce((sum, item) => sum + item.stock, 0);
    const stockValue = rows.reduce((sum, item) => sum + item.stockValue, 0);

    return sendReport(
      res,
      {
        totalProducts: products.length,
        totalStock,
        stockValue,
        bestSeller: bestSellers[0]?.productName || "N/A",
      },
      rows
    );
  } catch (error) {
    return handleError(res, error, "Failed to fetch products report");
  }
};

// ================= CUSTOMER REPORT =================

exports.getCustomersReport = async (req, res) => {
  try {
    const [customers, orders] = await Promise.all([
      User.find({}).lean(),
      getOrders(req),
    ]);

    const customerMap = {};

    orders.filter((order) => !isCancelled(order)).forEach((order) => {
      const customerId = String(
        getValue(order, ["userId", "customerId", "user._id", "customer._id"], "")
      );

      if (!customerId) return;

      if (!customerMap[customerId]) {
        customerMap[customerId] = {
          orders: 0,
          lifetimeValue: 0,
          lastOrderDate: null,
        };
      }

      customerMap[customerId].orders += 1;
      customerMap[customerId].lifetimeValue += getOrderTotal(order);

      const orderDate = getValue(order, ["orderDate", "createdAt"]);
      if (
        orderDate &&
        (!customerMap[customerId].lastOrderDate ||
          new Date(orderDate) > new Date(customerMap[customerId].lastOrderDate))
      ) {
        customerMap[customerId].lastOrderDate = orderDate;
      }
    });

    const rows = customers.map((customer) => {
      const id = String(customer._id);
      const stats = customerMap[id] || { orders: 0, lifetimeValue: 0 };

      return {
        customerId: id,
        customerName: getValue(customer, ["name", "username", "fullName"], "Customer"),
        email: getValue(customer, ["email"], ""),
        phone: getValue(customer, ["phone", "mobile"], ""),
        totalOrders: stats.orders,
        lifetimeValue: stats.lifetimeValue,
        customerType: stats.orders > 1 ? "RETURNING" : stats.orders === 1 ? "NEW" : "NO ORDERS",
        lastOrderDate: getDateLabel(stats.lastOrderDate),
      };
    });

    const newCustomers = rows.filter((item) => item.customerType === "NEW").length;
    const returningCustomers = rows.filter(
      (item) => item.customerType === "RETURNING"
    ).length;

    return sendReport(
      res,
      {
        totalCustomers: customers.length,
        newCustomers,
        returningCustomers,
        totalLifetimeValue: rows.reduce(
          (sum, item) => sum + item.lifetimeValue,
          0
        ),
      },
      rows
    );
  } catch (error) {
    return handleError(res, error, "Failed to fetch customers report");
  }
};

// ================= AI REPORT =================

exports.getAIReport = async (req, res) => {
  try {
    const dateQuery = getDateQuery(req);

    const [skinScans, lookSessions] = await Promise.all([
      SkinAI ? SkinAI.find(dateQuery).lean() : [],
      LookAI ? LookAI.find(dateQuery).lean() : [],
    ]);

    const rows = [
      ...skinScans.map((scan) => ({
        type: "SKINAI",
        reference: String(scan._id),
        customer: getValue(scan, ["userName", "customerName", "user.name"], "Customer"),
        date: getDateLabel(getValue(scan, ["createdAt", "scanDate"])),
        concern: getValue(scan, ["concern", "detectedConcern", "skinConcern"], "N/A"),
        status: getValue(scan, ["status", "resultStatus"], "COMPLETED"),
      })),
      ...lookSessions.map((look) => ({
        type: "LOOKAI",
        reference: String(look._id),
        customer: getValue(look, ["userName", "customerName", "user.name"], "Customer"),
        date: getDateLabel(getValue(look, ["createdAt", "sessionDate"])),
        concern: getValue(look, ["selectedLook", "lookName", "occasion"], "N/A"),
        status: getValue(look, ["status"], "COMPLETED"),
      })),
    ];

    return sendReport(
      res,
      {
        totalScans: skinScans.length,
        totalLookSessions: lookSessions.length,
        totalAISessions: skinScans.length + lookSessions.length,
        completedSessions: rows.filter(
          (item) => String(item.status).toUpperCase() === "COMPLETED"
        ).length,
      },
      rows
    );
  } catch (error) {
    return handleError(res, error, "Failed to fetch AI report");
  }
};

// ================= MARKETING REPORT =================

exports.getMarketingReport = async (req, res) => {
  try {
    const [coupons, couponUsages, offers, orders] = await Promise.all([
      Coupon.find({}).lean(),
      CouponUsage.find(getDateQuery(req)).lean(),
      Offer.find({}).lean(),
      getOrders(req),
    ]);

    const usageMap = {};

    couponUsages.forEach((usage) => {
      const couponId = String(
        getValue(usage, ["couponId", "coupon", "coupon._id"], "")
      );

      if (!couponId) return;

      if (!usageMap[couponId]) {
        usageMap[couponId] = {
          usageCount: 0,
          discountAmount: 0,
        };
      }

      usageMap[couponId].usageCount += 1;
      usageMap[couponId].discountAmount += toNumber(
        getValue(usage, ["discountAmount", "discount", "amount"])
      );
    });

    const rows = coupons.map((coupon) => {
      const stats = usageMap[String(coupon._id)] || {
        usageCount: 0,
        discountAmount: 0,
      };

      return {
        couponId: String(coupon._id),
        code: getValue(coupon, ["code", "couponCode"], ""),
        type: getValue(coupon, ["type", "discountType"], ""),
        usageCount: stats.usageCount,
        discountAmount: stats.discountAmount,
        active: getValue(coupon, ["active", "isActive"], false),
      };
    });

    const marketingOrders = orders.filter(
      (order) =>
        !isCancelled(order) &&
        getValue(order, ["couponCode", "coupon", "offerId", "offer"], null)
    );

    return sendReport(
      res,
      {
        totalCoupons: coupons.length,
        totalOffers: offers.length,
        totalCouponUsage: couponUsages.length,
        totalDiscountGiven: rows.reduce(
          (sum, item) => sum + item.discountAmount,
          0
        ),
        marketingOrders: marketingOrders.length,
        marketingRevenue: marketingOrders.reduce(
          (sum, order) => sum + getOrderTotal(order),
          0
        ),
      },
      rows
    );
  } catch (error) {
    return handleError(res, error, "Failed to fetch marketing report");
  }
};

// ================= GST REPORT =================

exports.getGSTReport = async (req, res) => {
  try {
    const orders = (await getOrders(req)).filter((order) => !isCancelled(order));

    const rows = [];

    orders.forEach((order) => {
      const items = getOrderItems(order);

      items.forEach((item) => {
        const quantity = getItemQuantity(item);
        const price = getItemPrice(item);
        const gstRate = toNumber(
          getValue(item, [
            "gst",
            "gstRate",
            "gstPercentage",
            "productdetails.gst",
            "productdetails.gst_price",
          ])
        );

        const itemTotal = quantity * price;
        const taxableValue =
          gstRate > 0 ? itemTotal / (1 + gstRate / 100) : itemTotal;
        const gstAmount = itemTotal - taxableValue;

        rows.push({
          invoiceNumber: getValue(order, ["invoiceNumber", "invoiceNo", "orderId", "orderNumber"], String(order._id)),
          invoiceDate: getDateLabel(getValue(order, ["orderDate", "createdAt"])),
          orderId: getValue(order, ["orderId", "orderNumber"], String(order._id)),
          productName: getItemName(item),
          hsnCode: getValue(item, ["hsnCode", "hsn", "productdetails.hsnCode"], ""),
          quantity,
          gstRate,
          taxableValue: Number(taxableValue.toFixed(2)),
          gstAmount: Number(gstAmount.toFixed(2)),
          invoiceValue: Number(itemTotal.toFixed(2)),
        });
      });
    });

    const totalTaxableValue = rows.reduce(
      (sum, item) => sum + item.taxableValue,
      0
    );

    const totalGST = rows.reduce((sum, item) => sum + item.gstAmount, 0);

    return sendReport(
      res,
      {
        totalInvoices: new Set(rows.map((item) => item.invoiceNumber)).size,
        totalTaxableValue: Number(totalTaxableValue.toFixed(2)),
        totalGST: Number(totalGST.toFixed(2)),
        totalInvoiceValue: Number(
          rows.reduce((sum, item) => sum + item.invoiceValue, 0).toFixed(2)
        ),
      },
      rows
    );
  } catch (error) {
    return handleError(res, error, "Failed to fetch GST report");
  }
};