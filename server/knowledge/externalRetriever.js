import {
  isAcceptableSearchMatch,
  isCompatibleWithEvidence,
  validateEntityForCategory,
} from "./entityValidator.js";
import { normalizeKey } from "./normalizer.js";
import { TRUST_LEVELS } from "./schema.js";

const COUNTRY_QID_MAP = {
  Q668: { origin_india: true, origin_asia: true },
  Q30: { origin_us: true, origin_north_america: true },
  Q16: { origin_north_america: true },
  Q145: { origin_uk: true, origin_europe: true },
  Q142: { origin_france: true, origin_europe: true },
  Q183: { origin_germany: true, origin_europe: true },
  Q38: { origin_italy: true, origin_europe: true },
  Q29: { origin_spain: true, origin_europe: true },
  Q45: { origin_europe: true, portuguese: true },
  Q35: { origin_denmark: true, origin_europe: true },
  Q34: { origin_sweden: true, origin_europe: true },
  Q20: { origin_norway: true, origin_europe: true },
  Q215: { origin_slovenia: true, origin_europe: true },
  Q222: { origin_albania: true, origin_europe: true },
  Q39: { origin_switzerland: true, origin_europe: true },
  Q55: { origin_netherlands: true, origin_europe: true },
  Q230: { origin_georgia: true, origin_europe: true },
  Q17: { origin_japan: true, origin_east_asia: true, origin_asia: true },
  Q884: { origin_korea: true, origin_east_asia: true, origin_asia: true },
  Q148: { origin_east_asia: true, origin_asia: true },
  Q854: { origin_sri_lanka: true, origin_asia: true },
  Q334: { origin_singapore: true, origin_asia: true },
  Q155: { origin_south_america: true },
  Q414: { origin_south_america: true, argentine: true },
  Q1019: { origin_africa: true },
  Q664: { origin_new_zealand: true },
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
  Q5: { type: "human", attrs: { human: true, fictional: false } },
  Q95074: { type: "fictional_character", attrs: { fictional: true, human: false } },
  Q15632617: { type: "fictional_character", attrs: { fictional: true, human: false } },
  Q15773317: { type: "fictional_character", attrs: { fictional: true, human: false } },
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
    const id = item?.mainsnak?.datavalue?.value?.id;
    if (id) ids.push(id);
  }
  return ids;
}

