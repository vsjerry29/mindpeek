const UNCONDITIONAL_BANNED_TERMS = [
  "production",
  "productions",
  "entity",
  "entities",
  "secret",
  "secrets",
  "primarily",
  "predominantly",
  "originate",
  "originated",
  "originates",
  "originating",
  "possess",
  "possesses",
  "possessing",
  "protagonist",
  "protagonists",
  "attribute",
  "attributes",
  "characteristic",
  "characteristics",
  "utilise",
  "utilised",
  "utilises",
  "utilising",
  "utilize",
  "utilized",
  "utilizes",
  "utilizing",
  "associated",
  "depicted",
  "portrayed",
  "pertaining",
  "comprises",
  "comprise",
  "sovereign",
  "contemporary",
  "fictitious",
  "narrative",
  "non-physical",
  "artifacts",
  "artifact",
  "subsequently",
  "domesticated",
  "culinary",
  "supernatural attributes",
];

const CONTEXTUAL_FORMAL_PATTERNS = [
  { name: "work_noun", regex: /\b(this|the|that|creative|famous)\s+work\b/gi },
  { name: "your_secret", regex: /\byour\s+secret\b/gi },
  { name: "rather_than", regex: /\brather\s+than\b/gi },
];

const DIRECT_EXACT_REWRITES = new Map([
  ["is the production primarily from india?", "Is it from India?"],
  ["did it originate in india?", "Is it from India?"],
  ["did this character originate in a comic book, manga, or graphic novel?", "Is your character from comics or manga?"],
  ["is this person primarily known as an actor or filmmaker?", "Is your character an actor or director?"],
  ["is this person primarily known as an athlete?", "Is your character an athlete?"],
  ["is this person primarily known as a musician or singer?", "Is your character a musician?"],
  ["is this person known mainly for science, math, or engineering?", "Is your character a scientist?"],
  ["is this person known primarily as a political or historical leader?", "Is your character a political leader?"],
  ["is it a television or streaming series rather than a feature film?", "Is it a TV or streaming show?"],
  ["is it a feature film or movie?", "Is it a movie?"],
  ["is it animated rather than live-action?", "Is it animated?"],
  ["was it released in 2010 or later?", "Did it come out after 2010?"],
  ["was it released before 1995?", "Did it come out before 1995?"],
  ["does the plot revolve around crime, gangsters, or underworld drama?", "Is it a crime or gangster movie?"],
  ["does it center on science fiction, space, time travel, or fantasy?", "Is it sci-fi or fantasy?"],
  ["is it primarily an action, thriller, or suspense story?", "Is it an action or thriller movie?"],
  ["is it set primarily in a realistic contemporary city or neighborhood?", "Is it set in a real city?"],
  ["is it part of a major franchise or cinematic series?", "Is it part of a big series?"],
  ["is the entity from india?", "Is it from India?"],
  ["is the work associated with japanese origins?", "Is it from Japan?"],
  ["is your secret primarily utilised indoors?", "Is it mostly used indoors?"],
]);

const SUBJECT_SWAP_PAIRS = [
  [/\b(?:does|did)\s+(?:the|this|that)\s+entity\s+possess(?:es)?\b/gi, "Does it have"],
  [/\b(?:is|does|did|was|can|could)\s+(?:the|this|that)\s+entity\b/gi, (m) => `${m.split(/\s+/)[0]} it`],
  [/\b(?:is|does|did|was|can|could)\s+(?:the|this|that)\s+production\b/gi, (m) => `${m.split(/\s+/)[0]} it`],
  [/\b(?:is|does|did|was|can|could)\s+(?:the|this|that|your)\s+secret\b/gi, (m) => `${m.split(/\s+/)[0]} it`],
  [/\b(?:is|does|did|was|can|could)\s+(?:the|this|that)\s+work\b/gi, (m) => `${m.split(/\s+/)[0]} it`],
  [/\bthis\s+person\s+or\s+character\b/gi, "your character"],
  [/\bthis\s+person\b/gi, "your character"],
];

