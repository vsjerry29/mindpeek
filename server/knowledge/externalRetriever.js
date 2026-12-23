import { scoreEntityEvidence } from "../engine/probability.js";
import {
  isAcceptableSearchMatch,
  isCompatibleWithEvidence,
  validateEntityForCategory,
} from "./entityValidator.js";
import { normalizeKey } from "./normalizer.js";
import { TRUST_LEVELS } from "./schema.js";
import { extractDistinctiveTraits } from "./traitEvidence.js";
import { selectEvidencePassages } from "../engine/openWorldEvidence.js";
import { COUNTRY_QID_TO_ATTR, OCCUPATION_QID_MAP, GENRE_QID_MAP, directGraphFilters, readGraphQuestionKey, relationAttributes, wikidataRelations } from "./graphFacts.js";

const COUNTRY_QID_MAP = {
  Q668: { origin_india: true, origin_asia: true },
  Q30: { origin_us: true, origin_north_america: true },
  Q16: { origin_canada: true, origin_north_america: true },
  Q145: { origin_uk: true, origin_europe: true },
  Q142: { origin_france: true, origin_europe: true },
  Q183: { origin_germany: true, origin_europe: true },
  Q38: { origin_europe: true },
  Q29: { origin_europe: true },
  Q45: { origin_europe: true, portuguese: true },
  Q35: { origin_denmark: true, origin_nordic: true, origin_europe: true },
  Q34: { origin_sweden: true, origin_nordic: true, origin_europe: true },
  Q20: { origin_norway: true, origin_nordic: true, origin_europe: true },
  Q215: { origin_europe: true },
  Q222: { origin_europe: true },
  Q39: { origin_europe: true },
  Q55: { origin_europe: true },
  Q230: { origin_europe: true },
  Q17: { origin_japan: true, origin_east_asia: true, origin_asia: true },
  Q884: { origin_korea: true, origin_east_asia: true, origin_asia: true },
  Q148: { origin_east_asia: true, origin_asia: true },
  Q854: { origin_sri_lanka: true, origin_asia: true },
  Q334: { origin_singapore: true, origin_asia: true },
  Q155: { origin_south_america: true },
  Q414: { origin_south_america: true, argentine: true },
  Q1019: { origin_africa: true },
  Q664: { origin_oceania: true },
  Q408: { origin_oceania: true },
};

// Strictly decoupled from origin countries or excluding other languages
const LANGUAGE_QID_MAP = {
  Q1860: { language_english: true },
  Q5885: { language_tamil: true },
  Q1568: { language_hindi: true },
  Q5287: { language_japanese: true },
  Q9176: { language_korean: true },
};

const SETTING_QID_MAP = {
  Q668: { set_in_india: true },
};

const FILMING_QID_MAP = {
  Q668: { filmed_in_india: true },
};

const INSTANCE_QID_MAP = {
  Q5: { type: "human", attrs: { human: true, human_species: true, fictional: false } },
  Q95074: { type: "fictional_character", attrs: { fictional: true, human: false } },
  Q15632617: { type: "fictional_character", attrs: { fictional: true, human: false, human_species: true } },
  Q15773317: { type: "fictional_character", attrs: { fictional: true, human: false, tv_series: true } },
  Q15773347: { type: "fictional_character", attrs: { fictional: true, human: false, movie: true } },
  Q11424: { type: "work", category: "movies", attrs: { movie: true } },
  Q5398426: { type: "work", category: "movies", attrs: { tv_series: true } },
  Q16521: { type: "animal", category: "animals", attrs: { animal: true } },
  Q729: { type: "animal", category: "animals", attrs: { animal: true } },
  Q6256: { type: "place", category: "places", attrs: { sovereign_country: true } },
  Q515: { type: "place", category: "places", attrs: { city: true } },
  Q33837: { type: "place", category: "places", attrs: { natural_feature: true } },
  Q23442: { type: "place", category: "places", attrs: { natural_feature: true } },
  Q23397: { type: "place", category: "places", attrs: { water_body: true, natural_feature: true } },
  Q4830453: { type: "organization", category: "brands", attrs: {} },
  Q2095: { type: "food", category: "food", attrs: {} },
  Q746549: { type: "food", category: "food", attrs: {} },
};

function getClaimEntityIds(claims, prop) {
  const list = claims?.[prop] || [];
  const ids = [];
  for (const item of list) {
    if (item.rank === "deprecated") continue;
    const id = item?.mainsnak?.datavalue?.value?.id;
    if (id) ids.push(id);
  }
  return ids;
}

function getClaimYear(claims, prop) {
  const time = claims?.[prop]?.find?.(claim => claim.rank !== "deprecated")?.mainsnak?.datavalue?.value?.time;
  if (typeof time !== "string") return null;
  const match = time.match(/^([+-]?\d{1,6})-/);
  return match ? Number(match[1]) : null;
}

