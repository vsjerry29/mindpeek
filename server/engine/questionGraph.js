import { normalizeBoolean } from "../knowledge/normalizer.js";
import { normalizeAnswer } from "./probability.js";
import { domainKeys } from "../intelligence/facets.js";
import { DISTINCTIVE_TRAITS } from "../knowledge/traitEvidence.js";
import {
  formatDynamicAttributeQuestion,
  simplifyQuestionText,
  validateSimpleQuestion,
} from "./questionLanguage.js";
import {
  canonicalizeAttributeKey,
  GEOGRAPHY_TREE,
  getGeographyLevel,
} from "./questionRegistry.js";

const ATTRIBUTE_RULES = {
  // Universal / Anything top-level dimensions (fictional never implies non-human species!)
  human: {
    question: "Is your character a real person?",
    topic: "identity",
    cluster: "entity_kind",
    tier: "broad",
    difficulty: "simple",
    categories: ["characters", "anything"],
    priority: 1.0,
    answerability: 0.99,
    implies: ["human_species"],
    excludes: ["fictional", "animal", "physical_object", "abstract_concept"],
  },
  fictional: {
    question: "Is your character fictional?",
    topic: "identity",
    cluster: "entity_kind",
    tier: "broad",
    difficulty: "simple",
    categories: ["characters", "anything"],
    priority: 1.0,
    answerability: 0.99,
    excludes: ["human"],
  },
  human_species: {
    question: "Is your character human?",
    topic: "identity",
    cluster: "species_kind",
    tier: "broad",
    difficulty: "simple",
    categories: ["characters", "anything"],
    priority: 0.98,
    answerability: 0.97,
    requires: {
      human: ["NO", "PROBABLY_NO", undefined],
      fictional: ["YES", "PROBABLY_YES", undefined],
    },
    excludes: ["animal"],
  },
  animal: {
    question: "Is it an animal?",
    topic: "identity",
    cluster: "entity_kind",
    tier: "broad",
    difficulty: "simple",
    categories: ["animals", "anything"],
    priority: 1.0,
    answerability: 0.99,
    excludes: ["human", "physical_object", "abstract_concept"],
  },
  physical_object: {
    question: "Is it something you can touch?",
    topic: "identity",
    cluster: "entity_kind",
    tier: "broad",
    difficulty: "simple",
    categories: ["objects", "anything"],
    priority: 0.98,
    answerability: 0.97,
    excludes: ["human", "animal", "abstract_concept"],
  },
  abstract_concept: {
    question: "Is it an idea, law, or game?",
    topic: "identity",
    cluster: "entity_kind",
    tier: "broad",
    difficulty: "simple",
    categories: ["anything"],
    priority: 0.97,
    answerability: 0.94,
    excludes: [
      "human",
      "fictional",
      "animal",
      "physical_object",
      "movie",
      "tv_series",
      "live_action",
      "animated",
      "language_english",
      "language_tamil",
      "language_hindi",
      "language_japanese",
      "language_korean",
      "released_after_2010",
      "released_before_1995",
      "released_after_2020",
      "urban_realistic_setting",
      "franchise_sequel",
      "luxury_segment",
      "island_place",
      "cold_climate",
      "fermented",
      "spicy",
      "outdoor_gear",
      "watch_jewelry",
      "measuring_tool",
      "construction_tool",
      "kitchen_item",
      "larger_than_dog",
      "larger_than_car",
      "has_horns_antlers",
      "nocturnal",
      "contains_meat",
      "contains_dairy",
      "sweet",
      "savory",
      "beverage",
      "cooked_hot",
      "baked_bread_pastry",
      "eaten_cold",
      "contains_cheese",
      "soup_or_stew",
      "deep_fried",
      "seafood_dish",
      "vegetarian_friendly",
      "breakfast_food",
      "dessert_item",
      "apparel_brand",
      "tech_brand",
      "food_brand",
      "automotive_brand",
      "landmark",
      "sovereign_country",
      "city",
      "water_body",
      "genre_crime_gangster",
      "genre_scifi_fantasy",
      "genre_action_thriller",
      "genre_drama",
      "genre_comedy",
      "genre_horror",
      "genre_romance",
    ],
  },

  // Geography (separated cleanly from spoken language, setting, and filming location; co-productions allowed)
  origin_north_america: {
    question: "Is it from North America?",
    topic: "geography",
    cluster: "origin_continent",
    tier: "broad",
    difficulty: "simple",
    categories: ["movies", "characters", "places", "brands", "food", "anything"],
    priority: 0.95,
    answerability: 0.93,
  },
  origin_us: {
    question: "Is it from the United States?",
    topic: "geography",
    cluster: "origin_country",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["movies", "characters", "places", "brands", "food", "anything"],
    priority: 0.94,
    answerability: 0.94,
    implies: ["origin_north_america"],
    requires: {
      origin_north_america: ["YES", "PROBABLY_YES", undefined],
    },
  },
  origin_canada: {
    question: "Is it from Canada?",
    topic: "geography",
    cluster: "origin_country",
    tier: "narrow",
    difficulty: "simple",
    categories: ["movies", "characters", "places", "brands", "food", "anything"],
    priority: 0.88,
    answerability: 0.94,
    implies: ["origin_north_america"],
    requires: {
      origin_north_america: ["YES", "PROBABLY_YES", undefined],
    },
  },
  origin_europe: {
    question: "Is it from Europe?",
    topic: "geography",
    cluster: "origin_continent",
    tier: "broad",
    difficulty: "simple",
    categories: ["movies", "characters", "places", "brands", "food", "animals", "anything"],
    priority: 0.95,
    answerability: 0.93,
  },
  origin_uk: {
    question: "Is it from the UK?",
    topic: "geography",
    cluster: "origin_country",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["movies", "characters", "places", "brands", "food", "anything"],
    priority: 0.91,
    answerability: 0.93,
    implies: ["origin_europe"],
    requires: {
      origin_europe: ["YES", "PROBABLY_YES", undefined],
    },
  },
  origin_france: {
    question: "Is it from France?",
    topic: "geography",
    cluster: "origin_country",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["movies", "characters", "places", "brands", "food", "anything"],
    priority: 0.89,
    answerability: 0.93,
    implies: ["origin_europe"],
    requires: {
      origin_europe: ["YES", "PROBABLY_YES", undefined],
    },
  },
  origin_germany: {
    question: "Is it from Germany?",
    topic: "geography",
    cluster: "origin_country",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["movies", "characters", "places", "brands", "food", "anything"],
    priority: 0.88,
    answerability: 0.94,
    implies: ["origin_europe"],
    requires: {
      origin_europe: ["YES", "PROBABLY_YES", undefined],
    },
  },
  origin_nordic: {
    question: "Is it from a Nordic country?",
    topic: "geography",
    cluster: "origin_subregion",
    tier: "sub_category",
    difficulty: "moderate",
    categories: ["movies", "characters", "places", "brands", "food", "anything"],
    priority: 0.89,
    answerability: 0.88,
    implies: ["origin_europe"],
    requires: {
      origin_europe: ["YES", "PROBABLY_YES", undefined],
    },
  },
  origin_oceania: {
    question: "Is it from Oceania?",
    questionByCategory: { places: "Is it in Oceania?" },
    topic: "geography",
    cluster: "origin_continent",
    tier: "broad",
    difficulty: "simple",
    categories: ["animals", "places", "characters", "movies", "brands", "food", "anything"],
    priority: 0.88,
    answerability: 0.93,
  },
  multi_origin: {
    question: "Is it linked to multiple countries?",
    topic: "geography",
    cluster: "origin_multi",
    tier: "narrow",
    difficulty: "moderate",
    categories: ["movies", "characters", "brands", "food"],
    priority: 0.65,
    answerability: 0.84,
  },
  origin_asia: {
    question: "Is it from Asia?",
    topic: "geography",
    cluster: "origin_continent",
    tier: "broad",
    difficulty: "simple",
    categories: ["movies", "characters", "places", "brands", "food", "animals", "anything"],
    priority: 0.96,
    answerability: 0.94,
  },
  origin_southeast_asia: {
    question: "Is it from Southeast Asia?",
    questionByCategory: { places: "Is it in Southeast Asia?" },
    topic: "geography",
    cluster: "origin",
    tier: "sub_category",
    categories: ["places", "food", "movies", "brands", "animals", "anything"],
    priority: 0.95,
    implies: ["origin_asia"],
  },
  origin_india: {
    question: "Is it from India?",
    topic: "geography",
    cluster: "origin_country",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["movies", "characters", "places", "brands", "food", "anything"],
    priority: 0.95,
    answerability: 0.96,
    implies: ["origin_asia"],
    requires: {
      origin_asia: ["YES", "PROBABLY_YES", undefined],
    },
  },
  origin_south_india: {
    question: "Is it from South India?",
    topic: "geography",
    cluster: "origin_subregion",
    tier: "narrow",
    difficulty: "moderate",
    categories: ["movies", "characters", "places", "food"],
    priority: 0.92,
    answerability: 0.91,
    implies: ["origin_india", "origin_asia"],
    requires: {
      origin_asia: ["YES", "PROBABLY_YES"],
      origin_india: ["YES", "PROBABLY_YES", undefined],
    },
  },
  origin_east_asia: {
    question: "Is it from East Asia?",
    topic: "geography",
    cluster: "origin_subregion",
    tier: "sub_category",
    difficulty: "moderate",
    categories: ["movies", "characters", "places", "brands", "food"],
    priority: 0.93,
    answerability: 0.92,
    implies: ["origin_asia"],
    requires: {
      origin_asia: ["YES", "PROBABLY_YES", undefined],
    },
  },
  origin_japan: {
    question: "Is it from Japan?",
    topic: "geography",
    cluster: "origin_country",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["movies", "characters", "places", "brands", "food", "anything"],
    priority: 0.93,
    answerability: 0.95,
    implies: ["origin_east_asia", "origin_asia"],
    requires: {
      origin_asia: ["YES", "PROBABLY_YES", undefined],
      origin_east_asia: ["YES", "PROBABLY_YES", undefined],
    },
  },
  origin_korea: {
    question: "Is it from South Korea?",
    topic: "geography",
    cluster: "origin_country",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["movies", "characters", "places", "brands", "food", "anything"],
    priority: 0.91,
    answerability: 0.94,
    implies: ["origin_east_asia", "origin_asia"],
    requires: {
      origin_asia: ["YES", "PROBABLY_YES", undefined],
      origin_east_asia: ["YES", "PROBABLY_YES", undefined],
    },
  },
  origin_sri_lanka: {
    question: "Is it from Sri Lanka?",
    topic: "geography",
    cluster: "origin_country",
    tier: "narrow",
    difficulty: "simple",
    categories: ["movies", "characters", "places", "food", "anything"],
    priority: 0.87,
    answerability: 0.92,
    implies: ["origin_asia"],
    requires: {
      origin_asia: ["YES", "PROBABLY_YES", undefined],
    },
  },
  origin_singapore: {
    question: "Is it from Singapore?",
    topic: "geography",
    cluster: "origin_country",
    tier: "narrow",
    difficulty: "simple",
    categories: ["movies", "characters", "places", "brands", "food", "anything"],
    priority: 0.87,
    answerability: 0.92,
    implies: ["origin_asia"],
    requires: {
      origin_asia: ["YES", "PROBABLY_YES", undefined],
    },
  },
  origin_south_america: {
    question: "Is it from South America?",
    topic: "geography",
    cluster: "origin_continent",
    tier: "broad",
    difficulty: "simple",
    categories: ["characters", "places", "food", "animals", "movies"],
    priority: 0.9,
    answerability: 0.91,
  },
  origin_africa: {
    question: "Is it from Africa?",
    topic: "geography",
    cluster: "origin_continent",
    tier: "broad",
    difficulty: "simple",
    categories: ["animals", "places", "characters", "food"],
    priority: 0.89,
    answerability: 0.92,
  },
  origin_italy: {
    question: "Is it from Italy?",
    topic: "geography",
    cluster: "origin_country",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["movies", "characters", "places", "brands", "food", "anything"],
    priority: 0.88,
    answerability: 0.94,
    implies: ["origin_europe"],
    requires: { origin_europe: ["YES", "PROBABLY_YES", undefined] },
  },
  origin_spain: {
    question: "Is it from Spain?",
    topic: "geography",
    cluster: "origin_country",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["movies", "characters", "places", "brands", "food", "anything"],
    priority: 0.87,
    answerability: 0.93,
    implies: ["origin_europe"],
    requires: { origin_europe: ["YES", "PROBABLY_YES", undefined] },
  },
  origin_russia: {
    question: "Is it from Russia?",
    topic: "geography",
    cluster: "origin_country",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["characters", "places", "movies", "food", "anything"],
    priority: 0.87,
    answerability: 0.93,
    implies: ["origin_europe"],
    requires: { origin_europe: ["YES", "PROBABLY_YES", undefined] },
  },
  origin_china: {
    question: "Is it from China?",
    topic: "geography",
    cluster: "origin_country",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["characters", "places", "movies", "brands", "food", "animals", "anything"],
    priority: 0.9,
    answerability: 0.94,
    implies: ["origin_east_asia", "origin_asia"],
    requires: {
      origin_asia: ["YES", "PROBABLY_YES", undefined],
      origin_east_asia: ["YES", "PROBABLY_YES", undefined],
    },
  },
  origin_brazil: {
    question: "Is it from Brazil?",
    topic: "geography",
    cluster: "origin_country",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["characters", "places", "movies", "food", "animals"],
    priority: 0.87,
    answerability: 0.93,
    implies: ["origin_south_america"],
    requires: { origin_south_america: ["YES", "PROBABLY_YES", undefined] },
  },
  origin_mexico: {
    question: "Is it from Mexico?",
    topic: "geography",
    cluster: "origin_country",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["characters", "places", "movies", "food"],
    priority: 0.86,
    answerability: 0.93,
    implies: ["origin_north_america"],
    requires: { origin_north_america: ["YES", "PROBABLY_YES", undefined] },
  },
  origin_australia: {
    question: "Is it from Australia?",
    topic: "geography",
    cluster: "origin_country",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["characters", "places", "movies", "animals", "brands", "food"],
    priority: 0.87,
    answerability: 0.94,
    implies: ["origin_oceania"],
    requires: { origin_oceania: ["YES", "PROBABLY_YES", undefined] },
  },

  // Story setting & filming location (strictly movies/shows — never ask a real person where their story happens)
  set_in_india: {
    question: "Does the story happen in India?",
    topic: "setting",
    cluster: "story_setting",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["movies"],
    priority: 0.86,
    answerability: 0.91,
  },
  filmed_in_india: {
    question: "Was it filmed in India?",
    topic: "setting",
    cluster: "filming_location",
    tier: "narrow",
    difficulty: "moderate",
    categories: ["movies"],
    priority: 0.82,
    answerability: 0.84,
  },

  // Spoken/produced languages (decoupled from country; blocked for real people in characters category)
  language_english: {
    question: "Is it in English?",
    topic: "language",
    cluster: "spoken_language",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["movies", "anything"],
    priority: 0.95,
    answerability: 0.96,
  },
  language_tamil: {
    question: "Is it a Tamil movie?",
    questionByCategory: {
      movies: "Is it a Tamil movie?",
      anything: "Is it in Tamil?",
    },
    topic: "language",
    cluster: "spoken_language",
    tier: "narrow",
    difficulty: "simple",
    categories: ["movies", "anything"],
    priority: 0.93,
    answerability: 0.95,
  },
  language_hindi: {
    question: "Is it in Hindi?",
    questionByCategory: {
      movies: "Is it a Hindi movie?",
    },
    topic: "language",
    cluster: "spoken_language",
    tier: "narrow",
    difficulty: "simple",
    categories: ["movies", "anything"],
    priority: 0.91,
    answerability: 0.95,
  },
  language_japanese: {
    question: "Is it in Japanese?",
    topic: "language",
    cluster: "spoken_language",
    tier: "narrow",
    difficulty: "simple",
    categories: ["movies", "anything"],
    priority: 0.9,
    answerability: 0.94,
  },
  language_korean: {
    question: "Is it in Korean?",
    topic: "language",
    cluster: "spoken_language",
    tier: "narrow",
    difficulty: "simple",
    categories: ["movies", "anything"],
    priority: 0.9,
    answerability: 0.94,
  },

  // Characters (supports multi-profession entities — zero artificial mutual exclusions across careers!)
  alive: {
    question: "Is your character still alive?",
    topic: "era",
    cluster: "person_era",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["characters"],
    priority: 0.92,
    answerability: 0.91,
    requires: { human: ["YES", "PROBABLY_YES"] },
  },
  male: {
    question: "Is your character male?",
    topic: "identity",
    cluster: "person_gender",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["characters", "anything"],
    priority: 0.87,
    answerability: 0.96,
    requires: { animal: ["NO", "PROBABLY_NO", undefined], physical_object: ["NO", "PROBABLY_NO", undefined] },
  },
  athlete: {
    question: "Is your character an athlete?",
    topic: "career",
    cluster: "career_sports",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["characters"],
    priority: 0.92,
    answerability: 0.97,
    requires: { human: ["YES", "PROBABLY_YES"] },
    implies: ["human"],
  },
  footballer: {
    question: "Does your character play football?",
    topic: "career",
    cluster: "career_sports",
    tier: "narrow",
    difficulty: "simple",
    categories: ["characters"],
    priority: 0.94,
    answerability: 0.97,
    requires: { athlete: ["YES", "PROBABLY_YES"] },
    implies: ["athlete", "human"],
  },
  cricketer: {
    question: "Does your character play cricket?",
    topic: "career",
    cluster: "career_sports",
    tier: "narrow",
    difficulty: "simple",
    categories: ["characters"],
    priority: 0.91,
    answerability: 0.97,
    requires: { athlete: ["YES", "PROBABLY_YES"] },
    implies: ["athlete", "human"],
  },
  actor: {
    question: "Is your character an actor?",
    topic: "career",
    cluster: "career_film",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["characters"],
    priority: 0.9,
    answerability: 0.96,
    requires: { human: ["YES", "PROBABLY_YES"] },
    implies: ["human"],
  },
  director: {
    question: "Is your character a movie director?",
    topic: "career",
    cluster: "career_film",
    tier: "narrow",
    difficulty: "simple",
    categories: ["characters"],
    priority: 0.87,
    answerability: 0.94,
    requires: { human: ["YES", "PROBABLY_YES"] },
    implies: ["human"],
  },
  musician: {
    question: "Is your character a musician or singer?",
    topic: "career",
    cluster: "career_music",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["characters"],
    priority: 0.9,
    answerability: 0.96,
    requires: { human: ["YES", "PROBABLY_YES"] },
    implies: ["human"],
  },
  scientist: {
    question: "Is your character a scientist?",
    topic: "career",
    cluster: "career_science",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["characters"],
    priority: 0.9,
    answerability: 0.95,
    requires: { human: ["YES", "PROBABLY_YES"] },
    implies: ["human"],
  },
  politician: {
    question: "Is your character a politician or leader?",
    topic: "career",
    cluster: "career_politics",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["characters"],
    priority: 0.88,
    answerability: 0.94,
    requires: { human: ["YES", "PROBABLY_YES"] },
    implies: ["human"],
  },
  head_of_state: {
    question: "Is your character a current president or prime minister?",
    topic: "career",
    cluster: "career_politics_role",
    tier: "narrow",
    difficulty: "simple",
    categories: ["characters"],
    priority: 0.85,
    answerability: 0.91,
    requires: {
      human: ["YES", "PROBABLY_YES"],
      fictional: ["NO", undefined],
      politician: ["YES", "PROBABLY_YES"],
    },
    implies: ["politician", "human"],
  },
  writer: {
    question: "Is your character a writer or author?",
    topic: "career",
    cluster: "career_arts",
    tier: "narrow",
    difficulty: "simple",
    categories: ["characters"],
    priority: 0.86,
    answerability: 0.93,
    requires: { human: ["YES", "PROBABLY_YES"] },
    implies: ["human"],
  },
  argentine: {
    question: "Is your character from Argentina?",
    topic: "geography",
    cluster: "origin_country",
    tier: "narrow",
    difficulty: "simple",
    categories: ["characters"],
    priority: 0.87,
    answerability: 0.94,
    requires: {
      human: ["YES", "PROBABLY_YES"],
      origin_south_america: ["YES", "PROBABLY_YES", undefined],
    },
    implies: ["origin_south_america"],
  },
  portuguese: {
    question: "Is your character from Portugal?",
    topic: "geography",
    cluster: "origin_country",
    tier: "narrow",
    difficulty: "simple",
    categories: ["characters"],
    priority: 0.87,
    answerability: 0.94,
    requires: {
      human: ["YES", "PROBABLY_YES"],
      origin_europe: ["YES", "PROBABLY_YES", undefined],
    },
    implies: ["origin_europe"],
  },
  superhero: {
    question: "Is your character a superhero?",
    topic: "fiction",
    cluster: "fiction_role",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["characters"],
    priority: 0.93,
    answerability: 0.97,
    requires: { fictional: ["YES", "PROBABLY_YES"] },
    implies: ["fictional"],
  },
  marvel: {
    question: "Is your character from Marvel?",
    topic: "fiction",
    cluster: "fiction_universe",
    tier: "narrow",
    difficulty: "simple",
    categories: ["characters"],
    priority: 0.88,
    answerability: 0.95,
    requires: { fictional: ["YES", "PROBABLY_YES"] },
    implies: ["fictional"],
  },
  dc: {
    question: "Is your character from DC?",
    topic: "fiction",
    cluster: "fiction_universe",
    tier: "narrow",
    difficulty: "simple",
    categories: ["characters"],
    priority: 0.88,
    answerability: 0.95,
    requires: { fictional: ["YES", "PROBABLY_YES"] },
    implies: ["fictional"],
  },
  comic_character: {
    question: "Is your character from comics or manga?",
    topic: "medium",
    cluster: "fiction_medium",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["characters"],
    priority: 0.9,
    answerability: 0.94,
    requires: {
      human: ["NO", "PROBABLY_NO", undefined],
      fictional: ["YES", "PROBABLY_YES", undefined],
    },
    implies: ["fictional"],
  },
  live_action: {
    question: "Is your character from live-action?",
    questionByCategory: {
      characters: "Is it played by a real actor?",
      movies: "Is it live-action?",
    },
    topic: "medium",
    cluster: "visual_style",
    tier: "broad",
    difficulty: "simple",
    categories: ["characters", "movies"],
    priority: 0.96,
    answerability: 0.97,
    requires: {
      human: ["NO", "PROBABLY_NO", undefined],
      fictional: ["YES", "PROBABLY_YES", undefined],
      animated: ["NO", "PROBABLY_NO", undefined],
    },
    excludes: ["animated"],
  },
  video_game_character: {
    question: "Is your character from a video game?",
    topic: "medium",
    cluster: "fiction_medium",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["characters"],
    priority: 0.9,
    answerability: 0.97,
    requires: {
      human: ["NO", "PROBABLY_NO", undefined],
      fictional: ["YES", "PROBABLY_YES", undefined],
    },
    implies: ["fictional"],
  },
  book_character: {
    question: "Is your character from a book?",
    topic: "medium",
    cluster: "fiction_medium",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["characters"],
    priority: 0.89,
    answerability: 0.95,
    requires: {
      human: ["NO", "PROBABLY_NO", undefined],
      fictional: ["YES", "PROBABLY_YES", undefined],
    },
    implies: ["fictional"],
  },
  villain_antagonist: {
    question: "Is your character a bad guy or villain?",
    topic: "role",
    cluster: "morality_role",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["characters"],
    priority: 0.94,
    answerability: 0.96,
    requires: {
      human: ["NO", "PROBABLY_NO", undefined],
      fictional: ["YES", "PROBABLY_YES", undefined],
    },
    implies: ["fictional"],
    excludes: ["hero_protagonist"],
  },
  hero_protagonist: {
    question: "Is your character a good guy or hero?",
    topic: "role",
    cluster: "morality_role",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["characters"],
    priority: 0.91,
    answerability: 0.95,
    requires: {
      human: ["NO", "PROBABLY_NO", undefined],
      fictional: ["YES", "PROBABLY_YES", undefined],
    },
    implies: ["fictional"],
    excludes: ["villain_antagonist"],
  },
  criminal_role: {
    question: "Does your character commit serious crimes?",
    topic: "role",
    cluster: "narrative_behavior",
    tier: "narrow",
    difficulty: "simple",
    categories: ["characters"],
    priority: 0.92,
    answerability: 0.94,
    requires: {
      fictional: ["YES", "PROBABLY_YES", undefined],
    },
  },
  supernatural_powers: {
    question: "Does your character have superpowers or magic?",
    topic: "abilities",
    cluster: "character_power",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["characters"],
    priority: 0.94,
    answerability: 0.97,
    requires: {
      human: ["NO", "PROBABLY_NO", undefined],
      fictional: ["YES", "PROBABLY_YES", undefined],
    },
    implies: ["fictional"],
  },

  // Movies & TV (also allows medium classification for fictional characters)
  tv_series: {
    question: "Is it a TV show?",
    questionByCategory: {
      characters: "Is your character from a TV show?",
      movies: "Is it a TV show?",
      anything: "Is it a TV show?",
    },
    topic: "medium",
    cluster: "screen_format",
    tier: "broad",
    difficulty: "simple",
    categories: ["movies", "characters", "anything"],
    priority: 0.96,
    answerability: 0.97,
    requires: {
      human: ["NO", "PROBABLY_NO", undefined],
    },
    excludes: ["movie"],
  },
  movie: {
    question: "Is it a movie?",
    questionByCategory: {
      characters: "Is your character mainly from movies?",
      movies: "Is it a movie?",
    },
    topic: "medium",
    cluster: "screen_format",
    tier: "broad",
    difficulty: "simple",
    categories: ["movies", "characters"],
    priority: 0.95,
    answerability: 0.98,
    requires: {
      human: ["NO", "PROBABLY_NO", undefined],
    },
    excludes: ["tv_series"],
  },
  animated: {
    question: "Is it animated?",
    questionByCategory: {
      characters: "Is your character from a cartoon or anime?",
      movies: "Is it animated?",
    },
    topic: "medium",
    cluster: "visual_style",
    tier: "broad",
    difficulty: "simple",
    categories: ["movies", "characters"],
    priority: 0.97,
    answerability: 0.98,
    requires: {
      human: ["NO", "PROBABLY_NO", undefined],
    },
    excludes: ["live_action"],
  },
  anime_character: {
    question: "Is your character from an anime?",
    topic: "medium",
    cluster: "visual_style",
    tier: "sub_category",
    categories: ["characters"],
    priority: 0.97,
    answerability: 0.98,
    requires: { animated: ["YES", "PROBABLY_YES", undefined], human: ["NO", "PROBABLY_NO", undefined] },
    implies: ["animated", "fictional"],
  },
  released_after_2010: {
    question: "Did it come out after 2010?",
    questionByCategory: { brands: "Was the brand founded after 2010?" },
    topic: "era",
    cluster: "release_era",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["movies", "brands", "anything"],
    priority: 0.89,
    answerability: 0.87,
    excludes: ["released_before_1995"],
  },
  released_before_1995: {
    question: "Did it come out before 1995?",
    topic: "era",
    cluster: "release_era",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["movies"],
    priority: 0.86,
    answerability: 0.86,
    excludes: ["released_after_2010", "released_after_2020"],
  },
  released_after_2020: {
    question: "Did it come out after 2020?",
    topic: "era",
    cluster: "release_era",
    tier: "narrow",
    difficulty: "simple",
    categories: ["movies"],
    priority: 0.84,
    answerability: 0.87,
    implies: ["released_after_2010"],
    excludes: ["released_before_1995"],
  },
  genre_crime_gangster: {
    question: "Is it about crime or gangsters?",
    topic: "genre",
    cluster: "genre",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["movies"],
    priority: 0.91,
    answerability: 0.94,
  },
  genre_scifi_fantasy: {
    question: "Is it sci-fi or fantasy?",
    topic: "genre",
    cluster: "genre",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["movies"],
    priority: 0.91,
    answerability: 0.95,
  },
  genre_action_thriller: {
    question: "Is it action or thriller?",
    topic: "genre",
    cluster: "genre",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["movies"],
    priority: 0.88,
    answerability: 0.93,
  },
  genre_comedy: {
    question: "Is it a comedy?",
    topic: "genre",
    cluster: "genre",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["movies"],
    priority: 0.87,
    answerability: 0.94,
  },
  genre_drama: {
    question: "Is it a drama?",
    topic: "genre",
    cluster: "genre",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["movies"],
    priority: 0.86,
    answerability: 0.91,
  },
  genre_horror: {
    question: "Is it a horror movie?",
    questionByCategory: { movies: "Is it scary or horror?" },
    topic: "genre",
    cluster: "genre",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["movies"],
    priority: 0.86,
    answerability: 0.95,
  },
  genre_romance: {
    question: "Is it a love story?",
    topic: "genre",
    cluster: "genre",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["movies"],
    priority: 0.84,
    answerability: 0.93,
  },
  urban_realistic_setting: {
    question: "Is it set in a real city?",
    topic: "setting",
    cluster: "story_setting",
    tier: "narrow",
    difficulty: "simple",
    categories: ["movies"],
    priority: 0.85,
    answerability: 0.89,
  },
  franchise_sequel: {
    question: "Is it part of a movie series?",
    topic: "format",
    cluster: "franchise",
    tier: "narrow",
    difficulty: "simple",
    categories: ["movies"],
    priority: 0.84,
    answerability: 0.9,
  },

  // Animals
  mammal: {
    question: "Is it a mammal?",
    topic: "taxonomy",
    cluster: "animal_taxonomy",
    tier: "broad",
    difficulty: "simple",
    categories: ["animals"],
    priority: 0.97,
    answerability: 0.95,
    implies: ["animal"],
    excludes: ["bird", "reptile", "amphibian", "fish", "invertebrate"],
  },
  bird: {
    question: "Is it a bird?",
    topic: "taxonomy",
    cluster: "animal_taxonomy",
    tier: "broad",
    difficulty: "simple",
    categories: ["animals"],
    priority: 0.95,
    answerability: 0.98,
    implies: ["animal"],
    excludes: ["mammal", "reptile", "amphibian", "fish", "invertebrate"],
  },
  reptile: {
    question: "Is it a reptile?",
    topic: "taxonomy",
    cluster: "animal_taxonomy",
    tier: "broad",
    difficulty: "simple",
    categories: ["animals"],
    priority: 0.93,
    answerability: 0.94,
    implies: ["animal"],
    excludes: ["mammal", "bird", "amphibian", "fish", "invertebrate"],
  },
  amphibian: {
    question: "Is it an amphibian?",
    topic: "taxonomy",
    cluster: "animal_taxonomy",
    tier: "broad",
    difficulty: "moderate",
    categories: ["animals"],
    priority: 0.9,
    answerability: 0.89,
    implies: ["animal"],
    excludes: ["mammal", "bird", "reptile", "fish", "invertebrate"],
  },
  fish: {
    question: "Is it a fish?",
    topic: "taxonomy",
    cluster: "animal_taxonomy",
    tier: "broad",
    difficulty: "simple",
    categories: ["animals"],
    priority: 0.92,
    answerability: 0.97,
    implies: ["animal"],
    excludes: ["mammal", "bird", "reptile", "amphibian", "invertebrate"],
  },
  invertebrate: {
    question: "Is it an animal without a backbone?",
    topic: "taxonomy",
    cluster: "animal_taxonomy",
    tier: "broad",
    difficulty: "simple",
    categories: ["animals"],
    priority: 0.9,
    answerability: 0.95,
    implies: ["animal"],
    excludes: ["mammal", "bird", "reptile", "amphibian", "fish"],
  },
  aquatic: {
    question: "Does it live in water?",
    topic: "habitat",
    cluster: "animal_habitat",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["animals"],
    priority: 0.94,
    answerability: 0.97,
  },
  wild_animal: {
    question: "Does it live in the wild?",
    topic: "habitat",
    cluster: "animal_habitat",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["animals"],
    priority: 0.91,
    answerability: 0.96,
  },
  carnivore: {
    question: "Does it mostly eat meat?",
    topic: "diet",
    cluster: "animal_diet",
    tier: "narrow",
    difficulty: "simple",
    categories: ["animals"],
    priority: 0.88,
    answerability: 0.92,
  },
  larger_than_dog: {
    question: "Is it bigger than a dog?",
    topic: "size",
    cluster: "animal_size",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["animals"],
    priority: 0.91,
    answerability: 0.96,
  },
  can_fly: {
    question: "Can it fly?",
    topic: "behaviour",
    cluster: "animal_ability",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["animals"],
    priority: 0.9,
    answerability: 0.98,
  },
  herbivore: {
    question: "Does it mainly eat plants?",
    topic: "diet",
    cluster: "animal_diet",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["animals"],
    priority: 0.91,
    answerability: 0.93,
    excludes: ["carnivore"],
  },
  domestic_pet: {
    question: "Do people keep it as a pet?",
    topic: "habitat",
    cluster: "animal_habitat",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["animals"],
    priority: 0.9,
    answerability: 0.97,
  },
  has_horns_antlers: {
    question: "Does it have horns or antlers?",
    topic: "appearance",
    cluster: "animal_anatomy",
    tier: "narrow",
    difficulty: "simple",
    categories: ["animals"],
    priority: 0.89,
    answerability: 0.94,
    requires: { bird: ["NO", undefined], fish: ["NO", undefined], invertebrate: ["NO", undefined] },
  },
  nocturnal: {
    question: "Is it mostly active at night?",
    topic: "behaviour",
    cluster: "animal_behavior",
    tier: "narrow",
    difficulty: "simple",
    categories: ["animals"],
    priority: 0.87,
    answerability: 0.9,
  },

  // Objects
  electronic: {
    question: "Does it need electricity?",
    topic: "mechanism",
    cluster: "object_power",
    tier: "broad",
    difficulty: "simple",
    categories: ["objects", "anything"],
    priority: 0.97,
    answerability: 0.98,
    implies: ["physical_object"],
  },
  handheld: {
    question: "Can you hold it in one hand?",
    topic: "size",
    cluster: "object_size",
    tier: "broad",
    difficulty: "simple",
    categories: ["objects"],
    priority: 0.95,
    answerability: 0.98,
    implies: ["physical_object"],
  },
  portable: {
    question: "Can you easily carry it around?",
    topic: "size",
    cluster: "object_size",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["objects"],
    priority: 0.9,
    answerability: 0.95,
  },
  larger_than_car: {
    question: "Is it bigger than a car?",
    topic: "size",
    cluster: "object_size",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["objects", "places"],
    priority: 0.87,
    answerability: 0.95,
  },
  metallic: {
    question: "Is it mostly metal?",
    topic: "material",
    cluster: "object_material",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["objects"],
    priority: 0.86,
    answerability: 0.91,
  },
  musical_instrument: {
    question: "Does it play music?",
    topic: "purpose",
    cluster: "object_use",
    tier: "narrow",
    difficulty: "simple",
    categories: ["objects"],
    priority: 0.88,
    answerability: 0.97,
  },
  household_item: {
    question: "Do people keep it at home?",
    topic: "environment",
    cluster: "object_place",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["objects"],
    priority: 0.9,
    answerability: 0.95,
  },
  wearable: {
    question: "Can you wear it?",
    topic: "purpose",
    cluster: "object_use",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["objects"],
    priority: 0.88,
    answerability: 0.97,
  },
  measuring_tool: {
    question: "Does it measure size, weight, or angle?",
    topic: "purpose",
    cluster: "object_use",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["objects"],
    priority: 0.9,
    answerability: 0.94,
  },
  construction_tool: {
    question: "Do builders or workers use it?",
    topic: "environment",
    cluster: "object_place",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["objects"],
    priority: 0.89,
    answerability: 0.94,
  },
  kitchen_item: {
    question: "Is it used in a kitchen?",
    topic: "environment",
    cluster: "object_place",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["objects"],
    priority: 0.91,
    answerability: 0.96,
  },
  ancient_pre1900: {
    question: "Did people use it before 1900?",
    questionByCategory: {
      anything: "Was it known before 1900?",
      places: "Was it known before 1900?",
      objects: "Did people use it before 1900?",
    },
    topic: "era",
    cluster: "historical_era",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["objects", "places"],
    priority: 0.87,
    answerability: 0.89,
  },

  // Places
  natural_feature: {
    question: "Is it made by nature?",
    topic: "type",
    cluster: "place_kind",
    tier: "broad",
    difficulty: "simple",
    categories: ["places", "anything"],
    priority: 0.97,
    answerability: 0.98,
    excludes: ["human_made"],
  },
  human_made: {
    question: "Did humans build it?",
    topic: "type",
    cluster: "place_kind",
    tier: "broad",
    difficulty: "simple",
    categories: ["places", "anything"],
    priority: 0.94,
    answerability: 0.98,
    excludes: ["natural_feature"],
  },
  sovereign_country: {
    question: "Is it a country?",
    topic: "scale",
    cluster: "place_scale",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["places"],
    priority: 0.94,
    answerability: 0.99,
    excludes: ["landmark", "water_body", "city"],
  },
  city: {
    question: "Is it a city or town?",
    topic: "scale",
    cluster: "place_scale",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["places"],
    priority: 0.93,
    answerability: 0.98,
    excludes: ["sovereign_country", "water_body"],
  },
  landmark: {
    question: "Is it a famous building or landmark?",
    topic: "scale",
    cluster: "place_scale",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["places"],
    priority: 0.92,
    answerability: 0.96,
  },
  water_body: {
    question: "Is it a lake, river, or sea?",
    topic: "geography",
    cluster: "place_scale",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["places"],
    priority: 0.91,
    answerability: 0.97,
    implies: ["natural_feature"],
  },

  // Brands (multi-industry brands like Sony/Xiaomi/Apple allowed — zero rigid mutual exclusions)
  tech_brand: {
    question: "Is it a tech brand?",
    topic: "industry",
    cluster: "brand_industry",
    tier: "broad",
    difficulty: "simple",
    categories: ["brands"],
    priority: 0.96,
    answerability: 0.97,
  },
  apparel_brand: {
    question: "Does it make clothes or shoes?",
    topic: "industry",
    cluster: "brand_industry",
    tier: "broad",
    difficulty: "simple",
    categories: ["brands"],
    priority: 0.94,
    answerability: 0.97,
  },
  food_brand: {
    question: "Is it a food or drink brand?",
    topic: "industry",
    cluster: "brand_industry",
    tier: "broad",
    difficulty: "simple",
    categories: ["brands"],
    priority: 0.94,
    answerability: 0.97,
  },
  automotive_brand: {
    question: "Does it make cars or bikes?",
    topic: "industry",
    cluster: "brand_industry",
    tier: "broad",
    difficulty: "simple",
    categories: ["brands"],
    priority: 0.92,
    answerability: 0.98,
  },
  luxury_segment: {
    question: "Is it an expensive luxury brand?",
    topic: "segment",
    cluster: "brand_tier",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["brands"],
    priority: 0.87,
    answerability: 0.9,
  },

  // Food (sweet & savory can coexist — no forced exclusion!)
  sweet: {
    question: "Does it taste sweet?",
    topic: "taste",
    cluster: "food_taste",
    tier: "broad",
    difficulty: "simple",
    categories: ["food"],
    priority: 0.97,
    answerability: 0.97,
  },
  savory: {
    question: "Is it a salty or spicy food?",
    topic: "taste",
    cluster: "food_taste",
    tier: "broad",
    difficulty: "simple",
    categories: ["food"],
    priority: 0.95,
    answerability: 0.96,
  },
  beverage: {
    question: "Is it a drink?",
    topic: "format",
    cluster: "food_format",
    tier: "broad",
    difficulty: "simple",
    categories: ["food"],
    priority: 0.95,
    answerability: 0.99,
  },
  contains_meat: {
    question: "Does it have meat or fish?",
    topic: "ingredients",
    cluster: "food_ingredients",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["food"],
    priority: 0.91,
    answerability: 0.94,
  },
  contains_dairy: {
    question: "Does it have milk or cheese?",
    topic: "ingredients",
    cluster: "food_ingredients",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["food"],
    priority: 0.89,
    answerability: 0.92,
  },
  cooked_hot: {
    question: "Do people eat it hot?",
    topic: "preparation",
    cluster: "food_prep",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["food"],
    priority: 0.89,
    answerability: 0.95,
  },
  fermented: {
    question: "Is it fermented food?",
    topic: "preparation",
    cluster: "food_prep",
    tier: "narrow",
    difficulty: "moderate",
    categories: ["food"],
    priority: 0.84,
    answerability: 0.86,
  },
  baked_bread_pastry: {
    question: "Is it baked bread or pastry?",
    topic: "format",
    cluster: "food_format",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["food"],
    priority: 0.91,
    answerability: 0.96,
  },
  scientific_phenomenon: {
    question: "Is it a scientific law or effect?",
    topic: "identity",
    cluster: "concept_domain",
    tier: "broad",
    difficulty: "simple",
    categories: ["anything"],
    priority: 0.93,
    answerability: 0.93,
    implies: ["abstract_concept"],
  },
  psychological_effect: {
    question: "Is it how human minds work?",
    topic: "identity",
    cluster: "concept_domain",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["anything"],
    priority: 0.88,
    answerability: 0.88,
    implies: ["abstract_concept"],
  },
  island_place: {
    question: "Is it on an island?",
    topic: "type",
    cluster: "place_geography_type",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["places"],
    priority: 0.9,
    answerability: 0.95,
  },
  cold_climate: {
    question: "Is it in a very cold place?",
    topic: "environment",
    cluster: "place_climate",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["places"],
    priority: 0.89,
    answerability: 0.94,
  },
  outdoor_gear: {
    question: "Does it sell outdoor or travel gear?",
    topic: "industry",
    cluster: "brand_industry",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["brands"],
    priority: 0.9,
    answerability: 0.94,
  },
  watch_jewelry: {
    question: "Is it known for watches?",
    topic: "industry",
    cluster: "brand_industry",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["brands"],
    priority: 0.89,
    answerability: 0.95,
  },
  // Richer simple deterministic traits across sparse categories
  lays_eggs: {
    question: "Does it lay eggs?",
    topic: "taxonomy",
    cluster: "animal_reproduction",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["animals"],
    priority: 0.91,
    answerability: 0.94,
    implies: ["animal"],
  },
  venomous_poisonous: {
    question: "Is it poisonous or venomous?",
    topic: "behaviour",
    cluster: "animal_defense",
    tier: "narrow",
    difficulty: "simple",
    categories: ["animals"],
    priority: 0.85,
    answerability: 0.9,
  },
  distinctive_nose_snout: {
    question: "Does it have a long or special nose?",
    topic: "appearance",
    cluster: "animal_anatomy",
    tier: "narrow",
    difficulty: "simple",
    categories: ["animals"],
    priority: 0.86,
    answerability: 0.92,
  },
  lives_in_groups: {
    question: "Does it live in big groups?",
    topic: "behaviour",
    cluster: "animal_behavior",
    tier: "narrow",
    difficulty: "simple",
    categories: ["animals"],
    priority: 0.82,
    answerability: 0.88,
  },
  stripes_spots: {
    question: "Does it have stripes or spots?",
    topic: "appearance",
    cluster: "animal_anatomy",
    tier: "narrow",
    difficulty: "simple",
    categories: ["animals"],
    priority: 0.83,
    answerability: 0.91,
  },
  has_tail: {
    question: "Does it have a tail?",
    topic: "appearance",
    cluster: "animal_anatomy",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["animals"],
    priority: 0.85,
    answerability: 0.96,
  },
  has_four_legs: {
    question: "Does it walk on four legs?",
    topic: "appearance",
    cluster: "animal_locomotion",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["animals"],
    priority: 0.87,
    answerability: 0.97,
    requires: { bird: ["NO", undefined], fish: ["NO", undefined] },
  },
  farm_animal: {
    question: "Do people raise it on farms?",
    topic: "habitat",
    cluster: "animal_habitat",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["animals"],
    priority: 0.86,
    answerability: 0.96,
  },
  climbs_trees: {
    question: "Can it climb trees?",
    topic: "behaviour",
    cluster: "animal_ability",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["animals"],
    priority: 0.84,
    answerability: 0.93,
    requires: { fish: ["NO", undefined] },
  },
  lives_cold_places: {
    question: "Does it live in cold or snowy places?",
    topic: "habitat",
    cluster: "animal_climate",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["animals"],
    priority: 0.85,
    answerability: 0.93,
  },
  forest_jungle: {
    question: "Does it live in forests or jungles?",
    topic: "habitat",
    cluster: "animal_biome",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["animals"],
    priority: 0.86,
    answerability: 0.93,
  },
  fast_runner_swimmer: {
    question: "Is it famous for moving very fast?",
    topic: "behaviour",
    cluster: "animal_speed",
    tier: "narrow",
    difficulty: "simple",
    categories: ["animals"],
    priority: 0.82,
    answerability: 0.9,
  },
  wooden: {
    question: "Is it often made of wood?",
    topic: "material",
    cluster: "object_material",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["objects"],
    priority: 0.85,
    answerability: 0.92,
    implies: ["physical_object"],
  },
  sharp_blade: {
    question: "Does it have a sharp edge or point?",
    topic: "appearance",
    cluster: "object_shape",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["objects"],
    priority: 0.85,
    answerability: 0.94,
  },
  writing_reading: {
    question: "Do people use it to write or read?",
    topic: "purpose",
    cluster: "object_use",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["objects"],
    priority: 0.86,
    answerability: 0.96,
  },
  keeps_time: {
    question: "Does it keep or measure time?",
    topic: "purpose",
    cluster: "object_use",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["objects"],
    priority: 0.86,
    answerability: 0.94,
  },
  optical_lens: {
    question: "Does it have glass lenses to look through?",
    topic: "mechanism",
    cluster: "object_optics",
    tier: "narrow",
    difficulty: "simple",
    categories: ["objects"],
    priority: 0.84,
    answerability: 0.94,
  },
  outdoor_gear_item: {
    question: "Do people mostly use it outdoors?",
    topic: "environment",
    cluster: "object_place",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["objects"],
    priority: 0.84,
    answerability: 0.93,
  },
  coastal_sea: {
    question: "Is it right next to an ocean or sea?",
    topic: "environment",
    cluster: "place_water_edge",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["places"],
    priority: 0.88,
    answerability: 0.92,
  },
  warm_tropical: {
    question: "Is it usually warm or hot there?",
    topic: "environment",
    cluster: "place_climate",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["places"],
    priority: 0.87,
    answerability: 0.92,
    excludes: ["cold_climate"],
  },
  capital_city: {
    question: "Is it a capital city?",
    topic: "scale",
    cluster: "place_scale",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["places"],
    priority: 0.88,
    answerability: 0.95,
    requires: {
      sovereign_country: ["NO", undefined],
      natural_feature: ["NO", undefined],
      water_body: ["NO", undefined],
      landmark: ["NO", undefined],
    },
    implies: ["city", "human_made"],
  },
  religious_site: {
    question: "Is it a temple, church, or holy site?",
    topic: "type",
    cluster: "place_kind_sub",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["places"],
    priority: 0.87,
    answerability: 0.95,
    requires: {
      sovereign_country: ["NO", undefined],
      city: ["NO", undefined],
      water_body: ["NO", undefined],
    },
    implies: ["human_made", "landmark"],
  },
  big_population: {
    question: "Do at least a million people live there?",
    topic: "scale",
    cluster: "place_size",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["places"],
    priority: 0.85,
    answerability: 0.91,
    requires: {
      natural_feature: ["NO", undefined],
      water_body: ["NO", undefined],
      landmark: ["NO", undefined],
    },
  },
  popular_tourist_spot: {
    question: "Do many tourists visit it every year?",
    topic: "environment",
    cluster: "place_fame",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["places"],
    priority: 0.84,
    answerability: 0.95,
  },
  very_old_history: {
    question: "Is it famous for ancient history?",
    topic: "era",
    cluster: "place_history",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["places"],
    priority: 0.86,
    answerability: 0.93,
  },
  desert_dry: {
    question: "Is it mostly dry or desert land?",
    topic: "environment",
    cluster: "place_climate",
    tier: "narrow",
    difficulty: "simple",
    categories: ["places"],
    priority: 0.82,
    answerability: 0.92,
  },
  snow_winter: {
    question: "Does it often get snow in winter?",
    topic: "environment",
    cluster: "place_climate",
    tier: "narrow",
    difficulty: "simple",
    categories: ["places"],
    priority: 0.82,
    answerability: 0.91,
    excludes: ["desert_dry"],
  },
  near_major_river: {
    question: "Is it known for a big river?",
    topic: "environment",
    cluster: "place_water_edge",
    tier: "narrow",
    difficulty: "simple",
    categories: ["places"],
    priority: 0.82,
    answerability: 0.89,
  },
  english_widely_spoken: {
    question: "Do most people there speak English?",
    topic: "language",
    cluster: "place_culture",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["places"],
    priority: 0.84,
    answerability: 0.93,
  },
  spicy: {
    question: "Does it usually taste spicy?",
    topic: "taste",
    cluster: "food_taste",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["food"],
    priority: 0.9,
    answerability: 0.93,
  },
  has_rice: {
    question: "Is it made with rice?",
    topic: "ingredients",
    cluster: "food_ingredients",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["food"],
    priority: 0.89,
    answerability: 0.95,
  },
  has_noodles_pasta: {
    question: "Does it have noodles or pasta?",
    topic: "ingredients",
    cluster: "food_ingredients",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["food"],
    priority: 0.88,
    answerability: 0.96,
  },
  street_food: {
    question: "Do people buy it as street food?",
    topic: "format",
    cluster: "food_serving",
    tier: "narrow",
    difficulty: "simple",
    categories: ["food"],
    priority: 0.84,
    answerability: 0.9,
  },
  eaten_with_hands: {
    question: "Can you eat it with your hands?",
    topic: "format",
    cluster: "food_serving",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["food"],
    priority: 0.86,
    answerability: 0.94,
  },
  eaten_cold: {
    question: "Is this food usually served cold?",
    topic: "preparation",
    cluster: "food_temperature",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["food"],
    priority: 0.85,
    answerability: 0.93,
  },
  contains_cheese: {
    question: "Does it usually have cheese in it?",
    topic: "ingredients",
    cluster: "food_ingredients",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["food"],
    priority: 0.86,
    answerability: 0.95,
  },
  soup_or_stew: {
    question: "Is it a soup or stew?",
    topic: "format",
    cluster: "food_format",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["food"],
    priority: 0.85,
    answerability: 0.96,
  },
  deep_fried: {
    question: "Is it usually deep-fried?",
    topic: "preparation",
    cluster: "food_preparation",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["food"],
    priority: 0.84,
    answerability: 0.92,
  },
  seafood_dish: {
    question: "Does it usually have fish or seafood?",
    topic: "ingredients",
    cluster: "food_protein",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["food"],
    priority: 0.85,
    answerability: 0.95,
  },
  vegetarian_friendly: {
    question: "Is this dish usually vegetarian?",
    topic: "ingredients",
    cluster: "food_diet",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["food"],
    priority: 0.87,
    answerability: 0.93,
  },
  breakfast_food: {
    question: "Do people often eat it for breakfast?",
    topic: "format",
    cluster: "food_meal",
    tier: "narrow",
    difficulty: "simple",
    categories: ["food"],
    priority: 0.84,
    answerability: 0.91,
  },
  dessert_item: {
    question: "Is it usually eaten as a dessert?",
    topic: "taste",
    cluster: "food_course",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["food"],
    priority: 0.88,
    answerability: 0.96,
  },
  founded_before_1970: {
    question: "Was this brand started before 1970?",
    topic: "era",
    cluster: "brand_era",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["brands"],
    priority: 0.86,
    answerability: 0.86,
    excludes: ["released_after_2010"],
  },
  video_games_brand: {
    question: "Does it make video games or consoles?",
    topic: "industry",
    cluster: "brand_industry",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["brands"],
    priority: 0.89,
    answerability: 0.95,
  },
  sports_brand: {
    question: "Is it a sports brand?",
    topic: "industry",
    cluster: "brand_industry",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["brands"],
    priority: 0.87,
    answerability: 0.94,
  },
  sells_online_digital: {
    question: "Is it mainly an app or website?",
    topic: "industry",
    cluster: "brand_industry",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["brands"],
    priority: 0.88,
    answerability: 0.95,
  },
  sold_in_supermarkets: {
    question: "Do people buy it in grocery stores?",
    topic: "distribution",
    cluster: "brand_distribution",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["brands"],
    priority: 0.87,
    answerability: 0.95,
  },
  named_after_founder: {
    question: "Is the brand named after a person?",
    topic: "identity",
    cluster: "brand_origin_story",
    tier: "narrow",
    difficulty: "simple",
    categories: ["brands"],
    priority: 0.84,
    answerability: 0.9,
  },
  beauty_personal_care: {
    question: "Does it make makeup, soap, or perfume?",
    topic: "industry",
    cluster: "brand_industry",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["brands"],
    priority: 0.86,
    answerability: 0.96,
  },
  media_entertainment_brand: {
    question: "Does it make movies, games, or shows?",
    topic: "industry",
    cluster: "brand_industry",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["brands"],
    priority: 0.86,
    answerability: 0.95,
  },
  household_appliances: {
    question: "Does it make home or kitchen gear?",
    topic: "industry",
    cluster: "brand_industry",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["brands"],
    priority: 0.85,
    answerability: 0.93,
  },
  everyday_affordable: {
    question: "Do normal people use it every day?",
    topic: "segment",
    cluster: "brand_tier",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["brands"],
    priority: 0.86,
    answerability: 0.94,
  },
  historical: {
    question: "Did this person live before 1950?",
    topic: "era",
    cluster: "person_era",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["characters"],
    priority: 0.88,
    answerability: 0.92,
    requires: {
      human: ["YES", "PROBABLY_YES", undefined],
      fictional: ["NO", undefined],
      alive: ["NO", undefined],
    },
  },
  team_group: {
    question: "Are they part of a famous group or team?",
    topic: "role",
    cluster: "character_group",
    tier: "narrow",
    difficulty: "simple",
    categories: ["characters"],
    priority: 0.84,
    answerability: 0.9,
  },
};

