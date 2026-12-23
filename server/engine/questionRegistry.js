import { matchesRelationQuestion } from "../knowledge/graphFacts.js";

function sanitizeText(value, maxLen = 200) {
  let out = "";
  for (const ch of String(value ?? "")) {
    const code = ch.charCodeAt(0);
    out += code < 32 || code === 127 ? " " : ch;
  }
  return out.replace(/\s+/g, " ").trim().slice(0, maxLen);
}

/**
 * MindPeek V5 Single Canonical Question Registry & Semantic Identity Engine.
 * Shared across DB/importer, deterministic selector, evidence tracker,
 * AI sanitizer, and turn/session history guard so no question predicate
 * can ever bypass deduplication across wording or pronoun variations.
 */

export const GEOGRAPHY_TREE = {
  continents: {
    origin_north_america: {
      label: "North America",
      subregions: [],
      countries: ["origin_us", "origin_canada", "origin_mexico"],
    },
    origin_south_america: {
      label: "South America",
      subregions: [],
      countries: ["origin_brazil", "argentine", "origin_colombia"],
    },
    origin_europe: {
      label: "Europe",
      subregions: ["origin_nordic"],
      countries: [
        "origin_uk",
        "origin_france",
        "origin_germany",
        "origin_italy",
        "origin_spain",
        "portuguese",
        "origin_russia",
        "origin_netherlands",
        "origin_switzerland",
        "origin_poland",
        "origin_greece",
        "origin_ireland",
        "origin_denmark",
        "origin_sweden",
        "origin_norway",
      ],
    },
    origin_asia: {
      label: "Asia",
      subregions: ["origin_east_asia", "origin_south_asia", "origin_southeast_asia", "origin_middle_east"],
      countries: [
        "origin_india",
        "origin_south_india",
        "origin_japan",
        "origin_korea",
        "origin_china",
        "origin_sri_lanka",
        "origin_singapore",
        "origin_pakistan",
        "origin_thailand",
        "origin_indonesia",
        "origin_timor_leste",
        "origin_yemen",
        "origin_turkey",
      ],
    },
    origin_africa: {
      label: "Africa",
      subregions: [],
      countries: ["origin_egypt", "origin_nigeria", "origin_south_africa", "origin_kenya"],
    },
    origin_oceania: {
      label: "Oceania",
      subregions: [],
      countries: ["origin_australia", "origin_new_zealand"],
    },
  },
  subregions: {
    origin_nordic: {
      continent: "origin_europe",
      countries: ["origin_denmark", "origin_sweden", "origin_norway"],
    },
    origin_east_asia: {
      continent: "origin_asia",
      countries: ["origin_japan", "origin_korea", "origin_china"],
    },
    origin_south_asia: {
      continent: "origin_asia",
      countries: ["origin_india", "origin_south_india", "origin_sri_lanka", "origin_pakistan"],
    },
    origin_southeast_asia: {
      continent: "origin_asia",
      countries: ["origin_singapore", "origin_thailand", "origin_indonesia", "origin_timor_leste"],
    },
    origin_middle_east: {
      continent: "origin_asia",
      countries: ["origin_turkey", "origin_yemen"],
    },
  },
  subnational: {
    origin_south_india: {
      country: "origin_india",
      subregion: "origin_south_asia",
      continent: "origin_asia",
    },
  },
};

