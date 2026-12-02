import { normalizeBoolean } from "../knowledge/normalizer.js";
import { normalizeAnswer } from "./probability.js";

const ATTRIBUTE_RULES = {
  // Universal / Anything top-level dimensions
  human: {
    question: "Is this a real person?",
    topic: "identity",
    categories: ["characters", "anything"],
    priority: 1.0,
    answerability: 0.98,
    excludes: ["fictional", "animal", "physical_object", "abstract_concept"],
  },
  fictional: {
    question: "Is this fictional or from a creative story?",
    topic: "identity",
    categories: ["characters", "anything"],
    priority: 1.0,
    answerability: 0.98,
    excludes: ["human"],
  },
  animal: {
    question: "Is it a living creature or animal?",
    topic: "identity",
    categories: ["animals", "anything"],
    priority: 1.0,
    answerability: 0.98,
    excludes: ["human", "physical_object", "abstract_concept"],
  },
  physical_object: {
    question: "Is it a physical object you can touch or hold?",
    topic: "identity",
    categories: ["objects", "anything"],
    priority: 0.98,
    answerability: 0.96,
    excludes: ["human", "animal", "abstract_concept"],
  },
  abstract_concept: {
    question: "Is it an abstract idea, game, event, or non-physical concept?",
    topic: "identity",
    categories: ["anything"],
    priority: 0.92,
    answerability: 0.9,
    excludes: ["human", "animal", "physical_object"],
  },

  // Geography & Language (High priority, globally neutral)
  origin_north_america: {
    question: "Did it originate in North America (such as the US or Canada)?",
    topic: "geography",
    categories: ["movies", "characters", "places", "brands", "food", "anything"],
    priority: 0.96,
    answerability: 0.92,
    excludes: ["origin_india", "origin_east_asia", "origin_europe", "origin_south_america", "origin_africa", "origin_middle_east"],
  },
  origin_europe: {
    question: "Did it originate in Europe?",
    topic: "geography",
    categories: ["movies", "characters", "places", "brands", "food", "anything"],
    priority: 0.95,
    answerability: 0.92,
    excludes: ["origin_india", "origin_east_asia", "origin_north_america", "origin_south_america"],
  },
  origin_asia: {
    question: "Did it originate in Asia?",
    topic: "geography",
    categories: ["movies", "characters", "places", "brands", "food", "animals", "anything"],
    priority: 0.96,
    answerability: 0.93,
    excludes: ["origin_north_america", "origin_europe", "origin_south_america"],
  },
  origin_india: {
    question: "Did it originate in India?",
    topic: "geography",
    categories: ["movies", "characters", "places", "brands", "food", "anything"],
    priority: 0.94,
    answerability: 0.95,
    implies: ["origin_asia"],
    excludes: ["origin_north_america", "origin_europe", "origin_east_asia", "language_english"],
  },
  origin_south_india: {
    question: "Is it from South India (Tamil, Telugu, Malayalam, or Kannada)?",
    topic: "geography",
    categories: ["movies", "characters", "places", "food"],
    priority: 0.92,
    answerability: 0.9,
    implies: ["origin_india", "origin_asia"],
    requires: {
      origin_asia: ["YES", "PROBABLY_YES"],
    },
  },
  origin_east_asia: {
    question: "Did it originate in East Asia (such as Japan, Korea, or China)?",
    topic: "geography",
    categories: ["movies", "characters", "places", "brands", "food"],
    priority: 0.94,
    answerability: 0.92,
    implies: ["origin_asia"],
    excludes: ["origin_india", "origin_north_america", "origin_europe"],
  },
  origin_south_america: {
    question: "Did it originate in Latin or South America?",
    topic: "geography",
    categories: ["characters", "places", "food", "animals", "movies"],
    priority: 0.9,
    answerability: 0.9,
    excludes: ["origin_asia", "origin_europe", "origin_north_america"],
  },
  origin_africa: {
    question: "Is it primarily associated with Africa?",
    topic: "geography",
    categories: ["animals", "places", "characters", "food"],
    priority: 0.88,
    answerability: 0.9,
  },
  language_english: {
    question: "Was it originally created in the English language?",
    topic: "language",
    categories: ["movies", "characters", "brands", "anything"],
    priority: 0.95,
    answerability: 0.95,
    excludes: ["language_tamil", "language_hindi", "language_japanese", "language_korean"],
  },
  language_tamil: {
    question: "Is it originally in the Tamil language?",
    topic: "language",
    categories: ["movies", "characters"],
    priority: 0.92,
    answerability: 0.94,
    implies: ["origin_india", "origin_asia"],
    excludes: ["language_english", "language_hindi", "language_japanese", "language_korean"],
  },
  language_hindi: {
    question: "Is it originally in the Hindi language?",
    topic: "language",
    categories: ["movies", "characters"],
    priority: 0.9,
    answerability: 0.94,
    implies: ["origin_india", "origin_asia"],
    excludes: ["language_english", "language_tamil", "language_japanese", "language_korean"],
  },
  language_japanese: {
    question: "Is it originally in the Japanese language?",
    topic: "language",
    categories: ["movies", "characters", "food", "brands"],
    priority: 0.9,
    answerability: 0.94,
    implies: ["origin_east_asia", "origin_asia"],
    excludes: ["language_english", "language_tamil", "language_hindi", "language_korean"],
  },
  language_korean: {
    question: "Is it originally in the Korean language?",
    topic: "language",
    categories: ["movies", "characters", "food", "brands"],
    priority: 0.9,
    answerability: 0.94,
    implies: ["origin_east_asia", "origin_asia"],
    excludes: ["language_english", "language_tamil", "language_hindi", "language_japanese"],
  },

  // Characters
  alive: {
    question: "Is this person currently alive?",
    topic: "era",
    categories: ["characters"],
    priority: 0.9,
    answerability: 0.88,
    requires: { human: ["YES", "PROBABLY_YES"] },
  },
  male: {
    question: "Is this person or character male?",
    topic: "identity",
    categories: ["characters", "anything"],
    priority: 0.86,
    answerability: 0.95,
    requires: { human: ["YES", "PROBABLY_YES"] },
  },
  athlete: {
    question: "Is this person primarily known as an athlete?",
    topic: "career",
    categories: ["characters"],
    priority: 0.92,
    answerability: 0.96,
    requires: { human: ["YES", "PROBABLY_YES"] },
    excludes: ["actor", "musician", "politician", "scientist"],
  },
  footballer: {
    question: "Is this person a soccer (football) player?",
    topic: "career",
    categories: ["characters"],
    priority: 0.94,
    answerability: 0.96,
    requires: { athlete: ["YES", "PROBABLY_YES"] },
    implies: ["athlete", "human"],
  },
  cricketer: {
    question: "Is this person a cricket player?",
    topic: "career",
    categories: ["characters"],
    priority: 0.9,
    answerability: 0.96,
    requires: { athlete: ["YES", "PROBABLY_YES"] },
    implies: ["athlete", "human"],
  },
  actor: {
    question: "Is this person primarily known as an actor or filmmaker?",
    topic: "career",
    categories: ["characters"],
    priority: 0.9,
    answerability: 0.95,
    requires: { human: ["YES", "PROBABLY_YES"] },
    excludes: ["athlete", "scientist", "politician"],
  },
  musician: {
    question: "Is this person primarily known as a musician or singer?",
    topic: "career",
    categories: ["characters"],
    priority: 0.9,
    answerability: 0.95,
    requires: { human: ["YES", "PROBABLY_YES"] },
    excludes: ["athlete", "scientist", "politician"],
  },
  scientist: {
    question: "Is this person known mainly for science, math, or engineering?",
    topic: "career",
    categories: ["characters"],
    priority: 0.9,
    answerability: 0.94,
    requires: { human: ["YES", "PROBABLY_YES"] },
    excludes: ["athlete", "actor", "musician"],
  },
  politician: {
    question: "Is this person known primarily as a political or historical leader?",
    topic: "career",
    categories: ["characters"],
    priority: 0.88,
    answerability: 0.93,
    requires: { human: ["YES", "PROBABLY_YES"] },
  },
  argentine: {
    question: "Is this person from Argentina?",
    topic: "geography",
    categories: ["characters"],
    priority: 0.86,
    answerability: 0.92,
    requires: { human: ["YES", "PROBABLY_YES"] },
    implies: ["origin_south_america"],
  },
  portuguese: {
    question: "Is this person Portuguese?",
    topic: "geography",
    categories: ["characters"],
    priority: 0.86,
    answerability: 0.92,
    requires: { human: ["YES", "PROBABLY_YES"] },
    implies: ["origin_europe"],
  },
  superhero: {
    question: "Is this character a superhero?",
    topic: "fiction",
    categories: ["characters"],
    priority: 0.92,
    answerability: 0.96,
    requires: { fictional: ["YES", "PROBABLY_YES"] },
    implies: ["fictional"],
  },
  marvel: {
    question: "Is this character from Marvel Comics?",
    topic: "fiction",
    categories: ["characters"],
    priority: 0.88,
    answerability: 0.94,
    requires: { fictional: ["YES", "PROBABLY_YES"] },
    implies: ["fictional"],
    excludes: ["dc"],
  },
  dc: {
    question: "Is this character from DC Comics?",
    topic: "fiction",
    categories: ["characters"],
    priority: 0.88,
    answerability: 0.94,
    requires: { fictional: ["YES", "PROBABLY_YES"] },
    implies: ["fictional"],
    excludes: ["marvel"],
  },
  comic_character: {
    question: "Did this character originate in a comic book, manga, or graphic novel?",
    topic: "medium",
    categories: ["characters"],
    priority: 0.9,
    answerability: 0.92,
    requires: { fictional: ["YES", "PROBABLY_YES"] },
    implies: ["fictional"],
  },

  // Movies & TV
  tv_series: {
    question: "Is it a television or streaming series rather than a feature film?",
    topic: "format",
    categories: ["movies", "anything"],
    priority: 0.96,
    answerability: 0.96,
    excludes: ["movie"],
  },
  movie: {
    question: "Is it a feature film or movie?",
    topic: "format",
    categories: ["movies"],
    priority: 0.94,
    answerability: 0.97,
    excludes: ["tv_series"],
  },
  animated: {
    question: "Is it animated rather than live-action?",
    topic: "format",
    categories: ["movies"],
    priority: 0.95,
    answerability: 0.97,
  },
  released_after_2010: {
    question: "Was it released in 2010 or later?",
    topic: "era",
    categories: ["movies", "brands", "anything"],
    priority: 0.88,
    answerability: 0.84,
    excludes: ["released_before_1995"],
  },
  released_before_1995: {
    question: "Was it released before 1995?",
    topic: "era",
    categories: ["movies"],
    priority: 0.85,
    answerability: 0.84,
    excludes: ["released_after_2010"],
  },
  genre_crime_gangster: {
    question: "Does the plot revolve around crime, gangsters, or underworld drama?",
    topic: "genre",
    categories: ["movies"],
    priority: 0.91,
    answerability: 0.92,
  },
  genre_scifi_fantasy: {
    question: "Does it center on science fiction, space, time travel, or fantasy?",
    topic: "genre",
    categories: ["movies"],
    priority: 0.91,
    answerability: 0.94,
  },
  genre_action_thriller: {
    question: "Is it primarily an action, thriller, or suspense story?",
    topic: "genre",
    categories: ["movies"],
    priority: 0.87,
    answerability: 0.9,
  },
  genre_comedy: {
    question: "Is it mainly known as a comedy?",
    topic: "genre",
    categories: ["movies"],
    priority: 0.86,
    answerability: 0.92,
  },
  urban_realistic_setting: {
    question: "Is it set primarily in a realistic contemporary city or neighborhood?",
    topic: "setting",
    categories: ["movies"],
    priority: 0.85,
    answerability: 0.86,
  },
  franchise_sequel: {
    question: "Is it part of a major franchise or cinematic series?",
    topic: "format",
    categories: ["movies"],
    priority: 0.84,
    answerability: 0.88,
  },

  // Animals
  mammal: {
    question: "Is this animal a mammal?",
    topic: "taxonomy",
    categories: ["animals"],
    priority: 0.97,
    answerability: 0.94,
    implies: ["animal"],
    excludes: ["bird", "reptile", "amphibian", "fish", "invertebrate"],
  },
  bird: {
    question: "Is this animal a bird?",
    topic: "taxonomy",
    categories: ["animals"],
    priority: 0.95,
    answerability: 0.97,
    implies: ["animal"],
    excludes: ["mammal", "reptile", "amphibian", "fish", "invertebrate"],
  },
  reptile: {
    question: "Is this animal a reptile?",
    topic: "taxonomy",
    categories: ["animals"],
    priority: 0.93,
    answerability: 0.93,
    implies: ["animal"],
    excludes: ["mammal", "bird", "amphibian", "fish", "invertebrate"],
  },
  amphibian: {
    question: "Is this animal an amphibian?",
    topic: "taxonomy",
    categories: ["animals"],
    priority: 0.9,
    answerability: 0.88,
    implies: ["animal"],
    excludes: ["mammal", "bird", "reptile", "fish", "invertebrate"],
  },
  aquatic: {
    question: "Does it live primarily in water or the ocean?",
    topic: "habitat",
    categories: ["animals"],
    priority: 0.94,
    answerability: 0.96,
  },
  wild_animal: {
    question: "Does it normally live in the wild rather than as a pet or farm animal?",
    topic: "habitat",
    categories: ["animals"],
    priority: 0.9,
    answerability: 0.95,
  },
  carnivore: {
    question: "Does it eat mainly meat or other animals?",
    topic: "diet",
    categories: ["animals"],
    priority: 0.88,
    answerability: 0.88,
  },
  larger_than_dog: {
    question: "Is an adult larger than a medium-sized dog?",
    topic: "size",
    categories: ["animals"],
    priority: 0.9,
    answerability: 0.94,
  },
  can_fly: {
    question: "Can it fly under its own power?",
    topic: "behaviour",
    categories: ["animals"],
    priority: 0.88,
    answerability: 0.96,
  },

  // Objects
  electronic: {
    question: "Does it require electricity or a battery to function?",
    topic: "mechanism",
    categories: ["objects", "anything"],
    priority: 0.97,
    answerability: 0.97,
    implies: ["physical_object"],
  },
  handheld: {
    question: "Can it comfortably be held or carried in one hand?",
    topic: "size",
    categories: ["objects"],
    priority: 0.95,
    answerability: 0.97,
    implies: ["physical_object"],
  },
  portable: {
    question: "Is it designed to be portable when you travel or go outside?",
    topic: "size",
    categories: ["objects"],
    priority: 0.9,
    answerability: 0.94,
  },
  metallic: {
    question: "Is it made primarily of metal?",
    topic: "material",
    categories: ["objects"],
    priority: 0.85,
    answerability: 0.86,
  },
  musical_instrument: {
    question: "Is its main purpose to make or play music?",
    topic: "purpose",
    categories: ["objects"],
    priority: 0.88,
    answerability: 0.96,
  },
  household_item: {
    question: "Is it commonly kept inside an everyday home?",
    topic: "environment",
    categories: ["objects"],
    priority: 0.89,
    answerability: 0.93,
  },

  // Places
  natural_feature: {
    question: "Is it a natural geographic feature rather than built by humans?",
    topic: "type",
    categories: ["places"],
    priority: 0.97,
    answerability: 0.97,
    excludes: ["human_made"],
  },
  human_made: {
    question: "Was it built, founded, or constructed by humans?",
    topic: "type",
    categories: ["places"],
    priority: 0.94,
    answerability: 0.97,
    excludes: ["natural_feature"],
  },
  sovereign_country: {
    question: "Is it a sovereign country or entire nation?",
    topic: "scale",
    categories: ["places"],
    priority: 0.94,
    answerability: 0.98,
    excludes: ["landmark", "water_body"],
  },
  landmark: {
    question: "Is it a specific monument, structure, or famous local landmark?",
    topic: "scale",
    categories: ["places"],
    priority: 0.92,
    answerability: 0.95,
  },
  water_body: {
    question: "Is it a body of water such as a lake, river, sea, or waterfall?",
    topic: "geography",
    categories: ["places"],
    priority: 0.9,
    answerability: 0.96,
    implies: ["natural_feature"],
  },

  // Brands
  tech_brand: {
    question: "Is it primarily a technology, software, or electronics brand?",
    topic: "industry",
    categories: ["brands"],
    priority: 0.96,
    answerability: 0.95,
    excludes: ["apparel_brand", "food_brand", "automotive_brand"],
  },
  apparel_brand: {
    question: "Is it known primarily for clothing, footwear, or outdoor gear?",
    topic: "industry",
    categories: ["brands"],
    priority: 0.94,
    answerability: 0.95,
    excludes: ["tech_brand", "food_brand", "automotive_brand"],
  },
  food_brand: {
    question: "Is it a food, restaurant, or beverage brand?",
    topic: "industry",
    categories: ["brands"],
    priority: 0.94,
    answerability: 0.96,
    excludes: ["tech_brand", "apparel_brand", "automotive_brand"],
  },
  automotive_brand: {
    question: "Is it an automotive or vehicle manufacturer?",
    topic: "industry",
    categories: ["brands"],
    priority: 0.92,
    answerability: 0.97,
    excludes: ["tech_brand", "apparel_brand", "food_brand"],
  },
  luxury_segment: {
    question: "Is it positioned mainly as a premium or luxury brand?",
    topic: "segment",
    categories: ["brands"],
    priority: 0.87,
    answerability: 0.88,
  },

  // Food
  sweet: {
    question: "Is it primarily sweet rather than savory?",
    topic: "taste",
    categories: ["food"],
    priority: 0.97,
    answerability: 0.96,
    excludes: ["savory"],
  },
  savory: {
    question: "Is it mainly a savory or spiced dish rather than a sweet?",
    topic: "taste",
    categories: ["food"],
    priority: 0.95,
    answerability: 0.96,
    excludes: ["sweet"],
  },
  beverage: {
    question: "Is it a drink or beverage?",
    topic: "format",
    categories: ["food"],
    priority: 0.94,
    answerability: 0.98,
  },
  contains_meat: {
    question: "Does it traditionally contain meat, poultry, or seafood?",
    topic: "ingredients",
    categories: ["food"],
    priority: 0.91,
    answerability: 0.92,
  },
  contains_dairy: {
    question: "Does it typically contain dairy such as cheese, milk, or butter?",
    topic: "ingredients",
    categories: ["food"],
    priority: 0.88,
    answerability: 0.9,
  },
  cooked_hot: {
    question: "Is it usually cooked and served warm or hot?",
    topic: "preparation",
    categories: ["food"],
    priority: 0.89,
    answerability: 0.94,
  },
  fermented: {
    question: "Is fermentation key to making or flavoring it?",
    topic: "preparation",
    categories: ["food"],
    priority: 0.85,
    answerability: 0.84,
  },
};

