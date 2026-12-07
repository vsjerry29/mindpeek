import dotenv from "dotenv";
import path from "node:path";
import { KnowledgeBase } from "./importer.js";
import { seedKnowledgeBase } from "./seedData.js";
import { runResumableWikidataImport, CATEGORY_IMPORT_SLICES } from "./wikidataBatchImporter.js";
import { TursoHttpClient } from "../services/tursoClient.js";
import { TursoKnowledgeSync } from "../services/tursoKnowledgeSync.js";

dotenv.config();

const args = process.argv.slice(2);
const argMap = new Map();
for (const a of args) {
  const [k, v] = a.split("=");
  argMap.set(k, v ?? "true");
}

const databasePath = path.resolve(argMap.get("--db") || "server/data/knowledge.db");
const checkpointPath = path.resolve(argMap.get("--checkpoint") || (
  argMap.has("--db") ? `${databasePath}.import-checkpoint.json` : "server/data/import-checkpoint.json"
));
const targetTotal = Number(argMap.get("--target") || 10500);
const sliceCap = argMap.get("--slice-cap") ? Number(argMap.get("--slice-cap")) : null;
const pushTurso = argMap.get("--push-turso") === "true" || argMap.get("--push-turso") === undefined;
const resume = argMap.get("--resume") !== "false";

const sliceFilter = argMap.get("--slices")
  ? argMap
      .get("--slices")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
  : null;

const filteredSlices = sliceFilter
  ? CATEGORY_IMPORT_SLICES.filter((s) =>
      sliceFilter.some((prefix) => s.id.startsWith(prefix) || s.category === prefix)
    )
  : CATEGORY_IMPORT_SLICES;

function interleaveSlicesByCategory(list) {
  const byCat = new Map();
  for (const s of list) {
    if (!byCat.has(s.category)) byCat.set(s.category, []);
    byCat.get(s.category).push(s);
  }
  const interleaved = [];
  let added = true;
  while (added) {
    added = false;
    for (const group of byCat.values()) {
      if (group.length > 0) {
        interleaved.push(group.shift());
        added = true;
      }
    }
  }
  return interleaved;
}

const orderedSlices = interleaveSlicesByCategory(filteredSlices);
const slices = sliceCap
  ? orderedSlices.map((s) => ({ ...s, target: Math.min(s.target, sliceCap) }))
  : orderedSlices;

// Always ensure curated seeds + clean Turso state first
const initKb = new KnowledgeBase(databasePath, { autoMigrate: true });
seedKnowledgeBase(initKb);
const tursoClient =
  pushTurso && process.env.TURSO_DATABASE_URL && process.env.TURSO_AUTH_TOKEN
    ? new TursoHttpClient({
        url: process.env.TURSO_DATABASE_URL,
        authToken: process.env.TURSO_AUTH_TOKEN,
        timeoutMs: 15000,
      })
    : null;
const knowledgeSync = tursoClient ? new TursoKnowledgeSync({ tursoClient, knowledgeBase: initKb }) : null;

if (knowledgeSync?.enabled) {
  const cleaned = await knowledgeSync.quarantineInvalidRemoteEntities();
  console.log("Turso pre-import hygiene:", cleaned);
  const seedEntities = initKb.getBoundedEntities({ limit: 500 });
  await knowledgeSync.pushKnowledgeBatch(seedEntities, { includeIndexes: true });
}
initKb.close();

console.log(`Starting resumable Wikidata batch import (target=${targetTotal}, turso=${Boolean(knowledgeSync?.enabled)}, resume=${resume})...`);

const result = await runResumableWikidataImport({
  databasePath,
  checkpointPath,
  slices,
  targetTotal,
  resume,
  pushTursoFn: knowledgeSync?.enabled
    ? async (batch) => {
        await knowledgeSync.pushKnowledgeBatch(batch, { includeIndexes: true });
      }
    : null,
  onProgress({ sliceId, category, sliceImported, totalEntities }) {
    console.log(`[${sliceId}] (${category}) +${sliceImported} | total DB=${totalEntities}`);
  },
});

console.log("Local KB coverage:", JSON.stringify(result.coverage, null, 2));

if (knowledgeSync?.enabled) {
  const syncKb = new KnowledgeBase(databasePath, { autoMigrate: false });
  await knowledgeSync.pushMarginalsToRemote(syncKb);
  syncKb.close();
  console.log("Pushed updated question marginals to Turso.");
}

console.log("Batch import finished:", result.totalEntities, "entities.");
