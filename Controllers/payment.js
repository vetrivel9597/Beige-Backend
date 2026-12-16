const { notifyOrder } = require("../services/customerNotify");
const {
  planOrderStock,
  applyOrderStock,
  recordAllocations,
} = require("../services/orderStock");
const { getCheckoutAttribution } = require("../services/aiAttribution");
const { removePurchasedItems } = require("../services/cartProducts");
var express = require("express");
const Razorpay = require("razorpay");
const PaymentDetail = require("../models/payment-details");
const User = require("../models/User");
const Orders = require("../models/Orders");
const Cart = require("../models/usercart");
const product = require("../models/Product");
const crypto = require("crypto");
const SellProduct = require("../models/sellProduct");
const fs = require("fs");
const path = require("path");
const nodemailer = require("nodemailer");
const handleBars = require("handlebars");
const siteSetting = require("../models/siteSetting");
const pdf = require("html-pdf-node");
const siteAddress = require("../models/address");
const bwipjs = require("bwip-js");
const cloudinary = require("cloudinary").v2;
const { createCanvas } = require("canvas");
const JsBarcode = require("jsbarcode");
const { default: mongoose } = require("mongoose");
const Delivery = require("../models/Delivery");
const Return = require("../models/ReturnModel");
const Coupon = require("../models/Coupon");
const CouponUsage = require("../models/CouponUsage");
const { returnValues } = require("../services/returnValues");
const { changeStoreCredit } = require("../services/storeCredit");
const { deliveryPincode } = require("../services/checkoutShipping");
const { getCheckoutQuote } = require("../services/checkoutQuote");

const RETURN_WINDOW_DAYS = 7;
// "Unopened only" applies to returns that are not about a fault with the product.
const FAULT_REASONS = [
  "DAMAGED_PRODUCT",
  "WRONG_PRODUCT",
  "DEFECTIVE_PRODUCT",
  "QUALITY_ISSUE",
  "MISSING_ITEMS",
];

async function returnPolicy() {
  const settings = await require("../models/Settings")
    .findOne()
    .select("policies")
    .lean();
  const policies = settings?.policies || {};
  const days = Number(policies.returnWindowDays);
  return {
    windowDays:
      Number.isInteger(days) && days >= 0 && days <= 365
        ? days
        : RETURN_WINDOW_DAYS,
    requireUnopened: policies.requireUnopenedProducts !== false,
  };
}

// Customer photos for a return (up to 3 images), stored after the request is accepted.
async function uploadReturnPhotos(files, returnId) {
  const urls = [];
  for (const [index, file] of (files || []).entries()) {
    const result = await new Promise((resolve, reject) => {
      cloudinary.uploader
        .upload_stream(
          {
            folder: "returns",
            resource_type: "image",
            public_id: `${returnId}-${index + 1}`,
          },
          (error, uploaded) => (error ? reject(error) : resolve(uploaded)),
        )
        .end(file.buffer);
    });
    urls.push(result.secure_url);
  }
  return urls;
}

const ALLOWED_REASONS = [
  "DAMAGED_PRODUCT",
  "WRONG_PRODUCT",
  "DEFECTIVE_PRODUCT",
  "QUALITY_ISSUE",
  "MISSING_ITEMS",
  "CHANGE_OF_MIND",
  "OTHER",
];

