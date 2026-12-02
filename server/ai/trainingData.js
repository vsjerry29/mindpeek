import { Game } from "../engine/game.js";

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

const LIKELIHOODS = {
  YES: {
    true: 0.95,
    false: 0.05,
    unknown: 0.50,
  },

  PROBABLY_YES: {
    true: 0.80,
    false: 0.20,
    unknown: 0.50,
  },

  UNKNOWN: {
    true: 0.50,
    false: 0.50,
    unknown: 0.50,
  },

  PROBABLY_NO: {
    true: 0.20,
    false: 0.80,
    unknown: 0.50,
  },

  NO: {
    true: 0.05,
    false: 0.95,
    unknown: 0.50,
  },
};

function getTruthState(entity, attribute) {
  const value = entity?.attributes?.[attribute];

  if (value === true) {
    return "true";
  }

  if (value === false) {
    return "false";
  }

  return "unknown";
}

function entropy(probabilities) {
  let result = 0;

  for (const probability of probabilities) {
    if (probability <= 0) {
      continue;
    }

    result -= probability * Math.log2(probability);
  }

  return result;
}

function normalizeWeights(weights) {
  const total = weights.reduce(
    (sum, item) => sum + item.weight,
    0
  );

  if (total <= 0) {
    return weights.map(item => ({
      ...item,
      probability: 0,
    }));
  }

  return weights.map(item => ({
    ...item,
    probability: item.weight / total,
  }));
}

function posteriorForAnswer(
  candidates,
  attribute,
  answer
) {
  const weighted = candidates.map(candidate => {
    const truth = getTruthState(
      candidate.entity,
      attribute
    );

    const likelihood =
      LIKELIHOODS[answer][truth];

    return {
      entity: candidate.entity,
      probability: candidate.probability,
      weight:
        candidate.probability * likelihood,
    };
  });

  return normalizeWeights(weighted);
}

function posteriorEntropy(
  candidates,
  attribute,
  answer
) {
  const posterior =
    posteriorForAnswer(
      candidates,
      attribute,
      answer
    );

  return entropy(
    posterior.map(
      candidate => candidate.probability
    )
  );
}

function targetAnswerDistribution(
  target,
  attribute
) {
  const truth =
    getTruthState(
      target,
      attribute
    );

  return ANSWER_DISTRIBUTIONS[truth];
}

function expectedEntropy(
  candidates,
  target,
  attribute
) {
  const distribution =
    targetAnswerDistribution(
      target,
      attribute
    );

  let result = 0;

  for (const answer of ANSWERS) {
    const answerProbability =
      distribution[answer];

    result +=
      answerProbability *
      posteriorEntropy(
        candidates,
        attribute,
        answer
      );
  }

  return result;
}

function evaluateQuestion(
  candidates,
  target,
  question,
  currentEntropy
) {
  const expected =
    expectedEntropy(
      candidates,
      target,
      question.attribute
    );

  return {
    ...question,
    expectedEntropy: expected,
    oracleInformationGain:
      Math.max(
        0,
        currentEntropy - expected
      ),
  };
}

export function findOracleQuestion(
  game,
  target
) {
  const rankedQuestions =
    game.getQuestionRanking();

  if (
    !rankedQuestions ||
    rankedQuestions.length === 0
  ) {
    return null;
  }

  const candidates =
    game.candidates.getRanked(
      game.candidates.size
    );

  if (candidates.length === 0) {
    return null;
  }

  const currentEntropy =
    entropy(
      candidates.map(
        candidate =>
          candidate.probability
      )
    );

  const evaluated =
    rankedQuestions.map(
      question =>
        evaluateQuestion(
          candidates,
          target,
          question,
          currentEntropy
        )
    );

  evaluated.sort(
    (a, b) =>
      b.oracleInformationGain -
      a.oracleInformationGain
  );

  return evaluated[0];
}

export function rankOracleQuestions(
  game,
  target
) {
  const rankedQuestions =
    game.getQuestionRanking();

  if (
    !rankedQuestions ||
    rankedQuestions.length === 0
  ) {
    return [];
  }

  const candidates =
    game.candidates.getRanked(
      game.candidates.size
    );

  if (candidates.length === 0) {
    return [];
  }

  const currentEntropy =
    entropy(
      candidates.map(
        candidate =>
          candidate.probability
      )
    );

  return rankedQuestions
    .map(question =>
      evaluateQuestion(
        candidates,
        target,
        question,
        currentEntropy
      )
    )
    .sort(
      (a, b) =>
        b.oracleInformationGain -
        a.oracleInformationGain
    );
}

