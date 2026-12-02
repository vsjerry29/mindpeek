import {
  getQuestionText,
  getQuestionTopic,
  getAvailableQuestions,
} from "./questionGraph.js";

const attributes = [
  "human",
  "footballer",
  "athlete",
  "argentine",
  "portuguese",
  "actor",
];

console.log("\nQUESTION TEXT:");

for (const attribute of attributes) {
  console.log(
    attribute,
    "=>",
    getQuestionText(attribute)
  );
}

console.log("\nTOPICS:");

for (const attribute of attributes) {
  console.log(
    attribute,
    "=>",
    getQuestionTopic(attribute)
  );
}

console.log("\nWITHOUT KNOWN ATTRIBUTES:");

console.log(
  getAvailableQuestions(attributes)
);

console.log("\nIF FOOTBALLER IS ALREADY TRUE:");

console.log(
  getAvailableQuestions(attributes, {
    footballer: true,
  })
);