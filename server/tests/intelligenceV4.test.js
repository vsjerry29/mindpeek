import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { createMindPeekApp } from "../index.js";
import { CandidatePool } from "../engine/candidates.js";
import {
  evaluateConceptQuestionGain,
  getUnresolvedSemanticDimensions,
  updateConceptHypotheses,
} from "../engine/conceptPlanner.js";
import { buildSessionEvidenceState } from "../engine/evidenceState.js";
import { Guesser } from "../engine/guesser.js";
import {
  getAvailableQuestions,
  propagateImplications,
} from "../engine/questionGraph.js";
import { evaluateQuestionQualityGate } from "../engine/questionQualityGate.js";
import {
  ADVERSARIAL_DEV_CASES,
  ADVERSARIAL_HELDOUT_CASES,
  runAdversarialEvaluationSuite,
} from "../evaluation/adversarialEvalV4.js";
import { runThreeArchitectureComparison } from "../evaluation/architectureCompare.js";
import {
  ExternalKnowledgeRetriever,
  extractTraitsFromTextDescription,
} from "../knowledge/externalRetriever.js";
import { KnowledgeBase } from "../knowledge/importer.js";
import { seedKnowledgeBase } from "../knowledge/seedData.js";
import { TRUST_LEVELS } from "../knowledge/schema.js";
import { HybridEngine } from "../services/hybridEngine.js";
import { GameStore } from "../services/sessionStore.js";
import { TursoHttpClient } from "../services/tursoClient.js";

async function requestJson(baseUrl, path, { method = "GET", headers = {}, body } = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...headers,
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text };
  }
  return { status: res.status, json };
}

test("1. ConceptPlanner & EvidenceState model open-world character species, medium, and single-origin hierarchy", () => {
  // Confirming fictional=YES excludes real person (`human`) WITHOUT forbidding human_species!
  const known = propagateImplications({ fictional: "YES", origin_us: "YES" });
  assert.equal(known.human, "NO");
  assert.equal(known.human_species, undefined);

  const availChars = getAvailableQuestions(
    ["human", "human_species", "live_action", "tv_series", "villain_antagonist", "origin_india", "origin_japan", "origin_canada"],
    known,
    "characters"
  );
  assert.ok(availChars.includes("human_species"));
  assert.ok(availChars.includes("live_action"));
  assert.ok(availChars.includes("tv_series"));
  assert.ok(availChars.includes("villain_antagonist"));
  // Positive single origin (origin_us=YES without multi_origin) prunes unrelated single-country probes
  assert.equal(availChars.includes("origin_india"), false);
  assert.equal(availChars.includes("origin_japan"), false);
  assert.equal(availChars.includes("origin_canada"), false);

  const conceptState = updateConceptHypotheses("characters", { fictional: "YES", human_species: "YES" });
  assert.ok(conceptState.plausibleConcepts.some((c) => c.id === "fictional_live_action_human"));
  const { unresolved } = getUnresolvedSemanticDimensions("characters", { fictional: "YES", human_species: "YES" });
  assert.ok(unresolved.some((u) => u.dimension === "medium"));
  assert.ok(unresolved.some((u) => u.dimension === "role"));

  const liveActionGain = evaluateConceptQuestionGain("live_action", conceptState, "characters");
  assert.ok(liveActionGain > 0.05);

  const ev = buildSessionEvidenceState({
    category: "characters",
    answers: [
      { attribute: "fictional", question: "Is it a fictional character?", answer: "Yes" },
      { attribute: "origin_us", question: "Is it from the United States?", answer: "Probably" },
    ],
    knownAttributes: { fictional: "YES", origin_us: "PROBABLY_YES" },
  });
  assert.equal(ev.userFacts.fictional?.answer, "YES");
  assert.equal(ev.probabilisticClues.origin_us?.answer, "PROBABLY_YES");
  assert.equal(ev.inferredPredicates.human, "NO");
  assert.ok(ev.fallbackSearchQueries.length >= 1);
});

