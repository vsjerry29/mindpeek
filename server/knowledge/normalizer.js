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
  american: "origin_us",
  usa: "origin_us",
  united_states: "origin_us",
  japanese: "origin_japan",
  korean: "origin_korea",
  french: "origin_france",
  british: "origin_uk",
  uk: "origin_uk",
  tamil_language: "language_tamil",
  tamil: "language_tamil",
  hindi_language: "language_hindi",
  hindi: "language_hindi",
  english_language: "language_english",
  english: "language_english",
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

export function normalizeAttributes(rawAttributes = {}) {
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
  return normalized;
}

export function normalizeEntity(raw) {
  const label = normalizeLabel(raw.label);
  const aliases = [...new Set((raw.aliases || []).map(normalizeAlias).filter(Boolean))];
  const attributes = normalizeAttributes(raw.attributes || {});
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
    relationships: raw.relationships || {},
    metadata,
  };
}