export function extractTraitsFromTextDescription(text = "", categoryHint = "anything") {
  const lower = String(text || "").toLowerCase();
  const attrs = {};
  if (!lower) return attrs;

  if (/\b(tamil|kollywood)\b/.test(lower)) attrs.language_tamil = true;
  if (/\b(hindi|bollywood)\b/.test(lower)) attrs.language_hindi = true;
  if (/\b(japanese|anime)\b/.test(lower)) attrs.language_japanese = true;
  if (/\b(korean|k-drama)\b/.test(lower)) attrs.language_korean = true;
  if (/\benglish\b/.test(lower)) attrs.language_english = true;

  if (/\bindia\b|\bindian\b/.test(lower)) {
    attrs.origin_india = true;
    attrs.origin_asia = true;
  }
  if (/\b(chennai|tamil nadu|kerala|bengaluru|hyderabad|south india)\b/.test(lower)) {
    attrs.origin_south_india = true;
  }
  if (/\b(united states|american|u\.s\.|hollywood)\b/.test(lower)) {
    attrs.origin_us = true;
    attrs.origin_north_america = true;
  }
  if (/\b(british|united kingdom|uk|england|london)\b/.test(lower)) {
    attrs.origin_uk = true;
    attrs.origin_europe = true;
  }
  if (/\b(danish|denmark|copenhagen)\b/.test(lower)) {
    attrs.origin_denmark = true;
    attrs.origin_europe = true;
  }
  if (/\b(swedish|sweden|stockholm)\b/.test(lower)) {
    attrs.origin_sweden = true;
    attrs.origin_europe = true;
  }
  if (/\b(norwegian|norway)\b/.test(lower)) {
    attrs.origin_norway = true;
    attrs.origin_europe = true;
  }
  if (/\b(french|france|paris)\b/.test(lower)) {
    attrs.origin_france = true;
    attrs.origin_europe = true;
  }
  if (/\b(german|germany|berlin)\b/.test(lower)) {
    attrs.origin_germany = true;
    attrs.origin_europe = true;
  }
  if (/\b(spanish|spain|madrid)\b/.test(lower)) {
    attrs.origin_spain = true;
    attrs.origin_europe = true;
  }
  if (/\b(italian|italy|rome|milan)\b/.test(lower)) {
    attrs.origin_italy = true;
    attrs.origin_europe = true;
  }
  if (/\b(swiss|switzerland|iceland|finnish|finland)\b/.test(lower)) {
    attrs.origin_europe = true;
  }
  if (/\b(iceland|nordic|scandinavia)\b/.test(lower)) {
    attrs.origin_nordic = true;
    attrs.origin_europe = true;
  }
  if (/\b(congo|kenya|tanzania|madagascar|ethiopia|nigeria|egypt|africa|african)\b/.test(lower)) {
    attrs.origin_africa = true;
  }
  if (/\b(korean|south korea|seoul)\b/.test(lower)) {
    attrs.origin_korea = true;
    attrs.origin_east_asia = true;
    attrs.origin_asia = true;
  }
  if (/\b(canada|canadian)\b/.test(lower)) {
    attrs.origin_canada = true;
    attrs.origin_north_america = true;
  }
  if (/\b(australia|australian|new zealand)\b/.test(lower)) {
    attrs.origin_oceania = true;
  }
  if (/\b(european|europe)\b/.test(lower)) {
    attrs.origin_europe = true;
  }
  if (/\b(japan|japanese)\b/.test(lower) && /\bfrom japan\b|\bjapanese (film|company|actor|director|dish|footballer)\b/.test(lower)) {
    attrs.origin_japan = true;
    attrs.origin_east_asia = true;
    attrs.origin_asia = true;
  }

  if (categoryHint === "movies" || /\bfilm\b|\bmovie\b|\bseries\b|\btelevised\b|\bseason\b/.test(lower)) {
    if (/\b(television series|tv series|web series|streaming series|tv show|television drama)\b/.test(lower)) {
      attrs.tv_series = true;
    } else if (/\bfilm\b|\bmovie\b/.test(lower)) {
      attrs.movie = true;
    }
    if (/\b(animated|animation|cartoon|anime)\b/.test(lower)) attrs.animated = true;
    if (/\b(live-action|live action|portrayed by|played by)\b/.test(lower)) attrs.live_action = true;
    if (/\bcrime\b|\bgangster\b/.test(lower)) attrs.genre_crime_gangster = true;
    if (/\b(sci-fi|science fiction|fantasy)\b/.test(lower)) attrs.genre_scifi_fantasy = true;
    if (/\b(action|thriller)\b/.test(lower)) attrs.genre_action_thriller = true;
    if (/\bcomedy\b/.test(lower)) attrs.genre_comedy = true;
    if (/\bdrama\b/.test(lower)) attrs.genre_drama = true;
    if (/\bhorror\b/.test(lower)) attrs.genre_horror = true;
  }

  const isExplicitlyFictional = /\b(fictional character|fictional|antagonist|protagonist|comic book|superhero|anime character|tv character)\b/.test(
    lower
  );

  if (isExplicitlyFictional) {
    attrs.fictional = true;
    attrs.human = false;
    if (categoryHint === "characters" &&
        /\b(?:anime character|manga and anime|character (?:from|in) (?:an? )?anime)\b/.test(lower)) {
      attrs.anime_character = true;
    }
    if (!/\b(alien|robot|android|monster|sponge|animal|mouse|duck|dragon|Pokemon|creature)\b/i.test(lower)) {
      attrs.human_species = true;
    }
    if (/\b(portrayed by|played by|live-action|live action)\b/.test(lower)) {
      attrs.live_action = true;
      attrs.animated = false;
    } else if (/\b(animated|cartoon|anime|manga)\b/.test(lower)) {
      attrs.animated = true;
      attrs.live_action = false;
    }
    if (/\b(television series|tv series|tv show|season \d+)\b/.test(lower)) attrs.tv_series = true;
    if (/\b(villain|antagonist|hitman|contract killer|assassin|murderer|criminal)\b/.test(lower)) {
      attrs.villain_antagonist = true;
    }
    if (/\b(hitman|contract killer|assassin|criminal|crime boss|gangster|mobster|murderer)\b/.test(lower)) {
      attrs.criminal_role = true;
    }
    if (/\bsuperhero\b/.test(lower)) attrs.superhero = true;
    if (/\b(superpower|magical|wizard|magic)\b/.test(lower)) attrs.supernatural_powers = true;
  } else {
    if (/\b(actor|actress)\b/.test(lower)) {
      attrs.actor = true;
      attrs.human = true;
      attrs.human_species = true;
      attrs.fictional = false;
    }
    if (/\b(director|filmmaker)\b/.test(lower)) {
      attrs.director = true;
      attrs.human = true;
      attrs.human_species = true;
      attrs.fictional = false;
    }
    if (/\b(cricketer)\b/.test(lower)) {
      attrs.cricketer = true;
      attrs.athlete = true;
      attrs.human = true;
      attrs.human_species = true;
      attrs.fictional = false;
    }
    if (/\b(footballer|soccer player)\b/.test(lower)) {
      attrs.footballer = true;
      attrs.athlete = true;
      attrs.human = true;
      attrs.human_species = true;
      attrs.fictional = false;
    }
    if (/\b(musician|singer|composer)\b/.test(lower)) {
      attrs.musician = true;
      attrs.human = true;
      attrs.human_species = true;
      attrs.fictional = false;
    }
    if (/\b(politician|chief minister|prime minister|president)\b/.test(lower)) {
      attrs.politician = true;
      attrs.human = true;
      attrs.human_species = true;
      attrs.fictional = false;
    }
    if (/\b(scientist|physicist|chemist|mathematician)\b/.test(lower)) {
      attrs.scientist = true;
      attrs.human = true;
      attrs.human_species = true;
      attrs.fictional = false;
    }
  }

  if (/\b(mammal|marsupial|carnivore|ungulate)\b/.test(lower)) attrs.animal = true;
  if (/\b(mammal|antelope|ungulate)\b/.test(lower)) attrs.mammal = true;
  if (/\b(herbivor|eats? plants|grazing)\b/.test(lower)) {
    attrs.herbivore = true;
    attrs.carnivore = false;
  }
  if (/\b(forest|jungle|savanna|wild|grassland|rainforest)\b/.test(lower) && /\b(mammal|animal|creature|bird|reptile|antelope|giraffe|rodent)\b/.test(lower)) {
    attrs.wild_animal = true;
  }
  if (/\b(horn|horns|antler|antlers)\b/.test(lower)) attrs.has_horns_antlers = true;
  if (/\b(snout|proboscis|bulbous nose)\b/.test(lower)) attrs.distinctive_nose_snout = true;
  if (/\bbird\b|\bparrot\b|\bfalcon\b/.test(lower)) {
    attrs.bird = true;
    attrs.animal = true;
  }
  if (/\b(surveying|measure|vertical line|plummet|level|measuring)\b/.test(lower)) {
    attrs.measuring_tool = true;
  }
  if (/\b(handheld|hand-held|hand held|pocket-sized)\b/.test(lower)) {
    attrs.handheld = true;
    attrs.portable = true;
  }
  if (/\b(instrument|tool|device|optical|measurement)\b/.test(lower) && categoryHint === "objects") {
    attrs.physical_object = true;
  }
  if (/\b(dessert|cake|pastry|sweet)\b/.test(lower) && categoryHint === "food") {
    attrs.sweet = true;
  }
  if (/\b(carpentry|masonry|construction|surveying)\b/.test(lower)) {
    attrs.construction_tool = true;
  }
  if (/\b(brass|steel|iron|lead|copper|metal|metallic)\b/.test(lower)) {
    attrs.metallic = true;
  }
  if (/\b(wood|wooden|timber|oak|bamboo)\b/.test(lower)) {
    attrs.wooden = true;
  }
  if (/\b(blade|knife|razor|sharp|cutting|scissors|chisel|saw)\b/.test(lower)) {
    attrs.sharp_blade = true;
  }
  if (/\b(lens|optical|magnifying|telescope|microscope|camera|binoculars)\b/.test(lower)) {
    attrs.optical_lens = true;
  }
  if (/\b(timepiece|clock|watch|metronome|tempo|stopwatch|hourglass|chronometer)\b/.test(lower)) {
    attrs.keeps_time = true;
  }
  if (/\b(egg-laying|monotreme|lays? eggs|oviparous)\b/.test(lower)) {
    attrs.lays_eggs = true;
  }
  if (/\b(venomous|poisonous|venom|toxic)\b/.test(lower)) {
    attrs.venomous_poisonous = true;
  }
  if (/\b(striped|stripes|spotted|spots)\b/.test(lower)) {
    attrs.stripes_spots = true;
  }
  if (/\b(forest|jungle|rainforest|woodland)\b/.test(lower) && categoryHint === "animals") {
    attrs.forest_jungle = true;
  }
  if (/\b(arboreal|climbs? trees|tree-dwelling)\b/.test(lower) && categoryHint === "animals") {
    attrs.climbs_trees = true;
  }
  if (/\b(arctic|tundra|antarctic|polar|snowy)\b/.test(lower) && categoryHint === "animals") {
    attrs.lives_cold_places = true;
  }
  if (/\b(temple|church|cathedral|mosque|shrine|monastery|abbey|holy site)\b/.test(lower)) {
    attrs.religious_site = true;
    attrs.landmark = true;
  }
  if (/\bcapital city\b|\bcapital of\b/.test(lower)) {
    attrs.capital_city = true;
    attrs.city = true;
  }
  if (/\b(coastal|coastline|seaside|harbor|harbour|island|peninsula|port city)\b/.test(lower)) {
    attrs.coastal_sea = true;
  }
  if (/\b(spicy|chili|chilli|curry|peppery|hot sauce)\b/.test(lower) && categoryHint === "food") {
    attrs.spicy = true;
    attrs.savory = true;
  }
  if (/\b(rice|biryani|risotto|paella|bibimbap|sushi)\b/.test(lower) && categoryHint === "food") {
    attrs.has_rice = true;
  }
  if (/\b(noodle|pasta|ramen|spaghetti|udon|pho|lasagna)\b/.test(lower) && categoryHint === "food") {
    attrs.has_noodles_pasta = true;
  }
  if (/\b(video game|gaming|console)\b/.test(lower) && categoryHint === "brands") {
    attrs.video_games_brand = true;
  }
  if (/\b(ancient|antiquity|medieval|19th century|18th century|17\d{2}|18\d{2}|12th century|bronze age)\b/.test(lower)) {
    attrs.ancient_pre1900 = true;
  }

  const yearMatch = categoryHint === "movies" &&
    lower.match(/\b(18\d{2}|19\d{2}|20\d{2})\s+(?:(?:indian|american|british|hindi|english|french|german|romantic|comedy|drama|animated|feature|television|live-action)\s+){0,5}(?:film|movie|series)\b/);
  if (yearMatch) {
    const year = Number(yearMatch[1]);
    attrs.released_after_2010 = year > 2010;
    attrs.released_after_2020 = year > 2020;
    attrs.released_before_1995 = year < 1995;
  }

  return { ...attrs, ...extractDistinctiveTraits(lower, categoryHint) };
}