const DISTINCTIVE_PARENT_TRAITS = {
  running_sport: "athlete", aquatic_sport: "athlete", racket_sport: "athlete", combat_sport: "athlete",
  novel_author: "writer", theatre_author: "writer",
  plays_keyboard: "musician", plays_guitar: "musician", poet: "writer",
  film_industry_hindi: "actor", film_industry_tamil: "actor", olympic_competitor: "athlete",
  physics_research: "scientist", life_science: "scientist", visual_artist: "human",
  medical_professional: "human", stage_dancer: "human", wind_instrument: "musical_instrument",
  keyboard_instrument: "musical_instrument", port_city: "city",
  bird_of_prey: "bird", marsupial: "mammal", feline: "mammal", reptile_snake: "reptile",
  marine_habitat: "aquatic", short_film: "movie", volcanic: "natural_feature",
  voice_performer: "human", sports_coach: "athlete", head_of_government: "politician",
  composer_music: "human", birth_before_1950: "human", birth_before_1980: "human", birth_before_2000: "human",
  rodent_species: "mammal", primate_species: "mammal", insect_species: "invertebrate",
  string_instrument: "musical_instrument", percussion_instrument: "musical_instrument", footwear_item: "wearable",
  alcoholic_drink: "beverage", flatbread_food: "baked_bread_pastry", lake_place: "water_body",
  mountain_place: "natural_feature", sitcom_format: "tv_series", reality_format: "tv_series",
  blind_animal: "cave_dwelling",
  adult_external_gills: "amphibian",
  wild_goat: "has_horns_antlers",
  steep_rocky_habitat: "mountain_animal",
  traces_outline: "measures_area",
  measures_on_maps: "measures_area",
  indian_ocean_island: "island_place",
  unusual_native_plants: "island_place",
  recent_independence: "sovereign_country",
  official_portuguese: "sovereign_country",
  food_deliveries_plot: "written_messages_plot",
  mistaken_delivery_plot: "food_deliveries_plot",
  primarily_notebooks: "stationery_brand",
  pocket_notebooks: "stationery_brand",
  linux_distribution_brand: "tech_brand",
  paid_software_support: "tech_brand",
};

