// Hair notes come from the customer's own answers and routine text from fixed wording, so neither
// adds time to the photo analysis or can be invented by the model.
function hairFromAnswers(answers) {
  const hair = answers.filter(({ category }) => category === "Hair");
  const find = (pattern) => hair.find(({ question }) => pattern.test(question))?.answer.trim() || "";
  const known = (value) => /^(not sure|unsure)$/i.test(value) ? "" : value;
  const treated = find(/colou?red|chemical|treated/i);
  const scalp = known(find(/scalp/i));
  const lengths = known(find(/\b(lengths|ends)\b/i));
  const type = known(hair.find(({ question }) => /type|pattern|texture|describe/i.test(question) &&
    !/scalp|\b(lengths|ends)\b|treated/i.test(question))?.answer.trim() || "");
  const isTreated = /^yes/i.test(treated);
  const condition = [lengths, isTreated ? "coloured or treated" : ""].filter(Boolean).join(", ");
  const details = [scalp && `scalp: ${scalp.toLowerCase()}`, lengths && `lengths: ${lengths.toLowerCase()}`,
    isTreated && "coloured or chemically treated"].filter(Boolean);
  const routine = [];
  if (/oil|greas/i.test(scalp)) routine.push("Wash when your scalp feels oily, and keep conditioner on the lengths only.");
  else if (/flak|itch/i.test(scalp)) routine.push("Use a gentle shampoo, and see a professional if flaking or itching continues.");
  else if (/dry|tight/i.test(scalp)) routine.push("Choose a mild shampoo and avoid very hot water.");
  if (isTreated) routine.push("Use a conditioner or mask made for coloured or treated hair.");
  else if (/dry|frizz/i.test(lengths)) routine.push("Condition the lengths after every wash and limit heat styling.");
  if (hair.length && !routine.length) routine.push("Keep to a mild shampoo and condition the lengths after washing.");
  return {
    analysis: { hairType: type, scalpCondition: scalp, hairCondition: condition,
      summary: details.length ? `From your answers, ${details.join("; ")}.` : "" },
    routine: routine.slice(0, 2),
  };
}

function skinRoutineAdvice(observations) {
  const keys = new Set(observations.filter(({ confidence }) => confidence !== "low").map(({ key }) => key));
  const has = (...names) => names.some((name) => keys.has(name));
  return {
    morningRoutine: ["Cleanse gently, then apply a moisturiser that suits your skin type.",
      has("dark_spots", "pigmentation", "uneven_tone")
        ? "Finish with a broad-spectrum sunscreen, which helps stop dark marks deepening."
        : "Finish with a broad-spectrum sunscreen."],
    nightRoutine: ["Remove makeup and sunscreen, then cleanse.",
      has("dehydration") ? "Apply moisturiser while your skin is slightly damp." : "Finish with a moisturiser."],
    generalAdvice: ["Add one new product at a time so you can see how your skin responds.",
      has("acne", "redness") ? "Avoid scrubbing or picking at irritated areas." : "Give a new routine a few weeks before judging it."],
  };
}

module.exports = { hairFromAnswers, skinRoutineAdvice };
