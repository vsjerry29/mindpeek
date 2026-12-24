// Grammar for Wikidata relations, shared by ingestion, play, and retrieval.
// Object IDs and names come from the graph, including for entities absent from the catalog.
const QUESTION_RELATIONS = {
  P106: { characters: "Is your character known as {value}?" },
  P1441: { characters: "Does your character appear in {value}?" },
  P108: { characters: "Has your character worked for {value}?" },
  P54: { characters: "Has your character played for {value}?" },
  P57: { movies: "Was it directed by {value}?" },
  P161: { movies: "Does {value} appear in it?" },
  P179: { movies: "Is it part of {value}?" },
  P136: { movies: "Is its genre {value}?" },
  P840: { movies: "Does the story take place in {value}?" },
  P186: { objects: "Is it made of {value}?" },
  P176: { objects: "Is it made by {value}?" },
  P61: { objects: "Was it discovered by {value}?" },
  P17: { places: "Is it in {value}?" },
  P131: { places: "Is it in {value}?" },
  P452: { brands: "Does it work in {value}?" },
  P749: { brands: "Is it owned by {value}?" },
  P527: { food: "Does it contain {value}?" },
  P171: { animals: "Does it belong to the {value} group?" },
  P183: { animals: "Is it native only to {value}?" },
};

const ITEM_ID = /^Q[1-9]\d*$/;

export function graphQuestionKey(property, value) {
  return `wd_${property.toLowerCase()}_${value.toLowerCase()}`;
}

export function readGraphQuestionKey(key, category) {
  const match = /^wd_(p\d+)_(q[1-9]\d*)$/i.exec(key);
  if (!match) return null;
  const property = match[1].toUpperCase();
  const value = match[2].toUpperCase();
  const templates = QUESTION_RELATIONS[property];
  return templates && (category === "anything" || templates[category]) ? { property, value } : null;
}

export function wikidataRelations(claims, category) {
  const relations = {};
  for (const property of Object.keys(QUESTION_RELATIONS)) {
    if (category !== "anything" && !QUESTION_RELATIONS[property][category]) continue;
    const values = (claims[property] || [])
      .filter(statement => statement.rank !== "deprecated")
      .map(statement => statement.mainsnak?.datavalue?.value?.id)
      .filter(value => ITEM_ID.test(value));
    if (values.length) relations[property] = [...new Set(values)].slice(0, 24);
  }
  return relations;
}

export function relationAttributes(relations = {}) {
  return Object.fromEntries(Object.entries(relations).flatMap(([property, values]) =>
    values.map(value => [graphQuestionKey(property, value), true])
  ));
}

export function relationQuestion(category, property, valueLabel) {
  const label = String(valueLabel || "").trim();
  if (!label || label.length > 55 || ITEM_ID.test(label) || /[\r\n<>?]/.test(label)) return null;
  const templates = QUESTION_RELATIONS[property];
  const template = category === "anything" && templates ? Object.values(templates)[0] : templates?.[category];
  return template?.replace("{value}", label) || null;
}

export function matchesRelationQuestion(attribute, category, question) {
  const relation = readGraphQuestionKey(attribute, category);
  if (!relation) return false;
  const templates = QUESTION_RELATIONS[relation.property];
  const alternatives = category === "anything" ? Object.values(templates) : [templates[category]];
  return alternatives.some(template => {
    const [before, after] = template.toLowerCase().split("{value}");
    const text = question.trim().toLowerCase();
    return text.startsWith(before) && text.endsWith(after) && text.length > before.length + after.length;
  });
}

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

export const LANGUAGE_QID_MAP = {
  Q1860: "language_english",
  Q5885: "language_tamil",
  Q1568: "language_hindi",
  Q5287: "language_japanese",
  Q9176: "language_korean",
};

export const OCCUPATION_QID_MAP = {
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
  Q4964182: ["philosopher"],
};

export const GENRE_QID_MAP = {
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
  Q93204: "documentary_format",
};

// Use only named, positive, direct observations to construct a bounded
// graph query. No player or provider strings are interpolated into SPARQL.
export function directGraphFilters(category, known = {}) {
  const filters = [];
  function add(property, value) {
    if (value) filters.push({property, value});
  }
  const first = map => Object.entries(map).find(([, key]) => known[key] === "YES")?.[0];
  const country = first(Object.fromEntries(Object.entries(COUNTRY_QID_TO_ATTR)
    .filter(([, attr]) => !["origin_nordic", "origin_africa", "origin_oceania"].includes(attr))));
  if (category === "characters" && known.human === "YES") {
    const job = Object.entries(OCCUPATION_QID_MAP).find(([, keys]) =>
      keys[0] !== "athlete" && known[keys[0]] === "YES");
    if (!country || !job) return [];
    add("P106", job[0]);
    add("P27", country);
    add("P31", "Q5");
    if (known.male === "YES") add("P21", "Q6581097");
  } else if (category === "movies") {
    const lang = first(LANGUAGE_QID_MAP);
    const genre = first(GENRE_QID_MAP);
    if (!lang || !genre || (known.movie !== "YES" && known.tv_series !== "YES")) return [];
    add("P136", genre);
    add("P364", lang);
    add("P31", known.movie === "YES" ? "Q11424" : "Q5398426");
    add("P495", country);
  } else if (category === "places" && country && known.city === "YES") {
    add("P17", country);
    add("P31", "Q515");
  }
  return filters;
}