for (const [category, definitions] of Object.entries(DISTINCTIVE_TRAITS)) {
  for (const [attribute, [question, , topic]] of Object.entries(definitions)) {
    ATTRIBUTE_RULES[attribute] = {
      question,
      topic,
      cluster: topic,
      tier: "narrow",
      categories: [category],
      priority: 0.95,
      answerability: 0.93,
      requires: DISTINCTIVE_PARENT_TRAITS[attribute]
        ? { [DISTINCTIVE_PARENT_TRAITS[attribute]]: ["YES", "PROBABLY_YES"] }
        : undefined,
    };
  }
}

export const CATEGORY_REASONING_DIMENSIONS = {
  characters: ["identity", "medium", "role", "abilities", "career", "geography", "era"],
  animals: ["taxonomy", "habitat", "size", "diet", "appearance", "behaviour", "geography"],
  objects: ["mechanism", "size", "environment", "purpose", "material", "era"],
  places: ["type", "scale", "geography", "environment", "era"],
  movies: ["format", "medium", "genre", "language", "era", "geography", "setting"],
  brands: ["industry", "geography", "segment", "era"],
  food: ["format", "taste", "ingredients", "preparation", "geography"],
  anything: ["identity", "format", "medium", "geography", "language", "mechanism", "taxonomy", "scale", "industry", "taste"],
};

