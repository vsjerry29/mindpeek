import { linksFor, publicLabels } from "./evidenceIndex.js";
import { facetQuestions, domainKeys } from "./facets.js";
import { normalizeAnswer } from "../engine/probability.js";
import { concept, design, discountFor } from "./belief.js";
import { spelling } from "./catalog.js";
import { special } from "./ontology.js";
import {
  getQuestionDefinition,
  getAvailableQuestions,
  getCategoryAttributes,
  COUNTRY_TO_CONTINENT,
  getFocusedAttributes,
} from "../engine/questionGraph.js";
import { evaluateQuestionQualityGate } from "../engine/questionQualityGate.js";
import { resolveCanonicalQuestion } from "../engine/questionRegistry.js";
import { collectCatalogQuestions } from "../engine/adaptiveInquiry.js";

const routes = {
  food_or_drink: "food",
  geographical_place: "places",
  commercial_brand: "brands",
  animal: "animals",
  human: "characters",
  fictional: "characters",
  movie: "movies",
  tv_series: "movies",
  physical_object: "objects",
  abstract_concept: "anything",
  scientific_phenomenon: "anything",
  psychological_effect: "anything",
  table_game: "anything",
  historic_event: "anything",
  festival: "anything",
};
const openings = new Set(Object.keys(routes));
const selectedDomain = (known) =>
  routes[
    Object.keys(routes).find((k) => ["YES", "PROBABLY_YES"].includes(known[k]))
  ];
const concepts = new Set([
  "scientific_phenomenon",
  "psychological_effect",
  "table_game",
  "historic_event",
  "ancient_pre1900",
  "festival",
]);
const vocab = Object.fromEntries(
  Object.keys(domainKeys).map((c) => [
    c,
    new Set([
      ...getCategoryAttributes(c),
      ...domainKeys[c],
      ...(c === "objects" ? ["chemical_element"] : []),
    ]),
  ]),
);
const gameTraits = ["dice", "two_players", "board", "puzzle"];
const chemical =
  /^(gas_element|radioactive|precious_metal|atomic_under_|metallic)/;
