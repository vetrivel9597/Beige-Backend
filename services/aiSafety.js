// AI safety rules engine (spec module 13).
// Each rule is IF condition THEN actions, stored as JSON so admins can change behaviour without code.
// Rules run in priority order (array order). The AI can never override a rule: product-level actions
// remove products before the LLM sees the catalog and again before results are returned.
const crypto = require("node:crypto");
const Product = require("../models/Product");
const ProductAiTags = require("../models/ProductAiTags");
const Ingredients = require("../models/ProductIngredients");
const AISafetyRules = require("../models/AISafetyRules");
const { hasCatalogStock, loadCatalogVariants } = require("./catalogVariants");

const normalizeSafetyTerm = (value) =>
  String(value ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[_-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
const safetyQuestions = {
  pregnancy: "Are you pregnant or breastfeeding?",
  sensitivity: "How often do products cause stinging or irritation?",
  allergy: "Any known ingredient allergies?",
};

// Condition fields (SAF-04). "key" is required for answer and concern fields.
const fields = {
  "flag.pregnant": { kind: "boolean", label: "Pregnant or breastfeeding" },
  "flag.sensitive": { kind: "boolean", label: "Sensitive skin" },
  "flag.allergies": { kind: "list", label: "Allergies" },
  age_range: { kind: "text", label: "Age range" },
  skin_type: { kind: "text", label: "Skin type" },
  referral: {
    kind: "boolean",
    label: "Any concern above its dermatologist threshold",
  },
  concern: { kind: "number", label: "Concern score", keyed: true },
  answer: { kind: "text", label: "Question answer", keyed: true },
  "product.tags": { kind: "list", label: "Product tags", product: true },
  "product.ingredients": {
    kind: "list",
    label: "Product ingredients",
    product: true,
  },
  "recommendation.tags": {
    kind: "list",
    label: "Tags of other recommended products",
    list: true,
  },
};
const operators = ["equals", "not_equals", "contains", "gt", "lt", "in"];
// Product actions remove products; list actions run on the final recommendation (SAF-06).
const productActions = ["exclude_tag", "exclude_ingredient", "allow_only_tag"];
const listActions = ["keep_one", "note", "warning", "derm_banner"];
const actionTypes = [...productActions, ...listActions];
const modules = ["skin", "look", "both"];

const bad = (message) => Object.assign(new Error(message), { status: 400 });
const clause = (field, operator, value, key) => ({
  field,
  ...(key ? { key } : {}),
  operator,
  value,
});
const all = (...clauses) => ({
  logic: "all",
  groups: [{ logic: "all", clauses }],
});

// Default rules from spec 13.5. Pregnancy and allergy are locked core rules (SAF-14).
const defaultRules = () => [
  {
    id: "core-pregnancy",
    name: "Pregnancy",
    module: "both",
    locked: true,
    active: true,
    condition: all(clause("flag.pregnant", "equals", true)),
    actions: [
      {
        type: "exclude_tag",
        values: [
          "pregnancy unsafe",
          "retinoid",
          "high dose salicylic acid",
          "hydroquinone",
        ],
      },
      {
        type: "exclude_ingredient",
        values: ["retinol", "retinoid", "retinal", "tretinoin", "hydroquinone"],
      },
    ],
    customerMessage:
      "Retinoid-free options were chosen because you're pregnant or breastfeeding.",
  },
  {
    id: "core-allergy",
    name: "Allergy",
    module: "both",
    locked: true,
    active: true,
    condition: { logic: "all", groups: [] },
    actions: [{ type: "exclude_ingredient", values: [], fromAllergies: true }],
    customerMessage:
      "Products containing ingredients you're allergic to were removed.",
  },
  {
    id: "default-sensitive",
    name: "Sensitive skin",
    module: "skin",
    locked: false,
    active: true,
    condition: all(clause("flag.sensitive", "equals", true)),
    actions: [
      { type: "exclude_tag", values: ["not for sensitive skin"] },
      { type: "allow_only_tag", values: ["fragrance free"] },
      {
        type: "note",
        values: [
          "patch test needed",
          "retinoid",
          "aha",
          "bha",
          "strong exfoliant",
          "active",
        ],
        text: "Patch test on a small area for 24 hours before first use.",
      },
    ],
    customerMessage: "Fragrance-free options were chosen for sensitive skin.",
  },
  {
    id: "default-double-exfoliant",
    name: "No double exfoliants",
    module: "skin",
    locked: false,
    active: true,
    condition: { logic: "all", groups: [] },
    actions: [{ type: "keep_one", values: ["strong exfoliant"] }],
    customerMessage: "",
  },
  {
    id: "default-retinoid-acid",
    name: "Retinoid + acid clash",
    module: "skin",
    locked: false,
    active: true,
    condition: {
      logic: "all",
      groups: [
        {
          logic: "all",
          clauses: [clause("recommendation.tags", "contains", "retinoid")],
        },
        {
          logic: "any",
          clauses: [
            clause("recommendation.tags", "contains", "aha"),
            clause("recommendation.tags", "contains", "bha"),
          ],
        },
      ],
    },
    actions: [
      {
        type: "note",
        values: ["aha", "bha"],
        text: "Use on alternate nights from your retinoid, not in the same PM routine.",
      },
    ],
    customerMessage: "",
  },
  {
    id: "default-severe-concern",
    name: "Severe concern",
    module: "skin",
    locked: false,
    active: true,
    condition: all(clause("referral", "equals", true)),
    actions: [{ type: "derm_banner", values: [] }],
    customerMessage: "",
  },
  {
    id: "default-teen",
    name: "Teen user",
    module: "skin",
    locked: false,
    active: true,
    condition: all(clause("age_range", "equals", "Under 18")),
    actions: [{ type: "exclude_tag", values: ["retinoid", "strong peel"] }],
    customerMessage: "Gentler options were chosen for your age range.",
  },
];

// Legacy (v1) rules were flat { module, condition: ALWAYS|PREGNANCY|SENSITIVITY, target, term, enabled }.
function migrateLegacyRule(rule, index) {
  const condition =
    rule.condition === "PREGNANCY"
      ? all(clause("flag.pregnant", "equals", true))
      : rule.condition === "SENSITIVITY"
        ? all(clause("flag.sensitive", "equals", true))
        : { logic: "all", groups: [] };
  return {
    id: "legacy-" + index,
    name: `${rule.target === "INGREDIENT" ? "Ingredient" : "Tag"}: ${rule.term}`,
    module: rule.module || "skin",
    locked: false,
    active: rule.enabled !== false,
    condition,
    actions: [
      {
        type:
          rule.target === "INGREDIENT" ? "exclude_ingredient" : "exclude_tag",
        values: [rule.term],
      },
    ],
    customerMessage: "",
  };
}

async function loadRuleSet() {
  const record = await AISafetyRules.findById("recommendations").lean();
  if (!record) return { rules: defaultRules(), revision: 0, record: null };
  if (record.version === 2)
    return { rules: record.rules || [], revision: record.revision, record };
  return {
    rules: [...defaultRules(), ...(record.rules || []).map(migrateLegacyRule)],
    revision: record.revision,
    record,
  };
}

function cleanText(value, max, required) {
  if (value === undefined || value === null) value = "";
  if (
    typeof value !== "string" ||
    value.length > max ||
    (required && !value.trim())
  )
    return null;
  return value.trim();
}

// SAF-05/SAF-08: validate a rule's JSON so the engine can read it without code changes.
function validateRule(input, existing) {
  if (!input || typeof input !== "object") throw bad("Enter a rule.");
  const name = cleanText(input.name, 120, true);
  if (name === null) throw bad("Give the rule a name of up to 120 characters.");
  if (!modules.includes(input.module))
    throw bad("Choose SkinAI, LookAI or both.");
  if (typeof input.active !== "boolean")
    throw bad("Choose whether the rule is active.");
  const customerMessage = cleanText(input.customerMessage, 300, false);
  if (customerMessage === null)
    throw bad("The customer message can have up to 300 characters.");

  const condition = input.condition || { logic: "all", groups: [] };
  if (
    !["all", "any"].includes(condition.logic) ||
    !Array.isArray(condition.groups) ||
    condition.groups.length > 10
  ) {
    throw bad("Use up to 10 condition groups combined with AND or OR.");
  }
  const groups = condition.groups.map((group) => {
    if (
      !group ||
      !["all", "any"].includes(group.logic) ||
      !Array.isArray(group.clauses) ||
      !group.clauses.length ||
      group.clauses.length > 10
    )
      throw bad("Each condition group needs 1 to 10 conditions.");
    return { logic: group.logic, clauses: group.clauses.map(validateClause) };
  });

  if (
    !Array.isArray(input.actions) ||
    !input.actions.length ||
    input.actions.length > 10
  )
    throw bad("Add 1 to 10 actions.");
  const actions = input.actions.map((action) => {
    if (!action || !actionTypes.includes(action.type))
      throw bad("Choose a valid action.");
    const values = Array.isArray(action.values)
      ? action.values.map(normalizeSafetyTerm).filter(Boolean)
      : null;
    if (
      !values ||
      values.length > 30 ||
      values.some((value) => value.length > 100)
    )
      throw bad("Each action can list up to 30 terms.");
    const fromAllergies =
      action.type === "exclude_ingredient" && action.fromAllergies === true;
    const text = cleanText(action.text, 300, false);
    if (text === null) throw bad("Action text can have up to 300 characters.");
    if (
      ["exclude_tag", "allow_only_tag", "keep_one"].includes(action.type) &&
      !values.length
    )
      throw bad("List at least one tag for this action.");
    if (
      action.type === "exclude_ingredient" &&
      !values.length &&
      !fromAllergies
    )
      throw bad("List an ingredient or use the customer's allergies.");
    if (["note", "warning"].includes(action.type) && !text)
      throw bad("Enter the text to show for this action.");
    return {
      type: action.type,
      values,
      ...(fromAllergies ? { fromAllergies } : {}),
      ...(text ? { text } : {}),
    };
  });
  return {
    id:
      existing?.id ||
      (typeof input.id === "string" && /^[\w-]{1,60}$/.test(input.id)
        ? input.id
        : crypto.randomUUID()),
    name,
    module: input.module,
    active: input.active,
    locked: existing ? Boolean(existing.locked) : false,
    condition: { logic: condition.logic, groups },
    actions,
    customerMessage,
  };
}

function validateClause(input) {
  const field = fields[input?.field];
  if (!field || !operators.includes(input.operator))
    throw bad("Choose a valid condition field and operator.");
  const key = field.keyed ? cleanText(input.key, 80, true) : undefined;
  if (key === null)
    throw bad("Choose the question or concern for this condition.");
  let value = input.value;
  if (field.kind === "boolean") {
    if (
      typeof value !== "boolean" ||
      !["equals", "not_equals"].includes(input.operator)
    )
      throw bad("Yes/no conditions use equals or not equals.");
  } else if (field.kind === "number") {
    value = typeof value === "string" && value.trim() ? Number(value) : value;
    if (
      !Number.isFinite(value) ||
      !["equals", "not_equals", "gt", "lt"].includes(input.operator)
    )
      throw bad("Score conditions need a number and a comparison.");
  } else if (input.operator === "in") {
    value = (Array.isArray(value) ? value : String(value ?? "").split(","))
      .map((entry) => String(entry).trim())
      .filter(Boolean);
    if (!value.length || value.length > 30)
      throw bad("Enter 1 to 30 values for 'is in list'.");
  } else {
    if (
      ["gt", "lt"].includes(input.operator) ||
      typeof value !== "string" ||
      !value.trim() ||
      value.length > 100
    ) {
      throw bad("Enter a text value for this condition.");
    }
    value = value.trim();
  }
  return {
    field: input.field,
    ...(key ? { key } : {}),
    operator: input.operator,
    value,
  };
}

function factValue(facts, { field, key }) {
  if (field === "concern") return facts.scores?.[key];
  if (field === "answer") return facts.answers?.[key];
  return facts[field];
}

function testClause(facts, item) {
  const actual = factValue(facts, item);
  if (actual === undefined || actual === null) return false;
  const { operator, value } = item;
  if (typeof actual === "boolean")
    return operator === "equals" ? actual === value : actual !== value;
  if (typeof actual === "number") {
    return (
      {
        equals: actual === value,
        not_equals: actual !== value,
        gt: actual > value,
        lt: actual < value,
      }[operator] ?? false
    );
  }
  const list = (Array.isArray(actual) ? actual : [actual]).map(
    normalizeSafetyTerm,
  );
  const wanted = (Array.isArray(value) ? value : [value]).map(
    normalizeSafetyTerm,
  );
  switch (operator) {
    case "equals":
      return list.some((entry) => entry === wanted[0]);
    case "not_equals":
      return !list.some((entry) => entry === wanted[0]);
    case "contains":
      return list.some((entry) => entry.includes(wanted[0]));
    case "in":
      return list.some((entry) => wanted.includes(entry));
    default:
      return false;
  }
}

function testCondition(facts, condition) {
  const groups = condition?.groups || [];
  if (!groups.length) return true;
  const results = groups.map(({ logic, clauses }) =>
    logic === "any"
      ? clauses.some((item) => testClause(facts, item))
      : clauses.every((item) => testClause(facts, item)),
  );
  return condition.logic === "any"
    ? results.some(Boolean)
    : results.every(Boolean);
}

// Customer facts from questionnaire answers, answer effects and (after analysis) result context.
function buildFacts(answers = [], preferences = {}, context = {}) {
  const byKey = {};
  for (const item of answers) {
    const key =
      item.key ||
      Object.entries(safetyQuestions).find(
        ([, text]) => text === item.question,
      )?.[0];
    if (key) byKey[key] = item.answer;
  }
  // const allergies = String(byKey.allergy || "")
  //   .split(/[,;\n]/)
  //   .map(normalizeSafetyTerm)
  //   .filter((value) => value && value !== "none");

  const noAllergyAnswers = [
  "no",
  "none",
  "no allergies",
  "no known allergies",
  "n/a",
  "na",
  "not applicable",
];

const allergies = String(byKey.allergy || "")
  .split(/[,;\n]/)
  .map(normalizeSafetyTerm)
  .filter(
    (value) =>
      value &&
      !noAllergyAnswers.includes(value)
  );

  allergies.push(
    ...(preferences.exclusions || []).map(normalizeSafetyTerm).filter(Boolean),
  );
  // Unknown or "prefer not to say" is treated conservatively.
  const pregnant =
    normalizeSafetyTerm(byKey.pregnancy) !== "no" ||
    Boolean(preferences.flags?.includes("pregnant"));
  const sensitive =
    normalizeSafetyTerm(byKey.sensitivity) !== "rarely" ||
    Boolean(preferences.flags?.includes("sensitive"));
  return {
    "flag.pregnant": pregnant,
    "flag.sensitive": sensitive,
    "flag.allergies": [...new Set(allergies)],
    age_range: byKey.age,
    skin_type: context.skinType || undefined,
    referral:
      context.referral === undefined ? undefined : Boolean(context.referral),
    scores: context.scores || {},
    answers: byKey,
  };
}

// Facts entered directly in the rule tester (SAF-09).
function factsFromProfile(profile = {}) {
  const allergies = (
    Array.isArray(profile.allergies)
      ? profile.allergies
      : String(profile.allergies || "").split(",")
  )
    .map(normalizeSafetyTerm)
    .filter((value) => value && value !== "none");
  const scores = {};
  for (const [key, value] of Object.entries(profile.scores || {})) {
    const number = Number(value);
    if (
      /^[\w-]{1,80}$/.test(key) &&
      value !== "" &&
      value !== null &&
      Number.isFinite(number)
    )
      scores[key] = number;
  }
  const answers = {};
  for (const [key, value] of Object.entries(profile.answers || {})) {
    if (
      /^[\w-]{1,80}$/.test(key) &&
      typeof value === "string" &&
      value.length <= 200
    )
      answers[key] = value;
  }
  return {
    "flag.pregnant": profile.pregnant === true,
    "flag.sensitive": profile.sensitive === true,
    "flag.allergies": allergies,
    age_range:
      typeof profile.ageRange === "string" && profile.ageRange
        ? profile.ageRange
        : undefined,
    skin_type:
      typeof profile.skinType === "string" && profile.skinType
        ? profile.skinType
        : undefined,
    referral: profile.referral === true,
    scores,
    answers,
  };
}

function productTags(tag, ingredientsDoc) {
  if (!tag) return [];
  const freeFrom = ingredientsDoc?.freeFrom || {};
  return [
    ...(tag.contraindications || []),
    ...(tag.safetyTags || []),
    tag.routineStep,
    ...(tag.skinTypes || []),
    ...(tag.concerns || []).map((item) => item?.name),
    tag.beauty?.productRole,
    tag.beauty?.finish,
    tag.beauty?.coverage,
    tag.priceBand,
    freeFrom.fragranceFree && "fragrance free",
    freeFrom.parabenFree && "paraben free",
    freeFrom.vegan && "vegan",
    freeFrom.crueltyFree && "cruelty free",
  ]
    .map(normalizeSafetyTerm)
    .filter(Boolean);
}

const matchesAny = (values, terms) =>
  terms.some((term) => values.some((value) => value.includes(term)));

// Product-level actions for one product. Returns exclusion reasons labelled with the rule name.
function productExclusions(rule, facts, tags, ingredients) {
  const reasons = [];
  for (const action of rule.actions) {
    if (action.type === "exclude_tag" && matchesAny(tags, action.values)) {
      reasons.push(
        `${rule.name}: tagged ${action.values.find((term) => tags.some((value) => value.includes(term)))}`,
      );
    } else if (
      action.type === "allow_only_tag" &&
      !matchesAny(tags, action.values)
    ) {
      reasons.push(`${rule.name}: not tagged ${action.values.join(" or ")}`);
    } else if (action.type === "exclude_ingredient") {
      const terms = [
        ...action.values,
        ...(action.fromAllergies ? facts["flag.allergies"] : []),
      ];
      if (!terms.length) continue;
      // A product with no ingredient list cannot be shown to be safe, so it is excluded.
      if (!ingredients.length)
        reasons.push(`${rule.name}: ingredient list missing`);
      else if (matchesAny(ingredients, terms)) {
        reasons.push(
          `${rule.name}: contains ${terms.find((term) => ingredients.some((value) => value.includes(term)))}`,
        );
      }
    }
  }
  return reasons;
}

const appliesTo = (rule, module) =>
  rule.active && (rule.module === module || rule.module === "both");

async function evaluateProducts(
  module,
  answers,
  draft,
  preferences = {},
  candidateIds,
  context = {},
) {
  const facts = preferences.facts || buildFacts(answers, preferences, context);
  const [tags, ruleSet] = await Promise.all([
    ProductAiTags.find({
      productType: module === "skin" ? "SKIN_CARE" : "BEAUTY",
      ...(candidateIds ? { productId: { $in: candidateIds } } : {}),
      ...(module === "look" && preferences.requireAI
        ? { includeInAIRecommendations: true }
        : {}),
      ...(module === "skin"
        ? {
            includeInAIRecommendations: true,
            "skinTypes.0": { $exists: true },
            "concerns.0": { $exists: true },
          }
        : {}),
    })
      .select(
        "productId contraindications safetyTags skinTypes concerns routineStep timeOfUse priceBand beauty",
      )
      .lean(),
    draft ? { rules: draft } : loadRuleSet(),
  ]);
  const rules = ruleSet.rules.filter((rule) => appliesTo(rule, module));
  const requireTags = module === "skin" || preferences.requireAI;
  const ids =
    (!requireTags && candidateIds) || tags.map(({ productId }) => productId);
  const [candidates, ingredients] = await Promise.all([
    Product.find({
      _id: { $in: ids },
      productStatus: 1,
      ...(module === "look" ? { productType: "BEAUTY" } : {}),
    })
      .select(
        "productname description pagelink productimages price final_price category subCategory size shade productStatus quantity variants ingredients keyActives",
      )
      .sort({ _id: 1 })
      .lean(),
    Ingredients.find({ productId: { $in: ids } })
      .select("productId ingredientList keyActives.name freeFrom")
      .lean(),
  ]);
  const variants = await loadCatalogVariants(candidates);
  const detailsById = new Map(
    ingredients.map((entry) => [String(entry.productId), entry]),
  );
  const tagsByProduct = new Map(
    tags.map((tag) => [String(tag.productId), tag]),
  );
  const eligible = [];
  const ingredientsByProduct = new Map();
  const safetyTagsByProduct = new Map();
  const excluded = [];
  const fired = new Map();
  for (const {
    ingredients: legacyIngredients,
    keyActives,
    variants: _variants,
    ...product
  } of candidates) {
    const productId = String(product._id);
    // Out-of-stock products never reach recommendations.
    if (!hasCatalogStock(product, variants.get(productId))) continue;
    const details = detailsById.get(productId);
    const names = [
      ...(details?.ingredientList || []),
      ...(details?.keyActives || []).map((item) => item?.name),
      ...(Array.isArray(legacyIngredients)
        ? legacyIngredients
        : [legacyIngredients]
      ).map((item) => item?.name || item),
      ...(Array.isArray(keyActives) ? keyActives : []).map(
        (item) => item?.name,
      ),
    ]
      .map(normalizeSafetyTerm)
      .filter(Boolean);
    const tagValues = productTags(tagsByProduct.get(productId), details);
    const productFacts = {
      ...facts,
      "product.tags": tagValues,
      "product.ingredients": names,
    };
    const reasons = [];
    const ruleIds = [];
    for (const rule of rules) {
      if (!rule.actions.some(({ type }) => productActions.includes(type)))
        continue;
      if (!testCondition(productFacts, rule.condition)) continue;
      const ruleReasons = productExclusions(rule, facts, tagValues, names);
      if (ruleReasons.length) {
        reasons.push(...ruleReasons);
        ruleIds.push(rule.id);
        fired.set(rule.id, {
          ruleId: rule.id,
          name: rule.name,
          message: rule.customerMessage || "",
        });
      }
    }
    ingredientsByProduct.set(productId, names);
    safetyTagsByProduct.set(productId, tagValues);
    if (reasons.length) {
      excluded.push({ productId, name: product.productname, reasons, ruleIds });
    } else eligible.push(product);
  }


  return {
    eligible,
    excluded,
    ingredientsByProduct,
    tagsByProduct,
    safetyTagsByProduct,
    facts,
    rules,
    fired: [...fired.values()],
  };
}

// List-level actions on the final, ranked recommendation (keep one, notes, warnings, dermatologist banner).
function applyListRules(
  products,
  { facts, rules, safetyTagsByProduct, fired = [] },
) {
  const firedMap = new Map(fired.map((entry) => [entry.ruleId, entry]));
  let kept = [...products];
  const removed = [];
  const notes = new Map();
  const warnings = [];
  let dermBanner = false;
  const tagsOf = (product) =>
    safetyTagsByProduct.get(String(product._id)) || [];
  for (const rule of rules) {
    const actions = rule.actions.filter(({ type }) =>
      listActions.includes(type),
    );
    if (!actions.length) continue;
    const listFacts = { ...facts, "recommendation.tags": kept.flatMap(tagsOf) };
    if (!testCondition(listFacts, rule.condition)) continue;
    let applied = false;
    for (const action of actions) {
      if (action.type === "keep_one") {
        const group = kept.filter((product) =>
          matchesAny(tagsOf(product), action.values),
        );
        if (group.length > 1) {
          const drop = new Set(
            group.slice(1).map((product) => String(product._id)),
          );
          removed.push(
            ...group
              .slice(1)
              .map((product) => ({
                productId: String(product._id),
                name: product.productname,
                reasons: [
                  `${rule.name}: only one ${action.values.join("/")} product kept`,
                ],
                ruleIds: [rule.id],
              })),
          );
          kept = kept.filter((product) => !drop.has(String(product._id)));
          applied = true;
        }
      } else if (action.type === "note") {
        for (const product of kept) {
          if (
            action.values.length &&
            !matchesAny(tagsOf(product), action.values)
          )
            continue;
          const id = String(product._id);
          notes.set(id, [...new Set([...(notes.get(id) || []), action.text])]);
          applied = true;
        }
      } else if (action.type === "warning") {
        warnings.push(action.text);
        applied = true;
      } else if (action.type === "derm_banner") {
        dermBanner = true;
        applied = true;
      }
    }
    if (applied)
      firedMap.set(rule.id, {
        ruleId: rule.id,
        name: rule.name,
        message: rule.customerMessage || "",
      });
  }
  const firedRules = [...firedMap.values()];
  return {
    products: kept.map((product) =>
      notes.has(String(product._id))
        ? { ...product, safetyNotes: notes.get(String(product._id)) }
        : product,
    ),
    removed,
    firedRules,
    dermBanner,
    warnings: [...new Set(warnings)],
    messages: [
      ...new Set(firedRules.map(({ message }) => message).filter(Boolean)),
    ],
  };
}

const evaluateSkincareProducts = (
  answers,
  draft,
  preferences,
  candidateIds,
  context,
) =>
  evaluateProducts("skin", answers, draft, preferences, candidateIds, context);
const evaluateLookProducts = (
  answers,
  draft,
  preferences,
  candidateIds,
  context,
) =>
  evaluateProducts("look", answers, draft, preferences, candidateIds, context);

module.exports = {
  evaluateSkincareProducts,
  evaluateLookProducts,
  applyListRules,
  normalizeSafetyTerm,
  safetyQuestions,
  loadRuleSet,
  defaultRules,
  validateRule,
  buildFacts,
  factsFromProfile,
  testCondition,
  fields,
  operators,
  actionTypes,
  productActions,
  listActions,
};
