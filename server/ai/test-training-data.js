import { KnowledgeBase } from "../knowledge/importer.js";
import { ENTITY_TYPES } from "../knowledge/schema.js";
import {
  generateTrainingDataset,
} from "./trainingData.js";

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
      footballer: true,
      athlete: true,
      argentine: true,
      actor: false,
      musician: false,
      politician: false,
      fictional: false,
      animal: false,
    },
  },

  {
    id: "Q2",
    label: "Cristiano Ronaldo",
    aliases: ["Ronaldo"],
    types: [ENTITY_TYPES.HUMAN],
    attributes: {
      human: true,
      footballer: true,
      athlete: true,
      portuguese: true,
      actor: false,
      musician: false,
      politician: false,
      fictional: false,
      animal: false,
    },
  },

  {
    id: "Q3",
    label: "Tom Cruise",
    aliases: [],
    types: [ENTITY_TYPES.HUMAN],
    attributes: {
      human: true,
      actor: true,
      athlete: false,
      footballer: false,
      argentine: false,
      portuguese: false,
      musician: false,
      politician: false,
      fictional: false,
      animal: false,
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
      superhero: true,
      marvel: false,
      dc: true,
      actor: false,
      athlete: false,
      footballer: false,
      animal: false,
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
  "Generating training data..."
);

const dataset =
  generateTrainingDataset({
    knowledgeBase,
    attributes,
    games: 1000,
    maxQuestions: 20,
  });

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
  "First training example:"
);

console.dir(
  dataset.examples[0],
  {
    depth: null,
  }
);

knowledgeBase.close();