// Automatically build reverse `impliedBy` references so callers never drift out of sync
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

export function getQuestionDefinition(attribute) {
  return (
    ATTRIBUTE_RULES[attribute] || {
      question: attribute,
      topic: "general",
      categories: ["anything"],
      priority: 0.55,
      answerability: 0.8,
      implies: [],
      impliedBy: [],
      excludes: [],
    }
  );
}

export function getQuestionText(attribute) {
  return getQuestionDefinition(attribute).question;
}

export function getQuestionTopic(attribute) {
  return getQuestionDefinition(attribute).topic;
}

export function getQuestionPriority(attribute) {
  return getQuestionDefinition(attribute).priority ?? 0.55;
}

export function getQuestionAnswerability(attribute) {
  return getQuestionDefinition(attribute).answerability ?? 0.85;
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
 * Propagates logical implications (`implies` when YES) and mutual exclusions (`excludes`
 * when YES or PROBABLY_YES? Strong YES -> NO for excluded traits) iteratively until fixed point.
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
      const def = getQuestionDefinition(attr);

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
  if (!answer) return false;
  return allowedAnswers.includes(answer);
}

export function meetsRequirements(attribute, knownAttributes = {}) {
  const expanded = propagateImplications(knownAttributes);
  const definition = getQuestionDefinition(attribute);
  const requirements = definition.requires;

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

  const definition = getQuestionDefinition(attribute);
  if (definition.impliedBy?.some((parent) => expanded[parent] === "YES")) {
    return true;
  }

  return false;
}

export function getAvailableQuestions(attributes, knownAttributes = {}) {
  const expanded = propagateImplications(knownAttributes);
  return attributes.filter((attribute) => {
    if (isRedundant(attribute, expanded)) return false;
    if (!meetsRequirements(attribute, expanded)) return false;
    return true;
  });
}

export function getAllQuestionDefinitions() {
  return { ...ATTRIBUTE_RULES };
}
