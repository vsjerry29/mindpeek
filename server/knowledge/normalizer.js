const ATTRIBUTE_ALIAS_MAP = {
  is_human: "human",
  real_person: "human",
  is_fictional: "fictional",
  fictional_character: "fictional",
  is_animal: "animal",
  living_creature: "animal",
  football: "footballer",
  soccer: "footballer",
  soccer_player: "footballer",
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
  south_korea: "origin_korea",
  korea: "origin_korea",
  french: "origin_france",
  france: "origin_france",
  british: "origin_uk",
  uk: "origin_uk",
  united_kingdom: "origin_uk",
  sri_lanka: "origin_sri_lanka",
  sri_lankan: "origin_sri_lanka",
  singapore: "origin_singapore",
  singaporean: "origin_singapore",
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
    .replace(/[^a-z0-9]/g, "");
}

export function normalizeAttributeKey(attribute) {
  const clean = String(attribute || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return ATTRIBUTE_ALIAS_MAP[clean] || clean;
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

  // Separate spoken language, production country, filming location, and story setting when supplied
  const listMappings = [
    ["countries", "origin_"],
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
