// Offline join of the frozen public indexes only. Never read sessions, answers
// or evaluation identities. Store predicates and QIDs, not article prose.
import { readFileSync, writeFileSync, createReadStream } from "node:fs";
import { createInterface } from "node:readline";
import { join } from "node:path";
import { gzipSync, gunzipSync } from "node:zlib";
import { readFacets } from "./facets.js";
import { extractDistinctiveTraits } from "../knowledge/traitEvidence.js";
import {
  COUNTRY_QID_TO_ATTR,
  GENRE_QID_MAP,
  LANGUAGE_QID_MAP,
  OCCUPATION_QID_MAP,
} from "../knowledge/graphFacts.js";
import { COUNTRY_TO_CONTINENT } from "../engine/questionGraph.js";

const folder = process.argv[2];
const lines = (file) =>
  createInterface({
    input: createReadStream(join(folder, file)),
    crlfDelay: Infinity,
  });
const db = (name) =>
  new URL("../knowledge/" + name + ".json.gz", import.meta.url);
const read = (name) => JSON.parse(gunzipSync(readFileSync(db(name))));
const entities = new Map();
for (const [domain, id, label, summary] of read("search"))
  entities.set("Q" + id, { domain, label, summary });
for (const row of read("wikidata"))
  entities.set(row.id.slice(3), {
    domain: row.category,
    label: row.label,
    summary: row.metadata.summary,
  });
const edges = JSON.parse(readFileSync(join(folder, "edges.json"), "utf8"));
const relations = {
  characters: ["P1441", "P54", "P108"],
  movies: ["P57", "P161", "P179", "P840"],
  brands: ["P749", "P452"],
  objects: ["P186", "P176"],
  food: ["P527"],
  animals: ["P183"],
  places: ["P17", "P131"],
};
const needed = new Set();
for (const [id, { domain }] of entities)
  for (const prop of relations[domain] || [])
    for (const q of edges[id]?.[prop] || []) needed.add(q);
