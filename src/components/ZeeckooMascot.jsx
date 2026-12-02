import { useReducedMotion } from "../hooks/useReducedMotion.js";

export function ZeeckooMark({ size = 34 }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 40 40"
      fill="none"
      aria-hidden="true"
      className="zeeckoo-mark"
    >
      <path
        d="M8.5 14L11.5 6.8C12 5.6 13.6 5.4 14.3 6.5L17.8 11.5H22.2L25.7 6.5C26.4 5.4 28 5.6 28.5 6.8L31.5 14C34.8 16.5 36.8 20.3 36.8 24.4C36.8 31.4 29.8 36 20 36C10.2 36 3.2 31.4 3.2 24.4C3.2 20.3 5.2 16.5 8.5 14Z"
        className="zeeckoo-mark-hood"
      />
      <rect x="8.6" y="16.8" width="22.8" height="13.6" rx="6.8" className="zeeckoo-mark-visor" />
      <circle cx="15.2" cy="23.6" r="2.2" className="zeeckoo-mark-eye" />
      <circle cx="24.8" cy="23.6" r="2.2" className="zeeckoo-mark-eye" />
    </svg>
  );
}

export function ZeeckooMascot({
  mood = "idle",
  variant = "peeking",
  className = "",
}) {
  const reducedMotion = useReducedMotion();

  const renderEyes = () => {
    switch (mood) {
      case "happy":
      case "idle":
        return (
          <g className="zeeckoo-eyes">
            <path
              d="M92 146C92 138 99 132 107 132C115 132 122 138 122 146"
              stroke="currentColor"
              strokeWidth="6.5"
              strokeLinecap="round"
              fill="none"
            />
            <path
              d="M158 146C158 138 165 132 173 132C181 132 188 138 188 146"
              stroke="currentColor"
              strokeWidth="6.5"
              strokeLinecap="round"
              fill="none"
            />
          </g>
        );

      case "celebrate":
        return (
          <g className="zeeckoo-eyes">
            <path
              d="M91 147C94 134 102 129 108 129C114 129 122 134 125 147"
              stroke="currentColor"
              strokeWidth="7"
              strokeLinecap="round"
              fill="none"
            />
            <path
              d="M155 147C158 134 166 129 172 129C178 129 186 134 189 147"
              stroke="currentColor"
              strokeWidth="7"
              strokeLinecap="round"
              fill="none"
            />
            <path
              d="M133 158C136 164 144 164 147 158"
              stroke="#A592FF"
              strokeWidth="4.5"
              strokeLinecap="round"
              fill="none"
            />
          </g>
        );

      case "thinking":
        return (
          <g className="zeeckoo-eyes zeeckoo-eyes-scan">
            <rect x="93" y="136" width="24" height="10" rx="5" fill="currentColor" />
            <rect x="163" y="136" width="24" height="10" rx="5" fill="currentColor" />
            <circle cx="109" cy="141" r="3" fill="#5B3DF5" />
            <circle cx="179" cy="141" r="3" fill="#5B3DF5" />
          </g>
        );

      case "pondering":
        return (
          <g className="zeeckoo-eyes">
            <ellipse cx="106" cy="141" rx="9" ry="10" fill="currentColor" />
            <circle cx="108" cy="138" r="3" fill="#5B3DF5" />
            <path
              d="M160 142H186"
              stroke="currentColor"
              strokeWidth="6.5"
              strokeLinecap="round"
            />
            <path
              d="M95 123L118 126"
              stroke="#A592FF"
              strokeWidth="4"
              strokeLinecap="round"
            />
          </g>
        );

      case "eureka":
        return (
          <g className="zeeckoo-eyes">
            <circle cx="107" cy="140" r="11" fill="currentColor" />
            <circle cx="173" cy="140" r="11" fill="currentColor" />
            <circle cx="104" cy="136" r="3.6" fill="#5B3DF5" />
            <circle cx="170" cy="136" r="3.6" fill="#5B3DF5" />
            <circle cx="111" cy="144" r="2" fill="#FFFFFF" />
            <circle cx="177" cy="144" r="2" fill="#FFFFFF" />
          </g>
        );

      case "stumped":
        return (
          <g className="zeeckoo-eyes">
            <path
              d="M98 133L114 149M114 133L98 149"
              stroke="currentColor"
              strokeWidth="5.5"
              strokeLinecap="round"
            />
            <circle cx="173" cy="141" r="9.5" stroke="currentColor" strokeWidth="5.5" fill="none" />
            <path
              d="M132 162C136 157 144 157 148 162"
              stroke="#A592FF"
              strokeWidth="4"
              strokeLinecap="round"
              fill="none"
            />
          </g>
        );

      case "curious":
      default:
        return (
          <g className="zeeckoo-eyes">
            <ellipse cx="107" cy="140" rx="8.5" ry="11" fill="currentColor" />
            <ellipse cx="173" cy="140" rx="8.5" ry="11" fill="currentColor" />
            <circle cx="109" cy="136" r="3" fill="#FFFFFF" />
            <circle cx="175" cy="136" r="3" fill="#FFFFFF" />
          </g>
        );
    }
  };

  const renderAccentGlyphs = () => {
    if (mood === "idle" || mood === "happy") {
      return (
        <g className="zeeckoo-sparks">
          <path
            d="M47 73L34 52"
            stroke="#5B3DF5"
            strokeWidth="6"
            strokeLinecap="round"
          />
          <path
            d="M66 60L60 44"
            stroke="#5B3DF5"
            strokeWidth="6"
            strokeLinecap="round"
          />
        </g>
      );
    }

    if (mood === "thinking" || mood === "pondering") {
      return (
        <g className="zeeckoo-question-mark">
          <path
            d="M214 38C214 25 224 17 236 17C249 17 257 25 257 36C257 45 250 50 242 54C237 57 235 61 235 67"
            stroke="currentColor"
            strokeWidth="8"
            strokeLinecap="round"
            fill="none"
          />
          <circle cx="235" cy="83" r="5" fill="currentColor" />
        </g>
      );
    }

    if (mood === "eureka") {
      return (
        <g className="zeeckoo-sparks">
          <path
            d="M140 16L144 33L160 37L144 41L140 58L136 41L120 37L136 33L140 16Z"
            fill="#5B3DF5"
          />
          <path d="M58 64L42 46" stroke="#5B3DF5" strokeWidth="6" strokeLinecap="round" />
          <path d="M222 64L238 46" stroke="#5B3DF5" strokeWidth="6" strokeLinecap="round" />
        </g>
      );
    }

    if (mood === "stumped") {
      return (
        <g className="zeeckoo-sweat">
          <path
            d="M236 74C236 74 246 88 246 95C246 100.5 241.5 105 236 105C230.5 105 226 100.5 226 95C226 88 236 74 236 74Z"
            fill="#7C62FF"
          />
        </g>
      );
    }

    if (mood === "celebrate") {
      return (
        <g className="zeeckoo-sparks">
          <circle cx="52" cy="54" r="6" fill="#5B3DF5" />
          <circle cx="230" cy="48" r="5" fill="#157F58" />
          <rect x="135" y="18" width="10" height="10" rx="2" transform="rotate(25 140 23)" fill="#F59E0B" />
        </g>
      );
    }

    return null;
  };

  return (
    <div
      className={`zeeckoo-stage zeeckoo-mood-${mood} zeeckoo-${variant} ${reducedMotion ? "is-reduced" : ""} ${className}`}
      aria-hidden="true"
    >
      <svg
        viewBox="0 0 280 230"
        fill="none"
        className="zeeckoo-svg"
        role="presentation"
      >
        {/* Accent expression marks */}
        <g className="zeeckoo-accent-layer">{renderAccentGlyphs()}</g>

        {/* Character body peeking over cloud ridge */}
        <g className="zeeckoo-head-group">
          {/* Outer soft lavender halo hood */}
          <path
            d="M66 112L74 72C77 56 96 50 107 62L122 80H158L173 62C184 50 203 56 206 72L214 112C228 124 236 142 236 164V212H44V164C44 142 52 124 66 112Z"
            className="zeeckoo-halo"
          />

          {/* Dark navy cat hood */}
          <path
            d="M78 118L84 82C86 70 100 66 108 75L122 91H158L172 75C180 66 194 70 196 82L202 118C214 128 220 144 220 164V212H60V164C60 144 66 128 78 118Z"
            className="zeeckoo-hood"
          />

          {/* Inner ear accents */}
          <path d="M92 104L95 85L108 98Z" className="zeeckoo-ear-inner" />
          <path d="M188 104L185 85L172 98Z" className="zeeckoo-ear-inner" />

          {/* Visor screen */}
          <rect x="75" y="106" width="130" height="72" rx="34" className="zeeckoo-visor" />

          {/* Animated eyes */}
          {renderEyes()}
        </g>

        {/* Peeking paws resting on foreground horizon */}
        <g className="zeeckoo-paws">
          <ellipse cx="48" cy="196" rx="18" ry="13" className="zeeckoo-paw" />
          <ellipse cx="232" cy="196" rx="18" ry="13" className="zeeckoo-paw" />
        </g>

        {/* Soft organic foreground wave when peeking */}
        {variant === "peeking" && (
          <path
            d="M0 206C62 184 218 184 280 206V230H0V206Z"
            className="zeeckoo-mound"
          />
        )}
      </svg>
    </div>
  );
}