// Bound each lookup to English and the detected script. Keep the original
// label as an alias even when the English display name is unrelated.
function searchLanguage(query) {
  const scripts = [
    [/\p{Script=Tamil}/u, "ta"], [/\p{Script=Telugu}/u, "te"],
    [/\p{Script=Kannada}/u, "kn"], [/\p{Script=Malayalam}/u, "ml"],
    [/\p{Script=Devanagari}/u, "hi"], [/\p{Script=Bengali}/u, "bn"],
    [/\p{Script=Arabic}/u, "ar"], [/\p{Script=Cyrillic}/u, "ru"],
    [/\p{Script=Hangul}/u, "ko"], [/\p{Script=Hiragana}|\p{Script=Katakana}/u, "ja"],
    [/\p{Script=Han}/u, "zh"], [/\p{Script=Thai}/u, "th"],
    [/\p{Script=Greek}/u, "el"], [/\p{Script=Hebrew}/u, "he"],
  ];
  return scripts.find(([pattern]) => pattern.test(query))?.[1] || "en";
}

export function mapWikidataRecordToEntity(rawEntity, categoryHint = "anything") {
  if (!rawEntity?.id) return null;
  const label =
    rawEntity.labels?.en?.value || Object.values(rawEntity.labels || {})[0]?.value;
  if (!label) return null;

  const claims = rawEntity.claims || {};
  const instanceIds = getClaimEntityIds(claims, "P31");
  const countryIds = [
    ...getClaimEntityIds(claims, "P495"),
    ...getClaimEntityIds(claims, "P27"),
    ...getClaimEntityIds(claims, "P17"),
  ];
  const langIds = getClaimEntityIds(claims, "P364");
  const settingIds = getClaimEntityIds(claims, "P840");
  const filmingIds = getClaimEntityIds(claims, "P915");
  const genreIds = getClaimEntityIds(claims, "P136");
  const occIds = getClaimEntityIds(claims, "P106");
  const genderIds = getClaimEntityIds(claims, "P21");
  const pubYear = getClaimYear(claims, "P577");
  const inceptionYear = getClaimYear(claims, "P571");
  const deathYear = getClaimYear(claims, "P570");
  const birthYear = getClaimYear(claims, "P569");

  const types = [];
  const attrs = {};
  let detectedCategory = categoryHint;

  for (const id of instanceIds) {
    const mapped = INSTANCE_QID_MAP[id];
    if (mapped) {
      if (mapped.type) types.push(mapped.type);
      if (mapped.category && categoryHint === "anything") {
        detectedCategory = mapped.category;
      }
      Object.assign(attrs, mapped.attrs);
    }
  }

  for (const cId of countryIds) {
    if (COUNTRY_QID_TO_ATTR[cId]) attrs[COUNTRY_QID_TO_ATTR[cId]] = true;
    if (COUNTRY_QID_MAP[cId]) {
      Object.assign(attrs, COUNTRY_QID_MAP[cId]);
    }
  }

  for (const lId of langIds) {
    if (LANGUAGE_QID_MAP[lId]) {
      Object.assign(attrs, LANGUAGE_QID_MAP[lId]);
    }
  }

  for (const sId of settingIds) {
    if (SETTING_QID_MAP[sId]) Object.assign(attrs, SETTING_QID_MAP[sId]);
  }

  for (const fId of filmingIds) {
    if (FILMING_QID_MAP[fId]) Object.assign(attrs, FILMING_QID_MAP[fId]);
  }

  if (genderIds.includes("Q6581097")) attrs.male = true;
  if (genderIds.includes("Q6581072")) attrs.male = false;

  // Genres & Occupations (supports multi-profession & multi-genre entities cleanly)
  for (const id of genreIds) if (GENRE_QID_MAP[id]) attrs[GENRE_QID_MAP[id]] = true;
  for (const id of occIds) for (const role of OCCUPATION_QID_MAP[id] || []) attrs[role] = true;
  if (pubYear !== null) {
    attrs.released_after_2010 = pubYear > 2010;
    attrs.released_after_2020 = pubYear > 2020;
    attrs.released_before_1995 = pubYear < 1995;
  }
  if (inceptionYear !== null) {
    if (inceptionYear < 1900) attrs.ancient_pre1900 = true;
    if (inceptionYear < 1970) attrs.founded_before_1970 = true;
    attrs.released_after_2010 = inceptionYear > 2010;
  }
  if (attrs.human) {
    if (deathYear !== null) {
      attrs.alive = false;
    }
    if (birthYear !== null) {
      for (const year of [1950, 1980, 2000]) attrs["birth_before_" + year] = birthYear < year;
    }
  }

  const desc = rawEntity.descriptions?.en?.value || "";
  const descAttrs = extractTraitsFromTextDescription(desc, detectedCategory);
  for (const [k, v] of Object.entries(descAttrs)) {
    if (attrs[k] === undefined) {
      attrs[k] = v;
    }
  }

  const aliases = Object.values(rawEntity.labels || {}).map(item => item.value).filter(value => value && value !== label);
  for (const list of Object.values(rawEntity.aliases || {})) {
    for (const a of list.slice(0, 4)) {
      if (a?.value) aliases.push(a.value);
    }
  }

  const sitelinks = Object.keys(rawEntity.sitelinks || {}).length;
  const popularity =
    sitelinks > 0 ? Math.min(100, Math.round((Math.log10(sitelinks + 1) / 2) * 100)) : 25;
  const enwikiTitle = rawEntity.sitelinks?.enwiki?.title || label;
  const relationships = wikidataRelations(claims, detectedCategory);

  return {
    id: `wd_${rawEntity.id}`,
    label,
    aliases: [...new Set(aliases)].slice(0, 8),
    category: detectedCategory,
    types: types.length > 0 ? [...new Set(types)] : [detectedCategory],
    attributes: { ...attrs, ...relationAttributes(relationships) },
    relationships: { wikidata: relationships },
    metadata: {
      popularity,
      sourceConfidence: 0.96,
      trustLevel: TRUST_LEVELS.VERIFIED_EXTERNAL,
      summary: desc.slice(0, 120),
      wikipediaTitle: enwikiTitle,
      wikidataInstanceIds: instanceIds,
      wikidataGraphVersion: 1,
      sources: [
        {
          name: "wikidata",
          id: rawEntity.id,
          url: `https://www.wikidata.org/wiki/${rawEntity.id}`,
        },
      ],
      retrievedAt: new Date().toISOString(),
    },
  };
}

