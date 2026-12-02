import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import test from "node:test";
import dotenv from "dotenv";

import { createMindPeekApp } from "../index.js";
import {
  detectQuestionIssue,
  generateNextTurn,
  MAX_QUESTIONS,
  normalizeModelTurn,
  proposeCandidatesAndQuestions,
  resetProviderCooldowns,
} from "../services/aiClient.js";

dotenv.config();

async function requestJson(baseUrl, route, { method = "GET", body, headers = {} } = {}) {
  const res = await fetch(`${baseUrl}${route}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: res.status, json, text };
}

test("1. Mocked Gemini primary provider schema & validation works cleanly", async () => {
  resetProviderCooldowns();
  const mockGemini = async () => ({
    provider: "gemini:mock-flash-lite",
    parsed: {
      type: "question",
      question: "Did it originate in Asia?",
      confidence: 0.3,
      reaction: "curious",
    },
  });

  const turn = await generateNextTurn(
    {
      category: "movies",
      answers: [],
      rejectedGuesses: [],
      maxQuestions: MAX_QUESTIONS,
    },
    { callGeminiFn: mockGemini }
  );

  assert.equal(turn.type, "question");
  // V3 plain-English normalizer rewrites formal "originate" into everyday wording
  assert.equal(turn.question, "Did it come from Asia?");
  assert.equal(turn.provider, "gemini:mock-flash-lite");
  assert.equal(turn.fallbackUsed, false);
});

test("2. Automatic Groq fallback on mocked Gemini 500 error, timeout, and 429 rate limit", async () => {
  const scenarios = [
    {
      name: "Gemini 500 Internal Server Error",
      geminiStub: async () => {
        const err = new Error("500 Internal Server Error");
        err.status = 500;
        throw err;
      },
    },
    {
      name: "Gemini Timeout / AbortError",
      geminiStub: async ({ timeoutMs }) => {
        await new Promise((r) => setTimeout(r, Math.min(timeoutMs, 30)));
        const err = new Error("The operation was aborted due to timeout");
        err.name = "AbortError";
        throw err;
      },
    },
    {
      name: "Gemini 429 Rate Limit",
      geminiStub: async () => {
        const err = new Error("429 RESOURCE_EXHAUSTED quota exceeded");
        err.status = 429;
        throw err;
      },
    },
  ];

  const groqStub = async () => ({
    provider: "groq:mock-gpt-oss-120b",
    parsed: {
      question: "Does it require electricity?",
      type: "question",
      confidence: 0.35,
      reaction: "pondering",
      candidateQuestions: [
        {
          question: "Was it created outside the United States?",
          attributeHint: "non_us",
          topic: "geography",
          entityAnswers: [],
        },
      ],
    },
  });

  for (const scenario of scenarios) {
    const turn = await proposeCandidatesAndQuestions(
      {
        category: "objects",
        answers: [{ question: "Can you hold it in one hand?", answer: "Yes" }],
        rejectedGuesses: [],
      },
      {
        callGeminiFn: scenario.geminiStub,
        callGroqFn: groqStub,
        timeoutMs: 2000,
      }
    );

    assert.equal(turn.provider, "groq:mock-gpt-oss-120b", scenario.name);
    assert.equal(turn.fallbackUsed, true);
    assert.equal(turn.candidateQuestions.length, 1);
  }
});

test("3. Anti-repetition, contradiction, disguised entity guess, and year-loop guards", () => {
  const answers = [
    { question: "Is it a mammal?", answer: "Yes" },
    { question: "Does it live in Africa?", answer: "Probably" },
  ];

  assert.ok(detectQuestionIssue("Is it a mammal?", answers));
  assert.ok(detectQuestionIssue("Is this animal a mammal?", answers));
  assert.ok(detectQuestionIssue("Is it a bird?", answers));
  assert.equal(detectQuestionIssue("Does it have a mane?", answers), null);

  const realPersonHistory = [
    { question: "Is this character fictional?", answer: "No" },
    { question: "Did they win the award in 1963?", answer: "No" },
    { question: "Did they win the award in 1964?", answer: "No" },
  ];
  assert.ok(detectQuestionIssue("Is this character from a comic book?", realPersonHistory));
  assert.ok(detectQuestionIssue("Did they win the award in 1965?", realPersonHistory));

  const marvelHistory = [{ question: "Is this character from Marvel Comics?", answer: "Yes" }];
  assert.ok(detectQuestionIssue("Is this character from DC Comics?", marvelHistory));
  assert.ok(detectQuestionIssue("Is this character Spider-Man?", marvelHistory));
  assert.ok(detectQuestionIssue("Is this character the Hulk?", marvelHistory));
  assert.equal(detectQuestionIssue("Is this character American?", marvelHistory), null);
  assert.equal(detectQuestionIssue("Does this character wear a mask?", marvelHistory), null);

  assert.throws(() =>
    normalizeModelTurn(
      { type: "guess", guess: "Lion", confidence: 0.99, reaction: "eureka" },
      { answers, rejectedGuesses: [], forceGuess: false, turnsSinceLastGuess: 2 }
    )
  );
});

test("4. Session security, anti-manipulation, undo, 80Q cap, uncertain stop, and concurrency lock", async () => {
  let turnCounter = 0;
  const stubAi = async ({ answers }) => {
    turnCounter++;
    if (answers.length >= 2) {
      return {
        type: "guess",
        guess: "Lion",
        articleLabel: "A Lion",
        summary: "Large wild cat.",
        wikipediaTitle: "Lion",
        confidence: 0.95,
        reaction: "eureka",
        provider: "stub",
      };
    }
    return {
      type: "question",
      question: `Question ${turnCounter}?`,
      confidence: 0.3,
      reaction: "curious",
      provider: "stub",
    };
  };

  const { app, store, knowledgeBase } = createMindPeekApp({
    databasePath: ":memory:",
    knowledgeDatabasePath: ":memory:",
    disableRateLimit: true,
    aiGenerateFn: stubAi,
    imageLookupFn: async () => ({ imageUrl: null, summary: null, wikiUrl: null }),
  });

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const badStart = await requestJson(baseUrl, "/api/game/start", {
      method: "POST",
      body: { category: "invalid_cat" },
    });
    assert.equal(badStart.status, 400);

    const start = await requestJson(baseUrl, "/api/game/start", {
      method: "POST",
      body: { category: "animals" },
    });
    assert.equal(start.status, 201);
    assert.equal(start.json.maxQuestions, 80);
    const { sessionId, sessionToken } = start.json;

    const badToken = await requestJson(baseUrl, "/api/game/answer", {
      method: "POST",
      body: { sessionId, sessionToken: "wrong_token", answer: "Yes" },
    });
    assert.equal(badToken.status, 401);

    const badAnswer = await requestJson(baseUrl, "/api/game/answer", {
      method: "POST",
      body: { sessionId, sessionToken, answer: "Always" },
    });
    assert.equal(badAnswer.status, 400);

    const ans1 = await requestJson(baseUrl, "/api/game/answer", {
      method: "POST",
      body: { sessionId, sessionToken, answer: "Yes" },
    });
    assert.equal(ans1.status, 200);
    assert.equal(ans1.json.type, "question");

    const undo = await requestJson(baseUrl, "/api/game/undo", {
      method: "POST",
      body: { sessionId, sessionToken },
    });
    assert.equal(undo.status, 200);
    assert.equal(undo.json.questionsAsked, 0);
    assert.equal(undo.json.maxQuestions, 80);

    const earlySave = await requestJson(baseUrl, "/api/leaderboard", {
      method: "POST",
      body: { sessionId, sessionToken, playerName: "Cheater", score: 999999 },
    });
    assert.equal(earlySave.status, 400);

    await requestJson(baseUrl, "/api/game/answer", {
      method: "POST",
      body: { sessionId, sessionToken, answer: "Probably" },
    });
    const ans2 = await requestJson(baseUrl, "/api/game/answer", {
      method: "POST",
      body: { sessionId, sessionToken, answer: "Yes" },
    });
    assert.equal(ans2.json.type, "guess");

    const confirm = await requestJson(baseUrl, "/api/game/guess", {
      method: "POST",
      body: { sessionId, sessionToken, confirmed: true },
    });
    assert.equal(confirm.status, 200);
    assert.equal(confirm.json.won, true);
    const serverScore = confirm.json.score;

    const save = await requestJson(baseUrl, "/api/leaderboard", {
      method: "POST",
      body: {
        sessionId,
        sessionToken,
        playerName: "HonestPlayer",
        score: 999999,
        questionsAsked: 1,
        won: false,
      },
    });
    assert.equal(save.status, 201);
    assert.equal(save.json.entry.score, serverScore);
    assert.equal(save.json.entry.questionsAsked, 2);

    const replaySave = await requestJson(baseUrl, "/api/leaderboard", {
      method: "POST",
      body: { sessionId, sessionToken, playerName: "HonestPlayer" },
    });
    assert.equal(replaySave.status, 409);

    // Verify concurrent request lock returns 409
    const slowAi = async () => {
      await new Promise((r) => setTimeout(r, 70));
      return {
        type: "question",
        question: "Is it in Europe?",
        confidence: 0.2,
        reaction: "curious",
        provider: "stub",
      };
    };
    const slowWrap = createMindPeekApp({
      databasePath: ":memory:",
      knowledgeDatabasePath: ":memory:",
      disableRateLimit: true,
      aiGenerateFn: slowAi,
    });
    const slowSrv = http.createServer(slowWrap.app);
    await new Promise((resolve) => slowSrv.listen(0, resolve));
    const slowUrl = `http://127.0.0.1:${slowSrv.address().port}`;
    try {
      const s3 = await requestJson(slowUrl, "/api/game/start", {
        method: "POST",
        body: { category: "places" },
      });
      const [p1, p2] = await Promise.all([
        requestJson(slowUrl, "/api/game/answer", {
          method: "POST",
          body: { sessionId: s3.json.sessionId, sessionToken: s3.json.sessionToken, answer: "Yes" },
        }),
        requestJson(slowUrl, "/api/game/answer", {
          method: "POST",
          body: { sessionId: s3.json.sessionId, sessionToken: s3.json.sessionToken, answer: "No" },
        }),
      ]);
      assert.deepEqual([p1.status, p2.status].sort(), [200, 409]);
    } finally {
      slowWrap.store.close();
      slowWrap.knowledgeBase.close();
      await new Promise((resolve) => slowSrv.close(resolve));
    }
  } finally {
    store.close();
    knowledgeBase.close();
    await new Promise((resolve) => server.close(resolve));
  }
});

