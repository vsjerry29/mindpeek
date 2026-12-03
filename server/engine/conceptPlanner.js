import { entropy } from "./entropy.js";
import { getCategoryDimensions, getQuestionDefinition, propagateImplications } from "./questionGraph.js";

/**
 * Open-world conceptual hypothesis partitions per category.
 * Allows MindPeek to reason over broad categories, media, taxonomies, and roles
 * even when the true answer is completely missing from the database.
 */
export const CATEGORY_CONCEPT_GROUPS = {
  characters: [
    {
      id: "fictional_live_action_human",
      label: "Live-action fictional TV/film human (hero, detective, or villain)",
      prior: 0.18,
      traits: { fictional: true, human: false, human_species: true, animated: false, live_action: true, comic_character: false },
    },
    {
      id: "fictional_cartoon_anime",
      label: "Animated cartoon or anime character",
      prior: 0.16,
      traits: { fictional: true, human: false, animated: true, live_action: false },
    },
    {
      id: "fictional_superhero_comic",
      label: "Comic-book superhero or supervillain",
      prior: 0.14,
      traits: { fictional: true, human: false, comic_character: true, superhero: true, supernatural_powers: true },
    },
    {
      id: "fictional_book_or_game",
      label: "Book or video-game fictional character",
      prior: 0.1,
      traits: { fictional: true, human: false, animated: false, book_character: true, video_game_character: true },
    },
    {
      id: "real_screen_music_arts",
      label: "Real actor, filmmaker, musician, or writer",
      prior: 0.16,
      traits: { human: true, fictional: false, human_species: true, actor: true, musician: true, director: true, writer: true, athlete: false },
    },
    {
      id: "real_sports_athlete",
      label: "Real sports player or athlete",
      prior: 0.12,
      traits: { human: true, fictional: false, human_species: true, athlete: true, actor: false },
    },
    {
      id: "real_science_politics",
      label: "Real scientist, thinker, or political leader",
      prior: 0.08,
      traits: { human: true, fictional: false, human_species: true, scientist: true, politician: true, athlete: false },
    },
    {
      id: "open_world_other",
      label: "Unseen or non-standard character group",
      prior: 0.06,
      traits: {},
      isResidual: true,
    },
  ],
  animals: [
    {
      id: "wild_terrestrial_herbivore",
      label: "Wild land plant-eating mammal",
      prior: 0.2,
      traits: { animal: true, mammal: true, wild_animal: true, aquatic: false, carnivore: false, herbivore: true, can_fly: false },
    },
    {
      id: "wild_terrestrial_predator",
      label: "Wild land meat-eating mammal",
      prior: 0.18,
      traits: { animal: true, mammal: true, wild_animal: true, aquatic: false, carnivore: true, herbivore: false, can_fly: false },
    },
    {
      id: "domestic_mammal",
      label: "Domesticated pet or farm mammal",
      prior: 0.14,
      traits: { animal: true, mammal: true, domestic_pet: true, aquatic: false, can_fly: false },
    },
    {
      id: "bird_or_flying",
      label: "Flying or flightless bird",
      prior: 0.16,
      traits: { animal: true, bird: true, mammal: false },
    },
    {
      id: "aquatic_marine",
      label: "Aquatic fish, marine mammal, or cephalopod",
      prior: 0.14,
      traits: { animal: true, aquatic: true, can_fly: false },
    },
    {
      id: "reptile_amphibian_invertebrate",
      label: "Reptile, amphibian, or insect",
      prior: 0.12,
      traits: { animal: true, mammal: false, bird: false },
    },
    {
      id: "open_world_other",
      label: "Unseen or rare animal group",
      prior: 0.06,
      traits: { animal: true },
      isResidual: true,
    },
  ],
  objects: [
    {
      id: "electronic_personal_tech",
      label: "Powered electronic or digital device",
      prior: 0.22,
      traits: { physical_object: true, electronic: true, portable: true, ancient_pre1900: false },
    },
    {
      id: "handheld_manual_tool",
      label: "Handheld non-electronic measuring, construction, or craft tool",
      prior: 0.2,
      traits: { physical_object: true, electronic: false, handheld: true, portable: true, construction_tool: true, measuring_tool: true, metallic: true, musical_instrument: false },
    },
    {
      id: "household_kitchen_wearable",
      label: "Everyday household, kitchen, or wearable object",
      prior: 0.24,
      traits: { physical_object: true, electronic: false, household_item: true, larger_than_car: false },
    },
    {
      id: "musical_object",
      label: "Musical instrument",
      prior: 0.14,
      traits: { physical_object: true, musical_instrument: true },
    },
    {
      id: "large_transport_machine",
      label: "Vehicle or large mechanical equipment",
      prior: 0.12,
      traits: { physical_object: true, handheld: false, larger_than_car: true },
    },
    {
      id: "open_world_other",
      label: "Unseen specialized object",
      prior: 0.08,
      traits: { physical_object: true },
      isResidual: true,
    },
  ],
  places: [
    {
      id: "natural_water_landform",
      label: "Natural lake, island, canyon, mountain, or region",
      prior: 0.28,
      traits: { natural_feature: true, human_made: false, sovereign_country: false, city: false },
    },
    {
      id: "historic_monument_fort",
      label: "Human-built monument, temple, castle, or landmark",
      prior: 0.28,
      traits: { human_made: true, natural_feature: false, landmark: true, sovereign_country: false, water_body: false },
    },
    {
      id: "city_or_town",
      label: "City, historic town, or settlement",
      prior: 0.22,
      traits: { human_made: true, natural_feature: false, city: true, sovereign_country: false },
    },
    {
      id: "sovereign_nation",
      label: "Country or sovereign nation",
      prior: 0.14,
      traits: { sovereign_country: true, landmark: false, water_body: false },
    },
    {
      id: "open_world_other",
      label: "Unseen geographical place",
      prior: 0.08,
      traits: {},
      isResidual: true,
    },
  ],
  movies: [
    {
      id: "live_action_drama_crime",
      label: "Live-action drama, crime, or thriller film",
      prior: 0.22,
      traits: { movie: true, tv_series: false, animated: false, live_action: true, genre_drama: true, genre_crime_gangster: true, genre_action_thriller: true },
    },
    {
      id: "live_action_scifi_comedy",
      label: "Live-action sci-fi, fantasy, adventure, or comedy film",
      prior: 0.2,
      traits: { movie: true, tv_series: false, animated: false, live_action: true, genre_scifi_fantasy: true, genre_comedy: true },
    },
    {
      id: "tv_or_streaming_series",
      label: "Live-action or animated TV / streaming series",
      prior: 0.22,
      traits: { tv_series: true, movie: false },
    },
    {
      id: "animated_feature",
      label: "Animated feature film or anime movie",
      prior: 0.16,
      traits: { movie: true, tv_series: false, animated: true, live_action: false },
    },
    {
      id: "regional_world_cinema",
      label: "Regional or non-English cinema",
      prior: 0.12,
      traits: { movie: true, language_english: false, animated: false },
    },
    {
      id: "open_world_other",
      label: "Unseen screen work",
      prior: 0.08,
      traits: {},
      isResidual: true,
    },
  ],
  brands: [
    {
      id: "consumer_tech_brand",
      label: "Consumer technology, hardware, or software brand",
      prior: 0.25,
      traits: { tech_brand: true, food_brand: false, automotive_brand: false },
    },
    {
      id: "apparel_outdoor_watches",
      label: "Apparel, footwear, outdoor gear, or watchmaker brand",
      prior: 0.25,
      traits: { apparel_brand: true, outdoor_gear: true, watch_jewelry: true, tech_brand: false },
    },
    {
      id: "food_beverage_brand",
      label: "Food or beverage company",
      prior: 0.22,
      traits: { food_brand: true, tech_brand: false, apparel_brand: false },
    },
    {
      id: "automotive_mobility_brand",
      label: "Automotive or vehicle manufacturer",
      prior: 0.18,
      traits: { automotive_brand: true, food_brand: false },
    },
    {
      id: "open_world_other",
      label: "Other specialized brand",
      prior: 0.1,
      traits: {},
      isResidual: true,
    },
  ],
  food: [
    {
      id: "savory_hot_main",
      label: "Savory cooked main dish",
      prior: 0.3,
      traits: { savory: true, sweet: false, beverage: false, cooked_hot: true },
    },
    {
      id: "baked_pastry_or_bread",
      label: "Baked bread, flatbread, pancake, or pastry",
      prior: 0.24,
      traits: { beverage: false, baked_bread_pastry: true, cooked_hot: true },
    },
    {
      id: "sweet_dessert_treat",
      label: "Sweet dessert or cold treat",
      prior: 0.2,
      traits: { sweet: true, savory: false, beverage: false },
    },
    {
      id: "beverage_drink",
      label: "Hot or cold beverage",
      prior: 0.14,
      traits: { beverage: true },
    },
    {
      id: "open_world_other",
      label: "Regional or fermented specialty food",
      prior: 0.12,
      traits: { beverage: false },
      isResidual: true,
    },
  ],
  anything: [
    {
      id: "scientific_or_psychological",
      label: "Scientific law, natural phenomenon, or psychological concept",
      prior: 0.22,
      traits: { human: false, fictional: false, animal: false, physical_object: false, abstract_concept: true, scientific_phenomenon: true, psychological_effect: true },
    },
    {
      id: "physical_item_or_place",
      label: "Physical object, landmark, or place",
      prior: 0.22,
      traits: { human: false, animal: false, physical_object: true },
    },
    {
      id: "character_or_person",
      label: "Real person or fictional character",
      prior: 0.22,
      traits: { animal: false, physical_object: false, abstract_concept: false },
    },
    {
      id: "living_creature",
      label: "Animal or living organism",
      prior: 0.14,
      traits: { animal: true, human: false, physical_object: false, abstract_concept: false },
    },
    {
      id: "abstract_game_event_system",
      label: "Game, event, institution, or abstract concept",
      prior: 0.12,
      traits: { human: false, animal: false, physical_object: false, abstract_concept: true },
    },
    {
      id: "open_world_other",
      label: "Open-world residual concept",
      prior: 0.08,
      traits: {},
      isResidual: true,
    },
  ],
};

