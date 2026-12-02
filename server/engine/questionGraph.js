import { normalizeBoolean } from "../knowledge/normalizer.js";
import { normalizeAnswer } from "./probability.js";
import {
  formatDynamicAttributeQuestion,
  simplifyQuestionText,
  validateSimpleQuestion,
} from "./questionLanguage.js";

const ATTRIBUTE_RULES = {
  // Universal / Anything top-level dimensions
  human: {
    question: "Is your character a real person?",
    topic: "identity",
    cluster: "entity_kind",
    tier: "broad",
    difficulty: "simple",
    categories: ["characters", "anything"],
    priority: 1.0,
    answerability: 0.99,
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
    question: "Is it an idea or game?",
    topic: "identity",
    cluster: "entity_kind",
    tier: "broad",
    difficulty: "simple",
    categories: ["anything"],
    priority: 0.92,
    answerability: 0.91,
    excludes: ["human", "animal", "physical_object", "movie", "tv_series"],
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
  origin_europe: {
    question: "Is it from Europe?",
    topic: "geography",
    cluster: "origin_continent",
    tier: "broad",
    difficulty: "simple",
    categories: ["movies", "characters", "places", "brands", "food", "anything"],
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
    categories: ["movies", "brands", "anything"],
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
    categories: ["movies", "food", "brands"],
    priority: 0.9,
    answerability: 0.94,
  },
  language_korean: {
    question: "Is it in Korean?",
    topic: "language",
    cluster: "spoken_language",
    tier: "narrow",
    difficulty: "simple",
    categories: ["movies", "food", "brands"],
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
    requires: { fictional: ["YES", "PROBABLY_YES"] },
    implies: ["fictional"],
  },

  // Movies & TV (multi-genre supported — zero exclusions between genres!)
  tv_series: {
    question: "Is it a TV show?",
    topic: "format",
    cluster: "screen_format",
    tier: "broad",
    difficulty: "simple",
    categories: ["movies", "anything"],
    priority: 0.96,
    answerability: 0.97,
    excludes: ["movie"],
  },
  movie: {
    question: "Is it a movie?",
    topic: "format",
    cluster: "screen_format",
    tier: "broad",
    difficulty: "simple",
    categories: ["movies"],
    priority: 0.95,
    answerability: 0.98,
    excludes: ["tv_series"],
  },
  animated: {
    question: "Is it animated?",
    topic: "format",
    cluster: "visual_style",
    tier: "sub_category",
    difficulty: "simple",
    categories: ["movies"],
    priority: 0.95,
    answerability: 0.98,
  },
  released_after_2010: {
    question: "Did it come out after 2010?",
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
    question: "Is it an insect or bug?",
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
};

export const CATEGORY_REASONING_DIMENSIONS = {
  characters: ["identity", "era", "geography", "career", "fiction", "medium"],
  animals: ["taxonomy", "habitat", "size", "behaviour", "diet", "geography"],
  objects: ["mechanism", "size", "environment", "material", "purpose"],
  places: ["type", "scale", "geography", "environment"],
  movies: ["format", "geography", "language", "era", "genre", "setting"],
  brands: ["industry", "geography", "segment", "era"],
  food: ["format", "taste", "geography", "ingredients", "preparation"],
  anything: ["identity", "format", "geography", "language", "mechanism", "taxonomy", "scale", "industry", "taste"],
};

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
  const check = validateSimpleQuestion(baseQuestion, { category });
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

function normalizeKnownMap(knownAttributes = {}) {
  const out = {};
  for (const [k, v] of Object.entries(knownAttributes || {})) {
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

export function meetsRequirements(attribute, knownAttributes = {}, category = "anything") {
  const expanded = propagateImplications(knownAttributes);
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

  // Category-universal child constraints when parent domain is ruled out
  if (
    expanded.animal === "NO" &&
    ["mammal", "bird", "reptile", "amphibian", "fish", "invertebrate", "aquatic", "wild_animal", "carnivore", "larger_than_dog", "can_fly"].includes(attribute)
  ) {
    return false;
  }
  if (
    expanded.physical_object === "NO" &&
    ["electronic", "handheld", "portable", "metallic", "musical_instrument", "household_item", "wearable"].includes(attribute)
  ) {
    return false;
  }
  if (
    expanded.human_made === "NO" &&
    ["city", "sovereign_country"].includes(attribute)
  ) {
    return false;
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

export function isRedundant(attribute, knownAttributes = {}) {
  const expanded = propagateImplications(knownAttributes);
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
  return attributes.filter((attribute) => {
    if (isRedundant(attribute, expanded)) return false;
    if (!meetsRequirements(attribute, expanded, category)) return false;
    return true;
  });
}

export function getAllQuestionDefinitions() {
  return { ...ATTRIBUTE_RULES };
}

export { simplifyQuestionText, validateSimpleQuestion };
