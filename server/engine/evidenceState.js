import { getUnresolvedSemanticDimensions, updateConceptHypotheses } from "./conceptPlanner.js";
import { normalizeAnswer, resolveCorrelationGroup } from "./probability.js";
import { getQuestionDefinition, propagateImplications } from "./questionGraph.js";
import { canonicalizeAttributeKey, resolveCanonicalQuestion } from "./questionRegistry.js";
import { buildEvidenceQueries } from "./openWorldEvidence.js";

const DISCOVERY_REGIONS = [
  ["origin_egypt", "Egyptian"], ["origin_yemen", "Yemen"], ["origin_italy", "Italian"],
  ["origin_thailand", "Thai"], ["origin_india", "Indian"], ["origin_pakistan", "Pakistan"],
  ["origin_japan", "Japanese"], ["origin_korea", "Korean"], ["origin_us", "American"],
  ["origin_uk", "British"], ["origin_france", "French"], ["origin_germany", "German"],
  ["origin_southeast_asia", "Southeast Asia"], ["origin_africa", "African"],
  ["origin_europe", "European"], ["origin_asia", "Asian"],
];

const DISCOVERY_TERMS = {
  characters: {
    running_sport: "runner", olympic_competitor: "Olympian", racket_sport: "racket sport",
    aquatic_sport: "aquatic sport", combat_sport: "combat sport", cricketer: "cricketer",
    novel_author: "novelist", theatre_author: "playwright", poet: "poet", athlete: "athlete",
    lived_in_ancient_times: "ancient", philosopher: "philosopher", mathematician: "mathematician",
    criminal_role: "assassin", villain_antagonist: "villain", scientist: "scientist", historical: "historical",
    actress: "actress", footballer: "footballer", actor: "actor", director: "film director",
    musician: "musician", writer: "writer", politician: "politician", fictional: "fictional character",
    anime_character: "anime character", live_action: "live-action", tv_series: "television series", animated: "animated",
  },
  animals: {
    cave_dwelling: "cave", spiral_horns: "spiral horns", mountain_animal: "mountain",
    amphibian: "amphibian", lives_in_fresh_water: "freshwater", aquatic: "aquatic",
    has_horns_antlers: "horned", herbivore: "herbivorous", carnivore: "carnivorous",
    mammal: "mammal", bird: "bird", reptile: "reptile", wild_animal: "wild animal",
  },
  objects: {
    measures_area: "measures area", mechanical_tool: "mechanical",
    measuring_tool: "measuring instrument", construction_tool: "surveying tool",
    musical_instrument: "musical instrument", ancient_pre1900: "historical",
    handheld: "handheld", metallic: "metal", electronic: "electronic",
  },
  places: {
    archipelago: "archipelago", sovereign_country: "country", island_place: "island",
    water_body: "body of water", desert_dry: "arid", cold_climate: "cold",
    capital_city: "capital city", city: "city", natural_feature: "natural feature",
  },
  movies: {
    language_hindi: "Hindi", language_tamil: "Tamil", language_korean: "Korean",
    set_in_india: "set in India", genre_romance: "romantic", genre_crime_gangster: "crime",
    genre_drama: "drama", genre_horror: "horror", genre_comedy: "comedy",
    released_after_2020: "2020s", released_after_2010: "2010s",
    tv_series: "television series", animated: "animated", movie: "film",
  },
  brands: {
    stationery_brand: "notebook stationery", enterprise_software_brand: "enterprise software",
    open_source_brand: "open source", watch_jewelry: "watchmaker", luxury_segment: "luxury",
    automotive_brand: "automaker", food_brand: "food", apparel_brand: "apparel",
    tech_brand: "technology company", outdoor_gear: "outdoor gear",
  },
  food: {
    coconut_milk: "coconut milk", steamed_food: "steamed", has_noodles_pasta: "noodle",
    soup_or_stew: "soup", fermented: "fermented", spicy: "spicy", contains_meat: "meat",
    baked_bread_pastry: "pastry", vegetarian_friendly: "vegetarian", sweet: "sweet",
    savory: "savory", beverage: "drink",
  },
  anything: {
    heat_effect: "heat", involves_liquid: "liquid", involves_vapor: "vapor",
    light_effect: "optical", sound_effect: "acoustic", motion_effect: "relative motion",
    scientific_phenomenon: "physical phenomenon", psychological_effect: "psychological effect",
    abstract_concept: "concept",
  },
};

const DISCOVERY_SUBJECTS = {
  characters: "person", animals: "animal", objects: "tool", places: "place",
  movies: "film", brands: "company", food: "dish",
};
const SUBJECT_TERMS = {
  characters: ["fictional character", "philosopher", "mathematician"],
  animals: ["amphibian", "mammal", "bird", "reptile", "wild animal"],
  objects: ["measuring instrument", "surveying tool", "musical instrument"],
  places: ["archipelago", "country", "island", "capital city", "city"],
  movies: ["film", "television series"],
  brands: ["technology company"],
  food: ["soup", "pastry", "drink"],
};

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
    const rawAttr = item?.attribute || item?.questionId || null;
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

  const searchTerms = DISCOVERY_TERMS[category] || DISCOVERY_TERMS.anything;
  const isPositive = (key) => ["YES", "PROBABLY_YES"].includes(expandedKnown[key]);
  const regions = DISCOVERY_REGIONS.filter(([key]) => isPositive(key));
  const region = regions[0]?.[1];
  const facts = Object.entries(searchTerms).filter(([key]) => isPositive(key));
  const nouns = [...new Set(facts.map(([, term]) => term))];
  const fallbackSearchQueries = [];
  if (nouns.length > 0) {
    const base = DISCOVERY_SUBJECTS[category];
    if (base && !nouns.some((term) => SUBJECT_TERMS[category]?.includes(term))) {
      nouns.push(base);
    }
    const core = nouns.slice(0, 3);
    if (region) fallbackSearchQueries.push([region, ...core].join(" "));
    if (category === "animals" && isPositive("cave_dwelling") && isPositive("amphibian")) {
      fallbackSearchQueries.push([region, "cave salamander"].filter(Boolean).join(" "));
    }
    if (core.length >= 2) fallbackSearchQueries.push(core.join(" "));
    if (nouns.length > 3) fallbackSearchQueries.push([region, nouns[0], ...nouns.slice(2, 4)].filter(Boolean).join(" "));
    if (fallbackSearchQueries.length === 0 && answers.length >= 4) fallbackSearchQueries.push(nouns[0]);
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
    evidenceSearchQueries: buildEvidenceQueries(category, history),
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
