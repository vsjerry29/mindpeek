import {
  importWikidata,
} from "./wikidataImporter.js";

const inputFile =
  process.argv[2];

const databasePath =
  process.argv[3] ||
  "./mindpeek.db";

const maxEntitiesArg =
  process.argv[4];

const maxEntities =
  maxEntitiesArg
    ? Number(
        maxEntitiesArg
      )
    : Infinity;

if (!inputFile) {
  console.error(
    "Usage:"
  );

  console.error(
    "node server/knowledge/runWikidataImport.js <wikidata-file> [database] [max-entities]"
  );

  process.exit(1);
}

console.log(
  `Importing: ${inputFile}`
);

console.log(
  `Database: ${databasePath}`
);

console.log(
  `Maximum entities: ${
    Number.isFinite(
      maxEntities
    )
      ? maxEntities
      : "unlimited"
  }`
);

const result =
  await importWikidata({
    inputFile,
    databasePath,
    maxEntities,

    onProgress({
      processed,
      imported,
      skipped,
    }) {
      if (
        processed % 10000 ===
        0
      ) {
        console.log(
          `Processed: ${processed.toLocaleString()} | Imported: ${imported.toLocaleString()} | Skipped: ${skipped.toLocaleString()}`
        );
      }
    },
  });

console.log(
  "\nImport complete."
);

console.log(result);