const science = new Set([
  ...domainKeys.anything.filter(
    (k) => !gameTraits.includes(k) && k !== "festival",
  ),
  "involves_liquid",
  "involves_vapor",
  "motion_effect",
  "sound_effect",
]);
const parents = {
  musician:
    "violinist sings_pop plays_rock jazz_music classical_music band_member",
  fictional: "magic_user nonhuman_animal wears_mask space_story wd_p1441",
  human: "military royalty nobel business_person activism news_media wd_p108",
  footballer: "midfield goalkeeper defence",
  actor: "filmfare",
  athlete: "ball_sport wd_p54 basketball baseball motor_racing",
  bird: "water_bird flightless",
  mammal: "dog_family bear_family hooves antlers tusks pouch fur",
  musical_instrument: "bowed woodwind brass_wind",
  animated: "animated_3d",
  city: "ancient_city",
  sovereign_country: "federation",
  beverage: "coffee_drink tea_drink",
  movie: "wd_p57 wd_p161",
};
const required = new Map(
  Object.entries(parents).flatMap(([k, children]) =>
    children.split(" ").map((c) => [c, k]),
  ),
);
const topic = (key) => key.replace(/^(wd_p\d+)_.*/, "$1");
function eligible(key, history, category) {
  const known = history.expanded;
  if (history.asked.has(key)) return false;
  if (
    category !== "anything" &&
    ["food_or_drink", "geographical_place", "commercial_brand"].includes(key)
  )
    return false;
  const yes = (k) => ["YES", "PROBABLY_YES"].includes(known[k]);
  if (category === "anything" && history.reconsider && openings.has(key))
    return true;
  const parent = required.get(topic(key));
  if (parent && !yes(parent)) return false;
  if (
    (key === "flightless" && history.asked.has("can_fly")) ||
    (key === "can_fly" && history.asked.has("flightless"))
  )
    return false;
  if (
    ["atomic", "founding"].includes(concept(key)) &&
    [...history.asked].some((k) => concept(k) === concept(key))
  )
    return false;
  if (
    (key === "based_on_book" && known.adaptation === "NO") ||
    (key === "adaptation" && yes("based_on_book"))
  )
    return false;
  if (
    ["basketball", "baseball", "motor_racing"].includes(key) &&
    [
      "footballer",
      "cricketer",
      "racket_sport",
      "running_sport",
      "aquatic_sport",
    ].some(yes)
  )
    return false;
  if (
    key === "ball_sport" &&
    ["footballer", "cricketer", "basketball", "baseball"].some(yes)
  )
    return false;
  if (key === "airline" && known.passenger_transport === "NO") return false;
  if (key === "precious_metal" && known.metallic === "NO") return false;
  if (chemical.test(key) && key !== "metallic" && !yes("chemical_element"))
    return false;
  if (gameTraits.includes(key) && !yes("table_game")) return false;
  if (science.has(key) && !yes("scientific_phenomenon")) return false;
  if (key.startsWith("wd_")) {
    if (
      history.observations.length < 4 ||
      /^wd_p(106|136|131|171|452|17)_/.test(key)
    )
      return false;
    const previous = [...history.asked].filter((k) => k.startsWith("wd_"));
    if (
      previous.length >= 3 ||
      previous.some((k) => topic(k) === topic(key) && known[k] !== "NO")
    )
      return false;
    if (
      category === "anything" &&
      ![
        "movie",
        "tv_series",
        "human",
        "fictional",
        "physical_object",
        "animal",
      ].some(yes)
    )
      return false;
  }
  if (
    (category === "objects" && key === "physical_object") ||
    (category === "animals" && key === "animal")
  )
    return false;
  if (key.startsWith("origin_")) {
    const visited = [...history.asked].filter((k) => k.startsWith("origin_"));
    if (
      visited.length >= 4 ||
      visited.filter((k) => known[k] === "UNKNOWN").length >= 2
    )
      return false;
    if (
      visited.length >= 2 &&
      !yes(COUNTRY_TO_CONTINENT[key]) &&
      !Object.values(COUNTRY_TO_CONTINENT).includes(key)
    )
      return false;
    if (category === "characters" && yes("fictional")) return false;
  }
  if (
    category === "characters" &&
    yes("human") &&
    /^(movie|animated|live_action|detective|comic_character|book_character|magic_user|superhero|tv_series|human_species)$/.test(
      key,
    )
  )
    return false;
  if (
    category === "characters" &&
    yes("fictional") &&
    /^(screenwriter|oscar_person|comedy_performer|philosopher|mathematician|lived_in_ancient_times)$/.test(
      key,
    )
  )
    return false;
  if (
    yes("musical_instrument") &&
    /^(vehicle|wheels|storage_container|medical|cutting|cooking|cleaning)$/.test(
      key,
    )
  )
    return false;
  if (
    yes("sovereign_country") &&
    /^(historic_building|monument|waterfall|protected_area|rail_station|royal_building|religious_site|landmark)$/.test(
      key,
    )
  )
    return false;
  if (
    yes("beverage") &&
    /^(folded_filled|flat_food|layered|fermented_batter|egg_dish|steamed_food|deep_fried)$/.test(
      key,
    )
  )
    return false;
  if (["argentine", "portuguese", "multi_origin"].includes(key)) return false;
  if (
    history.known.musical_instrument === "YES" &&
    /tool|furniture|kitchen_item|sharp_blade|optical_lens|wearable|writing_reading|time_measurement|footwear/.test(
      key,
    )
  )
    return false;
  if (history.known.mammal === "YES" && ["lays_eggs", "can_fly"].includes(key))
    return false;
  if (
    category === "characters" &&
    history.asked.has("fictional") &&
    history.known.fictional === "NO" &&
    key === "human"
  )
    return false;
  if (key === "spiral_horns" && history.known.has_horns_antlers !== "YES")
    return false;
  if (key === "chemical_element" && !["anything", "objects"].includes(category))
    return false;
  if (["table_game", "historic_event"].includes(key) && category !== "anything")
    return false;
  if (yes("chemical_element")) return chemical.test(key);
  if (yes("table_game")) return gameTraits.includes(key);
  if (yes("historic_event"))
    return key === "ancient_pre1900" || key.startsWith("origin_");
  if (yes("scientific_phenomenon")) return science.has(key);
  if (category === "anything") {
    const domain = selectedDomain(known);
    if (!domain) return openings.has(key);
    if (domain === "anything")
      return concepts.has(key) || key.startsWith("dyn_");
    if (openings.has(key))
      return (
        (domain === "objects" && key === "food_or_drink") ||
        (domain === "characters" &&
          yes("fictional") &&
          ["movie", "tv_series"].includes(key))
      );
    if (
      !vocab[domain].has(key) &&
      !key.startsWith("dyn_") &&
      !key.startsWith("wd_") &&
      !key.startsWith("credit_")
    )
      return false;
    category = domain;
  }
  if (
    category === "characters" &&
    /^birth_|^historical$/.test(key) &&
    history.known.human !== "YES"
  )
    return false;
  if (concept(key) === "date" && history.groups.has("date")) {
    // Narrow an established interval only when the new bound falls inside
    // it. An unknown date means the player may not know the era at all.
    const earlier = [...history.asked].filter((k) => concept(k) === "date");
    if (
      earlier.length >= 2 ||
      earlier.some((k) => !["YES", "NO"].includes(known[k]))
    )
      return false;
    const prev = earlier[0];
    const boundary = (k) =>
      Number(k.match(/\d+$/)?.[0]) + (k.includes("after") ? 1 : 0);
    const before = prev.includes("before") === yes(prev);
    if (
      before ? boundary(key) >= boundary(prev) : boundary(key) <= boundary(prev)
    )
      return false;
  }
  if (
    history.groups.has(concept(key)) &&
    ["format", "identity", "animation", "age", "atomic", "founding"].includes(
      concept(key),
    )
  )
    return false;
  return true;
}
function nameCost(answers, key) {
  const names = answers.filter((a) => spelling.has(a.attribute));
  const unknown = names.some((a) => normalizeAnswer(a.answer) === "UNKNOWN");
  if (unknown) return 0;
  if (
    key.includes("length_") &&
    names.some((a) => a.attribute.includes("length_"))
  )
    return 0;
  const recent = answers.slice(-2).every((a) => spelling.has(a.attribute));
  const letter = key.startsWith("spelling_has");
  // Explicit cost for asking about a spelling that the player may not use.
  return (
    (recent ? 0.35 : 1) * (letter ? 0.48 : 1) * (answers.length < 4 ? 0 : 0.29)
  );
}
export async function plan(
  pool,
  belief,
  h,
  session,
  buffered,
  lookup,
  stats = {},
) {
  const { category, answers } = session;
  const remaining = session.maxQuestions - answers.length;
  if (remaining <= 0) return null;
  const options = [];
  const recentMisses = answers
    .slice(-5)
    .filter((a) => normalizeAnswer(a.answer) === "UNKNOWN").length;
  // With only one supporting route and no answerable follow-ups, offer a
  // different broad branch. Never delete the evidence from the posterior.
  if (
    category === "anything" &&
    recentMisses >= 4 &&
    h.observations.filter(
      (o) => !spelling.has(o.key) && [0, 2].includes(o.index),
    ).length <= 1
  )
    h = { ...h, reconsider: true };
  const focus = new Set(getFocusedAttributes(category, h.expanded));
  const skipped = answers.filter(
    (a) =>
      !spelling.has(a.attribute) && normalizeAnswer(a.answer) === "UNKNOWN",
  ).length;
  const factual = answers.filter((a) => !spelling.has(a.attribute)).length;
  // Successful name answers provide no evidence that the player knows
  // more about careers, geography or ingredients.
  const expectedAnswer = (factual + 2 - skipped) / (factual + 2);
  const neglected = new Map();
  for (const a of answers.slice(-6)) {
    if (
      !a.attribute ||
      spelling.has(a.attribute) ||
      normalizeAnswer(a.answer) !== "UNKNOWN"
    )
      continue;
    const cluster = getQuestionDefinition(a.attribute, category).cluster;
    neglected.set(cluster, 1 + (neglected.get(cluster) || 0));
  }
  const declined = answers.some(
    (a) => spelling.has(a.attribute) && normalizeAnswer(a.answer) === "UNKNOWN",
  );
  const available = getAvailableQuestions(
    [...pool.fields.keys()].filter((k) => !spelling.has(k)),
    h.known,
    category,
  );
  const add = (key, cost, source, question) => {
    if (!cost || !key || h.asked.has(key)) return;
    const info = design(
      pool.column(key),
      belief,
      discountFor(concept(key), h.groups.get(concept(key)) || 0),
    );
    if (info.gain < 0.0001) return;
    const payoff = Math.max(
      0,
      info.nextWin - (belief.leaders[0]?.probability || 0),
    );
    // Information is in bits. Utility separately prices answerability and the
    // value of a correct guess next turn as the question budget runs down.
    const stat = stats[key];
    const learned =
      stat?.timesAsked >= 8 ? 1 - Math.min(0.55, stat.unknownRate) : 1;
    const utility =
      learned * cost * (info.gain + payoff * (remaining <= 3 ? 1 : 0.15));
    options.push({ attribute: key, source, question, utility, ...info });
  };
  for (const key of available) {
    if (!eligible(key, h, category)) continue;
    const def = getQuestionDefinition(key, category);
    const related = h.groups.get(concept(key)) || 0;
    const topicCost = 1 / (1 + (neglected.get(def.cluster) || 0));
    const parent = required.get(topic(key));
    const followup = parent || gameTraits.includes(key) || science.has(key);
    const relevance =
      h.reconsider && openings.has(key)
        ? 5
        : followup
          ? 1.25
          : key.startsWith("origin_") && COUNTRY_TO_CONTINENT[key]
            ? h.expanded[COUNTRY_TO_CONTINENT[key]] === "YES"
              ? 1.5
              : 0.68
            : 1;
    add(
      key,
      ((focus.has(key) ? 1.35 : 1) *
        topicCost *
        relevance *
        expectedAnswer *
        (def.answerability ?? 0.85) *
        (def.difficulty === "hard" ? 0.65 : 1)) /
        (1 + (key.startsWith("origin_") ? 0.25 : 1) * related),
      "ontology",
      special[key] || facetQuestions[key] || def.question,
    );
  }
  for (const [key, question] of spelling)
    add(key, nameCost(answers, key), "name", question);
  const catalog = await collectCatalogQuestions(
    {
      category,
      expandedKnown: h.expanded,
      answers: answers.map((a) => ({ ...a, attribute: a.attribute || "" })),
      candidates: {
        getRanked: (n) =>
          belief.leaders
            .slice(0, n)
            .map((l) => ({ ...l, entity: linksFor(l.entity) })),
      },
    },
    async (ids) => {
      const labels = publicLabels(ids);
      const missing = ids.filter((q) => !labels.has(q));
      if (lookup && missing.length)
        for (const [id, name] of await lookup(missing)) labels.set(id, name);
      return labels;
    },
  );
  for (const q of [...catalog, ...buffered]) {
    const key = q.attributeHint;
    if (
      /\b(?:spell(?:ing|ed)?|letters?|vowels?|syllables?|initials?|rhymes?)\b|(?:name|title).{0,22}(?:start|end|word|contain)/i.test(
        q.question,
      )
    )
      continue;
    if (
      key &&
      !spelling.has(key) &&
      eligible(key, h, category) &&
      getAvailableQuestions([key], h.known, category).length
    )
      add(
        key,
        key.startsWith("wd_") ? (declined ? 0.62 : 0.31) : 0.8,
        q._catalogSource || "context",
        q.question,
      );
  }
  const priorIntents = new Set(
    answers.map(
      (a) =>
        resolveCanonicalQuestion(a.question, a.attribute, category).canonicalId,
    ),
  );
  for (const opt of options.sort((a, b) => b.utility - a.utility)) {
    if (opt.source === "name") return opt;
    if (
      recentMisses === 5 &&
      declined &&
      opt.utility < 0.002 &&
      opt.nextWin <= 1.01 * (belief.leaders[0]?.probability || 0)
    )
      continue;
    const gate = evaluateQuestionQualityGate({
      category,
      answers,
      question: opt.question,
      attribute: opt.attribute,
      questionHistory: session.questionHistory,
      knownAttributes: h.known,
      autoSimplify: false,
    });
    if (!gate.valid || priorIntents.has(gate.canonicalId)) continue;
    return {
      ...opt,
      question: gate.question,
      canonicalIntent: gate.canonicalId,
    };
  }
  return null;
}

