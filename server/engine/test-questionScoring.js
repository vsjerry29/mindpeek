import { KnowledgeBase } from "../knowledge/importer.js";
import { CandidatePool } from "./candidates.js";
import { selectBestQuestion } from "./questionSelector.js";
import { rankQuestions } from "./questionScoring.js";

const kb = new KnowledgeBase();

kb.addMany([
  {
    id: "Q1",
    label: "Lionel Messi",
    types: ["human"],
    attributes: {
      human: true,
      footballer: true,
      athlete: true,
      argentine: true,
      actor: false,
    },
  },

  {
    id: "Q2",
    label: "Cristiano Ronaldo",
    types: ["human"],
    attributes: {
      human: true,
      footballer: true,
      athlete: true,
      argentine: false,
      actor: false,
    },
  },

  {
    id: "Q3",
    label: "Tom Cruise",
    types: ["human"],
    attributes: {
      human: true,
      footballer: false,
      athlete: false,
      argentine: false,
      actor: true,
    },
  },

  {
    id: "Q4",
    label: "Batman",
    types: ["fictional_character"],
    attributes: {
      human: false,
      footballer: false,
      athlete: false,
      argentine: false,
      actor: false,
    },
  },
]);

const pool = new CandidatePool(kb.getAllEntities());

const attributes = [
  "human",
  "footballer",
  "athlete",
  "argentine",
  "actor",
];

const informationRanking =
  selectBestQuestion(
    pool,
    attributes
  );

const informationGainMap = {};

for (const result of informationRanking) {
  informationGainMap[
    result.attribute
  ] = result.informationGain;
}

const ranked =
  rankQuestions({
    candidatePool: pool,
    questions: attributes,
    informationGainMap,
    recentAttributes: [],
    askedAttributes: [],
    knownAttributes: {},
  });

console.table(ranked);