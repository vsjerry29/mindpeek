import { readFacets } from "./facets.js";
import { describeEvidence } from "./evidenceIndex.js";
import { extractDistinctiveTraits } from "../knowledge/traitEvidence.js";
import { relationAttributes } from "../knowledge/graphFacts.js";
import { COUNTRY_TO_CONTINENT } from "../engine/questionGraph.js";

// Short descriptions are evidence for positive predicates only. Exclusion is
// reserved for well-defined disjoint classes, never lack of a statement.
const vocabulary = {
  animals: {
    mammal:
      /mammal|marsupial|rodent|whale|monkey|ape|deer|cat|dog|bear|wolf|fox|primate|dolphin|horse|bovid/,
    bird: /bird|owl|eagle|duck|penguin|parrot|hawk|waterfowl|falcon/,
    reptile: /reptile|snake|lizard|turtle|crocodilian/,
    amphibian: /frog|salamander|amphibian|toad/,
    invertebrate:
      /insect|spider|butterfly|invertebrate|mollusc|beetle|crustacean|arthropod|cephalopod/,
    fish: /fish|shark/,
    marine_habitat: /marine|oceanic/,
    domestic_pet: /pet/,
    primate_species: /primate|ape|monkey/,
    bird_of_prey: /bird of prey|eagle|hawk|falcon|owl/,
  },
  characters: {
    fictional: /fictional|character (?:in|of|from)|superhero/,
    actor: /actress|actor/,
    politician: /politician|president|prime minister/,
    writer: /poet|writer|novelist|author|playwright/,
    footballer: /footballer|association football player/,
    cricketer: /cricketer/,
    athlete:
      /athlete|footballer|cricketer|player|boxer|sprinter|swimmer|tennis player/,
    musician: /musician|singer|composer|guitarist|rapper|pianist/,
    director: /film director/,
    scientist: /scientist|physicist|biologist|chemist|astronomer/,
    animated: /cartoon|animated/,
    film_industry_tamil: /tamil cinema|tamil films?/,
    film_industry_hindi: /bollywood|hindi films?/,
  },
  movies: {
    tv_series:
      /television series|tv series|sitcom|television show|web series|drama series/,
    movie: /film|movie/,
    animated: /animated|animation|anime/,
    language_tamil: /tamil/,
    language_hindi: /hindi/,
    language_english: /english.language/,
    genre_comedy: /comedy|sitcom/,
    genre_drama: /drama/,
    genre_scifi_fantasy: /fantasy|science fiction|sci.fi/,
    genre_horror: /horror/,
    genre_action_thriller: /action|thriller/,
  },
  objects: {
    chemical_element: /chemical element/,
    musical_instrument: /musical instrument|wind instrument|string instrument/,
    wearable: /clothing|garment|footwear/,
    handheld: /handheld|hand tool/,
    electronic: /electronic|digital/,
    kitchen_item: /cooking|kitchen|utensil/,
  },
  places: {
    city: /city|capital city/,
    sovereign_country: /country|sovereign state/,
    water_body: /river|lake|ocean|sea/,
    island_place: /island|archipelago/,
    capital_city: /capital city|capital of/,
    religious_site: /temple|mosque|cathedral/,
    natural_feature: /volcano|mountain|river|lake|island|ocean|waterfall/,
  },
  brands: {
    tech_brand: /software|technology|semiconductor|electronics|computer/,
    apparel_brand: /clothing|apparel|fashion/,
    automotive_brand: /car manufacturer|automotive|automobile|automaker/,
    passenger_transport: /airline/,
    sports_brand: /sportswear|sporting goods/,
    food_brand: /fast.food|food|restaurant|beverage/,
  },
  food: {
    beverage: /drink|beverage|cocktail/,
    sweet: /sweet|dessert|candy|confectionery/,
    has_rice: /rice/,
    has_noodles_pasta: /pasta|noodles?/,
    soup_or_stew: /soup|stew/,
    contains_dairy: /cheese|milk|dairy/,
    vegetarian_friendly: /vegan|vegetarian/,
    savory: /savou?ry/,
  },
  anything: {
    table_game: /board game|tabletop|card game|tile.based game|strategy game/,
    historic_event: /revolution|war|historic(?:al)? event|uprising|battle/,
    scientific_phenomenon:
      /scientific|physics|physical|optical|biological|chemical|quantum|phenomenon/,
    psychological_effect: /psychological|cognitive bias/,
  },
};
for (const rules of Object.values(vocabulary))
  for (const [k, r] of Object.entries(rules))
    rules[k] = new RegExp("\\b(?:" + r.source + ")s?\\b", "i");