const generateReturnId = () =>
  `RET-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;

const lineKey = (productId, size, shade, variantId) =>
  JSON.stringify([
    String(productId),
    variantId ? String(variantId) : "",
    size || "",
    shade || "",
  ]);
const returnError = (status, message) =>
  Object.assign(new Error(message), { status });

const razorpay = new Razorpay({
  key_id: process.env.RAZORPAY_KEY_ID,
  key_secret: process.env.RAZORPAY_KEY_SECRET,
});

const deliveryStatuses = [
  "Ordered",
  "Confirmed",
  "Processing",
  "Shipped",
  "Out for Delivery",
  "Delivered",
  "Cancelled",
];

const statusTransitions = {
  Ordered: ["Confirmed", "Cancelled"],
  Confirmed: ["Processing", "Cancelled"],
  Processing: ["Shipped", "Cancelled"],
  Shipped: ["Out for Delivery", "Cancelled"],
  "Out for Delivery": ["Delivered", "Cancelled"],
  Delivered: [],
  Cancelled: [],
};

let razorPayInstance = new Razorpay({
  key_id: process.env.RAZORPAY_KEY_ID,
  key_secret: process.env.RAZORPAY_KEY_SECRET,
});

async function generatePdf(htmlContent) {
  let options = { format: "A4" };
  let file = { content: htmlContent };

  return new Promise((resolve, reject) => {
    pdf.generatePdf(file, options, (error, buffer) => {
      if (error) {
        return reject(error);
      }
      resolve(buffer);
    });
  });
}

async function sendInvoiceEmail(recipientEmail, invoiceData) {
  const invoiceTemplateSource = fs.readFileSync(
    path.join(__dirname, "../EmailTemplates/invoice_template.html"),
    "utf8",
  );
  const invoiceTemplate = handleBars.compile(invoiceTemplateSource);
  const html = invoiceTemplate(invoiceData);

  const pdfBuffer = await generatePdf(html);
  const pdfPath = path.join(
    __dirname,
    `../public/Assets/invoices/${invoiceData.orderId}.pdf`,
  );
  fs.writeFileSync(pdfPath, pdfBuffer);

  const transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_INVOICE_PORT),
    secure: process.env.SMTP_INVOICE_SECURE === "true",
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASSWORD,
    },
  });

  let mailOptions = {
    from: process.env.SMTP_FROM,
    to: recipientEmail,
    subject: "Invoice",
    text: "Thank you for your purchase! If you have any questions, please feel free to contact us",
    attachments: [
      {
        filename: `${invoiceData.orderId}.pdf`,
        path: pdfPath, // Attach the stored PDF file
      },
    ],
  };

  // console.log("mailOptions---", mailOptions);

  try {
    let info = await transporter.sendMail(mailOptions);
    console.log("Email sent:", info.response);
  } catch (error) {
    console.error("Error sending email:", error);
  }
}

exports.order = async (req, res) => {
  const userID = res.locals.user_id;

  try {
    if (!userID)
      return res
        .status(401)
        .json({ status: false, message: "Sign in before checkout." });
    if (req.body?.currency && req.body.currency !== "INR") {
      return res
        .status(400)
        .json({ status: false, message: "Only INR checkout is supported." });
    }
    const findUser = await User.findById(userID).select(
      "username email mobile default_address other_address",
    );
    if (!findUser)
      return res
        .status(401)
        .json({ status: false, message: "User account not found." });

    const addressId = String(req.body?.addressId || "");
    let addressData;
    if (addressId === String(findUser._id) && findUser.default_address) {
      addressData = {
        name: findUser.username,
        mobile: findUser.mobile,
        email: findUser.email,
        address: findUser.default_address,
      };
    } else {
      const savedAddress = findUser.other_address.find(
        (address) => String(address._id) === addressId,
      );
      if (!savedAddress)
        return res
          .status(400)
          .json({ status: false, message: "Select a saved delivery address." });
      addressData = {
        name: `${savedAddress.firstname || ""} ${savedAddress.lastname || ""}`.trim(),
        mobile: savedAddress.mobilenumber,
        email: findUser.email,
        address: savedAddress.address,
      };
    }

    const cart = await Cart.findOne({ userid: userID }).populate(
      "product.productid",
    );
    if (!cart?.product?.length)
      return res
        .status(400)
        .json({ status: false, message: "Your cart is empty." });
    const orderProducts = [];
    let subtotal = 0;
    for (const item of cart.product) {
      const currentProduct = item.productid;
      const quantity = Number(item.quantity);
      if (
        !currentProduct ||
        currentProduct.productStatus !== 1 ||
        !Number.isInteger(quantity) ||
        quantity < 1
      ) {
        return res
          .status(409)
          .json({
            status: false,
            message: "A cart item is no longer available. Refresh your cart.",
          });
      }
      if (quantity > Number(currentProduct.quantity || 0)) {
        return res
          .status(409)
          .json({
            status: false,
            message: `${currentProduct.productname} does not have enough stock.`,
          });
      }
      const unitPrice = Number(
        currentProduct.discount_price ||
          currentProduct.final_price ||
          currentProduct.price,
      );
      if (!Number.isFinite(unitPrice) || unitPrice < 0) {
        return res
          .status(409)
          .json({
            status: false,
            message: "A cart item has an invalid price.",
          });
      }
      subtotal += unitPrice * quantity;
      orderProducts.push({
        productid: currentProduct._id,
        category: currentProduct.category,
        productname: currentProduct.productname,
        productimages: currentProduct.productimages,
        productdetails: [
          {
            price: Number(currentProduct.price || 0),
            gstPrice: Number(currentProduct.gst_price || 0),
            size: currentProduct.size,
            shade: currentProduct.shade,
            quantity,
            discount_price: Number(
              currentProduct.discount_price ||
                currentProduct.final_price ||
                currentProduct.price,
            ),
          },
        ],
      });
    }

    const settings = await siteSetting
      .findOne({})
      .select("tax_Rate ShippingCharge")
      .lean();
    const gstValue = Number(settings?.tax_Rate || 0);
    const shippingCharge = Number(settings?.ShippingCharge || 0);
    const couponDiscount = Math.min(
      100,
      Math.max(0, Number(cart.CouponDiscount || 0)),
    );
    const couponDiscountAmount = Number(
      ((subtotal * couponDiscount) / 100).toFixed(2),
    );
    const totalAmount = Number(
      Math.max(0, subtotal - couponDiscountAmount + shippingCharge).toFixed(2),
    );
    if (totalAmount <= 0)
      return res
        .status(400)
        .json({ status: false, message: "The checkout total is invalid." });

    const invoiceId = `#NEWME_${require("crypto").randomBytes(6).toString("hex").toUpperCase()}`;
    const order = await razorPayInstance.orders.create({
      amount: Math.round(totalAmount * 100),
      currency: "INR",
      receipt: invoiceId,
    });
    await PaymentDetail.create({
      userId: userID,
      orderId: order.id,
      invoiceId,
      amount: totalAmount,
      currency: order.currency,
      status: order.status,
    });
    await Orders.create({
      userid: userID,
      orderId: order.id,
      invoiceId,
      product: orderProducts,
      delivery_Address: addressData,
      productStatus: "Order Pending",
      amount: totalAmount,
      shippingCharge,
      gstPercentage: gstValue,
      totalDiscount: couponDiscountAmount,
      couponDiscount,
      promoCode: cart.promoCode || "",
      couponDiscountAmount,
    });
    return res.status(201).json({
      status: true,
      order,
      findUser: {
        username: findUser.username,
        email: findUser.email,
        mobile: findUser.mobile,
      },
      keyId: process.env.RAZORPAY_KEY_ID,
    });
  } catch (error) {
    console.error("Error creating order:", error);
    res.status(500).json({ success: false, message: "Something went wrong" });
  }
};

