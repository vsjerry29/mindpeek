import { candidateEntropy, entropy } from "./entropy.js";
import { DEFAULT_RELIABILITY, getLikelihood, getTruthValue } from "./probability.js";
import { getAvailableQuestions, getQuestionAnswerability } from "./questionGraph.js";

function rankFollowups(candidates, attributes) {
  return attributes.map((attribute) => {
    let yes = 0;
    let no = 0;
    for (const { entity, probability } of candidates) {
      const truth = getTruthValue(entity, attribute);
      if (truth === true) yes += probability;
      else if (truth === false) no += probability;
    }
    return { attribute, score: Math.min(yes, no) * getQuestionAnswerability(attribute) };
  })
    .sort((a, b) => b.score - a.score)
    .slice(0, 5)
    .map(({ attribute }) => attribute);
}

function computeSplitDistribution(
  candidates,
  unknownProbability,
  unknownPriorIncluded,
  attribute,
  reliability
) {
  if (candidates.length === 0) {
    return {
      expectedEntropy: 0,
      yesProb: 0.5,
      noProb: 0.5,
      yesNormalized: [],
      noNormalized: [],
    };
  }

  let pYes = 0;
  let pNo = 0;
  const yesWeights = [];
  const noWeights = [];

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
    const py = c.probability * lYes / (lYes + lNo);
    const pn = c.probability - py;
    pYes += py;
    pNo += pn;
    yesWeights.push(py);
    noWeights.push(pn);
  }

  let uYes = 0;
  let uNo = 0;
  if (unknownPriorIncluded && unknownProbability > 0) {
    uYes = unknownProbability * 0.5;
    uNo = unknownProbability * 0.5;
    pYes += uYes;
    pNo += uNo;
  }

  const totalMass = pYes + pNo;
  if (totalMass <= 0) {
    return {
      expectedEntropy: 0,
      yesProb: 0.5,
      noProb: 0.5,
      yesNormalized: [],
      noNormalized: [],
    };
  }

  const yesAll = uYes > 0 ? [...yesWeights, uYes] : yesWeights;
  const noAll = uNo > 0 ? [...noWeights, uNo] : noWeights;

  const normYes = pYes / totalMass;
  const normNo = pNo / totalMass;
  const hYes = entropy(yesAll);
  const hNo = entropy(noAll);
  const futureEntropy = normYes * hYes + normNo * hNo;

  const yesNormalized = candidates.map((c, idx) => ({
    entity: c.entity,
    probability: pYes > 0 ? yesWeights[idx] / pYes : 0,
  }));
  const noNormalized = candidates.map((c, idx) => ({
    entity: c.entity,
    probability: pNo > 0 ? noWeights[idx] / pNo : 0,
  }));

  return {
    expectedEntropy: futureEntropy,
    yesProb: normYes,
    noProb: normNo,
    yesUnknownProb: pYes > 0 ? uYes / pYes : 0,
    noUnknownProb: pNo > 0 ? uNo / pNo : 0,
    yesNormalized,
    noNormalized,
  };
}

