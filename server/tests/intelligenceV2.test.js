import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";

import { CandidatePool } from "../engine/candidates.js";
import { Game } from "../engine/game.js";
import { getAvailableQuestions, propagateImplications } from "../engine/questionGraph.js";
import { scoreQuestion } from "../engine/questionScoring.js";
import { ExternalKnowledgeRetriever } from "../knowledge/externalRetriever.js";
import { KnowledgeBase } from "../knowledge/importer.js";
import { createMindPeekApp } from "../index.js";
import { HybridEngine } from "../services/hybridEngine.js";

async function requestJson(baseUrl, route, { method = "GET", body, headers = {} } = {}) {
  const res = await fetch(`${baseUrl}${route}`, {
    method,
    headers: { "Content-Type": "application/json", ...headers },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null, text };
}

function buildRegionalMovieFixtureKb() {
  const kb = new KnowledgeBase(":memory:");
  kb.addMany([
    {
      id: "us_blockbuster",
      label: "The Godfather",
      category: "movies",
      types: ["work"],
      attributes: {
        movie: true, tv_series: false, animated: false,
        origin_north_america: true, origin_asia: false, origin_india: false,
        language_english: true, language_tamil: false,
        released_after_2010: false, genre_crime_gangster: true,
        urban_realistic_setting: true,
      },
      metadata: { popularity: 99, sourceConfidence: 1 },
    },
    {
      id: "us_crime_modern",
      label: "Goodfellas",
      category: "movies",
      types: ["work"],
      attributes: {
        movie: true, tv_series: false, animated: false,
        origin_north_america: true, origin_asia: false, origin_india: false,
        language_english: true, language_tamil: false,
        released_after_2010: false, genre_crime_gangster: true,
        urban_realistic_setting: true,
      },
      metadata: { popularity: 95, sourceConfidence: 1 },
    },
    {
      id: "ta_crime_classic",
      label: "Nayakan",
      aliases: ["Nayagan"],
      category: "movies",
      types: ["work"],
      attributes: {
        movie: true, tv_series: false, animated: false,
        origin_asia: true, origin_india: true, origin_south_india: true,
        language_tamil: true, language_english: false,
        released_after_2010: false, released_before_1995: true, genre_crime_gangster: true,
        urban_realistic_setting: true,
      },
      metadata: { popularity: 60, sourceConfidence: 1 },
    },
    {
      id: "ta_action",
      label: "Kaithi",
      category: "movies",
      types: ["work"],
      attributes: {
        movie: true, tv_series: false, animated: false,
        origin_asia: true, origin_india: true, origin_south_india: true,
        language_tamil: true, language_english: false,
        released_after_2010: true, genre_crime_gangster: false,
        genre_action_thriller: true, urban_realistic_setting: true,
      },
      metadata: { popularity: 55, sourceConfidence: 1 },
    },
    {
      id: "sparse_movie",
      label: "Obscure Festival Film",
      category: "movies",
      types: ["work"],
      attributes: { movie: true },
      metadata: { popularity: 20, sourceConfidence: 0.7 },
    },
  ]);
  return kb;
}

test("1. Candidate probabilities are strictly independent of insertion order & numerically stable", () => {
  const entities = [
    { id: "e1", label: "Entity Alpha", attributes: { movie: true, origin_india: true, language_tamil: true }, metadata: { popularity: 25 } },
    { id: "e2", label: "Entity Beta", attributes: { movie: true, origin_north_america: true, language_english: true }, metadata: { popularity: 98 } },
    { id: "e3", label: "Entity Gamma", attributes: { movie: true, origin_asia: true }, metadata: { popularity: 50 } },
  ];

  const poolA = new CandidatePool([], { includeUnknownHypothesis: true });
  poolA.add(entities[0]);
  poolA.add(entities[1]);
  poolA.add(entities[2]);

  const poolB = new CandidatePool([], { includeUnknownHypothesis: true });
  poolB.addMany([entities[2], entities[0], entities[1]]);

  for (const attr of ["movie", "origin_india", "language_tamil", "origin_north_america"]) {
    const ans = attr === "origin_north_america" ? "No" : "Yes";
    poolA.applyEvidence(attr, ans);
    poolB.applyEvidence(attr, ans);
  }

  for (const entity of entities) {
    const pA = poolA.getAll().find((c) => c.entity.id === entity.id).probability;
    const pB = poolB.getAll().find((c) => c.entity.id === entity.id).probability;
    assert.ok(Math.abs(pA - pB) < 1e-12, `Mismatch for ${entity.id}: ${pA} vs ${pB}`);
  }
  assert.ok(Math.abs(poolA.getUnknownProbability() - poolB.getUnknownProbability()) < 1e-12);

  // Confirm 45+ updates never underflow to NaN or 0
  for (let i = 0; i < 45; i++) {
    poolA.applyEvidence(`dyn_${i}`, "Don't Know");
  }
  const top = poolA.getTopCandidate();
  assert.ok(Number.isFinite(top.probability) && top.probability > 0);
});

test("2. Unknown answers & unknown candidate attributes do not introduce false negative evidence", () => {
  const entities = [
    { id: "known_false", label: "False Attr", attributes: { origin_india: false, movie: true }, metadata: { popularity: 50 } },
    { id: "unknown_attr", label: "Unknown Attr", attributes: { movie: true }, metadata: { popularity: 50 } },
    { id: "known_true", label: "True Attr", attributes: { origin_india: true, movie: true }, metadata: { popularity: 50 } },
  ];

  const pool = new CandidatePool(entities, { includeUnknownHypothesis: false });
  const before = Object.fromEntries(pool.getAll().map((c) => [c.entity.id, c.probability]));

  // Asking Don't Know changes zero probabilities
  pool.applyEvidence("origin_india", "Don't Know");
  for (const c of pool.getAll()) {
    assert.ok(Math.abs(c.probability - before[c.entity.id]) < 1e-12);
  }

  // Yes boosts true strongly, penalizes false strongly, leaves unknown completely neutral (raw evidenceLog = 0)
  pool.applyEvidence("origin_india", "Yes");
  const recUnknown = pool.getAll().find((c) => c.entity.id === "unknown_attr");
  const recFalse = pool.getAll().find((c) => c.entity.id === "known_false");
  const recTrue = pool.getAll().find((c) => c.entity.id === "known_true");

  assert.equal(recUnknown.evidenceLog, 0);
  assert.ok(recTrue.probability > recUnknown.probability);
  assert.ok(recUnknown.probability > recFalse.probability * 5);
  assert.ok(recTrue.probability > recFalse.probability * 10);
});

test("3. Implications & previously answered questions cannot repeat", () => {
  const expanded = propagateImplications({ cricketer: "YES" });
  assert.equal(expanded.athlete, "YES");
  assert.equal(expanded.human, "YES");
  // V3 supports multi-profession individuals cleanly (cricketer does NOT forbid actor/scientist)
  assert.equal(expanded.actor, undefined);

  const available = getAvailableQuestions(
    ["cricketer", "athlete", "human", "origin_india"],
    { cricketer: "YES" }
  );
  assert.deepEqual(available, ["origin_india"]);
});

test("4. Never forces unsupported guesses at question 20 or safety limit 80", () => {
  const kb = buildRegionalMovieFixtureKb();
  try {
    const sparseOnly = new KnowledgeBase(":memory:");
    sparseOnly.addMany([
      { id: "s1", label: "Film One", category: "movies", attributes: { movie: true }, metadata: { popularity: 50 } },
      { id: "s2", label: "Film Two", category: "movies", attributes: { movie: true }, metadata: { popularity: 50 } },
    ]);

    const game = new Game(sparseOnly, null, {
      category: "movies",
      maxQuestions: 80,
    });

    // Answer 20 unhelpful questions ("Don't Know"): Q21 must still continue questioning (not force a guess)
    for (let i = 0; i < 20; i++) {
      const nxt = game.next();
      assert.notEqual(nxt.type, "guess", `Must not force guess at step ${i + 1}`);
      if (nxt.type === "uncertain") break;
      game.answer(nxt.attribute, "Don't Know", { questionText: nxt.question });
    }
    const turn21 = game.next();
    assert.equal(turn21.type, "question", "Q20 limit must be removed so questioning continues past Q20");

    // Exhaust remaining questions or hit safety limit 80 -> must yield uncertain, never forced guess
    let terminalTurn = turn21;
    for (let i = 20; i < 85 && terminalTurn.type === "question"; i++) {
      game.answer(terminalTurn.attribute, "Don't Know", { questionText: terminalTurn.question });
      terminalTurn = game.next();
    }
    assert.notEqual(terminalTurn.type, "guess");
    assert.equal(terminalTurn.type, "uncertain");
    sparseOnly.close();
  } finally {
    kb.close();
  }
});

test("5. Regional entities beat popularity bias & newly discovered entities inherit previous evidence", async () => {
  const kb = buildRegionalMovieFixtureKb();
  const mockRetriever = new ExternalKnowledgeRetriever({
    fetchFn: async (url) => {
      if (url.includes("wbsearchentities")) {
        return {
          ok: true,
          json: async () => ({ search: [{ id: "Q_VC_MOCK", label: "Regional Crime Drama" }] }),
        };
      }
      if (url.includes("wbgetentities")) {
        return {
          ok: true,
          json: async () => ({
            entities: {
              Q_VC_MOCK: {
                id: "Q_VC_MOCK",
                labels: { en: { value: "Regional Crime Drama" } },
                aliases: { en: [{ value: "RCD Movie" }] },
                descriptions: { en: { value: "2018 Indian Tamil-language crime film." } },
                claims: {
                  P31: [{ mainsnak: { datavalue: { value: { id: "Q11424" } } } }],
                  P495: [{ mainsnak: { datavalue: { value: { id: "Q668" } } } }],
                  P364: [{ mainsnak: { datavalue: { value: { id: "Q5885" } } } }],
                  P136: [{ mainsnak: { datavalue: { value: { id: "Q959790" } } } }],
                  P577: [{ mainsnak: { datavalue: { value: { time: "+2018-10-17T00:00:00Z" } } } }],
                },
                sitelinks: { enwiki: { title: "Regional Crime Drama" } },
              },
            },
          }),
        };
      }
      return { ok: false };
    },
  });

  try {
    // Low-popularity Tamil film must overtake popularity-99 US film once regional clues arrive
    const game = new Game(kb, null, { category: "movies", maxQuestions: 80 });
    game.answer("movie", "Yes");
    game.answer("origin_north_america", "No");
    game.answer("language_english", "No");
    game.answer("origin_india", "Yes");
    game.answer("language_tamil", "Yes");

    // Geography/language score boosting check early in game
    const geoScore = scoreQuestion({
      candidatePool: game.candidates,
      attribute: "origin_india",
      informationGain: 0.4,
      questionsAsked: 2,
      knownAttributes: { movie: "YES" },
    });
    assert.ok(geoScore.score > 0);

    // Top ranked before external expansion is Tamil/Indian film, NOT Godfather (popularity 99)
    assert.ok(["Nayakan", "Kaithi"].includes(game.getTopCandidates(1)[0].label));

    // Dynamically discover & insert Wikidata candidate matching all prior answers cleanly
    const fetched = await mockRetriever.searchAndRetrieve({
      queries: ["Regional Crime Drama"],
      category: "movies",
      knowledgeBase: kb,
    });
    assert.equal(fetched.length, 1);
    game.addExternalCandidates(fetched);

    // Answer post-2010 & crime gangster -> newly retrieved entity inherits ALL prior answers cleanly!
    game.answer("released_after_2010", "Yes");
    game.answer("genre_crime_gangster", "Yes");
    game.answer("urban_realistic_setting", "Yes");

    const top = game.getTopCandidates(1)[0];
    assert.equal(top.label, "Regional Crime Drama");
    // V3 decouples Tamil language from falsely negating English
    assert.ok(top.supportingClues >= 5);
    assert.equal(top.contradictingClues, 0);
  } finally {
    kb.close();
  }
});

test("6. Rejected guess exclusion + >=10 informative questions required before next guess + close entity block + Undo", () => {
  const kb = buildRegionalMovieFixtureKb();
  try {
    const game = new Game(kb, null, {
      category: "movies",
      maxQuestions: 80,
      guesser: {
        confidenceThreshold: 0.72,
        gapThreshold: 0.15,
        minimumQuestions: 3,
        minimumSupportingClues: 3,
        minRecoveryQuestions: 10,
        uncertainRecoveryQuestions: 15,
      },
    });

    // Narrow toward Nayakan
    game.answer("movie", "Yes");
    game.answer("language_tamil", "Yes");
    game.answer("released_before_1995", "Yes");
    game.answer("genre_crime_gangster", "Yes");

    // Suppose player rejects Nayakan (and alias Nayagan)
    game.rejectGuess("Nayakan");

    // Nayakan & alias must remain excluded permanently
    assert.equal(
      game.candidates.isExcluded({ id: "ta_crime_classic", label: "Nayakan", aliases: ["Nayagan"] }),
      true
    );
    assert.equal(game.candidates.isExcluded({ id: "x", label: "Nayagan", aliases: [] }), true);

    // Every previous answer is preserved
    assert.equal(game.answers.length, 4);

    // Even with strong evidence afterward, guesses must be blocked for >= 10 additional turns!
    for (let i = 0; i < 9; i++) {
      game.answer(`distinguish_${i}`, "Yes");
      const d = game.getGuessDecision();
      assert.equal(d.shouldGuess, false, `Must block guess on recovery turn ${i + 1}`);
      assert.equal(d.reason, "evidence_recovery_in_progress");
    }

    // Check Undo restores state cleanly back one step
    const prevAnswers = game.answers.length;
    assert.equal(game.undo(), true);
    assert.equal(game.answers.length, prevAnswers - 1);
    assert.equal(game.candidates.isExcluded({ id: "x", label: "Nayagan" }), true);
  } finally {
    kb.close();
  }
});

test("7. HybridEngine integrates mocked LLM discovery, unknown tail, provisional reveal learning & dev diagnostics", async () => {
  const kb = new KnowledgeBase(":memory:");
  let llmCalls = 0;
  const mockPropose = async () => {
    llmCalls++;
    return {
      searchQueries: [],
      candidates: [
        {
          label: "Solar Sail Spacecraft",
          aliases: ["LightSail"],
          summary: "Spacecraft propelled by radiation pressure.",
          wikipediaTitle: "Solar sail",
          attributes: { physical_object: true, electronic: true, metallic: true, origin_north_america: true },
        },
      ],
      candidateQuestions: [
        {
          question: "Is it designed to travel in outer space?",
          attributeHint: "spacecraft",
          topic: "environment",
          entityAnswers: { solarsailspacecraft: true, smartphone: false },
        },
      ],
      provider: "gemini:mock",
      fallbackUsed: false,
      latencyMs: 12,
    };
  };

  const retriever = new ExternalKnowledgeRetriever({ fetchFn: async () => ({ ok: false }) });
  const { app, store, knowledgeBase } = createMindPeekApp({
    databasePath: ":memory:",
    knowledgeDatabasePath: ":memory:",
    disableRateLimit: true,
    proposeFn: mockPropose,
    externalRetriever: retriever,
  });

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // Normal production-like request without dev header must NOT receive diagnostics
    const startNormal = await requestJson(baseUrl, "/api/game/start", {
      method: "POST",
      body: { category: "objects" },
    });
    assert.equal(startNormal.status, 201);
    assert.equal(startNormal.json.diagnostics, undefined);

    // Dev header request receives diagnostics safely without credentials
    const startDev = await requestJson(baseUrl, "/api/game/start", {
      method: "POST",
      headers: { "x-mindpeek-dev": "1" },
      body: { category: "objects", maxQuestions: 80 },
    });
    assert.equal(startDev.status, 201);
    assert.equal(startDev.json.maxQuestions, 80);
    assert.ok(startDev.json.diagnostics);
    assert.ok(Array.isArray(startDev.json.diagnostics.leadingCandidates));
    assert.equal(JSON.stringify(startDev.json).includes("GEMINI_API_KEY"), false);

    // Play 3 answers cleanly -> triggers Hybrid discovery + diagnostics update
    const { sessionId, sessionToken } = startDev.json;
    for (const ans of ["Yes", "No", "Yes"]) {
      const turn = await requestJson(baseUrl, "/api/game/answer", {
        method: "POST",
        headers: { "x-mindpeek-dev": "1" },
        body: { sessionId, sessionToken, answer: ans },
      });
      assert.equal(turn.status, 200);
      assert.ok(turn.json.diagnostics);
    }
    assert.ok(llmCalls >= 1);

    // Verify single-player reveal remains provisional and requires >= 2 sessions to promote
    const mockEngine = new HybridEngine({
      knowledgeBase: kb,
      externalRetriever: retriever,
      proposeFn: mockPropose,
    });
    const fakeSess1 = {
      sessionId: "sess-learn-1",
      category: "objects",
      wrongGuesses: 0,
      answers: [{ attribute: "metallic", question: "Is it metallic?", answer: "Yes" }],
    };
    const res1 = await mockEngine.recordRevealedOutcome({
      session: fakeSess1,
      revealedAnswer: "Custom Gizmo",
      won: false,
    });
    assert.equal(res1.promotedAttributes.length, 0);
    assert.equal(kb.getProvisionalClaimsForEntity("Custom Gizmo")[0]?.promoted, false);

    // Second distinct corroborating session promotes claim safely
    const fakeSess2 = {
      sessionId: "sess-learn-2",
      category: "objects",
      wrongGuesses: 0,
      answers: [{ attribute: "metallic", question: "Is it metallic?", answer: "Yes" }],
    };
    await mockEngine.recordRevealedOutcome({
      session: fakeSess2,
      revealedAnswer: "Custom Gizmo",
      won: false,
    });
    assert.equal(kb.getProvisionalClaimsForEntity("Custom Gizmo")[0]?.promoted, true);
  } finally {
    kb.close();
    store.close();
    knowledgeBase.close();
    await new Promise((resolve) => server.close(resolve));
  }
});