const CONTINENT_TO_COUNTRIES = Object.fromEntries(
  Object.entries(GEOGRAPHY_TREE.continents).map(([cont, info]) => [
    cont,
    [...new Set([...(info.subregions || []), ...(info.countries || []), ...(cont === "origin_asia" ? ["origin_south_korea"] : [])])],
  ])
);

const COUNTRY_TO_CONTINENT = {};
for (const [continent, countries] of Object.entries(CONTINENT_TO_COUNTRIES)) {
  for (const country of countries) {
    COUNTRY_TO_CONTINENT[country] = continent;
  }
}

// Reverse `impliedBy` references stay synchronized automatically
for (const def of Object.values(ATTRIBUTE_RULES)) {
  def.impliedBy = def.impliedBy ? [...def.impliedBy] : [];
}
for (const [parentAttr, def] of Object.entries(ATTRIBUTE_RULES)) {
  for (const childAttr of def.implies || []) {
    if (ATTRIBUTE_RULES[childAttr] && !ATTRIBUTE_RULES[childAttr].impliedBy.includes(parentAttr)) {
      ATTRIBUTE_RULES[childAttr].impliedBy.push(parentAttr);
    }
  }
}

const staticQuestionLanguage = new Map();

export function getQuestionDefinition(attribute, category = "anything") {
  const rawDef = ATTRIBUTE_RULES[attribute];
  if (!rawDef) {
    const dynamicText = formatDynamicAttributeQuestion(attribute, category);
    const check = validateSimpleQuestion(dynamicText, { category });
    return {
      question: check.simplified,
      topic: "general",
      cluster: `dynamic_${attribute}`,
      tier: "narrow",
      difficulty: "simple",
      categories: ["anything"],
      priority: 0.55,
      answerability: 0.82,
      simplicityScore: check.simplicityScore,
      implies: [],
      impliedBy: [],
      excludes: [],
    };
  }

  const baseQuestion =
    rawDef.questionByCategory?.[category] || rawDef.question;
  const languageKey = `${category}:${attribute}`;
  if (!staticQuestionLanguage.has(languageKey)) {
    staticQuestionLanguage.set(languageKey, validateSimpleQuestion(baseQuestion, { category }));
  }
  const check = staticQuestionLanguage.get(languageKey);
  return {
    ...rawDef,
    question: check.simplified,
    simplicityScore: check.simplicityScore,
    cluster: rawDef.cluster || rawDef.topic || attribute,
    tier: rawDef.tier || "sub_category",
    difficulty: rawDef.difficulty || "simple",
  };
}