test("2. Unified QuestionQualityGate blocks jargon, duplicates, film-language on humans, and invalid hierarchy", () => {
  const answers = [
    { attribute: "human", question: "Is your character a real person?", answer: "Yes" },
    { attribute: "origin_europe", question: "Is your character from Europe?", answer: "Yes" },
  ];
  const known = propagateImplications({ human: "YES", origin_europe: "YES" });

  // Characters / real humans must never get film-production language or story-setting traps
  const badLang = evaluateQuestionQualityGate({
    question: "Is it originally in the Danish language?",
    category: "characters",
    answers,
    knownAttributes: known,
  });
  assert.equal(badLang.valid, false);

  const badCountryAfterEurope = evaluateQuestionQualityGate({
    question: "Is your character from India?",
    attribute: "origin_india",
    category: "characters",
    answers: [...answers, { attribute: "origin_denmark", question: "Is it from Europe?", answer: "Yes" }],
    knownAttributes: propagateImplications({ human: "YES", origin_uk: "YES" }),
  });
  assert.equal(badCountryAfterEurope.valid, false);

  // Formal jargon rejected cleanly
  const badJargon = evaluateQuestionQualityGate({
    question: "Does this entity primarily originate from Europe?",
    category: "characters",
    answers,
    knownAttributes: known,
    autoSimplify: false,
  });
  assert.equal(badJargon.valid, false);

  // Clean everyday question passes
  const good = evaluateQuestionQualityGate({
    question: "Are they known as an actor?",
    attribute: "actor",
    category: "characters",
    answers,
    knownAttributes: known,
  });
  assert.equal(good.valid, true);
});

test("3. ExternalRetriever handles fictional character text without real-person conflation & supports descriptive concept lookup", async () => {
  const fictionalDescTraits = extractTraitsFromTextDescription(
    "Fictional antagonist assassin played by an actor in an American crime television drama series.",
    "characters"
  );
  assert.equal(fictionalDescTraits.fictional, true);
  assert.notEqual(fictionalDescTraits.human, true);
  assert.equal(fictionalDescTraits.human_species, true);
  assert.equal(fictionalDescTraits.tv_series, true);
  assert.equal(fictionalDescTraits.live_action, true);
  assert.equal(fictionalDescTraits.villain_antagonist, true);

  let wikiFallbackCalled = false;
  const retriever = new ExternalKnowledgeRetriever({
    fetchFn: async (url) => {
      if (url.includes("action=query&list=search")) {
        wikiFallbackCalled = true;
        return {
          ok: true,
          json: async () => ({ query: { search: [{ title: "Surveying Instrument Alpha" }] } }),
        };
      }
      if (url.includes("page/summary/Surveying_Instrument_Alpha")) {
        return {
          ok: true,
          json: async () => ({
            title: "Surveying Instrument Alpha",
            description: "Hand-held metallic construction measuring tool.",
            extract: "A brass measuring instrument used in construction.",
            content_urls: { desktop: { page: "https://en.wikipedia.org/wiki/Surveying_Instrument_Alpha" } },
          }),
        };
      }
      if (url.includes("page/summary/Sparse_Tool")) {
        return {
          ok: true,
          json: async () => ({
            title: "Sparse Tool",
            description: "Hand-held surveying measuring instrument made of brass.",
            extract: "Used in construction to check vertical alignment.",
          }),
        };
      }
      return { ok: false };
    },
  });

  const kb = new KnowledgeBase(":memory:");
  try {
    const descResults = await retriever.searchAndRetrieve({
      queries: ["metallic handheld construction measuring instrument"],
      category: "objects",
      knowledgeBase: kb,
    });
    assert.equal(wikiFallbackCalled, true);
    assert.equal(descResults.length, 1);
    assert.equal(descResults[0].attributes.measuring_tool, true);

    // Sparse candidate enrichment populates missing traits from Wikipedia summary
    const enriched = await retriever.enrichSparseCandidates(
      [
        {
          id: "sparse_1",
          label: "Sparse Tool",
          category: "objects",
          types: ["objects"],
          attributes: { physical_object: true },
          metadata: { wikipediaTitle: "Sparse_Tool", trustLevel: TRUST_LEVELS.PROVISIONAL },
        },
      ],
      { category: "objects", knowledgeBase: kb }
    );
    assert.equal(enriched.length, 1);
    assert.equal(enriched[0].attributes.measuring_tool, true);
    assert.equal(enriched[0].attributes.handheld, true);
  } finally {
    kb.close();
  }
});

