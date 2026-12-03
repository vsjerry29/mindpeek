import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { createMindPeekApp } from "../index.js";
import { validateSimpleQuestion } from "../engine/questionLanguage.js";
import {
  getApiUsageStats,
  resetApiUsageStats,
} from "../services/aiClient.js";
import { detectQuestionIssue } from "../services/aiClient.js";

const VALID_ANSWERS = new Set(["Yes", "Probably", "No", "Probably Not", "Don't Know"]);

export const LIVE_ACCEPTANCE_TARGET_POOL = [
  {
    id: "live_char_tyrion",
    label: "Tyrion Lannister",
    category: "characters",
    facts: "Fictional live-action TV & book human noble antihero/strategist in Game of Thrones (HBO, American fantasy drama TV series).",
    subset: "diagnostic",
  },
  {
    id: "live_anim_platypus",
    label: "Platypus",
    category: "animals",
    facts: "Semi-aquatic egg-laying venomous mammal (monotreme) native to eastern Australia (Oceania), duck-billed, small.",
    subset: "diagnostic",
  },
  {
    id: "live_obj_metronome",
    label: "Metronome",
    aliases: ["Mechanical metronome"],
    category: "objects",
    facts: "Traditional mechanical (wind-up, non-electronic) handheld or tabletop timing tool/device used by musicians to mark steady rhythm/beats; metal/wood mechanism, keeps tempo rather than playing melodies.",
    subset: "diagnostic",
  },
  {
    id: "live_place_angkor",
    label: "Angkor Wat",
    category: "places",
    facts: "Ancient 12th-century stone temple complex and UNESCO world heritage site in Cambodia, Southeast Asia.",
    subset: "remaining",
  },
  {
    id: "live_mov_whiplash",
    label: "Whiplash",
    category: "movies",
    facts: "2014 American live-action English-language musical drama movie directed by Damien Chazelle about a jazz drummer.",
    subset: "remaining",
  },
  {
    id: "live_brand_nintendo",
    label: "Nintendo",
    category: "brands",
    facts: "Japanese multinational video game hardware and software consumer electronics company founded in Kyoto.",
    subset: "remaining",
  },
  {
    id: "live_food_baklava",
    label: "Baklava",
    category: "food",
    facts: "Sweet flaky layered pastry dessert made of filo dough, chopped nuts, and honey/syrup from Turkey and the Mediterranean/Middle East.",
    subset: "remaining",
  },
  {
    id: "live_any_lucid",
    label: "Lucid Dreaming",
    category: "anything",
    facts: "Psychological/sleep phenomenon where a dreamer becomes aware they are dreaming while asleep.",
    subset: "remaining",
  },
];

