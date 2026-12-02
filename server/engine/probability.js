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

const CLUSTER_PREFIX_GROUPS = [
  ["origin_", "geography_origin"],
  ["argentine", "geography_origin"],
  ["portuguese", "geography_origin"],
  ["language_", "spoken_language"],
  ["set_in_", "story_setting"],
  ["filmed_in_", "filming_location"],
  ["genre_", "genre"],
  ["released_", "release_era"],
];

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

/**
 * Resolves a symmetric correlation cluster key so closely coupled traits
 * (e.g., origin_asia + origin_india + origin_south_india) do not over-count
 * dependent evidence relative to independent dimensions.
 */
export function resolveCorrelationGroup(attribute, explicitCluster = null) {
  if (explicitCluster) {
    if (explicitCluster.startsWith("origin_")) return "geography_origin";
    if (explicitCluster === "career_sports") return "career_sports";
    if (explicitCluster === "career_film") return "career_film";
    return explicitCluster;
  }

  const clean = String(attribute || "");
  if (["human", "fictional", "animal", "physical_object", "abstract_concept"].includes(clean)) {
    return "entity_kind";
  }
  if (["athlete", "footballer", "cricketer"].includes(clean)) {
    return "career_sports";
  }
  if (["actor", "director"].includes(clean)) {
    return "career_film";
  }
  if (["marvel", "dc", "superhero"].includes(clean)) {
    return "fiction_universe";
  }
  if (["movie", "tv_series"].includes(clean)) {
    return "screen_format";
  }
  if (["mammal", "bird", "reptile", "amphibian", "fish", "invertebrate"].includes(clean)) {
    return "animal_taxonomy";
  }
  if (["sovereign_country", "city", "landmark", "water_body"].includes(clean)) {
    return "place_scale";
  }

  for (const [prefix, group] of CLUSTER_PREFIX_GROUPS) {
    if (clean === prefix || clean.startsWith(prefix)) {
      return group;
    }
  }
  return `attr_${clean}`;
}

export function getClusterDampingScale(clusterCount = 1) {
  const k = Math.max(1, Number(clusterCount) || 1);
  if (k === 1) return 1.0;
  // Total marginal contribution grows with diminishing returns: 1 + 0.45*(k-1), distributed symmetrically across k items
  return (1 + 0.45 * (k - 1)) / k;
}

export function getCandidateAttributeReliability(
  entity,
  attribute,
  baseQuestionReliability = DEFAULT_RELIABILITY
) {
  const qRel = clamp(Number(baseQuestionReliability ?? DEFAULT_RELIABILITY), 0.15, 1);
  const perAttrMap = entity?.metadata?.attributeReliability;
  const specificAttrRel =
    perAttrMap && perAttrMap[attribute] !== undefined
      ? clamp(Number(perAttrMap[attribute]), 0.25, 1)
      : null;
  const sourceConfidence = clamp(Number(entity?.metadata?.sourceConfidence ?? 1), 0.3, 1);
  const trustLevel = entity?.metadata?.trustLevel || "trusted";
  const trustRel = trustLevel === "provisional" ? 0.88 : 1.0;

  const entityReliability =
    specificAttrRel !== null
      ? specificAttrRel
      : 0.72 + 0.28 * sourceConfidence * trustRel;

  return clamp(qRel * entityReliability, 0.15, 0.99);
}

export function getLikelihood({
  entity,
  attribute,
  answer,
  reliability = DEFAULT_RELIABILITY,
  useEntityReliability = true,
}) {
  const normalizedAnswer = normalizeAnswer(answer);
  const truth = getTruthValue(entity, attribute);
  const base = ANSWER_LIKELIHOOD[normalizedAnswer][truth];
  const r = useEntityReliability
    ? getCandidateAttributeReliability(entity, attribute, reliability)
    : clamp(Number(reliability ?? DEFAULT_RELIABILITY), 0, 1);

  return 0.5 + (base - 0.5) * r;
}

/**
 * Returns log-likelihood relative to neutral 0.5 so unknown candidate
 * attributes contribute 0.0 (zero missing-DB penalty), matches add smoothly,
 * and conflicts penalize cleanly without numerical underflow or brittle hard-zeros.
 */
