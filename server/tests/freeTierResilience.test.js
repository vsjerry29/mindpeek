import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";

import { createMindPeekApp } from "../index.js";
import { validateSimpleQuestion } from "../engine/questionLanguage.js";
import { evaluateQuestionQualityGate } from "../engine/questionQualityGate.js";
import { getAllQuestionDefinitions } from "../engine/questionGraph.js";
import { ExternalKnowledgeRetriever } from "../knowledge/externalRetriever.js";
import { KnowledgeBase } from "../knowledge/importer.js";
import { seedKnowledgeBase } from "../knowledge/seedData.js";
import {
  chooseProviderOrder,
  classifyProviderError,
  getApiUsageStats,
  getProviderHealthStatus,
  planOpenWorldTurn,
  resetApiUsageStats,
  resetDiscoveryCache,
  resetProviderCooldowns,
} from "../services/aiClient.js";
import { HybridEngine } from "../services/hybridEngine.js";
import { TursoHttpClient } from "../services/tursoClient.js";

function createInMemoryRemoteTursoMock() {
  const kbEntities = new Map();
  const kbClaims = new Map();
  const kbGames = new Map();
  const kbLearningState = new Map();
  const sessions = new Map();
  const gameResults = [];

  const client = new TursoHttpClient({
    url: "libsql://mindpeek-serverless-test.turso.io",
    authToken: "mock-test-token",
    fetchFn: async (_url, init) => {
      const body = JSON.parse(init.body);
      const results = [];
      for (const req of body.requests || []) {
        if (req.type !== "execute") continue;
        const sql = req.stmt.sql.trim();
        const args = (req.stmt.args || []).map((a) =>
          a.type === "null" ? null : a.type === "integer" || a.type === "float" ? Number(a.value) : a.value
        );

        if (sql.startsWith("CREATE TABLE") || sql.startsWith("SELECT 1")) {
          results.push({ type: "ok", response: { type: "execute", result: { cols: [{ name: "ok" }], rows: [[{ type: "integer", value: "1" }]] } } });
        } else if (sql.startsWith("INSERT OR REPLACE INTO kb_entities")) {
          kbEntities.set(args[0], { id: args[0], label: args[1], category: args[2], popularity: args[3], trust_level: args[4], entity_json: args[5], updated_at: args[6] });
          results.push({ type: "ok", response: { type: "execute", result: { cols: [], rows: [] } } });
        } else if (sql.startsWith("SELECT entity_json FROM kb_entities")) {
          const rows = [...kbEntities.values()].map((r) => [{ type: "text", value: String(r.entity_json) }]);
          results.push({ type: "ok", response: { type: "execute", result: { cols: [{ name: "entity_json" }], rows } } });
        } else if (sql.startsWith("INSERT OR REPLACE INTO kb_provisional_claims")) {
          kbClaims.set(args[0], args);
          results.push({ type: "ok", response: { type: "execute", result: { cols: [], rows: [] } } });
        } else if (sql.startsWith("SELECT * FROM kb_provisional_claims")) {
          const cols = [
            "claim_key", "entity_key", "entity_label", "category", "attribute", "attribute_value",
            "question_text", "positive_votes", "negative_votes", "sessions_json", "promoted", "updated_at",
          ].map((name) => ({ name }));
          const rows = [...kbClaims.values()].map((r) =>
            r.map((v) => (v === null ? { type: "null" } : { type: "text", value: String(v) }))
          );
          results.push({ type: "ok", response: { type: "execute", result: { cols, rows } } });
        } else if (sql.startsWith("INSERT OR IGNORE INTO kb_completed_games")) {
          if (!kbGames.has(args[0])) kbGames.set(args[0], args);
          results.push({ type: "ok", response: { type: "execute", result: { cols: [], rows: [] } } });
        } else if (sql.startsWith("SELECT g.*, e.entity_json")) {
          const cols = [
            "session_id", "category", "target_name", "target_key", "target_entity_id", "won",
            "questions_asked", "wrong_guesses", "history_json", "created_at", "entity_json",
          ].map(name => ({ name }));
          const rows = [...kbGames.values()].reverse().slice(0, args[0]).map(round =>
            [...round, kbEntities.get(round[4])?.entity_json].map(value =>
              value == null ? { type: "null" } : { type: "text", value: String(value) }
            )
          );
          results.push({ type: "ok", response: { type: "execute", result: { cols, rows } } });
        } else if (sql.startsWith("INSERT OR REPLACE INTO kb_learning_state")) {
          kbLearningState.set(args[0], { state_key: args[0], payload_json: args[1], updated_at: args[2] });
          results.push({ type: "ok", response: { type: "execute", result: { cols: [], rows: [] } } });
        } else if (sql.startsWith("SELECT state_key, payload_json FROM kb_learning_state")) {
          const rows = [...kbLearningState.values()].map((r) => [
            { type: "text", value: String(r.state_key) },
            { type: "text", value: String(r.payload_json) },
          ]);
          results.push({
            type: "ok",
            response: {
              type: "execute",
              result: { cols: [{ name: "state_key" }, { name: "payload_json" }], rows },
            },
          });
        } else if (sql.startsWith("INSERT OR REPLACE INTO sessions")) {
          sessions.set(args[0], args);
          results.push({ type: "ok", response: { type: "execute", result: { cols: [], rows: [] } } });
        } else if (sql.startsWith("SELECT * FROM sessions WHERE session_id = ?")) {
          const r = sessions.get(args[0]);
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
          gameResults.push(args);
          results.push({ type: "ok", response: { type: "execute", result: { cols: [], rows: [] } } });
        } else {
          results.push({ type: "ok", response: { type: "execute", result: { cols: [], rows: [] } } });
        }
      }
      return { ok: true, json: async () => ({ results }) };
    },
  });

  return { client, kbEntities, kbClaims, kbGames, kbLearningState, sessions, gameResults };
}

