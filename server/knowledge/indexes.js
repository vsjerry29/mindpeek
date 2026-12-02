export class InvertedIndex {
  constructor() {
    this.index = new Map();
  }

  add(attribute, entityId) {
    if (!this.index.has(attribute)) {
      this.index.set(attribute, new Set());
    }

    this.index.get(attribute).add(entityId);
  }

  addMany(attribute, entityIds) {
    for (const entityId of entityIds) {
      this.add(attribute, entityId);
    }
  }

  get(attribute) {
    return this.index.get(attribute) || new Set();
  }

  has(attribute, entityId) {
    return this.index.get(attribute)?.has(entityId) || false;
  }

  size(attribute) {
    return this.index.get(attribute)?.size || 0;
  }

  clear() {
    this.index.clear();
  }

  stats() {
    let totalEntities = 0;

    for (const entities of this.index.values()) {
      totalEntities += entities.size;
    }

    return {
      attributes: this.index.size,
      totalIndexedEntries: totalEntities,
    };
  }
}

export class KnowledgeIndexes {
  constructor() {
    this.attributes = new InvertedIndex();
    this.types = new InvertedIndex();
    this.aliases = new InvertedIndex();
  }

  indexEntity(entity) {
    for (const type of entity.types) {
      this.types.add(type, entity.id);
    }

    for (const alias of entity.aliases) {
      this.aliases.add(alias.toLowerCase(), entity.id);
    }

    for (const [attribute, value] of Object.entries(entity.attributes)) {
      if (value === true) {
        this.attributes.add(`${attribute}:true`, entity.id);
      }

      if (typeof value === "string") {
        this.attributes.add(
          `${attribute}:${value.toLowerCase()}`,
          entity.id
        );
      }

      if (Array.isArray(value)) {
        for (const item of value) {
          this.attributes.add(
            `${attribute}:${String(item).toLowerCase()}`,
            entity.id
          );
        }
      }
    }
  }

  getByType(type) {
    return this.types.get(type);
  }

  getByAttribute(attribute, value) {
    return this.attributes.get(
      `${attribute}:${String(value).toLowerCase()}`
    );
  }

  getByAlias(alias) {
    return this.aliases.get(alias.toLowerCase());
  }

  stats() {
    return {
      attributes: this.attributes.stats(),
      types: this.types.stats(),
      aliases: this.aliases.stats(),
    };
  }
}