export function mergeEntityRecords(primary, secondary) {
  if (!primary) return secondary;
  if (!secondary) return primary;

  const primaryVerified =
    primary.metadata?.trustLevel !== TRUST_LEVELS.PROVISIONAL &&
    primary.metadata?.trustLevel !== "player_submitted";
  const base = primaryVerified ? primary : secondary;
  const other = base === primary ? secondary : primary;
  const graph = { ...(other.relationships?.wikidata || {}), ...(base.relationships?.wikidata || {}) };

  return {
    ...base,
    aliases: [
      ...new Set([base.label, other.label, ...(base.aliases || []), ...(other.aliases || [])]),
    ]
      .filter((a) => normalizeKey(a) !== normalizeKey(base.label))
      .slice(0, 10),
    attributes: {
      ...(other.attributes || {}),
      ...(base.attributes || {}),
    },
    relationships: { ...other.relationships, ...base.relationships, wikidata: graph },
    metadata: {
      ...other.metadata,
      ...base.metadata,
      provisionalAttributeKeys: [...new Set([
        ...(base.metadata?.provisionalAttributeKeys || []),
        ...(other.metadata?.provisionalAttributeKeys || []).filter(key => typeof base.attributes?.[key] !== "boolean"),
      ])],
      attributeReliability: { ...other.metadata?.attributeReliability, ...base.metadata?.attributeReliability },
      learnedQuestions: { ...other.metadata?.learnedQuestions, ...base.metadata?.learnedQuestions },
      popularity: Math.max(
        Number(base.metadata?.popularity || 0),
        Number(other.metadata?.popularity || 0)
      ),
      sourceConfidence: Math.max(
        Number(base.metadata?.sourceConfidence || 0.7),
        Number(other.metadata?.sourceConfidence || 0.7)
      ),
      summary: base.metadata?.summary || other.metadata?.summary || "",
      ...(base.metadata?.evidenceText || other.metadata?.evidenceText ? {
        evidenceText: [...new Set([
          base.metadata?.evidenceText, other.metadata?.evidenceText,
        ].filter(Boolean))].join("\n").slice(0, 1800),
      } : {}),
      wikipediaTitle:
        base.metadata?.wikipediaTitle || other.metadata?.wikipediaTitle || base.label,
      wikidataInstanceIds: [
        ...new Set([
          ...(base.metadata?.wikidataInstanceIds || []),
          ...(other.metadata?.wikidataInstanceIds || []),
        ]),
      ],
      sources: [...(base.metadata?.sources || []), ...(other.metadata?.sources || [])].slice(0, 5),
    },
  };
}

