// CIEDE2000 with standard unit weights, using the equations from Sharma, Wu and Dalal.
// https://www.hajim.rochester.edu/ece/sites/gsharma/ciede2000/
const radians = (degrees) => degrees * Math.PI / 180;
const hue = (a, b) => (Math.atan2(b, a) * 180 / Math.PI + 360) % 360;
const chromaRatio = (chroma) => chroma ** 7 / (chroma ** 7 + 25 ** 7);

function deltaE2000(first, second) {
  const chromaMean = (Math.hypot(first.a, first.b) + Math.hypot(second.a, second.b)) / 2;
  const scaleA = 1.5 - 0.5 * Math.sqrt(chromaRatio(chromaMean));
  const a1 = first.a * scaleA;
  const a2 = second.a * scaleA;
  const c1 = Math.hypot(a1, first.b);
  const c2 = Math.hypot(a2, second.b);
  const h1 = hue(a1, first.b);
  const h2 = hue(a2, second.b);
  const rawHueDifference = h2 - h1;
  const hueDifference = c1 * c2 === 0 ? 0
    : rawHueDifference > 180 ? rawHueDifference - 360
    : rawHueDifference < -180 ? rawHueDifference + 360
    : rawHueDifference;

  const lightnessMean = (first.l + second.l) / 2;
  const correctedChromaMean = (c1 + c2) / 2;
  const hueSum = h1 + h2;
  let hueMean = hueSum / 2;
  if (c1 * c2 === 0) hueMean = hueSum;
  else if (Math.abs(rawHueDifference) > 180) hueMean += hueSum < 360 ? 180 : -180;

  const hueWeight = 1 - 0.17 * Math.cos(radians(hueMean - 30))
    + 0.24 * Math.cos(radians(2 * hueMean))
    + 0.32 * Math.cos(radians(3 * hueMean + 6))
    - 0.20 * Math.cos(radians(4 * hueMean - 63));
  const lightnessSquared = (lightnessMean - 50) ** 2;
  const lightnessTerm = (second.l - first.l) / (1 + 0.015 * lightnessSquared / Math.sqrt(20 + lightnessSquared));
  const chromaTerm = (c2 - c1) / (1 + 0.045 * correctedChromaMean);
  const hueTerm = 2 * Math.sqrt(c1 * c2) * Math.sin(radians(hueDifference / 2))
    / (1 + 0.015 * correctedChromaMean * hueWeight);
  const rotation = -2 * Math.sqrt(chromaRatio(correctedChromaMean))
    * Math.sin(radians(60 * Math.exp(-(((hueMean - 275) / 25) ** 2))));
  return Math.sqrt(lightnessTerm ** 2 + chromaTerm ** 2 + hueTerm ** 2 + rotation * chromaTerm * hueTerm);
}

module.exports = { deltaE2000 };