exports.verify = async (req, res) => {
  const userID = res.locals.user_id;

  try {
    if (!userID)
      return res
        .status(401)
        .json({ status: false, message: "Sign in before verifying payment." });
    const {
      razorpay_order_id: razorpayOrderId,
      razorpay_payment_id: razorpayPaymentId,
      razorpay_signature: razorpaySignature,
    } = req.body || {};
    if (
      ![razorpayOrderId, razorpayPaymentId, razorpaySignature].every(
        (value) => typeof value === "string" && value.trim(),
      )
    ) {
      return res
        .status(400)
        .json({
          status: false,
          message: "Payment verification details are incomplete.",
        });
    }
    const paymentRecord = await PaymentDetail.findOne({
      orderId: razorpayOrderId,
      userId: userID,
    });
    if (!paymentRecord)
      return res
        .status(404)
        .json({
          status: false,
          message: "Payment order was not found for this account.",
        });
    if (paymentRecord.status === "paid")
      return res
        .status(200)
        .json({ status: true, message: "Payment was already verified." });
    const body = `${razorpayOrderId}|${razorpayPaymentId}`;
    const expectedSignature = crypto
      .createHmac("sha256", process.env.RAZORPAY_KEY_SECRET)
      .update(body)
      .digest("hex");
    const expectedBuffer = Buffer.from(expectedSignature, "hex");
    const receivedBuffer = /^[0-9a-f]{64}$/i.test(razorpaySignature)
      ? Buffer.from(razorpaySignature, "hex")
      : Buffer.alloc(0);

    if (
      receivedBuffer.length !== expectedBuffer.length ||
      !crypto.timingSafeEqual(expectedBuffer, receivedBuffer)
    ) {
      return res
        .status(400)
        .json({ status: false, message: "Payment verification failed." });
    }
    {
      const addressData = (await siteAddress.findOne({}).lean()) || {};
      const updatedPayment = await PaymentDetail.findOneAndUpdate(
        { orderId: razorpayOrderId, userId: userID, status: { $ne: "paid" } },
        {
          paymentId: razorpayPaymentId,
          signature: razorpaySignature,
          status: "paid",
        },
        { new: true },
      );

      if (updatedPayment) {
        const findProduct = await Orders.findOne({
          orderId: razorpayOrderId,
          userid: userID,
        });
        if (!findProduct)
          return res
            .status(404)
            .json({
              status: false,
              message: "Order record was not found for this account.",
            });
        const updatedStatus = await Orders.findOneAndUpdate(
          { orderId: razorpayOrderId, userid: userID },
          {
            productStatus: "Order Confirmed",
            deliveryStatus: "pending",
          },
          { new: true },
        );

        await Cart.updateOne(
          { userid: userID },
          {
            $set: { product: [] },
            $unset: { CouponDiscount: 0, promoCode: "" },
          },
        );

        if (findProduct && findProduct.product) {
          for (const orderedProduct of findProduct.product) {
            const productId = orderedProduct.productid;
            const orderQuantity = orderedProduct.productdetails[0].quantity;
            const productname = orderedProduct.productname;

            await SellProduct.findOneAndUpdate(
              { productId: productId },
              {
                $inc: { quantity: orderQuantity },
                $setOnInsert: { productname: productname },
              },
              { upsert: true, new: true },
            );

            await product.updateOne(
              { _id: productId },
              { $inc: { quantity: -orderQuantity } },
            );
          }

          const canvas = createCanvas(); // Create a canvas instance
          const orderId = findProduct.orderId; // Example data point
          const productNames = findProduct.product
            .map((p) => p.productname)
            .join(", "); // Get all product names

          // Combine the data into a single string

          // Generate barcode with JsBarcode
          JsBarcode(canvas, orderId, {
            format: "CODE128", // Barcode type (CODE128 is a common one)
            lineColor: "#000", // Barcode color
            width: 2, // Width of each bar
            height: 100, // Height of the barcode
            displayValue: false, // Whether to show human-readable value
            margin: 5, // Add margin around the barcode
          });
          const barcodeBase64 = canvas.toDataURL("image/png");

          const uploadResponse = await cloudinary.uploader.upload(
            barcodeBase64,
            {
              folder: "skincare",
              public_id: `barcode_${findProduct.orderId}`,
              overwrite: true,
            },
          );

          const barcodeUrl = uploadResponse.secure_url;

          const invoiceHtml = {
            logoUrl: process.env.CLOUDINARY_IMAGE_URL,
            siteName: addressData.siteName,
            address: addressData.address,
            mobile: addressData.mobile,
            email: addressData.email,
            barcode: barcodeBase64,
            orderId: findProduct.orderId,
            invoiceId: findProduct.invoiceId,
            orderDate: findProduct.orderdate.toISOString().split("T")[0],
            amount: findProduct.amount,
            customerName: findProduct.delivery_Address.name,
            customerPhone: findProduct.delivery_Address.mobile,
            customerAddress: findProduct.delivery_Address.address,
            customerEmail: findProduct.delivery_Address.email,
            products: findProduct.product.map((p) => ({
              productName: p.productname.toUpperCase(),
              quantity: p.productdetails[0].quantity,
              unitPrice: p.productdetails[0].price,
              netPrice:
                p.productdetails[0].price * p.productdetails[0].quantity,
              discount:
                p.productdetails[0].discount_price > 0
                  ? Math.round(
                      p.productdetails[0].discount_price *
                        p.productdetails[0].quantity,
                    )
                  : null,
              taxRate: findProduct.gstPercentage,
              taxAmount: Math.round(
                (p.productdetails[0].price *
                  p.productdetails[0].quantity *
                  findProduct.gstPercentage) /
                  100,
              ),
              totalPrice:
                p.productdetails[0].discount_price > 0
                  ? Math.round(
                      p.productdetails[0].price * p.productdetails[0].quantity -
                        Math.round(
                          p.productdetails[0].discount_price *
                            p.productdetails[0].quantity,
                        ) +
                        (p.productdetails[0].price *
                          p.productdetails[0].quantity *
                          findProduct.gstPercentage) /
                          100,
                    )
                  : Math.round(
                      p.productdetails[0].price * p.productdetails[0].quantity +
                        (p.productdetails[0].price *
                          p.productdetails[0].quantity *
                          findProduct.gstPercentage) /
                          100,
                    ),
            })),

            shippingCharges: findProduct.shippingCharge
              ? findProduct.shippingCharge
              : null,
            finalAmount: findProduct.amount,
            barcode: barcodeBase64,
            couponDiscount: findProduct.couponDiscount
              ? findProduct.couponDiscount
              : null,
            coupDiscAmt: findProduct.couponDiscountAmount
              ? findProduct.couponDiscountAmount
              : null,
          };

          await PaymentDetail.findOneAndUpdate(
            { orderId: razorpayOrderId, userId: userID },
            {
              barcode: barcodeUrl,
            },
            { new: true },
          );

          await Orders.findOneAndUpdate(
            { orderId: razorpayOrderId, userid: userID },
            {
              barcode: barcodeUrl,
            },
            { new: true },
          );

          await sendInvoiceEmail(
            findProduct.delivery_Address.email,
            invoiceHtml,
          );
        }

        res
          .status(200)
          .json({ status: true, message: "Payment verification successful" });
      } else {
        res
          .status(500)
          .json({ status: false, message: "Payment verification failed" });
      }
    }
  } catch (error) {
    console.error("Error verify:", error);
    res.status(500).json({ success: false, message: "Something went wrong" });
  }
};

async function writePaidOrder(
  { existingPayment, checkoutData, payment, requireStock },
  session,
) {
  const { orderId, invoiceId } = existingPayment;
  const { id: paymentId, signature = "" } = payment;
  const existing = await Orders.findOne({ orderId }).session(session || null);
  if (existing) return { order: existing, created: false };

  const allocations = session
    ? await planOrderStock(checkoutData.product, session)
    : undefined;
  if (allocations) await applyOrderStock(allocations, orderId, session);
  const needsReview = allocations === null;
  if (needsReview && requireStock) {
    throw Object.assign(
      new Error("Some items are no longer in stock. Refresh your bag."),
      { status: 409 },
    );
  }
  const recordedStatus = needsReview ? "PENDING" : "CONFIRMED";
  const [order] = await Orders.create(
    [
      {
        userid: existingPayment.userId,
        orderId,
        invoiceId,
        paymentDetailId: existingPayment._id,
        product: checkoutData.product,
        delivery_Address: checkoutData.delivery_Address,
        productStatus: needsReview ? "Pending" : "Confirmed",
        orderStatus: recordedStatus,
        stockStatus: session
          ? needsReview
            ? "REVIEW"
            : "ALLOCATED"
          : undefined,
        stockAllocations: recordAllocations(allocations),
        paymentStatus: "PAID",
        paymentMethod: payment.method || "RAZORPAY",
        shippingCharge: Number(checkoutData.shippingCharge) || 0,
        gstPercentage: Number(checkoutData.gstPercentage) || 0,
        totalDiscount: Number(checkoutData.totalDiscount) || 0,
        amount: Number(existingPayment.amount),
        barcode: `BC-${orderId}`,
        couponDiscount: Number(checkoutData.couponDiscount) || 0,
        couponDiscountAmount: Number(checkoutData.couponDiscountAmount) || 0,
        promoCode: checkoutData.promoCode || "",
        orderdate: new Date(),
        deliveryStatus: needsReview ? "Pending stock review" : "Processing",
        source: "WEBSITE",
        purchaseSource: checkoutData.purchaseSource || "DIRECT",
        subtotal: Number(checkoutData.subtotal) || 0,
        taxAmount: Number(checkoutData.taxAmount) || 0,
        statusHistory: [
          {
            status: recordedStatus,
            comment: needsReview
              ? "Payment received. Review stock before fulfillment."
              : "Payment verified and order placed successfully",
            changedBy: existingPayment.userId,
            changedAt: new Date(),
          },
        ],
      },
    ],
    session ? { session } : {},
  );

  const paid = {
    paymentId,
    signature,
    status: "SUCCESS",
    invoice: invoiceId,
    barcode: order.barcode,
    ...(requireStock ? { paymentStatus: "PAID", paidAt: new Date() } : {}),
  };
  await PaymentDetail.updateOne(
    { _id: existingPayment._id },
    { $set: paid },
    session ? { session } : {},
  );
  Object.assign(existingPayment, paid);
  const delivery = await Delivery.findOneAndUpdate(
    { orderId },
    {
      $setOnInsert: {
        userid: existingPayment.userId,
        deliveryStatus: "Ordered",
        statusHistory: [
          {
            deliveryStatus: "Ordered",
            message: needsReview
              ? "Payment received; waiting for stock review."
              : "Your order has been placed successfully",
          },
        ],
      },
    },
    { upsert: true, new: true, ...(session && { session }) },
  );
  return { order, delivery, created: true };
}

