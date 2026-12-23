import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { normalizeKey } from "./normalizer.js";
import {
  isAcceptableSearchMatch,
  isCompatibleWithEvidence,
  isNonEntityNoise,
  validateEntityForCategory,
} from "./entityValidator.js";
import { mergeEntityRecords } from "./externalRetriever.js";
import { refreshImportedTraits } from "./traitEvidence.js";

export const LEGACY_KB_MIGRATION_ID = "v3_legacy_validation_dedup_quarantine_v1";

const SYNTHETIC_PLACEHOLDER_RE = /^(?:synthetic\s+entity\s+\d+|test[_\s-]?\d+)$/i;

export function inferCategoryFromEntity(entity) {
  if (entity?.category && entity.category !== "anything") return entity.category;
  const types = new Set(entity?.types || []);
  const attrs = entity?.attributes || {};
  if (types.has("animal") || attrs.animal) return "animals";
  if (types.has("food") || attrs.food || attrs.cuisine || attrs.dish) return "food";
  if (types.has("place") || attrs.place || attrs.country || attrs.landmark) return "places";
  if (types.has("work") || attrs.movie || attrs.tv_series) return "movies";
  if (types.has("organization") || attrs.brand) return "brands";
  if (types.has("object") || attrs.physical_object) return "objects";
  if (types.has("human") || types.has("fictional_character") || attrs.human || attrs.fictional) {
    return "characters";
  }
  return entity?.category || "anything";
}

function parseJsonSafe(raw, fallback) {
  if (raw !== null && typeof raw === "object") {
    return { ok: true, value: raw };
  }
  if (typeof raw !== "string") {
    return { ok: false, value: fallback };
  }
  try {
    const parsed = JSON.parse(raw);
    return { ok: true, value: parsed };
  } catch {
    return { ok: false, value: fallback };
  }
}

export function safeDeserializeEntityRow(row) {
  if (!row || !row.id || !row.label) {
    return { valid: false, reason: "missing_id_or_label", entity: null };
  }

  const aliasesRes = parseJsonSafe(row.aliases, []);
  const typesRes = parseJsonSafe(row.types, []);
  const attrsRes = parseJsonSafe(row.attributes, {});
  const relsRes = parseJsonSafe(row.relationships, {});
  const metaRes = parseJsonSafe(row.metadata, {});

  if (
    !aliasesRes.ok ||
    !typesRes.ok ||
    !attrsRes.ok ||
    !relsRes.ok ||
    !metaRes.ok ||
    !Array.isArray(aliasesRes.value) ||
    !Array.isArray(typesRes.value) ||
    !attrsRes.value ||
    typeof attrsRes.value !== "object" ||
    Array.isArray(attrsRes.value)
  ) {
    return { valid: false, reason: "corrupt_entity_json", entity: null };
  }

  const entity = {
    id: String(row.id),
    label: String(row.label).trim(),
    category: row.category || "anything",
    aliases: aliasesRes.value,
    types: typesRes.value,
    attributes: attrsRes.value,
    relationships: relsRes.value || {},
    metadata: metaRes.value || {},
  };

  if (!entity.metadata.popularity && row.popularity !== undefined) {
    entity.metadata.popularity = Number(row.popularity || 0);
  }
  if (!entity.metadata.trustLevel && row.trust_level) {
    entity.metadata.trustLevel = row.trust_level;
  }

  return { valid: true, entity: refreshImportedTraits(entity) };
}

/**
 * Validates an entity read from or migrated inside SQLite storage.
 * Enforces structural validity, noise/placeholder rejection, category rules,
 * external stub completeness, and optional session evidence compatibility.
 */