export function getQuestionText(attribute, category = "anything") {
  return getQuestionDefinition(attribute, category).question;
}

export function getQuestionTopic(attribute) {
  return getQuestionDefinition(attribute).topic;
}

export function getQuestionCluster(attribute) {
  return getQuestionDefinition(attribute).cluster;
}

export function getQuestionTier(attribute) {
  return getQuestionDefinition(attribute).tier;
}

export function getQuestionPriority(attribute) {
  return getQuestionDefinition(attribute).priority ?? 0.55;
}

export function getQuestionAnswerability(attribute) {
  return getQuestionDefinition(attribute).answerability ?? 0.85;
}

export function getQuestionSimplicity(attribute, category = "anything") {
  return getQuestionDefinition(attribute, category).simplicityScore ?? 1.0;
}

export function getCategoryDimensions(category = "anything") {
  return CATEGORY_REASONING_DIMENSIONS[category] || CATEGORY_REASONING_DIMENSIONS.anything;
}

export function getCategoryAttributes(category = "anything", extraAttributes = []) {
  const cat = category || "anything";
  const fromGraph = Object.entries(ATTRIBUTE_RULES)
    .filter(([, def]) => cat === "anything" || (def.categories || []).includes(cat))
    .map(([attr]) => attr);
  return [...new Set([...fromGraph, ...extraAttributes])];
}

