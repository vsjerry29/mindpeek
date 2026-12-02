export function LeaderboardScreen({
  entries,
  totalRounds,
  loading,
  error,
  onRetry,
  onStartGame,
}) {
  return (
    <section className="screen screen-leaderboard" aria-labelledby="leaderboard-title">
      <div className="leaderboard-head">
        <div className="trophy-badge" aria-hidden="true">
          <svg width="26" height="26" viewBox="0 0 24 24" fill="none">
            <path
              d="M7 20H17M9 20V15.5C6.5 14.7 5 12.6 5 9.5V5H19V9.5C19 12.6 17.5 14.7 15 15.5V20"
              stroke="currentColor"
              strokeWidth="2.1"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <path
              d="M5 7H3.5C3.5 9.5 4.2 11 5.5 11.5M19 7H20.5C20.5 9.5 19.8 11 18.5 11.5"
              stroke="currentColor"
              strokeWidth="2.1"
              strokeLinecap="round"
            />
          </svg>
        </div>
        <h1 id="leaderboard-title" className="section-title">
          Leaderboard
        </h1>
        {totalRounds > 0 && (
          <p className="leaderboard-meta">
            {totalRounds} {totalRounds === 1 ? "round" : "rounds"} recorded
          </p>
        )}
      </div>

      {loading ? (
        <div className="leaderboard-list" aria-busy="true" aria-label="Loading leaderboard">
          {[1, 2, 3].map((row) => (
            <div key={row} className="leaderboard-row skeleton-row">
              <span className="skeleton-block" />
            </div>
          ))}
        </div>
      ) : error ? (
        <div className="error-panel" role="alert">
          <h2 className="error-title">Couldn&apos;t load leaderboard</h2>
          <p className="error-message">{error}</p>
          <div className="error-actions">
            <button type="button" className="btn-primary" onClick={onRetry}>
              Retry
            </button>
          </div>
        </div>
      ) : entries.length === 0 ? (
        <div className="empty-panel">
          <h2 className="empty-title">No scores recorded yet</h2>
          <p className="empty-copy">
            Finish a round and enter your name to claim the first spot on the leaderboard.
          </p>
          <button type="button" className="btn-primary" onClick={onStartGame}>
            Play First Round
          </button>
        </div>
      ) : (
        <div className="leaderboard-card">
          <table className="leaderboard-table">
            <caption className="visually-hidden">
              Player rankings ordered by total score
            </caption>
            <thead>
              <tr>
                <th scope="col">Rank</th>
                <th scope="col">Player</th>
                <th scope="col" className="col-hide-sm">Rounds</th>
                <th scope="col" className="col-hide-sm">Best</th>
                <th scope="col" className="col-num">Score</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((entry) => (
                <tr key={`${entry.rank}-${entry.playerName}`}>
                  <td>
                    <span className={`rank-medal rank-${entry.rank <= 3 ? entry.rank : "other"}`}>
                      {entry.rank}
                    </span>
                  </td>
                  <td className="player-cell">{entry.playerName}</td>
                  <td className="col-hide-sm tabular">{entry.rounds}</td>
                  <td className="col-hide-sm tabular">
                    {entry.bestQuestions ? `${entry.bestQuestions}Q` : "—"}
                  </td>
                  <td className="col-num tabular score-cell">{entry.totalScore}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