async function payWithStoreCredit({
  userId,
  orderId,
  invoiceId,
  checkoutSnapshot,
  cartId,
  cartVersion,
  amountInPaise,
}) {
  return mongoose.connection.transaction(async (session) => {
    const existing = await Orders.findOne({ userid: userId, orderId }).session(
      session,
    );
    if (existing) return { order: existing, created: false };

    const cartUnchanged = await Cart.exists({
      _id: cartId,
      userid: userId,
      __v: cartVersion,
    }).session(session);
    if (!cartUnchanged) {
      throw Object.assign(
        new Error(
          "Your bag changed. Refresh it before paying with store credit.",
        ),
        { status: 409 },
      );
    }
    const [payment] = await PaymentDetail.create(
      [
        {
          userId,
          orderId,
          invoiceId,
          amount: amountInPaise / 100,
          currency: "INR",
          paymentMethod: "STORE_CREDIT",
          gateway: "STORE_CREDIT",
          status: "PENDING",
          responseData: { checkout: checkoutSnapshot },
        },
      ],
      { session },
    );

    const result = await writePaidOrder(
      {
        existingPayment: payment,
        checkoutData: checkoutSnapshot,
        payment: { id: orderId, method: "STORE_CREDIT" },
        requireStock: true,
      },
      session,
    );
    await changeStoreCredit(
      {
        key: `purchase:${orderId}`,
        userId,
        orderId: result.order._id,
        amountPaise: -amountInPaise,
        type: "PURCHASE",
      },
      session,
    );

    if (checkoutSnapshot.couponId) {
      const countQuery = { couponId: checkoutSnapshot.couponId, userId };
      const coupon = await Coupon.findOneAndUpdate(
        {
          _id: checkoutSnapshot.couponId,
          updatedAt: checkoutSnapshot.couponUpdatedAt,
          isActive: true,
          validFrom: { $lte: new Date() },
          validTo: { $gte: new Date() },
          $expr: {
            $or: [
              { $eq: [{ $ifNull: ["$totalUsageLimit", 0] }, 0] },
              { $lt: ["$usedCount", "$totalUsageLimit"] },
            ],
          },
        },
        { $inc: { usedCount: 1 } },
        { session },
      );
      if (
        !coupon ||
        (coupon.perCustomerLimit &&
          (await CouponUsage.countDocuments(countQuery).session(session)) >=
            coupon.perCustomerLimit)
      ) {
        throw Object.assign(
          new Error(
            "The coupon changed or reached its usage limit. Refresh your bag.",
          ),
          { status: 409 },
        );
      }
      await CouponUsage.create(
        [
          {
            couponId: checkoutSnapshot.couponId,
            userId,
            orderId: result.order._id,
            orderNumber: invoiceId,
            discountAmount: checkoutSnapshot.couponDiscountAmount,
          },
        ],
        { session },
      );
    }
    await removePurchasedItems(userId, orderId, checkoutSnapshot, session);
    return result;
  });
}

