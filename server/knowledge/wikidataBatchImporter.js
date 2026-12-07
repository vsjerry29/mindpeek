import fs from "node:fs";
import path from "node:path";
import { validateEntityForCategory } from "./entityValidator.js";
import { extractTraitsFromTextDescription } from "./externalRetriever.js";
import { KnowledgeBase } from "./importer.js";
import { validateStoredEntity } from "./migration.js";
import { normalizeKey } from "./normalizer.js";
import { TRUST_LEVELS } from "./schema.js";
import { extractDistinctiveTraits } from "./traitEvidence.js";
import { getGeographyLevel } from "../engine/questionRegistry.js";

const USER_AGENT = "MindPeekV5Importer/1.0 (https://github.com/vsjerry29/mindpeek)";

export const COUNTRY_QID_TO_ATTR = {
  Q30: "origin_us",
  Q16: "origin_canada",
  Q96: "origin_mexico",
  Q155: "origin_brazil",
  Q414: "argentine",
  Q739: "origin_colombia",
  Q145: "origin_uk",
  Q142: "origin_france",
  Q183: "origin_germany",
  Q38: "origin_italy",
  Q29: "origin_spain",
  Q45: "portuguese",
  Q159: "origin_russia",
  Q35: "origin_denmark",
  Q34: "origin_sweden",
  Q20: "origin_norway",
  Q33: "origin_nordic",
  Q189: "origin_nordic",
  Q55: "origin_netherlands",
  Q39: "origin_switzerland",
  Q36: "origin_poland",
  Q41: "origin_greece",
  Q27: "origin_ireland",
  Q668: "origin_india",
  Q17: "origin_japan",
  Q884: "origin_korea",
  Q148: "origin_china",
  Q854: "origin_sri_lanka",
  Q334: "origin_singapore",
  Q574: "origin_timor_leste",
  Q805: "origin_yemen",
  Q843: "origin_pakistan",
  Q869: "origin_thailand",
  Q252: "origin_indonesia",
  Q43: "origin_turkey",
  Q79: "origin_egypt",
  Q1033: "origin_nigeria",
  Q258: "origin_south_africa",
  Q114: "origin_kenya",
  Q1019: "origin_africa",
  Q408: "origin_australia",
  Q664: "origin_oceania",
};

const LANGUAGE_QID_MAP = {
  Q1860: "language_english",
  Q5885: "language_tamil",
  Q1568: "language_hindi",
  Q5287: "language_japanese",
  Q9176: "language_korean",
};

const OCCUPATION_QID_MAP = {
  Q937857: ["footballer", "athlete"],
  Q12299841: ["cricketer", "athlete"],
  Q3665646: ["athlete"],
  Q10833314: ["athlete"],
  Q2066131: ["athlete"],
  Q11513337: ["athlete"],
  Q33999: ["actor"],
  Q10800557: ["actor"],
  Q10798782: ["actor"],
  Q2526255: ["director"],
  Q3455803: ["director"],
  Q177220: ["musician"],
  Q639669: ["musician"],
  Q36834: ["musician"],
  Q488205: ["musician"],
  Q82955: ["politician"],
  Q4175034: ["politician"],
  Q116: ["politician", "head_of_state"],
  Q48352: ["politician", "head_of_state"],
  Q901: ["scientist"],
  Q169470: ["scientist"],
  Q593644: ["scientist"],
  Q170790: ["scientist"],
  Q864503: ["scientist"],
  Q205375: ["scientist"],
  Q36180: ["writer"],
  Q482980: ["writer"],
  Q6625963: ["writer"],
  Q4964182: ["writer"],
};

const GENRE_QID_MAP = {
  Q959790: "genre_crime_gangster",
  Q130232: "genre_drama",
  Q471839: "genre_scifi_fantasy",
  Q157394: "genre_scifi_fantasy",
  Q24925: "genre_scifi_fantasy",
  Q157443: "genre_comedy",
  Q40831: "genre_comedy",
  Q200092: "genre_horror",
  Q188473: "genre_action_thriller",
  Q2484376: "genre_action_thriller",
  Q1054574: "genre_romance",
  Q93204: "genre_drama",
};

const TAXON_CLASS_QID_MAP = {
  Q7377: "mammal",
  Q5113: "bird",
  Q10811: "reptile",
  Q10908: "amphibian",
  Q152: "fish",
  Q127282: "fish",
  Q25371: "fish",
  Q1390: "invertebrate",
  Q1357: "invertebrate",
  Q128257: "invertebrate",
};

