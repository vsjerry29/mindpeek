export function entropy(probabilities = []) {
  const total = probabilities.reduce((sum, p) => sum + (p > 0 ? p : 0), 0);
  if (total <= 0) return 0;

  let result = 0;
  for (const probability of probabilities) {
    if (probability <= 0) continue;
    const p = probability / total;
    result -= p * Math.log2(p);
  }
  return result;
}

export function candidateEntropy(candidatePool) {
  const probs = candidatePool.getAll().map((c) => c.probability);
  if (candidatePool.includeUnknownHypothesis && candidatePool.unknownProbability > 0) {
    probs.push(candidatePool.unknownProbability);
  }
  return entropy(probs);
}

export function expectedEntropy(yesProbabilities, noProbabilities) {
  const yesMass = yesProbabilities.reduce((s, p) => s + (p > 0 ? p : 0), 0);
  const noMass = noProbabilities.reduce((s, p) => s + (p > 0 ? p : 0), 0);
  const total = yesMass + noMass;
  if (total <= 0) return 0;

  let result = 0;
  if (yesMass > 0) result += (yesMass / total) * entropy(yesProbabilities);
  if (noMass > 0) result += (noMass / total) * entropy(noProbabilities);
  return result;
}

export function informationGain(currentEntropy, futureEntropy) {
  return Math.max(0, currentEntropy - futureEntropy);
}