test("1. Exhausted/rate-limited providers respect long & Retry-After cooldowns without repeated doomed requests", async () => {
  resetProviderCooldowns();
  resetDiscoveryCache();
  resetApiUsageStats();

  // Verify error classifier parses Gemini billing/limit:0 -> 30m AND explicit retryDelay -> exact ms
  const zeroQuotaCls = classifyProviderError(
    "gemini",
    {
      status: 429,
      message: '{"error":{"code":429,"message":"You exceeded your current quota, please check your plan and billing details.","details":[{"quotaValue":"0"}]}}',
    },
    "gemini-2.5-flash-lite"
  );
  assert.equal(zeroQuotaCls.reason, "daily_or_zero_quota");
  assert.ok(zeroQuotaCls.cooldownMs >= 30 * 60 * 1000);

  const retryDelayCls = classifyProviderError(
    "gemini",
    {
      status: 429,
      message: 'Please retry in 28.4s for generate_content_free_tier',
    },
    "gemini-2.5-flash"
  );
  assert.equal(retryDelayCls.reason, "rpm_or_tpm_limit");
  assert.ok(retryDelayCls.cooldownMs >= 28_000, `Expected full >=28s cooldown, got ${retryDelayCls.cooldownMs}`);

  resetProviderCooldowns();
  let gemSdkCalls = 0;
  let groqSdkCalls = 0;
  let groqModel1Calls = 0;
  let groqModel2Calls = 0;

  const fakeGeminiClient = () => ({
    models: {
      generateContent: async () => {
        gemSdkCalls++;
        const err = new Error(
          '{"error":{"code":429,"message":"You exceeded your current quota, please check your plan and billing details."}}'
        );
        err.status = 429;
        throw err;
      },
    },
  });

  const fakeGroqClient = () => ({
    chat: {
      completions: {
        create: async (payload) => {
          groqSdkCalls++;
          if (payload.model === (process.env.GROQ_MODEL || "openai/gpt-oss-120b")) {
            groqModel1Calls++;
            const err = new Error("Rate limit reached: try again in 45.5s");
            err.status = 429;
            throw err;
          }
          groqModel2Calls++;
          return {
            choices: [
              {
                finish_reason: "stop",
                message: {
                  content:
                    '<think>Narrowing fast.</think>\n{"searchQueries":["Metronome"],"candidates":[{"label":"Metronome","traits":["physical_object","handheld","keeps_time"]}],"candidateQuestions":[{"question":"Does it tick to mark musical tempo?","attributeHint":"keeps_time","topic":"purpose","yesFor":["Metronome"],"noFor":["Hammer"]}]}',
                },
              },
            ],
            usage: { prompt_tokens: 180, completion_tokens: 95, total_tokens: 275 },
          };
        },
      },
    },
  });

  // Turn 1: Gemini exhausted (max 2 model attempts) -> immediately falls back to Groq model 1 (429) -> Groq model 2 succeeds
  const turn1 = await planOpenWorldTurn(
    {
      category: "objects",
      answers: [{ attribute: "electronic", question: "Does it need electricity?", answer: "No" }],
      knownAttributes: { electronic: "NO", physical_object: "YES" },
      unresolvedDimensions: ["purpose"],
    },
    {
      createGeminiClientFn: fakeGeminiClient,
      createGroqClientFn: fakeGroqClient,
      bypassCache: true,
    }
  );
  assert.ok(turn1.provider.startsWith("groq:"));
  assert.equal(turn1.fallbackUsed, true);
  assert.equal(turn1.candidates[0]?.label, "Metronome");
  assert.equal(turn1.candidateQuestions[0]?.entityAnswers?.metronome, true);
  assert.equal(turn1.candidateQuestions[0]?.entityAnswers?.hammer, false);

  const gemCallsAfterTurn1 = gemSdkCalls;
  const groqM1AfterTurn1 = groqModel1Calls;
  assert.ok(gemCallsAfterTurn1 <= 2, "Gemini should cap fallback attempts within a single turn");
  assert.equal(groqM1AfterTurn1, 1);

  // Turn 2 (different state to avoid cache): exhausted Gemini & cooled Groq model 1 MUST NOT be called again!
  const turn2 = await planOpenWorldTurn(
    {
      category: "objects",
      answers: [
        { attribute: "electronic", question: "Does it need electricity?", answer: "No" },
        { attribute: "metallic", question: "Is it mostly metal?", answer: "Yes" },
      ],
      knownAttributes: { electronic: "NO", metallic: "YES", physical_object: "YES" },
      unresolvedDimensions: ["purpose"],
    },
    {
      createGeminiClientFn: fakeGeminiClient,
      createGroqClientFn: fakeGroqClient,
      bypassCache: true,
    }
  );
  assert.ok(turn2.provider.startsWith("groq:"));
  assert.equal(gemSdkCalls, gemCallsAfterTurn1, "Exhausted Gemini must be skipped cleanly");
  assert.equal(groqModel1Calls, groqM1AfterTurn1, "Cooled Groq model 1 must NEVER be hammered again");
  assert.equal(groqModel2Calls, 2);

  // Confirm chooseProviderOrder reflects active cooldowns accurately
  const health = getProviderHealthStatus();
  assert.equal(health.groq.ready, true);
  const order = chooseProviderOrder({ allowGemini: true, allowGroq: true });
  assert.equal(order[0], "groq");

  resetProviderCooldowns();
});