export function validateStoredEntity(
  entity,
  expectedCategory = null,
  { knownAttributes = null, query = null } = {}
) {
  if (!entity || typeof entity !== "object") {
    return { valid: false, reason: "invalid_entity_object" };
  }

  const label = String(entity.label || "").trim();
  const id = String(entity.id || "").trim();
  if (!id || !label) {
    return { valid: false, reason: "missing_id_or_label" };
  }

  // Historical rows merged unverified model output into source claims
  // without per-fact provenance. Do not reuse those as verified evidence.
  if (entity.metadata?.provisionalAttributeKeys?.length ||
      entity.metadata?.sources?.some?.(source => source?.name === "llm_discovery")) {
    return { valid: false, reason: "unverified_model_evidence" };
  }
  if (SYNTHETIC_PLACEHOLDER_RE.test(label) || /^TEST\d+$/i.test(id)) {
    return { valid: false, reason: "synthetic_placeholder_entity" };
  }

  if (isNonEntityNoise(entity)) {
    return { valid: false, reason: "meta_or_noise_entity" };
  }

  const storedCat = entity.category || inferCategoryFromEntity(entity);
  const targetCat =
    expectedCategory && expectedCategory !== "anything" ? expectedCategory : storedCat;

  if (
    expectedCategory &&
    expectedCategory !== "anything" &&
    storedCat &&
    storedCat !== "anything" &&
    storedCat !== expectedCategory
  ) {
    return { valid: false, reason: `category_mismatch_${storedCat}_for_${expectedCategory}` };
  }

  const catCheck = validateEntityForCategory(entity, targetCat);
  if (!catCheck.valid) {
    return catCheck;
  }

  const attrs = entity.attributes || {};
  const boolCount = Object.values(attrs).filter((v) => v === true || v === false).length;
  const source = String(entity.metadata?.source || "").toLowerCase();
  const trustLevel = String(entity.metadata?.trustLevel || "").toLowerCase();
  if (
    boolCount === 0 &&
    (source === "wikidata" ||
      source === "wikipedia" ||
      source === "llm_proposal" ||
      trustLevel === "provisional")
  ) {
    return { valid: false, reason: "empty_external_stub" };
  }

  if (query && !isAcceptableSearchMatch(query, entity)) {
    return { valid: false, reason: "query_match_rejected" };
  }

  if (knownAttributes && !isCompatibleWithEvidence(entity, knownAttributes)) {
    return { valid: false, reason: "contradicts_established_evidence" };
  }

  return { valid: true };
}

function rankCanonicalSurvivor(a, b) {
  const trustRank = (e) => {
    const id = String(e?.id || "");
    const t = String(e?.metadata?.trustLevel || "trusted");
    if (id.startsWith("seed_") || t === "trusted") return 3;
    if (t === "verified_external") return 2;
    return 1;
  };
  const ta = trustRank(a);
  const tb = trustRank(b);
  if (ta !== tb) return ta > tb ? -1 : 1;

  const boolCount = (e) =>
    Object.values(e?.attributes || {}).filter((v) => v === true || v === false).length;
  const ba = boolCount(a);
  const bb = boolCount(b);
  if (ba !== bb) return ba > bb ? -1 : 1;

  const pa = Number(a?.metadata?.popularity || 0);
  const pb = Number(b?.metadata?.popularity || 0);
  if (pa !== pb) return pa > pb ? -1 : 1;

  return String(a?.id || "").localeCompare(String(b?.id || ""));
}

/**
 * Creates a consistent snapshot backup of an existing SQLite database (including WAL changes).
 */