exports.createOrder = async (req, res) => {
  const userId = res.locals.user_id;
  let creditOrderId;
  try {
    const body = req.body?.data || req.body || {};
    const storeCredit = body.paymentMethod === "STORE_CREDIT";
    if (
      storeCredit &&
      (typeof body.checkoutId !== "string" ||
        !/^[a-f0-9-]{36}$/i.test(body.checkoutId))
    ) {
      return res
        .status(400)
        .json({
          status: false,
          message: "A checkout reference is required for store credit.",
        });
    }
    creditOrderId = storeCredit
      ? "credit_" +
        crypto
          .createHash("sha256")
          .update(`${userId}:${body.checkoutId}`)
          .digest("hex")
          .slice(0, 32)
      : null;
    if (creditOrderId) {
      const existing = await Orders.findOne({
        userid: userId,
        orderId: creditOrderId,
      }).lean();
      if (existing)
        return res.json({
          success: true,
          message: "Order already placed.",
          data: { paidWithStoreCredit: true, order: existing },
        });
    }
    const user = await User.findById(userId).select("username email mobile");
    if (!user)
      return res
        .status(404)
        .json({ status: false, message: "User not found." });

    const suppliedAddress = body.deliveryAddress || body.delivery_Address || {};
    const deliveryAddress = {
      name: String(suppliedAddress.name || user.username || "").trim(),
      mobile: String(suppliedAddress.mobile || user.mobile || "").trim(),
      email: user.email,
      address: String(suppliedAddress.address || "").trim(),
      pincode: deliveryPincode(suppliedAddress),
      city: String(suppliedAddress.city || "")
        .trim()
        .slice(0, 120),
      state: String(suppliedAddress.state || "")
        .trim()
        .slice(0, 120),
    };
    if (
      !deliveryAddress.name ||
      !deliveryAddress.mobile ||
      !deliveryAddress.address
    ) {
      return res.status(400).json({
        status: false,
        message:
          "Enter your name, mobile number and delivery address before checkout.",
      });
    }

    // Server decides every price (offers + coupon + shipping)
    const quote = await getCheckoutQuote(userId, undefined, {
      pincode: deliveryAddress.pincode,
      requireServiceable: true,
    });
    const orderAmount = quote.totalAmount;
    const amountInPaise = Math.round(orderAmount * 100);

    if (
      !Number.isSafeInteger(amountInPaise) ||
      amountInPaise < (storeCredit ? 1 : 100)
    ) {
      return res
        .status(400)
        .json({
          status: false,
          message: "Order amount is too low to process.",
        });
    }

    const { source, perLine } = await getCheckoutAttribution(
      userId,
      quote.lines,
    );
    const orderProducts = quote.lines.map(
      ({ item, product, variant, quantity, unitPrice, pricing }) => ({
        aiAttributions: perLine.get(String(item._id)),
        productid: product._id,
        variantId: variant.variantId || null,
        sku: variant.sku || product.sku || "",
        category: product.category || "",
        productname: product.productname || "Product",
        productimages: product.productimages || [],
        productdetails: [
          {
            price: pricing.price,
            gstPrice: Number(product.gst_price || 0),
            size: variant.size,
            shade: variant.shade,
            quantity,
            discount_price: unitPrice,
            offerName: pricing?.offerName || "",
            offerDiscount: Number(pricing?.totalDiscount || 0),
            total: Number((unitPrice * quantity).toFixed(2)),
          },
        ],
      }),
    );

    const checkoutSnapshot = {
      allocateStock: true,
      product: orderProducts,
      purchaseSource: source,
      cartItems: quote.lines.map(({ item, quantity }) => ({
        lineId: item._id,
        quantity,
        aiAttributions: item.aiAttributions || [],
      })),
      delivery_Address: deliveryAddress,
      subtotal: quote.subtotal,
      offerDiscount: quote.offerDiscount,
      shippingCharge: quote.effectiveShippingCharge,
      gstPercentage: 0,
      taxAmount: 0,
      totalDiscount: quote.offerDiscount + quote.discountAmount,
      couponDiscount:
        quote.coupon?.type === "PERCENTAGE" ? quote.couponDiscount : 0,
      couponDiscountAmount: quote.discountAmount,
      promoCode: quote.promoCode,
      couponId: quote.coupon?._id || null,
      couponUpdatedAt: quote.coupon?.updatedAt,
      couponType: quote.coupon?.type || quote.couponDiscountType,
      totalAmount: quote.totalAmount,
    };

    const invoiceId = `INV-${Date.now()}-${crypto.randomBytes(6).toString("hex")}`;

    if (creditOrderId) {
      const { order, created } = await payWithStoreCredit({
        userId,
        invoiceId,
        orderId: creditOrderId,
        checkoutSnapshot,
        amountInPaise,
        cartId: quote.cart._id,
        cartVersion: quote.cart.__v,
      });
      if (created) notifyOrder("ORDER_CONFIRMED", order).catch(() => {});
      return res.status(created ? 201 : 200).json({
        success: true,
        message: "Order paid with store credit.",
        data: { paidWithStoreCredit: true, order },
      });
    }

    const razorpayOrder = await razorpay.orders.create({
      amount: amountInPaise,
      currency: "INR",
      receipt: invoiceId,
      notes: { userId: String(userId), invoiceId },
    });

    const paymentDetails = await PaymentDetail.create({
      userId,
      orderId: razorpayOrder.id,
      invoiceId,
      amount: orderAmount,
      currency: "INR",
      status: "PENDING",
      responseData: { checkout: checkoutSnapshot },
    });

    return res.status(201).json({
      success: true,
      message: "Payment order created successfully",
      data: {
        razorpayOrderId: razorpayOrder.id,
        razorpayKeyId: process.env.RAZORPAY_KEY_ID,
        amount: razorpayOrder.amount,
        currency: razorpayOrder.currency,
        receipt: razorpayOrder.receipt,
        invoiceId,
        paymentDetailId: paymentDetails._id,
        checkout: {
          subtotal: quote.subtotal,
          originalSubtotal: quote.originalSubtotal,
          offerDiscount: quote.offerDiscount,
          shippingCharge: quote.shippingCharge,
          effectiveShippingCharge: quote.effectiveShippingCharge,
          discountAmount: quote.discountAmount,
          totalAmount: quote.totalAmount,
          coupon: quote.coupon
            ? { code: quote.coupon.code, type: quote.coupon.type }
            : null,
        },
      },
    });
  } catch (error) {
    if (
      creditOrderId &&
      [400, 409, 11000].includes(error.status || error.code)
    ) {
      const existing = await Orders.findOne({
        userid: userId,
        orderId: creditOrderId,
      })
        .lean()
        .catch(() => null);
      if (existing)
        return res.json({
          success: true,
          message: "Order already placed.",
          data: { paidWithStoreCredit: true, order: existing },
        });
    }
    if (!error.status) console.error("Create Order Error:", error);
    return res.status(error.status || 500).json({
      status: false,
      message: error.message || "Unable to create payment order",
    });
  }
};

// exports.createOrder = async (req, res) => {
// 	try {
// 		const userId = res.locals.user_id;
// 		const body = req.body?.data || req.body || {};
// 		const user = await User.findById(userId).select("username email mobile");
// 		if (!user) return res.status(404).json({ status: false, message: "User not found." });

// 		const suppliedAddress = body.deliveryAddress || body.delivery_Address || {};
// 		const deliveryAddress = {
// 			name: String(suppliedAddress.name || user.username || "").trim(),
// 			mobile: String(suppliedAddress.mobile || user.mobile || "").trim(),
// 			email: user.email,
// 			address: String(suppliedAddress.address || "").trim(),
// 		};
// 		if (!deliveryAddress.name || !deliveryAddress.mobile || !deliveryAddress.address) {
// 			return res.status(400).json({ status: false, message: "Enter your name, mobile number and delivery address before checkout." });
// 		}

// 		const quote = await getCheckoutQuote(userId);
// 		const orderAmount = quote.totalAmount;
// 		const amountInPaise = Math.round(orderAmount * 100);
// 		const orderProducts = quote.lines.map(({ product, quantity, unitPrice }) => ({
// 			productid: product._id,
// 			category: product.category || "",
// 			productname: product.productname || "Product",
// 			productimages: product.productimages || [],
// 			productdetails: [{
// 				price: Number(product.price || 0),
// 				gstPrice: Number(product.gst_price || 0),
// 				size: product.size || "",
// 				shade: product.shade || "",
// 				quantity,
// 				discount_price: unitPrice,
// 				total: Number((unitPrice * quantity).toFixed(2)),
// 			}],
// 		}));
// 		const checkoutSnapshot = {
// 			product: orderProducts,
// 			delivery_Address: deliveryAddress,
// 			subtotal: quote.subtotal,
// 			shippingCharge: quote.shippingCharge,
// 			gstPercentage: 0,
// 			taxAmount: 0,
// 			totalDiscount: quote.discountAmount,
// 			couponDiscount: quote.coupon?.type === "PERCENTAGE" ? quote.couponDiscount : 0,
// 			couponDiscountAmount: quote.discountAmount,
// 			promoCode: quote.promoCode,
// 			couponId: quote.coupon?._id || null,
// 			couponType: quote.coupon?.type || quote.couponDiscountType,
// 		};

