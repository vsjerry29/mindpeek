import {
  getQuestionAnswerability,
  getQuestionDefinition,
  getQuestionPriority,
  isRedundant,
  propagateImplications,
} from "./questionGraph.js";

const DEFAULT_RELIABILITY = 0.9;

function clamp(value, min = 0, max = 1) {
  return Math.max(min, Math.min(max, value));
}

function calculateCoverage(candidatePool, attribute) {
  const candidates = candidatePool.getAll();
  if (candidates.length === 0) return 0;

  let known = 0;
  for (const candidate of candidates) {
    const value = candidate.entity.attributes?.[attribute];
    if (value === true || value === false) known++;
  }
  return known / candidates.length;
}

function calculateBalance(candidatePool, attribute) {
  const candidates = candidatePool.getAll();
  let yes = 0;
  let no = 0;

  for (const candidate of candidates) {
    const value = candidate.entity.attributes?.[attribute];
    if (value === true) yes += candidate.probability;
    else if (value === false) no += candidate.probability;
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
    const val = c.entity.attributes?.[attribute];
    if (val === true) yesMass += c.probability;
    else if (val === false) noMass += c.probability;
  }

  const total = yesMass + noMass;
  if (total === 0) return 0;
  return 1 - Math.abs(yesMass / total - noMass / total);
}

function calculateTopCandidateRelevance(candidatePool, attribute) {
  const ranked = candidatePool.getRanked(10);
  if (ranked.length === 0) return 0;

  let knownMass = 0;
  let totalTopMass = 0;
  for (const candidate of ranked) {
    totalTopMass += candidate.probability;
    const value = candidate.entity.attributes?.[attribute];
    if (value === true || value === false) {
      knownMass += candidate.probability;
    }
  }
  if (totalTopMass <= 0) return 0;
  return clamp(knownMass / totalTopMass);
}

function calculateTopicScore(attribute, recentAttributes = []) {
  const definition = getQuestionDefinition(attribute);
  if (recentAttributes.length === 0) return 1;

  const recentTopics = recentAttributes.map((r) => getQuestionDefinition(r).topic);
  if (recentTopics[recentTopics.length - 1] === definition.topic) {
    return 0.88;
  }
  if (recentTopics.includes(definition.topic)) {
    return 0.94;
  }
  return 1;
}

function calculateGeographicExplorationBoost({
  attribute,
  knownAttributes = {},
  questionsAsked = 0,
}) {
  const def = getQuestionDefinition(attribute);
  if (def.topic !== "geography" && def.topic !== "language") {
    return 1.0;
  }

  // If origin / language hasn't been probed yet early in the game, prioritize asking it
  const originAlreadyProbed = Object.keys(knownAttributes).some((k) => {
    const t = getQuestionDefinition(k).topic;
    return t === "geography" || t === "language";
  });

  if (!originAlreadyProbed && questionsAsked >= 1 && questionsAsked <= 6) {
    return 1.24;
  }
  return 1.0;
}

export function scoreQuestion({
  candidatePool,
  attribute,
  informationGain,
  recentAttributes = [],
  askedAttributes = [],
  knownAttributes = {},
  questionsAsked = askedAttributes.length,
  reliability = DEFAULT_RELIABILITY,
}) {
  const expanded = propagateImplications(knownAttributes);
  const coverage = calculateCoverage(candidatePool, attribute);
  const balance = calculateBalance(candidatePool, attribute);
  const disagreement = calculateLeaderDisagreement(candidatePool, attribute);
  const relevance = calculateTopCandidateRelevance(candidatePool, attribute);
  const topic = calculateTopicScore(attribute, recentAttributes);
  const priority = getQuestionPriority(attribute);
  const answerability = getQuestionAnswerability(attribute);
  const geoBoost = calculateGeographicExplorationBoost({
    attribute,
    knownAttributes: expanded,
    questionsAsked,
  });

  const repetitionPenalty = askedAttributes.includes(attribute) ? 1 : 0;
  const redundancyPenalty = isRedundant(attribute, expanded) ? 1 : 0;

  const effectiveGain = Math.max(0, Number(informationGain) || 0);
  // Allow moderate baseline exploration if gain is small early on sparse pools
  const gainComponent = effectiveGain > 0 ? clamp(effectiveGain, 0, 1.5) : coverage * 0.05;

  const finalScore =
    gainComponent *
    clamp(reliability) *
    (0.3 + 0.7 * coverage) *
    (0.35 + 0.65 * balance) *
    (0.35 + 0.65 * disagreement) *
    (0.35 + 0.65 * relevance) *
    (0.65 + 0.35 * priority) *
    (0.65 + 0.35 * answerability) *
    topic *
    geoBoost;

  const score = finalScore * (1 - repetitionPenalty) * (1 - redundancyPenalty);

  return {
    attribute,
    informationGain: effectiveGain,
    reliability,
    coverage,
    balance,
    disagreement,
    relevance,
    priority,
    answerability,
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
  recentAttributes = [],
  askedAttributes = [],
  knownAttributes = {},
  questionsAsked = askedAttributes.length,
}) {
  const results = [];
  for (const attribute of questions) {
    results.push(
      scoreQuestion({
        candidatePool,
        attribute,
        informationGain: informationGainMap[attribute] ?? 0,
        recentAttributes,
        askedAttributes,
        knownAttributes,
        questionsAsked,
      })
    );
  }
  return results.sort((a, b) => b.score - a.score);
}
