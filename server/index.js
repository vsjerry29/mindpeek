import fs from "node:fs";
import path from "node:path";
import express from "express";
import cors from "cors";
import dotenv from "dotenv";

import { ExternalKnowledgeRetriever } from "./knowledge/externalRetriever.js";
import { KnowledgeBase } from "./knowledge/importer.js";
import {
  exportDiscoveryCache,
  exportProviderCooldowns,
  getApiUsageStats,
  getProviderAvailability,
  getProviderHealthStatus,
  importDiscoveryCache,
  importProviderCooldowns,
  MAX_QUESTIONS,
  proposeCandidatesAndQuestions,
  sanitizeText,
  VALID_ANSWERS,
  VALID_CATEGORIES,
} from "./services/aiClient.js";
import { HybridEngine } from "./services/hybridEngine.js";
import { lookupEntityImage } from "./services/imageLookup.js";
import { calculateRoundScore, GameStore } from "./services/sessionStore.js";
import { TursoKnowledgeSync } from "./services/tursoKnowledgeSync.js";

dotenv.config();

function createRateLimiter({ windowMs, maxRequests }) {
  const buckets = new Map();
  return function rateLimit(req, res, next) {
    const now = Date.now();
    const key = req.ip || "local";
    const recent = (buckets.get(key) || []).filter((ts) => now - ts < windowMs);
    recent.push(now);
    buckets.set(key, recent);

    if (recent.length > maxRequests) {
      return res.status(429).json({
        error: "Rate limit exceeded. Please wait briefly before continuing.",
      });
    }
    return next();
  };
}

function isDevDiagnosticsAllowed(req, enableDiagnostics = false) {
  if (process.env.NODE_ENV === "production") {
    return false;
  }
  if (enableDiagnostics || process.env.MINDPEEK_DEV_DIAGNOSTICS === "true") {
    return true;
  }
  return req?.headers?.["x-mindpeek-dev"] === "1";
}

