import { KnowledgeBase } from "../knowledge/importer.js";
import { Game } from "../engine/game.js";

const DEFAULT_GAMES = 10000;

const ANSWERS = [
  "YES",
  "PROBABLY_YES",
  "UNKNOWN",
  "PROBABLY_NO",
  "NO",
];

function chooseTarget(entities) {
  if (entities.length === 0) {
    return null;
  }

  return entities[
    Math.floor(
      Math.random() * entities.length
    )
  ];
}

function answerFromEntity(
  entity,
  attribute
) {
  const value =
    entity.attributes?.[attribute];

  if (value === true) {
    return "YES";
  }

  if (value === false) {
    return "NO";
  }

  /*
   * Unknown attributes are deliberately
   * represented as UNKNOWN rather than
   * inventing information.
   */
  return "UNKNOWN";
}

function createTrainingState({
  target,
  game,
  question,
}) {
  const state =
    game.getState();

  return {
    targetId:
      target.id,

    targetLabel:
      target.label,

    questionsAsked:
      game.answers.length,

    candidateCount:
      game.candidates.size,

    confidence:
      state.confidence,

    topGap:
      state.topGap,

    knownAttributes:
      {
        ...state.knownAttributes,
      },

    candidates:
      game.getTopCandidates(20),

    question: {
      attribute:
        question.attribute,

      informationGain:
        question.informationGain,

      score:
        question.score,

      coverage:
        question.coverage,

      balance:
        question.balance,

      topic:
        question.topic,
    },
  };
}

export function simulateGame({
  knowledgeBase,
  attributes,
  maxQuestions = 25,
}) {
  const entities =
    knowledgeBase.getAllEntities();

  const target =
    chooseTarget(
      entities
    );

  if (!target) {
    throw new Error(
      "Knowledge base contains no entities"
    );
  }

  const game =
    new Game(
      knowledgeBase,
      attributes
    );

  const states = [];

  for (
    let step = 0;
    step < maxQuestions;
    step++
  ) {
    const next =
      game.next();

    if (
      next.type === "guess"
    ) {
      return {
        targetId:
          target.id,

        targetLabel:
          target.label,

        guessedId:
          next.candidate?.id ||
          null,

        correct:
          next.candidate?.id ===
          target.id,

        questionsAsked:
          game.answers.length,

        states,
      };
    }

    const trainingState =
      createTrainingState({
        target,
        game,
        question: next,
      });

    states.push(
      trainingState
    );

    const answer =
      answerFromEntity(
        target,
        next.attribute
      );

    game.answer(
      next.attribute,
      answer
    );
  }

  return {
    targetId:
      target.id,

    targetLabel:
      target.label,

    guessedId:
      game
        .candidates
        .getTopCandidate()
        ?.entity
        ?.id || null,

    correct:
      game
        .candidates
        .getTopCandidate()
        ?.entity
        ?.id === target.id,

    questionsAsked:
      game.answers.length,

    states,
  };
}

export function simulateGames({
  knowledgeBase,
  attributes,
  games = DEFAULT_GAMES,
  maxQuestions = 25,
}) {
  const results = [];

  let correct = 0;
  let totalQuestions = 0;

  for (
    let i = 0;
    i < games;
    i++
  ) {
    const result =
      simulateGame({
        knowledgeBase,
        attributes,
        maxQuestions,
      });

    results.push(result);

    if (result.correct) {
      correct++;
    }

    totalQuestions +=
      result.questionsAsked;

    if (
      (i + 1) % 1000 ===
      0
    ) {
      console.log(
        `Simulated ${
          i + 1
        } / ${games}`
      );
    }
  }

  return {
    games,

    accuracy:
      correct / games,

    averageQuestions:
      totalQuestions / games,

    results,
  };
}

export function createTrainingExamples(
  simulationResults
) {
  const examples = [];

  for (
    const result of
    simulationResults.results
  ) {
    /*
     * Only successful games are useful
     * for the first policy model.
     */
    if (!result.correct) {
      continue;
    }

    for (
      const state of
      result.states
    ) {
      examples.push({
        targetId:
          state.targetId,

        candidateCount:
          state.candidateCount,

        questionsAsked:
          state.questionsAsked,

        confidence:
          state.confidence,

        topGap:
          state.topGap,

        knownAttributes:
          state.knownAttributes,

        candidates:
          state.candidates,

        question:
          state.question,
      });
    }
  }

  return examples;
}