async function requestJson(baseUrl, route, { method = "POST", body } = {}) {
  const headers = {
    "Content-Type": "application/json",
    "x-mindpeek-dev": "1",
  };
  const res = await fetch(`${baseUrl}${route}`, {
    method,
    headers,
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

export function isLiveGuessMatch(guessText, articleLabel, target) {
  const norm = (s) =>
    String(s || "")
      .trim()
      .toLowerCase()
      .replace(/^(a|an|the)\s+/i, "")
      .replace(/[^a-z0-9]/g, "");
  const cands = [guessText, articleLabel].map(norm).filter(Boolean);
  const targs = [target.label, ...(target.aliases || [])].map(norm).filter(Boolean);
  for (const c of cands) {
    for (const t of targs) {
      if (c === t) return true;
      if (c.length >= 5 && t.length >= 5 && (c.includes(t) || t.includes(c))) return true;
    }
  }
  return false;
}

export function normalizePlayerAnswer(rawText) {
  const clean = String(rawText || "").trim();
  const match = clean.match(/^(Yes|Probably Not|Probably|No|Don't Know)\b/i);
  if (match) {
    const token = match[1].toLowerCase();
    if (token === "yes") return "Yes";
    if (token === "probably not") return "Probably Not";
    if (token === "probably") return "Probably";
    if (token === "no") return "No";
    return "Don't Know";
  }
  if (/^y\b|true|definitely|correct/i.test(clean)) return "Yes";
  if (/probably no|unlikely/i.test(clean)) return "Probably Not";
  if (/probably|likely|mostly yes/i.test(clean)) return "Probably";
  if (/^n\b|false|not really/i.test(clean)) return "No";
  return "Don't Know";
}

function createIsolatedTestPlayer({ budgetTracker, maxCombinedRequests }) {
  const playerKey = process.env.GROQ_API_KEY;
  if (!playerKey) {
    throw new Error("GROQ_API_KEY missing; isolated qwen/qwen3.8-27b test player cannot run.");
  }

  const playerStats = {
    model: "qwen/qwen3.8-27b",
    requests: 0,
    failures: 0,
    promptTokens: 0,
    completionTokens: 0,
  };

  async function askPlayer(target, questionText) {
    const engineUsage = getApiUsageStats().totalRequests;
    if (engineUsage + budgetTracker.playerRequests + 1 > maxCombinedRequests) {
      const err = new Error(
        `Combined API budget ceiling (${maxCombinedRequests}) reached before player call.`
      );
      err.budgetExhausted = true;
      throw err;
    }

    budgetTracker.playerRequests++;
    playerStats.requests++;

    const systemPrompt =
      "You are a factual player answering a 20-questions guessing game about a secret target. Reply ONLY with one exact option from: Yes | Probably | No | Probably Not | Don't Know.";
    const userPrompt = `Secret target: ${target.label} (${target.category})\nKnown background: ${target.facts}\n\nQuestion asked by MindPeek: "${questionText}"\nAnswer strictly using ONE option (Yes, Probably, No, Probably Not, Don't Know):`;

    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${playerKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            model: "qwen/qwen3.8-27b",
            temperature: 0,
            max_tokens: 16,
            messages: [
              { role: "system", content: systemPrompt },
              { role: "user", content: userPrompt },
            ],
          }),
          signal: AbortSignal.timeout(15000),
        });

        if (res.status === 429 && attempt < 2) {
          playerStats.failures++;
          await new Promise((r) => setTimeout(r, 2500 * (attempt + 1)));
          continue;
        }
        if (!res.ok) {
          playerStats.failures++;
          return "Don't Know";
        }
        const data = await res.json();
        playerStats.promptTokens += Number(data?.usage?.prompt_tokens || 0);
        playerStats.completionTokens += Number(data?.usage?.completion_tokens || 0);
        const reply = data?.choices?.[0]?.message?.content || "";
        const parsed = normalizePlayerAnswer(reply);
        return VALID_ANSWERS.has(parsed) ? parsed : "Don't Know";
      } catch {
        playerStats.failures++;
        if (attempt < 2) {
          await new Promise((r) => setTimeout(r, 1200));
        }
      }
    }
    return "Don't Know";
  }

  return { askPlayer, playerStats };
}

