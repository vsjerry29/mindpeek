import {
  getCategoryDimensions,
  getQuestionAnswerability,
  getQuestionCluster,
  getQuestionDefinition,
  getQuestionPriority,
  getQuestionSimplicity,
  getQuestionTier,
  isRedundant,
  propagateImplications,
} from "./questionGraph.js";
import { getGeographyLevel } from "./questionRegistry.js";
import { getTruthValue, resolveCorrelationGroup } from "./probability.js";

const DEFAULT_RELIABILITY = 0.9;

function clamp(value, min = 0, max = 1) {
  return Math.max(min, Math.min(max, value));
}

function calculateCoverage(candidatePool, attribute) {
  const candidates = candidatePool.getAll();
  if (candidates.length === 0) return 0;

  let known = 0;
  for (const candidate of candidates) {
    const val = getTruthValue(candidate.entity, attribute);
    if (val === true || val === false) known++;
  }
  return known / candidates.length;
}

function calculateBalance(candidatePool, attribute) {
  const candidates = candidatePool.getAll();
  let yes = 0;
  let no = 0;

  for (const candidate of candidates) {
    const val = getTruthValue(candidate.entity, attribute);
    if (val === true) yes += candidate.probability;
    else if (val === false) no += candidate.probability;
  }

  const total = yes + no;
  if (total === 0) return 0;

  const ratio = yes / total;
  return 1 - Math.abs(2 * ratio - 1);
}

function calculateLeaderDisagreement(candidatePool, attribute) {
  const leaders = candidatePool.getRanked(6);
  if (leaders.length <= 1) return 0;

  let yesMass = 0;
  let noMass = 0;
  for (const c of leaders) {
    const val = getTruthValue(c.entity, attribute);
    if (val === true) yesMass += c.probability;
    else if (val === false) noMass += c.probability;
  }

  const total = yesMass + noMass;
  if (total === 0) return 0;
  return 1 - Math.abs(yesMass / total - noMass / total);
}

/**
 * Specifically checks whether this trait sharply splits the #1 and #2 leaders
 * when their posteriors are close!
 */
function calculateTopPairSplit(candidatePool, attribute) {
  const leaders = candidatePool.getRanked(2);
  if (leaders.length < 2) return 0;
  const v1 = getTruthValue(leaders[0].entity, attribute);
  const v2 = getTruthValue(leaders[1].entity, attribute);
  if ((v1 === true && v2 === false) || (v1 === false && v2 === true)) {
    const closeness = clamp(1 - (leaders[0].probability - leaders[1].probability), 0.1, 1);
    return closeness;
  }
  return 0;
}

function calculateTopCandidateRelevance(candidatePool, attribute) {
  const ranked = candidatePool.getRanked(10);
  if (ranked.length === 0) return 0;

  let knownMass = 0;
  let totalTopMass = 0;
  for (const candidate of ranked) {
    totalTopMass += candidate.probability;
    const val = getTruthValue(candidate.entity, attribute);
    if (val === true || val === false) {
      knownMass += candidate.probability;
    }
  }
  if (totalTopMass <= 0) return 0;
  return clamp(knownMass / totalTopMass);
}

function calculateTopicAndClusterScore(
  attribute,
  recentAttributes = [],
  clusterUsage = {}
) {
  const definition = getQuestionDefinition(attribute);
  const clusterGroup = resolveCorrelationGroup(attribute, definition.cluster);
  let factor = 1.0;

  if (recentAttributes.length > 0) {
    const recentTopics = recentAttributes.map((r) => getQuestionDefinition(r).topic);
    if (recentTopics[recentTopics.length - 1] === definition.topic) {
      factor *= 0.86;
    } else if (recentTopics.includes(definition.topic)) {
      factor *= 0.94;
    }
  }

  const priorClusterCount = Number(clusterUsage[clusterGroup] || 0);
  if (priorClusterCount >= 3) {
    factor *= 0.72;
  } else if (priorClusterCount === 2) {
    factor *= 0.88;
  }

  return factor;
}

