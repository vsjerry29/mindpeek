import { KnowledgeBase } from "../knowledge/importer.js";
import { Game } from "./game.js";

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

const game =
  new Game(
    knowledgeBase,
    attributes
  );

function printQuestion(number, result) {
  console.log(`\nQUESTION ${number}`);
  console.dir(result, {
    depth: null,
  });
}

let result = game.next();

printQuestion(1, result);

if (result.type === "question") {
  game.answer(
    result.attribute,
    "Yes"
  );
}

result = game.next();

printQuestion(2, result);

if (result.type === "question") {
  /*
   * We are thinking of Messi.
   */
  if (
    result.attribute === "argentine"
  ) {
    game.answer(
      result.attribute,
      "Yes"
    );
  } else if (
    result.attribute === "footballer"
  ) {
    game.answer(
      result.attribute,
      "Yes"
    );
  } else {
    game.answer(
      result.attribute,
      "No"
    );
  }
}

result = game.next();

printQuestion(3, result);

console.log("\nFINAL RESULT");
console.dir(result, {
  depth: null,
});

console.log("\nFINAL STATE");
console.dir(
  game.getState(),
  {
    depth: null,
  }
);

console.log("\nTOP CANDIDATES:");
console.table(
  game.getTopCandidates()
);