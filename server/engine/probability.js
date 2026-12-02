export const DEFAULT_RELIABILITY = 0.9;

export const ANSWER_LIKELIHOOD = {
  YES: {
    true: 0.94,
    false: 0.04,
    unknown: 0.5,
  },
  PROBABLY_YES: {
    true: 0.8,
    false: 0.18,
    unknown: 0.5,
  },
  UNKNOWN: {
    true: 0.5,
    false: 0.5,
    unknown: 0.5,
  },
  PROBABLY_NO: {
    true: 0.18,
    false: 0.8,
    unknown: 0.5,
  },
  NO: {
    true: 0.04,
    false: 0.94,
    unknown: 0.5,
  },
};

export function normalizeAnswer(answer) {
  const value = String(answer || "")
    .toLowerCase()
    .trim();

  if (["yes", "y", "true"].includes(value)) return "YES";
  if (["probably", "probably_yes", "probably yes", "likely yes"].includes(value)) {
    return "PROBABLY_YES";
  }
  if (["maybe", "unknown", "don't know", "dont know", "unsure"].includes(value)) {
    return "UNKNOWN";
  }
  if (["probably not", "probably_no", "probably no", "likely no"].includes(value)) {
    return "PROBABLY_NO";
  }
  if (["no", "n", "false"].includes(value)) return "NO";

  return "UNKNOWN";
}

export function getTruthValue(entity, attribute) {
  const value = entity?.attributes?.[attribute];
  if (value === true) return true;
  if (value === false) return false;
  return "unknown";
}

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

export function getLikelihood({
  entity,
  attribute,
  answer,
  reliability = DEFAULT_RELIABILITY,
}) {
  const normalizedAnswer = normalizeAnswer(answer);
  const truth = getTruthValue(entity, attribute);
  const base = ANSWER_LIKELIHOOD[normalizedAnswer][truth];
  const r = clamp(Number(reliability ?? DEFAULT_RELIABILITY), 0, 1);

  return 0.5 + (base - 0.5) * r;
}

/**
 * Returns log-likelihood relative to a neutral 0.5 baseline so that
 * unknown candidate attributes contribute 0.0 (no false penalty),
 * matching attributes add positive log-evidence, and contradictions
 * subtract smoothly without numerical underflow.
 */
export function getLogLikelihoodDelta({
  entity,
  attribute,
  answer,
  reliability = DEFAULT_RELIABILITY,
}) {
  const normalizedAnswer = normalizeAnswer(answer);
  if (normalizedAnswer === "UNKNOWN") {
    return 0;
  }
  const likelihood = clamp(
    getLikelihood({ entity, attribute, answer: normalizedAnswer, reliability }),
    1e-9,
    1 - 1e-9
  );
  return Math.log(likelihood / 0.5);
}

export function classifyEvidenceMatch(entity, attribute, answer) {
  const normalizedAnswer = normalizeAnswer(answer);
  const truth = getTruthValue(entity, attribute);
  if (normalizedAnswer === "UNKNOWN" || truth === "unknown") {
    return "neutral";
  }
  const expectsTrue = normalizedAnswer === "YES" || normalizedAnswer === "PROBABLY_YES";
  const strong = normalizedAnswer === "YES" || normalizedAnswer === "NO";
  if ((expectsTrue && truth === true) || (!expectsTrue && truth === false)) {
    return strong ? "strong_support" : "soft_support";
  }
  return strong ? "strong_conflict" : "soft_conflict";
}

export function scoreEntityEvidence(entity, answers = [], defaultReliability = DEFAULT_RELIABILITY) {
  let evidenceLog = 0;
  let supportingClues = 0;
  let strongSupportingClues = 0;
  let contradictingClues = 0;
  let strongContradictions = 0;
  let unknownClues = 0;

  for (const item of answers) {
    if (!item?.attribute) continue;
    const rel = item.reliability ?? defaultReliability;
    evidenceLog += getLogLikelihoodDelta({
      entity,
      attribute: item.attribute,
      answer: item.answer,
      reliability: rel,
    });

    const outcome = classifyEvidenceMatch(entity, item.attribute, item.answer);
    if (outcome === "strong_support") {
      supportingClues += 1;
      strongSupportingClues += 1;
    } else if (outcome === "soft_support") {
      supportingClues += 0.5;
    } else if (outcome === "strong_conflict") {
      contradictingClues += 1;
      strongContradictions += 1;
    } else if (outcome === "soft_conflict") {
      contradictingClues += 0.5;
    } else if (normalizeAnswer(item.answer) !== "UNKNOWN") {
      unknownClues += 1;
    }
  }

  return {
    evidenceLog,
    supportingClues,
    strongSupportingClues,
    contradictingClues,
    strongContradictions,
    unknownClues,
  };
}

// Backward-compatible scalar wrappers (used by legacy test helpers cleanly in log space)
export function updateProbability(currentProbability, likelihood) {
  const prior = clamp(currentProbability, 1e-9, 1 - 1e-9);
  const evidence = clamp(likelihood, 1e-9, 1 - 1e-9);
  const logOdds =
    Math.log(prior / (1 - prior)) + Math.log(evidence / (1 - evidence));
  if (logOdds > 35) return 1 - 1e-9;
  if (logOdds < -35) return 1e-9;
  return 1 / (1 + Math.exp(-logOdds));
}

export function applyEvidence({
  currentProbability,
  entity,
  attribute,
  answer,
  reliability = DEFAULT_RELIABILITY,
}) {
  const likelihood = getLikelihood({
    entity,
    attribute,
    answer,
    reliability,
  });
  return updateProbability(currentProbability, likelihood);
}
