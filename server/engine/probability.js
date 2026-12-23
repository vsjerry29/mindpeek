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
  if (attribute?.startsWith("credit_director_")) return "wikidata_p57";
  if (attribute?.startsWith("credit_work_")) return "wikidata_p1441";
  const relation = /^wd_(p\d+)_q[1-9]\d*$/.exec(attribute || "");
  if (relation) return `wikidata_${relation[1]}`;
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
  defaultReliability = DEFAULT_RELIABILITY,
  impliedKnown = null
) {
  // Count informative answers per correlation cluster symmetrically so clue order never shifts posteriors
  const clusterCounts = new Map();
  const askedAttrSet = new Set();
  for (const item of answers) {
    if (!item?.attribute) continue;
    askedAttrSet.add(item.attribute);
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

    // Soft outlier protection against 1 isolated mistake / noisy database tag when >=3 clues support the candidate,
    // while keeping verified contradictions (or >=2 contradictions) decisive against incompatible popular entities.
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

  // Check deterministic contradictions from propagated implications (e.g., abstract_concept=YES vs tech_brand:true)
  if (impliedKnown && typeof impliedKnown === "object") {
    for (const [impAttr, impAns] of Object.entries(impliedKnown)) {
      if (askedAttrSet.has(impAttr)) continue;
      if (impAns !== "YES" && impAns !== "NO") continue;
      const truth = getTruthValue(entity, impAttr);
      if (typeof truth !== "boolean") continue;
      const conflicts = (impAns === "NO" && truth === true) || (impAns === "YES" && truth === false);
      if (conflicts) {
        evidenceLog -= 2.25;
        contradictingClues += 1;
        strongContradictions += 1;
      }
    }
  }

  // Mutual geographic exclusion when entity has explicit single country/continent without multi_origin
  const isMultiOriginEntity = getTruthValue(entity, "multi_origin") === true;
  if (!isMultiOriginEntity && entity?.category !== "animals") {
    const continentKeys = [
      "origin_north_america",
      "origin_south_america",
      "origin_europe",
      "origin_asia",
      "origin_africa",
      "origin_oceania",
    ];
    const countryKeys = [
      "origin_us",
      "origin_canada",
      "origin_mexico",
      "origin_brazil",
      "origin_uk",
      "origin_france",
      "origin_germany",
      "origin_italy",
      "origin_spain",
      "origin_russia",
      "origin_denmark",
      "origin_sweden",
      "origin_norway",
      "portuguese",
      "origin_india",
      "origin_japan",
      "origin_korea",
      "origin_china",
      "origin_sri_lanka",
      "origin_singapore",
      "origin_australia",
      "argentine",
    ];
    const confirmedYesMap = {};
    for (const item of answers) {
      if (item?.attribute && normalizeAnswer(item.answer) === "YES") {
        confirmedYesMap[item.attribute] = true;
      }
    }
    if (impliedKnown && typeof impliedKnown === "object") {
      for (const [k, v] of Object.entries(impliedKnown)) {
        if (v === "YES") confirmedYesMap[k] = true;
      }
    }
    if (!confirmedYesMap.multi_origin) {
      const entityContinents = continentKeys.filter((c) => getTruthValue(entity, c) === true);
      const entityCountries = countryKeys.filter((c) => getTruthValue(entity, c) === true);
      for (const c of continentKeys) {
        if (confirmedYesMap[c] && getTruthValue(entity, c) === "unknown" && entityContinents.length === 1 && !entityContinents.includes(c)) {
          evidenceLog -= 2.25;
          contradictingClues += 1;
          strongContradictions += 1;
        }
      }
      for (const c of countryKeys) {
        if (confirmedYesMap[c] && getTruthValue(entity, c) === "unknown" && entityCountries.length === 1 && !entityCountries.includes(c)) {
          evidenceLog -= 2.25;
          contradictingClues += 1;
          strongContradictions += 1;
        }
      }
    }
  }

  // Keep uncontradicted candidates cleanly ahead of contradicted candidates while leaving
  // 1-mistake high-support entities recoverable in backup rankings.
  if (strongContradictions >= 2) {
    evidenceLog -= 1.85 * strongContradictions;
  } else if (strongContradictions === 1) {
    const oneMistakeScale = supportingClues >= 3 ? 0.85 : 1.45;
    evidenceLog -= oneMistakeScale;
  }

  // Prevent zero-clue profiles from floating above genuinely matched candidates once >=2 informative clues arrive
  const informativeCount = answers.filter((a) => normalizeAnswer(a?.answer) !== "UNKNOWN").length;
  let completenessAdjustment = 0;
  if (informativeCount >= 4) {
    if (supportingClues === 0) {
      completenessAdjustment = -2.25;
    } else if (supportingClues <= 1 && unknownClues >= Math.max(3, informativeCount - 2)) {
      completenessAdjustment = -0.85;
    }
  } else if (informativeCount >= 2 && supportingClues === 0) {
    completenessAdjustment = -1.15;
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