test("2. Discovery cache, compact prompt deduplication, and ExternalRetriever anti-429 cache work cleanly", async () => {
  resetProviderCooldowns();
  resetDiscoveryCache();
  resetApiUsageStats();

  let capturedPrompts = [];
  let groqCalls = 0;

  const mockGroq = async ({ systemPrompt, userPrompt }) => {
    groqCalls++;
    capturedPrompts.push({ systemPrompt, userPrompt });
    return {
      provider: "groq:openai/gpt-oss-120b",
      usage: { promptTokens: 160, completionTokens: 110, totalTokens: 270 },
      parsed: {
        searchQueries: ["Kermit the Frog"],
        candidates: [{ label: "Kermit the Frog", traits: ["fictional", "tv_series"] }],
        candidateQuestions: [
          {
            question: "Is your character green?",
            attributeHint: "green_color",
            topic: "appearance",
            yesFor: ["Kermit the Frog"],
            noFor: ["Miss Piggy"],
          },
          {
            question: "Is your character a frog?",
            attributeHint: "frog_species",
            topic: "species",
          },
        ],
      },
    };
  };

  // Bypass override path via createGroqClientFn so production cache runs
  const fakeGroqSdk = () => ({
    chat: {
      completions: {
        create: async (payload) => {
          const res = await mockGroq({
            systemPrompt: payload.messages[0].content,
            userPrompt: payload.messages[1].content,
          });
          return {
            choices: [{ finish_reason: "stop", message: { content: JSON.stringify(res.parsed) } }],
            usage: { prompt_tokens: 160, completion_tokens: 110, total_tokens: 270 },
          };
        },
      },
    },
  });

  // Cool Gemini so call goes directly through Groq + cache cleanly
  classifyProviderError("gemini", { status: 401, message: "Invalid key" }, "gemini-2.5-flash-lite");

  const inputState = {
    category: "characters",
    answers: [
      { attribute: "human", question: "Is your character a real person?", answer: "No" },
      { attribute: "fictional", question: "Is your character fictional?", answer: "Yes" },
      { attribute: "dyn_custom", question: "Do kids love them?", answer: "Probably" },
    ],
    knownAttributes: { human: "NO", fictional: "YES" },
    unresolvedDimensions: ["medium", "role"],
  };

  // Wait: put Gemini into provider cooldown via createGeminiClientFn returning 401 once
  const first = await planOpenWorldTurn(inputState, {
    createGeminiClientFn: () => ({
      models: {
        generateContent: async () => {
          const e = new Error("API_KEY_INVALID");
          e.status = 401;
          throw e;
        },
      },
    }),
    createGroqClientFn: fakeGroqSdk,
  });
  assert.equal(groqCalls, 1);
  assert.equal(first.cacheHit, false);

  // Verify prompt deduplication: canonical Q "Is your character a real person?" omitted from notesYes/notesNo, non-canonical "Do kids love them?" preserved!
  const sentPayload = JSON.parse(capturedPrompts[0].userPrompt);
  assert.equal(JSON.stringify(sentPayload).includes("Is your character a real person?"), false);
  assert.equal(JSON.stringify(sentPayload).includes("Do kids love them?"), true);
  assert.ok(sentPayload.yes.includes("fictional"));
  assert.ok(sentPayload.no.includes("human"));

  // Second call from a different order / phrasing with same canonical facts hits cache with 0 LLM requests and filters already-asked question!
  const second = await planOpenWorldTurn(
    {
      ...inputState,
      answers: [
        { attribute: "fictional", question: "Is your character fictional?", answer: "Yes" },
        { attribute: "human", question: "Is your character a real person?", answer: "No" },
        { attribute: "dyn_custom", question: "Do kids love them?", answer: "Probably" },
        { attribute: "green_custom_asked", question: "Is your character green?", answer: "Yes" },
      ],
    },
    { createGroqClientFn: fakeGroqSdk }
  );
  // Note: wait if "Is your character green?" didn't match knownAttributes, adding it as extraClues would form a distinct key;
  // check exact equivalence when two sessions share the same known clues & ask/filter prior cached question via normalized history:
  const third = await planOpenWorldTurn(
    {
      ...inputState,
      answers: [
        { attribute: "fictional", question: "Is your character fictional?", answer: "Yes" },
        { attribute: "human", question: "Is your character a real person?", answer: "No" },
        { attribute: "dyn_custom", question: "Do kids love them?", answer: "Probably" },
      ],
    },
    { createGroqClientFn: fakeGroqSdk }
  );
  assert.equal(third.cacheHit, true);
  assert.equal(third.usage?.totalTokens, 0);
  assert.equal(groqCalls, 2, "Distinct extra-clue branch makes 1 call; replayed canonical state uses 0 extra calls");
  assert.equal(second.candidateQuestions.some((q) => /green/i.test(q.question)), false);
  assert.ok(getApiUsageStats().cacheHits >= 1);

  // ExternalKnowledgeRetriever must NOT poison cache when Wikimedia returns 429
  let failExternal = true;
  const ret = new ExternalKnowledgeRetriever({
    fetchFn: async (url) => {
      if (failExternal) {
        return { ok: false, status: 429 };
      }
      if (url.includes("action=query&list=search")) {
        return { ok: true, json: async () => ({ query: { search: [{ title: "Metronome" }] } }) };
      }
      if (url.includes("page/summary/Metronome")) {
        return {
          ok: true,
          json: async () => ({
            title: "Metronome",
            description: "Mechanical device that marks steady musical tempo.",
            extract: "A handheld wooden mechanical timing tool.",
          }),
        };
      }
      return { ok: true, json: async () => ({ search: [] }) };
    },
  });

  const kb = new KnowledgeBase(":memory:");
  try {
    const firstFetch = await ret.searchAndRetrieve({ queries: ["Metronome"], category: "objects", knowledgeBase: kb });
    assert.equal(firstFetch.length, 0);
    // Clear external cooldown window & recover network -> empty 429 result was NOT cached for 30m
    failExternal = false;
    ret.cooldownUntilByOrigin.clear();
    const recoveredFetch = await ret.searchAndRetrieve({ queries: ["Metronome"], category: "objects", knowledgeBase: kb });
    assert.equal(recoveredFetch.length, 1);
    assert.equal(recoveredFetch[0].attributes.keeps_time, true);
  } finally {
    kb.close();
    resetProviderCooldowns();
  }
});

