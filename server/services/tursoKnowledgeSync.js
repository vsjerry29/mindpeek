import { retrievalEvidence, rankedQuery } from "../knowledge/retrieval.js";
import { validateStoredEntity } from "../knowledge/migration.js";
import { normalizeKey } from "../knowledge/normalizer.js";

const DEFAULT_SYNC_TTL_MS = 5 * 60 * 1000;
const MAX_REMOTE_ENTITIES = 250;
const MAX_REMOTE_CLAIMS = 400;

/**
 * Persists learned knowledge (discovered/enriched entities, completed game records,
 * provisional multi-session claims, learning stats, calibration outcomes, discovery cache,
 * and long provider cooldowns) across stateless Vercel serverless instances via Turso.
 */
export class TursoKnowledgeSync {
  constructor({
    tursoClient = null,
    knowledgeBase,
    syncTtlMs = DEFAULT_SYNC_TTL_MS,
    onHydrateDiscoveryCache = null,
    onHydrateProviderCooldowns = null,
    exportDiscoveryCacheFn = null,
    exportProviderCooldownsFn = null,
  } = {}) {
    this.turso = tursoClient;
    this.knowledgeBase = knowledgeBase;
    this.syncTtlMs = syncTtlMs;
    this.onHydrateDiscoveryCache = onHydrateDiscoveryCache;
    this.onHydrateProviderCooldowns = onHydrateProviderCooldowns;
    this.exportDiscoveryCacheFn = exportDiscoveryCacheFn;
    this.exportProviderCooldownsFn = exportProviderCooldownsFn;

    this.remoteReady = false;
    this.lastSyncedAt = 0;
    this.lastSyncStats = {
      hydratedEntities: 0,
      hydratedClaims: 0,
      hydratedStats: 0,
    };
    this.remoteMarginalsCache = new Map();
    this.turnQueryCache = new Map();
    this.lastError = null;
    this._syncPromise = null;
    this._initPromise = null;
  }

  get enabled() {
    return Boolean(this.turso?.enabled && this.knowledgeBase);
  }

  _recordOutcome(ok, error = null) {
    if (ok) {
      this.lastError = null;
      return;
    }
    this.lastError = String(error?.message || "Unknown Turso knowledge sync error").slice(0, 160);
  }

  getStatus() {
    return {
      enabled: this.enabled,
      remoteReady: this.remoteReady,
      lastSyncedAt: this.lastSyncedAt ? new Date(this.lastSyncedAt).toISOString() : null,
      lastSyncStats: { ...this.lastSyncStats },
      lastError: this.lastError,
    };
  }