export function deduplicateCandidates(entities = []) {
  const byKey = new Map();
  for (const ent of entities) {
    if (!ent || !ent.label) continue;
    const keys = [normalizeKey(ent.label), ...(ent.aliases || []).map(normalizeKey)].filter(
      Boolean
    );

    let matchedKey = null;
    for (const k of keys) {
      if (byKey.has(k)) {
        matchedKey = k;
        break;
      }
    }

    if (matchedKey) {
      const merged = mergeEntityRecords(byKey.get(matchedKey), ent);
      for (const k of keys) byKey.set(k, merged);
    } else {
      for (const k of keys) byKey.set(k, ent);
    }
  }

  return [...new Set(byKey.values())];
}

export class ExternalKnowledgeRetriever {
  constructor({
    fetchFn = globalThis.fetch,
    timeoutMs = 1700,
    maxPerQuery = 5,
    cacheTtlMs = 30 * 60 * 1000,
    maxCacheEntries = 250,
  } = {}) {
    this.fetchFn = fetchFn;
    this.timeoutMs = timeoutMs;
    this.maxPerQuery = maxPerQuery;
    this.cacheTtlMs = cacheTtlMs;
    this.maxCacheEntries = maxCacheEntries;
    this.queryCache = new Map();
    this.summaryCache = new Map();
    this.labelCache = new Map();
    this.cooldownUntilByOrigin = new Map();
  }

