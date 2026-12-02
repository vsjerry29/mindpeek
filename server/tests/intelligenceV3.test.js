import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import {
  buildReliabilityDiagram,
  computeBrierScore,
  ConfidenceCalibrator,
} from "../engine/calibration.js";
import { CandidatePool } from "../engine/candidates.js";
import { Guesser } from "../engine/guesser.js";
import { scoreEntityEvidence } from "../engine/probability.js";
import {
  getAllQuestionDefinitions,
  propagateImplications,
} from "../engine/questionGraph.js";
import {
  findBannedLanguageTerms,
  simplifyQuestionText,
  validateSimpleQuestion,
} from "../engine/questionLanguage.js";
import { evaluateQuestionInformationGain } from "../engine/questionSelector.js";
import { SelfCorrectionMonitor } from "../engine/selfCorrection.js";
import {
  DEV_EVALUATION_CASES,
  HELDOUT_EVALUATION_CASES,
  runEvaluationSuite,
} from "../evaluation/evalFramework.js";
import {
  deduplicateCandidates,
  ExternalKnowledgeRetriever,
  mapWikidataRecordToEntity,
} from "../knowledge/externalRetriever.js";
import { KnowledgeBase } from "../knowledge/importer.js";
import { seedKnowledgeBase } from "../knowledge/seedData.js";
import {
  normalizeModelTurn,
  sanitizeDiscoveryPayload,
} from "../services/aiClient.js";
import { GameStore } from "../services/sessionStore.js";
import { TursoHttpClient } from "../services/tursoClient.js";

test("1. Plain-English validator bans formal jargon & enforces natural phrasing across static question graph", () => {
  const defs = getAllQuestionDefinitions();
  for (const [attr, def] of Object.entries(defs)) {
    const check = validateSimpleQuestion(def.question, { autoSimplify: false });
    assert.equal(
      check.valid,
      true,
      `Static question for '${attr}' failed plain-English check: "${def.question}" -> ${check.issues.join("; ")}`
    );
    assert.equal(check.bannedMatches.length, 0);
  }

  // Bad V2/robotic examples are caught or simplified cleanly
  const bad1 = findBannedLanguageTerms("Is the production primarily from India?");
  assert.ok(bad1.includes("production") && bad1.includes("primarily"));
  assert.equal(
    simplifyQuestionText("Is the production primarily from India?"),
    "Is it from India?"
  );
  assert.equal(
    simplifyQuestionText("Is the work associated with Japanese origins?"),
    "Is it from Japan?"
  );
  assert.equal(
    simplifyQuestionText("Is your secret primarily utilised indoors?"),
    "Is it mostly used indoors?"
  );

  // normalizeModelTurn auto-simplifies formal phrasing when possible cleanly
  const normalized = normalizeModelTurn(
    {
      type: "question",
      question: "Did this entity originate in France?",
      confidence: 0.3,
      reaction: "curious",
    },
    { answers: [], rejectedGuesses: [], forceGuess: false }
  );
  assert.equal(normalized.question, "Did it come from France?");

  // AI discovery filters out compound/ambiguous questions and rewrites formal ones
  const discovery = sanitizeDiscoveryPayload(
    {
      candidateQuestions: [
        { question: "Is it a Tamil movie?" },
        { question: "Is the production from India? Wait is it animated?" },
      ],
    },
    [],
    []
  );
  assert.equal(discovery.candidateQuestions.length, 1);
  assert.equal(discovery.candidateQuestions[0].question, "Is it a Tamil movie?");
});