function getClaimYear(claims, prop) {
  const time = claims?.[prop]?.[0]?.mainsnak?.datavalue?.value?.time;
  if (typeof time !== "string") return null;
  const match = time.match(/^[+-]?(\d{4})/);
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
  if (/\b(european|europe)\b/.test(lower)) {
    attrs.origin_europe = true;
  }
  if (/\b(japan|japanese)\b/.test(lower) && /\bfrom japan\b|\bjapanese (film|company|actor|director|dish|footballer)\b/.test(lower)) {
    attrs.origin_japan = true;
    attrs.origin_east_asia = true;
    attrs.origin_asia = true;
  }

  if (categoryHint === "movies" || /\bfilm\b|\bmovie\b|\bseries\b/.test(lower)) {
    if (/\b(television series|tv series|web series|streaming series)\b/.test(lower)) {
      attrs.tv_series = true;
    } else if (/\bfilm\b|\bmovie\b/.test(lower)) {
      attrs.movie = true;
    }
    if (/\banimated\b|\banimation\b/.test(lower)) attrs.animated = true;
    if (/\bcrime\b|\bgangster\b/.test(lower)) attrs.genre_crime_gangster = true;
    if (/\b(sci-fi|science fiction|fantasy)\b/.test(lower)) attrs.genre_scifi_fantasy = true;
    if (/\b(action|thriller)\b/.test(lower)) attrs.genre_action_thriller = true;
    if (/\bcomedy\b/.test(lower)) attrs.genre_comedy = true;
    if (/\bdrama\b/.test(lower)) attrs.genre_drama = true;
    if (/\bhorror\b/.test(lower)) attrs.genre_horror = true;
  }

  if (/\b(actor|actress)\b/.test(lower)) {
    attrs.actor = true;
    attrs.human = true;
    attrs.fictional = false;
  }
  if (/\b(director|filmmaker)\b/.test(lower)) {
    attrs.director = true;
    attrs.human = true;
    attrs.fictional = false;
  }
  if (/\b(cricketer)\b/.test(lower)) {
    attrs.cricketer = true;
    attrs.athlete = true;
    attrs.human = true;
    attrs.fictional = false;
  }
  if (/\b(footballer|soccer player)\b/.test(lower)) {
    attrs.footballer = true;
    attrs.athlete = true;
    attrs.human = true;
    attrs.fictional = false;
  }
  if (/\b(musician|singer|composer)\b/.test(lower)) {
    attrs.musician = true;
    attrs.human = true;
    attrs.fictional = false;
  }
  if (/\b(politician|chief minister|prime minister|president)\b/.test(lower)) {
    attrs.politician = true;
    attrs.human = true;
    attrs.fictional = false;
  }
  if (/\b(scientist|physicist|chemist|mathematician)\b/.test(lower)) {
    attrs.scientist = true;
    attrs.human = true;
    attrs.fictional = false;
  }

  if (/\b(mammal|marsupial|carnivore|ungulate)\b/.test(lower)) attrs.animal = true;
  if (/\bmammal\b|\bantelope\b/.test(lower)) attrs.mammal = true;
  if (/\bbird\b|\bparrot\b/.test(lower)) {
    attrs.bird = true;
    attrs.animal = true;
  }

  const yearMatch = lower.match(/\b(19\d{2}|20[0-2]\d)\b/);
  if (yearMatch) {
    const year = Number(yearMatch[1]);
    if (attrs.human && !/\bdied\b|\b\d{4}\s*[–-]\s*\d{4}\b/.test(lower)) {
      attrs.alive = true;
    }
    attrs.released_after_2010 = year >= 2010;
    attrs.released_after_2020 = year >= 2020;
    attrs.released_before_1995 = year < 1995;
  }

  return attrs;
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
  if (genreIds.includes("Q959790")) attrs.genre_crime_gangster = true;
  if (genreIds.includes("Q130232")) attrs.genre_drama = true;
  if (genreIds.includes("Q471839") || genreIds.includes("Q157394")) {
    attrs.genre_scifi_fantasy = true;
  }
  if (genreIds.includes("Q157443")) attrs.genre_comedy = true;
  if (genreIds.includes("Q200092")) attrs.genre_horror = true;
  if (genreIds.includes("Q188473")) attrs.genre_action_thriller = true;

  if (occIds.includes("Q937857")) {
    attrs.footballer = true;
    attrs.athlete = true;
  }
  if (occIds.includes("Q12299841")) {
    attrs.cricketer = true;
    attrs.athlete = true;
  }
  if (occIds.includes("Q33999") || occIds.includes("Q10800557")) {
    attrs.actor = true;
  }
  if (occIds.includes("Q2526255") || occIds.includes("Q3455803")) {
    attrs.director = true;
  }
  if (occIds.includes("Q177220") || occIds.includes("Q639669")) {
    attrs.musician = true;
  }
  if (occIds.includes("Q82955")) {
    attrs.politician = true;
  }
  if (occIds.includes("Q901")) {
    attrs.scientist = true;
  }
  if (pubYear !== null) {
    attrs.released_after_2010 = pubYear >= 2010;
    attrs.released_after_2020 = pubYear >= 2020;
    attrs.released_before_1995 = pubYear < 1995;
  }
  if (attrs.human) {
    if (deathYear !== null) {
      attrs.alive = false;
    } else if (birthYear !== null && birthYear >= 1910) {
      attrs.alive = true;
    }
  }

  const desc = rawEntity.descriptions?.en?.value || "";
  const descAttrs = extractTraitsFromTextDescription(desc, detectedCategory);
  for (const [k, v] of Object.entries(descAttrs)) {
    if (attrs[k] === undefined) {
      attrs[k] = v;
    }
  }

  const aliases = [];
  for (const list of Object.values(rawEntity.aliases || {})) {
    for (const a of list.slice(0, 4)) {
      if (a?.value) aliases.push(a.value);
    }
  }

  const sitelinks = Object.keys(rawEntity.sitelinks || {}).length;
  const popularity =
    sitelinks > 0 ? Math.min(100, Math.round((Math.log10(sitelinks + 1) / 2) * 100)) : 25;
  const enwikiTitle = rawEntity.sitelinks?.enwiki?.title || label;

  return {
    id: `wd_${rawEntity.id}`,
    label,
    aliases: [...new Set(aliases)].slice(0, 8),
    category: detectedCategory,
    types: types.length > 0 ? [...new Set(types)] : [detectedCategory],
    attributes: attrs,
    metadata: {
      popularity,
      sourceConfidence: 0.96,
      trustLevel: TRUST_LEVELS.VERIFIED_EXTERNAL,
      summary: desc.slice(0, 120),
      wikipediaTitle: enwikiTitle,
      wikidataInstanceIds: instanceIds,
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
    metadata: {
      ...other.metadata,
      ...base.metadata,
      popularity: Math.max(
        Number(base.metadata?.popularity || 0),
        Number(other.metadata?.popularity || 0)
      ),
      sourceConfidence: Math.max(
        Number(base.metadata?.sourceConfidence || 0.7),
        Number(other.metadata?.sourceConfidence || 0.7)
      ),
      summary: base.metadata?.summary || other.metadata?.summary || "",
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
  }

  async _fetchJson(url) {
    if (typeof this.fetchFn !== "function") return null;
    try {
      const res = await this.fetchFn(url, {
        headers: { "User-Agent": "MindPeek/3.0 (hybrid-bayesian-guessing-engine)" },
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (!res?.ok) return null;
      return await res.json();
    } catch {
      return null;
    }
  }

  _setCache(key, entities) {
    if (this.queryCache.size >= this.maxCacheEntries) {
      const oldestKey = this.queryCache.keys().next().value;
      if (oldestKey) this.queryCache.delete(oldestKey);
    }
    this.queryCache.set(key, { ts: Date.now(), entities });
  }

  async _fetchWikipediaFallback(query, category = "anything") {
    const searchUrl = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
      query
    )}&format=json&srlimit=3`;
    const searchRes = await this._fetchJson(searchUrl);
    const hits = searchRes?.query?.search || [];
    if (hits.length === 0) return [];

    const collected = [];
    for (const hit of hits.slice(0, 2)) {
      const topTitle = hit?.title;
      if (!topTitle) continue;
      const summaryUrl = `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(
        topTitle.replace(/\s+/g, "_")
      )}`;
      const sum = await this._fetchJson(summaryUrl);
      if (!sum || sum.type === "disambiguation") continue;

      const extractText = `${sum.description || ""} ${sum.extract || ""}`.trim();
      const attrs = extractTraitsFromTextDescription(extractText, category);
      const label = sum.title || topTitle;
      const key = normalizeKey(label);

      const built = {
        id: `wiki_${key}`,
        label,
        aliases: query && normalizeKey(query) !== key ? [query] : [],
        category,
        types: [category],
        attributes: attrs,
        metadata: {
          popularity: 42,
          sourceConfidence: 0.86,
          trustLevel: TRUST_LEVELS.VERIFIED_EXTERNAL,
          summary: String(sum.description || sum.extract || "").slice(0, 120),
          wikipediaTitle: label,
          sources: [
            {
              name: "wikipedia",
              title: label,
              url: sum.content_urls?.desktop?.page || "",
            },
          ],
          retrievedAt: new Date().toISOString(),
        },
      };

      if (
        validateEntityForCategory(built, category).valid &&
        isAcceptableSearchMatch(query, built)
      ) {
        collected.push(built);
        break;
      }
    }

    return collected;
  }

  async _retrieveSingleQuery(query, category, knowledgeBase) {
    const cacheKey = `${category}::${normalizeKey(query)}`;
    const cached = this.queryCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < this.cacheTtlMs) {
      return cached.entities;
    }

    const found = [];
    if (knowledgeBase) {
      for (const hit of knowledgeBase.searchAlias(query, this.maxPerQuery, { category })) {
        if (validateEntityForCategory(hit, category).valid) {
          found.push(hit);
        }
      }
    }

    const searchUrl = `https://www.wikidata.org/w/api.php?action=wbsearchentities&format=json&language=en&limit=${this.maxPerQuery}&search=${encodeURIComponent(
      query
    )}`;
    const searchJson = await this._fetchJson(searchUrl);
    const ids = (searchJson?.search || []).map((item) => item.id).filter(Boolean);

    if (ids.length > 0) {
      const detailUrl = `https://www.wikidata.org/w/api.php?action=wbgetentities&format=json&languages=en&props=labels|aliases|descriptions|claims|sitelinks&ids=${encodeURIComponent(
        ids.join("|")
      )}`;
      const detailJson = await this._fetchJson(detailUrl);

      for (const qid of ids) {
        const rawEnt = detailJson?.entities?.[qid];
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

    if (found.length === 0) {
      const wikiEntities = await this._fetchWikipediaFallback(query, category);
      found.push(...wikiEntities);
    }

    const deduped = deduplicateCandidates(found);
    if (knowledgeBase && deduped.length > 0) {
      knowledgeBase.addMany(deduped);
    }
    this._setCache(cacheKey, deduped);
    return deduped;
  }

  async searchAndRetrieve({
    queries = [],
    category = "anything",
    knowledgeBase = null,
    knownAttributes = null,
    limit = 10,
  } = {}) {
    const cleanQueries = [...new Set(queries.map((q) => String(q || "").trim()).filter(Boolean))].slice(
      0,
      5
    );
    if (cleanQueries.length === 0) return [];

    const batches = await Promise.all(
      cleanQueries.map((query) => this._retrieveSingleQuery(query, category, knowledgeBase))
    );

    let combined = deduplicateCandidates(batches.flat()).filter(
      (ent) => validateEntityForCategory(ent, category).valid
    );

    if (knownAttributes && Object.keys(knownAttributes).length > 0) {
      combined = combined.filter((ent) => isCompatibleWithEvidence(ent, knownAttributes));
    }

    return combined.slice(0, limit);
  }

  async resolveCanonicalEntity(name, category = "anything", knowledgeBase = null) {
    const clean = String(name || "").trim();
    if (!clean) return null;

    if (knowledgeBase) {
      const local = knowledgeBase.searchAlias(clean, 3, { category });
      if (local.length > 0) return local[0];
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
      fetched[0] ||
      null
    );
  }
}
