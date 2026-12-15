const assert = require("node:assert/strict");
const { randomUUID, randomBytes } = require("node:crypto");
const { test } = require("node:test");
const mongoose = require("mongoose");
const User = require("../models/User");
const Orders = require("../models/Orders");
const Return = require("../models/ReturnModel");
const Product = require("../models/Product");
const Cart = require("../models/usercart");
const Entry = require("../models/StoreCreditEntry");
const Settings = require("../models/Settings");

const uri = process.env.BEIGE_TEST_REPLICA_URI;

test("store-credit refunds, checkout, and cancellation preserve balance and stock under retries", { skip: !uri }, async (t) => {
  process.env.RAZORPAY_KEY_ID = "rzp_test_fixture";
  process.env.RAZORPAY_KEY_SECRET = "not-a-live-credential";
  await mongoose.connect(uri, { dbName: "test_credit_" + randomBytes(8).toString("hex") });
  t.after(async () => {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
  const { issueReturnRefund } = require("../Controllers/AdminController/ReturnController");
  const { createOrder } = require("../Controllers/payment");
  const { cancelOrder } = require("../services/orderCancellation");
  const { getBalance } = require("../services/storeCredit");
  const user = await User.create({ email: "credit@example.test", password: "fixture", username: "Test Customer" });
  const adminId = new mongoose.Types.ObjectId();
  const product = await Product.create({ productname: "Cleanser", productType: "SKIN_CARE", quantity: 3,
    productStatus: 1, price: "50", slug: "cleanser" });
  const originalOrder = await Orders.create({ userid: user._id, orderId: "fixture_order", invoiceId: "fixture_invoice", amount: 100,
    paymentStatus: "PAID", orderStatus: "DELIVERED" });
  const returns = await Return.create(["fixture-return-1", "fixture-return-2"].map((returnId) => ({
    returnId, orderId: originalOrder._id, userid: user._id, status: "RECEIVED", reason: "DAMAGED_PRODUCT",
    items: [{ productId: product._id, productName: product.productname, quantity: 1, unitPrice: 60, returnAmount: 60 }],
  })));
  await Orders.init();
  await Entry.init();

  function response() {
    return { locals: { user_id: user._id }, code: 200, set() {}, status(code) { this.code = code; return this; },
      json(body) { this.body = body; return this; } };
  }
  async function refund(returnDoc) {
    const res = response();
    await issueReturnRefund({ admin: { _id: adminId }, params: { id: returnDoc.id },
      body: { refundType: "FULL", refundMethod: "STORE_CREDIT", reason: "Received damaged product", refundAmount: 60 } }, res);
    return res;
  }
  const [left, right] = await Promise.all(returns.map(refund));
  assert.deepEqual([left.code, right.code].sort(), [200, 409], JSON.stringify([left.body, right.body]));
  assert.equal(await Entry.countDocuments({ type: "RETURN_REFUND" }), 1);
  const balance = async () => {
    const res = response();
    await getBalance({}, res, (error) => { throw error; });
    return res.body.balancePaise;
  };
  assert.equal(await balance(), 6000);
  await Cart.create({ userid: user._id, product: [{ productid: product._id, quantity: "1" }] });

  const checkoutId = randomUUID();
  const buy = async (id, pincode) => {
    const res = response();
    await createOrder({ body: { checkoutId: id, paymentMethod: "STORE_CREDIT", deliveryAddress: {
      name: user.username, mobile: "9990000000", address: "Test delivery address", pincode,
    } } }, res);
    return res;
  };
  const [one, two] = await Promise.all([buy(checkoutId), buy(checkoutId)]);
  assert.deepEqual([one.code, two.code].sort(), [200, 201], JSON.stringify([one.body, two.body]));
  const placedOrder = one.body.data.order;
  assert.equal(String(placedOrder._id), String(two.body.data.order._id));
  assert.equal(placedOrder.paymentMethod, "STORE_CREDIT");
  assert.equal(await balance(), 1000);
  assert.equal((await Product.findById(product._id)).quantity, 2);
  assert.equal((await Cart.findOne({ userid: user._id })).product.length, 0);

  const cart = await Cart.findOne({ userid: user._id });
  cart.product.push({ productid: product._id, quantity: "1" });
  await cart.save();
  const rejected = await buy(randomUUID());
  assert.equal(rejected.code, 409, JSON.stringify(rejected.body));
  assert.equal(await Entry.countDocuments({ type: "PURCHASE" }), 1);
  assert.equal((await Product.findById(product._id)).quantity, 2);
  assert.equal((await Cart.findOne({ userid: user._id })).product.length, 1);

  const cancelled = await cancelOrder({ orderId: placedOrder._id, customerId: user._id });
  assert.equal(cancelled.refund.status, "SUCCESS");
  assert.equal(await balance(), 6000);
  assert.equal(await Entry.countDocuments({ type: "ORDER_REFUND" }), 1);
  assert.equal((await Product.findById(product._id)).quantity, 3);

  await Settings.create({ settingsKey: "BEIGE", shipping: { freeShippingThreshold: 100, zones: [
    { zoneName: "Local test area", status: "ACTIVE", pincodes: "600001, 600002", shippingRate: 5 },
  ] } });
  const outsideZone = await buy(randomUUID(), "641001");
  assert.equal(outsideZone.code, 400);
  assert.equal(await balance(), 6000);
  const withShipping = await buy(randomUUID(), "600002");
  assert.equal(withShipping.code, 201, JSON.stringify(withShipping.body));
  assert.equal(withShipping.body.data.order.shippingCharge, 5);
  assert.equal(withShipping.body.data.order.delivery_Address.pincode, "600002");
  assert.equal(await balance(), 500);
});