function sampleAnswer(
  target,
  attribute
) {
  const distribution =
    targetAnswerDistribution(
      target,
      attribute
    );

  const random = Math.random();

  let cumulative = 0;

  for (const answer of ANSWERS) {
    cumulative += distribution[answer];

    if (random <= cumulative) {
      return answer;
    }
  }

  return "UNKNOWN";
}

function createFeatureVector(
  game,
  oracleQuestion
) {
  const state =
    game.getState();

  const topCandidates =
    game.getTopCandidates(10);

  return {
    questionsAsked:
      game.answers.length,

    candidateCount:
      game.candidates.size,

    confidence:
      state.confidence,

    topGap:
      state.topGap,

    entropy:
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

    knownAttributeCount:
      Object.keys(
        game.knownAttributes || {}
      ).length,

    topCandidateProbabilities:
      topCandidates.map(
        candidate =>
          candidate.probability
      ),

    oracleAttribute:
      oracleQuestion.attribute,

    oracleInformationGain:
      oracleQuestion.oracleInformationGain,

    oracleExpectedEntropy:
      oracleQuestion.expectedEntropy,

    topic:
      oracleQuestion.topic || null,
  };
}

export function generateTrainingGame({
  knowledgeBase,
  attributes,
  target,
  maxQuestions = 25,
}) {
  const game =
    new Game(
      knowledgeBase,
      attributes
    );

  const examples = [];

  for (
    let step = 0;
    step < maxQuestions;
    step++
  ) {
    const next =
      game.next();

    if (next.type === "guess") {
      return {
        targetId: target.id,
        targetLabel: target.label,
        correct:
          next.candidate?.id ===
          target.id,
        questionsAsked:
          game.answers.length,
        examples,
      };
    }

    const oracleQuestion =
      findOracleQuestion(
        game,
        target
      );

    if (!oracleQuestion) {
      break;
    }

    const features =
      createFeatureVector(
        game,
        oracleQuestion
      );

    examples.push({
      targetId: target.id,
      targetLabel: target.label,

      state: features,

      label: {
        attribute:
          oracleQuestion.attribute,

        topic:
          oracleQuestion.topic || null,

        informationGain:
          oracleQuestion.oracleInformationGain,
      },

      availableQuestions:
        game.getQuestionRanking().map(
          question => ({
            attribute:
              question.attribute,

            topic:
              question.topic || null,

            score:
              question.score,

            coverage:
              question.coverage,

            balance:
              question.balance,

            informationGain:
              question.informationGain,

            oracleInformationGain:
              rankOracleQuestions(
                game,
                target
              ).find(
                item =>
                  item.attribute ===
                  question.attribute
              )?.oracleInformationGain ?? 0,
          })
        ),
    });

    const answer =
      sampleAnswer(
        target,
        next.attribute
      );

    game.answer(
      next.attribute,
      answer
    );
  }

  const top =
    game.candidates.getTopCandidate();

  return {
    targetId: target.id,
    targetLabel: target.label,
    guessedId:
      top?.entity?.id || null,
    correct:
      top?.entity?.id === target.id,
    questionsAsked:
      game.answers.length,
    examples,
  };
}

export function generateTrainingDataset({
  knowledgeBase,
  attributes,
  games = 1000,
  maxQuestions = 25,
}) {
  const entities =
    knowledgeBase.getAllEntities();

  if (entities.length === 0) {
    throw new Error(
      "Knowledge base contains no entities"
    );
  }

  const examples = [];
  let correct = 0;
  let totalQuestions = 0;

  for (
    let index = 0;
    index < games;
    index++
  ) {
    const target =
      entities[
        Math.floor(
          Math.random() *
          entities.length
        )
      ];

    const result =
      generateTrainingGame({
        knowledgeBase,
        attributes,
        target,
        maxQuestions,
      });

    if (result.correct) {
      correct++;
    }

    totalQuestions +=
      result.questionsAsked;

    examples.push(
      ...result.examples
    );

    if (
      (index + 1) % 100 === 0
    ) {
      console.log(
        `Generated ${index + 1} / ${games} games`
      );
    }
  }

  return {
    games,
    accuracy:
      correct / games,
    averageQuestions:
      totalQuestions / games,
    examples,
  };
}