test("4. Stagnation recovery avoids premature termination & escapes cartoon trivia skew", async () => {
  const kb = new KnowledgeBase(":memory:");
  seedKnowledgeBase(kb);
  let proposeCalls = 0;

  // Simulate a failing/empty external discovery that yields zero candidates to test local concept recovery
  const engine = new HybridEngine({
    knowledgeBase: kb,
    externalRetriever: new ExternalKnowledgeRetriever({ fetchFn: async () => ({ ok: false }) }),
    proposeFn: async ({ reasoningMode }) => {
      proposeCalls++;
      return {
        provider: "groq:mock",
        fallbackUsed: false,
        searchQueries: [],
        candidates: [],
        candidateQuestions: [],
        latencyMs: 5,
        _modeSeen: reasoningMode,
      };
    },
  });

  try {
    // User thinks of a fictional live-action TV human character in a US crime show (not in DB)
    const session = {
      sessionId: "v4_stagnation_test",
      category: "characters",
      maxQuestions: 30,
      answers: [
        { attribute: "fictional", question: "Is your character fictional?", answer: "Yes" },
        { attribute: "human", question: "Is your character a real person?", answer: "No" },
        { attribute: "origin_north_america", question: "Is your character from North America?", answer: "Yes" },
        { attribute: "animated", question: "Is this character animated?", answer: "No" },
        { attribute: "superhero", question: "Is your character a superhero?", answer: "No" },
      ],
      rejectedGuesses: [],
      wrongGuesses: 0,
      turnsSinceLastGuess: 5,
      aiCallsUsed: 0,
      engineState: {},
    };

    const next = await engine.nextTurn(session);
    assert.equal(next.type, "question", "Must recover into Concept Space instead of stopping uncertain at Q5");
    assert.ok(proposeCalls >= 1);
    assert.ok(
      ["concept", "hybrid"].includes(next.diagnostics?.reasoningMode),
      "Should report concept/hybrid reasoning mode"
    );
    assert.ok(next.question.endsWith("?"));
    // Must not force cartoon/anime followups after animated=NO
    assert.equal(/\banimated\b|\bcartoon\b|\banime\b/i.test(next.question), false);
  } finally {
    kb.close();
  }
});

test("5. Provisional reveal claims never self-upgrade to verified_external or corrupt trusted facts", () => {
  const kb = new KnowledgeBase(":memory:");
  seedKnowledgeBase(kb);
  try {
    const e1 = kb.get("seed_char_ronaldo");
    assert.equal(e1.metadata.trustLevel, "trusted");

    // Even 2 unverified losing reveals claiming Ronaldo is not human must NEVER overwrite trusted boolean
    for (const sid of ["s_poison_1", "s_poison_2"]) {
      kb.recordCompletedGame({
        sessionId: sid,
        category: "characters",
        targetName: "Cristiano Ronaldo",
        targetEntityId: e1.id,
        won: false,
        questionsAsked: 6,
        history: [{ attribute: "human", question: "Is your character a real person?", answer: "No" }],
      });
    }
    const afterTrusted = kb.get("seed_char_ronaldo");
    assert.equal(afterTrusted.attributes.human, true, "Trusted attribute must remain intact");
    assert.equal(afterTrusted.metadata.trustLevel, "trusted");

    // Provisional entity must stay provisional (never falsely stamped verified_external) after reveals
    kb.addMany([
      {
        id: "prov_test_entity",
        label: "Custom Mystery Item",
        category: "objects",
        types: ["objects"],
        attributes: { physical_object: true },
        metadata: { popularity: 20, sourceConfidence: 0.6, trustLevel: "provisional" },
      },
    ]);
    for (const sid of ["s_prov_1", "s_prov_2", "s_prov_3"]) {
      kb.recordCompletedGame({
        sessionId: sid,
        category: "objects",
        targetName: "Custom Mystery Item",
        targetEntityId: "prov_test_entity",
        won: false,
        questionsAsked: 5,
        history: [{ attribute: "metallic", question: "Is it metallic?", answer: "Yes" }],
      });
    }
    const afterProv = kb.get("prov_test_entity");
    assert.equal(afterProv.attributes.metallic, true);
    assert.equal(afterProv.metadata.trustLevel, "provisional");
  } finally {
    kb.close();
  }
});