export const CATEGORY_DIMENSION_PREDICATES = {
  characters: {
    identity: ["human", "fictional", "human_species", "male"],
    medium: ["animated", "live_action", "tv_series", "movie", "comic_character", "video_game_character", "book_character"],
    role: ["villain_antagonist", "hero_protagonist", "criminal_role", "superhero", "team_group"],
    abilities: ["supernatural_powers"],
    career: ["actor", "director", "musician", "athlete", "footballer", "cricketer", "scientist", "politician", "writer"],
    geography: ["origin_north_america", "origin_us", "origin_europe", "origin_asia", "origin_india", "origin_japan", "origin_korea", "origin_uk", "origin_france"],
    era: ["alive", "historical"],
  },
  animals: {
    taxonomy: ["mammal", "bird", "reptile", "amphibian", "fish", "invertebrate", "lays_eggs"],
    habitat: ["aquatic", "wild_animal", "domestic_pet", "farm_animal", "lives_in_groups", "lives_cold_places", "forest_jungle"],
    size: ["larger_than_dog"],
    diet: ["herbivore", "carnivore"],
    appearance: ["has_horns_antlers", "distinctive_nose_snout", "stripes_spots", "has_tail", "has_four_legs"],
    behaviour: ["can_fly", "nocturnal", "venomous_poisonous", "climbs_trees", "fast_runner_swimmer"],
    geography: ["origin_africa", "origin_asia", "origin_europe", "origin_north_america", "origin_south_america", "origin_oceania"],
  },
  objects: {
    mechanism: ["electronic", "optical_lens"],
    size: ["handheld", "portable", "larger_than_car"],
    environment: ["household_item", "kitchen_item", "construction_tool", "outdoor_gear_item"],
    purpose: ["measuring_tool", "musical_instrument", "wearable", "writing_reading", "keeps_time", "sharp_blade"],
    material: ["metallic", "wooden"],
    era: ["ancient_pre1900"],
  },
  places: {
    type: ["natural_feature", "human_made", "island_place", "religious_site"],
    scale: ["sovereign_country", "city", "capital_city", "landmark", "water_body", "big_population"],
    geography: ["origin_europe", "origin_asia", "origin_north_america", "origin_south_america", "origin_africa", "origin_oceania", "english_widely_spoken"],
    environment: ["cold_climate", "warm_tropical", "coastal_sea", "desert_dry", "snow_winter", "near_major_river", "popular_tourist_spot"],
    era: ["ancient_pre1900", "very_old_history"],
  },
  movies: {
    format: ["movie", "tv_series"],
    medium: ["animated", "live_action"],
    genre: ["genre_crime_gangster", "genre_scifi_fantasy", "genre_action_thriller", "genre_drama", "genre_comedy", "genre_horror", "genre_romance"],
    language: ["language_english", "language_tamil", "language_hindi", "language_japanese", "language_korean"],
    era: ["released_after_2010", "released_before_1995", "released_after_2020"],
    geography: ["origin_north_america", "origin_us", "origin_europe", "origin_asia", "origin_india"],
    setting: ["set_in_india", "urban_realistic_setting", "franchise_sequel"],
  },
  brands: {
    industry: ["tech_brand", "apparel_brand", "food_brand", "automotive_brand", "outdoor_gear", "watch_jewelry", "video_games_brand", "sports_brand", "sells_online_digital", "beauty_personal_care", "media_entertainment_brand", "household_appliances", "sold_in_supermarkets"],
    geography: ["origin_north_america", "origin_us", "origin_europe", "origin_asia", "origin_india", "origin_japan", "origin_korea"],
    segment: ["luxury_segment", "everyday_affordable", "named_after_founder"],
    era: ["founded_before_1970", "released_after_2010"],
  },
  food: {
    format: ["beverage", "baked_bread_pastry", "street_food", "eaten_with_hands"],
    taste: ["sweet", "savory", "spicy"],
    ingredients: ["contains_meat", "contains_dairy", "has_rice", "has_noodles_pasta"],
    preparation: ["cooked_hot", "fermented"],
    geography: ["origin_asia", "origin_india", "origin_east_asia", "origin_europe", "origin_north_america"],
  },
  anything: {
    identity: ["human", "fictional", "animal", "physical_object", "abstract_concept", "scientific_phenomenon", "psychological_effect"],
    format: ["movie", "tv_series", "natural_feature", "human_made"],
    medium: ["animated", "live_action"],
    geography: ["origin_north_america", "origin_europe", "origin_asia", "origin_south_america", "origin_africa"],
    mechanism: ["electronic"],
  },
};

