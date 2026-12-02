import fs from "node:fs";

import { KnowledgeBase } from "../knowledge/importer.js";
import { ENTITY_TYPES } from "../knowledge/schema.js";
import { Game } from "../engine/game.js";

const MODEL_FILE =
  "./server/ai/question-policy.pkl";

const PYTHON_FEATURE_ATTRIBUTES = [
  "human",
  "fictional",
  "animal",
  "athlete",
  "footballer",
  "actor",
  "musician",
  "politician",
  "argentine",
  "portuguese",
  "superhero",
  "marvel",
  "dc",
];

const ANSWERS = [
  "YES",
  "PROBABLY_YES",
  "UNKNOWN",
  "PROBABLY_NO",
  "NO",
];

const ANSWER_DISTRIBUTIONS = {
  true: {
    YES: 0.75,
    PROBABLY_YES: 0.15,
    UNKNOWN: 0.05,
    PROBABLY_NO: 0.03,
    NO: 0.02,
  },

  false: {
    YES: 0.02,
    PROBABLY_YES: 0.03,
    UNKNOWN: 0.05,
    PROBABLY_NO: 0.15,
    NO: 0.75,
  },

  unknown: {
    YES: 0.075,
    PROBABLY_YES: 0.10,
    UNKNOWN: 0.65,
    PROBABLY_NO: 0.10,
    NO: 0.075,
  },
};

function getTruthState(
  entity,
  attribute
) {
  const value =
    entity?.attributes?.[attribute];

  if (value === true) {
    return "true";
  }

  if (value === false) {
    return "false";
  }

  return "unknown";
}

function sampleAnswer(
  target,
  attribute
) {
  const truth =
    getTruthState(
      target,
      attribute
    );

  const distribution =
    ANSWER_DISTRIBUTIONS[truth];

  const random =
    Math.random();

  let cumulative = 0;

  for (const answer of ANSWERS) {
    cumulative +=
      distribution[answer];

    if (random <= cumulative) {
      return answer;
    }
  }

  return "UNKNOWN";
}

function entropy(probabilities) {
  let value = 0;

  for (const probability of probabilities) {
    if (probability <= 0) {
      continue;
    }

    value -=
      probability *
      Math.log2(probability);
  }

  return value;
}

function createFeatures(
  game,
  question
) {
  const state =
    game.getState();

  const topCandidates =
    game.getTopCandidates(10);

  const topProbabilities =
    topCandidates
      .map(
        candidate =>
          candidate.probability
      );

  while (
    topProbabilities.length < 10
  ) {
    topProbabilities.push(0);
  }

  const features = [
    game.answers.length,

    game.candidates.size,

    state.confidence,

    state.topGap,

    entropy(
      game.candidates
        .getRanked(
          game.candidates.size
        )
        .map(
          candidate =>
            candidate.probability
        )
    ),

    Object.keys(
      game.knownAttributes || {}
    ).length,

    question.score || 0,

    question.coverage || 0,

    question.balance || 0,

    question.informationGain || 0,
  ];

  features.push(
    ...topProbabilities.slice(
      0,
      10
    )
  );

  for (
    const attribute of
    PYTHON_FEATURE_ATTRIBUTES
  ) {
    features.push(
      attribute ===
        question.attribute
        ? 1
        : 0
    );
  }

  return features;
}

function createKnowledgeBase() {
  const knowledgeBase =
    new KnowledgeBase(":memory:");

  knowledgeBase.addMany([
    {
      id: "Q1",
      label: "Lionel Messi",
      aliases: ["Messi"],
      types: [ENTITY_TYPES.HUMAN],
      attributes: {
        human: true,
        fictional: false,
        animal: false,
        athlete: true,
        footballer: true,
        actor: false,
        musician: false,
        politician: false,
        argentine: true,
        portuguese: false,
        superhero: false,
        marvel: false,
        dc: false,
      },
    },

    {
      id: "Q2",
      label: "Cristiano Ronaldo",
      aliases: ["Ronaldo"],
      types: [ENTITY_TYPES.HUMAN],
      attributes: {
        human: true,
        fictional: false,
        animal: false,
        athlete: true,
        footballer: true,
        actor: false,
        musician: false,
        politician: false,
        argentine: false,
        portuguese: true,
        superhero: false,
        marvel: false,
        dc: false,
      },
    },

    {
      id: "Q3",
      label: "Tom Cruise",
      aliases: [],
      types: [ENTITY_TYPES.HUMAN],
      attributes: {
        human: true,
        fictional: false,
        animal: false,
        athlete: false,
        footballer: false,
        actor: true,
        musician: false,
        politician: false,
        argentine: false,
        portuguese: false,
        superhero: false,
        marvel: false,
        dc: false,
      },
    },

    {
      id: "Q4",
      label: "Batman",
      aliases: ["Bruce Wayne"],
      types: [ENTITY_TYPES.FICTIONAL_CHARACTER],
      attributes: {
        human: false,
        fictional: true,
        animal: false,
        athlete: false,
        footballer: false,
        actor: false,
        musician: false,
        politician: false,
        argentine: false,
        portuguese: false,
        superhero: true,
        marvel: false,
        dc: true,
      },
    },
  ]);

  return knowledgeBase;
}