// 		const invoiceId = `INV-${Date.now()}`;

// 		const razorpayOrder = await razorpay.orders.create({
// 			amount: amountInPaise,
// 			currency: "INR",
// 			receipt: `receipt_${Date.now()}`,
// 			notes: {
// 				userId: String(userId),
// 				invoiceId,
// 			},
// 		});

// 		const paymentDetails = await PaymentDetail.create({
// 			userId,
// 			orderId: razorpayOrder.id,
// 			invoiceId,
// 			amount: orderAmount,
// 			currency: "INR",
// 			status: "PENDING",
// 			responseData: { checkout: checkoutSnapshot },
// 		});

// 		return res.status(201).json({
// 			success: true,
// 			message: "Payment order created successfully",

// 			data: {
// 				razorpayOrderId: razorpayOrder.id,
// 				amount: razorpayOrder.amount,
// 				currency: razorpayOrder.currency,
// 				receipt: razorpayOrder.receipt,
// 				invoiceId,
// 				paymentDetailId: paymentDetails._id,
// 				checkout: {
// 					subtotal: quote.subtotal,
// 					shippingCharge: quote.shippingCharge,
// 					effectiveShippingCharge: quote.effectiveShippingCharge,
// 					discountAmount: quote.discountAmount,
// 					totalAmount: quote.totalAmount,
// 					coupon: quote.coupon ? { code: quote.coupon.code, type: quote.coupon.type } : null,
// 				},
// 			},
// 		});

// 	} catch (error) {
// 		console.error("Create Order Error:", error);

// 		return res.status(error.status || 500).json({
// 			status: false,
// 			message: error.message || "Unable to create payment order",
// 		});
// 	}
// };

exports.verifyPayment = async (req, res) => {
  try {
    const { razorpay_order_id, razorpay_payment_id, razorpay_signature } =
      req.body?.data || req.body || {};
    if (
      [razorpay_order_id, razorpay_payment_id, razorpay_signature].some(
        (value) => typeof value !== "string" || !value,
      )
    ) {
      return res
        .status(400)
        .json({ success: false, message: "Payment details are required." });
    }

    const existingPayment = await PaymentDetail.findOne({
      orderId: razorpay_order_id,
      userId: res.locals.user_id,
    });

    if (!existingPayment) {
      return res.status(404).json({
        success: false,
        message: "Payment record not found",
      });
    }
    const checkoutData = existingPayment.responseData?.checkout;
    if (!checkoutData) {
      return res
        .status(409)
        .json({
          success: false,
          message: "Checkout details are missing. Please contact support.",
        });
    }

    const User = mongoose.model("User");

    const user = await User.findById(existingPayment.userId);

    if (!user) {
      return res.status(404).json({
        success: false,
        message: "Payment user not found",
      });
    }

    const body = razorpay_order_id + "|" + razorpay_payment_id;

    const expectedSignature = crypto
      .createHmac("sha256", process.env.RAZORPAY_KEY_SECRET)
      .update(body)
      .digest("hex");

    if (!/^[a-fA-F0-9]{64}$/.test(razorpay_signature)) {
      return res.status(400).json({
        success: false,
        message: "Invalid payment signature",
      });
    }

    const expectedBuffer = Buffer.from(expectedSignature, "hex");

    const receivedBuffer = Buffer.from(razorpay_signature, "hex");

    const isAuthentic =
      expectedBuffer.length === receivedBuffer.length &&
      crypto.timingSafeEqual(expectedBuffer, receivedBuffer);

    if (!isAuthentic) {
      return res.status(400).json({
        success: false,
        message: "Payment verification failed",
      });
    }

    const existingOrder = await Orders.findOne({
      orderId: razorpay_order_id,
    });

    if (existingOrder) {
      if (checkoutData.cartItems && existingPayment.status === "SUCCESS") {
        await removePurchasedItems(
          existingPayment.userId,
          razorpay_order_id,
          checkoutData,
        );
      }
      return res.status(200).json({
        success: true,
        message: "Order already created successfully",
        data: {
          order: existingOrder,
          payment: existingPayment,
        },
      });
    }

    if (
      existingPayment.status &&
      existingPayment.status.toUpperCase() === "SUCCESS"
    ) {
      return res.status(409).json({
        success: false,
        message:
          "Payment is successful but order record is missing. Please contact support.",
      });
    }

    const payment = await razorpay.payments.fetch(razorpay_payment_id);

    if (payment.order_id !== razorpay_order_id) {
      return res.status(400).json({
        success: false,
        message: "Payment order ID mismatch",
      });
    }

    if (payment.status !== "captured") {
      return res.status(400).json({
        success: false,
        message: "Payment is not captured",
      });
    }

    const expectedAmount = Math.round(Number(existingPayment.amount) * 100);

    if (
      payment.amount !== expectedAmount ||
      payment.currency !== existingPayment.currency
    ) {
      return res.status(400).json({
        success: false,
        message: "Payment amount or currency mismatch",
      });
    }

    const invoiceId = existingPayment.invoiceId;

    const writeOrder = (session) =>
      writePaidOrder(
        {
          existingPayment,
          checkoutData,
          payment: {
            id: razorpay_payment_id,
            signature: razorpay_signature,
            method: payment.method,
          },
        },
        session,
      );

    let result;
    if (checkoutData.allocateStock) {
      result = await mongoose.connection.transaction(writeOrder);
    } else {
      result = await writeOrder();
    }
    const { order: newOrder, delivery, created } = result;
    if (created) notifyOrder("ORDER_CONFIRMED", newOrder).catch(() => {});

    if (created && checkoutData.couponId) {
      try {
        await CouponUsage.create({
          couponId: checkoutData.couponId,
          userId: res.locals.user_id,
          orderId: newOrder._id,
          orderNumber: invoiceId,
          discountAmount: Number(checkoutData.couponDiscountAmount) || 0,
        });
        await Coupon.findByIdAndUpdate(checkoutData.couponId, {
          $inc: { usedCount: 1 },
        });
      } catch (error) {
        console.error("Coupon usage recording failed:", error.message);
      }
    }

    try {
      await removePurchasedItems(
        existingPayment.userId,
        razorpay_order_id,
        checkoutData,
      );
    } catch (error) {
      console.error("Verified order cart cleanup failed:", error.message);
    }

    return res.status(200).json({
      success: true,
      message:
        newOrder.stockStatus === "REVIEW"
          ? "Payment received. Your order is awaiting stock review."
          : "Payment verified and order created successfully",

      data: {
        order: newOrder,
        payment: existingPayment,
        delivery,
      },
    });
  } catch (error) {
    console.error("Verify Payment Error:", error);

    return res.status(500).json({
      success: false,
      message: "Payment verification failed",
    });
  }
};

