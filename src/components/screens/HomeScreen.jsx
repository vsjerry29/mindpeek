import { ChevronCue } from "../Header.jsx";
import { ZeeckooMascot } from "../ZeeckooMascot.jsx";

export function HomeScreen({ onStart }) {
  return (
    <section className="screen screen-home" aria-labelledby="home-title">
      <div className="home-copy">
        <h1 id="home-title" className="hero-title" aria-label="MindPeek">
          Mind<span aria-hidden="true">Peek</span>
        </h1>
        <p className="hero-lead">
          Think of a character, animal, object, or anything. Zeeckoo will narrow it down with smart yes-or-no questions.
        </p>
        <div className="home-actions">
          <button
            type="button"
            className="btn-primary btn-lg"
            onClick={onStart}
          >
            <span>Start Game</span>
            <ChevronCue direction="right" />
          </button>
        </div>
      </div>

      <div className="home-mascot-wrap">
        <ZeeckooMascot mood="idle" variant="peeking" className="mascot-hero" />
      </div>
    </section>
  );
}
