import { useEffect } from "react";
import { ANSWER_OPTIONS, CATEGORIES, MAX_QUESTIONS } from "../../data/categories.js";
import { DevDiagnosticsPanel } from "../DevDiagnosticsPanel.jsx";
import { ZeeckooMascot } from "../ZeeckooMascot.jsx";

export function GameplayScreen({
  category,
  question,
  questionNumber,
  maxQuestions = MAX_QUESTIONS,
  loading,
  error,
  mascotMood,
  diagnostics = null,
  onAnswer,
  onRetry,
  onChangeCategory,
}) {
  const categoryLabel =
    CATEGORIES.find((c) => c.id === category)?.label || "Anything";
  const effectiveMax = Math.max(Number(maxQuestions) || MAX_QUESTIONS, questionNumber);
  const progressPercent = Math.min(
    100,
    Math.round((questionNumber / effectiveMax) * 100)
  );

  useEffect(() => {
    if (loading || error || !question) return undefined;

    const handleKeyDown = (event) => {
      if (
        event.target instanceof HTMLInputElement ||
        event.target instanceof HTMLTextAreaElement
      ) {
        return;
      }
      const match = ANSWER_OPTIONS.find((opt) => opt.shortcut === event.key);
      if (match) {
        event.preventDefault();
        onAnswer(match.id);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [loading, error, question, onAnswer]);

  const primaryAnswers = ANSWER_OPTIONS.slice(0, 2);
  const nuancedAnswers = ANSWER_OPTIONS.slice(2);

  return (
    <section className="screen screen-gameplay" aria-live="polite">
      <div className="gameplay-layout">
        <div className="gameplay-main">
          <div className="category-pill-quiet">{categoryLabel}</div>

          <div className="question-stage">
            {loading ? (
              <div className="thinking-panel" role="status" aria-label="Zeeckoo is thinking">
                <div className="thinking-dots" aria-hidden="true">
                  <span />
                  <span />
                  <span />
                </div>
                <p className="thinking-text">Zeeckoo is thinking...</p>
              </div>
            ) : error ? (
              <div className="error-panel" role="alert">
                <h2 className="error-title">Connection hiccup</h2>
                <p className="error-message">{error}</p>
                <div className="error-actions">
                  <button type="button" className="btn-primary" onClick={onRetry}>
                    Try Again
                  </button>
                  <button
                    type="button"
                    className="btn-ghost"
                    onClick={onChangeCategory}
                  >
                    Change Category
                  </button>
                </div>
              </div>
            ) : (
              <div className="question-active">
                <h1 className="question-heading">{question}</h1>

                <div className="answers-stack">
                  <div className="answers-primary">
                    {primaryAnswers.map((option) => (
                      <button
                        key={option.id}
                        type="button"
                        disabled={loading}
                        className={`answer-key answer-key-${option.tone}`}
                        onClick={() => onAnswer(option.id)}
                      >
                        <span>{option.label}</span>
                        <kbd className="key-hint" aria-hidden="true">
                          {option.shortcut}
                        </kbd>
                      </button>
                    ))}
                  </div>

                  <div className="answers-nuance">
                    {nuancedAnswers.map((option) => (
                      <button
                        key={option.id}
                        type="button"
                        disabled={loading}
                        className={`answer-key answer-key-${option.tone}`}
                        onClick={() => onAnswer(option.id)}
                      >
                        <span>{option.label}</span>
                        <kbd className="key-hint" aria-hidden="true">
                          {option.shortcut}
                        </kbd>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="gameplay-mascot-col">
          <ZeeckooMascot
            mood={loading ? "thinking" : mascotMood}
            variant="peeking"
            className="mascot-gameplay"
          />
        </div>
      </div>

      <div className="gameplay-progress-bar-wrap">
        <div className="progress-meta">
          <span className="progress-counter">
            Question {questionNumber} / {effectiveMax}
          </span>
        </div>
        <div
          className="progress-track"
          role="progressbar"
          aria-valuemin={1}
          aria-valuemax={effectiveMax}
          aria-valuenow={questionNumber}
          aria-label={`Question ${questionNumber} of ${effectiveMax}`}
        >
          <div
            className="progress-fill"
            style={{ width: `${progressPercent}%` }}
          />
        </div>
      </div>

      <DevDiagnosticsPanel diagnostics={diagnostics} />
    </section>
  );
}
