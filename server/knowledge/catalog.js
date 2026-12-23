import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";

// Seed a fresh instance without a network dependency. Turso is still queried for
// live additions and learned facts. Never replace a locally curated record.
export function installCatalog(kb) {
  const storage = kb.storage;
  const db = storage.database;
  const revision = "wikidata_catalog_2";
  if (db.prepare("SELECT 1 FROM schema_migrations WHERE name=?").get(revision)) return;
  const data = gunzipSync(readFileSync(new URL("./wikidata.json.gz", import.meta.url)));
  const rows = JSON.parse(data.toString("utf8"));
  const existing = new Set(db.prepare("SELECT id FROM entities").all().map(row => row.id));
  db.exec("BEGIN IMMEDIATE");
  try {
    for (const row of rows) {
      if (existing.has(row.id)) {
        // Old imports may predate description-derived attributes. Refresh the
        // lookup index from their own source without rewriting the records.
        const local = storage.getEntity(row.id);
        if (!local) continue;
        storage.indexNames(local);
        for (const [key, value] of Object.entries(local.attributes)) {
          if (typeof value === "boolean") storage.insertAttribute.run(key, String(value), row.id);
        }
        continue;
      }
      const { id, label, category, attributes, types, aliases, relationships, metadata } = row;
      const facts = Object.entries(attributes).filter(([, value]) => typeof value === "boolean");
      storage.insertEntity.run(id, label, category, types[0] || "", metadata.popularity ?? 0,
        metadata.trustLevel, facts.length, JSON.stringify(aliases), JSON.stringify(types),
        JSON.stringify(attributes), JSON.stringify(relationships), JSON.stringify(metadata), metadata.retrievedAt || "");
      for (const [key, value] of facts) storage.insertAttribute.run(key, String(value), id);
      storage.indexNames(row);
      for (const alias of aliases) storage.insertAlias.run(alias.toLowerCase(), id);
      for (const type of types) storage.insertType.run(type, id);
    }
    db.prepare("INSERT OR IGNORE INTO schema_migrations VALUES (?, ?, ?)").run(
      revision, new Date().toISOString(), JSON.stringify({ records: rows.length })
    );
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
