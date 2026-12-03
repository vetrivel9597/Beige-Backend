var express = require('express');
const Razorpay = require('razorpay')
const PaymentDetail = require('../models/payment-details');
const User = require('../models/User');
const Orders = require('../models/Orders');
const Cart = require('../models/usercart');
const product = require('../models/Product');
const crypto = require("crypto");
const SellProduct = require('../models/sellProduct');
const fs = require('fs');
const path = require('path');
const nodemailer = require("nodemailer");
const handleBars = require("handlebars");
const siteSetting = require('../models/siteSetting');
const pdf = require('html-pdf-node');
const siteAddress = require('../models/address');
const bwipjs = require('bwip-js');
const cloudinary = require('cloudinary').v2;
const { createCanvas } = require('canvas');
const JsBarcode = require('jsbarcode');
const { default: mongoose } = require('mongoose');
const Delivery = require("../models/Delivery")
const Return = require("../models/ReturnModel");
const Coupon = require("../models/Coupon");
const CouponUsage = require("../models/CouponUsage");
//const { getCheckoutQuote } = require("../services/checkoutQuote");
const { getCheckoutQuote } = require("../utils/checkoutQuote"); // adjust path

const RETURN_WINDOW_DAYS = 7;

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

// same product + size + shade = same order line
const lineKey = (productId, size, shade) =>
	`${String(productId)}|${size || ""}|${shade || ""}`;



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
	"Cancelled"
];

const statusTransitions = {
	Ordered: ["Confirmed", "Cancelled"],
	Confirmed: ["Processing", "Cancelled"],
	Processing: ["Shipped", "Cancelled"],
	Shipped: ["Out for Delivery", "Cancelled"],
	"Out for Delivery": ["Delivered", "Cancelled"],
	Delivered: [],
	Cancelled: []
};



let razorPayInstance = new Razorpay({
	key_id: process.env.RAZORPAY_KEY_ID,
	key_secret: process.env.RAZORPAY_KEY_SECRET
})


async function generatePdf(htmlContent) {
	let options = { format: 'A4' };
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

	const invoiceTemplateSource = fs.readFileSync(path.join(__dirname, '../EmailTemplates/invoice_template.html'), 'utf8');
	const invoiceTemplate = handleBars.compile(invoiceTemplateSource);
	const html = invoiceTemplate(invoiceData);

	const pdfBuffer = await generatePdf(html);
	const pdfPath = path.join(__dirname, `../public/Assets/invoices/${invoiceData.orderId}.pdf`);
	fs.writeFileSync(pdfPath, pdfBuffer);


	const transporter = nodemailer.createTransport({
		host: process.env.SMTP_HOST,
		port: Number(process.env.SMTP_INVOICE_PORT),
		secure: process.env.SMTP_INVOICE_SECURE === 'true',
		auth: {
			user: process.env.SMTP_USER,
			pass: process.env.SMTP_PASSWORD
		},
	});

	let mailOptions = {
		from: process.env.SMTP_FROM,
		to: recipientEmail,
		subject: "Invoice",
		text: 'Thank you for your purchase! If you have any questions, please feel free to contact us',
		attachments: [
			{
				filename: `${invoiceData.orderId}.pdf`,
				path: pdfPath // Attach the stored PDF file
			}
		]
	};

	// console.log("mailOptions---", mailOptions);

	try {
		let info = await transporter.sendMail(mailOptions);
		console.log('Email sent:', info.response);
	} catch (error) {
		console.error('Error sending email:', error);
	}
}


