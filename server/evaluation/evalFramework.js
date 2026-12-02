import {
  buildReliabilityDiagram,
  computeBrierScore,
  ConfidenceCalibrator,
} from "../engine/calibration.js";
import { Game } from "../engine/game.js";
import { validateSimpleQuestion } from "../engine/questionLanguage.js";
import { KnowledgeBase } from "../knowledge/importer.js";
import { seedKnowledgeBase } from "../knowledge/seedData.js";

function createSeededRng(seed = 20261202) {
  let state = seed >>> 0;
  return function nextRandom() {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

export const DEV_EVALUATION_CASES = [
  { label: "Cristiano Ronaldo", category: "characters", tier: "common" },
  { label: "Spider-Man", category: "characters", tier: "common" },
  { label: "Interstellar", category: "movies", tier: "common" },
  { label: "Lion", category: "animals", tier: "common" },
  { label: "Smartphone", category: "objects", tier: "common" },
  { label: "Eiffel Tower", category: "places", tier: "common" },
  { label: "Apple", category: "brands", tier: "common" },
  { label: "Pizza", category: "food", tier: "common" },
  { label: "Chess", category: "anything", tier: "common" },
  { label: "Kaithi", category: "movies", tier: "regional_indian_tamil" },
  { label: "Kamal Haasan", category: "characters", tier: "multi_profession" },
  { label: "Biryani", category: "food", tier: "regional_indian_tamil" },
];

export const HELDOUT_EVALUATION_CASES = [
  { label: "Albert Einstein", category: "characters", tier: "common" },
  { label: "Ada Lovelace", category: "characters", tier: "uncommon" },
  { label: "Arnold Schwarzenegger", category: "characters", tier: "multi_profession" },
  { label: "Donald Glover", category: "characters", tier: "multi_profession" },
  { label: "A. R. Rahman", category: "characters", tier: "regional_indian_tamil" },
  { label: "Nayakan", category: "movies", tier: "regional_indian_tamil" },
  { label: "Slumdog Millionaire", category: "movies", tier: "multi_dimension" },
  { label: "The White Tiger", category: "movies", tier: "multi_dimension" },
  { label: "RRR", category: "movies", tier: "regional_indian_tamil" },
  { label: "Spirited Away", category: "movies", tier: "uncommon" },
  { label: "Parasite", category: "movies", tier: "uncommon" },
  { label: "Axolotl", category: "animals", tier: "uncommon" },
  { label: "Komodo Dragon", category: "animals", tier: "uncommon" },
  { label: "Sextant", category: "objects", tier: "uncommon" },
  { label: "Guitar", category: "objects", tier: "common" },
  { label: "Chennai", category: "places", tier: "regional_indian_tamil" },
  { label: "Lake Baikal", category: "places", tier: "uncommon" },
  { label: "Zoho", category: "brands", tier: "regional_indian_tamil" },
  { label: "Bang & Olufsen", category: "brands", tier: "uncommon" },
  { label: "South Indian Filter Coffee", category: "food", tier: "regional_indian_tamil" },
  { label: "Kimchi", category: "food", tier: "uncommon" },
  { label: "Bitcoin", category: "anything", tier: "uncommon" },
  // Open-world entity omitted initially from seed KB and injected dynamically when pool needs discovery
  {
    label: "Vada Chennai",
    category: "movies",
    tier: "missing_from_kb_discovered",
    externalEntity: {
      id: "eval_wd_vada_chennai",
      label: "Vada Chennai",
      aliases: ["VadaChennai"],
      category: "movies",
      types: ["work"],
      attributes: {
        movie: true,
        tv_series: false,
        animated: false,
        origin_asia: true,
        origin_india: true,
        origin_south_india: true,
        set_in_india: true,
        filmed_in_india: true,
        language_tamil: true,
        language_english: false,
        released_after_2010: true,
        released_before_1995: false,
        genre_crime_gangster: true,
        genre_action_thriller: true,
        genre_drama: true,
        urban_realistic_setting: true,
      },
      metadata: { popularity: 52, sourceConfidence: 0.94, trustLevel: "verified_external" },
    },
  },
];

function simulatePlayerAnswer(targetEntity, attribute, { noisy = false, rng }) {
  const val = targetEntity.attributes?.[attribute];
  if (val === undefined) {
    return "Don't Know";
  }

  if (noisy) {
    const roll = rng();
    if (roll < 0.08) return "Don't Know";
    if (roll < 0.22) return val ? "Probably" : "Probably Not";
  }

  return val ? "Yes" : "No";
}

export function runSingleSimulatedCase(
  testCase,
  { knowledgeBase, noisy = false, rng = createSeededRng(42), maxTurns = 35 } = {}
) {
  const startMs = Date.now();
  const target =
    testCase.externalEntity ||
    knowledgeBase.searchAlias(testCase.label, 1)[0] ||
    knowledgeBase.getAllEntities(500).find((e) => e.label === testCase.label);

  if (!target) {
    return {
      label: testCase.label,
      category: testCase.category,
      tier: testCase.tier,
      won: false,
      questionsAsked: 0,
      wrongGuesses: 0,
      languageViolations: 0,
      latencyMs: Date.now() - startMs,
      error: "Target missing from KB",
    };
  }

  const game = new Game(knowledgeBase, null, {
    category: testCase.category,
    maxQuestions: maxTurns,
    lookaheadDepth: 2,
    guesser: {
      confidenceThreshold: 0.72,
      gapThreshold: 0.16,
      minimumQuestions: 4,
      minimumSupportingClues: 3,
      minimumIndependentClusters: 2,
    },
  });

  let won = false;
  let wrongGuesses = 0;
  let languageViolations = 0;
  let externalInjected = false;
  const guessRecords = [];

  for (let turnIdx = 0; turnIdx < maxTurns; turnIdx++) {
    // Simulate open-world external lookup once enough core traits are gathered
    if (
      testCase.externalEntity &&
      !externalInjected &&
      (game.answers.length >= 4 || game.getState().unknownProbability > 0.22)
    ) {
      game.addExternalCandidates([testCase.externalEntity]);
      externalInjected = true;
    }

    const turn = game.next();
    if (turn.type === "guess") {
      const isCorrect =
        turn.candidate?.label?.toLowerCase() === target.label.toLowerCase();
      guessRecords.push({
        predictedConfidence: turn.confidence,
        correct: isCorrect,
        guess: turn.candidate?.label,
        atQuestion: game.answers.length,
      });

      if (isCorrect) {
        won = true;
        break;
      } else {
        wrongGuesses++;
        game.rejectGuess(turn.candidate);
      }
    } else if (turn.type === "question") {
      const check = validateSimpleQuestion(turn.question, {
        category: testCase.category,
        autoSimplify: false,
      });
      if (!check.valid) {
        languageViolations++;
      }
      const playerAns = simulatePlayerAnswer(target, turn.attribute, { noisy, rng });
      game.answer(turn.attribute, playerAns, { questionText: turn.question });
    } else {
      break;
    }
  }

  return {
    label: target.label,
    category: testCase.category,
    tier: testCase.tier,
    won,
    questionsAsked: game.answers.length,
    wrongGuesses,
    languageViolations,
    latencyMs: Date.now() - startMs,
    guessRecords,
  };
}

export function runEvaluationSuite({
  cases = HELDOUT_EVALUATION_CASES,
  noisy = false,
  seed = 20261202,
} = {}) {
  const kb = new KnowledgeBase(":memory:");
  seedKnowledgeBase(kb);
  const rng = createSeededRng(seed);

  try {
    const results = cases.map((tc) =>
      runSingleSimulatedCase(tc, { knowledgeBase: kb, noisy, rng })
    );

    const total = results.length;
    const wins = results.filter((r) => r.won);
    const allGuessRecords = results.flatMap((r) => r.guessRecords || []);
    const brier = computeBrierScore(allGuessRecords);
    const reliability = buildReliabilityDiagram(allGuessRecords, 10);

    const byCategory = {};
    for (const r of results) {
      if (!byCategory[r.category]) {
        byCategory[r.category] = { total: 0, won: 0, avgQuestions: 0 };
      }
      byCategory[r.category].total++;
      if (r.won) byCategory[r.category].won++;
      byCategory[r.category].avgQuestions += r.questionsAsked;
    }
    for (const c of Object.values(byCategory)) {
      c.accuracy = Number((c.won / c.total).toFixed(3));
      c.avgQuestions = Number((c.avgQuestions / c.total).toFixed(2));
    }

    return {
      totalCases: total,
      winCount: wins.length,
      accuracy: total > 0 ? Number((wins.length / total).toFixed(4)) : 0,
      avgQuestionsAll:
        total > 0
          ? Number((results.reduce((s, r) => s + r.questionsAsked, 0) / total).toFixed(2))
          : 0,
      avgQuestionsWon:
        wins.length > 0
          ? Number((wins.reduce((s, r) => s + r.questionsAsked, 0) / wins.length).toFixed(2))
          : 0,
      avgWrongGuesses:
        total > 0
          ? Number((results.reduce((s, r) => s + r.wrongGuesses, 0) / total).toFixed(2))
          : 0,
      totalLanguageViolations: results.reduce((s, r) => s + r.languageViolations, 0),
      avgCaseLatencyMs:
        total > 0
          ? Number((results.reduce((s, r) => s + r.latencyMs, 0) / total).toFixed(2))
          : 0,
      brierScore: brier,
      ece: reliability.ece,
      byCategory,
      results,
    };
  } finally {
    kb.close();
  }
}

export function buildAkinatorBenchmarkTemplate(rounds = []) {
  // Standardized comparison structure for side-by-side manual or scripted Akinator vs MindPeek logs
  const valid = rounds.filter((r) => r && r.entity);
  const summarize = (sideKey) => {
    const sub = valid.filter((r) => r[sideKey]);
    if (sub.length === 0) return { rounds: 0, winRate: null, avgQuestions: null };
    const wins = sub.filter((r) => r[sideKey].won).length;
    const avgQ = sub.reduce((s, r) => s + Number(r[sideKey].questions || 0), 0) / sub.length;
    return {
      rounds: sub.length,
      winRate: Number((wins / sub.length).toFixed(4)),
      avgQuestions: Number(avgQ.toFixed(2)),
    };
  };
  return {
    totalCompared: valid.length,
    mindpeek: summarize("mindpeek"),
    akinator: summarize("akinator"),
  };
}

export { ConfidenceCalibrator };