test("6. Turso HTTP 401 diagnostics surface honestly on /api/health and trigger 503 on VERCEL serverless runtime", async () => {
  const unauthorizedTurso = new TursoHttpClient({
    url: "libsql://broken-token-db.turso.io",
    authToken: "expired-or-invalid-jwt",
    fetchFn: async () => ({
      ok: false,
      status: 401,
      text: async () => '{"error":"Unauthorized: invalid JWT token"}',
    }),
  });

  const health = await unauthorizedTurso.checkHealth();
  assert.equal(health.configured, true);
  assert.equal(health.healthy, false);
  assert.equal(health.status, 401);
  assert.equal(health.errorCode, "turso_auth_unauthorized");

  const localStore = new GameStore(":memory:", { tursoClient: unauthorizedTurso });
  try {
    const storeDiag = await localStore.checkPersistenceHealth({ probeRemote: true });
    assert.equal(storeDiag.remoteHealthy, false);
    assert.equal(storeDiag.remoteError?.code, "turso_auth_unauthorized");
  } finally {
    localStore.close();
  }

  // Simulate Vercel serverless runtime with broken Turso 401 auth -> /api/health returns 503 & /api/game/start refuses fake persistence
  const prevVercel = process.env.VERCEL;
  process.env.VERCEL = "1";
  const { app, store, knowledgeBase } = createMindPeekApp({
    databasePath: ":memory:",
    knowledgeDatabasePath: ":memory:",
    tursoClient: unauthorizedTurso,
    disableRateLimit: true,
    proposeFn: async () => ({
      provider: "mock",
      candidates: [],
      candidateQuestions: [],
      searchQueries: [],
      latencyMs: 1,
    }),
  });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const healthRes = await requestJson(baseUrl, "/api/health?probe=1");
    assert.equal(healthRes.status, 503);
    assert.equal(healthRes.json.ok, false);
    assert.equal(healthRes.json.persistence?.remoteError?.code, "turso_auth_unauthorized");
    assert.equal(JSON.stringify(healthRes.json).includes("expired-or-invalid-jwt"), false);

    const startRes = await requestJson(baseUrl, "/api/game/start", {
      method: "POST",
      body: { category: "characters" },
    });
    assert.equal(startRes.status, 503);
  } finally {
    if (prevVercel === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = prevVercel;
    store.close();
    knowledgeBase.close();
    await new Promise((resolve) => server.close(resolve));
  }
});

test("7. Adversarial open-world DEV & HELDOUT suites across all 8 categories pass zero-violation gates", async () => {
  const devReport = await runAdversarialEvaluationSuite({ cases: ADVERSARIAL_DEV_CASES, maxQuestions: 30 });
  assert.equal(devReport.totalGateViolations, 0, `DEV gate violations: ${JSON.stringify(devReport.results.flatMap((r) => r.gateViolations))}`);
  assert.equal(devReport.totalIncompatible, 0);
  assert.equal(devReport.prematureUncertainCount, 0);
  assert.ok(devReport.winRate >= 0.85, `Expected DEV winRate >= 0.85, got ${devReport.winRate}`);

  const heldReport = await runAdversarialEvaluationSuite({ cases: ADVERSARIAL_HELDOUT_CASES, maxQuestions: 30 });
  assert.equal(heldReport.totalGateViolations, 0, `HELDOUT gate violations: ${JSON.stringify(heldReport.results.flatMap((r) => r.gateViolations))}`);
  assert.equal(heldReport.totalIncompatible, 0);
  assert.equal(heldReport.prematureUncertainCount, 0);
  assert.ok(heldReport.winRate >= 0.85, `Expected HELDOUT winRate >= 0.85, got ${heldReport.winRate}`);
});