export const CATEGORY_IMPORT_SLICES = [
  // === CHARACTERS (~3,800 target across regions, roles & media) ===
  { id: "char_actors_global", category: "characters", srsearch: "haswbstatement:P31=Q5 haswbstatement:P106=Q33999", target: 450 },
  { id: "char_actors_india", category: "characters", srsearch: "haswbstatement:P31=Q5 haswbstatement:P106=Q10800557 haswbstatement:P27=Q668", target: 300 },
  { id: "char_actors_asia", category: "characters", srsearch: "haswbstatement:P31=Q5 haswbstatement:P106=Q33999 haswbstatement:P27=Q17|Q884|Q148", target: 250 },
  { id: "char_footballers", category: "characters", srsearch: "haswbstatement:P31=Q5 haswbstatement:P106=Q937857", target: 400 },
  { id: "char_cricketers", category: "characters", srsearch: "haswbstatement:P31=Q5 haswbstatement:P106=Q12299841", target: 250 },
  { id: "char_athletes", category: "characters", srsearch: "haswbstatement:P31=Q5 haswbstatement:P106=Q2066131|Q3665646|Q10833314", target: 300 },
  { id: "char_musicians", category: "characters", srsearch: "haswbstatement:P31=Q5 haswbstatement:P106=Q177220|Q639669", target: 450 },
  { id: "char_politicians", category: "characters", srsearch: "haswbstatement:P31=Q5 haswbstatement:P106=Q82955", target: 450 },
  { id: "char_heads_of_state", category: "characters", srsearch: "haswbstatement:P31=Q5 haswbstatement:P39=Q30461|Q14212|Q116", target: 300 },
  { id: "char_scientists", category: "characters", srsearch: "haswbstatement:P31=Q5 haswbstatement:P106=Q901|Q169470|Q170790", target: 350 },
  { id: "char_writers_directors", category: "characters", srsearch: "haswbstatement:P31=Q5 haswbstatement:P106=Q36180|Q2526255", target: 350 },
  { id: "char_fictional_tv", category: "characters", srsearch: "haswbstatement:P31=Q15773317", target: 350 },
  { id: "char_fictional_film", category: "characters", srsearch: "haswbstatement:P31=Q15773347", target: 250 },
  { id: "char_fictional_comics", category: "characters", srsearch: "haswbstatement:P31=Q1114461", target: 300 },
  { id: "char_fictional_anime", category: "characters", srsearch: "haswbstatement:P31=Q80447738", target: 300 },
  { id: "char_fictional_games", category: "characters", srsearch: "haswbstatement:P31=Q1569167", target: 250 },
  { id: "char_fictional_general", category: "characters", srsearch: "haswbstatement:P31=Q15632617|Q95074|Q3658341", target: 400 },
  { id: "char_mythic_deities", category: "characters", srsearch: "haswbstatement:P31=Q178885|Q4271324", target: 200 },

  // === MOVIES & TV (~2,400 target) ===
  { id: "mov_films_global", category: "movies", srsearch: "haswbstatement:P31=Q11424", target: 700 },
  { id: "mov_films_india", category: "movies", srsearch: "haswbstatement:P31=Q11424 haswbstatement:P495=Q668", target: 350 },
  { id: "mov_films_east_asia", category: "movies", srsearch: "haswbstatement:P31=Q11424 haswbstatement:P495=Q17|Q884|Q148", target: 300 },
  { id: "mov_films_europe", category: "movies", srsearch: "haswbstatement:P31=Q11424 haswbstatement:P495=Q145|Q142|Q183|Q38|Q29", target: 350 },
  { id: "mov_animated_films", category: "movies", srsearch: "haswbstatement:P31=Q202866", target: 300 },
  { id: "mov_tv_series", category: "movies", srsearch: "haswbstatement:P31=Q5398426", target: 550 },
  { id: "mov_animated_anime_tv", category: "movies", srsearch: "haswbstatement:P31=Q581714|Q63952888", target: 300 },

  // === PLACES (~1,700 target) ===
  { id: "plc_countries", category: "places", srsearch: "haswbstatement:P31=Q6256", target: 220 },
  { id: "plc_capitals_cities", category: "places", srsearch: "haswbstatement:P31=Q5119|Q515", target: 550 },
  { id: "plc_islands", category: "places", srsearch: "haswbstatement:P31=Q23442", target: 280 },
  { id: "plc_lakes_rivers_mtns", category: "places", srsearch: "haswbstatement:P31=Q23397|Q4022|Q8502", target: 400 },
  { id: "plc_landmarks_parks", category: "places", srsearch: "haswbstatement:P31=Q4989906|Q570116|Q46169|Q23413", target: 400 },

  // === ANIMALS (~1,400 target via Wikipedia animal categories + Wikidata taxons) ===
  { id: "ani_wiki_mammals", category: "animals", wikiCategories: ["Category:Mammals_of_Africa", "Category:Mammals_of_Asia", "Category:Mammals_of_North_America", "Category:Mammals_of_South_America", "Category:Mammals_of_Australia", "Category:Marine_mammals", "Category:Domesticated_animals"], target: 450 },
  { id: "ani_wiki_birds_reptiles_marine", category: "animals", wikiCategories: ["Category:Parrots", "Category:Birds_of_prey", "Category:Flightless_birds", "Category:Carnivorans", "Category:Venomous_snakes", "Category:Crocodilians", "Category:Sharks", "Category:Cephalopods"], target: 450 },
  { id: "ani_common_organisms", category: "animals", srsearch: "haswbstatement:P31=Q55983715", target: 500 },
  { id: "ani_mammals_birds_species", category: "animals", srsearch: "haswbstatement:P31=Q16521 haswbstatement:P105=Q7432", target: 700 },

  // === OBJECTS (~1,200 target) ===
  { id: "obj_instruments", category: "objects", srsearch: "haswbstatement:P279=Q34379", target: 350 },
  { id: "obj_tools_measuring", category: "objects", srsearch: "haswbstatement:P279=Q39546|Q2578402|Q2041172|Q1751850", target: 350 },
  { id: "obj_kitchen_household", category: "objects", srsearch: "haswbstatement:P279=Q3773693|Q1521410|Q212920|Q14745", target: 350 },
  { id: "obj_wearables_time_tech", category: "objects", srsearch: "haswbstatement:P279=Q11460|Q161928|Q376|Q1183543", target: 350 },

  // === BRANDS (~1,200 target) ===
  { id: "brd_tech_games", category: "brands", srsearch: "haswbstatement:P31=Q1058914|Q210167", target: 400 },
  { id: "brd_auto_airlines", category: "brands", srsearch: "haswbstatement:P31=Q786820|Q46970", target: 300 },
  { id: "brd_fashion_watch_food", category: "brands", srsearch: "haswbstatement:P31=Q1618899|Q21980349|Q431289|Q167270", target: 350 },
  { id: "brd_global_enterprises", category: "brands", srsearch: "haswbstatement:P31=Q891723", target: 350 },

  // === FOOD (~1,100 target) ===
  { id: "foo_dishes", category: "food", srsearch: "haswbstatement:P31=Q746549", target: 550 },
  { id: "foo_breads_pastries_cheese", category: "food", srsearch: "haswbstatement:P31=Q7802|Q477248|Q13276|Q10943|Q41415", target: 400 },
  { id: "foo_beverages_fruits", category: "food", srsearch: "haswbstatement:P31=Q40050|Q19861951", target: 350 },

  // === ANYTHING / CONCEPTS (~1,150 target) ===
  { id: "any_science_phenomena", category: "anything", srsearch: "haswbstatement:P31=Q1293220|Q408891|Q3239681", target: 300 },
  { id: "any_psych_concepts", category: "anything", srsearch: "haswbstatement:P31=Q1127759|Q12047512", target: 160 },
  { id: "any_elements_planets", category: "anything", srsearch: "haswbstatement:P31=Q11344|Q634|Q318", target: 250 },
  { id: "any_hist_events", category: "anything", srsearch: "haswbstatement:P31=Q13418847|Q1190554", target: 250 },
  { id: "any_games_sports_lang", category: "anything", srsearch: "haswbstatement:P31=Q131436|Q31629|Q9143", target: 400 },

  // Coverage slices for branches that are poorly represented by general popularity queries.
  { id: "tail_historical_thinkers", category: "characters", wikiCategories: ["Category:Ancient_Greek_philosophers", "Category:Ancient_Greek_mathematicians"], target: 180 },
  { id: "tail_amphibians_and_cave_animals", category: "animals", wikiCategories: ["Category:Salamanders", "Category:Cave_animals", "Category:Amphibians_of_Europe"], target: 200 },
  { id: "tail_measuring_instruments", category: "objects", wikiCategories: ["Category:Measuring_instruments", "Category:Surveying_instruments"], target: 180 },
  { id: "tail_archipelagos", category: "places", wikiCategories: ["Category:Archipelagoes", "Category:Islands_of_the_Indian_Ocean"], target: 160 },
  { id: "tail_independent_films", category: "movies", wikiCategories: ["Category:Indian_independent_films", "Category:2010s_Hindi-language_films"], target: 220 },
  { id: "tail_stationery", category: "brands", wikiCategories: ["Category:Office_supply_companies", "Category:Writing_implement_manufacturers"], target: 100 },
  { id: "tail_enterprise", category: "brands", wikiCategories: ["Category:Free_software_companies", "Category:Software_companies_of_the_United_States"], target: 100 },
  { id: "tail_regional_dishes", category: "food", wikiCategories: ["Category:Thai_cuisine", "Category:Gujarati_cuisine", "Category:Noodle_soups"], target: 200 },
  { id: "tail_physical_effects", category: "anything", wikiCategories: ["Category:Physical_phenomena", "Category:Thermodynamic_phenomena", "Category:Optical_phenomena"], target: 200 },
];