export function backupSqliteDatabase(dbPath, backupDir) {
  if (!dbPath || dbPath === ":memory:") return null;
  const absSrc = path.resolve(dbPath);
  if (!fs.existsSync(absSrc)) return null;

  const resolvedBackupDir =
    backupDir ||
    path.resolve(
      "server/data/backups",
      new Date().toISOString().replace(/[:.]/g, "-")
    );
  fs.mkdirSync(resolvedBackupDir, { recursive: true });

  const baseName = path.basename(absSrc);
  const destPath = path.join(resolvedBackupDir, baseName);
  if (fs.existsSync(destPath)) {
    fs.unlinkSync(destPath);
  }

  // Try consistent SQLite VACUUM INTO snapshot first (flushes WAL safely without mutating live file)
  try {
    const srcDb = new DatabaseSync(absSrc);
    try {
      const escaped = destPath.replace(/'/g, "''");
      srcDb.exec(`VACUUM INTO '${escaped}'`);
    } finally {
      srcDb.close();
    }
    return destPath;
  } catch {
    fs.copyFileSync(absSrc, destPath);
    for (const suffix of ["-wal", "-shm", "-journal"]) {
      if (fs.existsSync(`${absSrc}${suffix}`)) {
        fs.copyFileSync(`${absSrc}${suffix}`, `${destPath}${suffix}`);
      }
    }
    return destPath;
  }
}

/**
 * Validates, repairs categories, deduplicates, and quarantines invalid/noise records
 * inside an existing KnowledgeStorage SQLite database while preserving completed_games,
 * provisional_claims, and learning telemetry.
 */
export function runKnowledgeStorageMigrations(
  storage,
  { backup = true, backupDir = null, force = false } = {}
) {
  if (!storage?.database) {
    throw new Error("Invalid KnowledgeStorage passed to migration");
  }

  const db = storage.database;
  const existingMig = db
    .prepare("SELECT name, applied_at FROM schema_migrations WHERE name = ?")
    .get(LEGACY_KB_MIGRATION_ID);

  if (existingMig && !force) {
    return { skipped: true, migration: LEGACY_KB_MIGRATION_ID, appliedAt: existingMig.applied_at };
  }

  const rawRows = db.prepare("SELECT * FROM entities").all();

  let backupPath = null;
  if (backup && storage.databasePath && storage.databasePath !== ":memory:" && rawRows.length > 0) {
    backupPath = backupSqliteDatabase(storage.databasePath, backupDir);
  }

  const nowIso = new Date().toISOString();
  const summary = {
    migration: LEGACY_KB_MIGRATION_ID,
    backupPath,
    scanned: rawRows.length,
    validKept: 0,
    categoryRepaired: 0,
    mergedDuplicates: 0,
    quarantinedInvalid: 0,
    quarantinedDuplicates: 0,
  };

  if (rawRows.length === 0) {
    db.prepare(
      "INSERT OR REPLACE INTO schema_migrations (name, applied_at, details_json) VALUES (?, ?, ?)"
    ).run(LEGACY_KB_MIGRATION_ID, nowIso, JSON.stringify(summary));
    return summary;
  }

  const insertQuarantine = db.prepare(`
    INSERT OR REPLACE INTO quarantined_entities (
      id, label, category, reason, entity_json, quarantined_at
    ) VALUES (?, ?, ?, ?, ?, ?)
  `);
  const deleteEntityRow = db.prepare("DELETE FROM entities WHERE id = ?");

  const quarantineRow = (rowOrEntity, category, reason) => {
    storage.deleteAttributes.run(rowOrEntity.id);
    storage.deleteTypes.run(rowOrEntity.id);
    storage.deleteAliases.run(rowOrEntity.id);
    deleteEntityRow.run(rowOrEntity.id);
    insertQuarantine.run(
      String(rowOrEntity.id || `corrupt_${Date.now()}`),
      String(rowOrEntity.label || ""),
      String(category || rowOrEntity.category || "anything"),
      reason,
      JSON.stringify(rowOrEntity),
      nowIso
    );
  };

  // Collect valid entities grouped by category::normalizedKey (and alias clusters)
  const validCandidates = [];

  db.exec("BEGIN");
  try {
    for (const row of rawRows) {
      const parsed = safeDeserializeEntityRow(row);
      if (!parsed.valid) {
        quarantineRow(row, row.category || "anything", parsed.reason);
        summary.quarantinedInvalid++;
        continue;
      }

      const entity = parsed.entity;
      const inferredCategory = inferCategoryFromEntity(entity);
      const needsCategoryRepair = inferredCategory !== entity.category;
      entity.category = inferredCategory;

      const check = validateStoredEntity(entity, inferredCategory);
      if (!check.valid) {
        quarantineRow(entity, inferredCategory, check.reason || "failed_validation");
        summary.quarantinedInvalid++;
        continue;
      }

      if (needsCategoryRepair) {
        summary.categoryRepaired++;
      }
      entity._needsRewrite = needsCategoryRepair;
      validCandidates.push(entity);
    }

    // Group canonically per category (matching label or shared alias keys)
    validCandidates.sort(rankCanonicalSurvivor);
    const keyIndex = new Map(); // `${cat}::${normKey}` -> winner index
    const survivors = [];

    for (const ent of validCandidates) {
      const cat = ent.category || "anything";
      const allKeys = [
        normalizeKey(ent.label),
        ...(ent.aliases || []).map((a) => normalizeKey(a)),
      ].filter(Boolean);

      let matchedIdx = null;
      for (const k of allKeys) {
        const idx = keyIndex.get(`${cat}::${k}`);
        if (idx !== undefined) {
          matchedIdx = idx;
          break;
        }
      }

      if (matchedIdx !== null) {
        const existing = survivors[matchedIdx];
        const merged = mergeEntityRecords(existing, ent);
        merged.category = cat;
        merged._needsRewrite = true;
        survivors[matchedIdx] = merged;

        // Register merged aliases to winner as well
        for (const k of [
          normalizeKey(merged.label),
          ...(merged.aliases || []).map((a) => normalizeKey(a)),
        ].filter(Boolean)) {
          keyIndex.set(`${cat}::${k}`, matchedIdx);
        }

        quarantineRow(ent, cat, `duplicate_canonical:${existing.id}`);
        summary.mergedDuplicates++;
        summary.quarantinedDuplicates++;
      } else {
        const idx = survivors.length;
        survivors.push(ent);
        for (const k of allKeys) {
          keyIndex.set(`${cat}::${k}`, idx);
        }
      }
    }

    for (const winner of survivors) {
      const shouldRewrite = winner._needsRewrite;
      delete winner._needsRewrite;
      if (shouldRewrite) {
        storage.writeEntity(winner);
      }
      summary.validKept++;
    }

    db.prepare(
      "INSERT OR REPLACE INTO schema_migrations (name, applied_at, details_json) VALUES (?, ?, ?)"
    ).run(LEGACY_KB_MIGRATION_ID, nowIso, JSON.stringify(summary));

    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }

  return summary;
}