  async initRemote() {
    if (!this.enabled) return false;
    if (this.remoteReady) return true;
    if (this._initPromise) return this._initPromise;

    this._initPromise = (async () => {
      try {
        await this.turso.executeBatch([
          {
            sql: `CREATE TABLE IF NOT EXISTS kb_entities (
              id TEXT PRIMARY KEY,
              label TEXT NOT NULL,
              category TEXT NOT NULL DEFAULT 'anything',
              popularity REAL NOT NULL DEFAULT 0,
              trust_level TEXT NOT NULL DEFAULT 'provisional',
              entity_json TEXT NOT NULL,
              updated_at TEXT NOT NULL,
              canonical_key TEXT NOT NULL DEFAULT '',
              subcategory TEXT NOT NULL DEFAULT '',
              attribute_count INTEGER NOT NULL DEFAULT 0
            )`,
          },
          {
            sql: `CREATE TABLE IF NOT EXISTS kb_attribute_index (
              category TEXT NOT NULL,
              attribute TEXT NOT NULL,
              value TEXT NOT NULL,
              popularity REAL NOT NULL DEFAULT 0,
              entity_id TEXT NOT NULL,
              PRIMARY KEY (category, attribute, value, entity_id)
            )`,
          },
          {
            sql: `CREATE TABLE IF NOT EXISTS kb_alias_index (
              alias_key TEXT NOT NULL,
              category TEXT NOT NULL,
              entity_id TEXT NOT NULL,
              PRIMARY KEY (alias_key, category, entity_id)
            )`,
          },
          {
            sql: `CREATE TABLE IF NOT EXISTS kb_question_marginals (
              category TEXT NOT NULL,
              attribute TEXT NOT NULL,
              true_count INTEGER NOT NULL DEFAULT 0,
              false_count INTEGER NOT NULL DEFAULT 0,
              pop_true REAL NOT NULL DEFAULT 0,
              pop_false REAL NOT NULL DEFAULT 0,
              updated_at TEXT NOT NULL,
              PRIMARY KEY (category, attribute)
            )`,
          },
          {
            sql: `CREATE TABLE IF NOT EXISTS kb_canonical_questions (
              question_id TEXT PRIMARY KEY,
              semantic_predicate TEXT NOT NULL,
              relationship TEXT NOT NULL,
              category TEXT NOT NULL DEFAULT 'anything',
              dimension TEXT NOT NULL DEFAULT 'general',
              parent_id TEXT,
              question_text TEXT NOT NULL,
              base_reliability REAL NOT NULL DEFAULT 0.9
            )`,
          },
          {
            sql: `CREATE TABLE IF NOT EXISTS kb_provisional_claims (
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
            )`,
          },
          {
            sql: `CREATE TABLE IF NOT EXISTS kb_completed_games (
              session_id TEXT PRIMARY KEY,
              category TEXT NOT NULL,
              target_name TEXT NOT NULL,
              target_key TEXT NOT NULL,
              target_entity_id TEXT,
              won INTEGER NOT NULL,
              questions_asked INTEGER NOT NULL,
              wrong_guesses INTEGER NOT NULL DEFAULT 0,
              history_json TEXT NOT NULL,
              created_at TEXT NOT NULL
            )`,
          },
          {
            sql: "CREATE INDEX IF NOT EXISTS idx_kb_round_unresolved ON kb_completed_games(target_name, category, session_id) WHERE target_entity_id IS NULL",
          },
          {
            sql: "CREATE INDEX IF NOT EXISTS idx_kb_round_target ON kb_completed_games(target_entity_id, category, session_id)",
          },
          {
            sql: "CREATE INDEX IF NOT EXISTS idx_kb_attr_entity ON kb_attribute_index(entity_id, attribute)",
          },
          {
            sql: `CREATE TABLE IF NOT EXISTS kb_learning_state (
              state_key TEXT PRIMARY KEY,
              payload_json TEXT NOT NULL,
              updated_at TEXT NOT NULL
            )`,
          },
        ]);
        try {
          const info = await this.turso.execute("SELECT name FROM pragma_table_info('kb_entities')");
          const cols = new Set((info?.rows || []).map((r) => r.name));
          if (cols.size > 0) {
            const alters = [];
            if (!cols.has("canonical_key")) {
              alters.push({ sql: "ALTER TABLE kb_entities ADD COLUMN canonical_key TEXT NOT NULL DEFAULT ''" });
            }
            if (!cols.has("subcategory")) {
              alters.push({ sql: "ALTER TABLE kb_entities ADD COLUMN subcategory TEXT NOT NULL DEFAULT ''" });
            }
            if (!cols.has("attribute_count")) {
              alters.push({ sql: "ALTER TABLE kb_entities ADD COLUMN attribute_count INTEGER NOT NULL DEFAULT 0" });
            }
            alters.push({ sql: "CREATE INDEX IF NOT EXISTS idx_kb_ent_cat_pop ON kb_entities (category, popularity DESC)" });
            alters.push({ sql: "CREATE INDEX IF NOT EXISTS idx_kb_attr_pop ON kb_attribute_index (category, attribute, value, popularity DESC)" });
            alters.push({ sql: "CREATE INDEX IF NOT EXISTS idx_kb_attr_lookup ON kb_attribute_index (attribute, category, entity_id)" });
            if (alters.length > 0) {
              await this.turso.executeBatch(alters);
            }
          }
        } catch {
          // Ignore optional index/migration on unit mocks
        }
        this.remoteReady = true;
        this._recordOutcome(true);
        return true;
      } catch (error) {
        this._recordOutcome(false, error);
        throw error;
      } finally {
        this._initPromise = null;
      }
    })();

    return this._initPromise;
  }