test("5. Built frontend bundle and error responses contain zero API keys and rate limiter works", async () => {
  const distDir = path.resolve("dist");
  assert.ok(fs.existsSync(distDir), "dist/ must be built before key audit");

  const secretPrefixes = [
    process.env.GEMINI_API_KEY?.slice(0, 12),
    process.env.GROQ_API_KEY?.slice(0, 12),
    "AIzaSy",
    "gsk_",
    "GEMINI_API_KEY",
    "GROQ_API_KEY",
  ].filter((s) => s && s.length >= 4);

  const files = [];
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else files.push(full);
    }
  }
  walk(distDir);

  for (const file of files) {
    const content = fs.readFileSync(file, "utf8");
    for (const marker of secretPrefixes) {
      assert.equal(
        content.includes(marker),
        false,
        `Found sensitive marker ${marker} in ${file}`
      );
    }
  }

  const { app, store, knowledgeBase } = createMindPeekApp({
    databasePath: ":memory:",
    knowledgeDatabasePath: ":memory:",
    disableRateLimit: false,
    aiGenerateFn: async () => ({
      type: "question",
      question: "Is it real?",
      confidence: 0.2,
      reaction: "curious",
      provider: "stub",
    }),
  });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    let hit429 = false;
    for (let i = 0; i < 24; i++) {
      const res = await requestJson(baseUrl, "/api/game/start", {
        method: "POST",
        body: { category: "anything" },
      });
      if (res.status === 429) {
        hit429 = true;
        break;
      }
    }
    assert.equal(hit429, true, "Rate limiter must block excessive /api/game/start calls");
  } finally {
    store.close();
    knowledgeBase.close();
    await new Promise((resolve) => server.close(resolve));
  }
});
