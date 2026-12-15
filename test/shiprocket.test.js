const assert = require("node:assert/strict");
const { test } = require("node:test");
const { randomBytes } = require("node:crypto");
const mongoose = require("mongoose");
const Order = require("../models/Orders");
const Settings = require("../models/Settings");
const { createShiprocketShipment } = require("../services/shiprocket");

const uri = process.env.BEIGE_TEST_MONGO_URI;

test("Shiprocket shipment resumes AWB assignment after a provider failure", { skip: !uri }, async (t) => {
  await mongoose.connect(uri, { dbName: "test_shiprocket_" + randomBytes(8).toString("hex") });
  t.after(async () => {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
  await Settings.create({ shipping: { shiprocketEmail: "test@example.test", shiprocketPassword: "mock",
    pickupLocation: "Test depot" } });
  const actor = new mongoose.Types.ObjectId();
  const order = await Order.create({ orderId: "fixture", invoiceId: "fixture_invoice", orderdate: new Date(), amount: 250,
    shippingCharge: 50, userid: new mongoose.Types.ObjectId(), orderStatus: "PACKED", paymentStatus: "PAID",
    delivery_Address: { address: "Test address", pincode: "600001", city: "Chennai", state: "Tamil Nadu",
      name: "Customer", mobile: "9990001234", email: "customer@example.test" },
    product: [{ productid: new mongoose.Types.ObjectId(), productname: "Cleanser", sku: "TEST-1",
      productdetails: [{ price: 100, quantity: 2, total: 200 }] }],
  });
  const requests = [];
  let assign = false;
  const provider = async (url, options) => {
    const route = new URL(url).pathname.split("/external")[1];
    requests.push(route);
    const data = options.body ? JSON.parse(options.body) : {};
    let result;
    if (route === "/auth/login") result = { token: "mock-token" };
    if (route === "/orders/create/adhoc") {
      assert.equal(data.sub_total, 200);
      assert.equal(data.shipping_charges, 50);
      assert.equal(data.billing_pincode, 600001);
      result = { order_id: 500, shipment_id: 600 };
    }
    if (route === "/courier/assign/awb") {
      assert.equal(data.shipment_id, 600);
      result = assign ? { response: { data: { awb_code: "AB123", courier_name: "Test courier" } } } : {};
    }
    if (route === "/shipments/600") result = { data: {} };
    assert.ok(result);
    return { ok: true, json: async () => result };
  };
  const parcel = { length: 12, breadth: 10, height: 5, weight: 0.3 };
  await assert.rejects(createShiprocketShipment(order.id, parcel, actor, provider), { status: 502 });
  const pending = await Order.findById(order.id).lean();
  assert.equal(pending.shiprocketShipmentId, 600);
  assert.equal(pending.orderStatus, "PACKED");
  assert.equal(pending.shiprocketClaimedAt, undefined);

  assign = true;
  const shipped = await createShiprocketShipment(order.id, parcel, actor, provider);
  assert.equal(shipped.shipment.trackingNumber, "AB123");
  assert.equal(shipped.orderStatus, "SHIPPED");
  assert.equal(String(shipped.statusHistory.at(-1).changedBy), String(actor));
  assert.equal(requests.filter((route) => route === "/orders/create/adhoc").length, 1);
});