function conceptLikelihood(traitVal, answerState) {
  if (answerState === "UNKNOWN" || !answerState) return 1.0;
  if (typeof traitVal !== "boolean") {
    // Residual / flexible groups allow moderate probability rather than collapsing
    return 0.48;
  }
  const match =
    (traitVal === true && (answerState === "YES" || answerState === "PROBABLY_YES")) ||
    (traitVal === false && (answerState === "NO" || answerState === "PROBABLY_NO"));

  if (answerState === "YES") return match ? 0.92 : 0.08;
  if (answerState === "NO") return match ? 0.92 : 0.08;
  if (answerState === "PROBABLY_YES" || answerState === "PROBABLY_NO") return match ? 0.74 : 0.26;
  return 1.0;
}

/**
 * Updates normalized Bayesian beliefs over open-world conceptual hypotheses for a category.
 */
export function updateConceptHypotheses(category = "anything", knownAttributes = {}) {
  const groups = CATEGORY_CONCEPT_GROUPS[category] || CATEGORY_CONCEPT_GROUPS.anything;
  const expanded = propagateImplications(knownAttributes);

  const rawWeights = [];
  for (const group of groups) {
    let weight = Number(group.prior || 0.1);
    for (const [attr, ans] of Object.entries(expanded)) {
      if (!ans || ans === "UNKNOWN") continue;
      // Geographic attributes do not distinguish broad concept groups unless explicitly modeled
      if (attr.startsWith("origin_") || attr.startsWith("language_") || attr === "multi_origin") {
        continue;
      }
      weight *= conceptLikelihood(group.traits?.[attr], ans);
    }
    rawWeights.push({ group, weight });
  }

  const total = rawWeights.reduce((s, r) => s + r.weight, 0) || 1;
  const ranked = rawWeights
    .map((r) => ({
      id: r.group.id,
      label: r.group.label,
      isResidual: Boolean(r.group.isResidual),
      probability: Number((r.weight / total).toFixed(4)),
      traits: r.group.traits,
    }))
    .sort((a, b) => b.probability - a.probability);

  const probs = ranked.map((r) => r.probability);
  const conceptEntropy = Number(entropy(probs).toFixed(4));
  const residualMass = ranked.find((r) => r.isResidual)?.probability || 0;

  return {
    category,
    entropy: conceptEntropy,
    topConcept: ranked[0] || null,
    plausibleConcepts: ranked.filter((c) => c.probability >= 0.07),
    allConcepts: ranked,
    residualMass,
  };
}

