import { getUnresolvedSemanticDimensions, updateConceptHypotheses } from "./conceptPlanner.js";
import { normalizeAnswer, resolveCorrelationGroup } from "./probability.js";
import { getQuestionDefinition, propagateImplications } from "./questionGraph.js";
import { canonicalizeAttributeKey, resolveCanonicalQuestion } from "./questionRegistry.js";

/**
 * Maintains the authoritative V4 unified semantic evidence state for a gameplay session.
 * Cleanly separates explicit user-provided answers, probabilistic clues, logical inferences,
 * conceptual hypotheses, rejected guesses, explored branches, and grounded discovery cues.
 */
export function buildSessionEvidenceState({
  category = "anything",
  answers = [],
  knownAttributes = {},
  rejectedHistory = [],
  discoveryState = {},
} = {}) {
  const userFacts = {};
  const probabilisticClues = {};
  const directKnown = { ...(knownAttributes || {}) };

  const confirmedYes = [];
  const probableYes = [];
  const confirmedNo = [];
  const probableNo = [];
  const uncertain = [];
  const canonicalAsked = new Set();
  const branchCounts = {};
  const history = [];

  for (let i = 0; i < (answers || []).length; i++) {
    const item = answers[i];
    const q = item?.question || "";
    const rawAttr = item?.questionId || item?.attribute || null;
    const canon = resolveCanonicalQuestion(q, rawAttr, category);
    const attr = canonicalizeAttributeKey(rawAttr) || canon.canonicalId || null;
    const norm = normalizeAnswer(item?.answer);
    const intent = item?.canonicalPredicate || canon.semanticPredicate;
    if (canon.canonicalId) canonicalAsked.add(canon.canonicalId);
    if (intent) canonicalAsked.add(intent);
    if (attr) {
      canonicalAsked.add(attr);
      if (!directKnown[attr]) directKnown[attr] = norm;
      if (norm === "YES" || norm === "NO") {
        userFacts[attr] = { answer: norm, rawAnswer: item?.answer, question: q, turnIndex: i + 1 };
      } else if (norm === "PROBABLY_YES" || norm === "PROBABLY_NO") {
        probabilisticClues[attr] = {
          answer: norm,
          rawAnswer: item?.answer,
          question: q,
          turnIndex: i + 1,
        };
      }
      const def = getQuestionDefinition(attr, category);
      const group = resolveCorrelationGroup(attr, def.cluster);
      branchCounts[group] = (branchCounts[group] || 0) + 1;
    }

    history.push({
      turnIndex: i + 1,
      questionId: canon.canonicalId,
      attribute: attr,
      canonicalPredicate: intent,
      relationship: item?.relationship || canon.relationship,
      question: q,
      answer: item?.answer,
      normalizedAnswer: norm,
    });

    const ans = item?.answer;
    if (ans === "Yes" || ans === "YES") confirmedYes.push(q);
    else if (ans === "Probably" || ans === "PROBABLY_YES") probableYes.push(q);
    else if (ans === "No" || ans === "NO") confirmedNo.push(q);
    else if (ans === "Probably Not" || ans === "PROBABLY_NO") probableNo.push(q);
    else uncertain.push(q);
  }

  const expandedKnown = propagateImplications(directKnown);
  const inferredPredicates = {};
  for (const [attr, state] of Object.entries(expandedKnown)) {
    canonicalAsked.add(attr);
    if (!directKnown[attr]) {
      inferredPredicates[attr] = state;
    }
  }

  const positiveTraits = [];
  const negativeTraits = [];
  for (const [attr, state] of Object.entries(expandedKnown)) {
    if (state === "YES" || state === "PROBABLY_YES") {
      positiveTraits.push(attr);
    } else if (state === "NO" || state === "PROBABLY_NO") {
      negativeTraits.push(attr);
    }
  }

  // Consecutive trailing negative streak detection
  let negativeStreak = 0;
  for (let i = answers.length - 1; i >= 0; i--) {
    const n = normalizeAnswer(answers[i]?.answer);
    if (n === "NO") negativeStreak++;
    else break;
  }

  const conceptualHypotheses = updateConceptHypotheses(category, expandedKnown);
  const { unresolved, resolved } = getUnresolvedSemanticDimensions(category, expandedKnown);

  // Build grounded multi-facet external search hints strictly from positive facts (never dummy candidates)
  const regionTerms = [];
  if (expandedKnown.origin_us === "YES") regionTerms.push("American");
  else if (expandedKnown.origin_uk === "YES") regionTerms.push("British");
  else if (expandedKnown.origin_france === "YES") regionTerms.push("French");
  else if (expandedKnown.origin_germany === "YES") regionTerms.push("German");
  else if (expandedKnown.origin_india === "YES") regionTerms.push("Indian");
  else if (expandedKnown.origin_japan === "YES") regionTerms.push("Japanese");
  else if (expandedKnown.origin_korea === "YES") regionTerms.push("Korean");
  else if (expandedKnown.origin_nordic === "YES") regionTerms.push("Nordic");
  else if (expandedKnown.origin_oceania === "YES") regionTerms.push("Australian");
  else if (expandedKnown.origin_africa === "YES") regionTerms.push("African");
  else if (expandedKnown.origin_north_america === "YES") regionTerms.push("North American");
  else if (expandedKnown.origin_europe === "YES") regionTerms.push("European");
  else if (expandedKnown.origin_asia === "YES") regionTerms.push("Asian");

  const facetTerms = [];
  if (expandedKnown.fictional === "YES") facetTerms.push("fictional");
  if (expandedKnown.human === "YES") facetTerms.push("real");
  if (expandedKnown.live_action === "YES") facetTerms.push("live-action");
  if (expandedKnown.animated === "YES") facetTerms.push("animated");
  if (expandedKnown.tv_series === "YES") facetTerms.push("television series");
  if (expandedKnown.movie === "YES") facetTerms.push("film");
  if (expandedKnown.book_character === "YES") facetTerms.push("book");
  if (expandedKnown.villain_antagonist === "YES") facetTerms.push("villain antagonist");
  if (expandedKnown.criminal_role === "YES") facetTerms.push("criminal");
  if (expandedKnown.actor === "YES") facetTerms.push("actor");
  if (expandedKnown.director === "YES") facetTerms.push("director");
  if (expandedKnown.musician === "YES") facetTerms.push("musician");
  if (expandedKnown.scientist === "YES") facetTerms.push("scientist");
  if (expandedKnown.footballer === "YES") facetTerms.push("footballer");
  if (expandedKnown.cricketer === "YES") facetTerms.push("cricketer");
  if (expandedKnown.mammal === "YES") facetTerms.push("mammal");
  if (expandedKnown.aquatic === "YES") facetTerms.push("aquatic");
  if (expandedKnown.herbivore === "YES") facetTerms.push("herbivorous");
  if (expandedKnown.carnivore === "YES" || expandedKnown.carnivore === "PROBABLY_YES") facetTerms.push("carnivorous");
  if (expandedKnown.bird === "YES") facetTerms.push("bird");
  if (expandedKnown.measuring_tool === "YES") facetTerms.push("measuring tool");
  if (expandedKnown.construction_tool === "YES") facetTerms.push("construction surveying tool");
  if (expandedKnown.handheld === "YES") facetTerms.push("handheld");
  if (expandedKnown.metallic === "YES") facetTerms.push("metal");
  if (expandedKnown.ancient_pre1900 === "YES") facetTerms.push("traditional antique");
  if (expandedKnown.musical_instrument === "YES") facetTerms.push("musical instrument");
  if (expandedKnown.outdoor_gear === "YES") facetTerms.push("outdoor gear apparel");
  if (expandedKnown.watch_jewelry === "YES") facetTerms.push("watchmaker");
  if (expandedKnown.tech_brand === "YES") facetTerms.push("technology company");
  if (expandedKnown.baked_bread_pastry === "YES") facetTerms.push("baked pastry");
  if (expandedKnown.sweet === "YES") facetTerms.push("sweet dessert");
  if (expandedKnown.savory === "YES") facetTerms.push("savory dish");
  if (expandedKnown.island_place === "YES") facetTerms.push("island");
  if (expandedKnown.cold_climate === "YES") facetTerms.push("cold");
  if (expandedKnown.scientific_phenomenon === "YES") facetTerms.push("scientific phenomenon");
  if (expandedKnown.psychological_effect === "YES") facetTerms.push("psychological phenomenon");

  const fallbackSearchQueries = [];
  const combinedTerms = [...regionTerms.slice(0, 1), ...facetTerms.slice(0, 3)];
  if (combinedTerms.length >= 2) {
    fallbackSearchQueries.push(`${combinedTerms.join(" ")} ${category !== "anything" ? category : ""}`.trim().toLowerCase());
  } else if (facetTerms.length > 0) {
    fallbackSearchQueries.push(`${facetTerms.slice(0, 2).join(" ")} ${category !== "anything" ? category : ""}`.trim().toLowerCase());
  }

  return {
    category,
    history,
    userFacts,
    probabilisticClues,
    inferredPredicates,
    effectivePredicates: expandedKnown,
    expandedKnown,
    confirmedYes,
    probableYes,
    confirmedNo,
    probableNo,
    uncertain,
    positiveTraits,
    negativeTraits,
    conceptualHypotheses,
    unresolvedDimensions: unresolved.map((u) => u.dimension),
    unresolvedDimensionDetails: unresolved,
    resolvedDimensions: resolved,
    exploredBranches: branchCounts,
    negativeStreak,
    canonicalAsked: [...canonicalAsked],
    rejectedLabels: (rejectedHistory || [])
      .map((r) => (typeof r === "string" ? r : r.label))
      .filter(Boolean),
    discoveryState: {
      failedQueries: discoveryState.failedQueries || [],
      stagnationRecoveries: Number(discoveryState.stagnationRecoveries || 0),
    },
    fallbackSearchQueries,
  };
}

export function isCandidatePoolIncomplete(candidatePool, answersCount = 0) {
  if (!candidatePool || candidatePool.size === 0) return true;
  if (answersCount < 4) return false;
  const top3 = candidatePool.getRanked(3);
  if (top3.length === 0) return true;
  const bestSupport = Math.max(...top3.map((c) => c.supportingClues || 0));
  return bestSupport < 2;
}

export function getBestActiveQuestionGain(ranking = []) {
  if (!Array.isArray(ranking) || ranking.length === 0) return 0;
  return Number(ranking[0]?.informationGain || 0);
}

export function summarizeTopicSpread(ranking = []) {
  return ranking.slice(0, 5).map((r) => ({
    attribute: r.attribute,
    topic: getQuestionDefinition(r.attribute).topic,
    score: r.score,
  }));
}
