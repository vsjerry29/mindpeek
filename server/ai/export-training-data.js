import fs from "node:fs";

import { KnowledgeBase } from "../knowledge/importer.js";
import { ENTITY_TYPES } from "../knowledge/schema.js";

import {
  generateTrainingDataset,
} from "./trainingData.js";

const OUTPUT_FILE =
  "./server/ai/training-data.json";

const knowledgeBase =
  new KnowledgeBase(":memory:");

knowledgeBase.addMany([
  {
    id: "Q1",
    label: "Lionel Messi",
    aliases: ["Messi"],
    types: [ENTITY_TYPES.HUMAN],
    attributes: {
      human: true,
      fictional: false,
      animal: false,
      athlete: true,
      footballer: true,
      actor: false,
      musician: false,
      politician: false,
      argentine: true,
      portuguese: false,
      superhero: false,
      marvel: false,
      dc: false,
    },
  },

  {
    id: "Q2",
    label: "Cristiano Ronaldo",
    aliases: ["Ronaldo"],
    types: [ENTITY_TYPES.HUMAN],
    attributes: {
      human: true,
      fictional: false,
      animal: false,
      athlete: true,
      footballer: true,
      actor: false,
      musician: false,
      politician: false,
      argentine: false,
      portuguese: true,
      superhero: false,
      marvel: false,
      dc: false,
    },
  },

  {
    id: "Q3",
    label: "Tom Cruise",
    aliases: [],
    types: [ENTITY_TYPES.HUMAN],
    attributes: {
      human: true,
      fictional: false,
      animal: false,
      athlete: false,
      footballer: false,
      actor: true,
      musician: false,
      politician: false,
      argentine: false,
      portuguese: false,
      superhero: false,
      marvel: false,
      dc: false,
    },
  },

  {
    id: "Q4",
    label: "Batman",
    aliases: ["Bruce Wayne"],
    types: [ENTITY_TYPES.FICTIONAL_CHARACTER],
    attributes: {
      human: false,
      fictional: true,
      animal: false,
      athlete: false,
      footballer: false,
      actor: false,
      musician: false,
      politician: false,
      argentine: false,
      portuguese: false,
      superhero: true,
      marvel: false,
      dc: true,
    },
  },
]);

const attributes = [
  "human",
  "fictional",
  "animal",
  "athlete",
  "footballer",
  "actor",
  "musician",
  "politician",
  "argentine",
  "portuguese",
  "superhero",
  "marvel",
  "dc",
];

console.log(
  "Generating oracle training dataset..."
);

const dataset =
  generateTrainingDataset({
    knowledgeBase,
    attributes,
    games: 5000,
    maxQuestions: 20,
  });

fs.writeFileSync(
  OUTPUT_FILE,
  JSON.stringify(
    dataset,
    null,
    2
  ),
  "utf8"
);

console.log("");
console.log(
  `Games: ${dataset.games}`
);

console.log(
  `Simulation accuracy: ${(dataset.accuracy * 100).toFixed(2)}%`
);

console.log(
  `Average questions: ${dataset.averageQuestions.toFixed(2)}`
);

console.log(
  `Training examples: ${dataset.examples.length}`
);

console.log("");
console.log(
  `Saved: ${OUTPUT_FILE}`
);

knowledgeBase.close();