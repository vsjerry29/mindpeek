import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { MAX_QUESTIONS, sanitizeText, VALID_CATEGORIES } from "./aiClient.js";
import { createTursoClientFromEnv } from "./tursoClient.js";

const SESSION_TTL_MS = 60 * 60 * 1000;
const LOCK_TTL_MS = 15 * 1000;
const MAX_AI_CALLS_PER_SESSION = 110;

function resolveDefaultDbPath() {
  if (process.env.VERCEL === "1" || process.env.AWS_LAMBDA_FUNCTION_NAME) {
    return ":memory:";
  }
  return path.resolve("server/data/leaderboard.db");
}

function hashToken(token) {
  return crypto.createHash("sha256").update(String(token)).digest("hex");
}

function timingSafeMatch(token, expectedHash) {
  if (!token || typeof token !== "string") return false;
  const actual = Buffer.from(hashToken(token), "hex");
  const expected = Buffer.from(String(expectedHash), "hex");
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

export function calculateRoundScore({ won, questionsAsked, wrongGuesses = 0 }) {
  const q = Math.min(Math.max(Number(questionsAsked) || 1, 1), MAX_QUESTIONS);
  const wrong = Math.min(Math.max(Number(wrongGuesses) || 0, 0), 20);

  if (won) {
    return Math.max(80, 600 - (q - 1) * 7 - wrong * 45);
  }
  return 180;
}

export class GameStore {
  constructor(databasePath = undefined, options = {}) {
    const resolvedPath = databasePath ?? resolveDefaultDbPath();
    if (resolvedPath !== ":memory:") {
      fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });
    }
    this.db = new DatabaseSync(resolvedPath);
    this.inFlightSessions = new Set();

    const shouldEnableRemote =
      options.tursoClient !== undefined
        ? Boolean(options.tursoClient)
        : !options.disableRemoteSync && databasePath !== ":memory:";

    this.turso = shouldEnableRemote
      ? options.tursoClient || createTursoClientFromEnv()
      : null;
    this.remoteReady = false;

    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;

      CREATE TABLE IF NOT EXISTS game_results (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id TEXT UNIQUE,
        player_name TEXT NOT NULL,
        player_key TEXT NOT NULL,
        category TEXT NOT NULL,
        target_guess TEXT,
        revealed_answer TEXT,
        won INTEGER NOT NULL,
        questions_asked INTEGER NOT NULL,
        wrong_guesses INTEGER NOT NULL DEFAULT 0,
        score INTEGER NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_game_results_player_key
      ON game_results (player_key);

      CREATE TABLE IF NOT EXISTS sessions (
        session_id TEXT PRIMARY KEY,
        token_hash TEXT NOT NULL,
        category TEXT NOT NULL,
        max_questions INTEGER NOT NULL,
        status TEXT NOT NULL,
        answers_json TEXT NOT NULL,
        rejected_guesses_json TEXT NOT NULL,
        undo_stack_json TEXT NOT NULL,
        engine_state_json TEXT NOT NULL DEFAULT '{}',
        current_question TEXT,
        current_attribute TEXT,
        pending_guess_json TEXT,
        wrong_guesses INTEGER NOT NULL DEFAULT 0,
        turns_since_last_guess INTEGER NOT NULL DEFAULT 0,
        ai_calls_used INTEGER NOT NULL DEFAULT 0,
        final_score INTEGER,
        revealed_answer TEXT,
        score_submitted INTEGER NOT NULL DEFAULT 0,
        locked_until TEXT,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL
      );
    `);

    const resultCols = this.db.prepare("PRAGMA table_info(game_results)").all();
    if (!resultCols.some((c) => c.name === "session_id")) {
      this.db.exec("ALTER TABLE game_results ADD COLUMN session_id TEXT");
      this.db.exec(
        "CREATE UNIQUE INDEX IF NOT EXISTS idx_game_results_session_id ON game_results (session_id)"
      );
    }

    const sessionCols = this.db.prepare("PRAGMA table_info(sessions)").all();
    if (!sessionCols.some((c) => c.name === "engine_state_json")) {
      this.db.exec("ALTER TABLE sessions ADD COLUMN engine_state_json TEXT NOT NULL DEFAULT '{}'");
    }
    if (!sessionCols.some((c) => c.name === "current_attribute")) {
      this.db.exec("ALTER TABLE sessions ADD COLUMN current_attribute TEXT");
    }
    if (!sessionCols.some((c) => c.name === "locked_until")) {
      this.db.exec("ALTER TABLE sessions ADD COLUMN locked_until TEXT");
    }

    this.prepareStatements();
  }

  prepareStatements() {
    this.insertSessionStmt = this.db.prepare(`
      INSERT OR REPLACE INTO sessions (
        session_id,
        token_hash,
        category,
        max_questions,
        status,
        answers_json,
        rejected_guesses_json,
        undo_stack_json,
        engine_state_json,
        current_question,
        current_attribute,
        pending_guess_json,
        wrong_guesses,
        turns_since_last_guess,
        ai_calls_used,
        final_score,
        revealed_answer,
        score_submitted,
        locked_until,
        created_at,
        expires_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    this.getSessionStmt = this.db.prepare(`
      SELECT * FROM sessions WHERE session_id = ?
    `);

    this.updateSessionStmt = this.db.prepare(`
      UPDATE sessions SET
        status = ?,
        answers_json = ?,
        rejected_guesses_json = ?,
        undo_stack_json = ?,
        engine_state_json = ?,
        current_question = ?,
        current_attribute = ?,
        pending_guess_json = ?,
        wrong_guesses = ?,
        turns_since_last_guess = ?,
        ai_calls_used = ?,
        final_score = ?,
        revealed_answer = ?,
        score_submitted = ?,
        locked_until = ?,
        expires_at = ?
      WHERE session_id = ?
    `);

    this.deleteExpiredStmt = this.db.prepare(`
      DELETE FROM sessions WHERE expires_at < ?
    `);

    this.insertResultStmt = this.db.prepare(`
      INSERT INTO game_results (
        session_id,
        player_name,
        player_key,
        category,
        target_guess,
        revealed_answer,
        won,
        questions_asked,
        wrong_guesses,
        score,
        created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    this.upsertResultRemoteSyncStmt = this.db.prepare(`
      INSERT OR REPLACE INTO game_results (
        id,
        session_id,
        player_name,
        player_key,
        category,
        target_guess,
        revealed_answer,
        won,
        questions_asked,
        wrong_guesses,
        score,
        created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    this.leaderboardStmt = this.db.prepare(`
      SELECT
        MAX(player_name) AS playerName,
        SUM(score) AS totalScore,
        COUNT(*) AS rounds,
        SUM(won) AS aiGuessedCount,
        SUM(CASE WHEN won = 0 THEN 1 ELSE 0 END) AS stumpedCount,
        MIN(CASE WHEN won = 1 THEN questions_asked ELSE NULL END) AS bestQuestions,
        MAX(created_at) AS lastPlayedAt
      FROM game_results
      GROUP BY player_key
      ORDER BY totalScore DESC, rounds DESC, bestQuestions ASC, lastPlayedAt DESC
      LIMIT ?
    `);

    this.recentStmt = this.db.prepare(`
      SELECT
        id,
        player_name AS playerName,
        category,
        target_guess AS targetGuess,
        revealed_answer AS revealedAnswer,
        won,
        questions_asked AS questionsAsked,
        score,
        created_at AS createdAt
      FROM game_results
      ORDER BY id DESC
      LIMIT ?
    `);

    this.totalsStmt = this.db.prepare(`
      SELECT COUNT(*) AS totalRounds FROM game_results
    `);
  }

  _recordRemoteOutcome(ok, error = null) {
    if (ok) {
      this.lastRemoteError = null;
      return;
    }
    const msg = String(error?.message || "Unknown Turso error").slice(0, 160);
    const isAuth = /401|403|unauthorized|jwt/i.test(msg);
    this.lastRemoteError = {
      code: isAuth ? "turso_auth_unauthorized" : "turso_remote_error",
      message: isAuth
        ? "Turso authentication failed (HTTP 401 / invalid JWT token)."
        : msg,
      at: new Date().toISOString(),
    };
  }

  getPersistenceStatus() {
    const serverless = process.env.VERCEL === "1";
    const remoteEnabled = Boolean(this.turso?.enabled);
    const remoteHealthy = remoteEnabled && !this.lastRemoteError && Boolean(this.remoteReady);
    return {
      runtime: serverless ? "vercel_serverless" : "local_node",
      localDatabaseMode: serverless ? "ephemeral_memory" : "sqlite_file",
      remoteConfigured: Boolean(this.turso?.endpoint || this.turso?.authToken || remoteEnabled),
      remoteEnabled,
      remoteReady: Boolean(this.remoteReady),
      remoteHealthy,
      remoteError: this.lastRemoteError || null,
      durableAcrossRestarts: serverless ? remoteHealthy : true,
    };
  }

  async checkPersistenceHealth({ probeRemote = false } = {}) {
    const base = this.getPersistenceStatus();
    if (!this.turso?.enabled) {
      return base;
    }
    if (probeRemote || (!this.remoteReady && !this.lastRemoteError)) {
      const check = await this.turso.checkHealth();
      if (check.healthy) {
        this._recordRemoteOutcome(true);
      } else {
        this._recordRemoteOutcome(false, new Error(`${check.errorCode}: ${check.message}`));
      }
      return {
        ...this.getPersistenceStatus(),
        remoteHealthy: check.healthy,
        lastProbe: {
          healthy: check.healthy,
          status: check.status || 0,
          errorCode: check.errorCode || null,
          message: check.message,
        },
      };
    }
    return base;
  }

  async initRemote() {
    if (!this.turso?.enabled) return false;
    if (this.remoteReady) return true;
    try {
      await this.turso.executeBatch([
      {
        sql: `CREATE TABLE IF NOT EXISTS game_results (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          session_id TEXT UNIQUE,
          player_name TEXT NOT NULL,
          player_key TEXT NOT NULL,
          category TEXT NOT NULL,
          target_guess TEXT,
          revealed_answer TEXT,
          won INTEGER NOT NULL,
          questions_asked INTEGER NOT NULL,
          wrong_guesses INTEGER NOT NULL DEFAULT 0,
          score INTEGER NOT NULL,
          created_at TEXT NOT NULL
        )`,
      },
      {
        sql: `CREATE TABLE IF NOT EXISTS sessions (
          session_id TEXT PRIMARY KEY,
          token_hash TEXT NOT NULL,
          category TEXT NOT NULL,
          max_questions INTEGER NOT NULL,
          status TEXT NOT NULL,
          answers_json TEXT NOT NULL,
          rejected_guesses_json TEXT NOT NULL,
          undo_stack_json TEXT NOT NULL,
          engine_state_json TEXT NOT NULL DEFAULT '{}',
          current_question TEXT,
          current_attribute TEXT,
          pending_guess_json TEXT,
          wrong_guesses INTEGER NOT NULL DEFAULT 0,
          turns_since_last_guess INTEGER NOT NULL DEFAULT 0,
          ai_calls_used INTEGER NOT NULL DEFAULT 0,
          final_score INTEGER,
          revealed_answer TEXT,
          score_submitted INTEGER NOT NULL DEFAULT 0,
          locked_until TEXT,
          created_at TEXT NOT NULL,
          expires_at TEXT NOT NULL
        )`,
      },
      ]);
      this.remoteReady = true;
      this._recordRemoteOutcome(true);
      return true;
    } catch (error) {
      this._recordRemoteOutcome(false, error);
      throw error;
    }
  }

  async syncSessionFromRemote(sessionId) {
    if (!this.turso?.enabled || !sessionId) return;
    try {
      await this.initRemote();
      const res = await this.turso.execute(
        "SELECT * FROM sessions WHERE session_id = ?",
        [sessionId]
      );
      this._recordRemoteOutcome(true);
      const row = res?.rows?.[0];
      if (!row) return;
      this.insertSessionStmt.run(
        row.session_id,
        row.token_hash,
        row.category,
        Number(row.max_questions),
        row.status,
        row.answers_json,
        row.rejected_guesses_json,
        row.undo_stack_json,
        row.engine_state_json || "{}",
        row.current_question || null,
        row.current_attribute || null,
        row.pending_guess_json || null,
        Number(row.wrong_guesses || 0),
        Number(row.turns_since_last_guess || 0),
        Number(row.ai_calls_used || 0),
        row.final_score !== null && row.final_score !== undefined ? Number(row.final_score) : null,
        row.revealed_answer || null,
        Number(row.score_submitted || 0),
        row.locked_until || null,
        row.created_at,
        row.expires_at
      );
    } catch (error) {
      this._recordRemoteOutcome(false, error);
      throw error;
    }
  }

  async pushSessionToRemote(sessionId) {
    if (!this.turso?.enabled || !sessionId) return;
    try {
      await this.initRemote();
      const row = this.getSessionStmt.get(sessionId);
      if (!row) return;
      await this.turso.execute(
        `INSERT OR REPLACE INTO sessions (
          session_id, token_hash, category, max_questions, status,
          answers_json, rejected_guesses_json, undo_stack_json, engine_state_json,
          current_question, current_attribute, pending_guess_json,
          wrong_guesses, turns_since_last_guess, ai_calls_used,
          final_score, revealed_answer, score_submitted, locked_until,
          created_at, expires_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          row.session_id,
          row.token_hash,
          row.category,
          Number(row.max_questions),
          row.status,
          row.answers_json,
          row.rejected_guesses_json,
          row.undo_stack_json,
          row.engine_state_json,
          row.current_question,
          row.current_attribute,
          row.pending_guess_json,
          Number(row.wrong_guesses),
          Number(row.turns_since_last_guess),
          Number(row.ai_calls_used),
          row.final_score,
          row.revealed_answer,
          Number(row.score_submitted),
          row.locked_until,
          row.created_at,
          row.expires_at,
        ]
      );
      this._recordRemoteOutcome(true);
    } catch (error) {
      this._recordRemoteOutcome(false, error);
      throw error;
    }
  }

  async syncLeaderboardFromRemote(limit = 200) {
    if (!this.turso?.enabled) return;
    try {
      await this.initRemote();
      const res = await this.turso.execute(
        "SELECT * FROM game_results ORDER BY id DESC LIMIT ?",
        [limit]
      );
      this._recordRemoteOutcome(true);
      for (const row of res?.rows || []) {
        this.upsertResultRemoteSyncStmt.run(
          Number(row.id),
          row.session_id,
          row.player_name,
          row.player_key,
          row.category,
          row.target_guess,
          row.revealed_answer,
          Number(row.won),
          Number(row.questions_asked),
          Number(row.wrong_guesses || 0),
          Number(row.score),
          row.created_at
        );
      }
    } catch (error) {
      this._recordRemoteOutcome(false, error);
      throw error;
    }
  }

  async pushResultToRemote(entry, session) {
    if (!this.turso?.enabled || !entry || !session) return;
    try {
      await this.initRemote();
      await this.turso.execute(
        `INSERT OR IGNORE INTO game_results (
          session_id, player_name, player_key, category, target_guess,
          revealed_answer, won, questions_asked, wrong_guesses, score, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          session.sessionId,
          entry.playerName,
          entry.playerName.toLowerCase(),
          session.category,
          entry.targetGuess,
          entry.revealedAnswer,
          entry.won ? 1 : 0,
          entry.questionsAsked,
          session.wrongGuesses,
          entry.score,
          entry.createdAt,
        ]
      );
      await this.pushSessionToRemote(session.sessionId);
      this._recordRemoteOutcome(true);
    } catch (error) {
      this._recordRemoteOutcome(false, error);
      throw error;
    }
  }

  cleanupExpired() {
    this.deleteExpiredStmt.run(new Date().toISOString());
  }

  createSession({ category = "anything", maxQuestions = MAX_QUESTIONS } = {}) {
    this.cleanupExpired();

    const cleanCategory = VALID_CATEGORIES.has(category) ? category : "anything";
    const safeMax = Math.min(Math.max(Number(maxQuestions) || MAX_QUESTIONS, 5), 100);
    const sessionId = crypto.randomUUID();
    const sessionToken = crypto.randomBytes(24).toString("hex");
    const now = new Date();
    const expiresAt = new Date(now.getTime() + SESSION_TTL_MS).toISOString();

    this.insertSessionStmt.run(
      sessionId,
      hashToken(sessionToken),
      cleanCategory,
      safeMax,
      "active",
      "[]",
      "[]",
      "[]",
      "{}",
      null,
      null,
      null,
      0,
      0,
      0,
      null,
      null,
      0,
      null,
      now.toISOString(),
      expiresAt
    );

    return {
      sessionId,
      sessionToken,
      session: this.getAuthorizedSession(sessionId, sessionToken),
    };
  }

  deserializeSession(row) {
    return {
      sessionId: row.session_id,
      tokenHash: row.token_hash,
      category: row.category,
      maxQuestions: Number(row.max_questions),
      status: row.status,
      answers: JSON.parse(row.answers_json),
      rejectedGuesses: JSON.parse(row.rejected_guesses_json),
      undoStack: JSON.parse(row.undo_stack_json),
      engineState: row.engine_state_json ? JSON.parse(row.engine_state_json) : {},
      currentQuestion: row.current_question,
      currentAttribute: row.current_attribute || null,
      pendingGuess: row.pending_guess_json
        ? JSON.parse(row.pending_guess_json)
        : null,
      wrongGuesses: Number(row.wrong_guesses),
      turnsSinceLastGuess: Number(row.turns_since_last_guess),
      aiCallsUsed: Number(row.ai_calls_used),
      finalScore: row.final_score !== null ? Number(row.final_score) : null,
      revealedAnswer: row.revealed_answer,
      scoreSubmitted: Boolean(row.score_submitted),
      lockedUntil: row.locked_until || null,
      createdAt: row.created_at,
      expiresAt: row.expires_at,
    };
  }

  getAuthorizedSession(sessionId, sessionToken) {
    if (!sessionId || typeof sessionId !== "string") {
      const err = new Error("Missing sessionId.");
      err.statusCode = 400;
      throw err;
    }

    const row = this.getSessionStmt.get(sessionId);
    if (!row) {
      const err = new Error("Game session not found.");
      err.statusCode = 404;
      throw err;
    }

    if (!timingSafeMatch(sessionToken, row.token_hash)) {
      const err = new Error("Invalid session token.");
      err.statusCode = 401;
      throw err;
    }

    if (new Date(row.expires_at).getTime() < Date.now()) {
      const err = new Error("Game session expired. Please start a new round.");
      err.statusCode = 410;
      throw err;
    }

    return this.deserializeSession(row);
  }

  acquireLock(sessionId) {
    if (this.inFlightSessions.has(sessionId)) {
      const err = new Error("A turn is already in progress for this session.");
      err.statusCode = 409;
      throw err;
    }
    const row = this.getSessionStmt.get(sessionId);
    if (row?.locked_until && new Date(row.locked_until).getTime() > Date.now()) {
      const err = new Error("A turn is already in progress for this session.");
      err.statusCode = 409;
      throw err;
    }
    this.inFlightSessions.add(sessionId);
    if (row) {
      this.db
        .prepare("UPDATE sessions SET locked_until = ? WHERE session_id = ?")
        .run(new Date(Date.now() + LOCK_TTL_MS).toISOString(), sessionId);
    }
  }

  releaseLock(sessionId) {
    this.inFlightSessions.delete(sessionId);
    try {
      this.db
        .prepare("UPDATE sessions SET locked_until = NULL WHERE session_id = ?")
        .run(sessionId);
    } catch {
      // Ignore if DB closed
    }
  }

  assertAiQuota(session) {
    if (session.aiCallsUsed >= MAX_AI_CALLS_PER_SESSION) {
      const err = new Error("Maximum AI turns reached for this session.");
      err.statusCode = 429;
      throw err;
    }
  }

  saveSession(session) {
    const renewedExpiry = new Date(Date.now() + SESSION_TTL_MS).toISOString();
    this.updateSessionStmt.run(
      session.status,
      JSON.stringify(session.answers),
      JSON.stringify(session.rejectedGuesses),
      JSON.stringify(session.undoStack.slice(-85)),
      JSON.stringify(session.engineState || {}),
      session.currentQuestion,
      session.currentAttribute || null,
      session.pendingGuess ? JSON.stringify(session.pendingGuess) : null,
      session.wrongGuesses,
      session.turnsSinceLastGuess,
      session.aiCallsUsed,
      session.finalScore,
      session.revealedAnswer,
      session.scoreSubmitted ? 1 : 0,
      session.lockedUntil || null,
      renewedExpiry,
      session.sessionId
    );
  }

  recordLeaderboardFromSession({ sessionId, sessionToken, playerName }) {
    const cleanName = sanitizeText(playerName, 24);
    if (!cleanName || cleanName.length < 2) {
      const err = new Error("Player name must be at least 2 characters.");
      err.statusCode = 400;
      throw err;
    }

    this.db.exec("BEGIN IMMEDIATE");
    try {
      const session = this.getAuthorizedSession(sessionId, sessionToken);

      if (
        session.status !== "won" &&
        session.status !== "lost" &&
        session.status !== "uncertain"
      ) {
        const err = new Error("Finish the round before saving to the leaderboard.");
        err.statusCode = 400;
        throw err;
      }

      if (session.scoreSubmitted) {
        const err = new Error("Score already saved for this round.");
        err.statusCode = 409;
        throw err;
      }

      const won = session.status === "won";
      const questionsAsked = Math.max(session.answers.length, 1);
      const score =
        session.finalScore ??
        calculateRoundScore({
          won,
          questionsAsked,
          wrongGuesses: session.wrongGuesses,
        });
      const targetGuess = won ? session.pendingGuess?.guess || null : null;
      const createdAt = new Date().toISOString();

      const info = this.insertResultStmt.run(
        session.sessionId,
        cleanName,
        cleanName.toLowerCase(),
        session.category,
        targetGuess,
        session.revealedAnswer,
        won ? 1 : 0,
        questionsAsked,
        session.wrongGuesses,
        score,
        createdAt
      );

      session.scoreSubmitted = true;
      this.saveSession(session);
      this.db.exec("COMMIT");

      return {
        id: Number(info.lastInsertRowid),
        playerName: cleanName,
        category: session.category,
        targetGuess,
        revealedAnswer: session.revealedAnswer,
        won,
        questionsAsked,
        score,
        createdAt,
      };
    } catch (error) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        // Ignore rollback if not in transaction
      }
      throw error;
    }
  }

  getLeaderboard(limit = 20) {
    const safeLimit = Math.min(Math.max(Number(limit) || 20, 1), 50);
    const rows = this.leaderboardStmt.all(safeLimit);
    const recentRounds = this.recentStmt.all(10).map((row) => ({
      ...row,
      won: Boolean(row.won),
    }));
    const totalRounds = Number(this.totalsStmt.get()?.totalRounds || 0);

    return {
      entries: rows.map((row, idx) => ({
        rank: idx + 1,
        playerName: row.playerName,
        totalScore: Number(row.totalScore),
        rounds: Number(row.rounds),
        aiGuessedCount: Number(row.aiGuessedCount),
        stumpedCount: Number(row.stumpedCount),
        bestQuestions:
          row.bestQuestions !== null ? Number(row.bestQuestions) : null,
        lastPlayedAt: row.lastPlayedAt,
      })),
      recentRounds,
      totalRounds,
    };
  }

  close() {
    this.db.close();
  }
}