function calculateTierAndDimensionFit({
  attribute,
  category = "anything",
  questionsAsked = 0,
  candidatePool,
}) {
  const def = getQuestionDefinition(attribute, category);
  const tier = getQuestionTier(attribute);
  const dimensions = getCategoryDimensions(category);
  const dimIdx = dimensions.indexOf(def.topic);

  const topProb = candidatePool?.getConfidence?.() ?? 0;

  let tierFactor = 1.0;
  if (questionsAsked < 4) {
    if (tier === "broad") tierFactor = 1.18;
    else if (tier === "narrow") tierFactor = 0.84;
  } else if (questionsAsked >= 6 || topProb >= 0.45) {
    if (tier === "narrow") tierFactor = 1.12;
  }

  // Prefer earlier category dimensions early in the round
  if (questionsAsked < 6 && dimIdx !== -1) {
    tierFactor *= 1.0 + Math.max(0, (3 - dimIdx) * 0.03);
  }

  return tierFactor;
}

function calculateUnknownAdaptationFactor({
  attribute,
  category = "anything",
  unknownAnswerStats = null,
}) {
  const unknownRate = Number(unknownAnswerStats?.unknownRate || 0);
  const streak = Number(unknownAnswerStats?.recentUnknownStreak || 0);
  const def = getQuestionDefinition(attribute, category);
  const simplicity = getQuestionSimplicity(attribute, category);
  const answerability = getQuestionAnswerability(attribute);

  if (unknownRate < 0.25 && streak < 2) {
    return 0.82 + 0.18 * simplicity;
  }

  // Player is hitting uncertainty: favor concrete, everyday traits & heavily penalize complex/obscure ones
  let factor = simplicity * (0.4 + 0.6 * answerability);
  if (def.difficulty !== "simple") {
    factor *= 0.65;
  } else {
    factor *= 1.15;
  }
  return clamp(factor, 0.25, 1.25);
}

function calculateGeographicExplorationBoost({
  attribute,
  knownAttributes = {},
  questionsAsked = 0,
  recentAttributes = [],
  candidatePool = null,
}) {
  const def = getQuestionDefinition(attribute);
  const geo = getGeographyLevel(attribute);
  if (def.topic !== "geography" && def.topic !== "language" && !geo) {
    return 1.0;
  }

  // Hierarchical Geography Suppression (Anti Country-by-Country Loop):
  // Country-level questions are heavily suppressed unless:
  //   1. Parent continent is confirmed YES/PROBABLY_YES, OR
  //   2. Plausible pool mass is >= 70% concentrated in that country's continent AND not asked consecutively
  if (geo?.level === "country" && geo.continent) {
    const parentAns = knownAttributes[geo.continent];
    const parentConfirmed = parentAns === "YES" || parentAns === "PROBABLY_YES";

    const recentGeo = (recentAttributes || []).slice(-3).map((a) => getGeographyLevel(a));
    const prevWasCountry = recentGeo.length > 0 && recentGeo[recentGeo.length - 1]?.level === "country";
    const recentCountryCount = recentGeo.filter((g) => g?.level === "country").length;

    let continentConcentration = 0;
    if (!parentConfirmed && candidatePool) {
      let massInCont = 0;
      let totalMass = 0;
      for (const c of candidatePool.getAll()) {
        if ((c.strongContradictions || 0) >= 2) continue;
        totalMass += c.probability;
        if (getTruthValue(c.entity, geo.continent) === true || getTruthValue(c.entity, attribute) === true) {
          massInCont += c.probability;
        }
      }
      continentConcentration = totalMass > 0 ? massInCont / totalMass : 0;
    }

    if (!parentConfirmed) {
      if (questionsAsked < 4 || continentConcentration < 0.7) {
        return 0.04;
      }
      // Even when concentrated, dampen slightly compared to confirming parent continent unless parent was skipped
      return prevWasCountry ? 0.12 : 0.45;
    }

    // Even inside a confirmed continent, prevent rapid-fire consecutive country guesses
    if (prevWasCountry || recentCountryCount >= 2) {
      return 0.28;
    }
    return 1.05;
  }

  const originEntries = Object.entries(knownAttributes).filter(([k]) => {
    const t = getQuestionDefinition(k).topic;
    return t === "geography" || t === "language";
  });
  const originAlreadyProbed = originEntries.length > 0;
  const positiveRegionConfirmed = Object.entries(knownAttributes).some(
    ([k, v]) => k.startsWith("origin_") && (v === "YES" || v === "PROBABLY_YES")
  );

  if (geo?.level === "continent" && !positiveRegionConfirmed && questionsAsked >= 1 && questionsAsked <= 7) {
    return 1.24;
  }
  if (!originAlreadyProbed && questionsAsked >= 1 && questionsAsked <= 6) {
    return 1.2;
  }
  if (def.topic === "geography" && positiveRegionConfirmed && knownAttributes.multi_origin !== "YES") {
    return 0.65;
  }
  return 1.0;
}

