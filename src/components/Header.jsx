import { ZeeckooMark } from "./ZeeckooMascot.jsx";

export function ChevronCue({ direction = "right" }) {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 20 20"
      fill="none"
      aria-hidden="true"
      className={`chevron-cue chevron-${direction}`}
    >
      {direction === "left" ? (
        <path
          d="M12.5 5L7.5 10L12.5 15"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ) : (
        <path
          d="M7.5 5L12.5 10L7.5 15"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
    </svg>
  );
}

export function Header({
  screen,
  theme,
  onToggleTheme,
  onGoHome,
  onOpenLeaderboard,
  onBack,
  onUndo,
  canUndo = false,
  onQuit,
  busy = false,
}) {
  const showBack = screen === "categories";
  const showCenteredBrand = screen === "categories" || screen === "guessing";

  return (
    <header className={`stage-header ${showCenteredBrand ? "is-centered" : ""}`}>
      <div className="header-left">
        {showBack ? (
          <button
            type="button"
            className="btn-ghost"
            onClick={onBack}
            aria-label="Back to home"
          >
            <ChevronCue direction="left" />
            <span>Back</span>
          </button>
        ) : !showCenteredBrand ? (
          <button
            type="button"
            className="brand-link"
            onClick={onGoHome}
            aria-label="MindPeek Home"
          >
            <ZeeckooMark size={32} />
            <span className="brand-wordmark" aria-hidden="true">
              Mind<span>Peek</span>
            </span>
          </button>
        ) : (
          <button
            type="button"
            className="btn-ghost"
            onClick={onUndo}
            disabled={!canUndo || busy}
            aria-label="Undo last answer"
          >
            <ChevronCue direction="left" />
            <span>Undo</span>
          </button>
        )}
      </div>

      {showCenteredBrand && (
        <div className="header-center">
          <button
            type="button"
            className="brand-link"
            onClick={onGoHome}
            aria-label="MindPeek Home"
          >
            <ZeeckooMark size={30} />
            <span className="brand-wordmark" aria-hidden="true">
              Mind<span>Peek</span>
            </span>
          </button>
        </div>
      )}

      <nav className="header-right" aria-label="Primary actions">
        {screen === "home" && (
          <button
            type="button"
            className="btn-ghost"
            onClick={onOpenLeaderboard}
          >
            <svg width="16" height="16" viewBox="0 0 20 20" fill="none" aria-hidden="true">
              <path
                d="M6 16H14M7 16V12.5C5 11.8 4 10 4 7.5V4.5H16V7.5C16 10 15 11.8 13 12.5V16"
                stroke="currentColor"
                strokeWidth="1.9"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            <span>Leaderboard</span>
          </button>
        )}

        {screen === "gameplay" && (
          <>
            <button
              type="button"
              className="btn-ghost"
              onClick={onUndo}
              disabled={!canUndo || busy}
              aria-label="Undo last answer"
            >
              <svg width="16" height="16" viewBox="0 0 20 20" fill="none" aria-hidden="true">
                <path
                  d="M7 6L3.5 9.5L7 13M4 9.5H12.5C15 9.5 16.5 11 16.5 13.5C16.5 15.5 15 16.5 12.5 16.5H10"
                  stroke="currentColor"
                  strokeWidth="1.9"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
              <span>Undo</span>
            </button>
            <button
              type="button"
              className="btn-ghost"
              onClick={onQuit}
            >
              <span>Quit</span>
            </button>
          </>
        )}

        {screen === "guessing" && (
          <button
            type="button"
            className="btn-ghost"
            onClick={onQuit}
          >
            <span>Quit</span>
          </button>
        )}

        {screen === "leaderboard" && (
          <button
            type="button"
            className="btn-ghost"
            onClick={onGoHome}
            aria-label="Return home"
          >
            <svg width="17" height="17" viewBox="0 0 20 20" fill="none" aria-hidden="true">
              <path
                d="M3.5 9.2L10 3.8L16.5 9.2V16.2C16.5 16.6 16.1 17 15.7 17H12V12.2H8V17H4.3C3.9 17 3.5 16.6 3.5 16.2V9.2Z"
                stroke="currentColor"
                strokeWidth="1.9"
                strokeLinejoin="round"
              />
            </svg>
            <span>Home</span>
          </button>
        )}

        <button
          type="button"
          className="btn-icon-circle"
          onClick={onToggleTheme}
          aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
          aria-pressed={theme === "dark"}
          title={theme === "dark" ? "Light mode" : "Dark mode"}
        >
          {theme === "dark" ? (
            <svg width="19" height="19" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <circle cx="12" cy="12" r="4.2" stroke="currentColor" strokeWidth="2" />
              <path
                d="M12 2.5V4.8M12 19.2V21.5M4.8 4.8L6.4 6.4M17.6 17.6L19.2 19.2M2.5 12H4.8M19.2 12H21.5M4.8 19.2L6.4 17.6M17.6 6.4L19.2 4.8"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
              />
            </svg>
          ) : (
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path
                d="M20.2 14.8A8.5 8.5 0 0 1 9.2 3.8A8.5 8.5 0 1 0 20.2 14.8Z"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinejoin="round"
              />
            </svg>
          )}
        </button>
      </nav>
    </header>
  );
}