function estimateFollowupGain({
  branchCandidates,
  branchUnknownProb,
  unknownPriorIncluded,
  followupAttributes,
  reliability,
  depthRemaining,
}) {
  if (
    depthRemaining <= 0 ||
    branchCandidates.length <= 1 ||
    followupAttributes.length === 0
  ) {
    return 0;
  }

  // Keep only top probability mass slice so depth-2/3 lookahead stays strictly < 5ms
  const focused = [...branchCandidates]
    .sort((a, b) => b.probability - a.probability)
    .slice(0, 24);
  const focusedMass = focused.reduce((s, c) => s + c.probability, 0) + branchUnknownProb;
  if (focusedMass <= 0) return 0;

  const normFocused = focused.map((c) => ({
    entity: c.entity,
    probability: c.probability / focusedMass,
  }));
  const normUnknown = branchUnknownProb / focusedMass;

  const currentH = entropy(
    normUnknown > 0
      ? [...normFocused.map((c) => c.probability), normUnknown]
      : normFocused.map((c) => c.probability)
  );

  let bestGain = 0;
  for (const attr of rankFollowups(normFocused, followupAttributes)) {
    const split = computeSplitDistribution(
      normFocused,
      normUnknown,
      unknownPriorIncluded && normUnknown > 0,
      attr,
      reliability
    );
    const immediateGain = Math.max(0, currentH - split.expectedEntropy);
    let branchTotalGain = immediateGain;

    if (depthRemaining > 1 && focused.length <= 10) {
      const remainingAttrs = followupAttributes.filter((a) => a !== attr);
      const yGain =
        split.yesProb > 0.08
          ? estimateFollowupGain({
              branchCandidates: split.yesNormalized,
              branchUnknownProb: split.yesUnknownProb,
              unknownPriorIncluded,
              followupAttributes: remainingAttrs,
              reliability,
              depthRemaining: depthRemaining - 1,
            })
          : 0;
      const nGain =
        split.noProb > 0.08
          ? estimateFollowupGain({
              branchCandidates: split.noNormalized,
              branchUnknownProb: split.noUnknownProb,
              unknownPriorIncluded,
              followupAttributes: remainingAttrs,
              reliability,
              depthRemaining: depthRemaining - 1,
            })
          : 0;
      branchTotalGain = Math.max(
        immediateGain,
        immediateGain + split.yesProb * yGain + split.noProb * nGain
      );
    }

    if (branchTotalGain > bestGain) {
      bestGain = branchTotalGain;
    }
  }

  // The conditional gain of a shortlist can only be realized on its mass.
  return focusedMass * bestGain;
}

