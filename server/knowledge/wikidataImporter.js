import fs from "node:fs";
import readline from "node:readline";
import path from "node:path";

import unbzip2 from "unbzip2-stream";

import {
  KnowledgeBase,
} from "./importer.js";

const PROPERTIES = {
  INSTANCE_OF: "P31",
  SUBCLASS_OF: "P279",
  OCCUPATION: "P106",
  COUNTRY_OF_CITIZENSHIP: "P27",
  PLACE_OF_BIRTH: "P19",
  PLACE_OF_DEATH: "P20",
  DATE_OF_BIRTH: "P569",
  DATE_OF_DEATH: "P570",
  SEX_OR_GENDER: "P21",
  PART_OF: "P361",
  MEMBER_OF: "P463",
  SPORT: "P641",
};

const ENTITIES = {
  HUMAN: "Q5",
  FICTIONAL_CHARACTER: "Q95074",
  ANIMAL: "Q729",
  PLACE: "Q2221906",
  HUMAN_SETTLEMENT: "Q486972",
  ORGANIZATION: "Q43229",
  FILM: "Q11424",
  TELEVISION_SERIES: "Q5398426",
};

const OCCUPATION_GROUPS = {
  footballer: new Set([
    "Q937857",
    "Q10833314",
  ]),

  actor: new Set([
    "Q33999",
    "Q10800557",
  ]),

  musician: new Set([
    "Q639669",
    "Q177220",
  ]),

  singer: new Set([
    "Q177220",
  ]),

  politician: new Set([
    "Q82955",
  ]),

  athlete: new Set([
    "Q2066131",
  ]),
};

function getEntityId(value) {
  return (
    value?.id ||
    value?.["numeric-id"] ||
    null
  );
}

function getClaims(entity, property) {
  return (
    entity.claims?.[property] ||
    []
  );
}

function getClaimEntityIds(entity, property) {
  const claims =
    getClaims(
      entity,
      property
    );

  const ids = [];

  for (const claim of claims) {
    const value =
      claim?.mainsnak
        ?.datavalue
        ?.value;

    const id =
      getEntityId(value);

    if (id) {
      ids.push(id);
    }
  }

  return [
    ...new Set(ids),
  ];
}

function getClaimValue(entity, property) {
  const claims =
    getClaims(
      entity,
      property
    );

  const claim = claims[0];

  if (!claim) {
    return null;
  }

  return (
    claim.mainsnak
      ?.datavalue
      ?.value ??
    null
  );
}

function extractLabels(entity) {
  const labels =
    entity.labels || {};

  return (
    labels.en?.value ||
    Object.values(labels)[0]
      ?.value ||
    ""
  );
}

function extractAliases(entity) {
  const aliases =
    entity.aliases || {};

  const result = [];

  for (const language of Object.values(aliases)) {
    for (const alias of language) {
      if (alias?.value) {
        result.push(alias.value);
      }
    }
  }

  return [
    ...new Set(result),
  ];
}

function extractSitelinks(entity) {
  return Object.keys(
    entity.sitelinks || {}
  ).length;
}

function extractDate(entity, property) {
  const value =
    getClaimValue(
      entity,
      property
    );

  if (
    typeof value !== "object" ||
    !value?.time
  ) {
    return null;
  }

  return value.time;
}

function deriveTypes(instanceOf) {
  const types = [];

  if (
    instanceOf.includes(
      ENTITIES.HUMAN
    )
  ) {
    types.push("human");
  }

  if (
    instanceOf.includes(
      ENTITIES.FICTIONAL_CHARACTER
    )
  ) {
    types.push("fictional_character");
  }

  if (
    instanceOf.includes(
      ENTITIES.ANIMAL
    )
  ) {
    types.push("animal");
  }

  if (
    instanceOf.includes(
      ENTITIES.PLACE
    ) ||
    instanceOf.includes(
      ENTITIES.HUMAN_SETTLEMENT
    )
  ) {
    types.push("place");
  }

  if (
    instanceOf.includes(
      ENTITIES.ORGANIZATION
    )
  ) {
    types.push("organization");
  }

  if (
    instanceOf.includes(
      ENTITIES.FILM
    ) ||
    instanceOf.includes(
      ENTITIES.TELEVISION_SERIES
    )
  ) {
    types.push("work");
  }

  return [
    ...new Set(types),
  ];
}

function deriveAttributes({
  instanceOf,
  occupations,
  citizenships,
}) {
  const attributes = {};

  attributes.human =
    instanceOf.includes(
      ENTITIES.HUMAN
    );

  attributes.fictional =
    instanceOf.includes(
      ENTITIES.FICTIONAL_CHARACTER
    );

  attributes.animal =
    instanceOf.includes(
      ENTITIES.ANIMAL
    );

  for (
    const [
      attribute,
      occupationIds,
    ] of Object.entries(
      OCCUPATION_GROUPS
    )
  ) {
    attributes[attribute] =
      occupations.some(
        occupationId =>
          occupationIds.has(
            occupationId
          )
      );
  }

  if (citizenships.length > 0) {
    attributes.citizenship_ids =
      citizenships;
  }

  return attributes;
}

function calculatePopularity(sitelinks) {
  /*
   * Sitelinks are a useful first approximation
   * of how recognizable an entity is.
   *
   * The logarithm prevents extremely popular
   * entities from completely dominating the prior.
   */
  if (sitelinks <= 0) {
    return 0;
  }

  const score =
    Math.log10(
      sitelinks + 1
    ) / 2;

  return Math.min(
    100,
    Math.round(
      score * 100
    )
  );
}

