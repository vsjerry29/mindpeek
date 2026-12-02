export const ENTITY_TYPES = {
  HUMAN: "human",
  FICTIONAL_CHARACTER: "fictional_character",
  ANIMAL: "animal",
  PLACE: "place",
  ORGANIZATION: "organization",
  OBJECT: "object",
  WORK: "work",
  EVENT: "event",
  FOOD: "food",
  CONCEPT: "concept",
  OTHER: "other",
};

export const TRUST_LEVELS = {
  TRUSTED: "trusted",
  VERIFIED_EXTERNAL: "verified_external",
  PROVISIONAL: "provisional",
};

export function createEntity({
  id,
  label,
  aliases = [],
  types = [],
  category = null,
  attributes = {},
  relationships = {},
  metadata = {},
}) {
  if (!id) {
    throw new Error("Entity requires an id");
  }

  if (!label) {
    throw new Error("Entity requires a label");
  }

  return {
    id,
    label,
    aliases: [...new Set(aliases)],
    types: [...new Set(types)],
    category: category || metadata.category || null,
    attributes,
    relationships,
    metadata: {
      trustLevel: metadata.trustLevel || TRUST_LEVELS.TRUSTED,
      sources: Array.isArray(metadata.sources) ? metadata.sources : [],
      retrievedAt: metadata.retrievedAt || null,
      ...metadata,
    },
  };
}
