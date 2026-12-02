import { useState } from "react";
import { CATEGORIES } from "../../data/categories.js";
import { CategoryIcon } from "../CategoryIcon.jsx";
import { ZeeckooMascot } from "../ZeeckooMascot.jsx";

export function GuessingScreen({
  guess,
  category,
  questionsAsked,
  loading,
  onConfirmGuess,
  onRejectGuess,
}) {
  const [imgBroken, setImgBroken] = useState(false);
  const displayName = guess?.articleLabel || guess?.guess || "Unknown";
  const hasImage = Boolean(guess?.imageUrl && !imgBroken);
  const categoryLabel =
    CATEGORIES.find((c) => c.id === category)?.label || "Mystery";

  return (
    <section className="screen screen-guessing" aria-labelledby="guess-prompt">
      <div className="guessing-grid">
        <div className="guessing-card-col">
          <p id="guess-prompt" className="guess-lead">
            Is it...
          </p>

          <div className="guess-capsule">
            <h1 className="guess-title">{displayName}?</h1>
            {guess?.summary && (
              <p className="guess-summary">{guess.summary}</p>
            )}
          </div>

          <div className="guess-visual-wrap">
            {hasImage ? (
              <figure className="guess-photo-frame">
                <img
                  src={guess.imageUrl}
                  alt={guess.guess || displayName}
                  className="guess-photo"
                  onError={() => setImgBroken(true)}
                />
              </figure>
            ) : (
              <div className="guess-fallback-frame" aria-hidden="true">
                <CategoryIcon id={category} className="guess-fallback-icon" />
                <span>{categoryLabel}</span>
              </div>
            )}
          </div>

          <div className="guess-actions">
            <button
              type="button"
              disabled={loading}
              className="answer-key answer-key-yes guess-btn"
              onClick={onConfirmGuess}
            >
              Yes, that&apos;s it
            </button>
            <button
              type="button"
              disabled={loading}
              className="answer-key answer-key-no guess-btn"
              onClick={onRejectGuess}
            >
              No, keep guessing
            </button>
          </div>

          <p className="guess-footnote">
            Asked {questionsAsked} {questionsAsked === 1 ? "question" : "questions"} so far
          </p>
        </div>

        <div className="guessing-mascot-col">
          <ZeeckooMascot mood="eureka" variant="peeking" className="mascot-guess" />
        </div>
      </div>
    </section>
  );
}
