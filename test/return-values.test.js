const { test } = require("node:test");
const assert = require("node:assert/strict");
const { returnValues } = require("../services/returnValues");

test("refund entitlement excludes shipping, respects checkout discounts and allocates the final paise", () => {
  const lines = [
    { detail: { quantity: 2, price: 120, total: 200 } },
    { detail: { quantity: 1, price: 200, total: 100 } },
    { detail: { quantity: 1, price: 0, total: 0 } },
  ];
  assert.deepEqual(returnValues({ amount: 250.01, shippingCharge: 50 }, lines), [13334, 6667, 0]);
  assert.deepEqual(returnValues({ amount: 350, shippingCharge: 50 }, lines), [20000, 10000, 0]);
});