  async syncFromRemote({ force = false } = {}) {
    if (!this.enabled) return false;
    const now = Date.now();
    if (!force && this.lastSyncedAt > 0 && now - this.lastSyncedAt < this.syncTtlMs) {
      return true;
    }
    if (this._syncPromise) return this._syncPromise;

    this._syncPromise = (async () => {
      try {
        await this.initRemote();
        const outputs = await this.turso.executeBatch([
          {
            sql: "SELECT entity_json FROM kb_entities WHERE id NOT LIKE 'wd_%' ORDER BY updated_at DESC LIMIT ?",
            args: [MAX_REMOTE_ENTITIES],
          },
          {
            sql: "SELECT * FROM kb_provisional_claims ORDER BY updated_at DESC LIMIT ?",
            args: [MAX_REMOTE_CLAIMS],
          },
          {
            sql: "SELECT state_key, payload_json FROM kb_learning_state LIMIT 10",
            args: [],
          },
          {
            sql: `SELECT g.*, e.entity_json
              FROM kb_completed_games g LEFT JOIN kb_entities e ON e.id = g.target_entity_id
              ORDER BY g.created_at DESC, g.session_id DESC LIMIT ?`,
            args: [96],
          },
        ]);

        const entityRows = outputs?.[0]?.rows || [];
        const claimRows = outputs?.[1]?.rows || [];
        const stateRows = outputs?.[2]?.rows || [];
        const roundRows = outputs?.[3]?.rows || [];

        const validEntities = [];
        for (const row of entityRows) {
          try {
            const parsed = JSON.parse(row.entity_json);
            if (validateStoredEntity(parsed, parsed.category).valid) {
              validEntities.push(this._preserveLearning(parsed, this.knowledgeBase.get?.(parsed.id)));
            }
          } catch {
            // Skip malformed remote row
          }
        }

        if (validEntities.length > 0 && this.knowledgeBase?.storage?.saveMany) {
          this.knowledgeBase.storage.saveMany(validEntities);
        }

        if (claimRows.length > 0 && this.knowledgeBase?.storage?.mergeProvisionalClaims) {
          this.knowledgeBase.storage.mergeProvisionalClaims(claimRows);
        }
        for (const round of [...roundRows].reverse()) {
          try {
            if (round.entity_json && round.target_entity_id && !this.knowledgeBase.get(round.target_entity_id)) {
              const entity = JSON.parse(round.entity_json);
              if (validateStoredEntity(entity, round.category).valid) this.knowledgeBase.add(entity);
            }
            const history = JSON.parse(round.history_json || "[]");
            if (Array.isArray(history)) this.knowledgeBase.recordCompletedGame({
              sessionId: round.session_id, category: round.category, targetName: round.target_name,
              targetEntityId: round.target_entity_id, won: Boolean(round.won), history,
              questionsAsked: round.questions_asked, wrongGuesses: round.wrong_guesses,
            });
          } catch {
            // Keep syncing when a legacy round has an invalid payload.
          }
        }

        let hydratedStats = 0;
        const learningImport = {
          questionStats: [],
          answerReliability: [],
          calibrationOutcomes: [],
        };

        for (const row of stateRows) {
          try {
            const payload = JSON.parse(row.payload_json || "{}");
            if (row.state_key === "stats") {
              learningImport.questionStats = Array.isArray(payload.questionStats)
                ? payload.questionStats
                : [];
              learningImport.answerReliability = Array.isArray(payload.answerReliability)
                ? payload.answerReliability
                : [];
              hydratedStats +=
                learningImport.questionStats.length + learningImport.answerReliability.length;
            } else if (row.state_key === "calibration") {
              learningImport.calibrationOutcomes = Array.isArray(payload.outcomes)
                ? payload.outcomes
                : [];
              hydratedStats += learningImport.calibrationOutcomes.length;
            } else if (
              row.state_key === "discovery_cache" &&
              typeof this.onHydrateDiscoveryCache === "function" &&
              Array.isArray(payload.entries)
            ) {
              this.onHydrateDiscoveryCache(payload.entries);
            } else if (
              row.state_key === "provider_cooldowns" &&
              typeof this.onHydrateProviderCooldowns === "function"
            ) {
              this.onHydrateProviderCooldowns(payload);
            }
          } catch {
            // Ignore corrupt state blob
          }
        }

        if (
          this.knowledgeBase?.learning?.importSyncSnapshot &&
          (learningImport.questionStats.length > 0 ||
            learningImport.answerReliability.length > 0 ||
            learningImport.calibrationOutcomes.length > 0)
        ) {
          this.knowledgeBase.learning.importSyncSnapshot(learningImport);
        }

        this.lastSyncedAt = Date.now();
        this.lastSyncStats = {
          hydratedEntities: validEntities.length,
          hydratedClaims: claimRows.length,
          hydratedStats,
        };
        this._recordOutcome(true);
        return true;
      } catch (error) {
        this._recordOutcome(false, error);
        return false;
      } finally {
        this._syncPromise = null;
      }
    })();

    return this._syncPromise;
  }

