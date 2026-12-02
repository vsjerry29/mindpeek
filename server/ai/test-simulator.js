import { KnowledgeBase } from "../knowledge/importer.js";

import {
  simulateGames,
  createTrainingExamples,
} from "./simulator.js";

const knowledgeBase =
  new KnowledgeBase();

knowledgeBase.addMany([
  {
    id: "Q1",
    label: "Lionel Messi",
    aliases: ["Messi"],
    types: ["human"],

    attributes: {
      human: true,
      fictional: false,
      footballer: true,
      athlete: true,
      argentine: true,
      portuguese: false,
      actor: false,
    },
  },

  {
    id: "Q2",
    label: "Cristiano Ronaldo",
    aliases: ["Ronaldo"],
    types: ["human"],

    attributes: {
      human: true,
      fictional: false,
      footballer: true,
      athlete: true,
      argentine: false,
      portuguese: true,
      actor: false,
    },
  },

  {
    id: "Q3",
    label: "Tom Cruise",
    aliases: ["Tom"],
    types: ["human"],

    attributes: {
      human: true,
      fictional: false,
      footballer: false,
      athlete: false,
      argentine: false,
      portuguese: false,
      actor: true,
    },
  },

  {
    id: "Q4",
    label: "Batman",
    aliases: ["Bruce Wayne"],
    types: ["fictional_character"],

    attributes: {
      human: false,
      fictional: true,
      footballer: false,
      athlete: false,
      argentine: false,
      portuguese: false,
      actor: false,
    },
  },
]);

const attributes = [
  "human",
  "fictional",
  "footballer",
  "athlete",
  "argentine",
  "portuguese",
  "actor",
];

console.log(
  "Starting simulation..."
);

const simulation =
  simulateGames({
    knowledgeBase,
    attributes,
    games: 1000,
    maxQuestions: 20,
  });

console.log(
  "\nSimulation results:"
);

console.log(
  `Games: ${simulation.games}`
);

console.log(
  `Accuracy: ${(simulation.accuracy * 100).toFixed(2)}%`
);

console.log(
  `Average questions: ${simulation.averageQuestions.toFixed(2)}`
);

const examples =
  createTrainingExamples(
    simulation
  );

console.log(
  `Training examples: ${examples.length}`
);

console.log(
  "\nExample:"
);

console.dir(
  examples[0],
  {
    depth: null,
  }
);

knowledgeBase.close();