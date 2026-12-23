import { scoreEntityEvidence } from "../engine/probability.js";
import { normalizeKey } from "./normalizer.js";

const META_NOISE_LABEL_RE =
  /\b(filmography|discography|bibliography|videography|list of|trial of|timeline of|episode list|characters in|cast of|soundtrack album|category:|wikipedia:|template:|disambiguation|rivalry|feud|derby|scandal|controversy|early life of|career of|personal life of|awards and nominations)\b|^\d{4}\s+in\s+(?:film|cinema|television|music|sports|literature|video games|comics|science)\b/i;

const META_NOISE_DESC_RE =
  /\b(wikimedia (disambiguation|list|category|template)|filmography|discography|list article|criminal trial|legal trial|court case|sporting rivalry|athletic rivalry|carved wooden decoration|ship's bow|metaphor)\b/i;

const CHARACTER_COMPATIBLE_P31 = new Set([
  "Q5", // human
  "Q95074", // fictional character
  "Q15632617", // fictional human
  "Q15773317", // television character
  "Q15773347", // film character
  "Q3658341", // literary character
  "Q1114461", // comics character
  "Q80447738", // anime/manga character
  "Q178885", // deity
  "Q4271324", // mythical character
  "Q21070568", // human who may be fictional
  "Q14897293", // fictional entity
]);

const NON_CHARACTER_P31 = new Set([
  "Q11424", // film
  "Q5398426", // TV series
  "Q1656682", // event
  "Q1190554", // occurrence
  "Q4830453", // business
  "Q515", // city
  "Q6256", // country
  "Q7725634", // literary work
  "Q571", // book
  "Q482994", // album
  "Q7366", // song
  "Q7889", // video game
  "Q13442814", // scholarly article
  "Q4167410", // disambiguation
  "Q13406463", // list article
  "Q215380", // musical group
]);

const PLACE_COMPATIBLE_P31 = new Set([
  "Q6256", // country
  "Q515", // city
  "Q486972", // human settlement
  "Q2221906", // geographic location
  "Q23442", // island
  "Q33837", // archipelago
  "Q23397", // lake
  "Q4022", // river
  "Q8502", // mountain
  "Q41176", // building
  "Q4989906", // monument
  "Q811979", // architectural structure
  "Q570116", // tourist attraction
  "Q46169", // national park
  "Q3957", // town
  "Q532", // village
  "Q82794", // geographic region
]);

const MOVIE_COMPATIBLE_P31 = new Set([
  "Q11424", // film
  "Q5398426", // TV series
  "Q24856", // film series
  "Q202866", // animated film
  "Q581714", // animated series
  "Q1259759", // miniseries
  "Q1107", // anime
  "Q21191270", // television film
  "Q506240", // television special
]);

const ANIMAL_COMPATIBLE_P31 = new Set([
  "Q16521", // taxon
  "Q729", // animal
  "Q55983715", // organisms known by a common name
  "Q23038290", // fossil taxon
]);

const BRAND_COMPATIBLE_P31 = new Set([
  "Q4830453", // business
  "Q43229", // organization
  "Q167270", // trademark
  "Q431289", // brand
  "Q6881511", // enterprise
  "Q783794", // company
  "Q891723", // public company
]);

const FOOD_COMPATIBLE_P31 = new Set([
  "Q2095", // food
  "Q746549", // dish
  "Q19861951", // type of food or dish
  "Q40050", // drink
  "Q7802", // bread
  "Q13276", // cake
  "Q477248", // pastry
  "Q10943", // cheese
  "Q3314483", // fruit
]);

const NON_OBJECT_P31 = new Set([
  "Q5", // human
  "Q11424", // film
  "Q5398426", // TV series
  "Q6256", // country
  "Q515", // city
  "Q4830453", // business
  "Q783794", // company
  "Q482994", // album
  "Q7366", // song
  "Q16521", // taxon
]);

export function isNonEntityNoise(entity) {
  const label = String(entity?.label || "").trim();
  const summary = String(entity?.metadata?.summary || "").trim();
  if (!label || /[\p{Cc}\uFFFD]/u.test(label)) return true;
  if (META_NOISE_LABEL_RE.test(label)) return true;
  if (META_NOISE_DESC_RE.test(summary)) return true;
  return false;
}

export function validateEntityForCategory(entity, category = "anything") {
  if (!entity || isNonEntityNoise(entity)) {
    return { valid: false, reason: "meta_or_noise_entity" };
  }

  const cat = category || "anything";
  const label = String(entity.label || "").toLowerCase();
  const summary = String(entity.metadata?.summary ?? entity.summary ?? "").toLowerCase();
  const p31 = new Set(entity.metadata?.wikidataInstanceIds || entity.wikidataInstanceIds || []);
  const attrs = entity.attributes || {};
  const types = new Set(entity.types || []);

  if (p31.has("Q4167410") || p31.has("Q13406463") || p31.has("Q11266439") || p31.has("Q13442814")) {
    return { valid: false, reason: "wikimedia_meta_or_disambiguation" };
  }

  if (cat === "characters") {
    for (const badId of NON_CHARACTER_P31) {
      if (p31.has(badId)) {
        return { valid: false, reason: `non_character_instance_${badId}` };
      }
    }
    if (
      p31.size > 0 &&
      ![...p31].some((id) => CHARACTER_COMPATIBLE_P31.has(id)) &&
      attrs.human !== true &&
      attrs.fictional !== true
    ) {
      return { valid: false, reason: "unverified_character_p31" };
    }
    const hasCharacterCue = /\b(actor|actress|singer|musician|player|athlete|politician|president|prime minister|chancellor|monarch|king|queen|emperor|scientist|physicist|chemist|mathematician|inventor|character|protagonist|antagonist|hero|villain|lawyer|attorney|detective|director|filmmaker|animator|author|writer|artist|painter|composer|born \d{4}|fictional|superhero|manga|anime)\b/.test(
      summary
    );
    const hasNonCharDesc =
      /\b(?:\d{4}\s+)?(?:[a-z-]+\s+){0,4}(film|movie|television series|tv series|animated film|anime series|soundtrack album|studio album|court case|legal trial|video game|musical group|rock band|fashion brand|restaurant chain|sovereign country|rivalry|ornament|decoration|term used|phrase|idiom|metaphor)\b/.test(
        summary
      ) ||
      /\b(is|was)\s+an?\s+(?:[a-z0-9-]+\s+){0,3}(album|song|company|city|country|novel|brand|town|village|carving|ornament|concept|rivalry|position|title)\b/.test(
        summary
      );
    if (
      attrs.human !== true &&
      attrs.fictional !== true &&
      (!hasCharacterCue || hasNonCharDesc)
    ) {
      return { valid: false, reason: "summary_describes_non_character" };
    }
    return { valid: true };
  }

  if (cat === "animals") {
    if (p31.has("Q5") || p31.has("Q11424") || p31.has("Q4830453")) {
      return { valid: false, reason: "non_animal_instance" };
    }
    if (
      p31.size > 0 &&
      ![...p31].some((id) => ANIMAL_COMPATIBLE_P31.has(id)) &&
      attrs.animal !== true &&
      !types.has("animal")
    ) {
      return { valid: false, reason: "unverified_animal_p31" };
    }
    if (/\b(film|movie|album|band|company|automotive|person|actor)\b/.test(summary) && !/\b(species|mammal|bird|reptile|amphibian|fish|animal|creature|insect|parrot|antelope|predator)\b/.test(summary)) {
      return { valid: false, reason: "summary_describes_non_animal" };
    }
    return { valid: true };
  }

  if (cat === "objects") {
    for (const badId of NON_OBJECT_P31) {
      if (p31.has(badId)) {
        return { valid: false, reason: `non_object_instance_${badId}` };
      }
    }
    if (attrs.human === true || attrs.fictional === true || attrs.animal === true) {
      return { valid: false, reason: "living_or_character_not_object" };
    }
    if (/\b(born \d{4}|politician|actor|actress|\d{4} film|television series|municipality|sovereign country)\b/.test(summary)) {
      return { valid: false, reason: "summary_describes_non_object" };
    }
    return { valid: true };
  }

  if (cat === "places") {
    if (p31.has("Q5") || p31.has("Q11424") || p31.has("Q482994")) {
      return { valid: false, reason: "non_place_instance" };
    }
    if (
      p31.size > 0 &&
      ![...p31].some((id) => PLACE_COMPATIBLE_P31.has(id)) &&
      !types.has("place")
    ) {
      // Allow geographical summary fallback when Wikidata P31 uses niche sub-region QID
      if (!/\b(country|city|town|village|island|archipelago|lake|river|mountain|landmark|monument|region|valley|canyon|peninsula|territory|municipality|fortress|citadel)\b/.test(summary)) {
        return { valid: false, reason: "unverified_place_p31" };
      }
    }
    return { valid: true };
  }

  if (cat === "movies") {
    if (p31.has("Q5") || p31.has("Q515") || p31.has("Q6256") || p31.has("Q16521")) {
      return { valid: false, reason: "non_screen_work_instance" };
    }
    if (
      p31.size > 0 &&
      ![...p31].some((id) => MOVIE_COMPATIBLE_P31.has(id)) &&
      attrs.movie !== true &&
      attrs.tv_series !== true
    ) {
      if (!/\b(film|movie|television|tv series|miniseries|animated|anime|sitcom|drama series)\b/.test(summary)) {
        return { valid: false, reason: "unverified_movie_or_show" };
      }
    }
    if (/\bsoundtrack\b|\bvideo game\b|\bnovel by\b/.test(summary) && !/\b(film|movie|television|series)\b/.test(summary)) {
      return { valid: false, reason: "non_screen_adaptation" };
    }
    return { valid: true };
  }

  if (cat === "brands") {
    if (p31.has("Q5") || p31.has("Q11424") || p31.has("Q16521")) {
      return { valid: false, reason: "non_brand_instance" };
    }
    if (
      p31.size > 0 &&
      ![...p31].some((id) => BRAND_COMPATIBLE_P31.has(id)) &&
      !types.has("organization")
    ) {
      if (!/\b(company|brand|manufacturer|corporation|retailer|watchmaker|fashion|apparel|software|automaker|airline|restaurant)\b/.test(summary)) {
        return { valid: false, reason: "unverified_brand_p31" };
      }
    }
    return { valid: true };
  }

  if (cat === "food") {
    if (p31.has("Q5") || p31.has("Q11424") || p31.has("Q515")) {
      return { valid: false, reason: "non_food_instance" };
    }
    if (
      p31.size > 0 &&
      ![...p31].some((id) => FOOD_COMPATIBLE_P31.has(id)) &&
      !types.has("food")
    ) {
      if (!/\b(dish|food|bread|cheese|pastry|pancake|cake|soup|noodle|rice|drink|beverage|fruit|vegetable|dessert|snack|cuisine|salad|sauce)\b/.test(summary)) {
        return { valid: false, reason: "unverified_food_p31" };
      }
    }
    return { valid: true };
  }

  // anything
  if (label.includes("list of ")) {
    return { valid: false, reason: "list_article" };
  }
  return { valid: true };
}

/**
 * Prevents fuzzy external search hits like "Christian Bale" -> "Christian Balek"
 * from polluting candidate pools when token stems diverge.
 */
export function isAcceptableSearchMatch(query, candidate) {
  const qClean = String(query || "")
    .trim()
    .toLowerCase();
  if (!qClean) return true;

  const qKey = normalizeKey(qClean);
  const allForms = [candidate?.label, ...(candidate?.aliases || [])].filter(Boolean);

  for (const form of allForms) {
    const fKey = normalizeKey(form);
    if (!fKey) continue;
    if (fKey === qKey || fKey.startsWith(qKey) && form.toLowerCase().startsWith(qClean + " (")) {
      return true;
    }
  }

  const qTokens = qClean.replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter(Boolean);
  for (const form of allForms) {
    const fTokens = String(form)
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter(Boolean);
    if (qTokens.length > 0 && qTokens.every((qt) => fTokens.includes(qt))) {
      return true;
    }
  }

  // Reject single-token surname mutation like "bale" -> "balek"
  if (qTokens.length >= 2) {
    const labelTokens = String(candidate?.label || "")
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter(Boolean);
    const lastQ = qTokens[qTokens.length - 1];
    const lastL = labelTokens[labelTokens.length - 1] || "";
    if (lastQ && lastL && lastQ !== lastL && (lastL.startsWith(lastQ) || lastQ.startsWith(lastL))) {
      return false;
    }
  }

  return allForms.some((form) => {
    const fKey = normalizeKey(form);
    return fKey.length >= 4 && qKey.length >= 4 && (fKey.includes(qKey) || qKey.includes(fKey));
  });
}

/**
 * Checks whether an incoming discovered candidate directly contradicts hard confirmed
 * session evidence (used to filter out irrelevant LLM/Wikidata proposals at discovery time).
 */
export function isCompatibleWithEvidence(entity, expandedKnown = {}, history = []) {
  // Rescue a sourced match when independent observations outweigh a single
  // mistake. The ordinary posterior still charges the full conflict cost.
  if (history.length && entity?.metadata?.trustLevel === "verified_external" &&
      !entity.metadata.provisionalAttributeKeys?.length) {
    const summary = scoreEntityEvidence(entity, history);
    if (summary.strongContradictions === 1 && summary.independentSupportClusters >= 3 &&
        summary.evidenceLog > 0) return true;
  }
  const attrs = entity?.attributes || {};
  let hardConflicts = 0;

  const criticalKeys = [
    "human",
    "fictional",
    "animal",
    "physical_object",
    "abstract_concept",
    "movie",
    "tv_series",
    "animated",
    "origin_asia",
    "origin_india",
    "origin_north_america",
    "origin_us",
    "origin_europe",
    "origin_uk",
    "origin_south_america",
    "athlete",
    "actor",
    "musician",
    "politician",
    "scientist",
  ];

  for (const key of criticalKeys) {
    const knownVal = expandedKnown[key];
    const entVal = attrs[key];
    if (typeof entVal !== "boolean") continue;
    if (knownVal === "YES" && entVal === false) return false;
    if (knownVal === "NO" && entVal === true) return false;
  }

  for (const [k, knownVal] of Object.entries(expandedKnown || {})) {
    const entVal = attrs[k];
    if (typeof entVal !== "boolean") continue;
    if ((knownVal === "YES" && entVal === false) || (knownVal === "NO" && entVal === true)) {
      hardConflicts++;
    }
  }

  return hardConflicts < 2;
}