const labels = {};
for await (const line of lines("english.tsv")) {
  const q = "Q" + line.slice(0, line.indexOf("\t"));
  if (!needed.has(q)) continue;
  const name = line.split("\t")[2];
  if (
    name &&
    name.length <= 39 &&
    !/[[\]<>?{}|\\]|^list of |^Q\d+$/i.test(name)
  )
    labels[q] = name;
}
const passages = new Map();
for await (const line of lines("passages.tsv")) {
  const n = line.indexOf("\t");
  const text = line
    .slice(n + 1)
    .toLowerCase()
    .replace(/\s+/g, " ");
  passages.set(line.slice(0, n), text.slice(0, 1250));
}
const language = {
  ...LANGUAGE_QID_MAP,
  Q8097: "language_telugu",
  Q36236: "language_malayalam",
  Q150: "language_french",
  Q1321: "language_spanish",
};
const genre = {
  ...GENRE_QID_MAP,
  Q157394: "genre_scifi_fantasy",
  Q860626: "genre_romance",
  Q319221: "genre_adventure",
  Q842256: "musical_film",
  Q93204: "documentary_format",
  Q622370: "genre_drama",
  Q202866: "animated",
};
const occupation = {
  ...OCCUPATION_QID_MAP,
  Q28389: ["screenwriter"],
  Q49757: ["poet", "writer"],
  Q1930187: ["news_media"],
  Q131524: ["business_person"],
  Q245068: ["comedy_performer"],
  Q901: ["scientist"],
  Q170790: ["mathematician"],
  Q4964182: ["philosopher"],
};
const industry = {
  Q190117: "automotive_brand",
  Q941594: "video_games_brand",
  Q540912: "food_brand",
  Q837171: "banking_brand",
  Q418: "tech_brand",
  Q1941618: "tech_brand",
  Q932586: "media_entertainment_brand",
};
// Read the QA label dictionary only for relation names. Join subtype
// links within the snapshot, never infer a property from missing links.
const all = {};
const ingredients = {
  Q8495: "contains_dairy",
  Q2736146: "contains_dairy",
  Q10990: "contains_meat",
  Q864693: "contains_meat",
  Q5090: "has_rice",
  Q2249305: "wheat_food",
  Q10943: "contains_cheese",
};
const materials = {
  Q11427: "metallic",
  Q287: "wooden",
  Q11469: "glass_material",
};
const kinds = {
  food: {
    Q41415: "soup_or_stew",
    Q7802: "baked_bread_pastry",
    Q477248: "baked_bread_pastry",
    Q10943: "contains_dairy",
    Q178: "has_noodles_pasta",
    Q40050: "beverage",
  },
  objects: {
    Q34379: "musical_instrument",
    Q11460: "wearable",
    Q1521410: "kitchen_item",
  },
};
const sizes = {};
function pack(facts) {
  return Object.entries(facts).map(([k, v]) => (v ? k : "!" + k));
}
for (const [id, { domain: c, label, summary }] of entities) {
  const e = edges[id] || {},
    a = {},
    b = {},
    links = {};
  const text = passages.get(id) || "";
  const intro = text.slice(0, 480);
  const d = (summary || "").toLowerCase() + ". " + intro;
  const includes = (p, v) => e[p]?.includes(v);
  const set = (map, keys) => {
    for (const k of keys || []) if (k) map[k] = true;
  };
  const readMap = (p, map) =>
    set(
      a,
      e[p]?.map((v) => map[v]),
    );
  const matches = (key, regex, str = intro) => {
    if (regex.test(str)) b[key] = true;
  };
  const yearThresholds = (keys, year, prefix) => {
    if (year > 0 && year <= new Date().getFullYear())
      for (const y of keys) b[prefix + y] = year < y;
  };
  const placeProp = {
    characters: "P27",
    brands: "P17",
    food: "P495",
    movies: "P495",
    places: "P17",
    objects: "P495",
  }[c];
  if (placeProp)
    for (const q of e[placeProp] || []) {
      const key = COUNTRY_QID_TO_ATTR[q];
      if (!key) continue;
      a[key] = true;
      if (COUNTRY_TO_CONTINENT[key]) a[COUNTRY_TO_CONTINENT[key]] = true;
    }
  if (c === "places") {
    if (includes("P31", "Q515")) a.city = true;
    if (includes("P31", "Q6256")) a.sovereign_country = true;
    if (includes("P31", "Q23442")) a.island_place = true;
    readMap("P206", {
      Q97: "atlantic",
      Q98: "pacific",
      Q4918: "mediterranean",
      Q1239: "coastal_sea",
    });
    if (
      e.P206?.some((x) =>
        ["Q97", "Q98", "Q4918", "Q1239", "Q1247", "Q1693", "Q545"].includes(x),
      )
    )
      a.coastal_sea = true;
    matches(
      "coastal_sea",
      /\bcoastal|on the (?:north|south|east|west)?\s*coast\b|port city/,
    );
    matches(
      "capital_city",
      /\b(?:national capital|is the capital (?:city )?of|capital and largest city of)\b/,
    );
    matches("very_old_history", /ancient|medieval|century bc|th century ad/);
    matches("near_major_river", /banks? of (?:the )?.{0,30}river|on the river/);
    matches("volcanic", /volcanic|volcano/);
    matches(
      "popular_tourist_spot",
      /tourist (?:attraction|destination)|most visited|popular with tourists/,
    );
    matches(
      "human_made",
      /\b(?:constructed|built in|temple|palace|church|cathedral|monument)\b/,
    );
    matches("landmark", /\b(?:landmark|palace|temple|cathedral|monument)\b/);
    if (/\blandlocked\b/.test(d)) b.coastal_sea = false;
    if (/\b(?:located|situated|country|city|island)\b/.test(d))
      for (const region of [
        "europe",
        "asia",
        "africa",
        "north america",
        "south america",
        "oceania",
      ])
        matches(
          "origin_" + region.replace(" ", "_"),
          new RegExp("\\b" + region + "\\b"),
          d.slice(0, 240),
        );
  }
  if (c === "characters") {
    if (includes("P31", "Q5")) {
      a.human = true;
      a.fictional = false;
      a.human_species = true;
    }
    if (includes("P21", "Q44148")) a.male = true;
    if (includes("P21", "Q43445")) a.male = false;
    for (const q of e.P106 || []) set(a, occupation[q]);
    readMap("P1303", {
      Q6607: "plays_guitar",
      Q5994: "plays_keyboard",
      Q52954: "plays_keyboard",
      Q1343007: "plays_keyboard",
      Q8355: "violinist",
    });
    readMap("P641", {
      Q2736: "footballer",
      Q5372: "basketball",
      Q5375: "cricketer",
      Q847: "racket_sport",
      Q7291: "racket_sport",
      Q31920: "aquatic_sport",
      Q5369: "baseball",
      Q5386: "motor_racing",
      Q5367: "motor_racing",
    });
    if (a.footballer || a.cricketer || a.basketball || a.baseball)
      a.ball_sport = true;
    if (a.ball_sport || a.motor_racing || a.racket_sport || a.aquatic_sport)
      a.athlete = true;
    readMap("P413", {
      Q201330: "goalkeeper",
      Q193592: "midfield",
      Q336286: "defence",
    });
    readMap("P101", {
      Q413: "physics_research",
      Q18362: "physics_research",
      Q395: "mathematician",
      Q441: "life_science",
    });
    if (includes("P166", "Q38104")) a.nobel = true;
    if (includes("P166", "Q3775029") || includes("P166", "Q37049"))
      a.filmfare = true;
    if (includes("P136", "Q37073")) a.sings_pop = true;
    const birth = Number(
      d.match(/\((?:born )?(\d{4})(?:\s*[–—-]|\))/)?.[1] ||
        intro.match(
          /\((?:[^()]{0,45})?(?:born |[a-z]{3,9} \d{1,2},? |[a-z]{3,9} )(\d{4})(?:\s*[–—-]|\))/,
        )?.[1],
    );
    yearThresholds(
      [1900, 1950, 1970, 1980, 1990, 2000],
      birth,
      "birth_before_",
    );
    matches("historical", /\b(?:ancient|medieval)\b/, d);
    matches(
      "animated",
      /cartoon|animated series|animated television|animated film/,
    );
    matches("anime_character", /anime series|manga series/);
    matches("comic_character", /comic book|comic strip|comics published/);
    matches("superhero", /superhero/);
    matches("marvel", /marvel comics/);
    matches("dc", /dc comics/);
    matches(
      "video_game_character",
      /video game (?:series|franchise|character)|character in .{0,48} video game/,
    );
    matches(
      "book_character",
      /novels? (?:written )?by|literary character|children.s books/,
    );
    matches("film_industry_hindi", /bollywood|hindi cinema|hindi films/);
    matches("film_industry_tamil", /tamil cinema|tamil film/);
    matches(
      "head_of_state",
      /(?:president|king|queen|emperor) of (?:the )?[a-z]+/,
    );
    matches(
      "athlete",
      /\b(?:footballer|sprinter|cricketer|olympic athlete|basketball player|tennis player)\b/,
    );
    matches("writer", /\b(?:novelist|author|poet|playwright)\b/);
    matches(
      "musician",
      /\b(?:singer|composer|rapper|pianist|musician|guitarist)\b/,
    );
    matches("actor", /\b(?:actor|actress)\b/);
    matches("director", /\bfilm director\b/);
    matches(
      "scientist",
      /\b(?:physicist|scientist|chemist|biologist|astronomer)\b/,
    );
  }
  if (c === "movies") {
    readMap("P136", genre);
    readMap("P364", language);
    if (includes("P136", "Q859369")) a.genre_comedy = a.genre_drama = true;
    if (includes("P136", "Q860626")) a.genre_comedy = a.genre_romance = true;
    if (includes("P136", "Q1257444")) a.adaptation = true;
    if (e.P179?.length) a.franchise_sequel = true;
    if (includes("P31", "Q11424")) a.movie = true;
    if (includes("P31", "Q5398426")) a.tv_series = true;
    if (e.P155?.length) a.franchise_sequel = true;
    matches(
      "based_on_book",
      /based on (?:the |a )?.{0,32}(?:novel|book|fairy tale)/,
    );
    matches("genre_drama", /\bdrama\b/);
    matches("genre_comedy", /\bcomedy\b/);
    matches("genre_action_thriller", /\b(?:action|thriller)\b/);
    matches("animated", /\banimated\b/);
    matches("live_action", /\blive.action\b/);
    matches("musical_film", /\bmusical\b/);
    matches("genre_scifi_fantasy", /science fiction|sci.fi|fantasy/);
    matches("genre_romance", /romance|romantic/);
    matches("genre_horror", /horror/);
    matches("war_film", /\bwar film|world war (?:i|ii)\b/);
    matches(
      "franchise_sequel",
      /sequel to|installment in|part of the .{0,25} franchise/,
    );
    const year = Number(
      d.match(/^(\d{4})\b/)?.[1] ||
        intro.match(/(?:is|was) (?:a|an) (\d{4}) /)?.[1],
    );
    yearThresholds([1960, 1980, 1990, 2000, 2005, 2016], year, "debut_before_");
  }
  if (c === "brands") {
    readMap("P452", industry);
    readMap("P452", {
      Q126793: "retail",
      Q507443: "pharmaceuticals",
      Q862571: "oil_company",
    });
    const year = Number(
      text.match(
        /\b(?:founded|established|launched|incorporated|formed) (?:in |on )?(?:[a-z]+ \d{1,2},? )?(\d{4})\b/,
      )?.[1],
    );
    yearThresholds([1900, 1970, 1990], year, "founded_before_");
    if (year) b.released_after_2010 = year > 2010;
    matches(
      "tech_brand",
      /technology company|consumer electronics|computer (?:hardware|software)|semiconductor|digital services/,
    );
    matches(
      "food_brand",
      /food|beverage|restaurant|dairy|confectionery|coffeehouse/,
    );
    matches("apparel_brand", /fashion|clothing|apparel|footwear|sportswear/);
    matches(
      "automotive_brand",
      /automobile|automotive|car manufacturer|automaker|motor vehicle/,
    );
    matches("luxury_segment", /\bluxury\b/);
    matches("passenger_transport", /airline|flag carrier|public transport/);
    matches(
      "sells_online_digital",
      /e-commerce|online marketplace|online platform|online shopping|streaming service/,
    );
    matches(
      "media_entertainment_brand",
      /entertainment|film production|television network|media company/,
    );
  }
  if (c === "animals") {
    if (e.P141?.some((v) => ["Q278113", "Q11394", "Q219127"].includes(v)))
      a.endangered = true;
    matches("nocturnal", /nocturnal/);
    matches("wild_animal", /in the wild|wild animal|wild mammal|wild species/);
    matches(
      "carnivore",
      /carnivorous|feeds (?:mainly |primarily )?on (?:fish|insects|meat)/,
    );
    matches(
      "herbivore",
      /herbivorous|herbivore|feeds (?:mainly |primarily )?on (?:leaves|grass|plants)/,
    );
    matches("domestic_pet", /as (?:a )?pets?|companion animal/);
    matches(
      "farm_animal",
      /\blivestock|domesticated (?:animal|livestock)|raised for (?:meat|milk)/,
    );
    matches("has_tail", /long tail|short tail|bushy tail|prehensile tail/);
    matches("has_horns_antlers", /antlers|horns\b/);
    matches(
      "venomous_poisonous",
      /venomous snake|highly venomous|poisonous species/,
    );
    matches("stripes_spots", /stripes|spotted (?:coat|fur)|dark spots/);
    matches("forest_jungle", /rainforest|forests?|woodlands?|jungle/);
    matches(
      "lives_in_groups",
      /lives? in (?:groups|packs|herds)|social (?:mammal|animal)/,
    );
    matches("climbs_trees", /arboreal|climbs? trees/);
    matches("lives_cold_places", /\barctic\b|antarctic|polar regions/);
    matches("aquatic", /aquatic|marine|freshwater/);
  }
  if (c === "food") {
    readMap("P527", ingredients);
    readMap("P186", ingredients);
    if (a.contains_cheese) a.contains_dairy = true;
    matches(
      "contains_dairy",
      /\b(?:butter|cheese|yogurt|yoghurt|dairy)\b|(?<!coconut |almond |soy )\bmilk\b/,
    );
    matches("contains_cheese", /\bcheese\b/);
    matches("has_rice", /\brice\b/);
    matches("has_noodles_pasta", /noodles?|pasta/);
    matches("contains_meat", /\b(?:chicken|meat|beef|pork|lamb)\b/);
    matches("spicy", /\bspicy\b|chili peppers?/);
    matches("deep_fried", /deep.fried/);
    matches("sweet", /\bsweet\b|dessert|confectionery/);
    matches("savory", /savou?ry/);
    matches("beverage", /beverage|\bdrink\b/);
    matches("seafood_dish", /\bfish\b|seafood|shrimp|prawn/);
    matches("street_food", /street food/);
    matches("breakfast_food", /\bbreakfast/);
    matches("vegetarian_friendly", /\b(?:vegetarian|vegan)\b/);
    matches("eaten_cold", /served (?:cold|chilled)/);
    matches("cooked_hot", /served hot|served warm/);
    matches("fermented", /\bfermented\b/);
  }
  if (c === "objects") {
    readMap("P186", materials);
    matches("handheld", /hand.held|hand tool/);
    matches("wearable", /worn (?:by|on|over)|clothing|garment/);
    matches("wooden", /made of wood|wooden (?:body|handle)|made from wood/);
    matches(
      "musical_instrument",
      /musical instrument|brass instrument|wind instrument|percussion instrument|woodwind/,
    );
    matches(
      "measuring_tool",
      /used to measure|measurement of|measuring (?:device|instrument)/,
    );
    const z = Number(intro.match(/atomic number (?:of )?(\d+)\b/)?.[1]);
    if (z > 0 && z <= 118) {
      b.chemical_element = true;
      b.atomic_under_30 = z < 30;
      b.atomic_under_60 = z < 60;
      if (/nonmetal|non-metal|noble gas/.test(intro)) b.metallic = false;
      else if (/\bmetal\b/.test(intro)) b.metallic = true;
    }
  }
  if (c === "anything") {
    matches(
      "scientific_phenomenon",
      /in physics|in chemistry|physical phenomenon|quantum mechanics|in optics|in mathematics|fluid mechanics/,
    );
    matches(
      "psychological_effect",
      /cognitive bias|social psychology|psychological phenomenon/,
    );
    matches("table_game", /board game|card game|tabletop game/);
  }
  if (kinds[c]) {
    for (const parent of new Set([...(e.P31 || []), ...(e.P279 || [])])) {
      set(a, [kinds[c][parent]]);
      for (const grandparent of edges[parent]?.P279 || [])
        set(b, [kinds[c][grandparent]]);
    }
  }
  Object.assign(b, extractDistinctiveTraits(intro, c), readFacets(c, d));
  if (b.tamil_actor) {
    b.film_industry_tamil = true;
    delete b.tamil_actor;
  }
  for (const key in a) delete b[key];
  for (const p of relations[c] || []) {
    const ids = (e[p] || []).filter(
      (q) =>
        !((p === "P527" && ingredients[q]) || (p === "P186" && materials[q])) &&
        labels[q] &&
        labels[q].toLowerCase() !== label.toLowerCase(),
    );
    if (ids.length) links[p] = ids.slice(0, 5);
  }
  const direct = pack(a),
    interpreted = pack(b);
  if (!direct.length && !interpreted.length && !Object.keys(links).length)
    continue;
  all[id.slice(1)] = [direct, interpreted, links];
  const counts = (sizes[c] ??= [0, 0, 0, 0]);
  counts[0]++;
  counts[1] += direct.length;
  counts[2] += interpreted.length;
  counts[3] += Object.values(links).flat().length;
}
const used = new Set(
  Object.values(all).flatMap((v) => Object.values(v[2]).flat()),
);
for (const q in labels) if (!used.has(q)) delete labels[q];
console.log(sizes);
writeFileSync(
  db("facets"),
  gzipSync(JSON.stringify({ labels, all }), { level: 9 }),
);