const SIMPLE_PHRASE_REPLACEMENTS = [
  [/\bprimarily\s+associated\s+with\b/gi, "from"],
  [/\bassociated\s+with\s+([a-z]+)\s+origins\b/gi, "from $1"],
  [/\bassociated\s+with\b/gi, "linked to"],
  [/\boriginate(?:d|s)?\s+(?:in|from)\b/gi, "come from"],
  [/\bpossess(?:es)?\b/gi, "have"],
  [/\butilis(?:e|ed|es|ing)|utiliz(?:e|ed|es|ing)\b/gi, "used"],
  [/\bprimarily\s+known\s+as\b/gi, "a"],
  [/\bprimarily\b|\bpredominantly\b/gi, "mostly"],
  [/\bprotagonist\b/gi, "main character"],
  [/\b(?:characteristics|attributes)\b/gi, "traits"],
  [/\b(?:characteristic|attribute)\b/gi, "trait"],
  [/\bsovereign\s+country\s+or\s+entire\s+nation\b/gi, "country"],
  [/\bsovereign\s+country\b/gi, "country"],
  [/\btelevision\b/gi, "TV"],
  [/\bfictitious\b/gi, "fictional"],
  [/\bcontemporary\b/gi, "modern"],
  [/\bdepicted\b|\bportrayed\b/gi, "shown"],
  [/\bunder\s+its\s+own\s+power\b/gi, ""],
  [/\brather\s+than\s+[a-z\s-]+$/i, ""],
];