exports.pastOrder = async (req, res) => {
  try {
    const orderList = await Orders.find({ userid: res.locals.user_id })
      .sort({ orderdate: -1 })
      .lean();
    return res.json({ success: true, orderList });
  } catch (error) {
    console.error("Past Order Error:", error);
    return res
      .status(500)
      .json({ success: false, message: "Unable to fetch past orders" });
  }
};

exports.createDelivery = async (req, res) => {
  try {
    const { orderId } = req.body;

    if (!orderId) {
      return res.status(400).json({
        success: false,
        message: "Order ID is required",
      });
    }

    const order = await Orders.findOne({ orderId });

    if (!order) {
      return res.status(404).json({
        success: false,
        message: "Order not found",
      });
    }

    const existingDelivery = await Delivery.findOne({ orderId });

    if (existingDelivery) {
      return res.status(409).json({
        success: false,
        message: "Delivery record already exists",
      });
    }

    const delivery = await Delivery.create({
      orderId: order.orderId,
      userid: order.userid,
      deliveryStatus: "Ordered",
      statusHistory: [
        {
          deliveryStatus: "Ordered",
          message: "Your order has been placed successfully",
        },
      ],
    });

    return res.status(201).json({
      success: true,
      message: "Delivery created successfully",
      data: delivery,
    });
  } catch (error) {
    console.log("Create Delivery Error:", error);

    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

exports.getAllDeliveries = async (req, res) => {
  try {
    const { page = 1, limit = 10, deliveryStatus, search } = req.query;

    console.log(" req.query", req.query);

    const filter = {};

    if (deliveryStatus) {
      if (!deliveryStatuses.includes(deliveryStatus)) {
        return res.status(400).json({
          success: false,
          message: "Invalid delivery status",
        });
      }

      filter.deliveryStatus = deliveryStatus;
    }

    if (search) {
      filter.$or = [
        { orderId: { $regex: search, $options: "i" } },
        { trackingNumber: { $regex: search, $options: "i" } },
        { courierName: { $regex: search, $options: "i" } },
      ];
    }

    const skip = (Number(page) - 1) * Number(limit);

    const [deliveries, total] = await Promise.all([
      Delivery.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(Number(limit))
        .lean(),

      Delivery.countDocuments(filter),
    ]);

    return res.status(200).json({
      success: true,
      message: "Deliveries fetched successfully",
      data: deliveries,
      pagination: {
        total,
        page: Number(page),
        limit: Number(limit),
        totalPages: Math.ceil(total / Number(limit)),
      },
    });
  } catch (error) {
    console.log("Get Deliveries Error:", error);

    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

exports.getDeliveryByOrderId = async (req, res) => {
  try {
    const { orderId } = req.params;

    const delivery = await Delivery.findOne({
      orderId,
      userid: res.locals.user_id,
    });

    if (!delivery) {
      return res.status(404).json({
        success: false,
        message: "Delivery details not found",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Delivery details fetched successfully",
      data: delivery,
    });
  } catch (error) {
    console.log("Get Delivery Error:", error);

    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

exports.getUserDeliveries = async (req, res) => {
  try {
    const { userid } = req.params;

    if (String(res.locals.user_id) !== userid) {
      return res.status(404).json({
        success: false,
        message: "Delivery details not found",
      });
    }

    const deliveries = await Delivery.find({ userid })
      .sort({ createdAt: -1 })
      .lean();

    return res.status(200).json({
      success: true,
      message: "User deliveries fetched successfully",
      data: deliveries,
    });
  } catch (error) {
    console.log("Get User Deliveries Error:", error);

    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

exports.updateDeliveryStatus = async (req, res) => {
  try {
    const { orderId } = req.params;

    const { deliveryStatus, message } = req.body;

    if (!deliveryStatus || !deliveryStatuses.includes(deliveryStatus)) {
      return res.status(400).json({
        success: false,
        message: "Valid delivery status is required",
      });
    }

    const delivery = await Delivery.findOne({ orderId });

    if (!delivery) {
      return res.status(404).json({
        success: false,
        message: "Delivery record not found",
      });
    }

    const allowedNextStatuses =
      statusTransitions[delivery.deliveryStatus] || [];

    if (!allowedNextStatuses.includes(deliveryStatus)) {
      return res.status(400).json({
        success: false,
        message: `Cannot change status from ${delivery.deliveryStatus} to ${deliveryStatus}`,
      });
    }

    delivery.deliveryStatus = deliveryStatus;

    if (deliveryStatus === "Shipped") {
      delivery.shippedDate = new Date();
    }

    if (deliveryStatus === "Delivered") {
      delivery.deliveryDate = new Date();
    }

    delivery.statusHistory.push({
      deliveryStatus,
      message: message || `Order ${deliveryStatus}`,
      updatedBy: req.adminId || null,
    });

    await delivery.save();

    return res.status(200).json({
      success: true,
      message: "Delivery status updated successfully",
      data: delivery,
    });
  } catch (error) {
    console.log("Update Delivery Status Error:", error);

    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

exports.updateTrackingDetails = async (req, res) => {
  try {
    const { orderId } = req.params;

    const {
      trackingNumber,
      courierName,
      estimatedDeliveryDate,
      deliveryRemarks,
    } = req.body;

    const delivery = await Delivery.findOne({ orderId });

    if (!delivery) {
      return res.status(404).json({
        success: false,
        message: "Delivery record not found",
      });
    }

    if (["Delivered", "Cancelled"].includes(delivery.deliveryStatus)) {
      return res.status(400).json({
        success: false,
        message: "Cannot update tracking for a completed or cancelled delivery",
      });
    }

    if (trackingNumber !== undefined) {
      delivery.trackingNumber = trackingNumber;
    }

    if (courierName !== undefined) {
      delivery.courierName = courierName;
    }

    if (estimatedDeliveryDate !== undefined) {
      const date = new Date(estimatedDeliveryDate);

      if (Number.isNaN(date.getTime())) {
        return res.status(400).json({
          success: false,
          message: "Invalid estimated delivery date",
        });
      }

      delivery.estimatedDeliveryDate = date;
    }

    if (deliveryRemarks !== undefined) {
      delivery.deliveryRemarks = deliveryRemarks;
    }

    await delivery.save();

    return res.status(200).json({
      success: true,
      message: "Tracking details updated successfully",
      data: delivery,
    });
  } catch (error) {
    console.log("Update Tracking Error:", error);

    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

exports.getDeliveryHistory = async (req, res) => {
  try {
    const { orderId } = req.params;

    const delivery = await Delivery.findOne({
      orderId,
      userid: res.locals.user_id,
    })
      .select("orderId deliveryStatus statusHistory")
      .lean();

    if (!delivery) {
      return res.status(404).json({
        success: false,
        message: "Delivery record not found",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Delivery history fetched successfully",
      data: delivery,
    });
  } catch (error) {
    console.log("Delivery History Error:", error);

    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

exports.deleteDelivery = async (req, res) => {
  try {
    const { orderId } = req.params;

    const delivery = await Delivery.findOneAndDelete({ orderId });

    if (!delivery) {
      return res.status(404).json({
        success: false,
        message: "Delivery record not found",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Delivery record deleted successfully",
    });
  } catch (error) {
    console.log("Delete Delivery Error:", error);

    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

exports.returnOrders = async (req, res) => {
  try {
    console.log("enter the returnOrders");
    // JSON body, or multipart with a "data" JSON field plus "photos" files.
    let body = req.body?.data || req.body || {};
    if (typeof body === "string") {
      try {
        body = JSON.parse(body);
      } catch {
        return res
          .status(400)
          .json({ status: false, message: "Invalid return request." });
      }
    }
    const { orderId, items, reason, description, unopened } = body;
    const policy = await returnPolicy();
    if (
      policy.requireUnopened &&
      !FAULT_REASONS.includes(reason) &&
      unopened !== true
    ) {
      return res
        .status(400)
        .json({
          status: false,
          message:
            "Only unopened products can be returned for this reason. Confirm the product is unopened.",
        });
    }
    if (
      typeof orderId !== "string" ||
      !mongoose.isValidObjectId(orderId) ||
      !Array.isArray(items) ||
      !items.length ||
      items.length > 100 ||
      !ALLOWED_REASONS.includes(reason)
    ) {
      return res
        .status(400)
        .json({
          status: false,
          message: "Provide a valid order, return items and reason.",
        });
    }

    const createdReturn = await mongoose.connection.transaction(
      async (session) => {
        const order = await Orders.findOne({
          _id: orderId,
          userid: res.locals.user_id,
        }).session(session);

        if (!order) throw returnError(404, "Order not found");
        if (String(order.deliveryStatus).toLowerCase() !== "delivered") {
          throw returnError(400, "Only delivered orders can be returned");
        }

        const deliveredAt = order.shipment.deliveredAt || order.deliveryDate;

        if (
          !deliveredAt ||
          Date.now() - deliveredAt.getTime() > policy.windowDays * 86400000
        ) {
          throw returnError(
            400,
            `Returns must be requested within ${policy.windowDays} days of delivery.`,
          );
        }

        // Serialize simultaneous requests before counting the units already requested.
        await Orders.updateOne(
          { _id: order._id },
          { $inc: { returnRequestRevision: 1 } },
          { session },
        );
        const previousReturns = await Return.find({
          orderId: order._id,
          status: { $ne: "REJECTED" },
        })
          .select("items")
          .session(session)
          .lean();
        const reserved = new Map();
        for (const previous of previousReturns) {
          for (const item of previous.items) {
            const key = lineKey(
              item.productId,
              item.size,
              item.shade,
              item.variantId,
            );
            reserved.set(key, (reserved.get(key) || 0) + item.quantity);
          }
        }

        const orderLines = order.product.flatMap((product) =>
          product.productdetails.map((detail) => ({ product, detail })),
        );
        const values = returnValues(order, orderLines);
        const returnItems = items.map((item) => {
          const quantity = Number(item?.quantity);
          if (!Number.isSafeInteger(quantity) || quantity < 1)
            throw returnError(400, "Enter a valid return quantity.");
          const matches = orderLines.filter(
            ({ product, detail }) =>
              String(product.productid) === item.productId &&
              (!item.variantId ||
                String(product.variantId) === item.variantId) &&
              (detail.size || "") === (item.size || "") &&
              (detail.shade || "") === (item.shade || ""),
          );
          if (matches.length !== 1)
            throw returnError(400, "Select a specific item from this order.");
          const [{ product, detail }] = matches;
          const key = lineKey(
            product.productid,
            detail.size,
            detail.shade,
            product.variantId,
          );
          const previouslyReturned = reserved.get(key) || 0;
          const remaining = detail.quantity - previouslyReturned;
          if (quantity > remaining) {
            throw returnError(
              400,
              remaining > 0
                ? `Only ${remaining} of ${product.productname} can still be returned.`
                : `${product.productname} has already been requested for return.`,
            );
          }
          reserved.set(key, previouslyReturned + quantity);
          const linePaise = values[orderLines.indexOf(matches[0])];
          const refundPaise =
            Math.floor(
              (linePaise * (previouslyReturned + quantity)) / detail.quantity,
            ) - Math.floor((linePaise * previouslyReturned) / detail.quantity);
          return {
            productId: product.productid,
            productName: product.productname,
            variantId: product.variantId || null,
            size: detail.size || "",
            shade: detail.shade || "",
            quantity,
            unitPrice: Math.round(refundPaise / quantity) / 100,
            returnAmount: refundPaise / 100,
            isOpened: unopened !== true,
          };
        });

        const [created] = await Return.create(
          [
            {
              returnId: generateReturnId(),
              orderId: order._id,
              orderNumber: order.orderId,
              userid: order.userid,
              items: returnItems,
              reason,
              description:
                typeof description === "string" ? description.trim() : "",
              eligibility: {
                eligible: true,
                reason: `Delivered and within the ${policy.windowDays}-day return window${
                  unopened === true
                    ? "; customer confirmed unopened"
                    : FAULT_REASONS.includes(reason)
                      ? "; reported product fault"
                      : ""
                }`,
              },
              status: "REQUESTED",
              timeline: [
                {
                  status: "REQUESTED",
                  message: "Return requested by customer",
                },
              ],
            },
          ],
          { session },
        );
        return created;
      },
    );

    let photoNote = "";
    if (req.files?.length) {
      try {
        createdReturn.customerPhotos = await uploadReturnPhotos(
          req.files,
          createdReturn.returnId,
        );
        await Return.updateOne(
          { _id: createdReturn._id },
          { $set: { customerPhotos: createdReturn.customerPhotos } },
        );
      } catch (error) {
        console.error("Return photo upload failed:", error.message);
        photoNote =
          " Your photos could not be uploaded; our team may ask for them.";
      }
    }
    return res.status(201).json({
      status: true,
      message: "Return request submitted successfully." + photoNote,
      data: createdReturn,
    });
  } catch (error) {
    if (error.status)
      return res
        .status(error.status)
        .json({ status: false, message: error.message });
    console.error("returnOrders error:", error);
    return res
      .status(500)
      .json({ status: false, message: "Failed to submit return request." });
  }
};
