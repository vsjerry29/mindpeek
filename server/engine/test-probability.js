import {
  getLikelihood,
  applyEvidence,
} from "./probability.js";

const messi = {
  id: "Q1",
  label: "Lionel Messi",
  attributes: {
    footballer: true,
    argentine: true,
    actor: false,
  },
};

const unknownPerson = {
  id: "Q2",
  label: "Unknown Person",
  attributes: {},
};

console.log(
  "\n=== LIKELIHOODS ==="
);

console.log(
  "Messi + footballer + YES:",
  getLikelihood({
    entity: messi,
    attribute: "footballer",
    answer: "Yes",
  })
);

console.log(
  "Messi + footballer + NO:",
  getLikelihood({
    entity: messi,
    attribute: "footballer",
    answer: "No",
  })
);

console.log(
  "Unknown attribute + YES:",
  getLikelihood({
    entity: unknownPerson,
    attribute: "footballer",
    answer: "Yes",
  })
);

console.log(
  "\n=== PROBABILITY UPDATES ==="
);

console.log(
  "Prior 50% + YES:",
  applyEvidence({
    currentProbability: 0.5,
    entity: messi,
    attribute: "footballer",
    answer: "Yes",
  })
);

console.log(
  "Prior 50% + NO:",
  applyEvidence({
    currentProbability: 0.5,
    entity: messi,
    attribute: "footballer",
    answer: "No",
  })
);

console.log(
  "Prior 50% + UNKNOWN:",
  applyEvidence({
    currentProbability: 0.5,
    entity: messi,
    attribute: "footballer",
    answer: "Don't know",
  })
);

console.log(
  "\n=== RELIABILITY ==="
);

console.log(
  "Reliability 1.0:",
  applyEvidence({
    currentProbability: 0.5,
    entity: messi,
    attribute: "footballer",
    answer: "Yes",
    reliability: 1.0,
  })
);

console.log(
  "Reliability 0.5:",
  applyEvidence({
    currentProbability: 0.5,
    entity: messi,
    attribute: "footballer",
    answer: "Yes",
    reliability: 0.5,
  })
);

console.log(
  "Reliability 0.1:",
  applyEvidence({
    currentProbability: 0.5,
    entity: messi,
    attribute: "footballer",
    answer: "Yes",
    reliability: 0.1,
  })
);