async function loadModel() {
  const pythonScript = `
import pickle
import json

with open(
    "${MODEL_FILE.replaceAll("\\", "/")}",
    "rb"
) as f:
    model_data = pickle.load(f)

print(json.dumps({
    "feature_count": model_data["feature_count"]
}))
`;

  const { spawn } =
    await import("node:child_process");

  return new Promise(
    (resolve, reject) => {
      const child =
        spawn(
          "python",
          ["-c", pythonScript],
          {
            stdio: [
              "ignore",
              "pipe",
              "pipe",
            ],
          }
        );

      let stdout = "";
      let stderr = "";

      child.stdout.on(
        "data",
        data => {
          stdout += data.toString();
        }
      );

      child.stderr.on(
        "data",
        data => {
          stderr += data.toString();
        }
      );

      child.on(
        "close",
        code => {
          if (code !== 0) {
            reject(
              new Error(
                stderr ||
                `Python exited with code ${code}`
              )
            );

            return;
          }

          resolve(
            JSON.parse(
              stdout.trim()
            )
          );
        }
      );
    }
  );
}

async function predict(
  featureRows
) {
  const pythonScript = `
import pickle
import json
import sys

with open(
    "${MODEL_FILE.replaceAll("\\", "/")}",
    "rb"
) as f:
    model_data = pickle.load(f)

rows = json.loads(
    sys.stdin.read()
)

predictions = model_data["model"].predict(rows)

print(json.dumps(
    predictions.tolist()
))
`;

  const { spawn } =
    await import("node:child_process");

  return new Promise(
    (resolve, reject) => {
      const child =
        spawn(
          "python",
          ["-c", pythonScript],
          {
            stdio: [
              "pipe",
              "pipe",
              "pipe",
            ],
          }
        );

      let stdout = "";
      let stderr = "";

      child.stdout.on(
        "data",
        data => {
          stdout += data.toString();
        }
      );

      child.stderr.on(
        "data",
        data => {
          stderr += data.toString();
        }
      );

      child.on(
        "close",
        code => {
          if (code !== 0) {
            reject(
              new Error(
                stderr ||
                `Python exited with code ${code}`
              )
            );

            return;
          }

          resolve(
            JSON.parse(
              stdout.trim()
            )
          );
        }
      );

      child.stdin.write(
        JSON.stringify(
          featureRows
        )
      );

      child.stdin.end();
    }
  );
}

async function selectMLQuestion(
  game
) {
  const ranking =
    game.getQuestionRanking();

  if (ranking.length === 0) {
    return null;
  }

  const features =
    ranking.map(
      question =>
        createFeatures(
          game,
          question
        )
    );

  const predictions =
    await predict(
      features
    );

  const combined =
    ranking.map(
      (question, index) => ({
        ...question,
        mlScore:
          predictions[index],
      })
    );

  combined.sort(
    (a, b) =>
      b.mlScore -
      a.mlScore
  );

  return combined[0];
}

async function runGame(
  knowledgeBase,
  target,
  maxQuestions = 20
) {
  const game =
    new Game(
      knowledgeBase,
      PYTHON_FEATURE_ATTRIBUTES
    );

  for (
    let step = 0;
    step < maxQuestions;
    step++
  ) {
    const decision =
      game.getGuessDecision();

    if (
      decision.shouldGuess
    ) {
      return {
        correct:
          decision.candidate?.id ===
          target.id,

        questions:
          game.answers.length,

        guessed:
          decision.candidate?.label ||
          null,
      };
    }

    const question =
      await selectMLQuestion(
        game
      );

    if (!question) {
      break;
    }

    const answer =
      sampleAnswer(
        target,
        question.attribute
      );

    game.answer(
      question.attribute,
      answer
    );
  }

  const top =
    game.candidates
      .getTopCandidate();

  return {
    correct:
      top?.entity?.id ===
      target.id,

    questions:
      game.answers.length,

    guessed:
      top?.entity?.label ||
      null,
  };
}

async function main() {
  console.log(
    "Checking ML model..."
  );

  const modelInfo =
    await loadModel();

  console.log(
    `Model features: ${modelInfo.feature_count}`
  );

  const knowledgeBase =
    createKnowledgeBase();

  const entities =
    knowledgeBase.getAllEntities();

  const games = 100;

  let correct = 0;
  let totalQuestions = 0;

  console.log("");
  console.log(
    `Running ${games} ML games...`
  );

  for (
    let i = 0;
    i < games;
    i++
  ) {
    const target =
      entities[
        Math.floor(
          Math.random() *
          entities.length
        )
      ];

    const result =
      await runGame(
        knowledgeBase,
        target
      );

    if (result.correct) {
      correct++;
    }

    totalQuestions +=
      result.questions;

    if (
      (i + 1) % 10 === 0
    ) {
      console.log(
        `Completed ${i + 1} / ${games}`
      );
    }
  }

  console.log("");
  console.log(
    "ML policy results:"
  );

  console.log(
    `Accuracy: ${(
      correct / games * 100
    ).toFixed(2)}%`
  );

  console.log(
    `Average questions: ${(
      totalQuestions / games
    ).toFixed(2)}`
  );

  knowledgeBase.close();
}

main().catch(
  error => {
    console.error(
      error
    );

    process.exit(1);
  }
);