test("3. Rate limits never cause premature termination, unsupported guesses, or complex phrasing across sparse categories", async () => {
  resetProviderCooldowns();

  for (const cat of ["objects", "animals", "places", "food", "brands"]) {
    const kb = new KnowledgeBase(":memory:");
    seedKnowledgeBase(kb);
    let proposeCalls = 0;

    // Simulate all AI providers continuously rate-limited (429 -> local:kb-engine)
    const engine = new HybridEngine({
      knowledgeBase: kb,
      externalRetriever: new ExternalKnowledgeRetriever({ fetchFn: async () => ({ ok: false, status: 429 }) }),
      proposeFn: async () => {
        proposeCalls++;
        return {
          searchQueries: [],
          candidates: [],
          candidateQuestions: [],
          provider: "local:kb-engine",
          fallbackUsed: true,
          rateLimited: true,
          latencyMs: 1,
        };
      },
    });

    try {
      const session = {
        sessionId: `rate_limit_resilience_${cat}`,
        category: cat,
        maxQuestions: 20,
        answers: [],
        rejectedGuesses: [],
        wrongGuesses: 0,
        turnsSinceLastGuess: 0,
        aiCallsUsed: 0,
        engineState: {},
      };

      let earlyUncertainAt = null;
      let turn3AiCalls = 0;
      const seenQuestions = [];

      for (let step = 0; step < 20; step++) {
        const turn = await engine.nextTurn(session);
        if (turn.engineState) session.engineState = turn.engineState;
        if (step < 3) turn3AiCalls = proposeCalls;

        if (turn.type === "uncertain") {
          if (session.answers.length < 18) {
            earlyUncertainAt = session.answers.length;
          }
          break;
        }
        if (turn.type === "guess") {
          // Never allow thin unsupported guess
          assert.ok(session.answers.length >= 4);
          assert.ok(
            (turn.diagnostics?.guessDecision?.calibratedConfidence ?? 0) >= 0.56 ||
              (turn.diagnostics?.leadingCandidates?.[0]?.supportingClues ?? 0) >= 4
          );
          session.rejectedGuesses.push(turn.guess);
          session.wrongGuesses++;
          session.turnsSinceLastGuess = 0;
          continue;
        }

        const gate = evaluateQuestionQualityGate({
          question: turn.question,
          attribute: turn.attribute,
          category: cat,
          answers: session.answers,
          autoSimplify: false,
        });
        assert.equal(gate.valid, true, `${cat} Q${step + 1} failed quality gate: ${turn.question} -> ${gate.reason}`);
        seenQuestions.push(turn.question);
        session.answers.push({
          attribute: turn.attribute,
          question: turn.question,
          answer: step % 2 === 0 ? "No" : "Yes",
        });
        session.turnsSinceLastGuess++;
      }

      assert.equal(turn3AiCalls, 0, `${cat}: Q1-Q3 must use 0 AI calls deterministically`);
      assert.equal(earlyUncertainAt, null, `${cat}: terminated prematurely at Q${earlyUncertainAt} under rate limits`);
      assert.ok(seenQuestions.length >= 16, `${cat}: expected >= 16 useful simple questions, got ${seenQuestions.length}`);
    } finally {
      kb.close();
    }
  }
});