/**
 * Computes which semantic dimensions remain unresolved for the active category & evidence state.
 */
export function getUnresolvedSemanticDimensions(category = "anything", knownAttributes = {}) {
  const expanded = propagateImplications(knownAttributes);
  const dimOrder = getCategoryDimensions(category);
  const dimPredMap =
    CATEGORY_DIMENSION_PREDICATES[category] || CATEGORY_DIMENSION_PREDICATES.anything;

  const unresolved = [];
  const resolved = [];

  for (const dim of dimOrder) {
    const preds = dimPredMap[dim] || [];
    const answered = preds.filter((p) => expanded[p] && expanded[p] !== "UNKNOWN");
    const hasPositive = answered.some((p) => expanded[p] === "YES" || expanded[p] === "PROBABLY_YES");

    // In characters: real human resolves human_species implicitly; fictional still leaves medium & role open!
    let isResolved = false;
    if (dim === "identity" && category === "characters") {
      isResolved =
        (expanded.human === "YES" ||
          (expanded.fictional === "YES" && Boolean(expanded.human_species))) &&
        Boolean(expanded.male);
    } else if (dim === "geography") {
      isResolved = preds.some((p) => expanded[p] === "YES" && p !== "origin_north_america" && p !== "origin_europe" && p !== "origin_asia");
    } else if (hasPositive) {
      isResolved = true;
    } else if (preds.length > 0 && answered.length >= Math.min(3, preds.length)) {
      isResolved = true;
    }

    if (isResolved) {
      resolved.push(dim);
    } else {
      unresolved.push({
        dimension: dim,
        answeredCount: answered.length,
        pendingPredicates: preds.filter((p) => !expanded[p]),
      });
    }
  }

  return { unresolved, resolved };
}

