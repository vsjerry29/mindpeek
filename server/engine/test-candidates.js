import { KnowledgeBase } from "../knowledge/importer.js";
import { CandidatePool } from "./candidates.js";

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
      portuguese: true,
      actor: false,
    },
  },

  {
    id: "Q3",
    label: "Batman",
    aliases: ["Bruce Wayne"],
    types: ["fictional_character"],
    attributes: {
      footballer: false,
      fictional: true,
      superhero: true,
    },
  },
]);

// Start with only human candidates
const pool = new CandidatePool(
  kb.getByType("human")
);

console.log("\nINITIAL CANDIDATES:");
console.table(pool.getRanked());


// User answers:
// "Is the person Argentine?"
// Answer: Yes
pool.applyEvidence(
  "argentine",
  "Yes"
);

console.log("\nAFTER 'ARGENTINE = YES':");
console.table(pool.getRanked());


// Current best guess
console.log("\nTOP CANDIDATE:");
console.log(pool.getTopCandidate());


// Confidence of best candidate
console.log("\nCONFIDENCE:");
console.log(pool.getConfidence());


// Difference between #1 and #2
console.log("\nTOP GAP:");
console.log(pool.getTopGap());