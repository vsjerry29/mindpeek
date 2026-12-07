import assert from "node:assert/strict";
import { KnowledgeBase } from "../knowledge/importer.js";
import { CandidatePool } from "./candidates.js";
import { Guesser } from "./guesser.js";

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
    },
  },
]);

const pool = new CandidatePool(kb.getAllEntities());
assert.equal(pool.size, 3);

const guesser = new Guesser();

console.log("\nINITIAL:");

console.log(
  guesser.evaluate({
    candidatePool: pool,
    questionsAsked: 0,
    questionsRemaining: 2,
  })
);

pool.applyEvidence(
  "footballer",
  "Yes"
);

console.log("\nAFTER FOOTBALLER = YES:");

console.log(
  guesser.evaluate({
    candidatePool: pool,
    questionsAsked: 1,
    questionsRemaining: 1,
  })
);

pool.applyEvidence(
  "argentine",
  "Yes"
);

console.log("\nAFTER ARGENTINE = YES:");

const decision =
  guesser.evaluate({
    candidatePool: pool,
    questionsAsked: 2,
    questionsRemaining: 1,
  });
assert.equal(decision.candidate.id, "Q1");
assert.equal(decision.shouldGuess, false);
console.log(decision);