export const ATTRIBUTE_CANONICAL_SYNONYMS = {
  is_human: "human",
  real_person: "human",
  is_real: "human",
  exists_in_real_life: "human",
  real_life: "human",
  is_fictional: "fictional",
  fictional_character: "fictional",
  is_animal: "animal",
  living_creature: "animal",
  politics: "politician",
  political_office: "politician",
  elected_office: "politician",
  political_leader: "politician",
  current_head_of_state: "head_of_state",
  currently_head_of_state: "head_of_state",
  serving_head_of_state: "head_of_state",
  prime_minister_or_president: "head_of_state",
  leader_of_country: "head_of_state",
  state_governor: "regional_leader",
  football: "footballer",
  soccer: "footballer",
  soccer_player: "footballer",
  sport: "athlete",
  sports: "athlete",
  indian: "origin_india",
  from_india: "origin_india",
  india: "origin_india",
  american: "origin_us",
  usa: "origin_us",
  united_states: "origin_us",
  us: "origin_us",
  japanese: "origin_japan",
  japan: "origin_japan",
  korean: "origin_korea",
  origin_south_korea: "origin_korea",
  south_korea: "origin_korea",
  korea: "origin_korea",
  french: "origin_france",
  france: "origin_france",
  british: "origin_uk",
  uk: "origin_uk",
  united_kingdom: "origin_uk",
  german: "origin_germany",
  germany: "origin_germany",
  italian: "origin_italy",
  italy: "origin_italy",
  spanish: "origin_spain",
  spain: "origin_spain",
  chinese: "origin_china",
  china: "origin_china",
  canadian: "origin_canada",
  canada: "origin_canada",
  australian: "origin_australia",
  australia: "origin_oceania",
  sri_lanka: "origin_sri_lanka",
  sri_lankan: "origin_sri_lanka",
  singapore: "origin_singapore",
  singaporean: "origin_singapore",
  origin_argentina: "argentine",
  argentinian: "argentine",
  origin_portugal: "portuguese",
  tamil_language: "language_tamil",
  tamil: "language_tamil",
  hindi_language: "language_hindi",
  hindi: "language_hindi",
  english_language: "language_english",
  english: "language_english",
  japanese_language: "language_japanese",
  korean_language: "language_korean",
  tv_show: "tv_series",
  television: "tv_series",
  film: "movie",
};

const COUNTRY_ENTITY_TOKENS = [
  { key: "us", label: "United States", regex: /\b(united states|u\.s\.a?\.?|america|american)\b/i },
  { key: "canada", label: "Canada", regex: /\b(canada|canadian)\b/i },
  { key: "mexico", label: "Mexico", regex: /\b(mexico|mexican)\b/i },
  { key: "brazil", label: "Brazil", regex: /\b(brazil|brazilian)\b/i },
  { key: "uk", label: "UK", regex: /\b(united kingdom|u\.k\.?|britain|british|england|englishman|englishwoman)\b/i },
  { key: "france", label: "France", regex: /\b(france|french)\b/i },
  { key: "germany", label: "Germany", regex: /\b(germany|german)\b/i },
  { key: "italy", label: "Italy", regex: /\b(italy|italian)\b/i },
  { key: "spain", label: "Spain", regex: /\b(spain|spanish)\b/i },
  { key: "russia", label: "Russia", regex: /\b(russia|russian)\b/i },
  { key: "denmark", label: "Denmark", regex: /\b(denmark|danish|dane)\b/i },
  { key: "sweden", label: "Sweden", regex: /\b(sweden|swedish|swede)\b/i },
  { key: "norway", label: "Norway", regex: /\b(norway|norwegian)\b/i },
  { key: "india", label: "India", regex: /\b(india|indian)\b(?!\s+ocean\b|.*south india)/i },
  { key: "south_india", label: "South India", regex: /\b(south india|south indian)\b/i },
  { key: "china", label: "China", regex: /\b(china|chinese)\b(?!.*language)/i },
  { key: "japan", label: "Japan", regex: /\b(japan|japanese)\b(?!.*language)/i },
  { key: "korea", label: "South Korea", regex: /\b(south korea|korean)\b(?!.*language)/i },
  { key: "sri_lanka", label: "Sri Lanka", regex: /\b(sri lanka|sri lankan)\b/i },
  { key: "singapore", label: "Singapore", regex: /\b(singapore|singaporean)\b/i },
  { key: "thailand", label: "Thailand", regex: /\b(thailand|thai)\b/i },
  { key: "timor_leste", label: "Timor-Leste", regex: /\b(timor[- ]leste|east timor)\b/i },
  { key: "yemen", label: "Yemen", regex: /\b(yemen|yemeni)\b/i },
  { key: "australia", label: "Australia", regex: /\b(australia|australian)\b/i },
];