export function getFocusedAttributes(category, known) {
  switch (category) {
    case "anything":
      return known.scientific_phenomenon === "YES" ? Object.keys(DISTINCTIVE_TRAITS.anything) : [];
    case "characters":
      if (known.anime_character === "YES") return [
        "human_species", "supernatural_powers", "villain_antagonist", "hero_protagonist", "tv_series",
      ];
      if (known.animated === "YES" && !known.anime_character) return ["anime_character"];
      if (known.human === "NO" || known.fictional === "YES") {
        const mediumKnown = [known.tv_series, known.movie, known.video_game_character,
          known.comic_character, known.book_character].includes("YES");
        if (!mediumKnown) return ["tv_series", "movie", "animated", "live_action", "video_game_character"];
      }
      if (known.athlete === "YES") return ["footballer", "cricketer", "olympic_competitor", "running_sport", "racket_sport", "aquatic_sport", "combat_sport"];
      if (known.writer === "YES") return ["novel_author", "theatre_author", "poet"];
      return known.historical === "YES" || known.scientist === "YES"
        ? ["mathematician", "philosopher", "lived_in_ancient_times"] : [];
    case "animals":
      if (known.amphibian === "YES") return [
        "aquatic", "cave_dwelling", "lives_in_fresh_water",
        ...(known.cave_dwelling === "YES" ? ["blind_animal", "adult_external_gills"] : []),
      ];
      if (known.has_horns_antlers === "YES") return [
        "spiral_horns", "mountain_animal",
        ...(known.spiral_horns === "YES" ? ["wild_goat", "steep_rocky_habitat"] : []),
      ];
      return known.mammal === "NO" && known.bird === "NO" && known.fish === "NO" ? ["amphibian"] : [];
    case "objects":
      return known.measuring_tool === "YES" ? [
        "measures_area", "mechanical_tool",
        ...(known.measures_area === "YES" ? ["traces_outline", "measures_on_maps"] : []),
      ] : [];
    case "places":
      if (known.sovereign_country === "YES" && known.island_place === "YES") {
        return ["shares_island", "recent_independence", "official_portuguese"];
      }
      if (known.island_place === "YES") {
        return ["archipelago", "sovereign_country", "indian_ocean_island", "unusual_native_plants"];
      }
      return ["sovereign_country"];
    case "movies":
      return [
        ...(known.multi_origin === "YES" ? ["international_coproduction"] : []),
        ...(known.genre_romance === "YES" ? ["written_messages_plot"] : []),
        ...(known.written_messages_plot === "YES" ? ["food_deliveries_plot", "mistaken_delivery_plot"] : []),
      ];
    case "brands":
      if (known.stationery_brand === "YES") return ["primarily_notebooks", "pocket_notebooks"];
      if (known.tech_brand === "YES") return [
        "enterprise_software_brand", "open_source_brand",
        ...(known.open_source_brand === "YES" ? ["linux_distribution_brand", "paid_software_support"] : []),
      ];
      return known.tech_brand === "NO" && known.apparel_brand === "NO" ? ["stationery_brand"] : [];
    case "food":
      if (known.soup_or_stew === "YES" || known.has_noodles_pasta === "YES") return ["coconut_milk", "soup_or_stew"];
      return known.fermented === "YES" || known.vegetarian_friendly === "YES" ? ["steamed_food"] : [];
    default:
      return [];
  }
}