test("2. Trait graph & Wikidata mapper decouple language, origin, filming, setting & allow multi-profession/genre", () => {
  // Indian origin is compatible with English language
  const indianExpanded = propagateImplications({ origin_india: "YES", language_english: "YES" });
  assert.equal(indianExpanded.origin_asia, "YES");
  assert.equal(indianExpanded.language_english, "YES");

  // Tamil language does NOT falsely force India-only origin
  const tamilExpanded = propagateImplications({ language_tamil: "YES" });
  assert.equal(tamilExpanded.origin_india, undefined);
  assert.equal(tamilExpanded.language_english, undefined);

  // Japanese language does NOT falsely force East Asia or Japan origin
  const jpExpanded = propagateImplications({ language_japanese: "YES" });
  assert.equal(jpExpanded.origin_east_asia, undefined);
  assert.equal(jpExpanded.origin_japan, undefined);

  // Multi-profession athlete+actor+politician (Arnold Schwarzenegger / Kamal Haasan) stays completely valid
  const multiProf = propagateImplications({
    athlete: "YES",
    actor: "YES",
    politician: "YES",
    musician: "YES",
  });
  assert.equal(multiProf.human, "YES");
  assert.equal(multiProf.actor, "YES");
  assert.equal(multiProf.politician, "YES");
  assert.equal(multiProf.musician, "YES");

  // Wikidata Tamil claim maps ONLY language_tamil without forcing origin_india or !english, and parses P840/P915 cleanly
  const wdMapped = mapWikidataRecordToEntity(
    {
      id: "Q_DIASPORA",
      labels: { en: { value: "Tamil Diaspora Documentary" } },
      claims: {
        P31: [{ mainsnak: { datavalue: { value: { id: "Q11424" } } } }],
        P364: [{ mainsnak: { datavalue: { value: { id: "Q5885" } } } }],
        P495: [{ mainsnak: { datavalue: { value: { id: "Q854" } } } }], // Sri Lanka
        P840: [{ mainsnak: { datavalue: { value: { id: "Q668" } } } }], // Set in India
      },
    },
    "movies"
  );
  assert.equal(wdMapped.attributes.language_tamil, true);
  assert.equal(wdMapped.attributes.origin_sri_lanka, true);
  assert.equal(wdMapped.attributes.origin_india, undefined);
  assert.equal(wdMapped.attributes.set_in_india, true);
});

test("3. Correlated evidence cluster damping preserves order invariance & outperforms redundant clue stacking", () => {
  const eCorrelatedOnly = {
    id: "corr",
    label: "Regional Only",
    attributes: { origin_asia: true, origin_india: true, origin_south_india: true },
    metadata: { popularity: 50 },
  };
  const eIndependent = {
    id: "indep",
    label: "Three Independent Dimensions",
    attributes: { origin_india: true, language_tamil: true, genre_crime_gangster: true },
    metadata: { popularity: 50 },
  };

  // Correlated cluster: 3 geography answers yield LESS raw log weight than 3 independent dimensions
  const corrSummary = scoreEntityEvidence(eCorrelatedOnly, [
    { attribute: "origin_asia", answer: "Yes" },
    { attribute: "origin_india", answer: "Yes" },
    { attribute: "origin_south_india", answer: "Yes" },
  ]);
  const indepSummary = scoreEntityEvidence(eIndependent, [
    { attribute: "origin_india", answer: "Yes" },
    { attribute: "language_tamil", answer: "Yes" },
    { attribute: "genre_crime_gangster", answer: "Yes" },
  ]);

  assert.equal(corrSummary.independentSupportClusters, 1);
  assert.equal(indepSummary.independentSupportClusters, 3);
  assert.ok(indepSummary.evidenceLog > corrSummary.evidenceLog);

  // Order invariance even with correlated damping active
  const pool1 = new CandidatePool([eCorrelatedOnly, eIndependent]);
  const pool2 = new CandidatePool([eIndependent, eCorrelatedOnly]);
  for (const attr of ["origin_asia", "origin_india", "origin_south_india", "language_tamil"]) {
    pool1.applyEvidence(attr, "Yes");
  }
  for (const attr of ["language_tamil", "origin_south_india", "origin_india", "origin_asia"]) {
    pool2.applyEvidence(attr, "Yes");
  }
  const p1 = pool1.getAll().find((c) => c.entity.id === "corr").probability;
  const p2 = pool2.getAll().find((c) => c.entity.id === "corr").probability;
  assert.ok(Math.abs(p1 - p2) < 1e-12);
});