const CONTINENT_RULES = [
  ["origin_north_america", /\b(north america|north american)\b/i],
  ["origin_south_america", /\b(south america|south american|latin america|latin american)\b/i],
  ["origin_europe", /\b(europe|european)\b/i],
  ["origin_nordic", /\b(nordic|scandinavia|scandinavian)\b/i],
  ["origin_oceania", /\b(oceania|australia or new zealand|new zealand)\b/i],
  ["origin_east_asia", /\b(east asia|east asian)\b/i],
  ["origin_south_asia", /\b(south asia|south asian|indian subcontinent)\b/i],
  ["origin_southeast_asia", /\b(southeast asia|southeast asian)\b/i],
  ["origin_asia", /(?<!east )(?<!south )\b(asia|asian)\b/i],
  ["origin_africa", /\b(africa|african)\b/i],
  ["argentine", /\b(argentina|argentine|argentinian)\b/i],
  ["portuguese", /\b(portugal|portuguese)\b/i],
];

const NON_GEO_PREDICATE_RULES = [
  ["human", /\b(is|was)\s+(it|he|she|this|that|your character|this character|the character|this person|the person)\s+real\b(?!\s+(?:estate|madrid|world|city))|\breal person\b|\breal life person\b|\breal-life person\b|\bexist(?:s)? in real life\b/i, "identity"],
  ["human_species", /\bhuman being\b|\bis (?:your character|this character|he|she|it) human\b/i, "species"],
  ["fictional", /\bfictional\b/i, "identity"],
  ["alive", /\bstill alive\b|\bcurrently alive\b|\bliving today\b|\balive today\b/i, "era"],
  ["male", /\b(?:is|was)\s+(?:your character|this person|this character|it|he|she)?\s*(?:a\s+)?male\b|\ba man\b/i, "identity"],
  ["head_of_state", /\bhead of state\b|\bcurrently serving as (?:a )?(?:president|prime minister|leader of a country|head of state)\b|\bcurrently leading a country\b|\bis (?:your character|he|she) (?:a )?(?:current )?(?:president or prime minister|head of state)\b/i, "political_office"],
  ["politician", /\bpolitician\b|\bpolitical leader\b|\belected (?:political )?office\b|\bpublic office\b|\bgovernment leader\b|\bin politics\b/i, "occupation"],
  ["athlete", /\bathlete\b|\bplays?\s+(?:professional )?sports?\b|\bknown for (?:a )?sport\b/i, "occupation"],
  ["footballer", /\bfootball(?:er)?\b|\bsoccer\b/i, "sport"],
  ["cricketer", /\bcricket(?:er)?\b/i, "sport"],
  ["actor", /(?<!played by a real )\b(?:actor|actress)\b|\bacting career\b/i, "occupation"],
  ["director", /\bdirector\b|\bfilmmaker\b|\bdirects movies\b/i, "occupation"],
  ["musician", /\bmusician\b|\bsinger\b|\bplays music\b|\bknown for music\b/i, "occupation"],
  ["scientist", /\bscientist\b|\bknown for science\b|\bphysics, chemistry\b/i, "occupation"],
  ["writer", /\bwriter\b|\bauthor\b|\bnovelist\b/i, "occupation"],
  ["superhero", /\bsuperhero\b/i, "role"],
  ["marvel", /\bmarvel\b/i, "franchise"],
  ["dc", /\b(?:from dc|dc comics|dc universe)\b/i, "franchise"],
  ["villain_antagonist", /\bvillain\b|\bbad guy\b|\bantagonist\b/i, "role"],
  ["hero_protagonist", /\bhero\b(?!.*superhero)/i, "role"],
  ["criminal_role", /\bcommits? crimes\b|\bcriminal\b|\bhitman\b|\bassassin\b|\bgangster\b|\bbreaks? laws\b/i, "role"],
  ["supernatural_powers", /\bsuperpowers\b|\bmagic powers\b|\bmagical powers\b/i, "ability"],
  ["live_action", /\blive-action\b|\blive action\b|\bplayed by a real actor\b/i, "medium"],
  ["video_game_character", /\bvideo game\b/i, "medium"],
  ["book_character", /\bfrom a book\b|\bnovel\b/i, "medium"],
  ["comic_character", /\bcomics?\b|\bmanga\b/i, "medium"],
  ["tv_series", /\btv show\b|\btelevision\b|\bstreaming show\b|\btv series\b/i, "medium"],
  ["movie", /\bis it a movie\b|\bmainly from movies\b|\bfeature film\b/i, "medium"],
  ["animated", /\bcartoon\b|\banime\b|\banimated (?:character|film|movie|show|series|feature)\b|\bis (?:it|he|she|your character|this) (?:an )?animated\b/i, "medium"],
  ["mammal", /\bmammal\b/i, "taxonomy"],
  ["bird", /\bbird\b/i, "taxonomy"],
  ["reptile", /\breptile\b/i, "taxonomy"],
  ["amphibian", /\bamphibian\b/i, "taxonomy"],
  ["lives_in_groups", /\blive in (?:big |large |small )?groups?\b/i, "habitat"],
  ["wild_animal", /\blive in the wild\b/i, "habitat"],
  ["forest_jungle", /\blive in (?:a |the )?(?:forests?|jungles?)\b/i, "habitat"],
  ["lives_cold_places", /\blive in (?:cold|snowy)\b/i, "habitat"],
  ["aquatic", /\blive in water\b/i, "habitat"],
  ["cave_dwelling", /\blive in caves?\b/i, "habitat"],
  ["lives_in_fresh_water", /\blive in fresh ?water\b/i, "habitat"],
  ["mountain_animal", /\blive in (?:the )?mountains?\b/i, "habitat"],
  ["fish", /\bis it a fish\b|\bkind of fish\b/i, "taxonomy"],
  ["invertebrate", /\binsect\b|\bspider\b|\binvertebrate\b|\bno backbone\b/i, "taxonomy"],
  ["herbivore", /\beat plants\b|\bherbivore\b/i, "diet"],
  ["carnivore", /\beat meat\b|\bcarnivore\b/i, "diet"],
  ["domestic_pet", /\bpet or farm\b|\bdomesticated\b|\bkept as a pet\b/i, "habitat"],
  ["nocturnal", /\bactive at night\b|\bnocturnal\b/i, "behavior"],
  ["has_horns_antlers", /\bhorns or antlers\b|\bhas horns\b/i, "appearance"],
  ["distinctive_nose_snout", /\bspecial nose\b|\blong or special nose\b|\bsnout\b/i, "appearance"],
  ["lays_eggs", /\blay eggs?\b/i, "taxonomy"],
  ["venomous_poisonous", /\bvenomous\b|\bpoisonous\b/i, "behavior"],
  ["stripes_spots", /\bstripes or spots\b|\bstriped\b|\bspotted\b/i, "appearance"],
  ["can_fly", /\bcan it fly\b/i, "behavior"],
  ["electronic", /\belectricity\b|\belectronic\b|\bbattery\b/i, "mechanism"],
  ["wooden", /\bmade of wood\b|\bwooden\b/i, "material"],
  ["metallic", /\bmade of metal\b|\bmetallic\b/i, "material"],
  ["sharp_blade", /\bsharp edge\b|\bsharp blade\b|\bsharp point\b/i, "purpose"],
  ["writing_reading", /\bwrite or read\b/i, "purpose"],
  ["keeps_time", /\bkeep or measure time\b|\bmeasure time\b/i, "purpose"],
  ["optical_lens", /\bglass lenses\b|\boptical lens\b/i, "mechanism"],
  ["measuring_tool", /\bmeasure weight\b|\bmeasuring\b|\bmeasure size\b/i, "purpose"],
  ["construction_tool", /\bbuilders or mechanics\b|\bbuilders or workers\b|\bconstruction tool\b/i, "environment"],
  ["kitchen_item", /\bused in a kitchen\b|\bkitchen\b/i, "environment"],
  ["uses_string_or_cord", /\bstring or rope\b|\bstring or cord\b/i, "mechanism"],
  ["ancient_pre1900", /\bbefore 1900\b|\bancient\b/i, "era"],
  ["capital_city", /\bcapital city\b/i, "place_scale"],
  ["sovereign_country", /\bis it a country\b|\bentire country\b|\bsovereign\b/i, "place_scale"],
  ["city", /\bis it a city\b|\bbig city\b|\btown or city\b/i, "place_scale"],
  ["island_place", /\bis it an island\b/i, "place_type"],
  ["religious_site", /\btemple, church\b|\bholy site\b/i, "place_type"],
  ["spicy", /\btaste spicy\b|\bspicy\b/i, "taste"],
  ["has_rice", /\bwith rice\b|\bmade with rice\b/i, "ingredients"],
  ["has_noodles_pasta", /\bnoodles or pasta\b/i, "ingredients"],
  ["sweet", /\btaste sweet\b|\bsweet dish\b|\bis it a dessert\b/i, "taste"],
  ["savory", /\bsavory\b|\bsalty\b/i, "taste"],
  ["beverage", /\ba drink\b|\bbeverage\b/i, "food_format"],
  ["scientific_phenomenon", /\bscientific law\b|\bnatural effect\b|\bphysics\b/i, "domain"],
  ["psychological_effect", /\bhuman mind works\b|\bpsychological\b/i, "domain"],
];