export function getLogLikelihoodDelta({
  entity,
  attribute,
  answer,
  reliability = DEFAULT_RELIABILITY,
  clusterScale = 1,
  useEntityReliability = true,
}) {
  const normalizedAnswer = normalizeAnswer(answer);
  if (normalizedAnswer === "UNKNOWN") {
    return 0;
  }
  const likelihood = clamp(
    getLikelihood({
      entity,
      attribute,
      answer: normalizedAnswer,
      reliability,
      useEntityReliability,
    }),
    1e-9,
    1 - 1e-9
  );
  return Math.log(likelihood / 0.5) * clamp(Number(clusterScale ?? 1), 0.2, 1);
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

export function scoreEntityEvidence(
  entity,
  answers = [],
  defaultReliability = DEFAULT_RELIABILITY
) {
  // Count informative answers per correlation cluster symmetrically so clue order never shifts posteriors
  const clusterCounts = new Map();
  for (const item of answers) {
    if (!item?.attribute) continue;
    const ans = normalizeAnswer(item.answer);
    if (ans === "UNKNOWN") continue;
    const group = item.cluster || resolveCorrelationGroup(item.attribute);
    clusterCounts.set(group, (clusterCounts.get(group) || 0) + 1);
  }

  let evidenceLog = 0;
  let supportingClues = 0;
  let strongSupportingClues = 0;
  let contradictingClues = 0;
  let strongContradictions = 0;
  let unknownClues = 0;
  const supportingClusters = new Set();
  const conflictingClusters = new Set();

  for (const item of answers) {
    if (!item?.attribute) continue;
    const normalizedAns = normalizeAnswer(item.answer);
    const rel = item.reliability ?? defaultReliability;
    const group = item.cluster || resolveCorrelationGroup(item.attribute);
    const outcome = classifyEvidenceMatch(entity, item.attribute, normalizedAns);
    // Damping applies only to redundant confirming clues in the same hierarchical cluster;
    // genuine contradictions keep full discriminating weight (scale = 1.0).
    const isConflict = outcome === "strong_conflict" || outcome === "soft_conflict";
    const scale =
      normalizedAns === "UNKNOWN" || isConflict
        ? 1
        : getClusterDampingScale(clusterCounts.get(group) || 1);

    let delta = getLogLikelihoodDelta({
      entity,
      attribute: item.attribute,
      answer: normalizedAns,
      reliability: rel,
      clusterScale: scale,
    });

    // Soft outlier protection against 1 isolated mistake / noisy database tag when other clues support the candidate
    if (isConflict && entity?.metadata?.trustLevel === "provisional") {
      delta *= 0.85;
    }

    evidenceLog += delta;

    if (outcome === "strong_support") {
      supportingClues += 1;
      strongSupportingClues += 1;
      supportingClusters.add(group);
    } else if (outcome === "soft_support") {
      supportingClues += 0.5;
      supportingClusters.add(group);
    } else if (outcome === "strong_conflict") {
      contradictingClues += 1;
      strongContradictions += 1;
      conflictingClusters.add(group);
    } else if (outcome === "soft_conflict") {
      contradictingClues += 0.5;
      conflictingClusters.add(group);
    } else if (normalizedAns !== "UNKNOWN") {
      unknownClues += 1;
    }
  }

  // Smooth mild contradiction resilience when a richly supported entity hits 1 isolated noisy disagreement
  if (strongSupportingClues >= 4 && strongContradictions === 1) {
    evidenceLog += 0.45;
  }

  // Prevent sparse/incomplete profiles (0 or minimal supporting clues once >=4 clues are known)
  // from outranking genuinely supported candidates merely because missing traits incur 0 conflict penalty.
  const informativeCount = answers.filter((a) => normalizeAnswer(a?.answer) !== "UNKNOWN").length;
  let completenessAdjustment = 0;
  if (informativeCount >= 4) {
    if (supportingClues === 0) {
      completenessAdjustment = -1.45;
    } else if (supportingClues <= 1 && unknownClues >= Math.max(3, informativeCount - 2)) {
      completenessAdjustment = -0.7;
    }
  }

  return {
    evidenceLog,
    completenessAdjustment,
    supportingClues,
    strongSupportingClues,
    contradictingClues,
    strongContradictions,
    unknownClues,
    independentSupportClusters: supportingClusters.size,
    independentConflictClusters: conflictingClusters.size,
    independentClues: Math.max(0, supportingClusters.size - conflictingClusters.size * 0.5),
  };
}

// Backward-compatible scalar wrappers (used cleanly in log-odds space)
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
    useEntityReliability: false,
  });
  return updateProbability(currentProbability, likelihood);
}
