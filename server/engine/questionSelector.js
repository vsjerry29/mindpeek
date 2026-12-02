import { candidateEntropy, entropy } from "./entropy.js";
import { DEFAULT_RELIABILITY, getLikelihood, getTruthValue } from "./probability.js";

function computeSplitEntropy(candidates, unknownProbability, unknownPriorIncluded, attribute, reliability) {
  if (candidates.length === 0) {
    return {
      expectedEntropy: 0,
      informationGain: 0,
      yesProb: 0,
      noProb: 0,
    };
  }

  // Exact Bayesian expected entropy: P(Y) * H(post | Y) + P(N) * H(post | N)
  // Candidates whose attribute is unknown receive likelihood 0.50 under both Y and N,
  // so uninformative/missing attributes naturally yield near-zero information gain!
  let pYes = 0;
  let pNo = 0;

  const yesUnnorm = [];
  const noUnnorm = [];

  for (const c of candidates) {
    const lYes = getLikelihood({
      entity: c.entity,
      attribute,
      answer: "YES",
      reliability,
    });
    const lNo = getLikelihood({
      entity: c.entity,
      attribute,
      answer: "NO",
      reliability,
    });
    const py = c.probability * lYes;
    const pn = c.probability * lNo;
    pYes += py;
    pNo += pn;
    yesUnnorm.push(py);
    noUnnorm.push(pn);
  }

  if (unknownPriorIncluded && unknownProbability > 0) {
    const uy = unknownProbability * 0.5;
    const un = unknownProbability * 0.5;
    pYes += uy;
    pNo += un;
    yesUnnorm.push(uy);
    noUnnorm.push(un);
  }

  const totalMass = pYes + pNo;
  if (totalMass <= 0) {
    return { expectedEntropy: 0, informationGain: 0, yesProb: 0.5, noProb: 0.5 };
  }

  const normYes = pYes / totalMass;
  const normNo = pNo / totalMass;

  const hYes = entropy(yesUnnorm);
  const hNo = entropy(noUnnorm);
  const futureEntropy = normYes * hYes + normNo * hNo;

  return {
    expectedEntropy: futureEntropy,
    yesProb: normYes,
    noProb: normNo,
  };
}

export function evaluateQuestionInformationGain(
  candidatePool,
  attribute,
  { reliability = DEFAULT_RELIABILITY, customExtractor = null } = {}
) {
  const candidates = candidatePool.getAll();
  const currentEntropy = candidateEntropy(candidatePool);

  if (candidates.length === 0) {
    return { attribute, informationGain: 0, expectedEntropy: currentEntropy, knownMass: 0 };
  }

  let knownMass = 0;
  if (customExtractor) {
    // Allow evaluating ephemeral question attributes dynamically without mutating entity objects
    const mapped = candidates.map((c) => ({
      ...c,
      entity: {
        ...c.entity,
        attributes: {
          ...c.entity.attributes,
          [attribute]: customExtractor(c.entity),
        },
      },
    }));
    for (const m of mapped) {
      if (getTruthValue(m.entity, attribute) !== "unknown") {
        knownMass += m.probability;
      }
    }
    const split = computeSplitEntropy(
      mapped,
      candidatePool.unknownProbability,
      candidatePool.includeUnknownHypothesis,
      attribute,
      reliability
    );
    return {
      attribute,
      informationGain: Math.max(0, currentEntropy - split.expectedEntropy),
      expectedEntropy: split.expectedEntropy,
      knownMass,
    };
  }

  for (const c of candidates) {
    if (getTruthValue(c.entity, attribute) !== "unknown") {
      knownMass += c.probability;
    }
  }

  const split = computeSplitEntropy(
    candidates,
    candidatePool.unknownProbability,
    candidatePool.includeUnknownHypothesis,
    attribute,
    reliability
  );

  return {
    attribute,
    informationGain: Math.max(0, currentEntropy - split.expectedEntropy),
    expectedEntropy: split.expectedEntropy,
    knownMass,
  };
}

export function selectBestQuestion(candidatePool, attributes = [], options = {}) {
  const results = [];
  for (const attribute of attributes) {
    results.push(evaluateQuestionInformationGain(candidatePool, attribute, options));
  }
  results.sort((a, b) => b.informationGain - a.informationGain);
  return results;
}