export function createMindPeekApp({
  databasePath,
  knowledgeDatabasePath,
  tursoClient,
  disableRemoteSync = false,
  disableRateLimit = false,
  enableDiagnostics = false,
  aiGenerateFn = null,
  proposeFn = proposeCandidatesAndQuestions,
  externalRetriever = new ExternalKnowledgeRetriever(),
  imageLookupFn = lookupEntityImage,
  callGeminiFn,
  callGroqFn,
} = {}) {
  const dynamicVercelOrigins = [
    process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "",
    process.env.VERCEL_BRANCH_URL ? `https://${process.env.VERCEL_BRANCH_URL}` : "",
    process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
      : "",
  ].filter(Boolean);

  const ALLOWED_ORIGINS = new Set(
    [
      ...(
        process.env.ALLOWED_ORIGINS ||
        "http://localhost:5173,http://127.0.0.1:5173,http://localhost:4173"
      )
        .split(",")
        .map((origin) => origin.trim())
        .filter(Boolean),
      ...dynamicVercelOrigins,
    ]
  );

  const app = express();
  if (process.env.VERCEL === "1") {
    app.set("trust proxy", 1);
  }
  const store = new GameStore(databasePath, { tursoClient, disableRemoteSync });
  const resolvedKbPath =
    knowledgeDatabasePath ?? (databasePath === ":memory:" ? ":memory:" : undefined);
  const knowledgeBase = new KnowledgeBase(resolvedKbPath);
  const knowledgeSync = store.turso?.enabled
    ? new TursoKnowledgeSync({
        tursoClient: store.turso,
        knowledgeBase,
        onHydrateDiscoveryCache: importDiscoveryCache,
        onHydrateProviderCooldowns: importProviderCooldowns,
        exportDiscoveryCacheFn: exportDiscoveryCache,
        exportProviderCooldownsFn: exportProviderCooldowns,
      })
    : null;
  const hybridEngine = new HybridEngine({
    knowledgeBase,
    knowledgeSync,
    externalRetriever,
    proposeFn,
    callGeminiFn,
    callGroqFn,
  });

  const passThrough = (_req, _res, next) => next();
  const startLimiter = disableRateLimit
    ? passThrough
    : createRateLimiter({ windowMs: 60_000, maxRequests: 20 });
  const turnLimiter = disableRateLimit
    ? passThrough
    : createRateLimiter({ windowMs: 60_000, maxRequests: 80 });
  const leaderboardWriteLimiter = disableRateLimit
    ? passThrough
    : createRateLimiter({ windowMs: 60_000, maxRequests: 20 });

  app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    next();
  });

  app.use(
    cors((req, callback) => {
      const origin = req.header("Origin");
      const fwdHost = String(req.header("x-forwarded-host") || "").split(",")[0].trim();
      const reqHost = fwdHost || req.header("Host");
      const sameHostVercel =
        process.env.VERCEL === "1" &&
        reqHost &&
        origin === `https://${reqHost}`;
      if (!origin || ALLOWED_ORIGINS.has(origin) || sameHostVercel) {
        return callback(null, { origin: true });
      }
      return callback(new Error("Origin not allowed by CORS"));
    })
  );

  app.use(express.json({ limit: "16kb" }));

  app.get("/api/health", async (req, res) => {
    const probeRemote = req.query?.probe === "1";
    const persistence = await store.checkPersistenceHealth({ probeRemote });
    const degraded = process.env.VERCEL === "1" && !persistence.remoteHealthy;
    res.status(degraded ? 503 : 200).json({
      ok: !degraded,
      maxQuestions: MAX_QUESTIONS,
      providers: getProviderAvailability(),
      providerHealth: getProviderHealthStatus(),
      apiUsage: getApiUsageStats(),
      knowledgeEntities: knowledgeBase.getEntityCount(),
      knowledgePersistence: knowledgeSync ? knowledgeSync.getStatus() : { enabled: false },
      persistence,
    });
  });

  async function ensureKnowledgeSyncedSafely() {
    if (!knowledgeSync?.enabled) return;
    try {
      const changed = await knowledgeSync.ensureSynced();
      if (changed) {
        hybridEngine.refreshCalibrator();
      }
    } catch {
      // Non-fatal knowledge hydration failure
    }
  }

  async function syncRemoteSafely(fn) {
    try {
      await fn();
    } catch (error) {
      if (process.env.VERCEL === "1") {
        const err = new Error(
          "Persistent remote storage unavailable (check Turso configuration or token)."
        );
        err.statusCode = 503;
        throw err;
      }
      console.warn(
        "Remote Turso sync degraded to local SQLite:",
        sanitizeText(error?.message, 120)
      );
    }
  }

  async function resolveTurnForSession(session, req) {
    store.assertAiQuota(session);
    const includeDiag = isDevDiagnosticsAllowed(req, enableDiagnostics);

    let turn;
    if (typeof aiGenerateFn === "function") {
      turn = await aiGenerateFn({
        category: session.category,
        answers: session.answers,
        rejectedGuesses: session.rejectedGuesses,
        maxQuestions: session.maxQuestions,
        turnsSinceLastGuess: session.turnsSinceLastGuess,
        forceGuess: false,
      });
      if (session.answers.length >= session.maxQuestions && turn.type !== "guess") {
        turn = { type: "uncertain", reason: "safety_limit_uncertain", confidence: 0 };
      }
      if (turn?.didCallAi !== false) {
        session.aiCallsUsed += 1;
      }
    } else {
      await ensureKnowledgeSyncedSafely();
      turn = await hybridEngine.nextTurn(session);
      if (turn.engineState) {
        session.engineState = turn.engineState;
      }
      if (turn.didCallAi) {
        session.aiCallsUsed += 1;
      }
    }

    const diagField = includeDiag && turn.diagnostics ? { diagnostics: turn.diagnostics } : {};

    if (turn.type === "uncertain") {
      const questionsAsked = session.answers.length;
      const finalScore = calculateRoundScore({
        won: false,
        questionsAsked,
        wrongGuesses: session.wrongGuesses,
      });
      session.status = "uncertain";
      session.currentQuestion = null;
      session.currentAttribute = null;
      session.pendingGuess = null;
      session.finalScore = finalScore;
      store.saveSession(session);
      return {
        status: "uncertain",
        uncertain: true,
        won: false,
        reason: turn.reason || "uncertain_insufficient_evidence",
        topCandidate: turn.topCandidate || null,
        questionsAsked,
        maxQuestions: session.maxQuestions,
        wrongGuesses: session.wrongGuesses,
        score: finalScore,
        provider: turn.provider || "local:bayesian-v3",
        fallbackUsed: Boolean(turn.fallbackUsed),
        ...diagField,
      };
    }

    if (turn.type === "guess") {
      const media = await imageLookupFn(turn.wikipediaTitle, turn.guess);
      const pendingGuess = {
        type: "guess",
        guess: turn.guess,
        articleLabel: turn.articleLabel || turn.guess,
        summary: turn.summary || media.summary || null,
        imageUrl: media.imageUrl,
        wikiUrl: media.wikiUrl,
        reaction: "eureka",
        provider: turn.provider,
        fallbackUsed: Boolean(turn.fallbackUsed),
        ...diagField,
      };
      session.status = "awaiting_guess_confirm";
      session.currentQuestion = null;
      session.currentAttribute = null;
      session.pendingGuess = {
        ...pendingGuess,
        _internalConfidence: turn.confidence,
        _internalRawConfidence: turn.rawConfidence ?? turn.confidence,
        _internalIndependentClues: turn.independentSupportClusters || 0,
      };
      session.turnsSinceLastGuess = 0;
      store.saveSession(session);
      return pendingGuess;
    }

    session.status = "active";
    session.currentQuestion = turn.question;
    session.currentAttribute = turn.attribute || null;
    session.pendingGuess = null;
    store.saveSession(session);
    return {
      type: "question",
      question: turn.question,
      attribute: turn.attribute || null,
      reaction: turn.reaction,
      provider: turn.provider,
      fallbackUsed: Boolean(turn.fallbackUsed),
      ...diagField,
    };
  }

  app.post("/api/game/start", startLimiter, async (req, res) => {
    const rawCategory = sanitizeText(req.body?.category || "anything", 32).toLowerCase();
    if (req.body?.category !== undefined && !VALID_CATEGORIES.has(rawCategory)) {
      return res.status(400).json({ error: "Invalid category." });
    }

    const requestedMax =
      req.body?.maxQuestions !== undefined ? Number(req.body.maxQuestions) : MAX_QUESTIONS;
    if (
      req.body?.maxQuestions !== undefined &&
      (!Number.isFinite(requestedMax) || requestedMax < 5 || requestedMax > 100)
    ) {
      return res.status(400).json({ error: "Invalid maxQuestions limit (5-100)." });
    }

    const { sessionId, sessionToken, session } = store.createSession({
      category: rawCategory,
      maxQuestions: requestedMax,
    });

    store.acquireLock(sessionId);
    try {
      const turn = await resolveTurnForSession(session, req);
      await syncRemoteSafely(() => store.pushSessionToRemote(sessionId));
      return res.status(201).json({
        sessionId,
        sessionToken,
        category: session.category,
        maxQuestions: session.maxQuestions,
        questionNumber: 1,
        questionsAsked: 0,
        ...turn,
      });
    } catch (error) {
      console.error("Game start error:", sanitizeText(error?.message, 160));
      return res.status(error?.statusCode || 502).json({
        error:
          error?.statusCode === 503
            ? error.message
            : "Zeeckoo couldn't start the round. Please retry.",
      });
    } finally {
      store.releaseLock(sessionId);
    }
  });

  app.post("/api/game/answer", turnLimiter, async (req, res) => {
    const { sessionId, sessionToken, answer } = req.body || {};
    const cleanAnswer = sanitizeText(answer, 32);

    if (!VALID_ANSWERS.has(cleanAnswer)) {
      return res.status(400).json({ error: "Invalid answer option." });
    }

    let session;
    try {
      await syncRemoteSafely(() => store.syncSessionFromRemote(sessionId));
      session = store.getAuthorizedSession(sessionId, sessionToken);
    } catch (error) {
      return res.status(error?.statusCode || 401).json({ error: error.message });
    }

    if (session.status !== "active" || !session.currentQuestion) {
      return res.status(400).json({
        error: "Session is not currently awaiting a question answer.",
      });
    }

    try {
      store.acquireLock(sessionId);
    } catch (error) {
      return res.status(error?.statusCode || 409).json({ error: error.message });
    }
    try {
      session.undoStack.push({
        status: session.status,
        answers: session.answers,
        rejectedGuesses: session.rejectedGuesses,
        engineState: session.engineState,
        currentQuestion: session.currentQuestion,
        currentAttribute: session.currentAttribute,
        pendingGuess: session.pendingGuess,
        wrongGuesses: session.wrongGuesses,
        turnsSinceLastGuess: session.turnsSinceLastGuess,
      });

      session.answers = [
        ...session.answers,
        {
          question: session.currentQuestion,
          ...(session.currentAttribute ? { attribute: session.currentAttribute } : {}),
          answer: cleanAnswer,
        },
      ];
      session.turnsSinceLastGuess += 1;

      const turn = await resolveTurnForSession(session, req);
      await syncRemoteSafely(() => store.pushSessionToRemote(sessionId));
      return res.json({
        questionNumber: Math.min(session.answers.length + 1, session.maxQuestions),
        questionsAsked: session.answers.length,
        maxQuestions: session.maxQuestions,
        wrongGuesses: session.wrongGuesses,
        ...turn,
      });
    } catch (error) {
      const prev = session.undoStack.pop();
      if (prev) {
        session.answers = prev.answers;
        session.turnsSinceLastGuess = prev.turnsSinceLastGuess;
        session.currentQuestion = prev.currentQuestion;
        session.currentAttribute = prev.currentAttribute;
        session.engineState = prev.engineState;
        store.saveSession(session);
      }
      console.error("Game answer error:", sanitizeText(error?.message, 160));
      return res.status(error?.statusCode || 502).json({
        error:
          error?.statusCode === 503
            ? error.message
            : "Zeeckoo couldn't process that answer right now. Please retry.",
      });
    } finally {
      store.releaseLock(sessionId);
    }
  });

  app.post("/api/game/undo", async (req, res) => {
    const { sessionId, sessionToken } = req.body || {};
    let session;
    try {
      await syncRemoteSafely(() => store.syncSessionFromRemote(sessionId));
      session = store.getAuthorizedSession(sessionId, sessionToken);
    } catch (error) {
      return res.status(error?.statusCode || 401).json({ error: error.message });
    }

    if (store.inFlightSessions.has(sessionId)) {
      return res.status(409).json({ error: "Turn in progress." });
    }

    if (
      session.status === "won" ||
      session.status === "lost" ||
      session.status === "uncertain"
    ) {
      return res.status(400).json({ error: "Cannot undo after round completion." });
    }

    if (session.undoStack.length === 0) {
      return res.status(400).json({ error: "Nothing to undo." });
    }

    const prev = session.undoStack.pop();
    session.status = prev.status;
    session.answers = prev.answers;
    session.rejectedGuesses = prev.rejectedGuesses;
    session.engineState = prev.engineState || {};
    session.currentQuestion = prev.currentQuestion;
    session.currentAttribute = prev.currentAttribute || null;
    session.pendingGuess = prev.pendingGuess;
    session.wrongGuesses = prev.wrongGuesses;
    session.turnsSinceLastGuess = prev.turnsSinceLastGuess;
    store.saveSession(session);
    try {
      await syncRemoteSafely(() => store.pushSessionToRemote(sessionId));
    } catch (error) {
      return res.status(error?.statusCode || 503).json({ error: error.message });
    }

    return res.json({
      type: "question",
      question: session.currentQuestion,
      attribute: session.currentAttribute,
      questionsAsked: session.answers.length,
      questionNumber: Math.min(session.answers.length + 1, session.maxQuestions),
      maxQuestions: session.maxQuestions,
      wrongGuesses: session.wrongGuesses,
      canUndo: session.undoStack.length > 0,
    });
  });

  app.post("/api/game/guess", turnLimiter, async (req, res) => {
    const { sessionId, sessionToken, confirmed } = req.body || {};
    if (typeof confirmed !== "boolean") {
      return res.status(400).json({ error: "confirmed must be boolean." });
    }

    let session;
    try {
      await syncRemoteSafely(() => store.syncSessionFromRemote(sessionId));
      session = store.getAuthorizedSession(sessionId, sessionToken);
    } catch (error) {
      return res.status(error?.statusCode || 401).json({ error: error.message });
    }

    if (session.status !== "awaiting_guess_confirm" || !session.pendingGuess) {
      return res.status(400).json({
        error: "Session is not awaiting guess confirmation.",
      });
    }

    try {
      store.acquireLock(sessionId);
    } catch (error) {
      return res.status(error?.statusCode || 409).json({ error: error.message });
    }
    try {
      if (confirmed) {
        const questionsAsked = Math.max(session.answers.length, 1);
        const finalScore = calculateRoundScore({
          won: true,
          questionsAsked,
          wrongGuesses: session.wrongGuesses,
        });
        session.status = "won";
        session.finalScore = finalScore;
        store.saveSession(session);
        await syncRemoteSafely(() => store.pushSessionToRemote(sessionId));

        if (!aiGenerateFn) {
          await ensureKnowledgeSyncedSafely();
          hybridEngine.recordGuessOutcome({
            session,
            guess: session.pendingGuess.guess,
            predictedConfidence: session.pendingGuess._internalConfidence,
            rawConfidence: session.pendingGuess._internalRawConfidence,
            independentClues: session.pendingGuess._internalIndependentClues,
            correct: true,
          });
          await hybridEngine
            .recordRevealedOutcome({
              session,
              revealedAnswer: session.pendingGuess.guess,
              won: true,
            })
            .catch(() => {});
        }

        const {
          _internalConfidence,
          _internalRawConfidence,
          _internalIndependentClues,
          ...publicGuess
        } = session.pendingGuess;

        return res.json({
          status: "won",
          won: true,
          questionsAsked,
          maxQuestions: session.maxQuestions,
          wrongGuesses: session.wrongGuesses,
          score: finalScore,
          guess: publicGuess,
        });
      }

      if (!aiGenerateFn) {
        hybridEngine.recordGuessOutcome({
          session,
          guess: session.pendingGuess.guess,
          predictedConfidence: session.pendingGuess._internalConfidence,
          rawConfidence: session.pendingGuess._internalRawConfidence,
          independentClues: session.pendingGuess._internalIndependentClues,
          correct: false,
        });
      }

      const rejectedName =
        session.pendingGuess.guess || session.pendingGuess.articleLabel;
      if (rejectedName && !session.rejectedGuesses.includes(rejectedName)) {
        session.rejectedGuesses.push(rejectedName);
      }

      const engineState = session.engineState || {};
      const existingRej = Array.isArray(engineState.rejectedRecords)
        ? engineState.rejectedRecords
        : [];
      const discovered = Array.isArray(engineState.discoveredEntities)
        ? engineState.discoveredEntities
        : [];
      const matchingEnt =
        discovered.find(
          (e) => e.label?.toLowerCase() === String(rejectedName || "").toLowerCase()
        ) ||
        knowledgeBase.searchAlias(rejectedName, 1)[0] ||
        null;

      session.engineState = {
        ...engineState,
        rejectedRecords: [
          ...existingRej,
          {
            label: rejectedName,
            atQuestion: session.answers.length,
            entity: matchingEnt,
          },
        ],
      };

      session.wrongGuesses += 1;
      session.turnsSinceLastGuess = 0;

      if (session.answers.length >= session.maxQuestions) {
        const questionsAsked = session.answers.length;
        const finalScore = calculateRoundScore({
          won: false,
          questionsAsked,
          wrongGuesses: session.wrongGuesses,
        });
        session.status = "uncertain";
        session.finalScore = finalScore;
        session.pendingGuess = null;
        store.saveSession(session);

        return res.json({
          status: "uncertain",
          uncertain: true,
          won: false,
          reason: "safety_limit_uncertain",
          questionsAsked,
          maxQuestions: session.maxQuestions,
          wrongGuesses: session.wrongGuesses,
          score: finalScore,
        });
      }

      const turn = await resolveTurnForSession(session, req);
      await syncRemoteSafely(() => store.pushSessionToRemote(sessionId));
      return res.json({
        status: session.status,
        questionNumber: Math.min(session.answers.length + 1, session.maxQuestions),
        questionsAsked: session.answers.length,
        maxQuestions: session.maxQuestions,
        wrongGuesses: session.wrongGuesses,
        ...turn,
      });
    } catch (error) {
      console.error("Guess confirmation error:", sanitizeText(error?.message, 160));
      return res.status(error?.statusCode || 502).json({
        error:
          error?.statusCode === 503
            ? error.message
            : "Zeeckoo couldn't continue after that guess. Please retry.",
      });
    } finally {
      store.releaseLock(sessionId);
    }
  });

  app.post("/api/game/reveal", async (req, res) => {
    const { sessionId, sessionToken, revealedAnswer } = req.body || {};
    const cleanReveal = sanitizeText(revealedAnswer, 80);
    if (!cleanReveal) {
      return res.status(400).json({ error: "Please enter what you were thinking of." });
    }

    let session;
    try {
      await syncRemoteSafely(() => store.syncSessionFromRemote(sessionId));
      session = store.getAuthorizedSession(sessionId, sessionToken);
    } catch (error) {
      return res.status(error?.statusCode || 401).json({ error: error.message });
    }

    if (session.status !== "lost" && session.status !== "uncertain") {
      return res
        .status(400)
        .json({ error: "Reveal is only allowed after Zeeckoo finishes uncertain or stumped." });
    }

    session.revealedAnswer = cleanReveal;
    store.saveSession(session);
    try {
      await syncRemoteSafely(() => store.pushSessionToRemote(sessionId));
    } catch (error) {
      return res.status(error?.statusCode || 503).json({ error: error.message });
    }

    let learning = null;
    try {
      await ensureKnowledgeSyncedSafely();
      learning = await hybridEngine.recordRevealedOutcome({
        session,
        revealedAnswer: cleanReveal,
        won: false,
      });
    } catch {
      learning = null;
    }

    return res.json({
      revealedAnswer: cleanReveal,
      provisionalRecorded: Boolean(learning),
      ...(isDevDiagnosticsAllowed(req, enableDiagnostics) && learning ? { learning } : {}),
    });
  });

  app.get("/api/leaderboard", async (_req, res) => {
    try {
      await syncRemoteSafely(() => store.syncLeaderboardFromRemote());
      res.json(store.getLeaderboard(20));
    } catch (error) {
      console.error("Leaderboard read error:", sanitizeText(error?.message, 160));
      res
        .status(error?.statusCode || 500)
        .json({ error: error?.statusCode === 503 ? error.message : "Unable to load leaderboard right now." });
    }
  });

  app.post("/api/leaderboard", leaderboardWriteLimiter, async (req, res) => {
    const { sessionId, sessionToken, playerName } = req.body || {};
    try {
      await syncRemoteSafely(() => store.syncSessionFromRemote(sessionId));
      const entry = store.recordLeaderboardFromSession({
        sessionId,
        sessionToken,
        playerName,
      });
      const updatedSession = store.getAuthorizedSession(sessionId, sessionToken);
      await syncRemoteSafely(() => store.pushResultToRemote(entry, updatedSession));
      const leaderboard = store.getLeaderboard(20);
      return res.status(201).json({ entry, leaderboard });
    } catch (error) {
      return res
        .status(error?.statusCode || 400)
        .json({ error: error?.message || "Unable to save score." });
    }
  });

  app.use((err, _req, res, _next) => {
    const status = err?.statusCode || err?.status || 400;
    const message =
      err?.message === "Origin not allowed by CORS"
        ? "Origin not allowed"
        : status >= 500
          ? "Internal server error"
          : err?.statusCode
            ? err.message
            : "Invalid request";
    res.status(status).json({ error: message });
  });

  const distDir = path.resolve("dist");
  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get("/{*path}", (req, res, next) => {
      if (req.path.startsWith("/api")) return next();
      return res.sendFile(path.join(distDir, "index.html"));
    });
  }

  return { app, store, knowledgeBase, hybridEngine, knowledgeSync };
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) ===
    path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));

if (isMain) {
  const PORT = Number(process.env.PORT) || 3001;
  const { app, store, knowledgeBase } = createMindPeekApp();

  const server = app.listen(PORT, (err) => {
    if (err) return;
    console.log(`MindPeek server running on http://localhost:${PORT}`);
  });

  server.on("error", (err) => {
    if (err?.code === "EADDRINUSE") {
      console.error(`Port ${PORT} is already in use. Set PORT in .env to run on another port.`);
    } else {
      console.error("MindPeek server error:", err?.message || err);
    }
    process.exit(1);
  });

  process.on("SIGINT", () => {
    store.close();
    knowledgeBase.close();
    server.close(() => process.exit(0));
  });
}
