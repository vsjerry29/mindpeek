import { validateStoredEntity } from "../knowledge/migration.js";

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
              updated_at TEXT NOT NULL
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
            sql: `CREATE TABLE IF NOT EXISTS kb_learning_state (
              state_key TEXT PRIMARY KEY,
              payload_json TEXT NOT NULL,
              updated_at TEXT NOT NULL
            )`,
          },
        ]);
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
            sql: "SELECT entity_json FROM kb_entities ORDER BY updated_at DESC LIMIT ?",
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
        ]);

        const entityRows = outputs?.[0]?.rows || [];
        const claimRows = outputs?.[1]?.rows || [];
        const stateRows = outputs?.[2]?.rows || [];

        const validEntities = [];
        for (const row of entityRows) {
          try {
            const parsed = JSON.parse(row.entity_json);
            if (validateStoredEntity(parsed, parsed.category).valid) {
              validEntities.push(parsed);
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

  _buildEntityUpsertStatements(entities = [], nowIso) {
    const stmts = [];
    for (const ent of (entities || []).slice(0, 12)) {
      if (!ent?.id || !ent?.label) continue;
      if (!validateStoredEntity(ent, ent.category).valid) continue;
      stmts.push({
        sql: `INSERT OR REPLACE INTO kb_entities (
          id, label, category, popularity, trust_level, entity_json, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        args: [
          ent.id,
          ent.label,
          ent.category || "anything",
          Number(ent.metadata?.popularity ?? 0),
          ent.metadata?.trustLevel || "provisional",
          JSON.stringify(ent),
          nowIso,
        ],
      });
    }
    return stmts;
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
      nowIso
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
      await this.turso.executeBatch(stmts);
      this._recordOutcome(true);
      return true;
    } catch (error) {
      this._recordOutcome(false, error);
      return false;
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
        .replace(/[^a-z0-9]+/g, "_")
        .replace(/^_+|_+$/g, "");

      if (targetKey) {
        stmts.push({
          sql: `INSERT OR REPLACE INTO kb_completed_games (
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
        stmts.push(...this._buildEntityUpsertStatements([ent], nowIso));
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
      this._recordOutcome(true);
      return true;
    } catch (error) {
      this._recordOutcome(false, error);
      return false;
    }
  }
}