const RELATIONSHIP_PREFIXES = [
  { rel: "birthplace", prefix: "birthplace_", regex: /\b(born in|birthplace|place of birth)\b/i },
  { rel: "residence", prefix: "residence_", regex: /\b(live in|lived in|reside in|residence|based in)\b/i },
  { rel: "story_setting", prefix: "set_in_", regex: /\b(story set|set in|takes place in|story happen)\b/i },
  { rel: "filming_location", prefix: "filmed_in_", regex: /\b(filmed in|shot in)\b/i },
  { rel: "official_language", prefix: "official_", regex: /\bofficial languages?\b/i },
  { rel: "spoken_language", prefix: "language_", regex: /\b(language|spoken in|speak|in tamil|in hindi|in english|in japanese|in korean)\b/i },
];

const SUBJECT_WRAPPER_RE =
  /^(?:is|are|was|were|does|do|did|can|could|would|has|have)\s+(?:it|this|that|he|she|they|your character|this character|this person|the character|the person|the movie|the show|the animal|the object|the place|the brand|the food|this entity|the entity)\s+/i;

const SYNONYM_TOKEN_MAP = {
  real: "real",
  exist: "real",
  exists: "real",
  living: "alive",
  alive: "alive",
  currently: "current",
  serving: "current",
  present: "current",
  prime: "head_of_state",
  president: "head_of_state",
  head: "head_of_state",
  politician: "politics",
  political: "politics",
  office: "politics",
  tv: "television",
  telly: "television",
  film: "movie",
  films: "movie",
  movies: "movie",
  cinema: "movie",
  fictional: "fiction",
  imaginary: "fiction",
  invented: "fiction",
  authored: "writer",
  author: "writer",
  writer: "writer",
  novelist: "writer",
  actor: "actor",
  actress: "actor",
  acting: "actor",
  singer: "music",
  musician: "music",
  song: "music",
  band: "music",
  footballer: "football",
  soccer: "football",
  nation: "country",
  kingdom: "country",
  european: "europe",
  asian: "asia",
  american: "united_states",
  british: "uk",
  japanese: "japan",
  korean: "korea",
  indian: "india",
  french: "france",
  german: "germany",
};