export async function runLiveAcceptanceSuite({
  targets = LIVE_ACCEPTANCE_TARGET_POOL.slice(0, 3),
  maxGames = 8,
  maxQuestionsPerGame = 28,
  maxCombinedRequests = 200,
  interTurnDelayMs = 600,
  interGameDelayMs = 4500,
} = {}) {
  const cappedTargets = targets.slice(0, Math.min(maxGames, 8));
  resetApiUsageStats();
  const budgetTracker = { playerRequests: 0 };
  const { askPlayer, playerStats } = createIsolatedTestPlayer({
    budgetTracker,
    maxCombinedRequests,
  });

  const { app, store, knowledgeBase } = createMindPeekApp({
    databasePath: ":memory:",
    knowledgeDatabasePath: ":memory:",
    disableRemoteSync: true,
    disableRateLimit: true,
    enableDiagnostics: true,
  });

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  const gameResults = [];
  let budgetAborted = false;

  try {
    for (let gIdx = 0; gIdx < cappedTargets.length; gIdx++) {
      const target = cappedTargets[gIdx];
      const preCombined = getApiUsageStats().totalRequests + budgetTracker.playerRequests;
      if (preCombined >= maxCombinedRequests) {
        budgetAborted = true;
        break;
      }

      if (gIdx > 0 && interGameDelayMs > 0) {
        await new Promise((r) => setTimeout(r, interGameDelayMs));
      }

      const startUsage = getApiUsageStats().totalRequests;
      const startPlayerReqs = budgetTracker.playerRequests;

      const startRes = await requestJson(baseUrl, "/api/game/start", {
        body: { category: target.category, maxQuestions: maxQuestionsPerGame },
      });

      if (startRes.status !== 201) {
        gameResults.push({
          id: target.id,
          label: target.label,
          category: target.category,
          error: startRes.json?.error || `HTTP ${startRes.status}`,
          won: false,
          questionsAsked: 0,
        });
        continue;
      }

      const { sessionId, sessionToken } = startRes.json;
      let currentTurn = startRes.json;
      const transcript = [];
      const gateIssues = [];
      let won = false;
      let uncertain = false;
      let wrongGuesses = 0;
      const askedHistory = [];
      const expandedAuditKnown = {};

      for (let step = 0; step < maxQuestionsPerGame + 6; step++) {
        if (currentTurn.type === "guess") {
          const isMatch = isLiveGuessMatch(currentTurn.guess, currentTurn.articleLabel, target);
          transcript.push({
            kind: "guess",
            atQuestion: askedHistory.length,
            guess: currentTurn.guess,
            correct: isMatch,
            provider: currentTurn.provider,
            mode: currentTurn.diagnostics?.reasoningMode,
            topCandidates: currentTurn.diagnostics?.leadingCandidates?.slice(0, 3) || [],
          });
          const guessRes = await requestJson(baseUrl, "/api/game/guess", {
            body: { sessionId, sessionToken, confirmed: isMatch },
          });
          if (isMatch) {
            won = true;
            break;
          }
          wrongGuesses++;
          if (guessRes.json?.status === "uncertain" || guessRes.json?.uncertain) {
            uncertain = true;
            transcript.push({
              kind: "uncertain",
              atQuestion: askedHistory.length,
              reason: guessRes.json?.reason || "uncertain",
            });
            break;
          }
          currentTurn = guessRes.json;
          continue;
        }

        if (currentTurn.type === "uncertain" || currentTurn.status === "uncertain") {
          uncertain = true;
          transcript.push({
            kind: "uncertain",
            atQuestion: askedHistory.length,
            reason: currentTurn.reason || "uncertain",
          });
          break;
        }

        if (currentTurn.type !== "question" || !currentTurn.question) {
          break;
        }

        const qSimple = validateSimpleQuestion(currentTurn.question, {
          category: target.category,
          autoSimplify: false,
        });
        const issue = detectQuestionIssue(
          currentTurn.question,
          askedHistory,
          expandedAuditKnown,
          target.category
        );
        if (!qSimple.valid || issue) {
          gateIssues.push({
            atQuestion: askedHistory.length + 1,
            question: currentTurn.question,
            simpleIssues: qSimple.issues,
            semanticIssue: issue,
          });
        }

        const totalUsedNow = getApiUsageStats().totalRequests + budgetTracker.playerRequests;
        if (totalUsedNow >= maxCombinedRequests) {
          budgetAborted = true;
          break;
        }

        const answer = await askPlayer(target, currentTurn.question);
        transcript.push({
          kind: "question",
          qNumber: askedHistory.length + 1,
          attribute: currentTurn.attribute || null,
          question: currentTurn.question,
          answer,
          provider: currentTurn.provider,
          fallbackUsed: Boolean(currentTurn.fallbackUsed),
          mode: currentTurn.diagnostics?.reasoningMode,
          unresolvedDimensions: currentTurn.diagnostics?.unresolvedDimensions || [],
          topCandidates: (currentTurn.diagnostics?.leadingCandidates || []).slice(0, 3),
        });

        askedHistory.push({
          attribute: currentTurn.attribute || null,
          question: currentTurn.question,
          answer,
        });
        if (currentTurn.attribute) {
          if (answer === "Yes") expandedAuditKnown[currentTurn.attribute] = "YES";
          else if (answer === "No") expandedAuditKnown[currentTurn.attribute] = "NO";
          else if (answer === "Probably") expandedAuditKnown[currentTurn.attribute] = "PROBABLY_YES";
          else if (answer === "Probably Not") expandedAuditKnown[currentTurn.attribute] = "PROBABLY_NO";
        }

        if (interTurnDelayMs > 0) {
          await new Promise((r) => setTimeout(r, interTurnDelayMs));
        }

        if (getApiUsageStats().totalRequests + budgetTracker.playerRequests >= maxCombinedRequests) {
          budgetAborted = true;
          break;
        }

        const ansRes = await requestJson(baseUrl, "/api/game/answer", {
          body: { sessionId, sessionToken, answer },
        });
        if (ansRes.status >= 400) {
          transcript.push({ kind: "error", status: ansRes.status, error: ansRes.json?.error });
          break;
        }
        currentTurn = ansRes.json;
      }

      const endUsage = getApiUsageStats().totalRequests;
      const endPlayerReqs = budgetTracker.playerRequests;

      gameResults.push({
        id: target.id,
        label: target.label,
        category: target.category,
        won,
        uncertain,
        abortedByBudget: budgetAborted && !won && !uncertain,
        questionsAsked: askedHistory.length,
        wrongGuesses,
        gateIssues,
        engineApiRequests: endUsage - startUsage,
        playerApiRequests: endPlayerReqs - startPlayerReqs,
        combinedRequests: endUsage - startUsage + (endPlayerReqs - startPlayerReqs),
        transcript,
      });

      if (budgetAborted) break;
    }
  } finally {
    store.close();
    knowledgeBase.close();
    await new Promise((resolve) => server.close(resolve));
  }

  const finalEngineStats = getApiUsageStats();
  const completedGames = gameResults.filter((g) => !g.abortedByBudget);
  const wins = completedGames.filter((g) => g.won).length;
  const totalCombinedRequests = finalEngineStats.totalRequests + playerStats.requests;

  return {
    timestamp: new Date().toISOString(),
    budgetPolicy: {
      maxGames: Math.min(maxGames, 8),
      maxCombinedRequests,
      withinBudget:
        gameResults.length <= 8 && totalCombinedRequests <= maxCombinedRequests,
    },
    apiTelemetry: {
      engine: finalEngineStats,
      player: playerStats,
      totalCombinedRequests,
    },
    summary: {
      gamesAttempted: gameResults.length,
      gamesCompleted: completedGames.length,
      wins,
      winRate: completedGames.length > 0 ? Number((wins / completedGames.length).toFixed(3)) : 0,
      avgQuestions:
        completedGames.length > 0
          ? Number(
              (
                completedGames.reduce((s, g) => s + g.questionsAsked, 0) /
                completedGames.length
              ).toFixed(2)
            )
          : 0,
      totalGateIssues: gameResults.reduce((s, g) => s + (g.gateIssues?.length || 0), 0),
      budgetAborted,
    },
    games: gameResults,
  };
}

