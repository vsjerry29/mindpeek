import { retrievalEvidence, rankedQuery } from "./retrieval.js";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { normalizeAnswer } from "../engine/probability.js";
import { LearningStore } from "./learningStore.js";
import { normalizeKey, lookupKey } from "./normalizer.js";
import { refreshImportedTraits } from "./traitEvidence.js";
import {
  inferCategoryFromEntity,
  runKnowledgeStorageMigrations,
  safeDeserializeEntityRow,
  validateStoredEntity,
} from "./migration.js";

function resolveDefaultKnowledgeDbPath() {
  if (process.env.VERCEL === "1" || process.env.AWS_LAMBDA_FUNCTION_NAME) {
    return ":memory:";
  }
  return path.resolve("server/data/knowledge.db");
}

function normalizeClaimKey(text) {
  return String(text || "")
    .trim()
    .toLowerCase()
    .replace(/^(a|an|the)\s+/i, "")
    .normalize("NFKC")
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, "_")
    .replace(/^_+|_+$/g, "");
}

export class KnowledgeStorage {
  constructor(databasePath = resolveDefaultKnowledgeDbPath(), { autoMigrate = true } = {}) {
    const safePath = databasePath || resolveDefaultKnowledgeDbPath();
    this.databasePath = safePath;
    if (safePath !== ":memory:") {
      fs.mkdirSync(path.dirname(safePath), { recursive: true });
    }
    this.database = new DatabaseSync(safePath);

    this.database.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;

      CREATE TABLE IF NOT EXISTS entities (
        id TEXT PRIMARY KEY,
        label TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT 'anything',
        subcategory TEXT NOT NULL DEFAULT '',
        popularity REAL NOT NULL DEFAULT 0,
        trust_level TEXT NOT NULL DEFAULT 'trusted',
        attribute_count INTEGER NOT NULL DEFAULT 0,
        aliases TEXT NOT NULL,
        types TEXT NOT NULL,
        attributes TEXT NOT NULL,
        relationships TEXT NOT NULL,
        metadata TEXT NOT NULL,
        updated_at TEXT NOT NULL DEFAULT ''
      );

      CREATE INDEX IF NOT EXISTS idx_entities_label_lower
      ON entities (lower(label));

      CREATE TABLE IF NOT EXISTS canonical_questions (
        question_id TEXT PRIMARY KEY,
        semantic_predicate TEXT NOT NULL,
        relationship TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT 'anything',
        dimension TEXT NOT NULL DEFAULT 'general',
        parent_id TEXT,
        question_text TEXT NOT NULL,
        answerability REAL NOT NULL DEFAULT 0.85,
        base_reliability REAL NOT NULL DEFAULT 0.9,
        updated_at TEXT NOT NULL DEFAULT ''
      );

      CREATE TABLE IF NOT EXISTS question_marginals (
        category TEXT NOT NULL,
        attribute TEXT NOT NULL,
        true_count INTEGER NOT NULL DEFAULT 0,
        false_count INTEGER NOT NULL DEFAULT 0,
        pop_true REAL NOT NULL DEFAULT 0,
        pop_false REAL NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL DEFAULT '',
        PRIMARY KEY (category, attribute)
      );

      CREATE TABLE IF NOT EXISTS attribute_index (
        attribute TEXT NOT NULL,
        value TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        PRIMARY KEY (attribute, value, entity_id)
      );

      CREATE INDEX IF NOT EXISTS idx_attribute_entity ON attribute_index (entity_id);
      CREATE INDEX IF NOT EXISTS idx_attribute_lookup
      ON attribute_index (attribute, value);

      CREATE TABLE IF NOT EXISTS type_index (
        type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        PRIMARY KEY (type, entity_id)
      );

      CREATE INDEX IF NOT EXISTS idx_type_lookup
      ON type_index (type);

      CREATE TABLE IF NOT EXISTS alias_index (
        alias TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        PRIMARY KEY (alias, entity_id)
      );

      CREATE INDEX IF NOT EXISTS idx_alias_entity ON alias_index (entity_id);
      CREATE INDEX IF NOT EXISTS idx_type_entity ON type_index (entity_id);
      CREATE INDEX IF NOT EXISTS idx_alias_lookup
      ON alias_index (alias);

      CREATE TABLE IF NOT EXISTS entity_facts (
        entity_id TEXT NOT NULL,
        attribute TEXT NOT NULL,
        value TEXT NOT NULL,
        trust_level TEXT NOT NULL DEFAULT 'trusted',
        support_count INTEGER NOT NULL DEFAULT 1,
        oppose_count INTEGER NOT NULL DEFAULT 0,
        source TEXT NOT NULL DEFAULT 'seed',
        updated_at TEXT NOT NULL,
        PRIMARY KEY (entity_id, attribute)
      );

      CREATE INDEX IF NOT EXISTS idx_facts_trust
      ON entity_facts (entity_id, trust_level);

      CREATE TABLE IF NOT EXISTS completed_games (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id TEXT UNIQUE,
        category TEXT NOT NULL,
        target_name TEXT NOT NULL,
        target_key TEXT NOT NULL,
        target_entity_id TEXT,
        won INTEGER NOT NULL,
        questions_asked INTEGER NOT NULL,
        wrong_guesses INTEGER NOT NULL DEFAULT 0,
        history_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_completed_games_target
      ON completed_games (target_key);

      CREATE INDEX IF NOT EXISTS idx_completed_by_identity
      ON completed_games (category, target_key, target_entity_id);

      CREATE TABLE IF NOT EXISTS provisional_claims (
        claim_key TEXT PRIMARY KEY,
        entity_key TEXT NOT NULL,
        entity_label TEXT NOT NULL,
        category TEXT NOT NULL,
        attribute TEXT NOT NULL,
        attribute_value TEXT NOT NULL,
        question_text TEXT NOT NULL,
        positive_votes INTEGER NOT NULL DEFAULT 0,
        negative_votes INTEGER NOT NULL DEFAULT 0,
        sessions_json TEXT NOT NULL DEFAULT '[]',
        promoted INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_provisional_entity
      ON provisional_claims (entity_key, promoted);

      CREATE TABLE IF NOT EXISTS quarantined_entities (
        id TEXT PRIMARY KEY,
        label TEXT NOT NULL,
        category TEXT NOT NULL,
        reason TEXT NOT NULL,
        entity_json TEXT NOT NULL,
        quarantined_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS schema_migrations (
        name TEXT PRIMARY KEY,
        applied_at TEXT NOT NULL,
        details_json TEXT NOT NULL
      );
    `);

    this.migrateExistingSchema();
    this.prepareStatements();
    this.profileCache = new Map();
    this.readVersion = this.database.prepare("SELECT total_changes() AS changes, (SELECT data_version FROM pragma_data_version) AS version");
    this.learning = new LearningStore(this.database);
    if (autoMigrate) {
      this.lastMigrationSummary = runKnowledgeStorageMigrations(this, { backup: true });
    }
  }

  migrateExistingSchema() {
    const cols = this.database.prepare("PRAGMA table_info(entities)").all();
    const names = new Set(cols.map((c) => c.name));
    if (!names.has("category")) {
      this.database.exec("ALTER TABLE entities ADD COLUMN category TEXT NOT NULL DEFAULT 'anything'");
    }
    if (!names.has("subcategory")) {
      this.database.exec("ALTER TABLE entities ADD COLUMN subcategory TEXT NOT NULL DEFAULT ''");
    }
    if (!names.has("popularity")) {
      this.database.exec("ALTER TABLE entities ADD COLUMN popularity REAL NOT NULL DEFAULT 0");
    }
    if (!names.has("trust_level")) {
      this.database.exec("ALTER TABLE entities ADD COLUMN trust_level TEXT NOT NULL DEFAULT 'trusted'");
    }
    if (!names.has("attribute_count")) {
      this.database.exec("ALTER TABLE entities ADD COLUMN attribute_count INTEGER NOT NULL DEFAULT 0");
    }
    if (!names.has("updated_at")) {
      this.database.exec("ALTER TABLE entities ADD COLUMN updated_at TEXT NOT NULL DEFAULT ''");
    }
    this.database.exec(
      "CREATE INDEX IF NOT EXISTS idx_entities_category_pop ON entities (category, popularity DESC)"
    );
  }

  prepareStatements() {
    this.insertEntity = this.database.prepare(`
      INSERT OR REPLACE INTO entities (
        id,
        label,
        category,
        subcategory,
        popularity,
        trust_level,
        attribute_count,
        aliases,
        types,
        attributes,
        relationships,
        metadata,
        updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    this.deleteAttributes = this.database.prepare(
      "DELETE FROM attribute_index WHERE entity_id = ?"
    );
    this.deleteTypes = this.database.prepare(
      "DELETE FROM type_index WHERE entity_id = ?"
    );
    this.deleteAliases = this.database.prepare(
      "DELETE FROM alias_index WHERE entity_id = ?"
    );

    this.insertAttribute = this.database.prepare(`
      INSERT OR IGNORE INTO attribute_index (attribute, value, entity_id)
      VALUES (?, ?, ?)
    `);

    this.insertType = this.database.prepare(`
      INSERT OR IGNORE INTO type_index (type, entity_id)
      VALUES (?, ?)
    `);

    this.insertAlias = this.database.prepare(`
      INSERT OR IGNORE INTO alias_index (alias, entity_id)
      VALUES (?, ?)
    `);

    this.upsertFactStmt = this.database.prepare(`
      INSERT INTO entity_facts (entity_id, attribute, value, trust_level, support_count, oppose_count, source, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(entity_id, attribute) DO UPDATE SET
        value = CASE WHEN excluded.trust_level = 'trusted' OR entity_facts.trust_level != 'trusted' THEN excluded.value ELSE entity_facts.value END,
        trust_level = CASE WHEN entity_facts.trust_level = 'trusted' OR excluded.trust_level = 'trusted' THEN 'trusted' ELSE excluded.trust_level END,
        support_count = MAX(entity_facts.support_count, excluded.support_count),
        source = CASE WHEN entity_facts.trust_level = 'trusted' THEN entity_facts.source ELSE excluded.source END,
        updated_at = excluded.updated_at
    `);

    this.getEntityStatement = this.database.prepare("SELECT * FROM entities WHERE id = ?");
    this.getAllBoundedStatement = this.database.prepare("SELECT * FROM entities LIMIT ? OFFSET ?");
    this.getByCategoryBoundedStatement = this.database.prepare(
      "SELECT * FROM entities WHERE category = ? ORDER BY popularity DESC, id ASC LIMIT ? OFFSET ?"
    );
    this.getIdsStatement = this.database.prepare("SELECT id FROM entities LIMIT ?");
    this.countStatement = this.database.prepare("SELECT COUNT(*) AS count FROM entities");
    this.countByCategoryStatement = this.database.prepare(
      "SELECT COUNT(*) AS count FROM entities WHERE category = ?"
    );

    this.attributeStatement = this.database.prepare(`
      SELECT e.*
      FROM entities e
      INNER JOIN attribute_index a ON a.entity_id = e.id
      WHERE a.attribute = ? AND a.value = ?
      LIMIT ?
    `);

    this.attributeIdsStatement = this.database.prepare(`
      SELECT entity_id
      FROM attribute_index
      WHERE attribute = ? AND value = ?
      LIMIT ?
    `);

    this.typeStatement = this.database.prepare(`
      SELECT e.*
      FROM entities e
      INNER JOIN type_index t ON t.entity_id = e.id
      WHERE t.type = ?
      LIMIT ?
    `);

    this.typeIdsStatement = this.database.prepare(`
      SELECT entity_id
      FROM type_index
      WHERE type = ?
      LIMIT ?
    `);

    this.aliasStatement = this.database.prepare(`
      SELECT DISTINCT e.*
      FROM entities e
      LEFT JOIN alias_index a ON a.entity_id = e.id
      WHERE lower(e.label) = ? OR a.alias = ?
      LIMIT ?
    `);

    this.searchPrefixStatement = this.database.prepare(`
      SELECT DISTINCT e.*
      FROM entities e
      LEFT JOIN alias_index a ON a.entity_id = e.id
      WHERE lower(e.label) LIKE ? OR a.alias LIKE ?
      ORDER BY e.popularity DESC
      LIMIT ?
    `);

    this.insertCompletedGameStmt = this.database.prepare(`
      INSERT OR IGNORE INTO completed_games (
        session_id,
        category,
        target_name,
        target_key,
        target_entity_id,
        won,
        questions_asked,
        wrong_guesses,
        history_json,
        created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    this.getClaimStmt = this.database.prepare(
      "SELECT * FROM provisional_claims WHERE claim_key = ?"
    );
    this.upsertClaimStmt = this.database.prepare(`
      INSERT INTO provisional_claims (
        claim_key,
        entity_key,
        entity_label,
        category,
        attribute,
        attribute_value,
        question_text,
        positive_votes,
        negative_votes,
        sessions_json,
        promoted,
        updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(claim_key) DO UPDATE SET
        attribute_value = excluded.attribute_value,
        question_text = excluded.question_text,
        positive_votes = excluded.positive_votes,
        negative_votes = excluded.negative_votes,
        sessions_json = excluded.sessions_json,
        promoted = excluded.promoted,
        updated_at = excluded.updated_at
    `);
    this.getProvisionalClaimsStmt = this.database.prepare(
      "SELECT * FROM provisional_claims WHERE entity_key = ? LIMIT 100"
    );
    this.completedCountStmt = this.database.prepare("SELECT COUNT(*) AS count FROM completed_games");
    this.provisionalCountStmt = this.database.prepare(
      "SELECT COUNT(*) AS count FROM provisional_claims"
    );
  }

  saveEntity(entity) {
    this.database.exec("BEGIN");
    try {
      this.writeEntity(entity);
      this.database.exec("COMMIT");
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
  }

  saveMany(entities) {
    if (!entities || entities.length === 0) return;
    this.database.exec("BEGIN");
    try {
      for (const entity of entities) {
        this.writeEntity(entity);
      }
      this.database.exec("COMMIT");
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
  }

  writeEntity(entity) {
    this.entityRevision = (this.entityRevision || 0) + 1;
    entity = refreshImportedTraits(entity);
    this.deleteAttributes.run(entity.id);
    this.deleteTypes.run(entity.id);
    this.deleteAliases.run(entity.id);

    const category = inferCategoryFromEntity(entity);
    const subcategory = String(
      entity.subcategory || entity.metadata?.subcategory || (entity.types && entity.types[0]) || ""
    ).slice(0, 64);
    const popularity = Number(entity.metadata?.popularity ?? 0);
    const trustLevel = entity.metadata?.trustLevel || "trusted";
    const boolCount = Object.values(entity.attributes || {}).filter(
      (v) => v === true || v === false
    ).length;
    const nowIso = new Date().toISOString();
    const sourceLabel = Array.isArray(entity.metadata?.sources)
      ? entity.metadata.sources[0]?.name || entity.metadata.source || "seed"
      : entity.metadata?.source || "seed";

    this.insertEntity.run(
      entity.id,
      entity.label,
      category,
      subcategory,
      popularity,
      trustLevel,
      boolCount,
      JSON.stringify(entity.aliases || []),
      JSON.stringify(entity.types || []),
      JSON.stringify(entity.attributes || {}),
      JSON.stringify(entity.relationships || {}),
      JSON.stringify(entity.metadata || {}),
      nowIso
    );

    for (const [attribute, value] of Object.entries(entity.attributes || {})) {
      if (value === true || value === false) {
        this.insertAttribute.run(attribute, String(value), entity.id);
        this.upsertFactStmt.run(
          entity.id,
          attribute,
          String(value),
          trustLevel,
          1,
          0,
          sourceLabel,
          nowIso
        );
        continue;
      }

      if (typeof value === "string") {
        this.insertAttribute.run(attribute, value.toLowerCase(), entity.id);
        continue;
      }

      if (Array.isArray(value)) {
        for (const item of value) {
          this.insertAttribute.run(attribute, String(item).toLowerCase(), entity.id);
        }
      }
    }

    for (const type of entity.types || []) {
      this.insertType.run(type, entity.id);
    }

    this.indexNames(entity);
    for (const alias of entity.aliases || []) {
      const normalizedAlias = String(alias).toLowerCase().trim();
      if (normalizedAlias) {
        this.insertAlias.run(normalizedAlias, entity.id);
      }
    }
  }

  _filterValidEntities(rows, { category = null, limit = 500, includeInvalid = false, query = null } = {}) {
    const out = [];
    const seenCanonical = new Set();
    const targetCat = category && category !== "anything" ? category : null;

    for (const row of rows) {
      const entity = this.deserializeEntity(row, { category: targetCat, includeInvalid, query });
      if (!entity) continue;
      if (!includeInvalid) {
        const key = `${entity.category || "anything"}::${normalizeKey(entity.label)}`;
        if (seenCanonical.has(key)) continue;
        seenCanonical.add(key);
      }
      out.push(entity);
      if (out.length >= limit) break;
    }
    return out;
  }

  getEntity(id, { category = null, includeInvalid = false } = {}) {
    const row = this.getEntityStatement.get(id);
    return row ? this.deserializeEntity(row, { category, includeInvalid }) : null;
  }

  getBoundedEntities({ category = null, limit = 250, offset = 0, includeInvalid = false } = {}) {
    const safeLimit = Math.min(Math.max(Number(limit) || 250, 1), 2000);
    const safeOffset = Math.max(Number(offset) || 0, 0);
    const fetchLimit = includeInvalid ? safeLimit : Math.min(safeLimit * 2 + 20, 4000);
    const rows =
      category && category !== "anything"
        ? this.getByCategoryBoundedStatement.all(category, fetchLimit, safeOffset)
        : this.getAllBoundedStatement.all(fetchLimit, safeOffset);

    return this._filterValidEntities(rows, { category, limit: safeLimit, includeInvalid });
  }

  getAllEntities(limit = 5000, options = {}) {
    return this.getBoundedEntities({ limit, ...options });
  }

  getEntityIds(limit = 5000) {
    return this.getIdsStatement.all(Math.min(Math.max(Number(limit) || 5000, 1), 20000)).map((r) => r.id);
  }

  getEntityCount(category = null) {
    if (category && category !== "anything") {
      return Number(this.countByCategoryStatement.get(category)?.count || 0);
    }
    return Number(this.countStatement.get()?.count || 0);
  }

  getByAttribute(attribute, value, limit = 500, { category = null, includeInvalid = false } = {}) {
    const safeLimit = Math.min(Number(limit) || 500, 5000);
    const rows = this.attributeStatement.all(
      attribute,
      String(value).toLowerCase(),
      includeInvalid ? safeLimit : Math.min(safeLimit * 2 + 20, 5000)
    );
    return this._filterValidEntities(rows, { category, limit: safeLimit, includeInvalid });
  }

  getIdsByAttribute(attribute, value, limit = 1000) {
    return this.attributeIdsStatement
      .all(attribute, String(value).toLowerCase(), Math.min(limit, 10000))
      .map((row) => row.entity_id);
  }

  getByType(type, limit = 500, { category = null, includeInvalid = false } = {}) {
    const safeLimit = Math.min(Number(limit) || 500, 5000);
    const rows = this.typeStatement.all(
      type,
      includeInvalid ? safeLimit : Math.min(safeLimit * 2 + 20, 5000)
    );
    return this._filterValidEntities(rows, { category, limit: safeLimit, includeInvalid });
  }

  getIdsByType(type, limit = 1000) {
    return this.typeIdsStatement
      .all(type, Math.min(limit, 10000))
      .map((row) => row.entity_id);
  }

  indexNames(entity) {
    for (const name of [entity.label, ...(entity.aliases || [])]) {
      const key = lookupKey(name);
      if (key) this.insertAlias.run(key, entity.id);
    }
  }

  searchAlias(alias, limit = 25, { category = null, includeInvalid = false } = {}) {
    const q = String(alias || "").toLowerCase().trim();
    if (!q) return [];
    const safeLimit = Math.min(Math.max(Number(limit) || 25, 1), 200);
    const fetchLimit = includeInvalid ? safeLimit : Math.min(safeLimit * 3 + 10, 200);
    const exactRows = this.aliasStatement.all(q, q, fetchLimit);
    const exact = this._filterValidEntities(exactRows, {
      category,
      limit: safeLimit,
      includeInvalid,
      query: q,
    });
    if (exact.length > 0) return exact;
    const key = lookupKey(q);
    if (key) {
      const folded = this.database.prepare(
        "SELECT e.* FROM alias_index a JOIN entities e ON e.id=a.entity_id WHERE a.alias=? ORDER BY e.popularity DESC LIMIT ?"
      ).all(key, fetchLimit);
      const matches = this._filterValidEntities(folded, { category, limit: safeLimit, includeInvalid });
      if (matches.length) return matches;
    }
    const prefixRows = this.searchPrefixStatement.all(`%${q}%`, `%${q}%`, fetchLimit);
    return this._filterValidEntities(prefixRows, {
      category,
      limit: safeLimit,
      includeInvalid,
      query: q.includes(" ") ? q : null,
    });
  }

  queryCandidates({
    recoverOverlooked = false,
    category = null,
    observed, expanded,
    positiveAttrs = [],
    negativeAttrs = [],
    excludeIds = [],
    limit = 200,
    includeInvalid = false,
  } = {}) {
    const safeLimit = Math.min(Math.max(Number(limit) || 200, 1), 500);
    const targetCat = category && category !== "anything" ? category : null;
    const excludeSet = new Set(excludeIds);
    const evidence = retrievalEvidence(positiveAttrs, negativeAttrs, observed, expanded);
    if (evidence.length) {
      const { sql, args } = rankedQuery({
        evidence, category: targetCat, excluded: [...excludeSet], limit: -1,
      });
      // Cache only validated read models. Detect writes by this connection
      // and other processes independently, including migrations and sync.
      const { changes, version } = this.readVersion.get();
      if (changes !== this.lastChanges || version !== this.lastVersion) {
        this.profileCache.clear();
        this.lastChanges = changes;
        this.lastVersion = version;
      }
      const ranked = [];
      const seen = new Set();
      const statement = this.database.prepare(sql);
      let rows = statement.iterate(...args);
      let extra = 0;
      // Retain the full normal shortlist. Once it overflows, also consider
      // the best supported alternatives under a single mistaken answer.
      // Recovery only nominates candidates. Replay still scores every clue.
      if (recoverOverlooked && evidence.length >= 4) {
        const all = Array.from(rows);
        const reserve = all.slice(safeLimit).filter(row => row.recovery_score != null &&
          row.recovery_score > all[safeLimit - 1].rank_score)
          .sort((a, b) => b.recovery_score - a.recovery_score || b.rank_score - a.rank_score)
          .slice(0, Math.ceil(safeLimit / 10));
        rows = [...all.slice(0, safeLimit), ...reserve, ...all.slice(safeLimit)];
        extra = reserve.length;
      }
      for (const { id } of rows) {
        const cacheKey = (targetCat || "*") + ":" + id;
        let entity = !includeInvalid && this.profileCache.get(cacheKey);
        if (!entity) {
          entity = this.getEntity(id, { category: targetCat, includeInvalid });
          if (entity && !includeInvalid) {
            if (this.profileCache.size >= 2000) this.profileCache.delete(this.profileCache.keys().next().value);
            this.profileCache.set(cacheKey, entity);
          }
        }
        if (!entity) continue;
        const key = entity.category + "::" + normalizeKey(entity.label);
        if (!includeInvalid && seen.has(key)) continue;
        seen.add(key);
        ranked.push(structuredClone(entity));
        if (ranked.length >= safeLimit + extra) break;
      }
      return ranked;
    }

    const out = [];
    const seenIds = new Set();
    const seenCanonical = new Set();

    // For broad/diverse "anything" round start, fetch balanced high-popularity slices across categories
    if (!targetCat) {
      const cats = ["characters", "movies", "animals", "objects", "places", "brands", "food", "anything"];
      const perCat = Math.max(12, Math.ceil(safeLimit / cats.length));
      for (const c of cats) {
        const slice = this.getBoundedEntities({ category: c, limit: perCat, includeInvalid });
        for (const ent of slice) {
          if (seenIds.has(ent.id) || excludeSet.has(ent.id)) continue;
          const canonKey = `${ent.category || "anything"}::${normalizeKey(ent.label)}`;
          if (!includeInvalid && seenCanonical.has(canonKey)) continue;
          out.push(ent);
          seenIds.add(ent.id);
          seenCanonical.add(canonKey);
          if (out.length >= safeLimit) return out;
        }
      }
    }

    if (out.length < safeLimit) {
      const fill = this.getBoundedEntities({
        category: targetCat,
        limit: safeLimit - out.length + Math.min(excludeSet.size, 30) + 20,
        includeInvalid,
      });
      for (const ent of fill) {
        if (seenIds.has(ent.id) || excludeSet.has(ent.id)) continue;
        const canonKey = `${ent.category || "anything"}::${normalizeKey(ent.label)}`;
        if (!includeInvalid && seenCanonical.has(canonKey)) continue;
        out.push(ent);
        seenIds.add(ent.id);
        seenCanonical.add(canonKey);
        if (out.length >= safeLimit) break;
      }
    }

    return out;
  }

  recomputeMarginals() {
    const nowIso = new Date().toISOString();
    const rows = this.database
      .prepare(
        `SELECT e.category AS category,
                a.attribute AS attribute,
                SUM(CASE WHEN a.value = 'true' THEN 1 ELSE 0 END) AS true_count,
                SUM(CASE WHEN a.value = 'false' THEN 1 ELSE 0 END) AS false_count,
                SUM(CASE WHEN a.value = 'true' THEN (1.0 + MIN(e.popularity, 100) / 300.0) ELSE 0 END) AS pop_true,
                SUM(CASE WHEN a.value = 'false' THEN (1.0 + MIN(e.popularity, 100) / 300.0) ELSE 0 END) AS pop_false
         FROM attribute_index a
         INNER JOIN entities e ON e.id = a.entity_id
         GROUP BY e.category, a.attribute`
      )
      .all();

    const insertMarg = this.database.prepare(`
      INSERT OR REPLACE INTO question_marginals (
        category, attribute, true_count, false_count, pop_true, pop_false, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
    `);

    const anyAccum = new Map();
    this.database.exec("BEGIN");
    try {
      this.database.exec("DELETE FROM question_marginals");
      for (const r of rows) {
        insertMarg.run(
          r.category || "anything",
          r.attribute,
          Number(r.true_count || 0),
          Number(r.false_count || 0),
          Number(r.pop_true || 0),
          Number(r.pop_false || 0),
          nowIso
        );
        const prev = anyAccum.get(r.attribute) || { tc: 0, fc: 0, pt: 0, pf: 0 };
        prev.tc += Number(r.true_count || 0);
        prev.fc += Number(r.false_count || 0);
        prev.pt += Number(r.pop_true || 0);
        prev.pf += Number(r.pop_false || 0);
        anyAccum.set(r.attribute, prev);
      }
      for (const [attr, agg] of anyAccum.entries()) {
        if (rows.some((r) => r.category === "anything" && r.attribute === attr)) continue;
        insertMarg.run("anything", attr, agg.tc, agg.fc, agg.pt, agg.pf, nowIso);
      }
      this.database.exec("COMMIT");
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
    return rows.length;
  }

  getQuestionMarginals(category = "anything") {
    const rows = this.database
      .prepare("SELECT * FROM question_marginals WHERE category = ?")
      .all(category || "anything");
    const map = {};
    for (const r of rows) {
      map[r.attribute] = {
        trueCount: Number(r.true_count || 0),
        falseCount: Number(r.false_count || 0),
        popTrue: Number(r.pop_true || 0),
        popFalse: Number(r.pop_false || 0),
      };
    }
    return map;
  }

  getCoverageStats() {
    const byCat = this.database
      .prepare(
        `SELECT category,
                COUNT(*) AS entity_count,
                AVG(attribute_count) AS avg_attrs,
                SUM(CASE WHEN attribute_count >= 4 THEN 1 ELSE 0 END) AS rich_count
         FROM entities
         GROUP BY category
         ORDER BY entity_count DESC`
      )
      .all();
    return byCat.map((r) => ({
      category: r.category,
      entityCount: Number(r.entity_count || 0),
      avgAttributes: Number((Number(r.avg_attrs || 0)).toFixed(2)),
      richCount: Number(r.rich_count || 0),
    }));
  }

  recordCompletedGame(round) {
    this.database.exec("BEGIN IMMEDIATE");
    try {
      const result = this._applyCompletedRound(round);
      this.database.exec("COMMIT");
      return result;
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
  }

  _applyCompletedRound({
    sessionId,
    category,
    targetName,
    targetEntityId = null,
    won = false,
    questionsAsked = 0,
    wrongGuesses = 0,
    history = [],
  }) {
    const cleanTarget = String(targetName || "").trim();
    if (!cleanTarget) return null;
    const targetKey = normalizeClaimKey(cleanTarget);
    if (!targetKey) return null;
    const nowIso = new Date().toISOString();

    const inserted = this.insertCompletedGameStmt.run(
      sessionId || `game_${Date.now()}`,
      category || "anything",
      cleanTarget,
      targetKey,
      targetEntityId,
      won ? 1 : 0,
      Number(questionsAsked) || 0,
      Number(wrongGuesses) || 0,
      JSON.stringify(history || []),
      nowIso
    );
    if (inserted.changes === 0) return { targetKey, targetEntityId, promotedAttributes: [], duplicate: true };
    if(targetEntityId)this.entityRevision=(this.entityRevision||0)+1;

    const promotedAttributes = [];
    const entity = targetEntityId ? this.getEntity(targetEntityId) : null;
    const observations = new Map();
    for (const item of history || []) {
      const attr = item?.attribute || normalizeClaimKey(item?.question);
      if (!attr || !/^[a-z0-9_]{1,80}$/i.test(attr) ||
          /^(?:dyn_\d+|q_\d+|constructor$|prototype$|__proto__$)/i.test(attr)) continue;
      if (attr.startsWith('spelling_')) continue;
      const answer = normalizeAnswer(item.answer);
      if (observations.has(attr)) {
        if (observations.get(attr).answer !== answer) observations.get(attr).answer = "UNKNOWN";
        continue;
      }
      observations.set(attr, { item, answer });
    }
    let changed = false;
    for (const [attr, { item, answer }] of observations) {
      const trusted = entity?.attributes?.[attr];
      const strong = answer === "YES" || answer === "NO";
      const conflict = strong && typeof trusted === "boolean" &&
        !entity?.metadata?.learnedAttributeKeys?.includes(attr) && trusted !== (answer === "YES");
      this.learning.recordQuestionOutcome({
        attribute: attr, category, answer, hadContradiction: conflict,
        informationGain: answer === "UNKNOWN" ? 0 : Number(item.informationGain || 0),
      });
      if (answer === "UNKNOWN") continue;

      const claimKey = `v2::${category || "anything"}::${targetEntityId || targetKey}::${attr}`;
      const existing = this.getClaimStmt.get(claimKey);
      const sessions = existing ? JSON.parse(existing.sessions_json) : [];
      if (sessionId && sessions.includes(sessionId)) {
        continue;
      }

      if (sessionId) sessions.push(sessionId);
      // Tentative answers supply partial evidence, never a full vote.
      const weight = strong ? 1 : 0.5;
      const posVotes = Number(existing?.positive_votes || 0) + (answer.endsWith("YES") ? weight : 0);
      const negVotes = Number(existing?.negative_votes || 0) + (answer.endsWith("NO") ? weight : 0);
      // A newly resolved public identity can corroborate older anonymous
      // observations. Keep their counters separate to avoid replaying votes.
      const prior = entity && targetEntityId !== targetKey && entity.label === cleanTarget
        ? this.getClaimStmt.get("v2::" + (category || "anything") + "::" + targetKey + "::" + attr)
        : null;
      const positive = posVotes + Number(prior?.positive_votes || 0);
      const negative = negVotes + Number(prior?.negative_votes || 0);
      const netSupport = Math.abs(positive - negative);
      const distinctSessions = new Set([...sessions, ...JSON.parse(prior?.sessions_json || "[]")]).size;

      // Require >= 2 independent sessions with clear net consensus before marking claim corroborated
      const majority = Math.max(positive, negative) / (positive + negative);
      const canCorroborateClaim = distinctSessions >= 2 && netSupport >= 2 && majority >= 0.75;
      const canModifyEntityAttribute =
        canCorroborateClaim && Boolean(targetEntityId) &&
        ((won && distinctSessions >= 2 && netSupport >= 2) ||
          (distinctSessions >= 3 && netSupport >= 3));
      const consensusBool = positive > negative;

      this.upsertClaimStmt.run(
        claimKey,
        targetKey,
        cleanTarget,
        category || "anything",
        attr,
        String(consensusBool),
        String(item.question || attr).slice(0, 200),
        posVotes,
        negVotes,
        JSON.stringify(sessions.slice(-25)),
        canCorroborateClaim ? 1 : 0,
        nowIso
      );

      // Withdraw a disputed crowd assertion without modifying any sourced fact.
      if (entity?.metadata?.learnedAttributeKeys?.includes(attr) &&
          (!canCorroborateClaim || entity.attributes[attr] !== consensusBool)) {
        delete entity.attributes[attr];
        delete entity.metadata.attributeReliability?.[attr];
        delete entity.metadata.learnedQuestions?.[attr];
        entity.metadata.learnedAttributeKeys = entity.metadata.learnedAttributeKeys.filter(key => key !== attr);
        changed = true;
      }
      if (canModifyEntityAttribute && (posVotes === negVotes ? false : (posVotes > negVotes) === consensusBool)) {
        if (entity && item.attribute) {
          const existingVal = entity.attributes?.[item.attribute];
          const isCuratedTrust =
            entity.metadata?.trustLevel === "trusted" ||
            entity.metadata?.trustLevel === "verified_external";
          const previouslyLearned = entity.metadata?.learnedAttributeKeys?.includes(item.attribute);
          // Never overwrite an established curated boolean attribute on weak/unverified crowd noise
          if (typeof existingVal !== "boolean" || (existingVal === consensusBool && previouslyLearned) ||
              ((!isCuratedTrust || previouslyLearned) && netSupport >= 4)) {
            entity.attributes[item.attribute] = consensusBool;
            // Preserve existing trust level; unverified player claims never self-upgrade to verified_external
            entity.metadata = {
              ...entity.metadata,
              trustLevel: entity.metadata?.trustLevel || "provisional",
              hasLearnedFacts: true,
              ...(typeof existingVal !== "boolean" || previouslyLearned ? {
                learnedAttributeKeys: [...new Set([...(entity.metadata?.learnedAttributeKeys || []), item.attribute])],
                attributeReliability: {
                  ...entity.metadata?.attributeReliability,
                  [item.attribute]: Math.min(0.9, (2 + Math.max(positive, negative)) / (4 + positive + negative)),
                },
              } : {}),
              ...(typeof item.question === "string" && item.question.endsWith("?") && item.question.length <= 160 ? {
                learnedQuestions: { ...entity.metadata?.learnedQuestions, [item.attribute]: item.question },
              } : {}),
            };
            promotedAttributes.push({ attribute: item.attribute, value: consensusBool });
          }
        }
      }
    }
    if (entity && (changed || promotedAttributes.length)) this.writeEntity(entity);

    return {
      targetKey,
      targetEntityId,
      promotedAttributes,
    };
  }

  getProvisionalClaimsForEntity(targetName) {
    const key = normalizeClaimKey(targetName);
    if (!key) return [];
    return this.getProvisionalClaimsStmt.all(key).map((row) => ({
      claimKey: row.claim_key,
      entityLabel: row.entity_label,
      attribute: row.attribute,
      attributeValue: row.attribute_value === "true",
      positiveVotes: Number(row.positive_votes),
      negativeVotes: Number(row.negative_votes),
      promoted: Boolean(row.promoted),
    }));
  }

  getProvisionalClaimRowsForEntity(targetName) {
    const key = normalizeClaimKey(targetName);
    if (!key) return [];
    return this.getProvisionalClaimsStmt.all(key);
  }

  mergeProvisionalClaims(remoteRows = []) {
    if (!Array.isArray(remoteRows) || remoteRows.length === 0) return 0;
    let mergedCount = 0;
    this.database.exec("BEGIN");
    try {
      for (const row of remoteRows) {
        if (!row?.claim_key || !row?.entity_key || !row?.attribute) continue;
        // V2 claims are projections of completed rounds, never last-writer-wins counters.
        if (row.claim_key.startsWith("v2::")) continue;
        const existing = this.getClaimStmt.get(row.claim_key);
        const remoteSessions = Array.isArray(row.sessions_json)
          ? row.sessions_json
          : JSON.parse(row.sessions_json || "[]");
        const localSessions = existing ? JSON.parse(existing.sessions_json || "[]") : [];
        const combinedSessions = [...new Set([...localSessions, ...remoteSessions])].slice(-25);

        const posVotes = existing
          ? Math.max(Number(existing.positive_votes || 0), Number(row.positive_votes || 0))
          : Number(row.positive_votes || 0);
        const negVotes = existing
          ? Math.max(Number(existing.negative_votes || 0), Number(row.negative_votes || 0))
          : Number(row.negative_votes || 0);
        const netSupport = Math.abs(posVotes - negVotes);
        const promoted =
          Number(existing?.promoted || 0) ||
          Number(row.promoted || 0) ||
          (combinedSessions.length >= 2 && netSupport >= 2 ? 1 : 0);

        this.upsertClaimStmt.run(
          row.claim_key,
          row.entity_key,
          row.entity_label || existing?.entity_label || row.entity_key,
          row.category || existing?.category || "anything",
          row.attribute,
          posVotes >= negVotes ? "true" : "false",
          row.question_text || existing?.question_text || row.attribute,
          posVotes,
          negVotes,
          JSON.stringify(combinedSessions),
          promoted ? 1 : 0,
          row.updated_at || existing?.updated_at || new Date().toISOString()
        );
        mergedCount++;
      }
      this.database.exec("COMMIT");
      return mergedCount;
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
  }

  getLearnedEntities(limit = 250) {
    const safeLimit = Math.min(Math.max(Number(limit) || 250, 1), 1000);
    const rows = this.database
      .prepare(
        "SELECT * FROM entities WHERE id NOT LIKE 'seed_%' OR metadata LIKE '%\"hasLearnedFacts\":true%' ORDER BY updated_at DESC LIMIT ?"
      )
      .all(safeLimit);
    return this._filterValidEntities(rows, { limit: safeLimit, includeInvalid: false });
  }

  deserializeEntity(row, { category = null, includeInvalid = false, query = null } = {}) {
    const parsed = safeDeserializeEntityRow(row);
    if (!parsed.valid) return null;
    if (!includeInvalid) {
      const check = validateStoredEntity(parsed.entity, category, { query });
      if (!check.valid) return null;
    }
    return parsed.entity;
  }

  getQuarantinedEntities(limit = 200) {
    return this.database
      .prepare("SELECT id, label, category, reason, entity_json, quarantined_at FROM quarantined_entities ORDER BY quarantined_at DESC LIMIT ?")
      .all(Math.min(Math.max(Number(limit) || 200, 1), 2000))
      .map((row) => ({
        id: row.id,
        label: row.label,
        category: row.category,
        reason: row.reason,
        quarantinedAt: row.quarantined_at,
      }));
  }

  getMigrationStatus() {
    return this.database
      .prepare("SELECT name, applied_at, details_json FROM schema_migrations ORDER BY applied_at DESC")
      .all()
      .map((row) => ({
        name: row.name,
        appliedAt: row.applied_at,
        details: JSON.parse(row.details_json || "{}"),
      }));
  }

  runMigrations(options = {}) {
    return runKnowledgeStorageMigrations(this, options);
  }

  stats() {
    const quarantinedCount = Number(
      this.database.prepare("SELECT COUNT(*) AS count FROM quarantined_entities").get()?.count || 0
    );
    return {
      entities: this.getEntityCount(),
      quarantinedEntities: quarantinedCount,
      completedGames: Number(this.completedCountStmt.get()?.count || 0),
      provisionalClaims: Number(this.provisionalCountStmt.get()?.count || 0),
    };
  }

  close() {
    this.database.close();
  }
}
