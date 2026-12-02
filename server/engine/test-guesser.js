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
      footballer: false,
      argentine: false,
    },
  },
]);

const pool = new CandidatePool(kb.getAllEntities());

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

console.log(
  guesser.evaluate({
    candidatePool: pool,
    questionsAsked: 2,
    questionsRemaining: 1,
  })
);