const defaults = {
  monthlyScans: null, monthlyBudgetPaise: null, estimatedPaisePerScan: 0, pauseOnLimit: false, alertEmail: "",
};
const monthFormat = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", timeZone: "Asia/Kolkata" });

function currentMonth(date = new Date()) {
  const parts = Object.fromEntries(monthFormat.formatToParts(date).map(({ type, value }) => [type, value]));
  return parts.year + "-" + parts.month;
}

function validateUsageSettings(input) {
  const { monthlyScans, monthlyBudgetPaise, estimatedPaisePerScan, pauseOnLimit, alertEmail } = input || {};
  const quota = (value) => value === null || (Number.isSafeInteger(value) && value >= 1 && value <= 100000000);
  const email = typeof alertEmail === "string" ? alertEmail.trim() : null;
  if (!quota(monthlyScans) || !quota(monthlyBudgetPaise) || !Number.isSafeInteger(estimatedPaisePerScan) ||
      estimatedPaisePerScan < 0 || estimatedPaisePerScan > 10000000 || typeof pauseOnLimit !== "boolean" ||
      email === null || email.length > 254 || (email && !/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(email)) ||
      ((monthlyScans !== null || monthlyBudgetPaise !== null) && !email) ||
      (monthlyBudgetPaise !== null && estimatedPaisePerScan === 0)) return null;
  return { monthlyScans, monthlyBudgetPaise, estimatedPaisePerScan, pauseOnLimit, alertEmail: email };
}

module.exports = { defaults, currentMonth, validateUsageSettings };