function calculateEmpiricalBanditMultiplier(attribute, questionStats = null) {
  const stat = questionStats?.[attribute];
  if (!stat || Number(stat.timesAsked || 0) < 10) {
    return 1.0;
  }
  const avgGain = clamp(Number(stat.avgInfoGain ?? 0.25), 0, 1);
  const unkRate = clamp(Number(stat.unknownRate ?? 0), 0, 1);
  // Bounded contextual quality weight [0.82, 1.22] learned from historical sessions
  const quality = 0.92 + avgGain * 0.35 - unkRate * 0.25;
  return clamp(quality, 0.82, 1.22);
}

export function scoreQuestion({
  candidatePool,
  attribute,
  informationGain,
  lookaheadGain = null,
  conceptGain = 0,
  reasoningMode = "hybrid",
  category = "anything",
  recentAttributes = [],
  askedAttributes = [],
  knownAttributes = {},
  questionsAsked = askedAttributes.length,
  reliability = DEFAULT_RELIABILITY,
  unknownAnswerStats = null,
  clusterUsage = null,
  questionStats = null,
}) {
  const expanded = propagateImplications(knownAttributes);
  const coverage = calculateCoverage(candidatePool, attribute);
  const balance = calculateBalance(candidatePool, attribute);
  const disagreement = calculateLeaderDisagreement(candidatePool, attribute);
  const pairSplit = calculateTopPairSplit(candidatePool, attribute);
  const relevance = calculateTopCandidateRelevance(candidatePool, attribute);
  const resolvedClusterUsage =
    clusterUsage ||
    (typeof candidatePool.getClusterUsage === "function"
      ? candidatePool.getClusterUsage()
      : {});
  const topic = calculateTopicAndClusterScore(
    attribute,
    recentAttributes,
    resolvedClusterUsage
  );
  const tierFactor = calculateTierAndDimensionFit({
    attribute,
    category,
    questionsAsked,
    candidatePool,
  });
  const simplicity = getQuestionSimplicity(attribute, category);
  const unknownAdaptation = calculateUnknownAdaptationFactor({
    attribute,
    category,
    unknownAnswerStats:
      unknownAnswerStats ||
      (typeof candidatePool.getUnknownAnswerStats === "function"
        ? candidatePool.getUnknownAnswerStats()
        : null),
  });
  const priority = getQuestionPriority(attribute);
  const answerability = getQuestionAnswerability(attribute);
  const geoBoost = calculateGeographicExplorationBoost({
    attribute,
    knownAttributes: expanded,
    questionsAsked,
    recentAttributes,
    candidatePool,
  });
  const empiricalBoost = calculateEmpiricalBanditMultiplier(attribute, questionStats);

  const repetitionPenalty = askedAttributes.includes(attribute) ? 1 : 0;
  const redundancyPenalty = isRedundant(attribute, expanded) ? 1 : 0;

  const effectiveDepth1 = Math.max(0, Number(informationGain) || 0);
  const effectiveLookahead =
    lookaheadGain !== null && Number.isFinite(Number(lookaheadGain))
      ? Math.max(effectiveDepth1, Number(lookaheadGain))
      : effectiveDepth1;
  const entityBlended = effectiveDepth1 * 0.6 + effectiveLookahead * 0.4;
  const effectiveConceptGain = Math.max(0, Number(conceptGain) || 0);

  const modeWeights =
    reasoningMode === "concept"
      ? { entity: 0.35, concept: 0.65 }
      : reasoningMode === "entity"
        ? { entity: 0.88, concept: 0.12 }
        : { entity: 0.65, concept: 0.35 };
  const blendedGain =
    effectiveConceptGain > 0
      ? entityBlended * modeWeights.entity + effectiveConceptGain * modeWeights.concept
      : entityBlended;

  const hasRealDiscrimination =
    blendedGain >= 0.015 || effectiveConceptGain >= 0.08 || pairSplit > 0 || disagreement > 0.08;
  const gainComponent =
    blendedGain >= 0.015
      ? clamp(blendedGain, 0, 1.8)
      : hasRealDiscrimination
        ? Math.max(blendedGain, coverage * 0.015)
        : 0;

  // When Concept Mode explores open-world concepts absent from the current small entity pool,
  // prevent missing-candidate zeros from hiding critical category-level splits.
  const openWorldFloor =
    reasoningMode === "concept" && effectiveConceptGain >= 0.18 ? 0.62 : 0;
  const effCoverage = Math.max(coverage, openWorldFloor);
  const effBalance = Math.max(balance, openWorldFloor);
  const effDisagreement = Math.max(disagreement, openWorldFloor);
  const effRelevance = Math.max(relevance, openWorldFloor);

  const finalScore =
    gainComponent *
    clamp(reliability) *
    (0.3 + 0.7 * effCoverage) *
    (0.35 + 0.65 * effBalance) *
    (0.35 + 0.65 * effDisagreement) *
    (1 + 0.25 * pairSplit) *
    (0.35 + 0.65 * effRelevance) *
    (0.65 + 0.35 * priority) *
    (0.6 + 0.4 * answerability) *
    topic *
    tierFactor *
    unknownAdaptation *
    geoBoost *
    empiricalBoost;

  const score = finalScore * (1 - repetitionPenalty) * (1 - redundancyPenalty);

  return {
    attribute,
    cluster: getQuestionCluster(attribute),
    tier: getQuestionTier(attribute),
    informationGain: effectiveDepth1,
    lookaheadGain: effectiveLookahead,
    conceptGain: effectiveConceptGain,
    reasoningMode,
    reliability,
    coverage,
    balance,
    disagreement,
    pairSplit,
    relevance,
    priority,
    answerability,
    simplicityScore: simplicity,
    topic,
    repetitionPenalty,
    redundancyPenalty,
    score,
  };
}

export function rankQuestions({
  candidatePool,
  questions,
  informationGainMap,
  lookaheadGainMap = {},
  conceptGainMap = {},
  reasoningMode = "hybrid",
  category = "anything",
  recentAttributes = [],
  askedAttributes = [],
  knownAttributes = {},
  questionsAsked = askedAttributes.length,
  unknownAnswerStats = null,
  clusterUsage = null,
  questionStats = null,
}) {
  const results = [];
  for (const attribute of questions) {
    results.push(
      scoreQuestion({
        candidatePool,
        attribute,
        informationGain: informationGainMap[attribute] ?? 0,
        lookaheadGain: lookaheadGainMap[attribute] ?? null,
        conceptGain: conceptGainMap[attribute] ?? 0,
        reasoningMode,
        category,
        recentAttributes,
        askedAttributes,
        knownAttributes,
        questionsAsked,
        unknownAnswerStats,
        clusterUsage,
        questionStats,
      })
    );
  }
  return results.sort((a, b) => b.score - a.score);
}
