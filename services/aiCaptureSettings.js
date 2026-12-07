const defaults = {
  minimumQuality: 0.55,
  angles: "front",
  minimumBrightness: 42,
  maximumBrightness: 225,
  minimumSharpness: 6,
  minimumFaceSize: 0.24,
  maximumFaceSize: 0.88,
  maximumAngle: 15,
  allowUpload: true,
  retakeLimit: 4,
  retakeMessage: "Try again in even lighting with your face clearly visible.",
};

function validateCaptureSettings(input) {
  const { minimumQuality, angles, minimumBrightness, maximumBrightness, minimumSharpness,
    minimumFaceSize, maximumFaceSize, maximumAngle, allowUpload, retakeLimit, retakeMessage } = input || {};
  const between = (value, low, high) => Number.isFinite(value) && value >= low && value <= high;
  if (!between(minimumQuality, 0, 1) || !["front", "three"].includes(angles) ||
      !between(minimumBrightness, 0, 255) || !between(maximumBrightness, 0, 255) || minimumBrightness >= maximumBrightness ||
      !between(minimumSharpness, 0, 300) || !between(minimumFaceSize, 0.05, 1) || !between(maximumFaceSize, 0.05, 1) ||
      minimumFaceSize >= maximumFaceSize || !between(maximumAngle, 5, 30) || typeof allowUpload !== "boolean" ||
      !Number.isInteger(retakeLimit) || retakeLimit < 1 || retakeLimit > 20 || typeof retakeMessage !== "string" ||
      !retakeMessage.trim() || retakeMessage.length > 400) return null;
  return { minimumQuality, angles, minimumBrightness, maximumBrightness, minimumSharpness,
    minimumFaceSize, maximumFaceSize, maximumAngle, allowUpload, retakeLimit, retakeMessage: retakeMessage.trim() };
}

module.exports = { defaults, validateCaptureSettings };
