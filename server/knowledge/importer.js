import { createEntity, TRUST_LEVELS } from "./schema.js";
import { normalizeEntity } from "./normalizer.js";
import { KnowledgeStorage } from "./storage.js";
import { mergeEntityRecords } from "./externalRetriever.js";

export class KnowledgeBase {
  constructor(databasePath = ":memory:", options = {}) {
    this.storage = new KnowledgeStorage(databasePath, options);
    this.learning = this.storage.learning;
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

  ingestVerifiedEntities(entities = []) {
    const batch = entities.filter(entity => entity.metadata?.trustLevel === TRUST_LEVELS.VERIFIED_EXTERNAL &&
        !entity.metadata?.provisionalAttributeKeys?.length &&
        !entity.metadata?.sources?.some?.(source => source?.name === "llm_discovery"))
      .map(entity => mergeEntityRecords(this.get(entity.id), entity));
    return this.addMany(batch);
  }

  get(id, options = {}) {
    return this.storage.getEntity(id, options);
  }

  getByType(type, limit = 500, options = {}) {
    return this.storage.getByType(type, limit, options);
  }

  getByAttribute(attribute, value, limit = 500, options = {}) {
    return this.storage.getByAttribute(attribute, value, limit, options);
  }

  getIdsByAttribute(attribute, value, limit = 1000) {
    return this.storage.getIdsByAttribute(attribute, value, limit);
  }

  getIdsByType(type, limit = 1000) {
    return this.storage.getIdsByType(type, limit);
  }

  searchAlias(alias, limit = 25, options = {}) {
    return this.storage.searchAlias(alias, limit, options);
  }

  getBoundedEntities(options) {
    return this.storage.getBoundedEntities(options);
  }

  queryCandidates(options) {
    return this.storage.queryCandidates(options);
  }

  recomputeMarginals() {
    return this.storage.recomputeMarginals();
  }

  getQuestionMarginals(category) {
    return this.storage.getQuestionMarginals(category);
  }

  getCoverageStats() {
    return this.storage.getCoverageStats();
  }

  recordCompletedGame(payload) {
    return this.storage.recordCompletedGame(payload);
  }

  getProvisionalClaimsForEntity(targetName) {
    return this.storage.getProvisionalClaimsForEntity(targetName);
  }

  getAllEntities(limit = 5000, options = {}) {
    return this.storage.getAllEntities(limit, options);
  }

  getQuarantinedEntities(limit = 200) {
    return this.storage.getQuarantinedEntities(limit);
  }

  getMigrationStatus() {
    return this.storage.getMigrationStatus();
  }

  runMigrations(options = {}) {
    return this.storage.runMigrations(options);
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