const STOP_TOKEN_SET = new Set([
  "is",
  "are",
  "was",
  "were",
  "does",
  "do",
  "did",
  "has",
  "have",
  "can",
  "could",
  "would",
  "he",
  "she",
  "they",
  "it",
  "him",
  "her",
  "his",
  "their",
  "them",
  "this",
  "that",
  "your",
  "a",
  "an",
  "the",
  "as",
  "in",
  "on",
  "at",
  "by",
  "for",
  "of",
  "to",
  "from",
  "with",
  "character",
  "person",
  "animal",
  "object",
  "thing",
  "place",
  "movie",
  "show",
  "brand",
  "food",
  "dish",
  "known",
  "mainly",
  "primarily",
  "usually",
  "typically",
  "mostly",
  "generally",
  "life",
  "being",
]);

export function canonicalizeAttributeKey(rawAttr) {
  const clean = String(rawAttr || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (!clean) return null;
  return ATTRIBUTE_CANONICAL_SYNONYMS[clean] || clean;
}

export function detectSpatialRelationship(questionText = "", attributeHint = null) {
  const cleanQ = sanitizeText(questionText, 220);
  const hint = canonicalizeAttributeKey(attributeHint);

  if (hint) {
    if (hint.startsWith("birthplace_")) return { relationship: "birthplace", prefix: "birthplace_" };
    if (hint.startsWith("residence_")) return { relationship: "residence", prefix: "residence_" };
    if (hint.startsWith("set_in_")) return { relationship: "story_setting", prefix: "set_in_" };
    if (hint.startsWith("filmed_in_")) return { relationship: "filming_location", prefix: "filmed_in_" };
    if (hint === "official_portuguese") return { relationship: "official_language", prefix: "official_" };
    if (hint.startsWith("language_") || hint === "english_widely_spoken") {
      return { relationship: "spoken_language", prefix: "language_" };
    }
    if (hint.startsWith("origin_") || hint === "argentine" || hint === "portuguese") {
      return { relationship: "nationality_origin", prefix: "origin_" };
    }
  }

  for (const rule of RELATIONSHIP_PREFIXES) {
    if (rule.regex.test(cleanQ)) {
      if (rule.prefix === "residence_" &&
          NON_GEO_PREDICATE_RULES.some(([, pattern, scope]) => scope === "habitat" && pattern.test(cleanQ))) {
        continue;
      }
      return { relationship: rule.rel, prefix: rule.prefix };
    }
  }

  return { relationship: null, prefix: null };
}

export function getGeographyLevel(attribute) {
  const key = canonicalizeAttributeKey(attribute);
  if (!key) return null;
  if (GEOGRAPHY_TREE.continents[key]) return { level: "continent", continent: key, parent: null };
  if (GEOGRAPHY_TREE.subregions[key]) {
    const info = GEOGRAPHY_TREE.subregions[key];
    return { level: "subregion", continent: info.continent, parent: info.continent };
  }
  if (GEOGRAPHY_TREE.subnational[key]) {
    const info = GEOGRAPHY_TREE.subnational[key];
    return { level: "subnational", continent: info.continent, parent: info.country };
  }
  for (const [subKey, subInfo] of Object.entries(GEOGRAPHY_TREE.subregions)) {
    if (subInfo.countries.includes(key)) {
      return { level: "country", continent: subInfo.continent, subregion: subKey, parent: subKey };
    }
  }
  for (const [contKey, contInfo] of Object.entries(GEOGRAPHY_TREE.continents)) {
    if (contInfo.countries.includes(key)) {
      return { level: "country", continent: contKey, subregion: null, parent: contKey };
    }
  }
  return null;
}

export function normalizePredicateSignature(questionText = "") {
  let text = sanitizeText(questionText, 220)
    .toLowerCase()
    .replace(/[?!.,'"]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  text = text.replace(SUBJECT_WRAPPER_RE, "");

  const rawTokens = text.split(/\s+/).filter(Boolean);
  const mapped = [];
  for (const tok of rawTokens) {
    if (STOP_TOKEN_SET.has(tok)) continue;
    const stemmed = tok.length > 4 && tok.endsWith("s") && !tok.endsWith("ss") ? tok.slice(0, -1) : tok;
    const norm = SYNONYM_TOKEN_MAP[tok] || SYNONYM_TOKEN_MAP[stemmed] || stemmed;
    if (norm && !STOP_TOKEN_SET.has(norm)) {
      mapped.push(norm);
    }
  }

  // Normalize order-independent bags with relationship tags kept explicit
  const uniqueSorted = [...new Set(mapped)].sort();
  return uniqueSorted.join("_") || "unknown_predicate";
}

export function extractCanonicalDependencies(questionText = "", category = "anything") {
  const clean = sanitizeText(questionText, 220);
  if (!clean) return [];
  const deps = [];
  const animeOnly = (category === "characters" || category === "anything") &&
    /\b(?:(?:from|in)\s+(?:an?\s+)?anime|an? anime character)\b/i.test(clean) &&
    !/\b(?:cartoons?|animated|animation|or)\b/i.test(clean);
  if (animeOnly) deps.push("anime_character");

  const relInfo = detectSpatialRelationship(clean, null);

  if (relInfo.prefix === "language_") {
    if (/\btamil\b/i.test(clean)) deps.push("language_tamil");
    if (/\bhindi\b/i.test(clean)) deps.push("language_hindi");
    if (/\benglish\b/i.test(clean)) deps.push("language_english");
    if (/\bjapanese\b/i.test(clean)) deps.push("language_japanese");
    if (/\bkorean\b/i.test(clean)) deps.push("language_korean");
  }

  for (const [canonKey, pattern] of CONTINENT_RULES) {
    if (pattern.test(clean)) {
      if (relInfo.prefix && relInfo.prefix !== "language_" && relInfo.prefix !== "origin_") {
        deps.push(`${relInfo.prefix}${canonKey.replace(/^origin_/, "")}`);
      } else {
        deps.push(canonKey);
      }
    }
  }

  for (const c of COUNTRY_ENTITY_TOKENS) {
    if (c.regex.test(clean)) {
      if (relInfo.prefix && relInfo.prefix !== "language_") {
        deps.push(`${relInfo.prefix}${c.key}`);
      } else if (c.key === "australia") {
        deps.push("origin_oceania");
      } else {
        deps.push(`origin_${c.key}`);
      }
    }
  }

  for (const [canonKey, pattern] of NON_GEO_PREDICATE_RULES) {
    if (animeOnly && canonKey === "animated") continue;
    if (pattern.test(clean)) {
      deps.push(canonKey);
    }
  }

  return [...new Set(deps.map(canonicalizeAttributeKey).filter(Boolean))];
}

/**
 * Resolves a unified canonical question record containing canonical ID,
 * semantic predicate signature, relationship type, and geography metadata.
 */
// Canonicalization depends only on the wording, hint and category. Reuse
// that work across gates and history replays, never cache player answers.
const canonicalCache = new Map();
export function resolveCanonicalQuestion(questionText = "", attributeHint = null, category = "anything") {
  const key = JSON.stringify([category, attributeHint, questionText]);
  if (canonicalCache.has(key)) return canonicalCache.get(key);
  const record = parseCanonicalQuestion(questionText, attributeHint, category);
  Object.freeze(record.dependencies);
  if (record.geoInfo) Object.freeze(record.geoInfo);
  if (canonicalCache.size >= 2048) canonicalCache.delete(canonicalCache.keys().next().value);
  canonicalCache.set(key, Object.freeze(record));
  return record;
}

function parseCanonicalQuestion(
  questionText = "",
  attributeHint = null,
  category = "anything"
) {
  const cleanText = sanitizeText(questionText, 220);
  const normalizedHint = canonicalizeAttributeKey(attributeHint);
  if (normalizedHint && matchesRelationQuestion(normalizedHint, category, cleanText)) {
    return {
      canonicalId: normalizedHint,
      semanticPredicate: normalizedHint,
      predicateSignature: normalizePredicateSignature(cleanText),
      relationship: "catalog_relation",
      dependencies: [normalizedHint],
      geoInfo: null,
      attributeKey: normalizedHint,
    };
  }
  const deps = extractCanonicalDependencies(cleanText, category);
  if ((normalizedHint === "english_widely_spoken" && category === "places" && /speak English/i.test(cleanText)) ||
      (normalizedHint === "household_appliances" && category === "brands" && /home or kitchen gear/i.test(cleanText))) {
    deps.splice(0, deps.length, normalizedHint);
  }
  const relMeta = detectSpatialRelationship(cleanText, normalizedHint);

  let canonicalId = null;
  if (relMeta.prefix && relMeta.prefix !== "origin_") {
    const prefixedHint =
      normalizedHint && normalizedHint.startsWith(relMeta.prefix) ? normalizedHint : null;
    const remappedDeps = deps
      .filter((d) => d.startsWith("origin_") || d === "argentine" || d === "portuguese")
      .map((d) => {
        const bare = d.replace(/^origin_/, "");
        return `${relMeta.prefix}${bare}`;
      });
    if (prefixedHint) {
      canonicalId = prefixedHint;
    } else if (remappedDeps.length === 1) {
      canonicalId = remappedDeps[0];
    } else if (deps.length === 1) {
      canonicalId = deps[0];
    }
  } else if (deps.length === 1) {
    canonicalId = deps[0];
  } else if (normalizedHint && deps.includes(normalizedHint)) {
    canonicalId = normalizedHint;
  } else if (deps.length > 1) {
    canonicalId = [...deps].sort().join("+");
  } else if (normalizedHint && !/^dyn_\d+/.test(normalizedHint) && !/^q_\d+$/.test(normalizedHint)) {
    canonicalId = normalizedHint;
  }

  const predicateSig = normalizePredicateSignature(cleanText);
  const semanticPredicate = canonicalId
    ? relMeta.relationship &&
      !canonicalId.startsWith(relMeta.prefix || "") &&
      !(relMeta.prefix === "origin_" && ["argentine", "portuguese"].includes(canonicalId))
      ? `${relMeta.relationship}::${canonicalId}`
      : canonicalId
    : relMeta.relationship
      ? `${relMeta.relationship}::${predicateSig}`
      : predicateSig;

  const finalId = canonicalId || semanticPredicate;
  const matchedRule = NON_GEO_PREDICATE_RULES.find(([id]) => id === finalId);
  const geoInfo = getGeographyLevel(finalId);

  const relationship =
    relMeta.relationship ||
    (matchedRule ? matchedRule[2] : geoInfo ? "nationality_origin" : category === "characters" ? "character_trait" : "trait");

  return {
    canonicalId: finalId,
    semanticPredicate,
    predicateSignature: predicateSig,
    relationship,
    dependencies: deps,
    geoInfo,
    attributeKey: finalId === "anime_character"
      ? finalId
      : normalizedHint && !/^dyn_\d+/.test(normalizedHint) ? normalizedHint : finalId,
  };
}

/**
 * Normalizes a turn history entry for durable session storage.
 */
export function buildQuestionHistoryEntry({
  turnNumber,
  turnId = null,
  question,
  attribute = null,
  answer = null,
  category = "anything",
  source = "deterministic",
  answeredAt = null,
}) {
  const canon = resolveCanonicalQuestion(question, attribute, category);
  return {
    turnNumber: Number(turnNumber || 1),
    turnId: turnId || null,
    questionId: canon.canonicalId,
    canonicalPredicate: canon.semanticPredicate,
    predicateSignature: canon.predicateSignature,
    relationship: canon.relationship,
    attribute: attribute || canon.attributeKey,
    question: sanitizeText(question, 220),
    answer: answer || null,
    source,
    answeredAt: answeredAt || new Date().toISOString(),
  };
}