function normalizeKnownMap(knownAttributes = {}) {
  const out = {};
  for (const [rawKey, v] of Object.entries(knownAttributes || {})) {
    const k = canonicalizeAttributeKey(rawKey) || rawKey;
    const boolVal = normalizeBoolean(v);
    if (boolVal === true) out[k] = "YES";
    else if (boolVal === false) out[k] = "NO";
    else if (v) out[k] = normalizeAnswer(v);
  }
  return out;
}

/**
 * Propagates only strictly valid implications and exclusions (respecting multi-profession,
 * multi-genre, Indian+English, and language-vs-origin separation).
 */
export function propagateImplications(knownAttributes = {}) {
  const direct = normalizeKnownMap(knownAttributes);
  const state = { ...direct };

  let changed = true;
  let guard = 0;
  while (changed && guard < 10) {
    changed = false;
    guard++;

    for (const [attr, ans] of Object.entries({ ...state })) {
      const def = ATTRIBUTE_RULES[attr];
      if (!def) continue;

      if (ans === "YES" || ans === "PROBABLY_YES") {
        for (const impliedAttr of def.implies || []) {
          if (!state[impliedAttr]) {
            state[impliedAttr] = ans === "YES" ? "YES" : "PROBABLY_YES";
            changed = true;
          }
        }
        if (ans === "YES") {
          for (const excludedAttr of def.excludes || []) {
            if (!state[excludedAttr]) {
              state[excludedAttr] = "NO";
              changed = true;
            }
          }
        }
      }
    }
  }

  return state;
}

function satisfiesRequirement(expandedKnown, attribute, allowedAnswers) {
  const answer = expandedKnown[attribute];
  if (!answer) return allowedAnswers.includes(undefined);
  return allowedAnswers.includes(answer);
}

export function meetsRequirements(rawAttribute, knownAttributes = {}, category = "anything") {
  const attribute = canonicalizeAttributeKey(rawAttribute) || rawAttribute;
  return meetsExpandedRequirements(attribute, propagateImplications(knownAttributes), category);
}