  async ensureSynced() {
    if (!this.enabled) return false;
    return this.syncFromRemote({ force: false });
  }

  _buildEntityUpsertStatements(entities = [], nowIso, { includeIndexes = false, maxCount = 12 } = {}) {
    const stmts = [];
    for (const ent of (entities || []).slice(0, maxCount)) {
      if (!ent?.id || !ent?.label) continue;
      if (!validateStoredEntity(ent, ent.category).valid) continue;
      const cat = ent.category || "anything";
      const pop = Number(ent.metadata?.popularity ?? 0);
      const canonKey = normalizeKey(ent.label);
      const subcat = String(ent.subcategory || ent.metadata?.subcategory || (ent.types && ent.types[0]) || "").slice(0, 64);
      const attrCount = Object.values(ent.attributes || {}).filter((v) => v === true || v === false).length;

      stmts.push({
        sql: `INSERT OR REPLACE INTO kb_entities (
          id, label, category, popularity, trust_level, entity_json, updated_at,
          canonical_key, subcategory, attribute_count
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        args: [
          ent.id,
          ent.label,
          cat,
          pop,
          ent.metadata?.trustLevel || "provisional",
          JSON.stringify(ent),
          nowIso,
          canonKey,
          subcat,
          attrCount,
        ],
      });

      if (includeIndexes) {
        stmts.push({ sql: "DELETE FROM kb_attribute_index WHERE entity_id = ?", args: [ent.id] });
        for (const [attr, val] of Object.entries(ent.attributes || {})) {
          if (val !== true && val !== false) continue;
          stmts.push({
            sql: `INSERT OR REPLACE INTO kb_attribute_index (
              category, attribute, value, popularity, entity_id
            ) VALUES (?, ?, ?, ?, ?)`,
            args: [cat, attr, String(val), pop, ent.id],
          });
        }
        const aliasKeys = [
          canonKey,
          ...(ent.aliases || []).map((a) => normalizeKey(a)),
        ].filter(Boolean);
        for (const ak of [...new Set(aliasKeys)].slice(0, 8)) {
          stmts.push({
            sql: `INSERT OR REPLACE INTO kb_alias_index (
              alias_key, category, entity_id
            ) VALUES (?, ?, ?)`,
            args: [ak, cat, ent.id],
          });
        }
      }
    }
    return stmts;
  }

  async fetchQuestionMarginals(category = "anything") {
    if (!this.enabled) return {};
    const cat = category || "anything";
    const cached = this.remoteMarginalsCache.get(cat);
    if (cached && Date.now() - cached.ts < this.syncTtlMs) {
      return cached.map;
    }
    try {
      await this.initRemote();
      const res = await this.turso.execute(
        "SELECT attribute, true_count, false_count, pop_true, pop_false FROM kb_question_marginals WHERE category = ?",
        [cat]
      );
      const map = {};
      for (const r of res?.rows || []) {
        map[r.attribute] = {
          trueCount: Number(r.true_count || 0),
          falseCount: Number(r.false_count || 0),
          popTrue: Number(r.pop_true || 0),
          popFalse: Number(r.pop_false || 0),
        };
      }
      if (Object.keys(map).length > 0 && this.knowledgeBase?.storage?.database) {
        const nowIso = new Date().toISOString();
        const stmt = this.knowledgeBase.storage.database.prepare(`
          INSERT OR REPLACE INTO question_marginals (
            category, attribute, true_count, false_count, pop_true, pop_false, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?)
        `);
        for (const [attr, m] of Object.entries(map)) {
          stmt.run(cat, attr, m.trueCount, m.falseCount, m.popTrue, m.popFalse, nowIso);
        }
      }
      this.remoteMarginalsCache.set(cat, { ts: Date.now(), map });
      return map;
    } catch {
      return {};
    }
  }

  _preserveLearning(preferred, other) {
    const learned = other?.metadata?.learnedAttributeKeys || [];
    if (!learned.length) return preferred;
    const attributes = { ...preferred.attributes };
    const metadata = { ...preferred.metadata };
    for (const attribute of learned) {
      if (typeof attributes[attribute] === "boolean" || typeof other.attributes[attribute] !== "boolean") continue;
      attributes[attribute] = other.attributes[attribute];
      metadata.learnedAttributeKeys = [...new Set([...(metadata.learnedAttributeKeys || []), attribute])];
      metadata.attributeReliability = { ...metadata.attributeReliability,
        [attribute]: other.metadata.attributeReliability?.[attribute] ?? 0.6 };
      if (other.metadata.learnedQuestions?.[attribute]) metadata.learnedQuestions = {
        ...metadata.learnedQuestions, [attribute]: other.metadata.learnedQuestions[attribute],
      };
      metadata.hasLearnedFacts = true;
    }
    return { ...preferred, attributes, metadata };
  }

  async fetchCandidatesForTurn({
    category = "anything",
    observed, expanded,
    positiveAttrs = [],
    negativeAttrs = [],
    excludeIds = [],
    limit = 220,
  } = {}) {
    if (!this.enabled) return [];
    const targetCat = category && category !== "anything" ? category : null;
    const evidence = retrievalEvidence(positiveAttrs, negativeAttrs, observed, expanded);
    const excluded = [...new Set(excludeIds)].slice(0, 80).sort();
    const safeLimit = Math.min(Math.max(Math.trunc(Number(limit)) || 220, 1), 220);
    const cacheSig = JSON.stringify([targetCat, evidence, excluded, safeLimit]);
    const cached = this.turnQueryCache.get(cacheSig);
    if (cached && Date.now() - cached.ts < 60_000) {
      return cached.entities.filter((e) => !excludeIds.includes(e.id));
    }

    try {
      await this.initRemote();
      const fallbackBudget = evidence.length ? 0 : safeLimit;
      const exclusion = (column) => excluded.length
        ? ` AND ${column} NOT IN (${excluded.map(() => "?").join(",")})`
        : "";
      const stmts = [];

      if (evidence.length) {
        stmts.push(rankedQuery({ remote: true, evidence, category: targetCat, excluded, limit: safeLimit }));
      }
      if (targetCat && fallbackBudget > 0) {
        stmts.push({
          sql: `SELECT entity_json FROM kb_entities WHERE category = ?${exclusion("id")} ORDER BY popularity DESC, id LIMIT ?`,
          args: [targetCat, ...excluded, fallbackBudget],
        });
      } else if (!targetCat) {
        const cats = ["characters", "movies", "animals", "objects", "places", "brands", "food", "anything"];
        for (const [index, c] of cats.entries()) {
          const perCat = Math.floor(fallbackBudget / cats.length) + Number(index < fallbackBudget % cats.length);
          if (perCat === 0) break;
          stmts.push({
            sql: `SELECT entity_json FROM kb_entities WHERE category = ?${exclusion("id")} ORDER BY popularity DESC, id LIMIT ?`,
            args: [c, ...excluded, perCat],
          });
        }
      }

      const outputs = await this.turso.executeBatch(stmts);
      const valid = [];
      const changed = [];
      const seen = new Set();
      for (const out of outputs || []) {
        for (const row of out?.rows || []) {
          try {
            const remote = JSON.parse(row.entity_json);
            if (!remote?.id || seen.has(remote.id)) continue;
            if (!validateStoredEntity(remote, targetCat).valid) continue;
            const local = this.knowledgeBase.get?.(remote.id);
            const useLocal = local?.category === remote.category &&
              local.metadata?.trustLevel === "verified_external" &&
              ((local.metadata?.reviewedProfileRevision || 0) > (remote.metadata?.reviewedProfileRevision || 0) ||
                (Date.parse(local.metadata?.retrievedAt) >= (Date.parse(remote.metadata?.retrievedAt) || 0) &&
                  (local.metadata?.wikidataGraphVersion || 0) >= (remote.metadata?.wikidataGraphVersion || 0) &&
                  !remote.metadata?.hasLearnedFacts && !remote.metadata?.reviewedProfileRevision));
            seen.add(remote.id);
            const preferred = useLocal ? local : remote;
            const other = useLocal ? remote : local;
            const merged = this._preserveLearning(preferred, other);
            valid.push(merged);
            if (!local || !this.knowledgeBase.storage?.database ||
              (merged !== local && JSON.stringify(local) !== JSON.stringify(merged))) changed.push(merged);
          } catch {
            // Skip corrupt JSON
          }
        }
      }

      if (changed.length > 0 && this.knowledgeBase?.storage?.saveMany) {
        this.knowledgeBase.storage.saveMany(changed);
      }
      if (this.turnQueryCache.size >= 80) {
        const oldest = this.turnQueryCache.keys().next().value;
        if (oldest) this.turnQueryCache.delete(oldest);
      }
      this.turnQueryCache.set(cacheSig, { ts: Date.now(), entities: valid });
      return valid.filter((e) => !excludeIds.includes(e.id));
    } catch {
      return [];
    }
  }

  async searchAliasRemote(query, category = "anything", limit = 6) {
    if (!this.enabled || !query) return [];
    const qKey = normalizeKey(query);
    if (!qKey) return [];
    const targetCat = category && category !== "anything" ? category : null;
    try {
      await this.initRemote();
      const res = await this.turso.execute(
        targetCat
          ? `SELECT DISTINCT e.entity_json
             FROM kb_alias_index a
             INNER JOIN kb_entities e ON e.id = a.entity_id
             WHERE a.alias_key = ? AND a.category = ?
             LIMIT ?`
          : `SELECT DISTINCT e.entity_json
             FROM kb_alias_index a
             INNER JOIN kb_entities e ON e.id = a.entity_id
             WHERE a.alias_key = ?
             LIMIT ?`,
        targetCat ? [qKey, targetCat, limit] : [qKey, limit]
      );
      const found = [];
      for (const row of res?.rows || []) {
        try {
          const parsed = JSON.parse(row.entity_json);
          if (validateStoredEntity(parsed, targetCat).valid) {
            found.push(this._preserveLearning(parsed, this.knowledgeBase.get?.(parsed.id)));
          }
        } catch {
          // Ignore malformed row
        }
      }
      if (found.length > 0 && this.knowledgeBase?.storage?.saveMany) {
        this.knowledgeBase.storage.saveMany(found);
      }
      return found;
    } catch {
      return [];
    }
  }

  async pushKnowledgeBatch(entities = [], { includeIndexes = true } = {}) {
    if (!this.enabled || !Array.isArray(entities) || entities.length === 0) return true;
    const nowIso = new Date().toISOString();
    const stmts = this._buildEntityUpsertStatements(entities, nowIso, {
      includeIndexes,
      maxCount: entities.length,
    });
    if (stmts.length === 0) return true;
    try {
      await this.initRemote();
      // Keep each Turso HTTP pipeline batch well under 400 statements
      for (let i = 0; i < stmts.length; i += 250) {
        await this.turso.executeBatch(stmts.slice(i, i + 250));
      }
      this._recordOutcome(true);
      return true;
    } catch (error) {
      this._recordOutcome(false, error);
      return false;
    }
  }

  async pushMarginalsToRemote(knowledgeBase) {
    if (!this.enabled || !knowledgeBase?.storage?.database) return false;
    const rows = knowledgeBase.storage.database
      .prepare("SELECT * FROM question_marginals")
      .all();
    if (rows.length === 0) return true;
    const nowIso = new Date().toISOString();
    const stmts = rows.map((r) => ({
      sql: `INSERT OR REPLACE INTO kb_question_marginals (
        category, attribute, true_count, false_count, pop_true, pop_false, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      args: [
        r.category,
        r.attribute,
        Number(r.true_count || 0),
        Number(r.false_count || 0),
        Number(r.pop_true || 0),
        Number(r.pop_false || 0),
        r.updated_at || nowIso,
      ],
    }));
    try {
      await this.initRemote();
      for (let i = 0; i < stmts.length; i += 250) {
        await this.turso.executeBatch(stmts.slice(i, i + 250));
      }
      this.remoteMarginalsCache.clear();
      return true;
    } catch {
      return false;
    }
  }

  async quarantineInvalidRemoteEntities() {
    if (!this.enabled) return { checked: 0, removed: 0 };
    await this.initRemote();
    const res = await this.turso.execute(
      "SELECT id, label, category, entity_json FROM kb_entities WHERE id NOT LIKE 'wd_%' LIMIT 500"
    );
    const badIds = [];
    for (const row of res?.rows || []) {
      try {
        const parsed = JSON.parse(row.entity_json);
        if (!validateStoredEntity(parsed, row.category).valid) {
          badIds.push(row.id);
        }
      } catch {
        badIds.push(row.id);
      }
    }
    if (badIds.length > 0) {
      const stmts = [];
      for (const id of badIds) {
        stmts.push({ sql: "DELETE FROM kb_entities WHERE id = ?", args: [id] });
        stmts.push({ sql: "DELETE FROM kb_attribute_index WHERE entity_id = ?", args: [id] });
        stmts.push({ sql: "DELETE FROM kb_alias_index WHERE entity_id = ?", args: [id] });
      }
      await this.turso.executeBatch(stmts);
    }
    return { checked: (res?.rows || []).length, removed: badIds.length };
  }

  async pushDiscoveredKnowledge({
    entities = [],
    includeDiscoveryCache = false,
    includeProviderCooldowns = false,
  } = {}) {
    if (!this.enabled) return false;
    const nowIso = new Date().toISOString();
    const stmts = this._buildEntityUpsertStatements(
      entities.filter((e) => !String(e?.id || "").startsWith("seed_") || e?.metadata?.hasLearnedFacts),
      nowIso,
      { includeIndexes: true, maxCount: 12 }
    );

    if (includeDiscoveryCache && typeof this.exportDiscoveryCacheFn === "function") {
      const entries = this.exportDiscoveryCacheFn();
      if (Array.isArray(entries) && entries.length > 0) {
        stmts.push({
          sql: `INSERT OR REPLACE INTO kb_learning_state (state_key, payload_json, updated_at) VALUES (?, ?, ?)`,
          args: ["discovery_cache", JSON.stringify({ entries: entries.slice(0, 50) }), nowIso],
        });
      }
    }

    if (includeProviderCooldowns && typeof this.exportProviderCooldownsFn === "function") {
      const cooldowns = this.exportProviderCooldownsFn();
      if (cooldowns && (Object.keys(cooldowns.gemini || {}).length > 0 || Object.keys(cooldowns.groq || {}).length > 0)) {
        stmts.push({
          sql: `INSERT OR REPLACE INTO kb_learning_state (state_key, payload_json, updated_at) VALUES (?, ?, ?)`,
          args: ["provider_cooldowns", JSON.stringify(cooldowns), nowIso],
        });
      }
    }

    if (stmts.length === 0) return true;

    try {
      await this.initRemote();
      for (let offset = 0; offset < stmts.length; offset += 250) {
        await this.turso.executeBatch(stmts.slice(offset, offset + 250));
      }
      this.turnQueryCache.clear();
      this._recordOutcome(true);
      return true;
    } catch (error) {
      this._recordOutcome(false, error);
      return false;
    }
  }

  // The recent-round cache is bounded. Recover older votes for this identity
  // before applying a correction on a different serverless instance.
  async hydrateTargetRounds(id, category, label = null) {
    if (!this.enabled || !id || typeof this.turso.execute !== "function") return;
    await this.initRemote();
    let cursor = "";
    for (;;) {
      const { rows } = await this.turso.execute(
        "SELECT * FROM kb_completed_games WHERE (target_entity_id = ? OR (target_entity_id IS NULL AND target_name = ?)) AND category = ? AND session_id > ? ORDER BY session_id LIMIT 64",
        [id, label, category, cursor]
      );
      for (const row of rows) {
        if (row.category !== category || (row.target_entity_id !== id && (row.target_entity_id || row.target_name !== label))) continue;
        let history;
        try { history = JSON.parse(row.history_json); } catch { continue; }
        if (!Array.isArray(history)) continue;
        this.knowledgeBase.recordCompletedGame({
          sessionId: row.session_id, category, targetName: row.target_name, targetEntityId: row.target_entity_id,
          won: Boolean(row.won), history, questionsAsked: row.questions_asked, wrongGuesses: row.wrong_guesses,
        });
      }
      if (rows.length < 64 || rows.at(-1).session_id <= cursor) break;
      cursor = rows.at(-1).session_id;
    }
  }

  async pushCompletedRoundLearning({
    sessionId,
    category,
    targetName,
    targetEntityId = null,
    won = false,
    questionsAsked = 0,
    wrongGuesses = 0,
    history = [],
  } = {}) {
    if (!this.enabled) return false;
    const nowIso = new Date().toISOString();
    const stmts = [];

    if (targetName) {
      const targetKey = String(targetName)
        .trim()
        .toLowerCase()
        .replace(/^(a|an|the)\s+/i, "")
        .normalize("NFKC")
        .replace(/[^\p{L}\p{M}\p{N}]+/gu, "_")
        .replace(/^_+|_+$/g, "");

      if (targetKey) {
        stmts.push({
          sql: `INSERT OR IGNORE INTO kb_completed_games (
            session_id, category, target_name, target_key, target_entity_id,
            won, questions_asked, wrong_guesses, history_json, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          args: [
            sessionId || `game_${Date.now()}`,
            category || "anything",
            targetName,
            targetKey,
            targetEntityId || null,
            won ? 1 : 0,
            Number(questionsAsked) || 0,
            Number(wrongGuesses) || 0,
            JSON.stringify(history || []),
            nowIso,
          ],
        });
      }

      if (this.knowledgeBase?.storage?.getProvisionalClaimRowsForEntity) {
        const claimRows = this.knowledgeBase.storage.getProvisionalClaimRowsForEntity(targetName);
        for (const c of claimRows) {
          stmts.push({
            sql: `INSERT OR REPLACE INTO kb_provisional_claims (
              claim_key, entity_key, entity_label, category, attribute, attribute_value,
              question_text, positive_votes, negative_votes, sessions_json, promoted, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            args: [
              c.claim_key,
              c.entity_key,
              c.entity_label,
              c.category,
              c.attribute,
              c.attribute_value,
              c.question_text,
              Number(c.positive_votes || 0),
              Number(c.negative_votes || 0),
              c.sessions_json || "[]",
              Number(c.promoted || 0),
              c.updated_at || nowIso,
            ],
          });
        }
      }
    }

    if (targetEntityId && this.knowledgeBase?.get) {
      const ent = this.knowledgeBase.get(targetEntityId);
      if (ent) {
        stmts.push(...this._buildEntityUpsertStatements([ent], nowIso, { includeIndexes: true }));
      }
    }

    if (this.knowledgeBase?.learning?.exportSyncSnapshot) {
      const snap = this.knowledgeBase.learning.exportSyncSnapshot(150);
      if (snap.questionStats.length > 0 || snap.answerReliability.length > 0) {
        stmts.push({
          sql: `INSERT OR REPLACE INTO kb_learning_state (state_key, payload_json, updated_at) VALUES (?, ?, ?)`,
          args: [
            "stats",
            JSON.stringify({
              questionStats: snap.questionStats,
              answerReliability: snap.answerReliability,
            }),
            nowIso,
          ],
        });
      }
      if (snap.calibrationOutcomes.length > 0) {
        stmts.push({
          sql: `INSERT OR REPLACE INTO kb_learning_state (state_key, payload_json, updated_at) VALUES (?, ?, ?)`,
          args: [
            "calibration",
            JSON.stringify({ outcomes: snap.calibrationOutcomes }),
            nowIso,
          ],
        });
      }
    }

    if (typeof this.exportProviderCooldownsFn === "function") {
      const cooldowns = this.exportProviderCooldownsFn();
      if (cooldowns && (Object.keys(cooldowns.gemini || {}).length > 0 || Object.keys(cooldowns.groq || {}).length > 0)) {
        stmts.push({
          sql: `INSERT OR REPLACE INTO kb_learning_state (state_key, payload_json, updated_at) VALUES (?, ?, ?)`,
          args: ["provider_cooldowns", JSON.stringify(cooldowns), nowIso],
        });
      }
    }

    if (stmts.length === 0) return true;

    try {
      await this.initRemote();
      await this.turso.executeBatch(stmts);
      this.turnQueryCache.clear();
      this._recordOutcome(true);
      return true;
    } catch (error) {
      this._recordOutcome(false, error);
      return false;
    }
  }
}