exports.order = async (req, res) => {
	const userID = res.locals.user_id;

	try {
		if (!userID) return res.status(401).json({ status: false, message: 'Sign in before checkout.' });
		if (req.body?.currency && req.body.currency !== 'INR') {
			return res.status(400).json({ status: false, message: 'Only INR checkout is supported.' });
		}
		const findUser = await User.findById(userID).select('username email mobile default_address other_address');
		if (!findUser) return res.status(401).json({ status: false, message: 'User account not found.' });

		const addressId = String(req.body?.addressId || '');
		let addressData;
		if (addressId === String(findUser._id) && findUser.default_address) {
			addressData = {
				name: findUser.username,
				mobile: findUser.mobile,
				email: findUser.email,
				address: findUser.default_address,
			};
		} else {
			const savedAddress = findUser.other_address.find((address) => String(address._id) === addressId);
			if (!savedAddress) return res.status(400).json({ status: false, message: 'Select a saved delivery address.' });
			addressData = {
				name: `${savedAddress.firstname || ''} ${savedAddress.lastname || ''}`.trim(),
				mobile: savedAddress.mobilenumber,
				email: findUser.email,
				address: savedAddress.address,
			};
		}

		const cart = await Cart.findOne({ userid: userID }).populate('product.productid');
		if (!cart?.product?.length) return res.status(400).json({ status: false, message: 'Your cart is empty.' });
		const orderProducts = [];
		let subtotal = 0;
		for (const item of cart.product) {
			const currentProduct = item.productid;
			const quantity = Number(item.quantity);
			if (!currentProduct || currentProduct.productStatus !== 1 || !Number.isInteger(quantity) || quantity < 1) {
				return res.status(409).json({ status: false, message: 'A cart item is no longer available. Refresh your cart.' });
			}
			if (quantity > Number(currentProduct.quantity || 0)) {
				return res.status(409).json({ status: false, message: `${currentProduct.productname} does not have enough stock.` });
			}
			const unitPrice = Number(currentProduct.discount_price || currentProduct.final_price || currentProduct.price);
			if (!Number.isFinite(unitPrice) || unitPrice < 0) {
				return res.status(409).json({ status: false, message: 'A cart item has an invalid price.' });
			}
			subtotal += unitPrice * quantity;
			orderProducts.push({
				productid: currentProduct._id,
				category: currentProduct.category,
				productname: currentProduct.productname,
				productimages: currentProduct.productimages,
				productdetails: [{
					price: Number(currentProduct.price || 0),
					gstPrice: Number(currentProduct.gst_price || 0),
					size: currentProduct.size,
					shade: currentProduct.shade,
					quantity,
					discount_price: Number(currentProduct.discount_price || currentProduct.final_price || currentProduct.price),
				}],
			});
		}

		const settings = await siteSetting.findOne({}).select('tax_Rate ShippingCharge').lean();
		const gstValue = Number(settings?.tax_Rate || 0);
		const shippingCharge = Number(settings?.ShippingCharge || 0);
		const couponDiscount = Math.min(100, Math.max(0, Number(cart.CouponDiscount || 0)));
		const couponDiscountAmount = Number((subtotal * couponDiscount / 100).toFixed(2));
		const totalAmount = Number(Math.max(0, subtotal - couponDiscountAmount + shippingCharge).toFixed(2));
		if (totalAmount <= 0) return res.status(400).json({ status: false, message: 'The checkout total is invalid.' });

		const invoiceId = `#NEWME_${require('crypto').randomBytes(6).toString('hex').toUpperCase()}`;
		const order = await razorPayInstance.orders.create({
			amount: Math.round(totalAmount * 100),
			currency: 'INR',
			receipt: invoiceId,
		});
		await PaymentDetail.create({ userId: userID, orderId: order.id, invoiceId, amount: totalAmount, currency: order.currency, status: order.status });
		await Orders.create({
			userid: userID,
			orderId: order.id,
			invoiceId,
			product: orderProducts,
			delivery_Address: addressData,
			productStatus: 'Order Pending',
			amount: totalAmount,
			shippingCharge,
			gstPercentage: gstValue,
			totalDiscount: couponDiscountAmount,
			couponDiscount,
			promoCode: cart.promoCode || '',
			couponDiscountAmount,
		});
		return res.status(201).json({
			status: true,
			order,
			findUser: { username: findUser.username, email: findUser.email, mobile: findUser.mobile },
			keyId: process.env.RAZORPAY_KEY_ID,
		});
	} catch (error) {
		console.error("Error creating order:", error);
		res.status(500).json({ success: false, message: "Something went wrong", });
	}
}