export function decide(belief, proposal, session, confidence, clues) {
  const remaining = session.maxQuestions - session.answers.length;
  const [top, second] = belief.leaders;
  if (!top || session.wrongGuesses >= 3) return "uncertain";
  if (top.entity.metadata?.trustLevel === "provisional")
    return remaining > 0 && proposal ? "question" : "uncertain";
  const p = top.probability,
    runner = second?.probability || 0;
  if (remaining <= 0 || !proposal) {
    return clues >= 2 && p > 0.005 && belief.other < 0.97
      ? "guess"
      : "uncertain";
  }
  if (clues < 3 || (session.turnsSinceLastGuess === 0 && remaining > 2))
    return "question";
  const next = Math.max(0, proposal.nextWin - p);
  const regret = (runner + belief.other) * (1 + (session.wrongGuesses || 0));
  const price = 0.018 + 0.12 / remaining;
  const stalled =
    session.answers.slice(-4).filter((a) => /know/i.test(a.answer)).length >= 3;
  if (
    stalled &&
    clues >= 5 &&
    p > regret &&
    p > runner * 8 &&
    p > 0.22 &&
    next < price
  )
    return "guess";
  // With spare guesses, asking until the last turn wastes the opportunity
  // to use a rejection. Only spend that option on a supported contender.
  const spare = 2 - (session.wrongGuesses || 0);
  // With few remaining distinctions, a supported guess is itself an
  // informative yes/no query. Compare its information to the best surviving
  // question and retain a guess for the closest competing identity.
  const binaryGain =
    p > 0 && p < 1 ? -p * Math.log2(p) - (1 - p) * Math.log2(1 - p) : 0;
  if (
    spare > 0 &&
    confidence > regret &&
    clues >= 5 &&
    p > 1.5 * runner &&
    p + runner > 0.5 &&
    next < price &&
    proposal.gain < price * binaryGain
  )
    return "guess";
  // A final answer ends a round. Preserve time for a correction when
  // repeated abstentions make the next question unlikely to disambiguate.
  if (
    spare > 0 &&
    remaining <= spare &&
    clues >= 3 &&
    p > 0.005 &&
    belief.other < 0.9 &&
    (stalled || next < p * 0.5)
  )
    return "guess";
  if (
    spare > 0 &&
    remaining <= spare + 1 &&
    confidence > price &&
    p > belief.other &&
    p > 0.08 &&
    (next < price || p > runner * 1.5)
  )
    return "guess";
  if (
    confidence > 0.5 &&
    confidence > regret &&
    next < price &&
    p > runner * 2 &&
    (p > 0.78 || proposal.gain < 0.095 || remaining <= 2)
  )
    return "guess";
  return "question";
}