test("4. Lookahead depth-2 planner discovers higher multi-step information gain fast (<50ms)", () => {
  const pool = new CandidatePool([
    { id: "a", label: "Cris Ronaldo", attributes: { athlete: true, footballer: true, origin_europe: true } },
    { id: "b", label: "Virat Kohli", attributes: { athlete: true, cricketer: true, origin_india: true } },
    { id: "c", label: "Kamal Haasan", attributes: { athlete: false, actor: true, origin_india: true } },
    { id: "d", label: "Donald Glover", attributes: { athlete: false, actor: true, origin_north_america: true } },
  ]);

  const t0 = Date.now();
  const res = evaluateQuestionInformationGain(pool, "athlete", {
    lookaheadDepth: 2,
    allAttributes: ["athlete", "footballer", "cricketer", "origin_india", "origin_north_america"],
    knownAttributes: {},
  });
  const elapsed = Date.now() - t0;

  assert.ok(res.lookaheadGain > res.informationGain);
  assert.ok(elapsed < 50, `Lookahead too slow: ${elapsed}ms`);
});

test("5. Wikipedia fallback + alias deduplication merges duplicate entities & decouples mass", async () => {
  const retriever = new ExternalKnowledgeRetriever({
    fetchFn: async (url) => {
      if (url.includes("wikidata.org")) {
        return { ok: true, json: async () => ({ search: [] }) };
      }
      if (url.includes("action=query&list=search")) {
        return {
          ok: true,
          json: async () => ({ query: { search: [{ title: "Vada Chennai" }] } }),
        };
      }
      if (url.includes("page/summary")) {
        return {
          ok: true,
          json: async () => ({
            title: "Vada Chennai",
            description: "2018 Indian Tamil-language crime film.",
            extract: "Vada Chennai is a 2018 Indian Tamil crime drama film directed by Vetrimaaran.",
            content_urls: { desktop: { page: "https://en.wikipedia.org/wiki/Vada_Chennai" } },
          }),
        };
      }
      return { ok: false };
    },
  });

  const kb = new KnowledgeBase(":memory:");
  try {
    const ext = await retriever.searchAndRetrieve({
      queries: ["Vada Chennai"],
      category: "movies",
      knowledgeBase: kb,
    });
    assert.equal(ext.length, 1);
    assert.equal(ext[0].label, "Vada Chennai");
    assert.equal(ext[0].attributes.language_tamil, true);
    assert.equal(ext[0].attributes.origin_india, true);
    assert.equal(ext[0].attributes.genre_crime_gangster, true);

    // Alias deduplication combines Wikidata + LLM proposal cleanly into one entry
    const deduped = deduplicateCandidates([
      ext[0],
      {
        id: "llm_vadachennai_movies",
        label: "Vada Chennai",
        aliases: ["VadaChennai"],
        attributes: { urban_realistic_setting: true },
        metadata: { popularity: 40, trustLevel: "provisional" },
      },
    ]);
    assert.equal(deduped.length, 1);
    assert.equal(deduped[0].attributes.urban_realistic_setting, true);
    assert.equal(deduped[0].metadata.trustLevel, "verified_external");
  } finally {
    kb.close();
  }
});

test("6. Dynamic wrong-guess recovery removes mandatory 10Q delay & triggers early when clear clues distinguish", () => {
  const guesser = new Guesser({
    confidenceThreshold: 0.72,
    gapThreshold: 0.2,
    minimumQuestions: 4,
    minimumSupportingClues: 3,
    minimumIndependentClusters: 2,
  });

  const rejected = {
    id: "e1",
    label: "Cristiano Ronaldo",
    types: ["human"],
    attributes: { human: true, footballer: true, origin_europe: true, actor: false },
  };
  const nextTop = {
    id: "e2",
    label: "A. R. Rahman",
    types: ["human"],
    attributes: {
      human: true,
      footballer: false,
      musician: true,
      origin_india: true,
      language_tamil: true,
      actor: false,
    },
    metadata: { popularity: 80, sourceConfidence: 1 },
  };

  const pool = new CandidatePool([nextTop], { includeUnknownHypothesis: true });
  pool.applyEvidence("human", "Yes");
  pool.applyEvidence("origin_india", "Yes");
  pool.applyEvidence("language_tamil", "Yes");
  pool.applyEvidence("musician", "Yes");

  const decision = guesser.evaluate({
    candidatePool: pool,
    questionsAsked: 6,
    questionsRemaining: 10,
    turnsSinceLastGuess: 2,
    rejectedHistory: [{ entity: rejected, label: "Cristiano Ronaldo", atQuestion: 4 }],
    answersAfterLastReject: [
      { attribute: "origin_india", answer: "Yes" },
      { attribute: "musician", answer: "Yes" },
    ],
    bestQuestion: { informationGain: 0.08, lookaheadGain: 0.08 },
  });

  assert.equal(decision.shouldGuess, true, `Expected prompt dynamic recovery guess, got reason: ${decision.reason}`);
});

