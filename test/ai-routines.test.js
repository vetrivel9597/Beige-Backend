const assert = require("node:assert/strict");
const { test } = require("node:test");
const { validateTemplates, buildMatchingRoutines } = require("../services/aiRoutines");

const skinTypes = [{ key: "oily" }];
const concerns = [{ key: "uneven_tone" }, { key: "fine_lines" }];
const steps = (count, role = "cleanser") => Array.from({ length: count }, () => ({ role, period: "AM", required: true, count: 1 }));
const template = (values) => ({ key: "daily", name: "Daily", size: "basic", steps: steps(3), ...values });
const validate = (values, saved) => validateTemplates([template(values)], skinTypes, concerns, saved)[0];

test("each routine size accepts only its own step counts", () => {
  for (const [size, least, most] of [["basic", 3, 5], ["complete", 5, 5], ["standard", 6, 9], ["advanced", 6, 12]]) {
    for (const count of [least, most]) assert.equal(validate({ size, steps: steps(count) }).steps.length, count);
    for (const count of [least - 1, most + 1]) assert.throws(() => validate({ size, steps: steps(count) }), { status: 400 });
  }
  assert.throws(() => validate({ size: "huge" }), { status: 400 });
});

test("the server decides which templates are defaults", () => {
  assert.equal(validate({ isDefault: false }).isDefault, true);
  assert.equal(validate({ isDefault: true, skinType: "oily" }).isDefault, false);
});

test("extra step types are allowed and unknown ones are not", () => {
  for (const role of ["eye_cream", "face_oil", "exfoliator", "makeup_remover"]) validate({ steps: steps(3, role) });
  assert.throws(() => validate({ steps: steps(3, "perfume") }), { status: 400 });
});

test("a concern must be in the library or already in a saved template", () => {
  assert.throws(() => validate({ concern: "acne" }), { status: 400 });
  assert.equal(validate({ concern: "acne" }, ["acne"]).concern, "acne");
});

test("two names for one concern cannot compete for the same size", () => {
  assert.throws(() => validateTemplates([template({ concern: "aging" }), template({ key: "other", concern: "fine_lines" })],
    skinTypes, concerns, ["aging"]), { status: 400 });
});

test("customers get the standard routine for their concern, under either name", () => {
  const templates = [template({}), template({ key: "standard", size: "standard" }),
    template({ key: "glow", size: "standard", concern: "dullness" }), template({ key: "age", size: "standard", concern: "aging" })];
  const keys = (concern) => buildMatchingRoutines(templates, { skinType: "oily", concern }, { eligible: [], tagsByProduct: new Map() })
    .map(({ key }) => key);
  assert.deepEqual(keys("uneven_tone"), ["daily", "glow"]);
  assert.deepEqual(keys("fine_lines"), ["daily", "age"]);
  assert.deepEqual(keys("redness"), ["daily", "standard"]);
  assert.deepEqual(keys(undefined), ["daily", "standard"]);
});