export function countQuestionWords(text = "") {
  const cleaned = String(text || "")
    .trim()
    .replace(/[?!.,;:()"]/g, " ")
    .trim();
  if (!cleaned) return 0;
  return cleaned.split(/\s+/).filter(Boolean).length;
}

export function findBannedLanguageTerms(text = "") {
  const lower = String(text || "").toLowerCase();
  const matches = [];

  for (const term of UNCONDITIONAL_BANNED_TERMS) {
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (new RegExp(`\\b${escaped}\\b`, "i").test(lower)) {
      matches.push(term);
    }
  }

  for (const rule of CONTEXTUAL_FORMAL_PATTERNS) {
    if (rule.regex.test(lower)) {
      matches.push(rule.name);
    }
    rule.regex.lastIndex = 0;
  }

  return [...new Set(matches)];
}

function polishQuestionGrammar(text, category = "anything") {
  let out = String(text || "").trim().replace(/\s+/g, " ");
  if (!out) return "";

  out = out.replace(/^(alright|okay|ok|sure|well|hmm)[,:\s]+/i, "");
  out = out.replace(/^question\s*\d*[:.\-\s]+/i, "");

  if (category === "characters" && /\bdoes\s+it\b/i.test(out) === false) {
    out = out.replace(/\bthis character\b/gi, "your character");
  }

  out = out
    .replace(/\bfrom\s+is\s+it\b/gi, "Is it")
    .replace(/\bis\s+it\s+come\s+from\b/gi, "Does it come from")
    .replace(/\bdoes\s+it\s+from\b/gi, "Is it from")
    .replace(/\bis\s+it\s+a\s+an\b/gi, "Is it an")
    .replace(/\bis\s+it\s+a\s+([aeiou])/gi, (_, ch) => `Is it an ${ch}`)
    .replace(/\s+,/g, ",")
    .replace(/\s+\?/g, "?")
    .replace(/\s{2,}/g, " ")
    .trim();

  out = out.replace(/[.!;:,]+$/g, "").trim();
  if (!out.endsWith("?")) {
    out = `${out}?`;
  }
  return out.charAt(0).toUpperCase() + out.slice(1);
}

export function simplifyQuestionText(rawQuestion, options = {}) {
  const category = options.category || "anything";
  let text = String(rawQuestion || "").trim().replace(/\s+/g, " ");
  if (!text) return "";

  const normalizedKey = polishQuestionGrammar(text, category).toLowerCase();
  if (DIRECT_EXACT_REWRITES.has(normalizedKey)) {
    return DIRECT_EXACT_REWRITES.get(normalizedKey);
  }

  for (const [pattern, replacement] of SUBJECT_SWAP_PAIRS) {
    text = text.replace(pattern, replacement);
  }

  for (const [pattern, replacement] of SIMPLE_PHRASE_REPLACEMENTS) {
    text = text.replace(pattern, replacement);
  }

  return polishQuestionGrammar(text, category);
}

export function validateSimpleQuestion(questionText, options = {}) {
  const maxWords = Number(options.maxWords ?? 13);
  const preferredMaxWords = Number(options.preferredMaxWords ?? 10);
  const preferredMinWords = Number(options.preferredMinWords ?? 4);
  const autoSimplify = options.autoSimplify !== false;

  const original = String(questionText || "").trim().replace(/\s+/g, " ");
  const candidate = autoSimplify
    ? simplifyQuestionText(original, options)
    : polishQuestionGrammar(original, options.category);

  const issues = [];
  if (!candidate || candidate.length < 6) {
    issues.push("Question is empty or too short");
  }

  if ((candidate.match(/\?/g) || []).length > 1) {
    issues.push("Question combines multiple questions");
  }

  if (/;/.test(candidate)) {
    issues.push("Question uses complex semicolon clause");
  }

  const bannedMatches = findBannedLanguageTerms(candidate);
  if (bannedMatches.length > 0) {
    issues.push(`Contains formal or robotic wording: ${bannedMatches.join(", ")}`);
  }

  const wordCount = countQuestionWords(candidate);
  if (wordCount < 3) {
    issues.push("Question has too few words to be clear");
  } else if (wordCount > maxWords) {
    issues.push(`Question too long (${wordCount} words; keep it concise)`);
  }

  let simplicityScore = 1.0;
  if (wordCount > preferredMaxWords) {
    simplicityScore -= Math.min(0.28, (wordCount - preferredMaxWords) * 0.07);
  }
  if (wordCount < preferredMinWords) {
    simplicityScore -= 0.08;
  }
  if (bannedMatches.length > 0) {
    simplicityScore -= 0.45;
  }
  if (issues.length > 0) {
    simplicityScore -= Math.min(0.4, issues.length * 0.15);
  }
  simplicityScore = Number(Math.max(0.1, Math.min(1, simplicityScore)).toFixed(3));

  return {
    valid: issues.length === 0 && bannedMatches.length === 0,
    original,
    simplified: candidate,
    changed: candidate.toLowerCase() !== original.toLowerCase(),
    wordCount,
    bannedMatches,
    issues,
    simplicityScore,
  };
}

export function formatDynamicAttributeQuestion(attribute, category = "anything") {
  const raw = String(attribute || "")
    .trim()
    .replace(/^is_/, "")
    .replace(/_/g, " ");
  if (!raw) return "Does it have that trait?";

  if (raw.startsWith("origin ")) {
    const place = raw.slice("origin ".length);
    return `Is it from ${titleCaseSimple(place)}?`;
  }
  if (raw.startsWith("language ")) {
    const lang = raw.slice("language ".length);
    return category === "movies"
      ? `Is it a ${titleCaseSimple(lang)} movie?`
      : `Is it in ${titleCaseSimple(lang)}?`;
  }
  if (raw.startsWith("set in ")) {
    const place = raw.slice("set in ".length);
    return `Is the story set in ${titleCaseSimple(place)}?`;
  }
  if (raw.startsWith("filmed in ")) {
    const place = raw.slice("filmed in ".length);
    return `Was it filmed in ${titleCaseSimple(place)}?`;
  }

  const guessText = category === "characters" ? `Is your character ${raw}?` : `Is it ${raw}?`;
  return simplifyQuestionText(guessText, { category });
}

function titleCaseSimple(text) {
  return String(text || "")
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

const CANONICAL_INTENT_RULES = [
  ["origin_north_america", /\b(north america|north american)\b/i],
  ["origin_us", /\b(united states|u\.s\.a?\.?|america|american)\b/i],
  ["origin_canada", /\b(canada|canadian)\b/i],
  ["origin_europe", /\b(europe|european)\b/i],
  ["origin_uk", /\b(united kingdom|u\.k\.?|britain|british|england|englishman|englishwoman)\b/i],
  ["origin_france", /\b(france|french)\b/i],
  ["origin_germany", /\b(germany|german)\b/i],
  ["origin_italy", /\b(italy|italian)\b/i],
  ["origin_spain", /\b(spain|spanish)\b/i],
  ["origin_nordic", /\b(nordic|scandinavia|scandinavian)\b/i],
  ["origin_denmark", /\b(denmark|danish|dane)\b/i],
  ["origin_sweden", /\b(sweden|swedish|swede)\b/i],
  ["origin_norway", /\b(norway|norwegian)\b/i],
  ["origin_oceania", /\b(australia|australian|new zealand|oceania)\b/i],
  ["origin_china", /\b(china|chinese)\b(?!.*language)/i],
  ["origin_asia", /\b(asia|asian)\b(?!.*south india|.*east asia)/i],
  ["origin_south_india", /\b(south india|south indian)\b/i],
  ["origin_india", /\b(india|indian)\b(?!.*south india)/i],
  ["origin_east_asia", /\b(east asia|east asian)\b/i],
  ["origin_japan", /\b(japan|japanese)\b(?!.*language)/i],
  ["origin_korea", /\b(south korea|korean)\b(?!.*language)/i],
  ["origin_sri_lanka", /\b(sri lanka|sri lankan)\b/i],
  ["origin_singapore", /\b(singapore|singaporean)\b/i],
  ["origin_south_america", /\b(south america|south american|latin america)\b/i],
  ["origin_africa", /\b(africa|african)\b/i],
  ["argentine", /\b(argentina|argentine|argentinian)\b/i],
  ["portuguese", /\b(portugal|portuguese)\b/i],
  ["language_tamil", /\btamil\b/i],
  ["language_hindi", /\bhindi\b/i],
  ["language_english", /\bin english\b|\benglish language\b/i],
  ["language_japanese", /\bin japanese\b|\bjapanese language\b/i],
  ["language_korean", /\bin korean\b|\bkorean language\b/i],
  ["human", /\breal person\b|\breal life person\b|\breal-life person\b/i],
  ["human_species", /\bhuman being\b|\bis (?:your character|this character|he|she|it) human\b/i],
  ["fictional", /\bfictional\b/i],
  ["alive", /\bstill alive\b|\bcurrently alive\b|\bliving today\b/i],
  ["male", /\bis (?:your character |this person |it |he |she )?(?:a )?male\b|\ba man\b/i],
  ["athlete", /\bathlete\b|\bsports\b/i],
  ["footballer", /\bfootball\b|\bsoccer\b/i],
  ["cricketer", /\bcricket\b/i],
  ["actor", /(?<!played by a real )\b(?:actor|actress)\b|\bacting\b/i],
  ["director", /\bdirector\b|\bfilmmaker\b/i],
  ["musician", /\bmusician\b|\bsinger\b/i],
  ["scientist", /\bscientist\b|\bscience\b(?! fiction)/i],
  ["politician", /\bpolitician\b|\bpolitical leader\b/i],
  ["writer", /\bwriter\b|\bauthor\b/i],
  ["superhero", /\bsuperhero\b/i],
  ["villain_antagonist", /\bvillain\b|\bbad guy\b|\bantagonist\b/i],
  ["hero_protagonist", /\bhero\b(?!.*superhero)/i],
  ["criminal_role", /\bcommits? crimes\b|\bcriminal\b|\bhitman\b|\bassassin\b|\bgangster\b|\bbreaks? laws\b/i],
  ["supernatural_powers", /\bsuperpowers\b|\bmagic powers\b|\bmagical\b/i],
  ["live_action", /\blive-action\b|\blive action\b|\bplayed by a real actor\b/i],
  ["video_game_character", /\bvideo game\b/i],
  ["book_character", /\bfrom a book\b|\bnovel\b/i],
  ["comic_character", /\bcomics?\b|\bmanga\b/i],
  ["tv_series", /\btv show\b|\btelevision\b|\bstreaming show\b|\btv series\b/i],
  ["movie", /\bis it a movie\b|\bmainly from movies\b|\bfeature film\b/i],
  ["animated", /\bcartoon\b|\banime\b|\banimated (?:character|film|movie|show|series|feature)\b|\bis (?:it|he|she|your character|this) (?:an )?animated\b/i],
  ["mammal", /\bmammal\b/i],
  ["bird", /\bbird\b/i],
  ["reptile", /\breptile\b/i],
  ["amphibian", /\bamphibian\b/i],
  ["herbivore", /\beat plants\b|\bherbivore\b/i],
  ["carnivore", /\beat meat\b|\bcarnivore\b/i],
  ["domestic_pet", /\bpet or farm\b|\bdomesticated\b|\bkept as a pet\b/i],
  ["nocturnal", /\bactive at night\b|\bnocturnal\b/i],
  ["has_horns_antlers", /\bhorns or antlers\b|\bhas horns\b/i],
  ["distinctive_nose_snout", /\bspecial nose\b|\blong or special nose\b|\bsnout\b/i],
  ["lays_eggs", /\blay eggs?\b/i],
  ["venomous_poisonous", /\bvenomous\b|\bpoisonous\b/i],
  ["stripes_spots", /\bstripes or spots\b|\bstriped\b|\bspotted\b/i],
  ["can_fly", /\bcan it fly\b/i],
  ["electronic", /\belectricity\b|\belectronic\b|\bbattery\b/i],
  ["wooden", /\bmade of wood\b|\bwooden\b/i],
  ["sharp_blade", /\bsharp edge\b|\bsharp blade\b|\bsharp point\b/i],
  ["writing_reading", /\bwrite or read\b/i],
  ["keeps_time", /\bkeep or measure time\b|\bmeasure time\b/i],
  ["optical_lens", /\bglass lenses\b|\boptical lens\b/i],
  ["measuring_tool", /\bmeasure weight\b|\bmeasuring\b|\bmeasure size\b/i],
  ["construction_tool", /\bbuilders or mechanics\b|\bbuilders or workers\b|\bconstruction tool\b/i],
  ["kitchen_item", /\bused in a kitchen\b|\bkitchen\b/i],
  ["uses_string_or_cord", /\bstring or rope\b|\bstring or cord\b/i],
  ["ancient_pre1900", /\bbefore 1900\b|\bancient\b/i],
  ["capital_city", /\bcapital city\b/i],
  ["religious_site", /\btemple, church\b|\bholy site\b/i],
  ["spicy", /\btaste spicy\b|\bspicy\b/i],
  ["has_rice", /\bwith rice\b/i],
  ["has_noodles_pasta", /\bnoodles or pasta\b/i],
  ["sweet", /\btaste sweet\b|\bsweet dish\b/i],
  ["beverage", /\ba drink\b|\bbeverage\b/i],
  ["scientific_phenomenon", /\bscientific law\b|\bnatural effect\b|\bphysics\b/i],
  ["psychological_effect", /\bhuman mind works\b|\bpsychological\b/i],
];

const SUBJECT_NOISE_RE =
  /^(?:is|are|was|were|does|do|did|can|could|would|has|have)\s+(?:it|this|that|he|she|they|your character|this character|this person|the character|the person|the movie|the show|the animal|the object|the place|the brand|the food)\s+/i;

/**
 * Extracts all canonical trait intents referenced by a free-form question so compound
 * phrasings like "Is he a British actor?" catch redundancy or contradiction with origin_uk/actor.
 */
export function extractQuestionTraitDependencies(questionText = "") {
  const clean = String(questionText || "").trim();
  const deps = [];
  for (const [canonKey, pattern] of CANONICAL_INTENT_RULES) {
    if (pattern.test(clean)) {
      deps.push(canonKey);
    }
  }
  return [...new Set(deps)];
}

/**
 * Returns a single canonical semantic question identity string regardless of pronoun
 * or framing variations ("Is he from Europe?" vs "Is it from Europe?").
 */
export function getCanonicalQuestionIntent(questionText = "", attributeHint = null) {
  const deps = extractQuestionTraitDependencies(questionText);
  if (deps.length === 1) {
    return deps[0];
  }
  if (deps.length > 1) {
    // Stable composite signature
    return deps.sort().join("+");
  }

  if (attributeHint && !/^dyn_\d+/.test(attributeHint)) {
    return String(attributeHint).trim().toLowerCase();
  }

  let predicate = String(questionText || "")
    .toLowerCase()
    .replace(/[?!.,'"]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  predicate = predicate.replace(SUBJECT_NOISE_RE, "");
  predicate = predicate
    .replace(/\b(he|she|they|it|him|her|his|their|them|a|an|the)\b/g, " ")
    .replace(/\s+/g, "_")
    .replace(/^_+|_+$/g, "");

  return predicate || "unknown_intent";
}
