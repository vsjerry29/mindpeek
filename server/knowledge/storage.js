import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const DEFAULT_KNOWLEDGE_DB_PATH = path.resolve("server/data/knowledge.db");

function inferCategoryFromEntity(entity) {
  if (entity.category) return entity.category;
  const types = new Set(entity.types || []);
  const attrs = entity.attributes || {};
  if (types.has("animal") || attrs.animal) return "animals";
  if (types.has("food") || attrs.food || attrs.cuisine || attrs.dish) return "food";
  if (types.has("place") || attrs.place || attrs.country || attrs.landmark) return "places";
  if (types.has("work") || attrs.movie || attrs.tv_series) return "movies";
  if (types.has("organization") || attrs.brand) return "brands";
  if (types.has("object") || attrs.physical_object) return "objects";
  if (types.has("human") || types.has("fictional_character") || attrs.human || attrs.fictional) {
    return "characters";
  }
  return "anything";
}

function normalizeClaimKey(text) {
  return String(text || "")
    .trim()
    .toLowerCase()
    .replace(/^(a|an|the)\s+/i, "")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

export class KnowledgeStorage {
  constructor(databasePath = DEFAULT_KNOWLEDGE_DB_PATH) {
    if (databasePath !== ":memory:") {
      fs.mkdirSync(path.dirname(databasePath), { recursive: true });
    }
    this.database = new DatabaseSync(databasePath);

    this.database.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;

      CREATE TABLE IF NOT EXISTS entities (
        id TEXT PRIMARY KEY,
        label TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT 'anything',
        popularity REAL NOT NULL DEFAULT 0,
        trust_level TEXT NOT NULL DEFAULT 'trusted',
        aliases TEXT NOT NULL,
        types TEXT NOT NULL,
        attributes TEXT NOT NULL,
        relationships TEXT NOT NULL,
        metadata TEXT NOT NULL,
        updated_at TEXT NOT NULL DEFAULT ''
      );

      CREATE INDEX IF NOT EXISTS idx_entities_category_pop
      ON entities (category, popularity DESC);

      CREATE INDEX IF NOT EXISTS idx_entities_label_lower
      ON entities (lower(label));

      CREATE TABLE IF NOT EXISTS attribute_index (
        attribute TEXT NOT NULL,
        value TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        PRIMARY KEY (attribute, value, entity_id)
      );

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
    `);

    this.migrateExistingSchema();
    this.prepareStatements();
  }

  migrateExistingSchema() {
    const cols = this.database.prepare("PRAGMA table_info(entities)").all();
    const names = new Set(cols.map((c) => c.name));
    if (!names.has("category")) {
      this.database.exec("ALTER TABLE entities ADD COLUMN category TEXT NOT NULL DEFAULT 'anything'");
    }
    if (!names.has("popularity")) {
      this.database.exec("ALTER TABLE entities ADD COLUMN popularity REAL NOT NULL DEFAULT 0");
    }
    if (!names.has("trust_level")) {
      this.database.exec("ALTER TABLE entities ADD COLUMN trust_level TEXT NOT NULL DEFAULT 'trusted'");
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
        popularity,
        trust_level,
        aliases,
        types,
        attributes,
        relationships,
        metadata,
        updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
      INSERT OR REPLACE INTO completed_games (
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
    this.deleteAttributes.run(entity.id);
    this.deleteTypes.run(entity.id);
    this.deleteAliases.run(entity.id);

    const category = inferCategoryFromEntity(entity);
    const popularity = Number(entity.metadata?.popularity ?? 0);
    const trustLevel = entity.metadata?.trustLevel || "trusted";
    const nowIso = new Date().toISOString();
    const sourceLabel = Array.isArray(entity.metadata?.sources)
      ? entity.metadata.sources[0]?.name || entity.metadata.source || "seed"
      : entity.metadata?.source || "seed";

    this.insertEntity.run(
      entity.id,
      entity.label,
      category,
      popularity,
      trustLevel,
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

    for (const alias of entity.aliases || []) {
      const normalizedAlias = String(alias).toLowerCase().trim();
      if (normalizedAlias) {
        this.insertAlias.run(normalizedAlias, entity.id);
      }
    }
  }

  getEntity(id) {
    const row = this.getEntityStatement.get(id);
    return row ? this.deserializeEntity(row) : null;
  }

  getBoundedEntities({ category = null, limit = 250, offset = 0 } = {}) {
    const safeLimit = Math.min(Math.max(Number(limit) || 250, 1), 2000);
    const safeOffset = Math.max(Number(offset) || 0, 0);
    if (category && category !== "anything") {
      return this.getByCategoryBoundedStatement
        .all(category, safeLimit, safeOffset)
        .map((row) => this.deserializeEntity(row));
    }
    return this.getAllBoundedStatement
      .all(safeLimit, safeOffset)
      .map((row) => this.deserializeEntity(row));
  }

  getAllEntities(limit = 5000) {
    return this.getBoundedEntities({ limit });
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

  getByAttribute(attribute, value, limit = 500) {
    return this.attributeStatement
      .all(attribute, String(value).toLowerCase(), Math.min(limit, 5000))
      .map((row) => this.deserializeEntity(row));
  }

  getIdsByAttribute(attribute, value, limit = 1000) {
    return this.attributeIdsStatement
      .all(attribute, String(value).toLowerCase(), Math.min(limit, 10000))
      .map((row) => row.entity_id);
  }

  getByType(type, limit = 500) {
    return this.typeStatement
      .all(type, Math.min(limit, 5000))
      .map((row) => this.deserializeEntity(row));
  }

  getIdsByType(type, limit = 1000) {
    return this.typeIdsStatement
      .all(type, Math.min(limit, 10000))
      .map((row) => row.entity_id);
  }

  searchAlias(alias, limit = 25) {
    const q = String(alias || "").toLowerCase().trim();
    if (!q) return [];
    const exact = this.aliasStatement.all(q, q, limit).map((r) => this.deserializeEntity(r));
    if (exact.length > 0) return exact;
    return this.searchPrefixStatement
      .all(`%${q}%`, `%${q}%`, limit)
      .map((r) => this.deserializeEntity(r));
  }

  queryCandidates({
    category = null,
    positiveAttrs = [],
    negativeAttrs = [],
    excludeIds = [],
    limit = 200,
  } = {}) {
    const safeLimit = Math.min(Math.max(Number(limit) || 200, 1), 500);
    const excludeSet = new Set(excludeIds);
    const scoreById = new Map();

    const bump = (id, delta) => {
      if (excludeSet.has(id)) return;
      scoreById.set(id, (scoreById.get(id) || 0) + delta);
    };

    for (const attr of positiveAttrs) {
      for (const id of this.getIdsByAttribute(attr, true, 600)) {
        bump(id, 3);
      }
      for (const id of this.getIdsByAttribute(attr, false, 600)) {
        bump(id, -4);
      }
    }

    for (const attr of negativeAttrs) {
      for (const id of this.getIdsByAttribute(attr, false, 600)) {
        bump(id, 2);
      }
      for (const id of this.getIdsByAttribute(attr, true, 600)) {
        bump(id, -4);
      }
    }

    const rankedIds = [...scoreById.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, safeLimit * 2)
      .map(([id]) => id);

    const out = [];
    const seen = new Set();

    for (const id of rankedIds) {
      const ent = this.getEntity(id);
      if (!ent || excludeSet.has(ent.id)) continue;
      if (category && category !== "anything" && ent.category !== category) continue;
      out.push(ent);
      seen.add(ent.id);
      if (out.length >= safeLimit) return out;
    }

    if (out.length < safeLimit) {
      const fill = this.getBoundedEntities({
        category: category && category !== "anything" ? category : null,
        limit: safeLimit - out.length + excludeSet.size + seen.size,
      });
      for (const ent of fill) {
        if (seen.has(ent.id) || excludeSet.has(ent.id)) continue;
        out.push(ent);
        seen.add(ent.id);
        if (out.length >= safeLimit) break;
      }
    }

    return out;
  }

  recordCompletedGame({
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
    const nowIso = new Date().toISOString();

    this.insertCompletedGameStmt.run(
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

    const promotedAttributes = [];
    for (const item of history || []) {
      const answer = item.answer;
      if (answer !== "Yes" && answer !== "No") continue;
      const attr = item.attribute || normalizeClaimKey(item.question);
      if (!attr || attr.length > 80) continue;

      const claimKey = `${targetKey}::${attr}`;
      const existing = this.getClaimStmt.get(claimKey);
      const sessions = existing ? JSON.parse(existing.sessions_json) : [];
      if (sessionId && sessions.includes(sessionId)) {
        continue;
      }

      if (sessionId) sessions.push(sessionId);
      const posVotes = Number(existing?.positive_votes || 0) + (answer === "Yes" ? 1 : 0);
      const negVotes = Number(existing?.negative_votes || 0) + (answer === "No" ? 1 : 0);
      const netSupport = Math.abs(posVotes - negVotes);
      const distinctSessions = sessions.length;

      // Require >= 2 independent sessions with clear net consensus before promoting
      const canPromote = distinctSessions >= 2 && netSupport >= 2;
      const consensusBool = posVotes > negVotes;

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
        canPromote ? 1 : Number(existing?.promoted || 0),
        nowIso
      );

      if (canPromote && targetEntityId) {
        const entity = this.getEntity(targetEntityId);
        if (entity && item.attribute) {
          entity.attributes[item.attribute] = consensusBool;
          entity.metadata = {
            ...entity.metadata,
            trustLevel:
              entity.metadata?.trustLevel === "trusted" ? "trusted" : "verified_external",
          };
          this.saveEntity(entity);
          promotedAttributes.push({ attribute: item.attribute, value: consensusBool });
        }
      }
    }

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

  deserializeEntity(row) {
    return {
      id: row.id,
      label: row.label,
      category: row.category || "anything",
      aliases: JSON.parse(row.aliases),
      types: JSON.parse(row.types),
      attributes: JSON.parse(row.attributes),
      relationships: JSON.parse(row.relationships),
      metadata: JSON.parse(row.metadata),
    };
  }

  stats() {
    return {
      entities: this.getEntityCount(),
      completedGames: Number(this.completedCountStmt.get()?.count || 0),
      provisionalClaims: Number(this.provisionalCountStmt.get()?.count || 0),
    };
  }

  close() {
    this.database.close();
  }
}