exports.verify = async (req, res) => {
	const userID = res.locals.user_id;

	try {
		if (!userID) return res.status(401).json({ status: false, message: 'Sign in before verifying payment.' });
		const { razorpay_order_id: razorpayOrderId, razorpay_payment_id: razorpayPaymentId, razorpay_signature: razorpaySignature } = req.body || {};
		if (![razorpayOrderId, razorpayPaymentId, razorpaySignature].every((value) => typeof value === 'string' && value.trim())) {
			return res.status(400).json({ status: false, message: 'Payment verification details are incomplete.' });
		}
		const paymentRecord = await PaymentDetail.findOne({ orderId: razorpayOrderId, userId: userID });
		if (!paymentRecord) return res.status(404).json({ status: false, message: 'Payment order was not found for this account.' });
		if (paymentRecord.status === 'paid') return res.status(200).json({ status: true, message: 'Payment was already verified.' });
		const body = `${razorpayOrderId}|${razorpayPaymentId}`;
		const expectedSignature = crypto.createHmac('sha256', process.env.RAZORPAY_KEY_SECRET)
			.update(body)
			.digest('hex');
		const expectedBuffer = Buffer.from(expectedSignature, 'hex');
		const receivedBuffer = /^[0-9a-f]{64}$/i.test(razorpaySignature) ? Buffer.from(razorpaySignature, 'hex') : Buffer.alloc(0);

		if (receivedBuffer.length !== expectedBuffer.length || !crypto.timingSafeEqual(expectedBuffer, receivedBuffer)) {
			return res.status(400).json({ status: false, message: 'Payment verification failed.' });
		}
		{
			const addressData = await siteAddress.findOne({}).lean() || {};
			const updatedPayment = await PaymentDetail.findOneAndUpdate(
				{ orderId: razorpayOrderId, userId: userID, status: { $ne: 'paid' } },
				{
					paymentId: razorpayPaymentId,
					signature: razorpaySignature,
					status: "paid"
				},
				{ new: true }
			);

			if (updatedPayment) {
				const findProduct = await Orders.findOne({ orderId: razorpayOrderId, userid: userID });
				if (!findProduct) return res.status(404).json({ status: false, message: 'Order record was not found for this account.' });
				const updatedStatus = await Orders.findOneAndUpdate(
					{ orderId: razorpayOrderId, userid: userID },
					{
						productStatus: "Order Confirmed",
						deliveryStatus: "pending"
					},
					{ new: true }
				);

				await Cart.updateOne(
					{ userid: userID },
					{
						$set: { product: [] },
						$unset: { CouponDiscount: 0, promoCode: "" }
					}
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
								$setOnInsert: { productname: productname }
							},
							{ upsert: true, new: true }
						);

						await product.updateOne(
							{ _id: productId },
							{ $inc: { quantity: -orderQuantity } }
						);
					}



					const canvas = createCanvas();  // Create a canvas instance
					const orderId = findProduct.orderId; // Example data point
					const productNames = findProduct.product.map(p => p.productname).join(', '); // Get all product names

					// Combine the data into a single string


					// Generate barcode with JsBarcode
					JsBarcode(canvas, orderId, {
						format: "CODE128",          // Barcode type (CODE128 is a common one)
						lineColor: "#000",          // Barcode color
						width: 2,                   // Width of each bar
						height: 100,                 // Height of the barcode
						displayValue: false,         // Whether to show human-readable value
						margin: 5,                 // Add margin around the barcode
					});
					const barcodeBase64 = canvas.toDataURL("image/png");

					const uploadResponse = await cloudinary.uploader.upload(barcodeBase64, {
						folder: 'skincare',
						public_id: `barcode_${findProduct.orderId}`,
						overwrite: true,
					});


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
						orderDate: findProduct.orderdate.toISOString().split('T')[0],
						amount: findProduct.amount,
						customerName: findProduct.delivery_Address.name,
						customerPhone: findProduct.delivery_Address.mobile,
						customerAddress: findProduct.delivery_Address.address,
						customerEmail: findProduct.delivery_Address.email,
						products: findProduct.product.map(p => ({
							productName: p.productname.toUpperCase(),
							quantity: p.productdetails[0].quantity,
							unitPrice: p.productdetails[0].price,
							netPrice: p.productdetails[0].price * p.productdetails[0].quantity,
							discount: p.productdetails[0].discount_price > 0 ? Math.round((p.productdetails[0].discount_price * p.productdetails[0].quantity)) : null,
							taxRate: findProduct.gstPercentage,
							taxAmount: Math.round((p.productdetails[0].price * p.productdetails[0].quantity) * findProduct.gstPercentage / 100),
							totalPrice: p.productdetails[0].discount_price > 0
								? Math.round(((p.productdetails[0].price * p.productdetails[0].quantity)
									- Math.round((p.productdetails[0].discount_price * p.productdetails[0].quantity)))
									+ ((p.productdetails[0].price * p.productdetails[0].quantity) * findProduct.gstPercentage / 100))
								: Math.round((p.productdetails[0].price * p.productdetails[0].quantity)
									+ ((p.productdetails[0].price * p.productdetails[0].quantity) * findProduct.gstPercentage / 100))
						})),

						shippingCharges: findProduct.shippingCharge ? findProduct.shippingCharge : null,
						finalAmount: findProduct.amount,
						barcode: barcodeBase64,
						couponDiscount: findProduct.couponDiscount ? findProduct.couponDiscount : null,
						coupDiscAmt: findProduct.couponDiscountAmount ? findProduct.couponDiscountAmount : null
					};

					await PaymentDetail.findOneAndUpdate(
						{ orderId: razorpayOrderId, userId: userID },
						{
							barcode: barcodeUrl,
						},
						{ new: true }
					);

					await Orders.findOneAndUpdate(
						{ orderId: razorpayOrderId, userid: userID },
						{
							barcode: barcodeUrl,
						},
						{ new: true }
					);

					await sendInvoiceEmail(findProduct.delivery_Address.email, invoiceHtml);

				}

				res.status(200).json({ status: true, message: "Payment verification successful" });
			} else {
				res.status(500).json({ status: false, message: "Payment verification failed" });
			}
		}

	} catch (error) {
		console.error("Error verify:", error);
		res.status(500).json({ success: false, message: "Something went wrong", });
	}
};