/**
 * Measures Shannon information gain of asking `attribute` over the current conceptual hypothesis distribution.
 */
export function evaluateConceptQuestionGain(attribute, conceptState, category = "anything") {
  const concepts = conceptState?.allConcepts || [];
  if (concepts.length <= 1) return 0;

  const currentH = entropy(concepts.map((c) => c.probability));
  const def = getQuestionDefinition(attribute, category);

  // Skip geography splits for concept-level IG unless it directly shapes category concepts
  if (def.topic === "geography") {
    return 0.04;
  }

  let pYes = 0;
  let pNo = 0;
  const yesVec = [];
  const noVec = [];

  for (const c of concepts) {
    const tVal = c.traits?.[attribute];
    let py = 0.5;
    if (tVal === true) py = 0.9;
    else if (tVal === false) py = 0.1;
    const wYes = c.probability * py;
    const wNo = c.probability * (1 - py);
    pYes += wYes;
    pNo += wNo;
    yesVec.push(wYes);
    noVec.push(wNo);
  }

  if (pYes <= 0.01 || pNo <= 0.01) return 0;
  const futureH = pYes * entropy(yesVec) + pNo * entropy(noVec);
  return Number(Math.max(0, currentH - futureH).toFixed(4));
}

/**
 * Determines whether the engine should explore Concept Space, Entity Space, or Hybrid blending.
 */
export function decideReasoningMode({
  category = "anything",
  knownAttributes = {},
  conceptState = null,
  candidatePool = null,
  preDecision = null,
  bestEntityGain = 0,
}) {
  const expanded = propagateImplications(knownAttributes);
  const { unresolved } = getUnresolvedSemanticDimensions(category, expanded);
  const topCandidates = candidatePool?.getRanked?.(3) || [];
  const top1 = topCandidates[0] || null;
  const credibleCount = candidatePool
    ? candidatePool
        .getAll()
        .filter((c) => (c.supportingClues || 0) >= 2 && (c.strongContradictions || 0) === 0).length
    : 0;

  const hasCriticalUnresolvedCore = unresolved.some((u) => {
    if (category === "characters") {
      return (
        u.dimension === "identity" ||
        (expanded.fictional === "YES" && (u.dimension === "medium" || u.dimension === "role"))
      );
    }
    if (category === "animals") return u.dimension === "taxonomy" || u.dimension === "habitat";
    if (category === "objects") return u.dimension === "mechanism" || u.dimension === "size" || u.dimension === "purpose";
    if (category === "places") return u.dimension === "type" || u.dimension === "scale";
    if (category === "movies") return u.dimension === "format" || u.dimension === "medium";
    return u.answeredCount === 0;
  });

  const unknownProb = preDecision?.unknownProbability ?? candidatePool?.getUnknownProbability?.() ?? 0;
  const allTopContradicted =
    topCandidates.length > 0 && topCandidates.every((c) => (c.strongContradictions || 0) > 0);
  const poolWeak =
    credibleCount < 2 ||
    unknownProb >= 0.2 ||
    allTopContradicted ||
    (top1 && (top1.supportingClues || 0) < 2);

  if (poolWeak || (hasCriticalUnresolvedCore && (conceptState?.entropy ?? 0) >= 0.95)) {
    return {
      mode: "concept",
      reason: poolWeak ? "insufficient_credible_entity_coverage" : "unresolved_core_concept_dimensions",
      credibleCount,
      hasCriticalUnresolvedCore,
    };
  }

  if (credibleCount >= 2 && !hasCriticalUnresolvedCore && bestEntityGain >= 0.22) {
    return {
      mode: "entity",
      reason: "credible_candidates_and_core_resolved",
      credibleCount,
      hasCriticalUnresolvedCore,
    };
  }

  return {
    mode: "hybrid",
    reason: "balanced_concept_and_entity_narrowing",
    credibleCount,
    hasCriticalUnresolvedCore,
  };
}
