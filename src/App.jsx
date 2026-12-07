import { useCallback, useEffect, useRef, useState } from "react";
import { Header } from "./components/Header.jsx";
import { CategoryScreen } from "./components/screens/CategoryScreen.jsx";
import { GameplayScreen } from "./components/screens/GameplayScreen.jsx";
import { GuessingScreen } from "./components/screens/GuessingScreen.jsx";
import { HomeScreen } from "./components/screens/HomeScreen.jsx";
import { LeaderboardScreen } from "./components/screens/LeaderboardScreen.jsx";
import { ResultsScreen } from "./components/screens/ResultsScreen.jsx";
import { MAX_QUESTIONS } from "./data/categories.js";

const ACTIVE_SESSION_STORAGE_KEY = "mindpeek-active-session-v5";

function createRequestId() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `req_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function saveSessionCreds(creds) {
  try {
    if (!creds?.sessionId || !creds?.sessionToken) {
      window.sessionStorage.removeItem(ACTIVE_SESSION_STORAGE_KEY);
    } else {
      window.sessionStorage.setItem(ACTIVE_SESSION_STORAGE_KEY, JSON.stringify(creds));
    }
  } catch {
    // Ignore storage access restrictions
  }
}

function loadSessionCreds() {
  try {
    const raw = window.sessionStorage.getItem(ACTIVE_SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed?.sessionId && parsed?.sessionToken ? parsed : null;
  } catch {
    return null;
  }
}

async function fetchJsonSafe(url, options = {}) {
  const response = await fetch(url, options);
  const text = await response.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  if (!response.ok) {
    const err = new Error(data?.error || `Server error (${response.status})`);
    err.status = response.status;
    err.data = data;
    throw err;
  }
  if (!data || typeof data !== "object") {
    throw new Error("Invalid server response.");
  }
  return data;
}

function getInitialTheme() {
  if (typeof window === "undefined") return "light";
  const saved = window.localStorage.getItem("mindpeek-theme");
  if (saved === "dark" || saved === "light") return saved;
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches
    ? "dark"
    : "light";
}

function reactionFromAnswer(answer) {
  if (answer === "Yes" || answer === "Probably") return "happy";
  if (answer === "No" || answer === "Probably Not" || answer === "Don't Know") {
    return "pondering";
  }
  return "curious";
}

export default function App() {
  const [theme, setTheme] = useState(getInitialTheme);
  const [screen, setScreen] = useState(() =>
    loadSessionCreds() ? "gameplay" : "home"
  );

  const [category, setCategory] = useState("anything");
  const [sessionAuth, setSessionAuth] = useState(() => loadSessionCreds());
  const [turnMeta, setTurnMeta] = useState({
    turnId: null,
    questionId: null,
    revision: 1,
  });
  const [question, setQuestion] = useState("");
  const [questionNumber, setQuestionNumber] = useState(1);
  const [maxQuestions, setMaxQuestions] = useState(MAX_QUESTIONS);
  const [questionsAsked, setQuestionsAsked] = useState(0);
  const [wrongGuesses, setWrongGuesses] = useState(0);
  const [canUndo, setCanUndo] = useState(false);
  const [currentGuess, setCurrentGuess] = useState(null);
  const [mascotMood, setMascotMood] = useState("curious");
  const [won, setWon] = useState(false);
  const [uncertainStop, setUncertainStop] = useState(false);
  const [roundScore, setRoundScore] = useState(null);
  const [diagnostics, setDiagnostics] = useState(null);

  const [loading, setLoading] = useState(() => Boolean(loadSessionCreds()));
  const [error, setError] = useState("");
  const [pendingRetry, setPendingRetry] = useState(null);

  const [leaderboard, setLeaderboard] = useState({ entries: [], totalRounds: 0 });
  const [leaderboardLoading, setLeaderboardLoading] = useState(false);
  const [leaderboardError, setLeaderboardError] = useState("");

  const inFlightRef = useRef(false);
  const requestIdRef = useRef(0);
  const abortRef = useRef(null);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    try {
      window.localStorage.setItem("mindpeek-theme", theme);
    } catch {
      // Ignore storage access restrictions
    }
  }, [theme]);

  const abortActiveRequest = useCallback(() => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    inFlightRef.current = false;
    requestIdRef.current += 1;
  }, []);

  const loadLeaderboard = useCallback(async () => {
    setLeaderboardLoading(true);
    setLeaderboardError("");
    try {
      const data = await fetchJsonSafe("/api/leaderboard", {
        signal: AbortSignal.timeout(8000),
      });
      setLeaderboard({
        entries: Array.isArray(data.entries) ? data.entries : [],
        totalRounds: Number(data.totalRounds || 0),
      });
    } catch (err) {
      setLeaderboardError(err?.message || "Unable to load leaderboard.");
    } finally {
      setLeaderboardLoading(false);
    }
  }, []);

  const applyServerTurnPayload = useCallback(
    (data, preferredMood = "curious") => {
      if (data.sessionId && data.sessionToken) {
        const nextCreds = {
          sessionId: data.sessionId,
          sessionToken: data.sessionToken,
        };
        setSessionAuth(nextCreds);
        saveSessionCreds(nextCreds);
      }
      if (data.category) {
        setCategory(data.category);
      }
      setTurnMeta((prev) => ({
        turnId: data.turnId ?? null,
        questionId: data.questionId ?? null,
        revision: typeof data.revision === "number" ? data.revision : prev.revision,
      }));
      if (typeof data.maxQuestions === "number") {
        setMaxQuestions(data.maxQuestions);
      }
      if (import.meta.env.DEV && data.diagnostics) {
        setDiagnostics(data.diagnostics);
      }

      if (data.status === "won") {
        setWon(true);
        setUncertainStop(false);
        setQuestionsAsked(Number(data.questionsAsked || 1));
        setWrongGuesses(Number(data.wrongGuesses || 0));
        setRoundScore(Number(data.score ?? 0));
        if (data.guess) setCurrentGuess(data.guess);
        setMascotMood("celebrate");
        setCanUndo(false);
        setScreen("results");
        return true;
      }

      if (data.status === "lost" || data.status === "uncertain") {
        setWon(false);
        setUncertainStop(data.status === "uncertain" || Boolean(data.uncertain));
        setQuestionsAsked(Number(data.questionsAsked || 0));
        setWrongGuesses(Number(data.wrongGuesses || 0));
        setRoundScore(Number(data.score ?? 180));
        setMascotMood("stumped");
        setCanUndo(false);
        setScreen("results");
        return true;
      }

      if (typeof data.questionNumber === "number") {
        setQuestionNumber(data.questionNumber);
      }
      if (typeof data.questionsAsked === "number") {
        setQuestionsAsked(data.questionsAsked);
        setCanUndo(
          typeof data.canUndo === "boolean" ? data.canUndo : data.questionsAsked > 0
        );
      }
      if (typeof data.wrongGuesses === "number") {
        setWrongGuesses(data.wrongGuesses);
      }

      if (data.type === "guess" && (data.guess || data.status === "awaiting_guess_confirm")) {
        setCurrentGuess(data);
        setMascotMood("eureka");
        setScreen("guessing");
        return true;
      }
      if (data.question) {
        setQuestion(data.question);
        setCurrentGuess(null);
        setMascotMood(
          data.questionsAsked ? data.reaction || preferredMood : "curious"
        );
        setScreen("gameplay");
        return true;
      }
      return false;
    },
    []
  );

  useEffect(() => {
    const savedCreds = loadSessionCreds();
    if (!savedCreds) return;

    let cancelled = false;
    const headers = { "Content-Type": "application/json" };
    if (import.meta.env.DEV) {
      headers["x-mindpeek-dev"] = "1";
    }
    fetchJsonSafe("/api/game/resume", {
      method: "POST",
      headers,
      body: JSON.stringify(savedCreds),
      signal: AbortSignal.timeout(8000),
    })
      .then((data) => {
        if (cancelled) return;
        setSessionAuth(savedCreds);
        applyServerTurnPayload(data, "curious");
      })
      .catch(() => {
        if (cancelled) return;
        saveSessionCreds(null);
        setSessionAuth(null);
        setScreen("home");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [applyServerTurnPayload]);

  const executeSessionCall = useCallback(
    async ({ endpoint, body, preferredMood = "curious", retryMeta }) => {
      if (inFlightRef.current) return;

      abortActiveRequest();
      const myRequestId = requestIdRef.current;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 14000);
      abortRef.current = controller;
      inFlightRef.current = true;

      setPendingRetry(retryMeta);
      setLoading(true);
      setError("");

      try {
        const headers = { "Content-Type": "application/json" };
        if (import.meta.env.DEV) {
          headers["x-mindpeek-dev"] = "1";
        }
        const data = await fetchJsonSafe(endpoint, {
          method: "POST",
          headers,
          body: JSON.stringify(body),
          signal: controller.signal,
        });

        if (requestIdRef.current !== myRequestId) return;

        const applied = applyServerTurnPayload(data, preferredMood);
        if (!applied) {
          throw new Error("Zeeckoo returned an unexpected turn payload.");
        }
      } catch (err) {
        if (requestIdRef.current !== myRequestId) return;
        if (err?.status === 409 && err?.data?.currentState) {
          applyServerTurnPayload(err.data.currentState, "pondering");
          setError("");
          return;
        }
        const msg =
          err?.name === "AbortError"
            ? "Request timed out. Let's try again."
            : err?.message || "Could not reach Zeeckoo right now.";
        setError(msg);
        setScreen("gameplay");
      } finally {
        clearTimeout(timer);
        if (requestIdRef.current === myRequestId) {
          inFlightRef.current = false;
          abortRef.current = null;
          setLoading(false);
        }
      }
    },
    [abortActiveRequest, applyServerTurnPayload]
  );

  const resetGameState = useCallback(() => {
    abortActiveRequest();
    saveSessionCreds(null);
    setSessionAuth(null);
    setTurnMeta({ turnId: null, questionId: null, revision: 1 });
    setQuestion("");
    setQuestionNumber(1);
    setMaxQuestions(MAX_QUESTIONS);
    setQuestionsAsked(0);
    setWrongGuesses(0);
    setCanUndo(false);
    setCurrentGuess(null);
    setMascotMood("curious");
    setError("");
    setLoading(false);
    setWon(false);
    setUncertainStop(false);
    setRoundScore(null);
    setDiagnostics(null);
    setPendingRetry(null);
  }, [abortActiveRequest]);

  const handleGoHome = useCallback(() => {
    resetGameState();
    setScreen("home");
  }, [resetGameState]);

  const handleOpenCategories = useCallback(() => {
    resetGameState();
    setScreen("categories");
  }, [resetGameState]);

  const handleOpenLeaderboard = useCallback(() => {
    abortActiveRequest();
    setScreen("leaderboard");
    loadLeaderboard();
  }, [abortActiveRequest, loadLeaderboard]);

  const handleStartCategoryRound = useCallback(() => {
    resetGameState();
    setScreen("gameplay");
    const requestId = createRequestId();
    const body = { category, requestId };
    executeSessionCall({
      endpoint: "/api/game/start",
      body,
      preferredMood: "curious",
      retryMeta: { kind: "start", endpoint: "/api/game/start", body, preferredMood: "curious" },
    });
  }, [category, executeSessionCall, resetGameState]);

  const handleAnswer = useCallback(
    (answerText) => {
      if (loading || inFlightRef.current || !question || !sessionAuth) return;

      const nextMood = reactionFromAnswer(answerText);
      setMascotMood(nextMood);
      const requestId = createRequestId();
      const body = {
        sessionId: sessionAuth.sessionId,
        sessionToken: sessionAuth.sessionToken,
        answer: answerText,
        turnId: turnMeta.turnId,
        questionId: turnMeta.questionId,
        revision: turnMeta.revision,
        requestId,
      };

      executeSessionCall({
        endpoint: "/api/game/answer",
        body,
        preferredMood: nextMood,
        retryMeta: {
          kind: "answer",
          endpoint: "/api/game/answer",
          body,
          preferredMood: nextMood,
        },
      });
    },
    [executeSessionCall, loading, question, sessionAuth, turnMeta]
  );

  const handleUndo = useCallback(async () => {
    if (loading || inFlightRef.current || !canUndo || !sessionAuth) return;

    abortActiveRequest();
    const myRequestId = requestIdRef.current;
    inFlightRef.current = true;
    setLoading(true);
    setError("");
    try {
      const headers = { "Content-Type": "application/json" };
      if (import.meta.env.DEV) {
        headers["x-mindpeek-dev"] = "1";
      }
      const data = await fetchJsonSafe("/api/game/undo", {
        method: "POST",
        headers,
        body: JSON.stringify({
          sessionId: sessionAuth.sessionId,
          sessionToken: sessionAuth.sessionToken,
          revision: turnMeta.revision,
          requestId: createRequestId(),
        }),
        signal: AbortSignal.timeout(8000),
      });
      if (requestIdRef.current !== myRequestId) return;
      applyServerTurnPayload(data, "curious");
    } catch (err) {
      if (requestIdRef.current !== myRequestId) return;
      if (err?.status === 409 && err?.data?.currentState) {
        applyServerTurnPayload(err.data.currentState, "curious");
      } else {
        setError(err?.message || "Unable to undo right now.");
      }
    } finally {
      if (requestIdRef.current === myRequestId) {
        inFlightRef.current = false;
        setLoading(false);
      }
    }
  }, [abortActiveRequest, applyServerTurnPayload, canUndo, loading, sessionAuth, turnMeta.revision]);

  const handleRetry = useCallback(() => {
    if (!pendingRetry || pendingRetry.kind === "start" || !sessionAuth) {
      handleStartCategoryRound();
      return;
    }

    if (pendingRetry.endpoint && pendingRetry.body) {
      executeSessionCall({
        endpoint: pendingRetry.endpoint,
        body: pendingRetry.body,
        preferredMood: pendingRetry.preferredMood || "curious",
        retryMeta: pendingRetry,
      });
    }
  }, [executeSessionCall, handleStartCategoryRound, pendingRetry, sessionAuth]);

  const handleConfirmGuess = useCallback(() => {
    if (loading || inFlightRef.current || !sessionAuth) return;
    const body = {
      sessionId: sessionAuth.sessionId,
      sessionToken: sessionAuth.sessionToken,
      confirmed: true,
      turnId: turnMeta.turnId,
      revision: turnMeta.revision,
      requestId: createRequestId(),
    };
    executeSessionCall({
      endpoint: "/api/game/guess",
      body,
      preferredMood: "celebrate",
      retryMeta: { kind: "guess-confirm", endpoint: "/api/game/guess", body, preferredMood: "celebrate" },
    });
  }, [executeSessionCall, loading, sessionAuth, turnMeta]);

  const handleRejectGuess = useCallback(() => {
    if (loading || inFlightRef.current || !sessionAuth) return;
    setMascotMood("pondering");
    setScreen("gameplay");
    const body = {
      sessionId: sessionAuth.sessionId,
      sessionToken: sessionAuth.sessionToken,
      confirmed: false,
      turnId: turnMeta.turnId,
      revision: turnMeta.revision,
      requestId: createRequestId(),
    };
    executeSessionCall({
      endpoint: "/api/game/guess",
      body,
      preferredMood: "pondering",
      retryMeta: { kind: "guess-reject", endpoint: "/api/game/guess", body, preferredMood: "pondering" },
    });
  }, [executeSessionCall, loading, sessionAuth, turnMeta]);

  const handleRevealAnswer = useCallback(
    async (revealedAnswer) => {
      if (!sessionAuth) return;
      await fetchJsonSafe("/api/game/reveal", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId: sessionAuth.sessionId,
          sessionToken: sessionAuth.sessionToken,
          revealedAnswer,
        }),
        signal: AbortSignal.timeout(8000),
      });
    },
    [sessionAuth]
  );

  const handleSaveScore = useCallback(
    async ({ playerName }) => {
      if (!sessionAuth) {
        throw new Error("Active session missing.");
      }
      const data = await fetchJsonSafe("/api/leaderboard", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId: sessionAuth.sessionId,
          sessionToken: sessionAuth.sessionToken,
          playerName,
        }),
      });
      if (data.leaderboard) {
        setLeaderboard({
          entries: data.leaderboard.entries || [],
          totalRounds: Number(data.leaderboard.totalRounds || 0),
        });
      }
      return data.entry;
    },
    [sessionAuth]
  );

  return (
    <div className="app-shell">
      <div className="stage-frame">
        <div className="stage-organic" aria-hidden="true">
          <svg className="stage-blob stage-blob-top" viewBox="0 0 400 340">
            <path d="M0 0H360C320 110 215 170 115 215C45 245 15 290 0 330V0Z" />
          </svg>
          <svg className="stage-blob stage-blob-bottom" viewBox="0 0 500 380">
            <path d="M500 380H40C95 260 190 195 305 160C410 128 455 72 500 15V380Z" />
          </svg>
        </div>

        <Header
          screen={screen}
          theme={theme}
          onToggleTheme={() =>
            setTheme((prev) => (prev === "dark" ? "light" : "dark"))
          }
          onGoHome={handleGoHome}
          onOpenLeaderboard={handleOpenLeaderboard}
          onBack={handleGoHome}
          onUndo={handleUndo}
          canUndo={canUndo}
          onQuit={handleGoHome}
          busy={loading}
        />

        <main className="stage-main">
          {screen === "home" && <HomeScreen onStart={handleOpenCategories} />}

          {screen === "categories" && (
            <CategoryScreen
              selectedCategory={category}
              onSelectCategory={setCategory}
              onContinue={handleStartCategoryRound}
            />
          )}

          {screen === "gameplay" && (
            <GameplayScreen
              category={category}
              question={question}
              questionNumber={questionNumber}
              maxQuestions={maxQuestions}
              loading={loading}
              error={error}
              mascotMood={mascotMood}
              diagnostics={diagnostics}
              onAnswer={handleAnswer}
              onRetry={handleRetry}
              onChangeCategory={handleOpenCategories}
            />
          )}

          {screen === "guessing" && (
            <GuessingScreen
              guess={currentGuess}
              category={category}
              questionsAsked={Math.max(questionsAsked, 1)}
              loading={loading}
              onConfirmGuess={handleConfirmGuess}
              onRejectGuess={handleRejectGuess}
            />
          )}

          {screen === "results" && (
            <ResultsScreen
              won={won}
              uncertain={uncertainStop}
              guess={currentGuess}
              category={category}
              questionsAsked={Math.max(questionsAsked, 1)}
              wrongGuesses={wrongGuesses}
              serverScore={roundScore}
              diagnostics={diagnostics}
              onPlayAgain={handleOpenCategories}
              onGoHome={handleGoHome}
              onRevealAnswer={handleRevealAnswer}
              onSaveScore={handleSaveScore}
              onOpenLeaderboard={handleOpenLeaderboard}
            />
          )}

          {screen === "leaderboard" && (
            <LeaderboardScreen
              entries={leaderboard.entries}
              totalRounds={leaderboard.totalRounds}
              loading={leaderboardLoading}
              error={leaderboardError}
              onRetry={loadLeaderboard}
              onStartGame={handleOpenCategories}
            />
          )}
        </main>
      </div>
    </div>
  );
}