  async _fetchJsonDetailed(url) {
    if (typeof this.fetchFn !== "function") return { ok: false, data: null };
    const origin = new URL(url).origin;
    if (this.isCoolingDown(origin)) {
      return { ok: false, rateLimited: true, data: null };
    }
    try {
      const res = await this.fetchFn(url, {
        headers: { "User-Agent": "MindPeek/5.0 (https://github.com/vsjerry29/mindpeek)" },
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (!res?.ok) {
        if (res?.status === 429 || res?.status === 503) {
          const retryAfter = res.headers?.get?.("retry-after");
          const retryMs = /^\d+(?:\.\d+)?$/.test(retryAfter || "")
            ? Number(retryAfter) * 1000
            : Date.parse(retryAfter || "") - Date.now();
          this.cooldownUntilByOrigin.set(origin, Date.now() + Math.max(8_000, retryMs || 0));
        }
        return { ok: false, status: res?.status || 0, data: null };
      }
      const data = await res.json();
      if (data?.error?.code === "maxlag") {
        const retry = Number(res.headers?.get?.("retry-after")) || Number(data.error.lag) || 8;
        this.cooldownUntilByOrigin.set(origin, Date.now() + Math.max(8, retry) * 1000);
        return { ok: false, status: 503, data: null };
      }
      return { ok: true, data };
    } catch {
      return { ok: false, data: null };
    }
  }

  isCoolingDown(origin = "https://en.wikipedia.org") {
    return Date.now() < (this.cooldownUntilByOrigin.get(origin) || 0);
  }

  async resolveRelationLabels(ids) {
    const requested = [...new Set(ids)].filter(id => /^Q[1-9]\d*$/.test(id)).slice(0, 24);
    const missing = requested.filter(id => !this.labelCache.has(id));
    if (missing.length) {
      const data = await this._fetchWikidataItems(missing, "labels");
      for (const id of missing) {
        const label = data?.[id]?.labels?.en?.value;
        if (label) this.labelCache.set(id, label);
      }
      const unresolved = missing.filter(id => !this.labelCache.has(id));
      if (unresolved.length) {
        const params = new URLSearchParams({
          format: "json",
          query: `SELECT ?item ?itemLabel WHERE {
            VALUES ?item { ${unresolved.map(id => `wd:${id}`).join(" ")} }
            ?item rdfs:label ?itemLabel . FILTER(LANG(?itemLabel) = "en")
          }`,
        });
        const fetched = await this._fetchJsonDetailed(`https://query.wikidata.org/sparql?${params}`);
        for (const row of fetched.data?.results?.bindings || []) {
          const id = /\/(Q[1-9]\d*)$/.exec(row.item?.value || "")?.[1];
          const label = row.itemLabel?.value;
          if (unresolved.includes(id) && label && label !== id) this.labelCache.set(id, label);
        }
      }
      while (this.labelCache.size > this.maxCacheEntries) {
        this.labelCache.delete(this.labelCache.keys().next().value);
      }
    }
    return new Map(requested.filter(id => this.labelCache.has(id)).map(id => [id, this.labelCache.get(id)]));
  }

  async _fetchWikidataItems(ids, props) {
    const params = new URLSearchParams({
      action: "wbgetentities", format: "json", languages: "en", maxlag: "5",
      props, ids: ids.join("|"),
    });
    const response = await this._fetchJsonDetailed(`https://www.wikidata.org/w/api.php?${params}`);
    return response.ok && !response.data?.error ? response.data?.entities : null;
  }

  async hydrateRelationRecords(entities, category) {
    const ids = [...new Set(entities
      .filter(entity => !entity.metadata?.wikidataGraphVersion)
      .map(entity => /^wd_(Q[1-9]\d*)$/.exec(entity.id)?.[1]).filter(Boolean))].slice(0, 8);
    if (!ids.length) return [];
    const key = id => "hydrate:" + category + ":" + id;
    const missing = ids.filter(id => {
      const cached = this.queryCache.get(key(id));
      return !cached || Date.now() - cached.ts >= this.cacheTtlMs;
    });
    if (missing.length) {
      const records = await this._fetchWikidataItems(missing, "labels|aliases|descriptions|claims|sitelinks");
      for (const id of missing) {
        const entity = mapWikidataRecordToEntity(records?.[id], category);
        if (entity && validateEntityForCategory(entity, category).valid) this._setCache(key(id), [entity]);
      }
    }
    return ids.flatMap(id => this.queryCache.get(key(id))?.entities || []);
  }

  async searchByRelations({ category, attributes }) {
    const explicit = Object.entries(attributes || {}).flatMap(([key, answer]) => {
      const relation = answer === "YES" && readGraphQuestionKey(key, category);
      return relation ? [relation] : [];
    }).slice(-2);
    const filters = explicit.length ? explicit : directGraphFilters(category, attributes);
    if (!filters.length) return { ok: true, entities: [] };
    const cacheKey = "graph:" + category + JSON.stringify(filters);
    const cached = this.queryCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < this.cacheTtlMs) return { ok: true, entities: cached.entities };
    const where = filters.map(({ property, value }) => `?item wdt:${property} wd:${value} .`).join(" ");
    // Keep the bounded graph result usable even when the separate entity API is throttled.
    const query = `SELECT ?item ?itemLabel ?itemDescription (SAMPLE(?type) AS ?instance) WHERE {
      { SELECT DISTINCT ?item WHERE { ${where} } LIMIT 18 }
      OPTIONAL { ?item wdt:P31 ?type . }
      OPTIONAL { ?item rdfs:label ?itemLabel . FILTER(LANG(?itemLabel) = "en") }
      OPTIONAL { ?item schema:description ?itemDescription . FILTER(LANG(?itemDescription) = "en") }
    } GROUP BY ?item ?itemLabel ?itemDescription`;
    const params = new URLSearchParams({
      format: "json", query,
    });
    const response = await this._fetchJsonDetailed(`https://query.wikidata.org/sparql?${params}`);
    if (!response.ok) return { ok: false, entities: [] };
    const byId = new Map();
    for (const row of response.data?.results?.bindings || []) {
      const id = /\/(Q[1-9]\d*)$/.exec(row.item?.value || "")?.[1];
      if (id && !byId.has(id)) byId.set(id, row);
    }
    const ids = [...byId.keys()].slice(0, 18);
    if (!ids.length) return { ok: true, entities: [] };
    const records = await this._fetchWikidataItems(ids, "labels|aliases|descriptions|claims|sitelinks");
    const entities = ids.map(id => {
      if (records?.[id]) {
        if (!filters.every(({ property, value }) => getClaimEntityIds(records[id].claims, property).includes(value))) return null;
        return mapWikidataRecordToEntity(records[id], category);
      }
      const row = byId.get(id);
      const label = row.itemLabel?.value;
      if (!label || label === id) return null;
      const relationClaim = value => ({ mainsnak: { datavalue: { value: { id: value } } } });
      const claims = {};
      for (const { property, value } of filters) (claims[property] ||= []).push(relationClaim(value));
      const instance = /\/(Q[1-9]\d*)$/.exec(row.instance?.value || "")?.[1];
      if (instance) claims.P31 = [relationClaim(instance)];
      const entity = mapWikidataRecordToEntity({
        id, labels: { en: { value: label } },
        descriptions: { en: { value: row.itemDescription?.value || "" } }, claims,
      }, category);
      if (entity) {
        delete entity.metadata.wikidataGraphVersion;
        entity.metadata.sourceConfidence = 0.86;
      }
      return entity;
    }).filter(entity => validateEntityForCategory(entity, category).valid &&
      explicit.every(({ property, value }) => entity.relationships?.wikidata?.[property]?.includes(value)));
    if (entities.length) this._setCache(cacheKey, entities);
    return {
      ok: Boolean(records) || entities.length > 0,
      entities,
    };
  }

  async _fetchJson(url) {
    const res = await this._fetchJsonDetailed(url);
    return res.ok ? res.data : null;
  }

  async _fetchWikipediaSummary(title) {
    const cleanTitle = String(title || "").trim();
    if (!cleanTitle) return { ok: true, data: null };
    const slug = cleanTitle.replace(/\s+/g, "_");
    const cached = this.summaryCache.get(slug.toLowerCase());
    if (cached && Date.now() - cached.ts < this.cacheTtlMs) {
      return { ok: true, data: cached.data };
    }
    const summaryUrl = `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(
      slug
    )}`;
    const res = await this._fetchJsonDetailed(summaryUrl);
    if (res.ok) {
      if (this.summaryCache.size >= this.maxCacheEntries) {
        const oldest = this.summaryCache.keys().next().value;
        if (oldest) this.summaryCache.delete(oldest);
      }
      this.summaryCache.set(slug.toLowerCase(), { ts: Date.now(), data: res.data });
    }
    return res;
  }

  // Resolve competing catalog records in one request. A matching title isn't
  // sufficient: redirects and homonyms must resolve to the same Wikidata ID.
  async compareCatalogLeaders(leaders) {
    const candidates = leaders.filter(({ entity, independentSupportClusters, strongContradictions }) =>
      independentSupportClusters >= 2 && strongContradictions === 0 &&
      /^wd_Q[1-9]\d*$/.test(entity.id) && !entity.metadata?.evidenceText &&
      !entity.metadata?.provisionalAttributeKeys?.length && entity.metadata?.wikipediaTitle &&
      !entity.metadata.wikipediaTitle.includes("|")
    ).slice(0, 4);
    if (candidates.length < 2 || this.isCoolingDown()) return [];
    const key = id => "intro:" + id;
    const missing = candidates.filter(({ entity }) => {
      const cached = this.queryCache.get(key(entity.id));
      return !cached || Date.now() - cached.ts > cached.ttlMs;
    });
    if (missing.length) {
      const params = new URLSearchParams({
        action: "query", titles: missing.map(({ entity }) => entity.metadata.wikipediaTitle).join("|"),
        redirects: "1", prop: "extracts|description|pageprops", ppprop: "wikibase_item|disambiguation",
        exintro: "1", explaintext: "1", exlimit: String(missing.length), exchars: "1200",
        format: "json", formatversion: "2",
      });
      const result = await this._fetchJsonDetailed("https://en.wikipedia.org/w/api.php?" + params);
      const pages = result.data?.query?.pages;
      if (Array.isArray(pages)) {
        for (const { entity } of missing) {
          const page = pages.find(p => p.extract && !Object.hasOwn(p.pageprops || {}, "disambiguation") &&
            "wd_" + p.pageprops?.wikibase_item === entity.id);
          // Cache the public passage alone. Predictions and answers stay session-local.
          this._setCache(key(entity.id), page ? [page.extract.slice(0, 1200)] : []);
        }
      }
    }
    return candidates.flatMap(({ entity }) => {
      const cached = this.queryCache.get(key(entity.id));
      const text = cached?.entities?.[0];
      if (!text || Date.now() - cached.ts > cached.ttlMs) return [];
      const lead = text.split(/(?<=[.!?])\s+(?=[A-Z])/u)[0];
      const added = Object.entries(extractDistinctiveTraits(lead, entity.category))
        .filter(([attr]) => typeof entity.attributes[attr] !== "boolean");
      return [{
        ...entity,
        attributes: { ...Object.fromEntries(added), ...entity.attributes },
        metadata: { ...entity.metadata, evidenceText: text,
          attributeReliability: { ...entity.metadata.attributeReliability,
            ...Object.fromEntries(added.map(([attr]) => [attr, 0.84])) },
          sourceEvidence: [...new Set([...(entity.metadata.sourceEvidence || []), ...added.map(([attr]) => attr)])],
        },
      }];
    });
  }

  async findSupportingPassages(entity, history) {
    const title = entity.metadata?.wikipediaTitle;
    if (!title || this.isCoolingDown()) return entity;
    const params = new URLSearchParams({
      action: "query", prop: "extracts", titles: title, redirects: "1",
      explaintext: "1", exsectionformat: "plain", format: "json", formatversion: "2",
    });
    const response = await this._fetchJsonDetailed(`https://en.wikipedia.org/w/api.php?${params}`);
    const text = response.data?.query?.pages?.[0]?.extract;
    const passages = selectEvidencePassages(text, history);
    if (!passages) return entity;
    return {
      ...entity,
      metadata: {
        ...entity.metadata,
        evidenceText: `${passages}\n${entity.metadata.evidenceText || ""}`.slice(0, 1800),
      },
    };
  }

  _setCache(key, entities, ttlOverride = null) {
    if (this.queryCache.size >= this.maxCacheEntries) {
      const oldestKey = this.queryCache.keys().next().value;
      if (oldestKey) this.queryCache.delete(oldestKey);
    }
    this.queryCache.set(key, {
      ts: Date.now(),
      ttlMs: ttlOverride ?? this.cacheTtlMs,
      entities,
    });
  }

  async _fetchWikipediaFallback(query, category = "anything", {
    descriptiveConceptQuery = false,
    batchExtracts = false,
  } = {}) {
    if (batchExtracts) {
      const params = new URLSearchParams({
        action: "query", generator: "search", gsrsearch: query, gsrnamespace: "0", gsrlimit: "8",
        list: "search", srsearch: query, srnamespace: "0", srlimit: "8", srprop: "snippet",
        prop: "extracts|description|pageprops", exintro: "1", explaintext: "1", exlimit: "8",
        ppprop: "disambiguation|wikibase_item", format: "json", formatversion: "2",
      });
      const response = await this._fetchJsonDetailed(`https://en.wikipedia.org/w/api.php?${params}`);
      const pages = response.data?.query?.pages || [];
      const snippets = new Map((response.data?.query?.search || []).map(hit => [
        hit.pageid, String(hit.snippet || "").replace(/<[^>]*>/g, "").replace(/&quot;/g, '"').replace(/&amp;/g, "&"),
      ]));
      return {
        ok: response.ok,
        entities: pages
          .sort((a, b) => a.index - b.index)
          .filter((page) => page.title && page.extract && !Object.hasOwn(page.pageprops || {}, "disambiguation"))
          .map((page) => this._buildWikipediaCandidate({
            title: page.title,
            description: page.description,
            extract: page.extract,
            searchSnippet: snippets.get(page.pageid),
            wikibase_item: page.pageprops?.wikibase_item,
          }, category))
          .filter((entity) => validateEntityForCategory(entity, category).valid),
      };
    }
    const searchUrl = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
      query
    )}&format=json&srlimit=4`;
    const searchResp = await this._fetchJsonDetailed(searchUrl);
    if (!searchResp.ok) return { ok: false, entities: [] };
    const hits = searchResp.data?.query?.search || [];
    if (hits.length === 0) return { ok: true, entities: [] };

    const collected = [];
    let hadFetchError = false;
    const titles = hits.slice(0, descriptiveConceptQuery ? 4 : 2).map((hit) => hit?.title).filter(Boolean);
    const summaries = await Promise.all(titles.map((title) => this._fetchWikipediaSummary(title)));
    for (const [index, sumResp] of summaries.entries()) {
      const topTitle = titles[index];
      if (!sumResp.ok) {
        hadFetchError = true;
        continue;
      }
      const sum = sumResp.data;
      if (!sum || sum.type === "disambiguation") continue;

      const built = this._buildWikipediaCandidate({ ...sum, title: sum.title || topTitle }, category);

      const nameOk = descriptiveConceptQuery || isAcceptableSearchMatch(query, built);
      if (validateEntityForCategory(built, category).valid && nameOk) {
        if (!descriptiveConceptQuery && normalizeKey(query) !== normalizeKey(built.label)) {
          built.aliases.push(query);
        }
        collected.push(built);
        if (!descriptiveConceptQuery || collected.length >= 3) break;
      }
    }

    return { ok: !hadFetchError || collected.length > 0, entities: collected };
  }

  _buildWikipediaCandidate(page, category) {
    const label = page.title;
    const text = `${page.description || ""} ${page.extract || ""}`.trim();
    const attributes = extractTraitsFromTextDescription(text, category);
    return {
      id: `wiki_${normalizeKey(label)}`,
      label,
      aliases: [],
      category,
      types: [category],
      attributes,
      metadata: {
        popularity: 42,
        sourceConfidence: 0.86,
        trustLevel: TRUST_LEVELS.VERIFIED_EXTERNAL,
        summary: String(page.description || page.extract || "").slice(0, 140),
        evidenceText: [page.searchSnippet, text].filter(Boolean).join("\n").slice(0, 1200),
        wikipediaTitle: label,
        wikidataId: page.wikibase_item,
        sources: [{
          name: "wikipedia",
          title: label,
          url: page.content_urls?.desktop?.page ||
            `https://en.wikipedia.org/wiki/${encodeURIComponent(label.replace(/ /g, "_"))}`,
        }],
        retrievedAt: new Date().toISOString(),
      },
    };
  }

  _isDescriptiveConceptQuery(query) {
    const clean = String(query || "").trim();
    const words = clean.split(/\s+/).filter(Boolean);
    if (words.length < 3) return false;
    // Title-cased proper names (e.g., "Regional Crime Drama", "No Country for Old Men")
    // must go through canonical KB + Wikidata entity lookup first.
    if (clean !== clean.toLowerCase()) return false;
    return /\b(fictional|television|series|character|characters|villain|antagonist|assassin|mammal|animals|objects|places|movies|brands|food|measuring|instrument|surveying|herbivorous|carnivorous|aquatic|australian|phenomenon|animated|horns|live-action|celebrity|handheld|pastry|dessert)\b/.test(
      clean
    );
  }

  async _retrieveSingleQuery(query, category, knowledgeBase, descriptive = false) {
    const descriptiveConceptQuery = descriptive || this._isDescriptiveConceptQuery(query);
    const cacheKey = `${category}::${descriptiveConceptQuery ? "description" : "name"}::${normalizeKey(query)}`;
    const cached = this.queryCache.get(cacheKey);
    const activeTtl = cached?.ttlMs ?? this.cacheTtlMs;
    if (cached && Date.now() - cached.ts < activeTtl) {
      return cached.entities;
    }

    const found = [];
    let remoteSucceeded = true;

    if (knowledgeBase && !descriptiveConceptQuery) {
      for (const hit of knowledgeBase.searchAlias(query, this.maxPerQuery, { category })) {
        if (validateEntityForCategory(hit, category).valid) {
          found.push(hit);
        }
      }
    }

    // Avoid external Wikidata round-trip if local KB already holds a strong verified hit with attributes
    const hasRichLocalHit = found.some(
      (e) => [e.label, ...(e.aliases || [])].some(name => normalizeKey(name) === normalizeKey(query)) &&
        Object.keys(e.attributes || {}).length >= 5 && e.metadata?.trustLevel !== TRUST_LEVELS.PROVISIONAL
    );

    if (!descriptiveConceptQuery && !hasRichLocalHit) {
      const language = searchLanguage(query);
      const languages = language === "en" ? "en" : "en|" + language;
      const searchUrl = `https://www.wikidata.org/w/api.php?action=wbsearchentities&format=json&language=${language}&limit=${this.maxPerQuery}&search=${encodeURIComponent(
        query
      )}`;
      const searchResp = await this._fetchJsonDetailed(searchUrl);
      if (!searchResp.ok) {
        remoteSucceeded = false;
      } else {
        const ids = (searchResp.data?.search || []).map((item) => item.id).filter(Boolean);
        if (ids.length > 0) {
          const detailUrl = `https://www.wikidata.org/w/api.php?action=wbgetentities&format=json&languages=${languages}&props=labels|aliases|descriptions|claims|sitelinks&ids=${encodeURIComponent(
            ids.join("|")
          )}`;
          const detailResp = await this._fetchJsonDetailed(detailUrl);
          if (!detailResp.ok) {
            remoteSucceeded = false;
          } else {
            for (const qid of ids) {
              const rawEnt = detailResp.data?.entities?.[qid];
              const mapped = mapWikidataRecordToEntity(rawEnt, category);
              if (
                mapped &&
                validateEntityForCategory(mapped, category).valid &&
                isAcceptableSearchMatch(query, mapped)
              ) {
                found.push(mapped);
              }
            }
          }
        }
      }
    }

    if (!found.length || (!descriptiveConceptQuery && !found.some(e => [e.label, ...(e.aliases || [])].some(name => normalizeKey(name) === normalizeKey(query))))) {
      const wikiRes = await this._fetchWikipediaFallback(query, category, {
        descriptiveConceptQuery,
        batchExtracts: descriptive,
      });
      if (!wikiRes.ok) remoteSucceeded = false;
      found.push(...wikiRes.entities);
    }

    const deduped = deduplicateCandidates(found);
    if (knowledgeBase && !descriptiveConceptQuery && deduped.length > 0) {
      knowledgeBase.ingestVerifiedEntities(deduped);
    }
    // Never cache empty failures when remote API failed/rate-limited; shorter TTL for valid empty hits
    if (deduped.length > 0) {
      this._setCache(cacheKey, deduped, this.cacheTtlMs);
    } else if (remoteSucceeded) {
      this._setCache(cacheKey, [], 5 * 60 * 1000);
    }
    return deduped;
  }

  /**
   * Targeted missing-fact retrieval for plausible incomplete candidates lacking key traits.
   */
  async enrichSparseCandidates(candidates = [], { category = "anything", knowledgeBase = null, maxToEnrich = 2 } = {}) {
    const sparse = (candidates || [])
      .filter((ent) => {
        if (!ent?.label) return false;
        const bools = Object.values(ent.attributes || {}).filter((v) => typeof v === "boolean").length;
        return bools < 4;
      })
      .slice(0, maxToEnrich);

    if (sparse.length === 0) return [];
    const summaries = await Promise.all(sparse.map(ent => this._fetchWikipediaSummary(ent.metadata?.wikipediaTitle || ent.label)));
    const enriched = [];
    for (const [index, ent] of sparse.entries()) {
      const title = ent.metadata?.wikipediaTitle || ent.label;
      const sum = summaries[index]?.data;
      if (!sum || sum.type === "disambiguation") continue;
      const extractText = `${sum.description || ""} ${sum.extract || ""}`.trim();
      const inferred = extractTraitsFromTextDescription(extractText, category);
      const merged = mergeEntityRecords(ent, {
        ...ent,
        attributes: { ...inferred, ...(ent.attributes || {}) },
        metadata: {
          ...ent.metadata,
          summary: ent.metadata?.summary || String(sum.description || sum.extract || "").slice(0, 120),
          evidenceText: extractText.slice(0, 1200),
          wikipediaTitle: sum.title || title,
        },
      });
      if (validateEntityForCategory(merged, category).valid) {
        enriched.push(merged);
        if (knowledgeBase) knowledgeBase.addMany([merged]);
      }
    }
    return enriched;
  }

  async searchAndRetrieve({
    queries = [],
    descriptiveQueries = [],
    lookupTitles = [],
    category = "anything",
    knowledgeBase = null,
    knownAttributes = null,
    observations = [],
    limit = 10,
  } = {}) {
    const cleanQueries = [...new Set(queries.map((q) => String(q || "").trim()).filter(Boolean))].slice(
      0,
      5
    );
    if (cleanQueries.length === 0) return [];

    const describes = new Set(descriptiveQueries);
    const titles = cleanQueries.filter(query => lookupTitles.includes(query) && !describes.has(query));
    const batches = await Promise.all([
      titles.length ? Promise.all(titles.map(async title => {
        const response = await this._fetchWikipediaSummary(title);
        if (!response.data || response.data.type === "disambiguation") {
          return this._retrieveSingleQuery(title, category, knowledgeBase);
        }
        const candidate = this._buildWikipediaCandidate(response.data, category);
        return validateEntityForCategory(candidate, category).valid &&
          isAcceptableSearchMatch(title, candidate) ? [candidate] : [];
      })).then(matches => matches.flat()) : [],
      ...cleanQueries.filter(query => !titles.includes(query)).map(query =>
        this._retrieveSingleQuery(query, category, knowledgeBase, describes.has(query))
      ),
    ]);

    let combined = deduplicateCandidates(batches.flat()).filter(
      (ent) => validateEntityForCategory(ent, category).valid
    );

    if (knownAttributes && Object.keys(knownAttributes).length > 0) {
      combined = combined.filter((ent) => isCompatibleWithEvidence(ent, knownAttributes, observations));
    }

    const history = observations.length ? observations : Object.entries(knownAttributes || {}).map(([attribute, answer]) => ({ attribute, answer }));
    if (!history.length) return combined.slice(0, limit);
    return combined.map(entity => ({ entity, score: scoreEntityEvidence(entity, history).evidenceLog }))
      .sort((a, b) => b.score - a.score).slice(0, limit).map(item => item.entity);
  }

  async resolveCanonicalEntity(name, category = "anything", knowledgeBase = null) {
    const clean = String(name || "").trim();
    if (!clean) return null;

    if (knowledgeBase) {
      const local = knowledgeBase.searchAlias(clean, 3, { category });
      const exact = local.find(entity => [entity.label, ...(entity.aliases || [])]
        .some(alias => normalizeKey(alias) === normalizeKey(clean)));
      if (exact) return exact;
    }

    const fetched = await this.searchAndRetrieve({
      queries: [clean],
      category,
      knowledgeBase,
      limit: 3,
    });

    const targetKey = normalizeKey(clean);
    return (
      fetched.find(
        (e) =>
          normalizeKey(e.label) === targetKey ||
          (e.aliases || []).some((a) => normalizeKey(a) === targetKey)
      ) ||
      null
    );
  }
}
