import { KnowledgeBase } from "./importer.js";

const TOTAL_ENTITIES = 100_000;
const BATCH_SIZE = 1_000;

const COUNTRIES = [
  "argentine",
  "brazilian",
  "portuguese",
  "spanish",
  "indian",
  "french",
  "german",
  "italian",
  "english",
];

const ROLES = [
  "footballer",
  "actor",
  "musician",
  "politician",
  "athlete",
];

function randomItem(items) {
  return items[
    Math.floor(
      Math.random() * items.length
    )
  ];
}

function createEntity(index) {
  const isHuman =
    Math.random() < 0.8;

  const country =
    randomItem(COUNTRIES);

  const role =
    randomItem(ROLES);

  const attributes = {
    human: isHuman,
    fictional: !isHuman,
    animal: false,

    footballer:
      isHuman &&
      role === "footballer",

    actor:
      isHuman &&
      role === "actor",

    musician:
      isHuman &&
      role === "musician",

    politician:
      isHuman &&
      role === "politician",

    athlete:
      isHuman &&
      role === "athlete",

    [country]: isHuman,
  };

  return {
    id: `TEST${index}`,

    label:
      `Synthetic Entity ${index}`,

    aliases: [
      `Entity ${index}`,
    ],

    types: [
      isHuman
        ? "human"
        : "fictional_character",
    ],

    attributes,

    relationships: {},

    metadata: {
      source: "benchmark",
      popularity:
        Math.floor(
          Math.random() * 100
        ),
      sourceConfidence: 1,
    },
  };
}

function now() {
  return process.hrtime.bigint();
}

function milliseconds(start, end) {
  return Number(
    end - start
  ) / 1_000_000;
}

console.log(
  `Creating ${TOTAL_ENTITIES.toLocaleString()} synthetic entities...`
);

const entities = [];

for (
  let i = 1;
  i <= TOTAL_ENTITIES;
  i++
) {
  entities.push(
    createEntity(i)
  );
}

console.log("Creating SQLite database...");

const databasePath =
  "./benchmark-mindpeek.db";

const knowledgeBase =
  new KnowledgeBase(
    databasePath
  );

console.log("Importing...");

let importStart = now();

for (
  let i = 0;
  i < entities.length;
  i += BATCH_SIZE
) {
  knowledgeBase.storage.saveMany(
    entities.slice(
      i,
      i + BATCH_SIZE
    )
  );

  if (
    (i + BATCH_SIZE) %
      10_000 ===
    0
  ) {
    console.log(
      `Imported ${Math.min(
        i + BATCH_SIZE,
        TOTAL_ENTITIES
      ).toLocaleString()} / ${TOTAL_ENTITIES.toLocaleString()}`
    );
  }
}

let importEnd = now();

console.log(
  `\nImport time: ${milliseconds(
    importStart,
    importEnd
  ).toFixed(0)} ms`
);

console.log(
  `Import rate: ${(
    TOTAL_ENTITIES /
    (milliseconds(
      importStart,
      importEnd
    ) / 1000)
  ).toFixed(0)} entities/sec`
);

console.log(
  `Database entities: ${knowledgeBase.getEntityCount().toLocaleString()}`
);

console.log("\nTesting indexed lookup...");

const lookupStart = now();

const footballers =
  knowledgeBase.getIdsByAttribute(
    "footballer",
    true
  );

const lookupEnd = now();

console.log(
  `Footballer index results: ${footballers.length.toLocaleString()}`
);

console.log(
  `Indexed lookup: ${milliseconds(
    lookupStart,
    lookupEnd
  ).toFixed(3)} ms`
);

console.log("\nTesting country lookup...");

const countryStart = now();

const argentines =
  knowledgeBase.getIdsByAttribute(
    "argentine",
    true
  );

const countryEnd = now();

console.log(
  `Argentina results: ${argentines.length.toLocaleString()}`
);

console.log(
  `Country lookup: ${milliseconds(
    countryStart,
    countryEnd
  ).toFixed(3)} ms`
);

console.log("\nTesting alias lookup...");

const aliasStart = now();

const aliasResult =
  knowledgeBase.searchAlias(
    "Entity 50000"
  );

const aliasEnd = now();

console.log(
  `Alias results: ${aliasResult.length}`
);

console.log(
  `Alias lookup: ${milliseconds(
    aliasStart,
    aliasEnd
  ).toFixed(3)} ms`
);

console.log("\nTesting entity retrieval...");

const entityStart = now();

const entity =
  knowledgeBase.get(
    "TEST50000"
  );

const entityEnd = now();

console.log(
  `Retrieved: ${entity?.label}`
);

console.log(
  `Entity lookup: ${milliseconds(
    entityStart,
    entityEnd
  ).toFixed(3)} ms`
);

console.log("\nStorage stats:");

console.dir(
  knowledgeBase.stats(),
  {
    depth: null,
  }
);

knowledgeBase.close();

console.log(
  "\nBenchmark complete."
);