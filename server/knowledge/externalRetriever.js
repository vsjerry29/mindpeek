import { normalizeKey } from "./normalizer.js";
import { TRUST_LEVELS } from "./schema.js";

const COUNTRY_QID_MAP = {
  Q668: { origin_india: true, origin_asia: true },
  Q30: { origin_north_america: true },
  Q16: { origin_north_america: true },
  Q145: { origin_europe: true },
  Q142: { origin_europe: true },
  Q183: { origin_europe: true },
  Q38: { origin_europe: true },
  Q29: { origin_europe: true },
  Q45: { origin_europe: true },
  Q17: { origin_east_asia: true, origin_asia: true },
  Q884: { origin_east_asia: true, origin_asia: true },
  Q148: { origin_east_asia: true, origin_asia: true },
  Q155: { origin_south_america: true },
  Q414: { origin_south_america: true },
};

const LANGUAGE_QID_MAP = {
  Q1860: { language_english: true },
  Q5885: { language_tamil: true, origin_india: true, origin_south_india: true, origin_asia: true, language_english: false },
  Q1568: { language_hindi: true, origin_india: true, origin_asia: true, language_english: false },
  Q5287: { language_japanese: true, origin_east_asia: true, origin_asia: true, language_english: false },
  Q9176: { language_korean: true, origin_east_asia: true, origin_asia: true, language_english: false },
};

const INSTANCE_QID_MAP = {
  Q5: { type: "human", attrs: { human: true, fictional: false } },
  Q95074: { type: "fictional_character", attrs: { fictional: true, human: false } },
  Q11424: { type: "work", category: "movies", attrs: { movie: true, tv_series: false } },
  Q5398426: { type: "work", category: "movies", attrs: { tv_series: true, movie: false } },
  Q16521: { type: "animal", category: "animals", attrs: { animal: true } },
  Q729: { type: "animal", category: "animals", attrs: { animal: true } },
  Q6256: { type: "place", category: "places", attrs: { sovereign_country: true } },
  Q4830453: { type: "organization", category: "brands", attrs: {} },
  Q2095: { type: "food", category: "food", attrs: {} },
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
  const genreIds = getClaimEntityIds(claims, "P136");
  const occIds = getClaimEntityIds(claims, "P106");
  const pubYear = getClaimYear(claims, "P577");
  const deathYear = getClaimYear(claims, "P570");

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

  // Common genres/occupations
  if (genreIds.includes("Q959790") || genreIds.includes("Q130232")) {
    if (genreIds.includes("Q959790")) attrs.genre_crime_gangster = true;
  }
  if (genreIds.includes("Q471839") || genreIds.includes("Q157394")) {
    attrs.genre_scifi_fantasy = true;
  }
  if (genreIds.includes("Q157443")) {
    attrs.genre_comedy = true;
  }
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
  if (pubYear !== null) {
    attrs.released_after_2010 = pubYear >= 2010;
    attrs.released_before_1995 = pubYear < 1995;
  }
  if (attrs.human && deathYear !== null) {
    attrs.alive = false;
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
  const desc = rawEntity.descriptions?.en?.value || "";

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

export class ExternalKnowledgeRetriever {
  constructor({
    fetchFn = globalThis.fetch,
    timeoutMs = 2400,
    maxPerQuery = 5,
    cacheTtlMs = 30 * 60 * 1000,
  } = {}) {
    this.fetchFn = fetchFn;
    this.timeoutMs = timeoutMs;
    this.maxPerQuery = maxPerQuery;
    this.cacheTtlMs = cacheTtlMs;
    this.queryCache = new Map();
  }

  async _fetchJson(url) {
    if (typeof this.fetchFn !== "function") return null;
    try {
      const res = await this.fetchFn(url, {
        headers: { "User-Agent": "MindPeek/2.0 (probabilistic-20q-engine)" },
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (!res?.ok) return null;
      return await res.json();
    } catch {
      return null;
    }
  }

  async searchAndRetrieve({
    queries = [],
    category = "anything",
    knowledgeBase = null,
    limit = 10,
  } = {}) {
    const cleanQueries = [...new Set(queries.map((q) => String(q || "").trim()).filter(Boolean))].slice(0, 4);
    if (cleanQueries.length === 0) return [];

    const now = Date.now();
    const collected = new Map();

    for (const query of cleanQueries) {
      const cacheKey = `${category}::${normalizeKey(query)}`;
      const cached = this.queryCache.get(cacheKey);
      if (cached && now - cached.ts < this.cacheTtlMs) {
        for (const ent of cached.entities) {
          collected.set(ent.id, ent);
        }
        continue;
      }

      if (knowledgeBase) {
        const localHits = knowledgeBase.searchAlias(query, this.maxPerQuery);
        for (const hit of localHits) {
          collected.set(hit.id, hit);
        }
      }

      const searchUrl = `https://www.wikidata.org/w/api.php?action=wbsearchentities&format=json&language=en&limit=${this.maxPerQuery}&search=${encodeURIComponent(query)}`;
      const searchJson = await this._fetchJson(searchUrl);
      const ids = (searchJson?.search || []).map((item) => item.id).filter(Boolean);
      if (ids.length === 0) {
        this.queryCache.set(cacheKey, { ts: now, entities: [] });
        continue;
      }

      const detailUrl = `https://www.wikidata.org/w/api.php?action=wbgetentities&format=json&languages=en&props=labels|aliases|descriptions|claims|sitelinks&ids=${encodeURIComponent(ids.join("|"))}`;
      const detailJson = await this._fetchJson(detailUrl);
      const batchEntities = [];

      for (const qid of ids) {
        const rawEnt = detailJson?.entities?.[qid];
        const mapped = mapWikidataRecordToEntity(rawEnt, category);
        if (mapped) {
          batchEntities.push(mapped);
          collected.set(mapped.id, mapped);
        }
      }

      if (knowledgeBase && batchEntities.length > 0) {
        knowledgeBase.addMany(batchEntities);
      }
      this.queryCache.set(cacheKey, { ts: now, entities: batchEntities });

      if (collected.size >= limit) break;
    }

    return [...collected.values()].slice(0, limit);
  }

  async resolveCanonicalEntity(name, category = "anything", knowledgeBase = null) {
    const clean = String(name || "").trim();
    if (!clean) return null;

    if (knowledgeBase) {
      const local = knowledgeBase.searchAlias(clean, 3);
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
      fetched.find((e) => normalizeKey(e.label) === targetKey) || fetched[0] || null
    );
  }
}
