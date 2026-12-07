import assert from "node:assert/strict";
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
      human: true,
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
      human: true,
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
      human: true,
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
      fictional: true,
      footballer: false,
      argentine: false,
      portuguese: false,
      actor: false,
    },
  },
]);

const pool = new CandidatePool(kb.getAllEntities());
assert.equal(pool.size, 4);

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
assert.ok(ranking[0].informationGain > 0);

console.table(ranking);