function meetsExpandedRequirements(attribute, expanded, category) {
  const categoryDefinition = ATTRIBUTE_RULES[attribute];
  if (category !== "anything" && categoryDefinition &&
      !categoryDefinition.categories.includes(category) && !getGeographyLevel(attribute)) {
    return false;
  }
  if (category === "anything") {
    if (attribute.startsWith("released_") && ![expanded.movie, expanded.tv_series].includes("YES")) return false;
    if ((expanded.abstract_concept === "YES" || expanded.abstract_concept === "PROBABLY_YES") &&
        ["NO", "PROBABLY_NO"].includes(expanded.physical_object) &&
        (attribute.startsWith("genre_") || ["movie", "tv_series", "fictional", "animated", "live_action"].includes(attribute))) return false;
  }
  const date = /^(birth|debut)_before_(\d{4})$/.exec(attribute);
  if (date) {
    if (category === "anything" && date[1] === "debut" && expanded.movie !== "YES" && expanded.tv_series !== "YES") return false;
    // One fine-grained date question per round. Never re-ask a bound already known.
    if (Object.keys(expanded).some(key => key.startsWith(date[1] + "_before_"))) return false;
    if (date[1] === "debut") {
      const year = Number(date[2]);
      if (expanded.released_before_1995 !== (year < 1995 ? "YES" : "NO")) return false;
      if (year >= 1995 && expanded.released_after_2010 !== (year > 2010 ? "YES" : "NO")) return false;
      if (expanded.released_after_2020 === "YES") return false;
    }
  }
  const anime = expanded.anime_character === "YES";
  const animatedCharacter = anime || (expanded.animated === "YES" && expanded.human !== "YES");
  if (category === "characters" || (category === "anything" && anime)) {
    if (expanded.comic_character === "NO" && expanded.superhero !== "YES" &&
        (attribute === "marvel" || attribute === "dc")) return false;
    if (animatedCharacter && (
      getGeographyLevel(attribute) || attribute.startsWith("origin_") ||
      attribute.startsWith("birthplace_") || attribute.startsWith("residence_") || attribute === "multi_origin"
    )) return false;
    if (animatedCharacter && (attribute === "marvel" || attribute === "dc") &&
        !(expanded.anime_character === "NO" && expanded.superhero === "YES")) {
      return false;
    }
  }
  if (expanded.scientific_phenomenon === "YES" || expanded.psychological_effect === "YES") {
    const conceptAttribute = ["scientific_phenomenon", "psychological_effect",
      "abstract_concept", "ancient_pre1900"].includes(attribute);
    if (!conceptAttribute && (
      expanded.scientific_phenomenon !== "YES" ||
      !Object.hasOwn(DISTINCTIVE_TRAITS.anything, attribute) && !domainKeys.anything.includes(attribute)
    )) return false;
  }
  if (
    attribute === "male" &&
    category === "anything" &&
    expanded.human !== "YES" &&
    expanded.human !== "PROBABLY_YES" &&
    expanded.fictional !== "YES" &&
    expanded.fictional !== "PROBABLY_YES"
  ) {
    return false;
  }

  // Real-person characters should never be asked film/story production languages or setting questions
  const isRealHuman = expanded.human === "YES" || expanded.human === "PROBABLY_YES";
  if (
    (category === "characters" || isRealHuman) &&
    (attribute.startsWith("language_") ||
      attribute.startsWith("set_in_") ||
      attribute.startsWith("filmed_in_"))
  ) {
    return false;
  }

  // Non-humans should not be asked person birthplace/residence predicates
  if (
    (attribute.startsWith("birthplace_") || attribute.startsWith("residence_")) &&
    expanded.human === "NO"
  ) {
    return false;
  }

  // Category-universal child constraints when parent domain is ruled out
  if (
    expanded.animal === "NO" &&
    [
      "mammal",
      "bird",
      "reptile",
      "amphibian",
      "fish",
      "invertebrate",
      "aquatic",
      "wild_animal",
      "carnivore",
      "herbivore",
      "domestic_pet",
      "has_horns_antlers",
      "nocturnal",
      "larger_than_dog",
      "can_fly",
      "lays_eggs",
      "venomous_poisonous",
      "distinctive_nose_snout",
      "lives_in_groups",
      "stripes_spots",
      "has_tail",
      "has_four_legs",
      "farm_animal",
      "climbs_trees",
      "lives_cold_places",
      "forest_jungle",
      "fast_runner_swimmer",
    ].includes(attribute)
  ) {
    return false;
  }
  if (
    expanded.physical_object === "NO" &&
    [
      "electronic",
      "handheld",
      "portable",
      "metallic",
      "musical_instrument",
      "household_item",
      "wearable",
      "measuring_tool",
      "construction_tool",
      "kitchen_item",
      "wooden",
      "sharp_blade",
      "writing_reading",
      "keeps_time",
      "optical_lens",
      "outdoor_gear_item",
    ].includes(attribute)
  ) {
    return false;
  }
  if (
    expanded.human_made === "NO" &&
    ["city", "historic_fort_or_ruin"].includes(attribute)
  ) {
    return false;
  }

  // Geographic & physical domain suppression:
  // Once an abstract/scientific/psychological concept is confirmed YES, physical place, food,
  // brand, media, and geography traits do not apply.
  if (
    expanded.abstract_concept === "YES" ||
    expanded.scientific_phenomenon === "YES" ||
    expanded.psychological_effect === "YES"
  ) {
    if (
      attribute.startsWith("origin_") ||
      attribute.startsWith("birthplace_") ||
      attribute.startsWith("residence_") ||
      attribute === "multi_origin" ||
      attribute === "argentine" ||
      attribute === "portuguese" ||
      [
        "coastal_sea",
        "warm_tropical",
        "cold_climate",
        "desert_dry",
        "snow_winter",
        "near_major_river",
        "religious_site",
        "popular_tourist_spot",
        "island_place",
        "capital_city",
        "big_population",
        "sovereign_country",
        "city",
        "landmark",
        "water_body",
        "sweet",
        "savory",
        "spicy",
        "beverage",
        "contains_meat",
        "contains_dairy",
        "cooked_hot",
        "fermented",
        "baked_bread_pastry",
        "has_rice",
        "has_noodles_pasta",
        "street_food",
        "eaten_with_hands",
        "eaten_cold",
        "contains_cheese",
        "soup_or_stew",
        "deep_fried",
        "seafood_dish",
        "vegetarian_friendly",
        "breakfast_food",
        "dessert_item",
        "tv_series",
        "movie",
        "animated",
        "tech_brand",
        "apparel_brand",
        "food_brand",
        "automotive_brand",
        "outdoor_gear",
        "watch_jewelry",
        "luxury_segment",
      ].includes(attribute)
    ) {
      return false;
    }
  }

  // Enforce hierarchical geography: if parent continent/subregion was rejected ("NO"),
  // suppress all children; if a continent or single country is confirmed ("YES"/"PROBABLY_YES")
  // without multi_origin, suppress unrelated continents/countries.
  const geo = getGeographyLevel(attribute);
  if (geo) {
    if (geo.continent && expanded[geo.continent] === "NO") {
      return false;
    }
    if (geo.subregion && expanded[geo.subregion] === "NO") {
      return false;
    }
    if (geo.parent && expanded[geo.parent] === "NO") {
      return false;
    }
  }

  const multiOrigin =
    expanded.multi_origin === "YES" || expanded.multi_origin === "PROBABLY_YES";
  if (!multiOrigin) {
    const confirmedContinents = Object.keys(CONTINENT_TO_COUNTRIES).filter(
      (c) => expanded[c] === "YES" || expanded[c] === "PROBABLY_YES"
    );
    const confirmedCountries = Object.keys(COUNTRY_TO_CONTINENT).filter(
      (c) => expanded[c] === "YES"
    );

    if (CONTINENT_TO_COUNTRIES[attribute] && confirmedContinents.length > 0) {
      if (!confirmedContinents.includes(attribute)) {
        return false;
      }
    }

    const parentContinent = COUNTRY_TO_CONTINENT[attribute] || geo?.continent || null;
    if (parentContinent && attribute !== parentContinent) {
      if (confirmedCountries.length > 0 && !confirmedCountries.includes(attribute)) {
        const isValidSubregionOfConfirmed =
          (attribute === "origin_south_india" && confirmedCountries.includes("origin_india")) ||
          (attribute === "origin_east_asia" &&
            (confirmedCountries.includes("origin_japan") ||
              confirmedCountries.includes("origin_korea") ||
              confirmedCountries.includes("origin_china")));
        const isConfirmedParentCountryOfSubregion =
          GEOGRAPHY_TREE.subregions[attribute]?.countries?.some((c) => confirmedCountries.includes(c));
        if (!isValidSubregionOfConfirmed && !isConfirmedParentCountryOfSubregion) return false;
      }
      if (
        confirmedContinents.length > 0 &&
        !confirmedContinents.includes(parentContinent)
      ) {
        return false;
      }
    }
  }

  const definition = ATTRIBUTE_RULES[attribute];
  const requirements = definition?.requires;

  if (!requirements) return true;

  for (const [reqAttr, allowedAnswers] of Object.entries(requirements)) {
    if (!satisfiesRequirement(expanded, reqAttr, allowedAnswers)) {
      return false;
    }
  }
  return true;
}

export function isRedundant(rawAttribute, knownAttributes = {}) {
  const attribute = canonicalizeAttributeKey(rawAttribute) || rawAttribute;
  return isRedundantExpanded(attribute, propagateImplications(knownAttributes));
}

function isRedundantExpanded(attribute, expanded) {
  if (expanded[attribute]) {
    return true;
  }

  const definition = ATTRIBUTE_RULES[attribute];
  if (definition?.impliedBy?.some((parent) => expanded[parent] === "YES")) {
    return true;
  }

  return false;
}

export function getAvailableQuestions(attributes, knownAttributes = {}, category = "anything") {
  const expanded = propagateImplications(knownAttributes);
  return attributes.filter((rawAttribute) => {
    const attribute = canonicalizeAttributeKey(rawAttribute) || rawAttribute;
    return !isRedundantExpanded(attribute, expanded) &&
      meetsExpandedRequirements(attribute, expanded, category);
  });
}

export function getAllQuestionDefinitions() {
  return { ...ATTRIBUTE_RULES };
}

export {
  CONTINENT_TO_COUNTRIES,
  COUNTRY_TO_CONTINENT,
  simplifyQuestionText,
  validateSimpleQuestion,
};
