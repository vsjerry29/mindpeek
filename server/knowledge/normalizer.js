import { canonicalizeAttributeKey } from "../engine/questionRegistry.js";

export function normalizeLabel(label) {
  if (!label) return "";
  return String(label).trim().replace(/\s+/g, " ");
}

export function normalizeAlias(alias) {
  if (!alias) return "";
  return String(alias).trim().replace(/\s+/g, " ");
}

export function normalizeKey(text) {
  return normalizeLabel(text)
    .toLowerCase()
    .replace(/^(a|an|the)\s+/i, "")
    .normalize("NFKC")
    .replace(/[^\p{L}\p{M}\p{N}]/gu, "");
}

// Fold Latin accents for lookup only. Never strip vowel signs in other scripts
// or use this lossy form to merge entities.
export function lookupKey(label) {
  return normalizeKey(label).normalize("NFD")
    .replace(/(\p{Script=Latin})\p{M}+/gu, "$1").normalize("NFC");
}

export function normalizeAttributeKey(attribute) {
  return canonicalizeAttributeKey(attribute) || "";
}

export function normalizeBoolean(value) {
  if (typeof value === "boolean") {
    return value;
  }

  if (typeof value === "string") {
    const normalized = value.toLowerCase().trim();
    if (["yes", "true", "1"].includes(normalized)) return true;
    if (["no", "false", "0"].includes(normalized)) return false;
  }

  return null;
}

export function normalizeAttributes(rawAttributes = {}, relationships = {}) {
  const normalized = {};
  for (const [rawKey, rawVal] of Object.entries(rawAttributes || {})) {
    const key = normalizeAttributeKey(rawKey);
    if (!key) continue;
    const boolVal = normalizeBoolean(rawVal);
    if (boolVal !== null) {
      normalized[key] = boolVal;
    } else if (Array.isArray(rawVal)) {
      normalized[key] = [...new Set(rawVal.map((v) => String(v).trim()).filter(Boolean))];
    } else if (rawVal !== undefined && rawVal !== null && rawVal !== "") {
      normalized[key] = rawVal;
    }
  }

  // Separate spoken language, nationality origin, birthplace, residence, filming location, and story setting
  const listMappings = [
    ["countries", "origin_"],
    ["birthplaces", "birthplace_"],
    ["residences", "residence_"],
    ["languages", "language_"],
    ["filmingLocations", "filmed_in_"],
    ["settings", "set_in_"],
  ];
  for (const [relKey, prefix] of listMappings) {
    const list = relationships?.[relKey] || normalized[relKey];
    if (Array.isArray(list)) {
      for (const item of list) {
        const attr = normalizeAttributeKey(`${prefix}${item}`);
        if (attr && normalized[attr] === undefined) {
          normalized[attr] = true;
        }
      }
    }
  }

  return normalized;
}

const CATEGORY_IDENTITY_BASELINE = {
  animals: { animal: true, human: false, fictional: false, physical_object: false, abstract_concept: false, movie: false, tv_series: false },
  movies: { movie_or_show: true, human: false, animal: false, physical_object: false, abstract_concept: false },
  objects: { physical_object: true, human: false, fictional: false, animal: false, abstract_concept: false, movie: false, tv_series: false },
  places: { human: false, fictional: false, animal: false, abstract_concept: false, movie: false, tv_series: false },
  brands: { human: false, fictional: false, animal: false, physical_object: false, abstract_concept: false, movie: false, tv_series: false },
  food: { physical_object: true, human: false, fictional: false, animal: false, abstract_concept: false, movie: false, tv_series: false },
};

export function normalizeEntity(raw) {
  const label = normalizeLabel(raw.label);
  const aliases = [...new Set((raw.aliases || []).map(normalizeAlias).filter(Boolean))];
  const relationships = raw.relationships || {};
  const category = raw.category || raw.metadata?.category || null;
  const attributes = normalizeAttributes(raw.attributes || {}, relationships);
  const baseline = CATEGORY_IDENTITY_BASELINE[category];
  if (baseline) {
    for (const [k, v] of Object.entries(baseline)) {
      if (attributes[k] === undefined && k !== "movie_or_show") {
        attributes[k] = v;
      }
    }
  }
  const types = [...new Set((raw.types || []).map((t) => String(t).trim().toLowerCase()).filter(Boolean))];
  const metadata = {
    popularity: Number(raw.metadata?.popularity ?? 0),
    sourceConfidence: Number(raw.metadata?.sourceConfidence ?? 1),
    trustLevel: raw.metadata?.trustLevel || "trusted",
    sources: Array.isArray(raw.metadata?.sources) ? raw.metadata.sources : [],
    retrievedAt: raw.metadata?.retrievedAt || null,
    ...raw.metadata,
  };

  return {
    id: String(raw.id),
    label,
    aliases,
    types,
    category: raw.category || raw.metadata?.category || null,
    attributes,
    relationships,
    metadata,
  };
}
