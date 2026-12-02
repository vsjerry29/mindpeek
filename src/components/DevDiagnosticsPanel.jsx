import { useState } from "react";

export function DevDiagnosticsPanel({ diagnostics }) {
  const [open, setOpen] = useState(false);
  if (!import.meta.env.DEV || !diagnostics) return null;

  return (
    <aside className="dev-diag-wrap" aria-label="Developer reasoning diagnostics">
      <button
        type="button"
        className="btn-ghost dev-diag-toggle"
        onClick={() => setOpen((prev) => !prev)}
      >
        <span>{open ? "Hide Diagnostics" : "Engine Diagnostics"}</span>
      </button>

      {open && (
        <div className="dev-diag-panel">
          <div className="dev-diag-row">
            <strong>Engine {diagnostics.engineVersion || "3.0"}:</strong> {diagnostics.provider} (
            {diagnostics.latencyMs}ms, calls: {diagnostics.aiCallsUsed})
          </div>
          <div className="dev-diag-row">
            <strong>Guess Gate:</strong>{" "}
            {diagnostics.guessDecision?.allowed ? "ALLOWED" : "BLOCKED"} (
            {diagnostics.guessDecision?.reason}) | cal:{" "}
            {diagnostics.guessDecision?.calibratedConfidence}, raw:{" "}
            {diagnostics.guessDecision?.rawPosterior}, gap:{" "}
            {diagnostics.guessDecision?.topGap}, clusters:{" "}
            {diagnostics.guessDecision?.independentSupportClusters ?? 0}, H: {diagnostics.entropy}, P(unknown):{" "}
            {diagnostics.unknownEntityProbability}
          </div>
          {diagnostics.selectedQuestion && (
            <div className="dev-diag-row">
              <strong>Selected Q:</strong> [{diagnostics.selectedQuestion.source}] IG=
              {diagnostics.selectedQuestion.expectedInformationGain}, lookahead=
              {diagnostics.selectedQuestion.lookaheadGain ?? diagnostics.selectedQuestion.expectedInformationGain} | attr=
              {diagnostics.selectedQuestion.attribute}
              {diagnostics.selectedQuestion.cluster ? ` (${diagnostics.selectedQuestion.cluster})` : ""}
            </div>
          )}
          {diagnostics.selfCorrection?.signals?.length > 0 && (
            <div className="dev-diag-row">
              <strong>Self-Correction:</strong> {diagnostics.selfCorrection.signals.join(", ")}
            </div>
          )}
          {diagnostics.discovery?.triggered && (
            <div className="dev-diag-row">
              <strong>Discovery:</strong> added {diagnostics.discovery.addedCount} external candidates
            </div>
          )}
          {Array.isArray(diagnostics.leadingCandidates) &&
            diagnostics.leadingCandidates.length > 0 && (
              <div className="dev-diag-row">
                <strong>Top Candidates:</strong>{" "}
                {diagnostics.leadingCandidates
                  .map(
                    (c) =>
                      `${c.label} (${(c.probability * 100).toFixed(1)}%, +${c.supportingClues}/-${c.contradictingClues})`
                  )
                  .join(" | ")}
              </div>
            )}
          {Object.keys(diagnostics.establishedClues || {}).length > 0 && (
            <div className="dev-diag-row">
              <strong>Established:</strong>{" "}
              {Object.entries(diagnostics.establishedClues)
                .map(([k, v]) => `${k}=${v}`)
                .join(", ")}
            </div>
          )}
          {Array.isArray(diagnostics.uncertainClues) &&
            diagnostics.uncertainClues.length > 0 && (
              <div className="dev-diag-row">
                <strong>Uncertain:</strong>{" "}
                {diagnostics.uncertainClues
                  .map((c) => `${c.attribute || c.question}=${c.answer}`)
                  .join(", ")}
              </div>
            )}
          {Array.isArray(diagnostics.rejectedCandidates) &&
            diagnostics.rejectedCandidates.length > 0 && (
              <div className="dev-diag-row">
                <strong>Rejected:</strong>{" "}
                {diagnostics.rejectedCandidates
                  .map((r) => `${r.label} (@Q${r.atQuestion})`)
                  .join(", ")}
              </div>
            )}
        </div>
      )}
    </aside>
  );
}