exports.createOrder = async (req, res) => {
  try {
    const userId = res.locals.user_id;
    const body = req.body?.data || req.body || {};
    const user = await User.findById(userId).select("username email mobile");
    if (!user) return res.status(404).json({ status: false, message: "User not found." });

    const suppliedAddress = body.deliveryAddress || body.delivery_Address || {};
    const deliveryAddress = {
      name: String(suppliedAddress.name || user.username || "").trim(),
      mobile: String(suppliedAddress.mobile || user.mobile || "").trim(),
      email: user.email,
      address: String(suppliedAddress.address || "").trim(),
    };
    if (!deliveryAddress.name || !deliveryAddress.mobile || !deliveryAddress.address) {
      return res.status(400).json({
        status: false,
        message: "Enter your name, mobile number and delivery address before checkout.",
      });
    }

    // Server decides every price (offers + coupon + shipping)
    const quote = await getCheckoutQuote(userId);
    const orderAmount = quote.totalAmount;
    const amountInPaise = Math.round(orderAmount * 100);

    if (amountInPaise < 100) {
      return res.status(400).json({ status: false, message: "Order amount is too low to process." });
    }

    const orderProducts = quote.lines.map(({ product, quantity, unitPrice, pricing }) => ({
      productid: product._id,
      category: product.category || "",
      productname: product.productname || "Product",
      productimages: product.productimages || [],
      productdetails: [{
        price: Number(product.sellingPrice || product.price || 0),
        gstPrice: Number(product.gst_price || 0),
        size: product.size || "",
        shade: product.shade || "",
        quantity,
        discount_price: unitPrice,
        offerName: pricing?.offerName || "",
        offerDiscount: Number(pricing?.totalDiscount || 0),
        total: Number((unitPrice * quantity).toFixed(2)),
      }],
    }));

    const checkoutSnapshot = {
      product: orderProducts,
      delivery_Address: deliveryAddress,
      subtotal: quote.subtotal,
      offerDiscount: quote.offerDiscount,
      shippingCharge: quote.effectiveShippingCharge,
      gstPercentage: 0,
      taxAmount: 0,
      totalDiscount: quote.offerDiscount + quote.discountAmount,
      couponDiscount: quote.coupon?.type === "PERCENTAGE" ? quote.couponDiscount : 0,
      couponDiscountAmount: quote.discountAmount,
      promoCode: quote.promoCode,
      couponId: quote.coupon?._id || null,
      couponType: quote.coupon?.type || quote.couponDiscountType,
      totalAmount: quote.totalAmount,
    };

    const invoiceId = `INV-${Date.now()}`;

    const razorpayOrder = await razorpay.orders.create({
      amount: amountInPaise,
      currency: "INR",
      receipt: `receipt_${Date.now()}`,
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
          coupon: quote.coupon ? { code: quote.coupon.code, type: quote.coupon.type } : null,
        },
      },
    });
  } catch (error) {
    console.error("Create Order Error:", error);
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
		const {
			razorpay_order_id,
			razorpay_payment_id,
			razorpay_signature,
			orderData,
		} = req.body.data || {};


		if (
			!razorpay_order_id ||
			!razorpay_payment_id ||
			!razorpay_signature ||
			!orderData
		) {
			return res.status(400).json({
				success: false,
				message: "Payment details and order data are required",
			});
		}

		if (
			!Array.isArray(orderData.product) ||
			orderData.product.length === 0
		) {
			return res.status(400).json({
				success: false,
				message: "Order products are required",
			});
		}

		if (
			!orderData.delivery_Address ||
			!orderData.delivery_Address.name ||
			!orderData.delivery_Address.mobile ||
			!orderData.delivery_Address.address
		) {
			return res.status(400).json({
				success: false,
				message: "Valid delivery address is required",
			});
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
		const checkoutData = existingPayment.responseData?.checkout || orderData;



		const existingOrder = await Orders.findOne({
			orderId: razorpay_order_id,
		});

		if (existingOrder) {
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
				message: "Payment is successful but order record is missing. Please contact support.",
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



		const body =
			razorpay_order_id + "|" + razorpay_payment_id;

		const expectedSignature = crypto
			.createHmac(
				"sha256",
				process.env.RAZORPAY_KEY_SECRET
			)
			.update(body)
			.digest("hex");

		if (!/^[a-fA-F0-9]{64}$/.test(razorpay_signature)) {
			return res.status(400).json({
				success: false,
				message: "Invalid payment signature",
			});
		}

		const expectedBuffer = Buffer.from(
			expectedSignature,
			"hex"
		);

		const receivedBuffer = Buffer.from(
			razorpay_signature,
			"hex"
		);

		const isAuthentic =
			expectedBuffer.length === receivedBuffer.length &&
			crypto.timingSafeEqual(
				expectedBuffer,
				receivedBuffer
			);

		if (!isAuthentic) {
			return res.status(400).json({
				success: false,
				message: "Payment verification failed",
			});
		}



		const payment = await razorpay.payments.fetch(
			razorpay_payment_id
		);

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



		const expectedAmount = Math.round(
			Number(existingPayment.amount) * 100
		);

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

		const newOrder = await Orders.create({
			userid: existingPayment.userId,

			orderId: razorpay_order_id,

			invoiceId,

			paymentDetailId: existingPayment._id,

			product: checkoutData.product,

			delivery_Address: checkoutData.delivery_Address,

			productStatus: "Confirmed",

			orderStatus: "CONFIRMED",

			paymentStatus: "PAID",

			paymentMethod: payment.method || "RAZORPAY",

			shippingCharge: Number(checkoutData.shippingCharge) || 0,

			gstPercentage: Number(checkoutData.gstPercentage) || 0,

			totalDiscount: Number(checkoutData.totalDiscount) || 0,

			amount: Number(existingPayment.amount),

			barcode: `BC-${razorpay_order_id}`,

			couponDiscount: Number(checkoutData.couponDiscount) || 0,

			couponDiscountAmount:
				Number(checkoutData.couponDiscountAmount) || 0,

			promoCode: checkoutData.promoCode || "",

			orderdate: new Date(),

			deliveryDate: null,

			deliveryStatus: "Processing",

			source: "WEBSITE",

			subtotal: Number(checkoutData.subtotal) || 0,

			taxAmount: Number(checkoutData.taxAmount) || 0,

			statusHistory: [
				{
					status: "CONFIRMED",
					comment: "Payment verified and order placed successfully",
					changedBy: existingPayment.userId,
					changedAt: new Date(),
				},
			],
		});

		if (checkoutData.couponId) {
			try {
				await CouponUsage.create({
					couponId: checkoutData.couponId,
					userId: res.locals.user_id,
					orderId: newOrder._id,
					orderNumber: invoiceId,
					discountAmount: Number(checkoutData.couponDiscountAmount) || 0,
				});
				await Coupon.findByIdAndUpdate(checkoutData.couponId, { $inc: { usedCount: 1 } });
			} catch (couponUsageError) {
				console.error("COUPON USAGE RECORD ERROR:", couponUsageError);
			}
		}



		let delivery = await Delivery.findOne({
			orderId: razorpay_order_id,
		});

		if (!delivery) {
			delivery = await Delivery.create({
				orderId: razorpay_order_id,

				userid: existingPayment.userId,

				deliveryStatus: "Ordered",

				statusHistory: [
					{
						deliveryStatus: "Ordered",
						message: "Your order has been placed successfully",
					},
				],
			});
		}



		existingPayment.paymentId = razorpay_payment_id;

		existingPayment.signature = razorpay_signature;

		existingPayment.status = "SUCCESS";

		existingPayment.invoice = invoiceId;

		existingPayment.barcode = newOrder.barcode;

		await existingPayment.save();
		await Cart.updateOne(
			{ userid: res.locals.user_id },
			{ $set: { product: [], promoCode: "", CouponDiscount: 0 } }
		);



		return res.status(200).json({
			success: true,
			message: "Payment verified and order created successfully",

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
		const { userid } = req.body?.data || req.body || {};


		if (!userid) {
			return res.status(400).json({
				success: false,
				message: "User ID is required"
			});
		}

		if (!mongoose.Types.ObjectId.isValid(userid)) {
			return res.status(400).json({
				success: false,
				message: "Invalid User ID"
			});
		}

		const orders = await Orders.find({
			userid: userid
		})
			.sort({ orderdate: -1 })
			.lean();


		console.log('orders', orders)


		if (!orders.length) {
			return res.status(200).json({
				success: true,
				message: "No past orders found",
				orderList: []
			});
		}

		return res.status(200).json({
			success: true,
			message: "Past orders fetched successfully",
			orderList: orders
		});

	} catch (error) {
		console.log("Past Order Error:", error);

		return res.status(500).json({
			success: false,
			message: "Unable to fetch past orders"
		});
	}
};


exports.createDelivery = async (req, res) => {
	try {
		const { orderId } = req.body;

		if (!orderId) {
			return res.status(400).json({
				success: false,
				message: "Order ID is required"
			});
		}

		const order = await Orders.findOne({ orderId });

		if (!order) {
			return res.status(404).json({
				success: false,
				message: "Order not found"
			});
		}

		const existingDelivery = await Delivery.findOne({ orderId });

		if (existingDelivery) {
			return res.status(409).json({
				success: false,
				message: "Delivery record already exists"
			});
		}

		const delivery = await Delivery.create({
			orderId: order.orderId,
			userid: order.userid,
			deliveryStatus: "Ordered",
			statusHistory: [{
				deliveryStatus: "Ordered",
				message: "Your order has been placed successfully"
			}]
		});

		return res.status(201).json({
			success: true,
			message: "Delivery created successfully",
			data: delivery
		});

	} catch (error) {
		console.log("Create Delivery Error:", error);

		return res.status(500).json({
			success: false,
			message: error.message
		});
	}
};



exports.getAllDeliveries = async (req, res) => {
	try {

		const {
			page = 1,
			limit = 10,
			deliveryStatus,
			search
		} = req.query;

		console.log(' req.query', req.query)

		const filter = {};

		if (deliveryStatus) {
			if (!deliveryStatuses.includes(deliveryStatus)) {
				return res.status(400).json({
					success: false,
					message: "Invalid delivery status"
				});
			}

			filter.deliveryStatus = deliveryStatus;
		}

		if (search) {
			filter.$or = [
				{ orderId: { $regex: search, $options: "i" } },
				{ trackingNumber: { $regex: search, $options: "i" } },
				{ courierName: { $regex: search, $options: "i" } }
			];
		}

		const skip = (Number(page) - 1) * Number(limit);

		const [deliveries, total] = await Promise.all([
			Delivery.find(filter)
				.sort({ createdAt: -1 })
				.skip(skip)
				.limit(Number(limit))
				.lean(),

			Delivery.countDocuments(filter)
		]);

		return res.status(200).json({
			success: true,
			message: "Deliveries fetched successfully",
			data: deliveries,
			pagination: {
				total,
				page: Number(page),
				limit: Number(limit),
				totalPages: Math.ceil(total / Number(limit))
			}
		});

	} catch (error) {
		console.log("Get Deliveries Error:", error);

		return res.status(500).json({
			success: false,
			message: error.message
		});
	}
};



exports.getDeliveryByOrderId = async (req, res) => {
	try {

		const { orderId } = req.params;

		const delivery = await Delivery.findOne({ orderId })

		if (!delivery) {
			return res.status(404).json({
				success: false,
				message: "Delivery details not found"
			});
		}

		return res.status(200).json({
			success: true,
			message: "Delivery details fetched successfully",
			data: delivery
		});

	} catch (error) {
		console.log("Get Delivery Error:", error);

		return res.status(500).json({
			success: false,
			message: error.message
		});
	}
};



exports.getUserDeliveries = async (req, res) => {
	try {
		const { userid } = req.params;

		if (!mongoose.Types.ObjectId.isValid(userid)) {
			return res.status(400).json({
				success: false,
				message: "Invalid User ID"
			});
		}

		const deliveries = await Delivery.find({ userid })
			.sort({ createdAt: -1 })
			.lean();

		return res.status(200).json({
			success: true,
			message: "User deliveries fetched successfully",
			data: deliveries
		});

	} catch (error) {
		console.log("Get User Deliveries Error:", error);

		return res.status(500).json({
			success: false,
			message: error.message
		});
	}
};



exports.updateDeliveryStatus = async (req, res) => {
	try {
		const { orderId } = req.params;

		const {
			deliveryStatus,
			message
		} = req.body;

		if (!deliveryStatus || !deliveryStatuses.includes(deliveryStatus)) {
			return res.status(400).json({
				success: false,
				message: "Valid delivery status is required"
			});
		}

		const delivery = await Delivery.findOne({ orderId });

		if (!delivery) {
			return res.status(404).json({
				success: false,
				message: "Delivery record not found"
			});
		}

		const allowedNextStatuses =
			statusTransitions[delivery.deliveryStatus] || [];

		if (!allowedNextStatuses.includes(deliveryStatus)) {
			return res.status(400).json({
				success: false,
				message: `Cannot change status from ${delivery.deliveryStatus} to ${deliveryStatus}`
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
			updatedBy: req.adminId || null
		});

		await delivery.save();

		return res.status(200).json({
			success: true,
			message: "Delivery status updated successfully",
			data: delivery
		});

	} catch (error) {
		console.log("Update Delivery Status Error:", error);

		return res.status(500).json({
			success: false,
			message: error.message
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
			deliveryRemarks
		} = req.body;

		const delivery = await Delivery.findOne({ orderId });

		if (!delivery) {
			return res.status(404).json({
				success: false,
				message: "Delivery record not found"
			});
		}

		if (["Delivered", "Cancelled"].includes(delivery.deliveryStatus)) {
			return res.status(400).json({
				success: false,
				message: "Cannot update tracking for a completed or cancelled delivery"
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
					message: "Invalid estimated delivery date"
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
			data: delivery
		});

	} catch (error) {
		console.log("Update Tracking Error:", error);

		return res.status(500).json({
			success: false,
			message: error.message
		});
	}
};



exports.getDeliveryHistory = async (req, res) => {
	try {
		const { orderId } = req.params;

		const delivery = await Delivery.findOne({ orderId })
			.select("orderId deliveryStatus statusHistory")
			.lean();

		if (!delivery) {
			return res.status(404).json({
				success: false,
				message: "Delivery record not found"
			});
		}

		return res.status(200).json({
			success: true,
			message: "Delivery history fetched successfully",
			data: delivery
		});

	} catch (error) {
		console.log("Delivery History Error:", error);

		return res.status(500).json({
			success: false,
			message: error.message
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
				message: "Delivery record not found"
			});
		}

		return res.status(200).json({
			success: true,
			message: "Delivery record deleted successfully"
		});

	} catch (error) {
		console.log("Delete Delivery Error:", error);

		return res.status(500).json({
			success: false,
			message: error.message
		});
	}
};


exports.returnOrders = async (req, res) => {
	try {
		const body = req.body?.data || req.body;
		const { orderId, items, reason, description } = body;

		if (!orderId || !Array.isArray(items) || items.length === 0 || !reason) {
			return res.status(400).json({
				status: false,
				message: "orderId, items and reason are required",
			});
		}

		const GetOrder = await Orders.findById(orderId);

		if (!GetOrder) {
			return res.status(404).json({
				status: false,
				message: "Order not found",
			});
		}

		if (String(GetOrder.deliveryStatus).toLowerCase() !== "delivered") {
			return res.status(400).json({
				status: false,
				message: "Only delivered orders can be returned",
			});
		}


		return res.status(200).json({
			status: true,
			message: "Return request submitted successfully",
		});
	} catch (error) {
		return res.status(500).json({
			status: false,
			message: error.message,
		});
	}
};

exports.returnOrders = async (req, res) => {
	try {
		const body = req.body?.data || req.body;
		const { orderId, items, reason, description } = body;

		if (!orderId || !Array.isArray(items) || items.length === 0 || !reason) {
			return res.status(400).json({
				status: false,
				message: "orderId, items and reason are required",
			});
		}

		if (!mongoose.Types.ObjectId.isValid(orderId)) {
			return res.status(400).json({
				status: false,
				message: "Invalid order id",
			});
		}

		if (!ALLOWED_REASONS.includes(reason)) {
			return res.status(400).json({
				status: false,
				message: "Invalid return reason",
			});
		}

		const order = await Orders.findById(orderId);

		if (!order) {
			return res.status(404).json({
				status: false,
				message: "Order not found",
			});
		}

		const loggedInUserId = req.user?._id || req.user?.id;
		if (loggedInUserId && String(order.userid) !== String(loggedInUserId)) {
			return res.status(403).json({
				status: false,
				message: "You cannot return this order",
			});
		}

		if (String(order.deliveryStatus).toLowerCase() !== "delivered") {
			return res.status(400).json({
				status: false,
				message: "Only delivered orders can be returned",
			});
		}


		const deliveredAt = order.deliveredAt || order.deliveryDate;

		if (deliveredAt) {
			const daysSinceDelivery =
				(Date.now() - new Date(deliveredAt).getTime()) / (1000 * 60 * 60 * 24);

			if (daysSinceDelivery > RETURN_WINDOW_DAYS) {
				return res.status(400).json({
					status: false,
					message: `Return window of ${RETURN_WINDOW_DAYS} days has expired`,
				});
			}
		}


		const previousReturns = await Return.find({
			orderId: order._id,
			status: { $ne: "REJECTED" },
		}).lean();

		const alreadyReturned = {};

		previousReturns.forEach((ret) => {
			(ret.items || []).forEach((it) => {
				const key = lineKey(it.productId, it.size, it.shade);
				alreadyReturned[key] = (alreadyReturned[key] || 0) + it.quantity;
			});
		});


		const returnItems = [];
		const requestedInThisCall = {};

		for (const item of items) {
			const quantity = Number(item.quantity);

			if (!Number.isInteger(quantity) || quantity < 1) {
				return res.status(400).json({
					status: false,
					message: `Invalid quantity for ${item.productName || "product"}`,
				});
			}

			let orderedProduct = null;
			let orderedDetail = null;

			for (const p of order.product || []) {
				if (String(p.productid) !== String(item.productId)) continue;

				const detail = (p.productdetails || []).find(
					(d) =>
						(d.size || "") === (item.size || "") &&
						(d.shade || "") === (item.shade || "")
				);

				if (detail) {
					orderedProduct = p;
					orderedDetail = detail;
					break;
				}
			}

			if (!orderedProduct || !orderedDetail) {
				return res.status(400).json({
					status: false,
					message: `${item.productName || "Product"} was not found in this order`,
				});
			}

			const key = lineKey(item.productId, item.size, item.shade);

			const used =
				(alreadyReturned[key] || 0) + (requestedInThisCall[key] || 0);

			const available = orderedDetail.quantity - used;

			if (quantity > available) {
				return res.status(400).json({
					status: false,
					message:
						available > 0
							? `Only ${available} of ${orderedProduct.productname} can still be returned`
							: `${orderedProduct.productname} has already been requested for return`,
				});
			}

			requestedInThisCall[key] = (requestedInThisCall[key] || 0) + quantity;

			const unitPrice = Number(orderedDetail.price || 0);

			returnItems.push({
				productId: orderedProduct.productid,
				productName: orderedProduct.productname,
				variantId: orderedProduct.variantId || null,
				size: orderedDetail.size || "",
				shade: orderedDetail.shade || "",
				quantity,
				unitPrice,
				returnAmount: unitPrice * quantity,
			});
		}

		const createdReturn = await Return.create({
			returnId: generateReturnId(),
			orderId: order._id,
			orderNumber: order.orderId,
			userid: order.userid,
			items: returnItems,
			reason,
			description: String(description || "").trim(),

			eligibility: {
				eligible: true,
				reason: "Order delivered and within return window",
				checkedAt: new Date(),
			},

			status: "REQUESTED",

			timeline: [
				{
					status: "REQUESTED",
					message: "Return requested by customer",
					changedBy: null,
					changedAt: new Date(),
				},
			],
		});

		return res.status(201).json({
			status: true,
			message: "Return request submitted successfully",
			data: createdReturn,
		});
	} catch (error) {
		console.error("returnOrders error:", error);

		return res.status(500).json({
			status: false,
			message: error.message,
		});
	}
};