test("7. SelfCorrectionMonitor catches contradictory pool, Don't Know spikes, overconfidence & emits clarifier", () => {
  const monitor = new SelfCorrectionMonitor();
  const pool = new CandidatePool([
    {
      id: "thin",
      label: "Thin Guess",
      attributes: { movie: true, origin_india: true },
      metadata: { trustLevel: "provisional", sourceConfidence: 0.7 },
    },
  ]);
  pool.applyEvidence("movie", "Yes");
  pool.applyEvidence("language_tamil", "Don't Know");
  pool.applyEvidence("genre_comedy", "Don't Know");

  const report = monitor.analyze({
    category: "movies",
    candidatePool: pool,
    answers: [
      { attribute: "movie", answer: "YES" },
      { attribute: "language_tamil", answer: "UNKNOWN" },
      { attribute: "genre_comedy", answer: "UNKNOWN" },
    ],
    knownAttributes: { movie: "YES" },
    entropy: 0.4,
    availableAttributes: ["animated", "released_after_2010"],
  });

  assert.ok(report.signals.includes("elevated_player_uncertainty"));
  assert.ok(report.signals.includes("overconfidence_thin_evidence"));
  assert.equal(report.simplifyQuestions, true);
  assert.equal(report.suppressGuess, true);
  assert.ok(report.clarificationQuestion?.question.endsWith("?"));
});

test("8. Continuous learning tracks question stats, answer reliability, failures, calibration & blocks single-player DB poisoning", () => {
  const kb = new KnowledgeBase(":memory:");
  try {
    seedKnowledgeBase(kb);

    kb.learning.recordQuestionOutcome({
      attribute: "origin_india",
      category: "movies",
      answer: "Yes",
      informationGain: 0.42,
    });
    const stats = kb.learning.getQuestionStatsMap();
    assert.equal(stats.origin_india.timesAsked, 1);
    assert.ok(stats.origin_india.avgInfoGain > 0.4);

    // Calibration framework computes exact Brier + ECE cleanly
    const calRecords = [
      { predictedConfidence: 0.9, correct: true },
      { predictedConfidence: 0.85, correct: true },
      { predictedConfidence: 0.4, correct: false },
      { predictedConfidence: 0.88, correct: true },
    ];
    const brier = computeBrierScore(calRecords);
    const diag = buildReliabilityDiagram(calRecords, 10);
    assert.ok(brier !== null && brier < 0.1);
    assert.ok(diag.ece !== null);
    const calibrator = new ConfidenceCalibrator(calRecords);
    assert.equal(calibrator.getSummary().sampleCount, 4);

    // Anti-poisoning: 1 single player reveal saying "Cristiano Ronaldo is an elephant" MUST NOT mutate trusted facts
    const res1 = kb.recordCompletedGame({
      sessionId: "poison_sess_1",
      category: "characters",
      targetName: "Cristiano Ronaldo",
      targetEntityId: "seed_char_ronaldo",
      won: false,
      questionsAsked: 5,
      history: [{ attribute: "animal", question: "Is it an animal?", answer: "Yes" }],
    });
    assert.equal(res1.promotedAttributes.length, 0);
    assert.equal(kb.get("seed_char_ronaldo").attributes.animal, undefined);
  } finally {
    kb.close();
  }
});

