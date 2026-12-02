import { useState } from "react";
import { CATEGORIES } from "../../data/categories.js";
import { CategoryIcon } from "../CategoryIcon.jsx";
import { DevDiagnosticsPanel } from "../DevDiagnosticsPanel.jsx";
import { ChevronCue } from "../Header.jsx";
import { ZeeckooMascot } from "../ZeeckooMascot.jsx";

export function ResultsScreen({
  won,
  uncertain = false,
  guess,
  category,
  questionsAsked,
  wrongGuesses,
  serverScore,
  diagnostics = null,
  onPlayAgain,
  onGoHome,
  onRevealAnswer,
  onSaveScore,
  onOpenLeaderboard,
}) {
  const [imgBroken, setImgBroken] = useState(false);
  const [playerName, setPlayerName] = useState("");
  const [revealedAnswer, setRevealedAnswer] = useState("");
  const [revealedSubmitted, setRevealedSubmitted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedEntry, setSavedEntry] = useState(null);
  const [saveError, setSaveError] = useState("");

  const displayName = guess?.articleLabel || guess?.guess || "your mystery";
  const hasImage = won && Boolean(guess?.imageUrl && !imgBroken);

  const estimatedScore =
    typeof serverScore === "number"
      ? serverScore
      : won
        ? Math.max(80, 600 - (Math.max(questionsAsked, 1) - 1) * 7 - wrongGuesses * 45)
        : 180;

  const handleRevealSubmit = async (event) => {
    event.preventDefault();
    const cleaned = revealedAnswer.trim();
    if (!cleaned) return;
    try {
      await onRevealAnswer?.(cleaned);
    } catch {
      // Keep revealed state visible locally even if optional server log fails
    }
    setRevealedSubmitted(true);
  };

  const handleSave = async (event) => {
    event.preventDefault();
    if (saving || savedEntry) return;
    const trimmedName = playerName.trim();
    if (trimmedName.length < 2) {
      setSaveError("Enter at least 2 characters for your name.");
      return;
    }

    setSaving(true);
    setSaveError("");
    try {
      if (!won && revealedAnswer.trim() && !revealedSubmitted) {
        await onRevealAnswer?.(revealedAnswer.trim());
        setRevealedSubmitted(true);
      }
      const entry = await onSaveScore({
        playerName: trimmedName,
      });
      setSavedEntry(entry);
    } catch (err) {
      setSaveError(err?.message || "Could not save score.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <section
      className={`screen screen-results ${won ? "is-win" : "is-loss"}`}
      aria-labelledby="result-title"
    >
      <div className="results-layout">
        <div className="results-visual-col">
          {won ? (
            hasImage ? (
              <figure className="result-photo-card">
                <img
                  src={guess.imageUrl}
                  alt={guess.guess || displayName}
                  className="result-photo"
                  onError={() => setImgBroken(true)}
                />
              </figure>
            ) : (
              <div className="result-emblem-card">
                <CategoryIcon id={category} className="result-emblem-icon" />
                <span>{CATEGORIES.find((c) => c.id === category)?.label || "Solved"}</span>
              </div>
            )
          ) : (
            <ZeeckooMascot mood="stumped" variant="peeking" className="mascot-result" />
          )}
        </div>

        <div className="results-body-col">
          <div className={`result-status-icon ${won ? "is-win" : "is-loss"}`} aria-hidden="true">
            {won ? (
              <svg width="28" height="28" viewBox="0 0 24 24" fill="none">
                <path
                  d="M5.5 12.5L9.8 16.8L18.5 7.5"
                  stroke="currentColor"
                  strokeWidth="2.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            ) : (
              <svg width="26" height="26" viewBox="0 0 24 24" fill="none">
                <path
                  d="M9.5 9C9.5 7.3 10.6 6.2 12.2 6.2C13.8 6.2 14.8 7.2 14.8 8.6C14.8 9.8 14 10.5 13 11C12.2 11.4 12 12 12 13M12 17.2H12.01"
                  stroke="currentColor"
                  strokeWidth="2.6"
                  strokeLinecap="round"
                />
              </svg>
            )}
          </div>

          {won && (
            <div className="confetti-burst" aria-hidden="true">
              <span className="confetti-piece c1" />
              <span className="confetti-piece c2" />
              <span className="confetti-piece c3" />
              <span className="confetti-piece c4" />
              <span className="confetti-piece c5" />
              <span className="confetti-piece c6" />
            </div>
          )}

          <h1 id="result-title" className="result-title">
            {won
              ? "Correct!"
              : uncertain
                ? "Zeeckoo isn't certain!"
                : "You stumped Zeeckoo!"}
          </h1>

          <p className="result-subtitle">
            {won ? (
              <>
                It was <strong>{displayName}</strong> — guessed in{" "}
                <strong>{questionsAsked}</strong>{" "}
                {questionsAsked === 1 ? "question" : "questions"}.
              </>
            ) : uncertain ? (
              <>
                Zeeckoo gathered <strong>{questionsAsked}</strong>{" "}
                {questionsAsked === 1 ? "clue" : "clues"} without enough certainty to guess.
              </>
            ) : (
              <>
                Zeeckoo couldn&apos;t figure it out within{" "}
                <strong>{questionsAsked}</strong> questions.
              </>
            )}
          </p>

          {!won && (
            <div className="reveal-box">
              {!revealedSubmitted ? (
                <form className="reveal-form" onSubmit={handleRevealSubmit}>
                  <label htmlFor="reveal-input" className="field-label">
                    What were you thinking of?
                  </label>
                  <div className="inline-input-row">
                    <input
                      id="reveal-input"
                      type="text"
                      value={revealedAnswer}
                      onChange={(e) => setRevealedAnswer(e.target.value)}
                      placeholder="e.g., Nikola Tesla"
                      maxLength={80}
                      className="text-input"
                    />
                    <button
                      type="submit"
                      className="btn-ghost"
                      disabled={!revealedAnswer.trim()}
                    >
                      Reveal
                    </button>
                  </div>
                </form>
              ) : (
                <p className="revealed-note">
                  Revealed answer: <strong>{revealedAnswer.trim()}</strong>
                </p>
              )}
            </div>
          )}

          <div className="score-save-box">
            {!savedEntry ? (
              <form className="save-form" onSubmit={handleSave}>
                <div className="score-preview">
                  <span>Round score</span>
                  <strong>{estimatedScore} pts</strong>
                </div>
                <div className="inline-input-row">
                  <input
                    type="text"
                    aria-label="Player name for leaderboard"
                    value={playerName}
                    onChange={(e) => setPlayerName(e.target.value)}
                    placeholder="Your name (to save score)"
                    maxLength={24}
                    className="text-input"
                  />
                  <button
                    type="submit"
                    className="btn-ghost"
                    disabled={saving}
                  >
                    {saving ? "Saving..." : "Save Score"}
                  </button>
                </div>
                {saveError && (
                  <p className="inline-error" role="alert">
                    {saveError}
                  </p>
                )}
              </form>
            ) : (
              <div className="saved-confirmation">
                <span>
                  Saved <strong>{savedEntry.score} pts</strong> for{" "}
                  <strong>{savedEntry.playerName}</strong>.
                </span>
                <button
                  type="button"
                  className="text-action-link"
                  onClick={onOpenLeaderboard}
                >
                  View Leaderboard
                </button>
              </div>
            )}
          </div>

          <div className="results-actions">
            <button
              type="button"
              className="btn-primary btn-lg"
              onClick={onPlayAgain}
            >
              <span>Play Again</span>
              <ChevronCue direction="right" />
            </button>
            <button
              type="button"
              className="btn-ghost btn-lg-ghost"
              onClick={onGoHome}
            >
              Home
            </button>
          </div>
        </div>
      </div>
      <DevDiagnosticsPanel diagnostics={diagnostics} />
    </section>
  );
}