test("4. Cross-instance Vercel persistence syncs learned entities, claims, stats, calibration & cache across cold starts", async () => {
  const remoteMock = createInMemoryRemoteTursoMock();
  const prevVercel = process.env.VERCEL;
  process.env.VERCEL = "1";

  // Instance A boots fresh with :memory: DBs + Turso remote
  const instA = createMindPeekApp({
    databasePath: ":memory:",
    knowledgeDatabasePath: ":memory:",
    tursoClient: remoteMock.client,
    disableRateLimit: true,
    proposeFn: async () => ({
      searchQueries: [],
      candidates: [
        {
          label: "Solar Sail Probe",
          aliases: ["LightSail"],
          summary: "Spacecraft propelled by sunlight.",
          attributes: { physical_object: true, electronic: true, metallic: true },
        },
      ],
      candidateQuestions: [
        { question: "Does it travel in outer space?", attributeHint: "spacecraft", topic: "environment" },
      ],
      provider: "groq:mock",
      fallbackUsed: false,
      latencyMs: 5,
    }),
    externalRetriever: new ExternalKnowledgeRetriever({ fetchFn: async () => ({ ok: false }) }),
  });

  // Instance B simulates a completely separate cold-started serverless lambda (fresh :memory: DBs)
  const instB = createMindPeekApp({
    databasePath: ":memory:",
    knowledgeDatabasePath: ":memory:",
    tursoClient: remoteMock.client,
    disableRateLimit: true,
    externalRetriever: new ExternalKnowledgeRetriever({ fetchFn: async () => ({ ok: false }) }),
  });

  try {
    // Seed a valid external entity + revealed session 1 learning on Instance A -> push to Turso
    instA.knowledgeBase.add({
      id: "wiki_solarsailprobe",
      label: "Solar Sail Probe",
      aliases: ["LightSail"],
      category: "objects",
      types: ["objects"],
      attributes: { physical_object: true, electronic: true, metallic: true },
      metadata: {
        popularity: 48,
        sourceConfidence: 0.88,
        trustLevel: "verified_external",
        summary: "Spacecraft propelled by sunlight.",
      },
    });
    await instA.knowledgeSync.pushDiscoveredKnowledge({
      entities: [instA.knowledgeBase.get("wiki_solarsailprobe")],
    });

    await instA.hybridEngine.recordRevealedOutcome({
      session: {
        sessionId: "vercel_sess_1",
        category: "objects",
        wrongGuesses: 0,
        answers: [{ attribute: "portable", question: "Can you easily carry it around?", answer: "Yes" }],
      },
      revealedAnswer: "Solar Sail Probe",
      won: true,
    });
    instA.hybridEngine.recordGuessOutcome({
      session: { sessionId: "vercel_sess_1", category: "objects", answers: [1, 2, 3] },
      guess: "Solar Sail Probe",
      predictedConfidence: 0.85,
      rawConfidence: 0.85,
      independentClues: 3,
      correct: true,
    });
    await instA.knowledgeSync.pushCompletedRoundLearning({
      sessionId: "vercel_sess_1",
      category: "objects",
      targetName: "Solar Sail Probe",
      targetEntityId: "wiki_solarsailprobe",
      won: true,
      questionsAsked: 1,
      wrongGuesses: 0,
      history: [{ attribute: "portable", question: "Can you easily carry it around?", answer: "Yes" }],
    });

    assert.ok(remoteMock.kbEntities.has("wiki_solarsailprobe"));
    assert.ok(remoteMock.kbClaims.size >= 1);

    // Cold start Instance B BEFORE sync must NOT have wiki_solarsailprobe
    assert.equal(instB.knowledgeBase.get("wiki_solarsailprobe"), null);

    // Hydrate Instance B from Turso remote -> learned entity, provisional claim, and calibration arrive!
    const synced = await instB.knowledgeSync.syncFromRemote({ force: true });
    assert.equal(synced, true);
    instB.hybridEngine.refreshCalibrator();

    const hydratedEnt = instB.knowledgeBase.get("wiki_solarsailprobe");
    assert.equal(hydratedEnt?.label, "Solar Sail Probe");
    assert.equal(
      instB.knowledgeBase.getProvisionalClaimsForEntity("Solar Sail Probe")[0]?.promoted,
      false
    );
    assert.ok(instB.hybridEngine.calibrator.getSummary().sampleCount >= 1);

    // Second session on Instance B corroborates Instance A's claim -> promotes cleanly across cold starts!
    await instB.hybridEngine.recordRevealedOutcome({
      session: {
        sessionId: "vercel_sess_2",
        category: "objects",
        wrongGuesses: 0,
        answers: [{ attribute: "portable", question: "Can you easily carry it around?", answer: "Yes" }],
      },
      revealedAnswer: "Solar Sail Probe",
      won: true,
    });
    assert.equal(
      instB.knowledgeBase.getProvisionalClaimsForEntity("Solar Sail Probe")[0]?.promoted,
      true
    );
    assert.equal(instB.knowledgeBase.get("wiki_solarsailprobe")?.attributes?.portable, true);
  } finally {
    if (prevVercel === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = prevVercel;
    instA.store.close();
    instA.knowledgeBase.close();
    instB.store.close();
    instB.knowledgeBase.close();
  }
});

test("5. All static deterministic questions pass plain-English validation & health endpoint exposes non-secret status", async () => {
  const defs = getAllQuestionDefinitions();
  for (const [attr, def] of Object.entries(defs)) {
    const check = validateSimpleQuestion(def.question, { autoSimplify: false });
    assert.equal(check.valid, true, `${attr} -> ${def.question}: ${check.issues.join("; ")}`);
  }

  const { app, store, knowledgeBase } = createMindPeekApp({
    databasePath: ":memory:",
    knowledgeDatabasePath: ":memory:",
    disableRemoteSync: true,
    disableRateLimit: true,
  });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  const { port } = server.address();
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/health`);
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.ok, true);
    assert.ok(json.providerHealth?.gemini && json.providerHealth?.groq);
    assert.ok(json.apiUsage);
    assert.equal(JSON.stringify(json).includes("AIzaSy"), false);
    assert.equal(JSON.stringify(json).includes("gsk_"), false);
  } finally {
    store.close();
    knowledgeBase.close();
    await new Promise((resolve) => server.close(resolve));
  }
});