test("8. 3-architecture comparison proves V4 Hybrid Concept+Entity Strategy C beats closed Strategy A and saves AI calls vs Strategy B", async () => {
  const cmp = await runThreeArchitectureComparison(ADVERSARIAL_HELDOUT_CASES.slice(0, 8));
  const [stratA, stratB, stratC] = cmp.summary;
  assert.equal(cmp.selectedProductionStrategy, "C_hybrid_v4_concept_entity");
  assert.ok(stratC.winRate > stratA.winRate, `Expected Strategy C (${stratC.winRate}) > Strategy A (${stratA.winRate})`);
  assert.ok(stratC.prematureUncertainRate <= stratA.prematureUncertainRate);
  assert.ok(stratC.avgAiCalls <= stratB.avgAiCalls, `Expected Strategy C AI calls (${stratC.avgAiCalls}) <= Strategy B (${stratB.avgAiCalls})`);
});

test("9. Country conflict demotes single-origin foreign entities (e.g. Zoho on origin_japan=YES) while preserving multi_origin", () => {
  const pool = new CandidatePool(
    [
      {
        id: "seed_zoho",
        label: "Zoho",
        category: "brands",
        attributes: { tech_brand: true, origin_india: true, origin_asia: true },
        metadata: { popularity: 75, trustLevel: "trusted" },
      },
      {
        id: "jp_co",
        label: "Nintendo Co-Pro",
        category: "brands",
        attributes: { tech_brand: true, origin_us: true, origin_japan: true, multi_origin: true },
        metadata: { popularity: 45, trustLevel: "verified_external" },
      },
    ],
    { includeUnknownHypothesis: true }
  );

  pool.applyEvidence("tech_brand", "Yes");
  pool.applyEvidence("origin_japan", "Yes");

  const ranked = pool.getRanked(2);
  assert.equal(ranked[0].entity.id, "jp_co");
  const zoho = ranked.find((r) => r.entity.id === "seed_zoho");
  assert.ok(zoho.strongContradictions >= 1, "Single-country India brand must incur conflict when origin_japan=Yes");
  assert.equal(ranked[0].strongContradictions, 0);
});

test("10. Guesser prevents repeated blind back-to-back guesses at Q24 exhaustion without intervening evidence", () => {
  const guesser = new Guesser({
    confidenceThreshold: 0.78,
    gapThreshold: 0.22,
    minimumQuestions: 4,
    minimumSupportingClues: 3,
    minimumIndependentClusters: 2,
  });

  const pool = new CandidatePool(
    [
      {
        id: "c1",
        label: "Movie A",
        attributes: { movie: true, genre_drama: true, live_action: true, origin_us: true },
        metadata: { popularity: 80, trustLevel: "trusted" },
      },
      {
        id: "c2",
        label: "Movie B",
        attributes: { movie: true, genre_drama: true, live_action: true, origin_us: true },
        metadata: { popularity: 75, trustLevel: "trusted" },
      },
    ],
    { includeUnknownHypothesis: true }
  );

  pool.applyEvidence("movie", "Yes");
  pool.applyEvidence("genre_drama", "Yes");
  pool.applyEvidence("live_action", "Yes");
  pool.applyEvidence("origin_us", "Yes");

  // After 2 rejected guesses with 0 questions between them at exhaustion, never guess a 3rd blind decoy!
  const dec = guesser.evaluate({
    candidatePool: pool,
    questionsAsked: 24,
    questionsRemaining: 0,
    maxQuestions: 25,
    turnsSinceLastGuess: 0,
    rejectedHistory: [{ label: "Wrong 1" }, { label: "Wrong 2" }],
    answersAfterLastReject: [],
  });
  assert.equal(dec.shouldGuess, false);
  assert.equal(dec.shouldStopUncertain, true);
});