function extractQid(uri) {
  if (!uri) return null;
  const m = String(uri).match(/Q\d+$/);
  return m ? m[0] : null;
}

function splitUrisToQids(concatStr) {
  if (!concatStr) return [];
  return [...new Set(String(concatStr).split(",").map(extractQid).filter(Boolean))];
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function addCountryWithHierarchy(attrs, qid) {
  const countryAttr = COUNTRY_QID_TO_ATTR[qid];
  if (!countryAttr) return false;
  attrs[countryAttr] = true;
  const geo = getGeographyLevel(countryAttr);
  if (geo?.continent) attrs[geo.continent] = true;
  if (geo?.subregion) attrs[geo.subregion] = true;
  if (geo?.country) attrs[geo.country] = true;
  return true;
}

async function fetchWithRetry(url, init = {}, { maxRetries = 4, timeoutMs = 20000 } = {}) {
  let attempt = 0;
  while (attempt <= maxRetries) {
    try {
      const res = await fetch(url, {
        ...init,
        headers: { "User-Agent": USER_AGENT, ...(init.headers || {}) },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.status === 429 || res.status === 503 || res.status === 502) {
        const retryAfter = Number(res.headers.get("retry-after") || 0);
        const waitMs = Math.max(retryAfter * 1000, 1200 * (attempt + 1));
        await sleep(Math.min(waitMs, 12000));
        attempt++;
        continue;
      }
      return res;
    } catch (err) {
      if (attempt >= maxRetries) throw err;
      await sleep(1000 * (attempt + 1));
      attempt++;
    }
  }
  throw new Error("Max retries exceeded");
}

export async function searchWikipediaCategoryQids(wikiCategories = [], maxItems = 350) {
  const titles = [];
  const titlesPerCategory = Math.ceil(maxItems * 1.4 / Math.max(1, wikiCategories.length));

  for (const cat of wikiCategories) {
    const categoryTitles = [];
    let cmcontinue = "";
    while (categoryTitles.length < titlesPerCategory) {
      const url =
        "https://en.wikipedia.org/w/api.php?action=query&list=categorymembers&cmtype=page&cmnamespace=0&cmlimit=" +
        Math.min(50, titlesPerCategory - categoryTitles.length) + "&cmtitle=" +
        encodeURIComponent(cat) +
        (cmcontinue ? `&cmcontinue=${encodeURIComponent(cmcontinue)}` : "") +
        "&format=json";
      const res = await fetchWithRetry(url, {}, { timeoutMs: 12000 });
      if (!res.ok) break;
      const json = await res.json();
      for (const m of json?.query?.categorymembers || []) {
        if (m?.title) categoryTitles.push(m.title);
      }
      cmcontinue = json?.continue?.cmcontinue || "";
      if (!cmcontinue) break;
      await sleep(120);
    }
    titles.push(categoryTitles);
  }

  const interleaved = Array.from({ length: titlesPerCategory }, (_, index) =>
    titles.map((group) => group[index]).filter(Boolean)
  ).flat();
  return resolveWikipediaTitleQids(interleaved, maxItems);
}

async function resolveWikipediaTitleQids(titles, maxItems = titles.length) {
  const qids = [];
  const seen = new Set();
  for (let i = 0; i < titles.length && qids.length < maxItems; i += 50) {
    const chunk = titles.slice(i, i + 50);
    const url =
      "https://en.wikipedia.org/w/api.php?action=query&prop=pageprops&ppprop=wikibase_item&redirects=1&titles=" +
      encodeURIComponent(chunk.join("|")) +
      "&format=json";
    const res = await fetchWithRetry(url, {}, { timeoutMs: 12000 });
    if (!res.ok) continue;
    const json = await res.json();
    for (const p of Object.values(json?.query?.pages || {})) {
      const qid = p?.pageprops?.wikibase_item;
      if (qid && /^Q\d+$/.test(qid) && !seen.has(qid)) {
        seen.add(qid);
        qids.push(qid);
        if (qids.length >= maxItems) break;
      }
    }
    await sleep(120);
  }
  return qids;
}

export async function searchSliceQids(srsearch, maxItems = 300) {
  const qids = [];
  const seen = new Set();
  let offset = 0;
  while (qids.length < maxItems && offset < 2000) {
    const pageLimit = Math.min(50, maxItems - qids.length);
    const url =
      "https://www.wikidata.org/w/api.php?action=query&list=search&srsearch=" +
      encodeURIComponent(srsearch) +
      `&srnamespace=0&srlimit=${pageLimit}&sroffset=${offset}&srsort=incoming_links_desc&format=json`;
    const res = await fetchWithRetry(url, {}, { timeoutMs: 12000 });
    if (!res.ok) break;
    const data = await res.json();
    const hits = data?.query?.search || [];
    if (hits.length === 0) break;
    for (const h of hits) {
      if (h?.title && /^Q\d+$/.test(h.title) && !seen.has(h.title)) {
        seen.add(h.title);
        qids.push(h.title);
      }
    }
    if (hits.length < pageLimit) break;
    offset += pageLimit;
    await sleep(180);
  }
  return qids;
}

function buildSparqlForCategory(qids, category) {
  const valuesClause = qids.map((id) => `wd:${id}`).join(" ");
  if (category === "characters") {
    return `
SELECT ?item ?itemLabel ?desc ?enwiki ?sitelinks
  (GROUP_CONCAT(DISTINCT ?p31; separator=",") AS ?p31s)
  (GROUP_CONCAT(DISTINCT ?gender; separator=",") AS ?genders)
  (GROUP_CONCAT(DISTINCT ?country; separator=",") AS ?countries)
  (GROUP_CONCAT(DISTINCT ?occ; separator=",") AS ?occs)
  (GROUP_CONCAT(DISTINCT ?pos; separator=",") AS ?positions)
  (SAMPLE(?dob) AS ?dobVal)
  (SAMPLE(?dod) AS ?dodVal)
WHERE {
  VALUES ?item { ${valuesClause} }
  OPTIONAL { ?item schema:description ?desc . FILTER(LANG(?desc)="en") }
  OPTIONAL { ?enwiki schema:about ?item ; schema:isPartOf <https://en.wikipedia.org/> . }
  OPTIONAL { ?item wikibase:sitelinks ?sitelinks . }
  OPTIONAL { ?item wdt:P31 ?p31 . }
  OPTIONAL { ?item wdt:P21 ?gender . }
  OPTIONAL { ?item wdt:P27 ?country . }
  OPTIONAL { ?item wdt:P106 ?occ . }
  OPTIONAL { ?item wdt:P39 ?pos . }
  OPTIONAL { ?item wdt:P569 ?dob . }
  OPTIONAL { ?item wdt:P570 ?dod . }
  SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
}
GROUP BY ?item ?itemLabel ?desc ?enwiki ?sitelinks`;
  }
  if (category === "animals") {
    return `
SELECT ?item ?itemLabel ?desc ?enwiki ?sitelinks
  (GROUP_CONCAT(DISTINCT ?p31; separator=",") AS ?p31s)
  (GROUP_CONCAT(DISTINCT ?tc; separator=",") AS ?taxonClasses)
  (GROUP_CONCAT(DISTINCT ?endemic; separator=",") AS ?endemics)
WHERE {
  VALUES ?item { ${valuesClause} }
  OPTIONAL { ?item schema:description ?desc . FILTER(LANG(?desc)="en") }
  OPTIONAL { ?enwiki schema:about ?item ; schema:isPartOf <https://en.wikipedia.org/> . }
  OPTIONAL { ?item wikibase:sitelinks ?sitelinks . }
  OPTIONAL { ?item wdt:P31 ?p31 . }
  OPTIONAL {
    VALUES ?tc { wd:Q7377 wd:Q5113 wd:Q10811 wd:Q10908 wd:Q152 wd:Q127282 wd:Q25371 wd:Q1390 wd:Q1357 wd:Q128257 }
    ?item wdt:P171* ?tc .
  }
  OPTIONAL { ?item wdt:P183 ?endemic . }
  SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
}
GROUP BY ?item ?itemLabel ?desc ?enwiki ?sitelinks`;
  }
  if (category === "movies") {
    return `
SELECT ?item ?itemLabel ?desc ?enwiki ?sitelinks
  (GROUP_CONCAT(DISTINCT ?p31; separator=",") AS ?p31s)
  (GROUP_CONCAT(DISTINCT ?country; separator=",") AS ?countries)
  (GROUP_CONCAT(DISTINCT ?lang; separator=",") AS ?langs)
  (GROUP_CONCAT(DISTINCT ?genre; separator=",") AS ?genres)
  (SAMPLE(?pub) AS ?pubVal)
  (SAMPLE(?series) AS ?seriesVal)
WHERE {
  VALUES ?item { ${valuesClause} }
  OPTIONAL { ?item schema:description ?desc . FILTER(LANG(?desc)="en") }
  OPTIONAL { ?enwiki schema:about ?item ; schema:isPartOf <https://en.wikipedia.org/> . }
  OPTIONAL { ?item wikibase:sitelinks ?sitelinks . }
  OPTIONAL { ?item wdt:P31 ?p31 . }
  OPTIONAL { ?item wdt:P495 ?country . }
  OPTIONAL { ?item wdt:P364 ?lang . }
  OPTIONAL { ?item wdt:P136 ?genre . }
  OPTIONAL { ?item wdt:P577 ?pub . }
  OPTIONAL { ?item wdt:P580 ?pub . }
  OPTIONAL { ?item wdt:P179 ?series . }
  SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
}
GROUP BY ?item ?itemLabel ?desc ?enwiki ?sitelinks`;
  }
  if (category === "places") {
    return `
SELECT ?item ?itemLabel ?desc ?enwiki ?sitelinks
  (GROUP_CONCAT(DISTINCT ?p31; separator=",") AS ?p31s)
  (GROUP_CONCAT(DISTINCT ?country; separator=",") AS ?countries)
  (GROUP_CONCAT(DISTINCT ?cont; separator=",") AS ?continents)
  (SAMPLE(?coord) AS ?coordVal)
  (SAMPLE(?pop) AS ?popVal)
  (SAMPLE(?inc) AS ?incVal)
WHERE {
  VALUES ?item { ${valuesClause} }
  OPTIONAL { ?item schema:description ?desc . FILTER(LANG(?desc)="en") }
  OPTIONAL { ?enwiki schema:about ?item ; schema:isPartOf <https://en.wikipedia.org/> . }
  OPTIONAL { ?item wikibase:sitelinks ?sitelinks . }
  OPTIONAL { ?item wdt:P31 ?p31 . }
  OPTIONAL { ?item wdt:P17 ?country . }
  OPTIONAL { ?item wdt:P30 ?cont . }
  OPTIONAL { ?item wdt:P625 ?coord . }
  OPTIONAL { ?item wdt:P1082 ?pop . }
  OPTIONAL { ?item wdt:P571 ?inc . }
  SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
}
GROUP BY ?item ?itemLabel ?desc ?enwiki ?sitelinks`;
  }
  // objects, brands, food, anything
  return `
SELECT ?item ?itemLabel ?desc ?enwiki ?sitelinks
  (GROUP_CONCAT(DISTINCT ?p31; separator=",") AS ?p31s)
  (GROUP_CONCAT(DISTINCT ?p279; separator=",") AS ?p279s)
  (GROUP_CONCAT(DISTINCT ?country; separator=",") AS ?countries)
  (GROUP_CONCAT(DISTINCT ?mat; separator=",") AS ?materials)
  (GROUP_CONCAT(DISTINCT ?ind; separator=",") AS ?industries)
  (SAMPLE(?inc) AS ?incVal)
WHERE {
  VALUES ?item { ${valuesClause} }
  OPTIONAL { ?item schema:description ?desc . FILTER(LANG(?desc)="en") }
  OPTIONAL { ?enwiki schema:about ?item ; schema:isPartOf <https://en.wikipedia.org/> . }
  OPTIONAL { ?item wikibase:sitelinks ?sitelinks . }
  OPTIONAL { ?item wdt:P31 ?p31 . }
  OPTIONAL { ?item wdt:P279 ?p279 . }
  OPTIONAL { ?item wdt:P495 ?country . }
  OPTIONAL { ?item wdt:P17 ?country . }
  OPTIONAL { ?item wdt:P186 ?mat . }
  OPTIONAL { ?item wdt:P452 ?ind . }
  OPTIONAL { ?item wdt:P571 ?inc . }
  SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
}
GROUP BY ?item ?itemLabel ?desc ?enwiki ?sitelinks`;
}

async function fetchWikipediaIntroBatch(titles = []) {
  if (!titles.length) return new Map();
  const out = new Map();
  for (let i = 0; i < titles.length; i += 20) {
    const chunk = titles.slice(i, i + 20);
    const url =
      "https://en.wikipedia.org/w/api.php?action=query&prop=extracts&redirects=1&exintro=1&explaintext=1&exsentences=3&titles=" +
      encodeURIComponent(chunk.join("|")) +
      "&format=json";
    try {
      const res = await fetchWithRetry(url, {}, { timeoutMs: 12000, maxRetries: 2 });
      if (!res.ok) continue;
      const json = await res.json();
      const normalizedMap = new Map();
      for (const n of json?.query?.normalized || []) {
        normalizedMap.set(n.to, n.from);
      }
      const redirectMap = new Map();
      for (const rd of json?.query?.redirects || []) {
        redirectMap.set(rd.to, rd.from);
      }
      for (const page of Object.values(json?.query?.pages || {})) {
        if (!page?.title || !page?.extract) continue;
        const origFromRedir = redirectMap.get(page.title) || page.title;
        const origFromNorm = normalizedMap.get(origFromRedir) || origFromRedir;
        out.set(page.title.toLowerCase(), page.extract);
        out.set(origFromNorm.toLowerCase(), page.extract);
      }
    } catch {
      // Optional enrichment only
    }
    await sleep(120);
  }
  return out;
}

function extractYearFromIso(str) {
  if (!str) return null;
  const m = String(str).match(/^[+-]?(\d{4})/);
  return m ? Number(m[1]) : null;
}

function mapSparqlRowToEntity(row, category, extraWikiText = "") {
  const qid = extractQid(row?.item?.value);
  const label = String(row?.itemLabel?.value || "").trim();
  if (!qid || !label || /^Q\d+$/.test(label)) return null;

  const desc = String(row?.desc?.value || "").trim();
  const enwikiUrl = row?.enwiki?.value || "";
  const enwikiTitle = enwikiUrl
    ? decodeURIComponent(enwikiUrl.split("/wiki/")[1] || label).replace(/_/g, " ")
    : label;
  const sitelinks = Number(row?.sitelinks?.value || 0);
  if (sitelinks < 2 && category !== "objects" && category !== "food") return null;

  const p31s = splitUrisToQids(row?.p31s?.value);
  const p279s = splitUrisToQids(row?.p279s?.value);
  const countries = splitUrisToQids(row?.countries?.value);
  const combinedText = `${desc} ${extraWikiText}`.trim();
  const attrs = {};
  const types = [];

  if (category === "characters") {
    const genders = splitUrisToQids(row?.genders?.value);
    const occs = splitUrisToQids(row?.occs?.value);
    const positions = splitUrisToQids(row?.positions?.value);
    const dobYear = extractYearFromIso(row?.dobVal?.value);
    const dodYear = extractYearFromIso(row?.dodVal?.value);

    const isHuman = p31s.includes("Q5");
    if (isHuman) {
      types.push("human");
      attrs.human = true;
      attrs.human_species = true;
      attrs.fictional = false;
      attrs.animal = false;
      attrs.physical_object = false;
      attrs.abstract_concept = false;
      if (dodYear !== null || (dobYear !== null && dobYear < 1905)) {
        attrs.alive = false;
      } else if (dobYear !== null && dobYear >= 1935) {
        attrs.alive = true;
      }
      if (dobYear !== null) {
        attrs.historical = dobYear < 1950;
        attrs.lived_in_ancient_times = dobYear < 500;
      }
    } else {
      types.push("fictional_character");
      attrs.fictional = true;
      attrs.human = false;
      attrs.animal = false;
      attrs.abstract_concept = false;
      if (p31s.includes("Q15632617")) attrs.human_species = true;
      if (p31s.includes("Q15773317")) attrs.tv_series = true;
      if (p31s.includes("Q15773347")) attrs.movie = true;
      if (p31s.includes("Q1114461")) attrs.comic_character = true;
      if (p31s.includes("Q80447738")) {
        attrs.anime_character = true;
        attrs.animated = true;
        attrs.comic_character = true;
        attrs.live_action = false;
      }
      if (p31s.includes("Q1569167")) attrs.video_game_character = true;
      if (p31s.includes("Q3658341")) attrs.book_character = true;
      if (p31s.includes("Q178885") || p31s.includes("Q4271324")) {
        attrs.supernatural_powers = true;
        attrs.human_species = false;
      }
    }

    if (genders.includes("Q6581097")) attrs.male = true;
    if (genders.includes("Q6581072")) attrs.male = false;

    for (const o of occs) {
      for (const mapped of OCCUPATION_QID_MAP[o] || []) {
        attrs[mapped] = true;
      }
    }
    if (positions.includes("Q30461") || positions.includes("Q14212") || positions.includes("Q116")) {
      attrs.politician = true;
      attrs.head_of_state = true;
    }
  } else if (category === "animals") {
    const tcs = splitUrisToQids(row?.taxonClasses?.value);
    const endemics = splitUrisToQids(row?.endemics?.value);
    const hasAnimalKeyword = /\b(mammal|marsupial|bird|parrot|raptor|eagle|owl|hawk|reptile|snake|lizard|turtle|crocodile|amphibian|frog|toad|salamander|fish|shark|ray|eel|insect|butterfly|beetle|ant|bee|spider|scorpion|octopus|squid|crab|whale|dolphin|seal|bat|primate|antelope|deer|felid|canid|rodent|animal)\b/i.test(
      combinedText
    );
    if (p31s.includes("Q5") || (tcs.length === 0 && !hasAnimalKeyword)) {
      return null;
    }
    if (/\b(plant|fungus|mushroom|bacterium|virus|flower|algae|moss|fern|conifer)\b/i.test(combinedText)) {
      return null;
    }
    types.push("animal");
    attrs.animal = true;
    attrs.human = false;
    attrs.fictional = false;
    attrs.physical_object = false;
    attrs.abstract_concept = false;
    let foundClass = null;
    for (const tc of tcs) {
      if (TAXON_CLASS_QID_MAP[tc]) {
        foundClass = TAXON_CLASS_QID_MAP[tc];
        break;
      }
    }
    if (!foundClass) {
      if (/\b(mammal|marsupial|whale|dolphin|seal|primate|antelope|felid|canid|rodent|bat|carnivoran)\b/i.test(combinedText)) foundClass = "mammal";
      else if (/\b(bird|parrot|eagle|hawk|owl|penguin|ostrich|sparrow|duck)\b/i.test(combinedText)) foundClass = "bird";
      else if (/\b(reptile|snake|viper|cobra|lizard|gecko|turtle|tortoise|crocodile|alligator)\b/i.test(combinedText)) foundClass = "reptile";
      else if (/\b(amphibian|frog|toad|salamander|newt)\b/i.test(combinedText)) foundClass = "amphibian";
      else if (/\b(fish|shark|salmon|tuna|trout|ray)\b/i.test(combinedText)) foundClass = "fish";
      else if (/\b(insect|spider|beetle|butterfly|octopus|squid|crab|lobster|ant|bee|wasp)\b/i.test(combinedText)) foundClass = "invertebrate";
    }
    if (foundClass) {
      for (const cls of ["mammal", "bird", "reptile", "amphibian", "fish", "invertebrate"]) {
        attrs[cls] = cls === foundClass;
      }
      if (foundClass === "bird" || foundClass === "reptile" || foundClass === "amphibian") {
        attrs.lays_eggs = true;
      } else if (foundClass === "mammal" && !/platypus|echidna/i.test(label)) {
        attrs.lays_eggs = false;
      }
    }
    for (const eq of endemics) addCountryWithHierarchy(attrs, eq);
  } else if (category === "movies") {
    const langs = splitUrisToQids(row?.langs?.value);
    const genres = splitUrisToQids(row?.genres?.value);
    const pubYear = extractYearFromIso(row?.pubVal?.value);
    types.push("work");
    attrs.human = false;
    attrs.animal = false;
    attrs.physical_object = false;
    attrs.abstract_concept = false;
    const isTv = p31s.some((id) => ["Q5398426", "Q581714", "Q63952888", "Q1259759"].includes(id));
    const isAnim = p31s.some((id) => ["Q202866", "Q581714", "Q63952888"].includes(id));
    if (isTv) {
      attrs.tv_series = true;
      attrs.movie = false;
    } else {
      attrs.movie = true;
      attrs.tv_series = false;
    }
    if (isAnim) {
      attrs.animated = true;
      attrs.live_action = false;
    } else if (!/\banimated\b|\bcartoon\b|\banime\b/i.test(combinedText)) {
      attrs.animated = false;
      attrs.live_action = true;
    }
    for (const lq of langs) {
      if (LANGUAGE_QID_MAP[lq]) attrs[LANGUAGE_QID_MAP[lq]] = true;
    }
    for (const gq of genres) {
      if (GENRE_QID_MAP[gq]) attrs[GENRE_QID_MAP[gq]] = true;
    }
    if (pubYear !== null) {
      attrs.released_after_2010 = pubYear > 2010;
      attrs.released_after_2020 = pubYear > 2020;
      attrs.released_before_1995 = pubYear < 1995;
    }
    if (row?.seriesVal?.value) attrs.franchise_sequel = true;
  } else if (category === "places") {
    const continents = splitUrisToQids(row?.continents?.value);
    const pop = Number(row?.popVal?.value || 0);
    const incYear = extractYearFromIso(row?.incVal?.value);
    types.push("place");
    attrs.human = false;
    attrs.fictional = false;
    attrs.animal = false;
    attrs.abstract_concept = false;

    const CONT_QID = {
      Q46: "origin_europe",
      Q48: "origin_asia",
      Q49: "origin_north_america",
      Q18: "origin_south_america",
      Q15: "origin_africa",
      Q538: "origin_oceania",
      Q55643: "origin_oceania",
    };
    for (const cq of continents) {
      if (CONT_QID[cq]) attrs[CONT_QID[cq]] = true;
    }
    if (p31s.includes("Q6256")) {
      attrs.sovereign_country = true;
      attrs.city = false;
      attrs.landmark = false;
      attrs.water_body = false;
    } else if (p31s.includes("Q5119") || p31s.includes("Q515")) {
      attrs.city = true;
      attrs.human_made = true;
      attrs.natural_feature = false;
      attrs.sovereign_country = false;
      if (p31s.includes("Q5119")) attrs.capital_city = true;
    } else if (p31s.includes("Q23397") || p31s.includes("Q4022")) {
      attrs.water_body = true;
      attrs.natural_feature = true;
      attrs.human_made = false;
      attrs.sovereign_country = false;
      attrs.city = false;
    } else if (p31s.includes("Q23442")) {
      attrs.island_place = true;
      attrs.natural_feature = true;
      attrs.coastal_sea = true;
    } else if (p31s.includes("Q8502") || p31s.includes("Q8514") || p31s.includes("Q46169")) {
      attrs.natural_feature = true;
      attrs.human_made = false;
    } else if (p31s.some((id) => ["Q4989906", "Q570116", "Q23413", "Q24398318"].includes(id))) {
      attrs.landmark = true;
      attrs.human_made = true;
      attrs.natural_feature = false;
      if (p31s.includes("Q24398318")) attrs.religious_site = true;
    }
    if (pop >= 1_000_000) attrs.big_population = true;
    if (incYear !== null && incYear < 1900) attrs.ancient_pre1900 = true;

    const coordMatch = String(row?.coordVal?.value || "").match(/Point\(([+-]?[\d.]+)\s+([+-]?[\d.]+)\)/);
    if (coordMatch) {
      const absLat = Math.abs(Number(coordMatch[2]));
      if (absLat >= 58) attrs.cold_climate = true;
      else if (absLat <= 23.5) attrs.warm_tropical = true;
    }
  } else if (category === "objects") {
    const mats = splitUrisToQids(row?.materials?.value);
    const incYear = extractYearFromIso(row?.incVal?.value);
    types.push("object");
    attrs.physical_object = true;
    attrs.human = false;
    attrs.fictional = false;
    attrs.animal = false;
    attrs.abstract_concept = false;
    if (p279s.includes("Q34379") || p31s.includes("Q34379")) attrs.musical_instrument = true;
    if (p279s.includes("Q3773693") || p279s.includes("Q1521410")) attrs.kitchen_item = true;
    if (p279s.includes("Q2041172")) attrs.measuring_tool = true;
    if (p279s.includes("Q1751850")) attrs.optical_lens = true;
    if (p279s.includes("Q376") || p279s.includes("Q42622779")) attrs.keeps_time = true;
    if (p279s.includes("Q11460") || p279s.includes("Q161928")) attrs.wearable = true;
    if (p279s.includes("Q212920") || p279s.includes("Q1183543")) attrs.electronic = true;
    if (p279s.includes("Q2578402") || p279s.includes("Q39546")) {
      attrs.construction_tool = true;
      attrs.handheld = true;
    }
    if (mats.some((m) => ["Q11426", "Q677", "Q39782", "Q753", "Q12783"].includes(m))) attrs.metallic = true;
    if (mats.includes("Q287")) attrs.wooden = true;
    if (incYear !== null && incYear < 1900) attrs.ancient_pre1900 = true;
  } else if (category === "brands") {
    const inds = splitUrisToQids(row?.industries?.value);
    const incYear = extractYearFromIso(row?.incVal?.value);
    types.push("organization");
    attrs.human = false;
    attrs.fictional = false;
    attrs.animal = false;
    attrs.physical_object = false;
    attrs.abstract_concept = false;
    if (p31s.includes("Q786820") || inds.includes("Q190117")) attrs.automotive_brand = true;
    if (p31s.includes("Q1058914") || inds.includes("Q11661") || inds.includes("Q880371")) attrs.tech_brand = true;
    if (p31s.includes("Q210167") || inds.includes("Q7889")) attrs.video_games_brand = true;
    if (p31s.includes("Q1618899") || inds.includes("Q11460")) attrs.apparel_brand = true;
    if (p31s.includes("Q21980349")) attrs.watch_jewelry = true;
    if (inds.includes("Q540912") || inds.includes("Q1254933")) attrs.food_brand = true;
    if (incYear !== null) {
      if (incYear < 1970) attrs.founded_before_1970 = true;
      attrs.released_after_2010 = incYear > 2010;
    }
  } else if (category === "food") {
    types.push("food");
    attrs.physical_object = true;
    attrs.human = false;
    attrs.fictional = false;
    attrs.animal = false;
    attrs.abstract_concept = false;
    if (p31s.includes("Q40050") || p279s.includes("Q40050")) attrs.beverage = true;
    else attrs.beverage = false;
    if (p31s.includes("Q13276")) {
      attrs.sweet = true;
      attrs.savory = false;
    }
    if (p31s.includes("Q10943")) attrs.contains_dairy = true;
    if (p31s.includes("Q41415")) {
      attrs.cooked_hot = true;
      attrs.savory = true;
    }
  } else {
    types.push("concept");
    attrs.human = false;
    attrs.fictional = false;
    attrs.animal = false;
    attrs.movie = false;
    attrs.tv_series = false;
    attrs.abstract_concept = true;
    attrs.physical_object = false;
    if (p31s.some((id) => ["Q173298", "Q1132904", "Q65943", "Q11344"].includes(id))) {
      attrs.scientific_phenomenon = true;
    }
    if (p31s.some((id) => ["Q186538", "Q1127759"].includes(id))) {
      attrs.psychological_effect = true;
    }
    if (p31s.includes("Q634") || p31s.includes("Q318") || p31s.includes("Q11344")) {
      attrs.physical_object = true;
      attrs.abstract_concept = false;
    }
  }

  let countryMatches = 0;
  for (const cq of countries) {
    if (addCountryWithHierarchy(attrs, cq)) countryMatches++;
  }
  if (countryMatches >= 2) {
    attrs.multi_origin = true;
  }

  // Enrich cleanly from English description + optional Wikipedia intro text
  const textAttrs = extractTraitsFromTextDescription(combinedText, category);
  const subjectAttrs = extractTraitsFromTextDescription(desc, category);
  for (const [k, v] of Object.entries(textAttrs)) {
    if (k.startsWith("origin_") && (category === "animals" || subjectAttrs[k] !== true)) continue;
    if (attrs[k] === undefined) attrs[k] = v;
  }
  if (category === "animals") {
    if (attrs.bird) attrs.can_fly = !/\bflightless\b/i.test(combinedText);
    if (/\b(wild|native|endemic|savanna|forest|jungle|ocean|marine|desert|mountain|arctic)\b/i.test(combinedText) && attrs.domestic_pet === undefined) {
      attrs.wild_animal = true;
    }
    if (/\b(domesticated|pet|companion animal|livestock|farm)\b/i.test(combinedText)) {
      attrs.domestic_pet = true;
    }
    if (/\b(ocean|sea|marine|river|freshwater|lake|fish|whale|dolphin|shark|octopus|squid|coral)\b/i.test(combinedText)) {
      attrs.aquatic = true;
    }
    if (/\b(carnivor|predator|preys? on|eats? meat|flesh)\b/i.test(combinedText) && attrs.herbivore !== true) {
      attrs.carnivore = true;
    }
    if (/\b(large|largest|huge|giant|weighing|meters long)\b/i.test(combinedText)) {
      attrs.larger_than_dog = true;
    } else if (/\b(small|tiny|insect|beetle|spider|sparrow|frog|mouse|rodent)\b/i.test(combinedText)) {
      attrs.larger_than_dog = false;
    }
    if (attrs.mammal === true && !/\b(bat|bats)\b/i.test(label) && attrs.can_fly === undefined) {
      attrs.can_fly = false;
    }
  }
  if (category === "objects") {
    if (/\b(portable|handheld|pocket|carried|worn|spoon|fork|knife|brush|comb|pen|pencil|watch|glasses|hammer|wrench|screwdriver|scissors|flute|violin|trumpet|phone|camera)\b/i.test(combinedText + " " + label)) {
      attrs.portable = true;
      if (attrs.larger_than_car === undefined) attrs.larger_than_car = false;
    }
    if (/\b(household|domestic|kitchen|bedroom|living room|furniture|appliance|bed|chair|table|sofa|lamp|clock|mirror)\b/i.test(combinedText + " " + label)) {
      attrs.household_item = true;
    }
    if (/\b(music|musical instrument|played by|strings|keyboard|percussion|wind instrument|brass instrument)\b/i.test(combinedText)) {
      attrs.musical_instrument = true;
    }
    if (/\b(write|writing|pen|pencil|book|paper|ink|reading)\b/i.test(combinedText)) {
      attrs.writing_reading = true;
    }
    if (/\b(electronic|electric|battery|digital|computer|smartphone|television|radio)\b/i.test(combinedText)) {
      attrs.electronic = true;
    } else if (/\b(hand tool|wooden|ceramic|mechanical|manual|traditional|acoustic)\b/i.test(combinedText) && attrs.electronic === undefined) {
      attrs.electronic = false;
    }
  }
  if (category === "brands") {
    if (/\b(software|internet|technology|cloud|search engine|social media|smartphone|electronics|semiconductor)\b/i.test(combinedText)) {
      attrs.tech_brand = true;
    }
    if (/\b(?:search engine|social media platform|online marketplace|mobile app|website)\b/i.test(desc)) {
      attrs.sells_online_digital = true;
    }
    if (/\b(fashion|clothing|apparel|sportswear|footwear|sneaker|garment)\b/i.test(desc)) {
      attrs.apparel_brand = true;
    }
    if (/\b(?:luxury brand|luxury goods|haute couture)\b/i.test(desc)) attrs.luxury_segment = true;
    if (/\b(automotive|automobile|car|motor vehicle|motorcycle)\b/i.test(combinedText)) {
      attrs.automotive_brand = true;
    }
    if (/\b(food|beverage|restaurant|fast food|coffee|soft drink|snack|confectionery)\b/i.test(combinedText)) {
      attrs.food_brand = true;
    }
    if (/\b(video game|gaming|console)\b/i.test(combinedText)) {
      attrs.video_games_brand = true;
    }
    if (/\b(?:low[- ]cost|affordable|budget brand)\b/i.test(desc) && attrs.luxury_segment !== true) {
      attrs.everyday_affordable = true;
    }
  }
  if (category === "food") {
    if (/\b(sweet|sugar|chocolate|honey|syrup|dessert|cake|cookie|pastry|ice cream|candy)\b/i.test(combinedText)) {
      attrs.sweet = true;
      if (!/\bsweet and sour|savory\b/i.test(combinedText)) attrs.savory = false;
    }
    if (/\b(savory|savoury|spicy|curry|soup|stew|meat|beef|chicken|pork|lamb|fish|cheese|garlic|onion|salt)\b/i.test(combinedText)) {
      attrs.savory = true;
    }
    if (/\b(?:oven[- ]baked|baked (?:bread|pastry|cake|pie)|(?:is|are|then) baked)\b/i.test(combinedText)) {
      attrs.baked_bread_pastry = true;
      attrs.cooked_hot = true;
    }
    if (/\b(meat|beef|pork|chicken|lamb|mutton|seafood|fish|shrimp|bacon|ham|sausage)\b/i.test(combinedText)) {
      attrs.contains_meat = true;
    }
    const dairyText = combinedText.replace(/\b(?:coconut|soy|soya|almond|oat|rice|cashew) (?:milk|cream|butter)\b/gi, "");
    if (/\b(milk|cheese|butter|cream|yogurt|mozzarella|cheddar|paneer)\b/i.test(dairyText)) {
      attrs.contains_dairy = true;
    }
    if (/\b(fermented|fermentation|pickled|kimchi|yogurt|kombucha|miso|cheese)\b/i.test(combinedText)) {
      attrs.fermented = true;
    }
    if (/\b(served hot|cooked|fried|grilled|roasted|boiled|steamed|baked|soup|stew|curry)\b/i.test(combinedText)) {
      attrs.cooked_hot = true;
    }
  }
  if (category === "anything") {
    if (/\b(physics|chemistry|biology|quantum|mathematics|theorem|scientific|radiation|gravity|energy|wave|chemical element)\b/i.test(combinedText)) {
      attrs.scientific_phenomenon = true;
      attrs.abstract_concept = true;
    }
    if (/\b(psychology|cognitive|perception|memory|emotion|behavior|illusion|bias|mental)\b/i.test(combinedText)) {
      attrs.psychological_effect = true;
      attrs.abstract_concept = true;
    }
    if (/\b(ancient|century|medieval|classical|1[0-8]\d\d)\b/i.test(combinedText)) {
      attrs.ancient_pre1900 = true;
    }
    if (/\b(game|sport|software|programming language|language)\b/i.test(combinedText)) {
      attrs.abstract_concept = true;
    }
  }

  const distinctiveTraits = extractDistinctiveTraits(combinedText, category);
  for (const [attribute, value] of Object.entries(distinctiveTraits)) {
    if (value !== undefined && (attrs[attribute] === undefined || attribute === "baked_bread_pastry")) {
      attrs[attribute] = value;
    }
  }

  // Ensure popularity prior is computed smoothly from sitelinks
  const popularity =
    sitelinks > 0 ? Math.min(100, Math.round((Math.log10(sitelinks + 1) / 2.2) * 100)) : 20;

  const built = {
    id: `wd_${qid}`,
    label,
    aliases: enwikiTitle && normalizeKey(enwikiTitle) !== normalizeKey(label) ? [enwikiTitle] : [],
    category,
    types: [...new Set(types)],
    attributes: attrs,
    metadata: {
      popularity,
      sitelinks,
      sourceConfidence: 0.95,
      trustLevel: TRUST_LEVELS.VERIFIED_EXTERNAL,
      summary: desc.slice(0, 140),
      wikipediaTitle: enwikiTitle,
      wikidataInstanceIds: p31s,
      sources: [
        { name: "wikidata", id: qid, url: `https://www.wikidata.org/wiki/${qid}` },
      ],
      retrievedAt: new Date().toISOString(),
    },
  };

  if (!validateEntityForCategory(built, category).valid) return null;
  const boolCount = Object.values(built.attributes).filter((v) => v === true || v === false).length;
  if (boolCount < 4) return null;
  if (!validateStoredEntity(built, category).valid) return null;

  return built;
}

export async function runResumableWikidataImport({
  databasePath = path.resolve("server/data/knowledge.db"),
  checkpointPath = path.resolve("server/data/import-checkpoint.json"),
  slices = CATEGORY_IMPORT_SLICES,
  targetTotal = 10500,
  pushTursoFn = null,
  onProgress = null,
  resume = true,
} = {}) {
  const kb = new KnowledgeBase(databasePath, { autoMigrate: true });
  let checkpoint = { completedSlices: {}, seenQids: [], totalImported: 0 };
  if (resume && fs.existsSync(checkpointPath)) {
    try {
      checkpoint = JSON.parse(fs.readFileSync(checkpointPath, "utf8"));
    } catch {
      // Start fresh on corrupt checkpoint
    }
  }
  const seenQidSet = new Set(checkpoint.seenQids || []);

  const saveCheckpoint = () => {
    fs.mkdirSync(path.dirname(checkpointPath), { recursive: true });
    fs.writeFileSync(
      checkpointPath,
      JSON.stringify(
        {
          completedSlices: checkpoint.completedSlices,
          seenQids: [...seenQidSet],
          totalImported: kb.getEntityCount(),
          updatedAt: new Date().toISOString(),
        },
        null,
        2
      )
    );
  };

  try {
    for (const slice of slices) {
      if (kb.getEntityCount() >= targetTotal) break;
      if (resume && checkpoint.completedSlices[slice.id]) {
        continue;
      }

      const rawQids = Array.isArray(slice.wikiTitles)
        ? await resolveWikipediaTitleQids(slice.wikiTitles)
        : Array.isArray(slice.wikiCategories)
          ? await searchWikipediaCategoryQids(slice.wikiCategories, slice.target)
          : await searchSliceQids(slice.srsearch, slice.target);
      const freshQids = rawQids.filter((q) => !seenQidSet.has(q));
      const sliceEntities = [];

      for (let i = 0; i < freshQids.length; i += 60) {
        const batchQids = freshQids.slice(i, i + 60);
        if (batchQids.length === 0) break;

        const sparql = buildSparqlForCategory(batchQids, slice.category);
        const res = await fetchWithRetry(
          "https://query.wikidata.org/sparql",
          {
            method: "POST",
            headers: {
              Accept: "application/sparql-results+json",
              "Content-Type": "application/x-www-form-urlencoded",
            },
            body: "query=" + encodeURIComponent(sparql),
          },
          { timeoutMs: 25000 }
        );
        if (!res.ok) continue;
        const json = await res.json();
        const bindings = json?.results?.bindings || [];

        const needWikiTitles = [];
        for (const row of bindings) {
          const desc = String(row?.desc?.value || "");
          const wikiUrl = row?.enwiki?.value || "";
          if (
            wikiUrl &&
            (["animals", "objects", "food", "places", "anything"].includes(slice.category) ||
              desc.length < 30 || Array.isArray(slice.wikiTitles) || slice.id.startsWith("tail_"))
          ) {
            needWikiTitles.push(
              decodeURIComponent(wikiUrl.split("/wiki/")[1] || "").replace(/_/g, " ")
            );
          }
        }
        const wikiMap = await fetchWikipediaIntroBatch(needWikiTitles.filter(Boolean));

        const validBatch = [];
        for (const row of bindings) {
          const qid = extractQid(row?.item?.value);
          if (!qid) continue;
          seenQidSet.add(qid);
          const wikiUrl = row?.enwiki?.value || "";
          const wikiTitle = wikiUrl
            ? decodeURIComponent(wikiUrl.split("/wiki/")[1] || "").replace(/_/g, " ").toLowerCase()
            : "";
          const extraText = wikiMap.get(wikiTitle) || "";
          const mapped = mapSparqlRowToEntity(row, slice.category, extraText);
          if (mapped) {
            validBatch.push(mapped);
            sliceEntities.push(mapped);
          }
        }

        if (validBatch.length > 0) {
          kb.storage.saveMany(validBatch);
          if (typeof pushTursoFn === "function") {
            await pushTursoFn(validBatch);
          }
        }

        await sleep(250);
      }

      checkpoint.completedSlices[slice.id] = {
        imported: sliceEntities.length,
        at: new Date().toISOString(),
      };
      saveCheckpoint();

      if (typeof onProgress === "function") {
        onProgress({
          sliceId: slice.id,
          category: slice.category,
          sliceImported: sliceEntities.length,
          totalEntities: kb.getEntityCount(),
          coverage: kb.getCoverageStats(),
        });
      }
    }

    const marginalRows = kb.recomputeMarginals();
    return {
      totalEntities: kb.getEntityCount(),
      marginalRows,
      coverage: kb.getCoverageStats(),
      databasePath: path.resolve(databasePath),
    };
  } finally {
    kb.close();
  }
}
