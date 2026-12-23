// Rebuild with node server/knowledge/exportCatalog.js after a Wikidata import.
// Only export source records. Never bundle session data or player submissions.
import { DatabaseSync } from "node:sqlite";
import { writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { safeDeserializeEntityRow, validateStoredEntity } from "./migration.js";

const db = new DatabaseSync(process.argv[2] || "server/data/knowledge.db", { readOnly: true });
const catalog = [];
for (const row of db.prepare("SELECT * FROM entities WHERE trust_level='verified_external' ORDER BY category,id").iterate()) {
  if (!/^wd_Q[1-9]\d*$/.test(row.id)) continue;
  const { entity } = safeDeserializeEntityRow(row);
  if (!entity || !validateStoredEntity(entity, entity.category).valid) continue;
  const { sources, hasLearnedFacts, learnedAttributeKeys, learnedQuestions, popularity, sourceConfidence,
    wikipediaTitle, wikidataInstanceIds, retrievedAt, summary, wikidataGraphVersion } = entity.metadata;
  if (hasLearnedFacts || learnedAttributeKeys || learnedQuestions || sources?.length !== 1 ||
      sources[0].name !== "wikidata" || sources[0].id !== row.id.slice(3)) continue;
  const { id, label, category, attributes, relationships, types, aliases } = entity;
  catalog.push({ id, label, category, attributes, relationships, types, aliases,
    metadata: { popularity, sourceConfidence, wikipediaTitle, wikidataInstanceIds, retrievedAt, summary,
      wikidataGraphVersion, sources: [{ name: "wikidata", id: id.slice(3) }], trustLevel: "verified_external" } });
}
db.close();
if (!catalog.length) throw new Error("No validated Wikidata records found");
const bytes = gzipSync(JSON.stringify(catalog), { level: 9 });
writeFileSync(new URL("./wikidata.json.gz", import.meta.url), bytes);
console.log(catalog.length, "records,", bytes.length, "bytes");
