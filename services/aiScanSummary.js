// Small, image-free summary saved with every scan (opted in or not) so scan logs and
// AI metrics can show top concerns, confidence, skin tone group and device (LOG-01/02/04/22).
const confidenceValues = { low: 0.3, medium: 0.6, high: 0.9 };

function summarizeResult(mode, result) {
  if (mode === "skin") {
    const concerns = result?.skinAnalysis?.visibleConcerns || [];
    const scores = concerns.map(({ confidenceScore, confidence }) =>
      Number.isFinite(confidenceScore) ? confidenceScore : confidenceValues[confidence]).filter(Number.isFinite);
    return {
      topConcerns: concerns.map(({ key }) => key).filter(Boolean).slice(0, 3),
      averageConfidence: scores.length ? Math.round(1000 * scores.reduce((sum, value) => sum + value, 0) / scores.length) / 1000 : null,
      skinType: result?.skinAnalysis?.skinTypeKey || null,
      monk: result?.skinAnalysis?.tone?.monk ?? null,
    };
  }
  const monk = Number(result?.monk);
  return {
    topConcerns: [],
    averageConfidence: null,
    monk: Number.isInteger(monk) && monk >= 1 && monk <= 10 ? monk : null,
    undertone: typeof result?.undertone === "string" ? result.undertone.slice(0, 20) : null,
  };
}

// Browser and device family only; the full user agent is not kept.
function describeClient(userAgent = "") {
  const ua = String(userAgent).slice(0, 400);
  const browser = /Edg\//.test(ua) ? "Edge" : /SamsungBrowser/.test(ua) ? "Samsung Internet" : /OPR\//.test(ua) ? "Opera"
    : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "Other";
  const os = /Android/.test(ua) ? "Android" : /iPhone|iPad|iPod/.test(ua) ? "iOS" : /Windows/.test(ua) ? "Windows"
    : /Mac OS X/.test(ua) ? "macOS" : /Linux/.test(ua) ? "Linux" : "Other";
  const device = /iPad|Tablet/.test(ua) ? "Tablet" : /Mobi|Android|iPhone/.test(ua) ? "Mobile" : "Desktop";
  return { browser, os, device };
}

const monkGroup = (monk) => !monk ? "Unknown" : monk <= 3 ? "Monk 1–3" : monk <= 6 ? "Monk 4–6" : "Monk 7–10";

module.exports = { summarizeResult, describeClient, monkGroup };
