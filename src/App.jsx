import { useCallback, useEffect, useRef, useState } from "react";
import { Header } from "./components/Header.jsx";
import { CategoryScreen } from "./components/screens/CategoryScreen.jsx";
import { GameplayScreen } from "./components/screens/GameplayScreen.jsx";
import { GuessingScreen } from "./components/screens/GuessingScreen.jsx";
import { HomeScreen } from "./components/screens/HomeScreen.jsx";
import { LeaderboardScreen } from "./components/screens/LeaderboardScreen.jsx";
import { ResultsScreen } from "./components/screens/ResultsScreen.jsx";
import { MAX_QUESTIONS } from "./data/categories.js";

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
    throw new Error(data?.error || `Server error (${response.status})`);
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
  const [screen, setScreen] = useState("home");

  const [category, setCategory] = useState("anything");
  const [sessionAuth, setSessionAuth] = useState(null);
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

  const [loading, setLoading] = useState(false);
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

        if (data.sessionId && data.sessionToken) {
          setSessionAuth({
            sessionId: data.sessionId,
            sessionToken: data.sessionToken,
          });
        }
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
          return;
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
          return;
        }

        if (typeof data.questionNumber === "number") {
          setQuestionNumber(data.questionNumber);
        }
        if (typeof data.questionsAsked === "number") {
          setQuestionsAsked(data.questionsAsked);
          setCanUndo(data.questionsAsked > 0);
        }
        if (typeof data.wrongGuesses === "number") {
          setWrongGuesses(data.wrongGuesses);
        }

        if (data.type === "guess" && data.guess) {
          setCurrentGuess(data);
          setMascotMood("eureka");
          setScreen("guessing");
        } else if (data.question) {
          setQuestion(data.question);
          setCurrentGuess(null);
          setMascotMood(
            data.questionsAsked ? data.reaction || preferredMood : "curious"
          );
          setScreen("gameplay");
        } else {
          throw new Error("Zeeckoo returned an unexpected turn payload.");
        }
      } catch (err) {
        if (requestIdRef.current !== myRequestId) return;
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
    [abortActiveRequest]
  );

  const resetGameState = useCallback(() => {
    abortActiveRequest();
    setSessionAuth(null);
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
    executeSessionCall({
      endpoint: "/api/game/start",
      body: { category },
      preferredMood: "curious",
      retryMeta: { kind: "start", category },
    });
  }, [category, executeSessionCall, resetGameState]);

  const handleAnswer = useCallback(
    (answerText) => {
      if (loading || inFlightRef.current || !question || !sessionAuth) return;

      const nextMood = reactionFromAnswer(answerText);
      setMascotMood(nextMood);

      executeSessionCall({
        endpoint: "/api/game/answer",
        body: {
          sessionId: sessionAuth.sessionId,
          sessionToken: sessionAuth.sessionToken,
          answer: answerText,
        },
        preferredMood: nextMood,
        retryMeta: { kind: "answer", answerText, preferredMood: nextMood },
      });
    },
    [executeSessionCall, loading, question, sessionAuth]
  );

  const handleUndo = useCallback(async () => {
    if (loading || inFlightRef.current || !canUndo || !sessionAuth) return;

    inFlightRef.current = true;
    setLoading(true);
    setError("");
    try {
      const data = await fetchJsonSafe("/api/game/undo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId: sessionAuth.sessionId,
          sessionToken: sessionAuth.sessionToken,
        }),
        signal: AbortSignal.timeout(8000),
      });
      setQuestion(data.question || "");
      setQuestionNumber(Number(data.questionNumber || 1));
      if (typeof data.maxQuestions === "number") {
        setMaxQuestions(data.maxQuestions);
      }
      setQuestionsAsked(Number(data.questionsAsked || 0));
      setCanUndo(Boolean(data.canUndo));
      setCurrentGuess(null);
      setMascotMood("curious");
      setScreen("gameplay");
    } catch (err) {
      setError(err?.message || "Unable to undo right now.");
    } finally {
      inFlightRef.current = false;
      setLoading(false);
    }
  }, [canUndo, loading, sessionAuth]);

  const handleRetry = useCallback(() => {
    if (!pendingRetry || pendingRetry.kind === "start" || !sessionAuth) {
      handleStartCategoryRound();
      return;
    }

    if (pendingRetry.kind === "answer") {
      executeSessionCall({
        endpoint: "/api/game/answer",
        body: {
          sessionId: sessionAuth.sessionId,
          sessionToken: sessionAuth.sessionToken,
          answer: pendingRetry.answerText,
        },
        preferredMood: pendingRetry.preferredMood,
        retryMeta: pendingRetry,
      });
      return;
    }

    if (pendingRetry.kind === "guess-reject") {
      executeSessionCall({
        endpoint: "/api/game/guess",
        body: {
          sessionId: sessionAuth.sessionId,
          sessionToken: sessionAuth.sessionToken,
          confirmed: false,
        },
        preferredMood: "pondering",
        retryMeta: pendingRetry,
      });
    }
  }, [executeSessionCall, handleStartCategoryRound, pendingRetry, sessionAuth]);

  const handleConfirmGuess = useCallback(() => {
    if (loading || inFlightRef.current || !sessionAuth) return;
    executeSessionCall({
      endpoint: "/api/game/guess",
      body: {
        sessionId: sessionAuth.sessionId,
        sessionToken: sessionAuth.sessionToken,
        confirmed: true,
      },
      preferredMood: "celebrate",
      retryMeta: { kind: "guess-confirm" },
    });
  }, [executeSessionCall, loading, sessionAuth]);

  const handleRejectGuess = useCallback(() => {
    if (loading || inFlightRef.current || !sessionAuth) return;
    setMascotMood("pondering");
    setScreen("gameplay");
    executeSessionCall({
      endpoint: "/api/game/guess",
      body: {
        sessionId: sessionAuth.sessionId,
        sessionToken: sessionAuth.sessionToken,
        confirmed: false,
      },
      preferredMood: "pondering",
      retryMeta: { kind: "guess-reject" },
    });
  }, [executeSessionCall, loading, sessionAuth]);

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
