import { KnowledgeBase } from "../knowledge/importer.js";
import { CandidatePool } from "./candidates.js";
import { selectBestQuestion } from "./questionSelector.js";

const kb = new KnowledgeBase();

kb.addMany([
  {
    id: "Q1",
    label: "Lionel Messi",
    aliases: ["Messi"],
    types: ["human"],
    attributes: {
      footballer: true,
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
      footballer: true,
      argentine: false,
      portuguese: true,
      actor: false,
    },
  },

  {
    id: "Q3",
    label: "Tom Cruise",
    aliases: ["Tom Cruise"],
    types: ["human"],
    attributes: {
      footballer: false,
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
      footballer: false,
      argentine: false,
      portuguese: false,
      actor: false,
    },
  },
]);

const pool = new CandidatePool(kb.getAllEntities());

const questions = [
  "footballer",
  "argentine",
  "portuguese",
  "actor",
];

const ranking = selectBestQuestion(
  pool,
  questions
);

console.table(ranking);