export function evaluateQuestionInformationGain(
  candidatePool,
  attribute,
  {
    reliability = DEFAULT_RELIABILITY,
    customExtractor = null,
    lookaheadDepth = 1,
    allAttributes = null,
    knownAttributes = null,
    category = "anything",
  } = {}
) {
  const candidates = candidatePool.getAll();
  const currentEntropy = candidateEntropy(candidatePool);

  if (candidates.length === 0) {
    return {
      attribute,
      informationGain: 0,
      lookaheadGain: 0,
      expectedEntropy: currentEntropy,
      knownMass: 0,
      yesProb: 0.5,
      noProb: 0.5,
    };
  }

  let workingCandidates = candidates;
  if (customExtractor) {
    workingCandidates = candidates.map(c => {
      const value = customExtractor(c.entity);
      if (value === c.entity.attributes?.[attribute]) return c;
      return { ...c, entity: {
        ...c.entity,
        attributes: { ...c.entity.attributes, [attribute]: value },
      } };
    });
  }

  let knownMass = 0;
  for (const c of workingCandidates) {
    if (getTruthValue(c.entity, attribute) !== "unknown") {
      knownMass += c.probability;
    }
  }

  if (knownMass === 0) {
    return { attribute, informationGain: 0, lookaheadGain: 0, expectedEntropy: currentEntropy,
      knownMass, yesProb: 0.5, noProb: 0.5 };
  }
  // I(entity; answer) = H(answer) - E[H(answer | entity)]. No branch
  // arrays are necessary until a question reaches the lookahead shortlist.
  if (lookaheadDepth < 2 || customExtractor) {
    const unknown = candidatePool.includeUnknownHypothesis ? candidatePool.unknownProbability : 0;
    let yesProb = unknown * 0.5;
    let conditional = unknown;
    for (const { entity, probability } of workingCandidates) {
      if (getTruthValue(entity, attribute) === "unknown") {
        yesProb += probability * 0.5;
        conditional += probability;
        continue;
      }
      const y = getLikelihood({ entity, attribute, answer: "YES", reliability });
      const n = getLikelihood({ entity, attribute, answer: "NO", reliability });
      const p = y / (y + n);
      yesProb += probability * p;
      conditional -= probability * (p * Math.log2(p) + (1 - p) * Math.log2(1 - p));
    }
    const gain = Math.max(0, entropy([yesProb, 1 - yesProb]) - conditional);
    return { attribute, informationGain: gain, lookaheadGain: gain,
      expectedEntropy: currentEntropy - gain, knownMass, yesProb, noProb: 1 - yesProb };
  }
  const split = computeSplitDistribution(
    workingCandidates,
    candidatePool.unknownProbability,
    candidatePool.includeUnknownHypothesis,
    attribute,
    reliability
  );

  const depth1Gain = Math.max(0, currentEntropy - split.expectedEntropy);
  let lookaheadGain = depth1Gain;

  if (
    lookaheadDepth >= 2 &&
    depth1Gain > 0.005 &&
    !customExtractor &&
    workingCandidates.length >= 2 &&
    Array.isArray(allAttributes) &&
    allAttributes.length > 1
  ) {
    const baseKnown = knownAttributes || {};
    const yesKnown = { ...baseKnown, [attribute]: "YES" };
    const noKnown = { ...baseKnown, [attribute]: "NO" };

    const yesFollowups = getAvailableQuestions(allAttributes, yesKnown, category).filter(
      (a) => a !== attribute
    );
    const noFollowups = getAvailableQuestions(allAttributes, noKnown, category).filter(
      (a) => a !== attribute
    );

    const depthLeft = workingCandidates.length <= 10 && lookaheadDepth >= 3 ? 2 : 1;
    const yesNext = estimateFollowupGain({
      branchCandidates: split.yesNormalized,
      branchUnknownProb: split.yesUnknownProb,
      unknownPriorIncluded: candidatePool.includeUnknownHypothesis,
      followupAttributes: yesFollowups,
      reliability,
      depthRemaining: depthLeft,
    });
    const noNext = estimateFollowupGain({
      branchCandidates: split.noNormalized,
      branchUnknownProb: split.noUnknownProb,
      unknownPriorIncluded: candidatePool.includeUnknownHypothesis,
      followupAttributes: noFollowups,
      reliability,
      depthRemaining: depthLeft,
    });

    const multiStepGain = depth1Gain + split.yesProb * yesNext + split.noProb * noNext;
    // Value a balanced two-step path slightly above pure greedy dead-end splits
    lookaheadGain = Math.max(depth1Gain, depth1Gain * 0.55 + multiStepGain * 0.45);
  }

  return {
    attribute,
    informationGain: depth1Gain,
    lookaheadGain,
    expectedEntropy: split.expectedEntropy,
    knownMass,
    yesProb: split.yesProb,
    noProb: split.noProb,
  };
}

export function selectBestQuestion(candidatePool, attributes = [], options = {}) {
  const rankedDepth1 = [];
  for (const attribute of attributes) {
    rankedDepth1.push(
      evaluateQuestionInformationGain(candidatePool, attribute, {
        ...options,
        lookaheadDepth: 1,
      })
    );
  }

  if ((options.lookaheadDepth ?? 1) >= 2 && rankedDepth1.length > 1) {
    // Simulate only the strongest first questions. Their answers can unlock new follow-ups.
    const shortlist = [...rankedDepth1]
      .sort((a, b) => b.informationGain - a.informationGain)
      .slice(0, 6)
      .map((item) => item.attribute);

    const results = rankedDepth1.map((item) => {
      if (!shortlist.includes(item.attribute)) {
        return item;
      }
      return evaluateQuestionInformationGain(candidatePool, item.attribute, {
        ...options,
        allAttributes: options.followupAttributes || attributes,
      });
    });

    results.sort((a, b) => b.lookaheadGain - a.lookaheadGain);
    return results;
  }

  rankedDepth1.sort((a, b) => b.informationGain - a.informationGain);
  return rankedDepth1;
}
