import { seedKnowledgeBase } from "./knowledge/seedData.js";
import { installCatalog } from "./knowledge/catalog.js";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import express from "express";
import cors from "cors";
import dotenv from "dotenv";

import { buildQuestionHistoryEntry, resolveCanonicalQuestion } from "./engine/questionRegistry.js";
import { ExternalKnowledgeRetriever } from "./knowledge/externalRetriever.js";
import { KnowledgeBase } from "./knowledge/importer.js";
import { installReviewedProfiles } from "./knowledge/reviewedProfiles.js";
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
import { MindPeekIntelligence } from "./intelligence/index.js";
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
  enableWikimediaDiscovery,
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
    knowledgeDatabasePath ?? (databasePath === ":memory:" || process.env.VERCEL === "1" ||
      process.env.AWS_LAMBDA_FUNCTION_NAME ? ":memory:" : path.resolve("server/data/knowledge.db"));
  const knowledgeBase = new KnowledgeBase(resolvedKbPath);
  if (databasePath !== ":memory:" || resolvedKbPath !== ":memory:") installReviewedProfiles(knowledgeBase);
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
  const hybridEngine = new MindPeekIntelligence({
    knowledgeBase,
    knowledgeSync,
    externalRetriever,
    proposeFn,
    enableWikimediaDiscovery,
    callGeminiFn,
    callGroqFn,
  });

  if (databasePath == null && knowledgeDatabasePath == null) {
    seedKnowledgeBase(knowledgeBase, { fillMissing: true });
    installCatalog(knowledgeBase);
  }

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
      const sameHostOrigin =
        reqHost &&
        (origin === `https://${reqHost}` ||
          (process.env.VERCEL !== "1" && origin === `http://${reqHost}`));
      if (!origin || ALLOWED_ORIGINS.has(origin) || sameHostOrigin) {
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

  function buildPublicSessionState(session, includeDiag = false) {
    const publicGuess = session.pendingGuess
      ? (() => {
          const {
            _internalConfidence,
            _internalRawConfidence,
            _internalIndependentClues,
            ...rest
          } = session.pendingGuess;
          return rest;
        })()
      : null;

    const base = {
      sessionId: session.sessionId,
      category: session.category,
      maxQuestions: session.maxQuestions,
      revision: Number(session.revision || 1),
      turnId: session.activeTurnId || null,
      questionId: session.activeQuestionId || null,
      status: session.status,
      questionsAsked: Array.isArray(session.answers) ? session.answers.length : 0,
      questionNumber: Math.min(
        (Array.isArray(session.answers) ? session.answers.length : 0) + 1,
        session.maxQuestions
      ),
      wrongGuesses: Number(session.wrongGuesses || 0),
      canUndo:
        session.status !== "won" &&
        session.status !== "lost" &&
        session.status !== "uncertain" &&
        Array.isArray(session.undoStack) &&
        session.undoStack.length > 0,
      score: session.finalScore ?? null,
      revealedAnswer: session.revealedAnswer || null,
      scoreSubmitted: Boolean(session.scoreSubmitted),
    };

    if (session.status === "won") {
      return {
        ...base,
        won: true,
        guess: publicGuess,
      };
    }

    if (session.status === "lost" || session.status === "uncertain") {
      return {
        ...base,
        won: false,
        uncertain: session.status === "uncertain",
      };
    }

    if (session.status === "awaiting_guess_confirm" && publicGuess) {
      return {
        ...base,
        type: "guess",
        ...publicGuess,
      };
    }

    const qMeta = session.currentQuestion
      ? resolveCanonicalQuestion(session.currentQuestion, session.currentAttribute, session.category)
      : null;

    return {
      ...base,
      type: "question",
      question: session.currentQuestion,
      attribute: session.currentAttribute || null,
      canonicalPredicate: qMeta?.semanticPredicate || null,
      relationship: qMeta?.relationship || null,
      ...(includeDiag && session.engineState?.lastDiagnostics
        ? { diagnostics: session.engineState.lastDiagnostics }
        : {}),
    };
  }

  async function resolveTurnForSession(session, req, { persistLocal = false } = {}) {
    if (typeof aiGenerateFn === "function") store.assertAiQuota(session);
    const includeDiag = isDevDiagnosticsAllowed(req, enableDiagnostics);

    let turn;
    if (typeof aiGenerateFn === "function") {
      turn = await aiGenerateFn({
        category: session.category,
        answers: session.answers,
        questionHistory: session.questionHistory,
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
    if (turn.diagnostics) {
      session.engineState = {
        ...(session.engineState || {}),
        lastDiagnostics: turn.diagnostics,
      };
    }

    const nextTurnId = crypto.randomUUID();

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
      session.activeTurnId = nextTurnId;
      session.activeQuestionId = null;
      session.pendingGuess = null;
      session.finalScore = finalScore;
      if (persistLocal) store.saveSession(session);
      return {
        status: "uncertain",
        uncertain: true,
        won: false,
        turnId: nextTurnId,
        questionId: null,
        reason: turn.reason || "uncertain_insufficient_evidence",
        topCandidate: turn.topCandidate || null,
        questionsAsked,
        maxQuestions: session.maxQuestions,
        wrongGuesses: session.wrongGuesses,
        score: finalScore,
        provider: turn.provider || "local:mindpeek-v4",
        fallbackUsed: Boolean(turn.fallbackUsed),
        ...diagField,
      };
    }

    if (turn.type === "guess") {
      // A missing thumbnail must never lose a completed reasoning turn.
      let media;
      try {
        media = await imageLookupFn(turn.wikipediaTitle, turn.guess) ?? {};
      } catch {
        media = {};
      }
      const pendingGuess = {
        type: "guess",
        turnId: nextTurnId,
        questionId: null,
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
      session.activeTurnId = nextTurnId;
      session.activeQuestionId = null;
      session.pendingGuess = {
        ...pendingGuess,
        _internalConfidence: turn.confidence,
        _internalRawConfidence: turn.rawConfidence ?? turn.confidence,
        _internalIndependentClues: turn.independentSupportClusters || 0,
      };
      session.turnsSinceLastGuess = 0;
      if (persistLocal) store.saveSession(session);
      return pendingGuess;
    }

    const canon = resolveCanonicalQuestion(turn.question, turn.attribute || null, session.category);
    const activeQuestionId = turn.questionId || canon.canonicalId;

    session.status = "active";
    session.currentQuestion = turn.question;
    session.currentAttribute = turn.attribute || canon.attributeKey || null;
    session.activeTurnId = nextTurnId;
    session.activeQuestionId = activeQuestionId;
    session.pendingGuess = null;
    if (persistLocal) store.saveSession(session);
    return {
      type: "question",
      turnId: nextTurnId,
      questionId: activeQuestionId,
      canonicalPredicate: turn.canonicalPredicate || canon.semanticPredicate,
      relationship: turn.relationship || canon.relationship,
      question: turn.question,
      attribute: session.currentAttribute,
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
      const turn = await resolveTurnForSession(session, req, { persistLocal: true });
      const payload = {
        sessionId,
        sessionToken,
        category: session.category,
        maxQuestions: session.maxQuestions,
        revision: Number(session.revision || 1),
        questionNumber: 1,
        questionsAsked: 0,
        wrongGuesses: 0,
        canUndo: false,
        ...turn,
      };
      const reqId = sanitizeText(req.body?.requestId || "", 80) || null;
      if (reqId) {
        session.requestLog = [{ requestId: reqId, revision: 1, turnId: turn.turnId, response: payload, at: new Date().toISOString() }];
        store.saveSession(session);
      }
      await syncRemoteSafely(() => store.pushSessionToRemote(sessionId));
      return res.status(201).json(payload);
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

  app.post("/api/game/resume", async (req, res) => {
    const { sessionId, sessionToken } = req.body || {};
    try {
      await syncRemoteSafely(() => store.syncSessionFromRemote(sessionId));
      const session = store.getAuthorizedSession(sessionId, sessionToken);
      const includeDiag = isDevDiagnosticsAllowed(req, enableDiagnostics);
      return res.json(buildPublicSessionState(session, includeDiag));
    } catch (error) {
      return res.status(error?.statusCode || 401).json({ error: error.message });
    }
  });

  app.post("/api/game/answer", turnLimiter, async (req, res) => {
    const {
      sessionId,
      sessionToken,
      answer,
      turnId = undefined,
      questionId = undefined,
      revision = undefined,
      requestId = undefined,
    } = req.body || {};
    const cleanAnswer = sanitizeText(answer, 32);
    const cleanRequestId = requestId ? sanitizeText(requestId, 80) : null;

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

    const idempotent = store.findIdempotentResponse(session, cleanRequestId);
    if (idempotent) {
      return res.json(idempotent);
    }

    const includeDiag = isDevDiagnosticsAllowed(req, enableDiagnostics);

    if (revision !== undefined && Number(revision) !== Number(session.revision)) {
      return res.status(409).json({
        error: "Session updated by another turn. Resynced to current question.",
        code: "stale_session_revision",
        currentState: buildPublicSessionState(session, includeDiag),
      });
    }

    if (turnId !== undefined && session.activeTurnId && turnId !== session.activeTurnId) {
      return res.status(409).json({
        error: "Outdated question turn. Please answer the current question.",
        code: "stale_question_turn",
        currentState: buildPublicSessionState(session, includeDiag),
      });
    }

    if (
      questionId !== undefined &&
      session.activeQuestionId &&
      questionId !== session.activeQuestionId
    ) {
      return res.status(409).json({
        error: "Question does not match active turn.",
        code: "stale_question_id",
        currentState: buildPublicSessionState(session, includeDiag),
      });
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
      const expectedRevision = Number(session.revision || 1);
      const working = store.cloneSession(session);

      working.undoStack.push({
        status: session.status,
        revision: expectedRevision,
        activeTurnId: session.activeTurnId,
        activeQuestionId: session.activeQuestionId,
        answers: structuredClone(session.answers),
        questionHistory: structuredClone(session.questionHistory || []),
        rejectedGuesses: [...(session.rejectedGuesses || [])],
        engineState: structuredClone(session.engineState || {}),
        currentQuestion: session.currentQuestion,
        currentAttribute: session.currentAttribute,
        pendingGuess: structuredClone(session.pendingGuess),
        wrongGuesses: session.wrongGuesses,
        turnsSinceLastGuess: session.turnsSinceLastGuess,
      });

      const canon = resolveCanonicalQuestion(
        working.currentQuestion,
        working.currentAttribute,
        working.category
      );
      const attrKey = canon.canonicalId === "anime_character"
        ? canon.attributeKey
        : working.currentAttribute || canon.attributeKey;

      working.answers = [
        ...working.answers,
        {
          question: working.currentQuestion,
          questionId: canon.canonicalId,
          canonicalPredicate: canon.semanticPredicate,
          relationship: canon.relationship,
          ...(attrKey ? { attribute: attrKey } : {}),
          informationGain: working.engineState?.lastQuestionInfoGain ?? 0,
          answer: cleanAnswer,
        },
      ];

      working.questionHistory = [
        ...(working.questionHistory || []),
        buildQuestionHistoryEntry({
          turnNumber: working.answers.length,
          turnId: working.activeTurnId,
          question: working.currentQuestion,
          attribute: attrKey,
          answer: cleanAnswer,
          category: working.category,
          source: working.engineState?.lastQuestionSource || "engine",
        }),
      ];

      working.turnsSinceLastGuess += 1;

      const turn = await resolveTurnForSession(working, req, { persistLocal: false });
      const nextRevision = expectedRevision + 1;
      const responsePayload = {
        questionNumber: Math.min(working.answers.length + 1, working.maxQuestions),
        questionsAsked: working.answers.length,
        maxQuestions: working.maxQuestions,
        wrongGuesses: working.wrongGuesses,
        revision: nextRevision,
        canUndo: working.status !== "uncertain" && working.status !== "lost" && working.undoStack.length > 0,
        ...turn,
      };

      const commit = await store.commitSessionRevision(working, expectedRevision, {
        requestId: cleanRequestId,
        responsePayload,
      });
      if (commit.idempotentHit) {
        return res.json(commit.response);
      }
      return res.json(responsePayload);
    } catch (error) {
      if (error?.statusCode === 409) {
        return res.status(409).json({
          error: error.message,
          code: error.code || "stale_session_revision",
          ...(error.latestSession
            ? { currentState: buildPublicSessionState(error.latestSession, includeDiag) }
            : {}),
        });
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
    const { sessionId, sessionToken, revision = undefined, requestId = undefined } = req.body || {};
    const cleanRequestId = requestId ? sanitizeText(requestId, 80) : null;
    let session;
    try {
      await syncRemoteSafely(() => store.syncSessionFromRemote(sessionId));
      session = store.getAuthorizedSession(sessionId, sessionToken);
    } catch (error) {
      return res.status(error?.statusCode || 401).json({ error: error.message });
    }

    const idempotent = store.findIdempotentResponse(session, cleanRequestId);
    if (idempotent) {
      return res.json(idempotent);
    }

    if (store.inFlightSessions.has(sessionId)) {
      return res.status(409).json({ error: "Turn in progress." });
    }

    const includeDiag = isDevDiagnosticsAllowed(req, enableDiagnostics);
    if (revision !== undefined && Number(revision) !== Number(session.revision)) {
      return res.status(409).json({
        error: "Session updated before undo. Synced to current state.",
        code: "stale_session_revision",
        currentState: buildPublicSessionState(session, includeDiag),
      });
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

    try {
      store.acquireLock(sessionId);
    } catch (error) {
      return res.status(error?.statusCode || 409).json({ error: error.message });
    }

    try {
      const expectedRevision = Number(session.revision || 1);
      const working = store.cloneSession(session);
      const prev = working.undoStack.pop();
      working.status = prev.status;
      working.answers = prev.answers || [];
      working.questionHistory = Array.isArray(prev.questionHistory)
        ? prev.questionHistory
        : (prev.answers || []).map((a, idx) =>
            buildQuestionHistoryEntry({
              turnNumber: idx + 1,
              question: a.question,
              attribute: a.attribute || a.questionId,
              answer: a.answer,
              category: working.category,
            })
          );
      working.rejectedGuesses = prev.rejectedGuesses || [];
      working.engineState = prev.engineState || {};
      working.currentQuestion = prev.currentQuestion;
      working.currentAttribute = prev.currentAttribute || null;
      // Assign a brand new unique turnId so pre-undo duplicate retries can never collide
      const freshTurnId = crypto.randomUUID();
      const restoredCanon = resolveCanonicalQuestion(
        working.currentQuestion || "",
        working.currentAttribute,
        working.category
      );
      working.activeTurnId = freshTurnId;
      working.activeQuestionId = restoredCanon.canonicalId || working.currentAttribute || null;
      working.pendingGuess = prev.pendingGuess || null;
      working.wrongGuesses = Number(prev.wrongGuesses || 0);
      working.turnsSinceLastGuess = Number(prev.turnsSinceLastGuess || 0);

      const responsePayload = {
        type: "question",
        turnId: freshTurnId,
        questionId: working.activeQuestionId,
        canonicalPredicate: restoredCanon.semanticPredicate,
        relationship: restoredCanon.relationship,
        revision: expectedRevision + 1,
        question: working.currentQuestion,
        attribute: working.currentAttribute,
        questionsAsked: working.answers.length,
        questionNumber: Math.min(working.answers.length + 1, working.maxQuestions),
        maxQuestions: working.maxQuestions,
        wrongGuesses: working.wrongGuesses,
        canUndo: working.undoStack.length > 0,
        ...(includeDiag && working.engineState?.lastDiagnostics
          ? { diagnostics: working.engineState.lastDiagnostics }
          : {}),
      };

      const commit = await store.commitSessionRevision(working, expectedRevision, {
        requestId: cleanRequestId,
        responsePayload,
      });
      if (commit.idempotentHit) {
        return res.json(commit.response);
      }
      return res.json(responsePayload);
    } catch (error) {
      if (error?.statusCode === 409) {
        return res.status(409).json({
          error: error.message,
          code: error.code || "stale_session_revision",
          ...(error.latestSession
            ? { currentState: buildPublicSessionState(error.latestSession, includeDiag) }
            : {}),
        });
      }
      return res.status(error?.statusCode || 503).json({ error: error.message });
    } finally {
      store.releaseLock(sessionId);
    }
  });

  app.post("/api/game/guess", turnLimiter, async (req, res) => {
    const {
      sessionId,
      sessionToken,
      confirmed,
      turnId = undefined,
      revision = undefined,
      requestId = undefined,
    } = req.body || {};
    const cleanRequestId = requestId ? sanitizeText(requestId, 80) : null;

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

    const idempotent = store.findIdempotentResponse(session, cleanRequestId);
    if (idempotent) {
      return res.json(idempotent);
    }

    const includeDiag = isDevDiagnosticsAllowed(req, enableDiagnostics);
    if (revision !== undefined && Number(revision) !== Number(session.revision)) {
      return res.status(409).json({
        error: "Session state changed before guess confirmation.",
        code: "stale_session_revision",
        currentState: buildPublicSessionState(session, includeDiag),
      });
    }
    if (turnId !== undefined && session.activeTurnId && turnId !== session.activeTurnId) {
      return res.status(409).json({
        error: "Outdated guess turn.",
        code: "stale_guess_turn",
        currentState: buildPublicSessionState(session, includeDiag),
      });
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
      const expectedRevision = Number(session.revision || 1);
      const working = store.cloneSession(session);

      if (confirmed) {
        const questionsAsked = Math.max(working.answers.length, 1);
        const finalScore = calculateRoundScore({
          won: true,
          questionsAsked,
          wrongGuesses: working.wrongGuesses,
        });
        working.status = "won";
        working.finalScore = finalScore;
        working.activeTurnId = null;
        working.activeQuestionId = null;

        const {
          _internalConfidence,
          _internalRawConfidence,
          _internalIndependentClues,
          ...publicGuess
        } = working.pendingGuess;

        const winResponse = {
          status: "won",
          won: true,
          revision: expectedRevision + 1,
          questionsAsked,
          maxQuestions: working.maxQuestions,
          wrongGuesses: working.wrongGuesses,
          score: finalScore,
          guess: publicGuess,
        };

        const commit = await store.commitSessionRevision(working, expectedRevision, {
          requestId: cleanRequestId,
          responsePayload: winResponse,
        });
        if (commit.idempotentHit) {
          return res.json(commit.response);
        }

        if (!aiGenerateFn) {
          await ensureKnowledgeSyncedSafely();
          hybridEngine.recordGuessOutcome({
            session: working,
            guess: working.pendingGuess.guess,
            predictedConfidence: _internalConfidence,
            rawConfidence: _internalRawConfidence,
            independentClues: _internalIndependentClues,
            correct: true,
          });
          await hybridEngine
            .recordRevealedOutcome({
              session: working,
              revealedAnswer: working.pendingGuess.guess,
              won: true,
            })
            .catch(() => {});
        }

        return res.json(winResponse);
      }

      const rejected = working.pendingGuess;
      const recordRejection = () => {
        if (!aiGenerateFn) hybridEngine.recordGuessOutcome({
          session: working,
          guess: rejected.guess,
          predictedConfidence: rejected._internalConfidence,
          rawConfidence: rejected._internalRawConfidence,
          independentClues: rejected._internalIndependentClues,
          correct: false,
        });
      };

      const rejectedName =
        working.pendingGuess.guess || working.pendingGuess.articleLabel;
      if (rejectedName && !working.rejectedGuesses.includes(rejectedName)) {
        working.rejectedGuesses.push(rejectedName);
      }

      const engineState = working.engineState || {};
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

      working.engineState = {
        ...engineState,
        rejectedRecords: [
          ...existingRej,
          {
            label: rejectedName,
            atQuestion: working.answers.length,
            entity: matchingEnt,
          },
        ],
      };

      working.wrongGuesses += 1;
      working.turnsSinceLastGuess = 0;

      if (working.answers.length >= working.maxQuestions) {
        const questionsAsked = working.answers.length;
        const finalScore = calculateRoundScore({
          won: false,
          questionsAsked,
          wrongGuesses: working.wrongGuesses,
        });
        working.status = "uncertain";
        working.finalScore = finalScore;
        working.pendingGuess = null;
        working.activeTurnId = null;
        working.activeQuestionId = null;

        const uncResponse = {
          status: "uncertain",
          uncertain: true,
          won: false,
          revision: expectedRevision + 1,
          reason: "safety_limit_uncertain",
          questionsAsked,
          maxQuestions: working.maxQuestions,
          wrongGuesses: working.wrongGuesses,
          score: finalScore,
        };
        const commit = await store.commitSessionRevision(working, expectedRevision, {
          requestId: cleanRequestId,
          responsePayload: uncResponse,
        });
        if (commit.idempotentHit) {
          return res.json(commit.response);
        }
        recordRejection();
        return res.json(uncResponse);
      }

      const turn = await resolveTurnForSession(working, req, { persistLocal: false });
      const continueResponse = {
        status: working.status,
        revision: expectedRevision + 1,
        questionNumber: Math.min(working.answers.length + 1, working.maxQuestions),
        questionsAsked: working.answers.length,
        maxQuestions: working.maxQuestions,
        wrongGuesses: working.wrongGuesses,
        canUndo: working.undoStack.length > 0,
        ...turn,
      };
      const commit = await store.commitSessionRevision(working, expectedRevision, {
        requestId: cleanRequestId,
        responsePayload: continueResponse,
      });
      if (commit.idempotentHit) {
        return res.json(commit.response);
      }
      recordRejection();
      return res.json(continueResponse);
    } catch (error) {
      if (error?.statusCode === 409) {
        return res.status(409).json({
          error: error.message,
          code: error.code || "stale_session_revision",
          ...(error.latestSession
            ? { currentState: buildPublicSessionState(error.latestSession, includeDiag) }
            : {}),
        });
      }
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
