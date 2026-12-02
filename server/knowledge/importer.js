import { createEntity } from "./schema.js";
import { normalizeEntity } from "./normalizer.js";
import { KnowledgeStorage } from "./storage.js";

export class KnowledgeBase {
  constructor(databasePath = ":memory:") {
    this.storage = new KnowledgeStorage(databasePath);
  }

  add(rawEntity) {
    const entity = normalizeEntity(createEntity(rawEntity));
    this.storage.saveEntity(entity);
    return entity;
  }

  addMany(entities = []) {
    if (!entities || entities.length === 0) return [];
    const normalized = entities.map((raw) => normalizeEntity(createEntity(raw)));
    this.storage.saveMany(normalized);
    return normalized;
  }

  get(id) {
    return this.storage.getEntity(id);
  }

  getByType(type, limit = 500) {
    return this.storage.getByType(type, limit);
  }

  getByAttribute(attribute, value, limit = 500) {
    return this.storage.getByAttribute(attribute, value, limit);
  }

  getIdsByAttribute(attribute, value, limit = 1000) {
    return this.storage.getIdsByAttribute(attribute, value, limit);
  }

  getIdsByType(type, limit = 1000) {
    return this.storage.getIdsByType(type, limit);
  }

  searchAlias(alias, limit = 25) {
    return this.storage.searchAlias(alias, limit);
  }

  getBoundedEntities(options) {
    return this.storage.getBoundedEntities(options);
  }

  queryCandidates(options) {
    return this.storage.queryCandidates(options);
  }

  recordCompletedGame(payload) {
    return this.storage.recordCompletedGame(payload);
  }

  getProvisionalClaimsForEntity(targetName) {
    return this.storage.getProvisionalClaimsForEntity(targetName);
  }

  getAllEntities(limit = 5000) {
    return this.storage.getAllEntities(limit);
  }

  getEntityIds(limit = 5000) {
    return this.storage.getEntityIds(limit);
  }

  getEntityCount(category = null) {
    return this.storage.getEntityCount(category);
  }

  stats() {
    return this.storage.stats();
  }

  close() {
    this.storage.close();
  }
}