test("9. Turso remote client & stateless multi-instance session/leaderboard sync works over HTTP pipeline", async () => {
  // In-memory mock Turso backend verifying serverless cold-start handoff between storeA -> storeB
  const remoteSessions = new Map();
  const remoteResults = [];

  const mockTurso = new TursoHttpClient({
    url: "libsql://mindpeek-test.turso.io",
    authToken: "mock-token-value",
    fetchFn: async (_url, init) => {
      const body = JSON.parse(init.body);
      const results = [];
      for (const req of body.requests) {
        if (req.type !== "execute") continue;
        const sql = req.stmt.sql.trim();
        const args = (req.stmt.args || []).map((a) => (a.type === "null" ? null : a.value));
        if (sql.startsWith("CREATE TABLE")) {
          results.push({ type: "ok", response: { type: "execute", result: { cols: [], rows: [] } } });
        } else if (sql.startsWith("INSERT OR REPLACE INTO sessions")) {
          remoteSessions.set(args[0], args);
          results.push({ type: "ok", response: { type: "execute", result: { cols: [], rows: [] } } });
        } else if (sql.startsWith("SELECT * FROM sessions WHERE session_id = ?")) {
          const r = remoteSessions.get(args[0]);
          const cols = [
            "session_id", "token_hash", "category", "max_questions", "status",
            "answers_json", "rejected_guesses_json", "undo_stack_json", "engine_state_json",
            "current_question", "current_attribute", "pending_guess_json",
            "wrong_guesses", "turns_since_last_guess", "ai_calls_used",
            "final_score", "revealed_answer", "score_submitted", "locked_until",
            "created_at", "expires_at",
          ].map((name) => ({ name }));
          const rows = r
            ? [r.map((v) => (v === null ? { type: "null" } : { type: "text", value: String(v) }))]
            : [];
          results.push({ type: "ok", response: { type: "execute", result: { cols, rows } } });
        } else if (sql.startsWith("INSERT OR IGNORE INTO game_results")) {
          remoteResults.push(args);
          results.push({ type: "ok", response: { type: "execute", result: { cols: [], rows: [] } } });
        } else {
          results.push({ type: "ok", response: { type: "execute", result: { cols: [], rows: [] } } });
        }
      }
      return { ok: true, json: async () => ({ results }) };
    },
  });

  const storeA = new GameStore(":memory:", { tursoClient: mockTurso });
  const storeB = new GameStore(":memory:", { tursoClient: mockTurso });

  try {
    const created = storeA.createSession({ category: "movies" });
    const session = created.session;
    session.currentQuestion = "Is it animated?";
    session.answers = [{ question: "Is it a movie?", attribute: "movie", answer: "Yes" }];
    storeA.saveSession(session);
    await storeA.pushSessionToRemote(created.sessionId);

    // Cold-start Store B has zero local sessions yet -> pulls seamlessly from Turso
    assert.throws(() => storeB.getAuthorizedSession(created.sessionId, created.sessionToken), /not found/i);
    await storeB.syncSessionFromRemote(created.sessionId);
    const hydrated = storeB.getAuthorizedSession(created.sessionId, created.sessionToken);
    assert.equal(hydrated.category, "movies");
    assert.equal(hydrated.answers.length, 1);
    assert.equal(hydrated.currentQuestion, "Is it animated?");
  } finally {
    storeA.close();
    storeB.close();
  }
});

test("10. UI check displays 'Question N' without arbitrary 20/80 denominator & reproducible held-out eval suite passes", () => {
  const gpSource = fs.readFileSync(
    path.resolve("src/components/screens/GameplayScreen.jsx"),
    "utf8"
  );
  assert.ok(gpSource.includes("Question {questionNumber}"));
  assert.equal(gpSource.includes("/ {effectiveMax}"), false);
  assert.equal(gpSource.includes("of 20"), false);

  const devReport = runEvaluationSuite({ cases: DEV_EVALUATION_CASES, noisy: false });
  const heldoutClean = runEvaluationSuite({ cases: HELDOUT_EVALUATION_CASES, noisy: false });
  const heldoutNoisy = runEvaluationSuite({ cases: HELDOUT_EVALUATION_CASES, noisy: true });

  assert.equal(devReport.totalLanguageViolations, 0);
  assert.equal(heldoutClean.totalLanguageViolations, 0);
  assert.ok(devReport.accuracy >= 0.85, `Dev accuracy too low: ${devReport.accuracy}`);
  assert.ok(heldoutClean.accuracy >= 0.8, `Held-out clean accuracy too low: ${heldoutClean.accuracy}`);
  assert.ok(heldoutNoisy.accuracy >= 0.7, `Held-out noisy accuracy too low: ${heldoutNoisy.accuracy}`);
  assert.ok(heldoutClean.avgCaseLatencyMs < 1500, `Latency too slow: ${heldoutClean.avgCaseLatencyMs}ms`);
});
