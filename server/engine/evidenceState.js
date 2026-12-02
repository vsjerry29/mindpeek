import { normalizeAnswer } from "./probability.js";
import { getQuestionDefinition, propagateImplications } from "./questionGraph.js";
import { getCanonicalQuestionIntent } from "./questionLanguage.js";

/**
 * Maintains a single structured representation of everything established
 * during a gameplay session, shared across discovery queries, retrieval validation,
 * question planning, self-correction, and LLM prompting.
 */
export function buildSessionEvidenceState({
  category = "anything",
  answers = [],
  knownAttributes = {},
  rejectedHistory = [],
} = {}) {
  const directKnown = { ...(knownAttributes || {}) };
  for (const item of answers || []) {
    if (item?.attribute && !directKnown[item.attribute]) {
      directKnown[item.attribute] = normalizeAnswer(item.answer);
    }
  }
  const expandedKnown = propagateImplications(directKnown);

  const confirmedYes = [];
  const probableYes = [];
  const confirmedNo = [];
  const probableNo = [];
  const uncertain = [];
  const canonicalAsked = new Set();

  for (const item of answers || []) {
    const q = item?.question || "";
    const intent = getCanonicalQuestionIntent(q, item?.attribute || null);
    if (intent) canonicalAsked.add(intent);
    if (item?.attribute) canonicalAsked.add(item.attribute);

    const ans = item?.answer;
    if (ans === "Yes" || ans === "YES") confirmedYes.push(q);
    else if (ans === "Probably" || ans === "PROBABLY_YES") probableYes.push(q);
    else if (ans === "No" || ans === "NO") confirmedNo.push(q);
    else if (ans === "Probably Not" || ans === "PROBABLY_NO") probableNo.push(q);
    else uncertain.push(q);
  }

  const positiveTraits = [];
  const negativeTraits = [];
  for (const [attr, state] of Object.entries(expandedKnown)) {
    canonicalAsked.add(attr);
    if (state === "YES" || state === "PROBABLY_YES") {
      positiveTraits.push(attr);
    } else if (state === "NO" || state === "PROBABLY_NO") {
      negativeTraits.push(attr);
    }
  }

  // Construct grounded keyword search hints from positive facts ONLY (never leaking rejected/unrelated leaders)
  const regionLabels = [];
  if (expandedKnown.origin_denmark === "YES") regionLabels.push("Danish");
  if (expandedKnown.origin_sweden === "YES") regionLabels.push("Swedish");
  if (expandedKnown.origin_norway === "YES") regionLabels.push("Norwegian");
  if (expandedKnown.origin_uk === "YES") regionLabels.push("British");
  if (expandedKnown.origin_france === "YES") regionLabels.push("French");
  if (expandedKnown.origin_germany === "YES") regionLabels.push("German");
  if (expandedKnown.origin_india === "YES") regionLabels.push("Indian");
  if (expandedKnown.origin_japan === "YES") regionLabels.push("Japanese");
  if (expandedKnown.origin_korea === "YES") regionLabels.push("Korean");
  if (expandedKnown.origin_us === "YES") regionLabels.push("American");
  if (regionLabels.length === 0 && expandedKnown.origin_europe === "YES") {
    regionLabels.push("European");
  }

  const roleLabels = [];
  if (expandedKnown.actor === "YES") roleLabels.push("actor");
  if (expandedKnown.director === "YES") roleLabels.push("director");
  if (expandedKnown.musician === "YES") roleLabels.push("musician");
  if (expandedKnown.scientist === "YES") roleLabels.push("scientist");
  if (expandedKnown.footballer === "YES") roleLabels.push("footballer");
  if (expandedKnown.cricketer === "YES") roleLabels.push("cricketer");
  if (expandedKnown.movie === "YES") roleLabels.push("film");
  if (expandedKnown.tv_series === "YES") roleLabels.push("television series");
  if (expandedKnown.mammal === "YES") roleLabels.push("mammal");
  if (expandedKnown.bird === "YES") roleLabels.push("bird");

  const fallbackSearchQueries = [];
  if (regionLabels.length > 0 && roleLabels.length > 0) {
    fallbackSearchQueries.push(`${regionLabels[0]} ${roleLabels[0]}`);
  } else if (roleLabels.length > 0) {
    fallbackSearchQueries.push(`${roleLabels[0]} ${category !== "anything" ? category : ""}`.trim());
  }

  return {
    category,
    expandedKnown,
    confirmedYes,
    probableYes,
    confirmedNo,
    probableNo,
    uncertain,
    positiveTraits,
    negativeTraits,
    canonicalAsked: [...canonicalAsked],
    rejectedLabels: (rejectedHistory || []).map((r) => (typeof r === "string" ? r : r.label)).filter(Boolean),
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