function transformEntity(entity) {
  if (
    !entity ||
    !entity.id ||
    !entity.labels
  ) {
    return null;
  }

  const label =
    extractLabels(entity);

  if (!label) {
    return null;
  }

  const instanceOf =
    getClaimEntityIds(
      entity,
      PROPERTIES.INSTANCE_OF
    );

  const occupations =
    getClaimEntityIds(
      entity,
      PROPERTIES.OCCUPATION
    );

  const citizenships =
    getClaimEntityIds(
      entity,
      PROPERTIES.COUNTRY_OF_CITIZENSHIP
    );

  const placeOfBirth =
    getClaimEntityIds(
      entity,
      PROPERTIES.PLACE_OF_BIRTH
    );

  const placeOfDeath =
    getClaimEntityIds(
      entity,
      PROPERTIES.PLACE_OF_DEATH
    );

  const sports =
    getClaimEntityIds(
      entity,
      PROPERTIES.SPORT
    );

  const memberOf =
    getClaimEntityIds(
      entity,
      PROPERTIES.MEMBER_OF
    );

  const partOf =
    getClaimEntityIds(
      entity,
      PROPERTIES.PART_OF
    );

  const types =
    deriveTypes(
      instanceOf
    );

  /*
   * This is the main domain filter.
   *
   * Everything else is ignored for now.
   */
  if (types.length === 0) {
    return null;
  }

  const sitelinks =
    extractSitelinks(entity);

  const attributes =
    deriveAttributes({
      instanceOf,
      occupations,
      citizenships,
    });

  return {
    id: entity.id,

    label,

    aliases:
      extractAliases(entity),

    types,

    attributes: {
      ...attributes,

      instance_of_ids:
        instanceOf,

      occupation_ids:
        occupations,

      citizenship_ids:
        citizenships,

      sport_ids:
        sports,
    },

    relationships: {
      place_of_birth:
        placeOfBirth,

      place_of_death:
        placeOfDeath,

      member_of:
        memberOf,

      part_of:
        partOf,
    },

    metadata: {
      source: "wikidata",

      sourceId:
        entity.id,

      popularity:
        calculatePopularity(
          sitelinks
        ),

      sitelinks,

      sourceConfidence: 1,

      dateOfBirth:
        extractDate(
          entity,
          PROPERTIES.DATE_OF_BIRTH
        ),

      dateOfDeath:
        extractDate(
          entity,
          PROPERTIES.DATE_OF_DEATH
        ),
    },
  };
}

function createInputStream(filePath) {
  const fileStream =
    fs.createReadStream(
      filePath
    );

  if (
    filePath
      .toLowerCase()
      .endsWith(".bz2")
  ) {
    return fileStream.pipe(
      unbzip2()
    );
  }

  return fileStream;
}

async function* readWikidataEntities(stream) {
  const reader =
    readline.createInterface({
      input: stream,
      crlfDelay: Infinity,
    });

  let buffer = "";
  let depth = 0;
  let started = false;
  let inString = false;
  let escaped = false;

  for await (const line of reader) {
    for (const character of line) {
      if (!started) {
        if (character === "{") {
          started = true;
          depth = 1;
          buffer = "{";
        }

        continue;
      }

      buffer += character;

      if (escaped) {
        escaped = false;
        continue;
      }

      if (character === "\\") {
        escaped = true;
        continue;
      }

      if (character === '"') {
        inString = !inString;
        continue;
      }

      if (inString) {
        continue;
      }

      if (character === "{") {
        depth++;
      }

      if (character === "}") {
        depth--;

        if (depth === 0) {
          try {
            yield JSON.parse(buffer);
          } catch {
            /*
             * Invalid object.
             * It will simply not enter
             * the knowledge base.
             */
          }

          buffer = "";
          started = false;
        }
      }
    }
  }

  reader.close();
}

export async function importWikidata({
  inputFile,
  databasePath = "./mindpeek.db",
  maxEntities = Infinity,
  batchSize = 1000,
  onProgress,
} = {}) {
  if (!inputFile) {
    throw new Error(
      "inputFile is required"
    );
  }

  if (
    !fs.existsSync(
      inputFile
    )
  ) {
    throw new Error(
      `Wikidata file not found: ${inputFile}`
    );
  }

  const knowledgeBase =
    new KnowledgeBase(
      databasePath
    );

  const input =
    createInputStream(
      inputFile
    );

  let processed = 0;
  let imported = 0;
  let skipped = 0;

  let batch = [];

  try {
    for await (
      const rawEntity
      of readWikidataEntities(input)
    ) {
      processed++;

      const entity =
        transformEntity(
          rawEntity
        );

      if (!entity) {
        skipped++;
        continue;
      }

      batch.push(entity);

      if (
        batch.length >=
        batchSize
      ) {
        knowledgeBase
          .storage
          .saveMany(batch);

        imported +=
          batch.length;

        batch = [];

        if (onProgress) {
          onProgress({
            processed,
            imported,
            skipped,
          });
        }
      }

      if (
        imported >=
        maxEntities
      ) {
        break;
      }
    }

    if (
      batch.length > 0 &&
      imported < maxEntities
    ) {
      const remaining =
        maxEntities -
        imported;

      const finalBatch =
        batch.slice(
          0,
          remaining
        );

      knowledgeBase
        .storage
        .saveMany(
          finalBatch
        );

      imported +=
        finalBatch.length;
    }
  } finally {
    input.destroy();
    knowledgeBase.close();
  }

  return {
    processed,
    imported,
    skipped,
    databasePath:
      path.resolve(
        databasePath
      ),
  };
}