const isCli =
  process.argv[1] &&
  import.meta.url.endsWith(process.argv[1].replace(/\\/g, "/").split("/").pop());

if (isCli) {
  const subsetFlag = process.argv.find((a) => a.startsWith("--subset="))?.split("=")[1] || "diagnostic";
  const maxReqFlag = Number(
    process.argv.find((a) => a.startsWith("--max-requests="))?.split("=")[1] || 200
  );
  const outFlag = process.argv.find((a) => a.startsWith("--out="))?.split("=")[1];

  const selectedTargets =
    subsetFlag === "full"
      ? LIVE_ACCEPTANCE_TARGET_POOL
      : subsetFlag === "remaining"
        ? LIVE_ACCEPTANCE_TARGET_POOL.filter((t) => t.subset === "remaining")
        : LIVE_ACCEPTANCE_TARGET_POOL.filter((t) => t.subset === "diagnostic");

  const report = await runLiveAcceptanceSuite({
    targets: selectedTargets,
    maxGames: 8,
    maxQuestionsPerGame: 25,
    maxCombinedRequests: Number.isFinite(maxReqFlag) && maxReqFlag > 0 ? Math.min(maxReqFlag, 200) : 200,
  });

  const outPath = path.resolve(
    outFlag ||
      `server/evaluation/live-acceptance-${subsetFlag}-v4-report.json`
  );
  fs.writeFileSync(outPath, JSON.stringify(report, null, 2), "utf8");
  console.log(
    JSON.stringify(
      {
        reportPath: outPath,
        budgetPolicy: report.budgetPolicy,
        apiTelemetry: report.apiTelemetry,
        summary: report.summary,
        perGame: report.games.map((g) => ({
          label: g.label,
          category: g.category,
          won: g.won,
          uncertain: g.uncertain,
          questionsAsked: g.questionsAsked,
          wrongGuesses: g.wrongGuesses,
          gateIssuesCount: g.gateIssues?.length || 0,
          combinedRequests: g.combinedRequests,
        })),
      },
      null,
      2
    )
  );
}