const regions = {
  india: /\b(indian|india|tamil|bollywood|telugu|malayalam|hindi)\b/i,
  japan: /\bjapan(ese)?\b/i,
  us: /\b(american|united states)\b/i,
  uk: /\b(british|england|scottish|united kingdom)\b/i,
  germany: /\bgerman(y)?\b/i,
  france: /\b(french|france)\b/i,
  italy: /\b(italian?|italy)\b/i,
  china: /\b(china|chinese)\b/i,
  canada: /\bcanad(a|ian)\b/i,
  australia: /\baustralia(n)?\b/i,
  brazil: /\bbrazil(ian)?\b/i,
  spain: /\b(spanish|spain)\b/i,
  mexico: /\bmexic(o|an)\b/i,
  russia: /\brussia(n)?\b/i,
  korea: /\bsouth korea(n)?\b/i,
};
export const special = {
  food_or_drink: "Is it something people eat or drink?",
  commercial_brand: "Is it a brand or company?",
  geographical_place: "Is it a real place?",
  chemical_element: "Is it a chemical element?",
  table_game: "Is it a game played at a table?",
  historic_event: "Is it an event from history?",
};
export function derive(entity) {
  const { category: c, metadata: m = {}, relationships: r = {} } = entity;
  const d = m.summary || "";
  const facts = {
    ...readFacets(c, d.toLowerCase()),
    ...extractDistinctiveTraits(d, c),
    ...relationAttributes(r.wikidata),
  };
  for (const k of m.ancestors || []) facts[k] = true;
  for (const [k, pattern] of Object.entries(vocabulary[c] || {}))
    if (pattern.test(d)) facts[k] = true;
  if (c !== "anything" && c !== "animals" && c !== "objects")
    for (const [name, regex] of Object.entries(regions)) {
      const originText =
        c === "movies"
          ? d.split(
              /\b(?:set in|about|based on|depicting|filmed in|starring)\b/i,
            )[0]
          : d;
      if (!regex.test(originText)) continue;
      const k = "origin_" + name;
      facts[k] = true;
      if (COUNTRY_TO_CONTINENT[k]) facts[COUNTRY_TO_CONTINENT[k]] = true;
    }
  if (["objects", "food"].includes(c)) facts.physical_object = true;
  if (["movies", "brands", "places", "animals"].includes(c))
    facts.physical_object = false;
  if (c !== "characters" && c !== "anything") {
    facts.human = false;
    facts.fictional = false;
  }
  if (c !== "anything") {
    facts.food_or_drink = c === "food";
    facts.commercial_brand = c === "brands";
    facts.geographical_place = c === "places";
    facts.abstract_concept = false;
    facts.animal = c === "animals";
    if (!["movies", "characters"].includes(c)) {
      facts.movie = false;
      facts.tv_series = false;
    }
  }
  if (c === "objects") {
    if (facts.chemical_element) facts.musical_instrument = false;
    else if (
      facts.musical_instrument ||
      facts.wearable ||
      facts.kitchen_item ||
      facts.electronic
    )
      facts.chemical_element = false;
  }
  if (c === "animals") {
    const families = [
      "mammal",
      "bird",
      "reptile",
      "fish",
      "amphibian",
      "invertebrate",
    ];
    if (families.filter((k) => facts[k]).length === 1)
      for (const k of families) facts[k] ??= false;
    facts.animal = true;
  }
  if (c === "movies") {
    if (facts.tv_series && !facts.movie) facts.movie = false;
    if (facts.movie && !facts.tv_series) facts.tv_series = false;
    const year = Number(d.match(/^(\d{4})\b/)?.[1]);
    if (year) {
      for (const y of [1980, 1990, 2005, 2016])
        facts["debut_before_" + y] = year < y;
      facts.released_before_1995 = year < 1995;
      for (const y of [2010, 2020]) facts["released_after_" + y] = year > y;
    }
  }
  if (c === "characters") {
    const year = Number(d.match(/\((?:born )?(\d{4})(?:\)|[-–—])/i)?.[1]);
    if (year)
      for (const y of [1950, 1980, 2000]) facts["birth_before_" + y] = year < y;
    if (/\(\d{4}[-–—]\d{4}\)/.test(d)) facts.alive = false;
    if (/\bactress\b/i.test(d)) facts.male = false;
    if (facts.fictional) facts.human = false;
    else if (year || m.wikidataInstanceIds?.includes("Q5")) {
      facts.human = true;
      facts.fictional = false;
    }
  }
  if (
    c === "places" &&
    (facts.city || facts.sovereign_country) &&
    !facts.water_body
  )
    facts.water_body = false;
  if (
    c === "anything" &&
    (facts.historic_event ||
      facts.table_game ||
      facts.scientific_phenomenon ||
      facts.psychological_effect)
  )
    facts.abstract_concept = true;
  return facts;
}

// Assertions are materialized on demand. The scoring index stores their signed
// reliability as a byte, leaving source, dates and relationship IDs on the row.
export function assertion(
  entity,
  property,
  derived = derive(entity),
  compiled = false,
) {
  const { metadata: m = {}, attributes: a = {} } = entity;
  const value = a[property] ?? derived[property];
  const inferred = typeof a[property] !== "boolean";
  const tentative =
    m.provisionalAttributeKeys?.includes(property) ||
    m.trustLevel === "provisional";
  const learned = m.learnedAttributeKeys?.includes(property);
  if (
    !compiled &&
    (inferred || learned || tentative) &&
    !m.conflicts?.includes(property) &&
    !m.notApplicable?.includes(property)
  ) {
    const sourced = describeEvidence(entity, property);
    if (sourced && (!inferred || sourced.status === "sourced" || value == null))
      return sourced;
  }
  const source = learned
    ? "gameplay"
    : tentative
      ? "proposal"
      : inferred && m.ancestors?.includes(property)
        ? "WordNet 3.0"
        : m.sources?.[0]?.name || m.source || "catalog";
  const status = m.conflicts?.includes(property)
    ? "ambiguous"
    : m.notApplicable?.includes(property)
      ? "not_applicable"
      : typeof value !== "boolean"
        ? "unknown"
        : tentative || learned || inferred
          ? "inferred"
          : "confirmed";
  const confidence =
    status === "confirmed" || status === "inferred"
      ? Math.min(
          tentative ? 0.7 : 1,
          m.attributeReliability?.[property] ??
            (inferred ? 0.85 : (m.sourceConfidence ?? 0.95)),
        )
      : 0;
  return {
    id: entity.id,
    property,
    value: confidence ? value : null,
    source,
    status,
    confidence,
    observedAt: m.retrievedAt || null,
    validAt: m.validAt?.[property] || null,
  };
}
