import { normalizeAnswer, getLogLikelihoodDelta, resolveCorrelationGroup, getClusterDampingScale } from "../engine/probability.js";

// Compile the same evidence for both stores. Unknown fields add zero log odds.
// An implication may contradict a profile but cannot count as a second observation.
export function retrievalEvidence(positiveAttrs, negativeAttrs, observed, expanded) {
  const direct = observed ?? Object.fromEntries([
    ...positiveAttrs.map(key => [key, "YES"]), ...negativeAttrs.map(key => [key, "NO"]),
  ]);
  const clues = Object.entries(direct).map(([key, value]) =>
    [key, normalizeAnswer(value), resolveCorrelationGroup(key)]).filter(([, value]) => value !== "UNKNOWN");
  const counts = new Map();
  for (const [, , group] of clues) counts.set(group, (counts.get(group) || 0) + 1);
  const rows = clues.map(([attribute, answer, group]) => {
    const delta = truth => getLogLikelihoodDelta({
      entity: { attributes: { [attribute]: truth } }, attribute, answer,
      clusterScale: truth === answer.endsWith("YES") ? getClusterDampingScale(counts.get(group)) : 1,
    });
    return [attribute, delta(true), delta(false)];
  });
  for (const [key, value] of Object.entries(expanded || {})) {
    if (Object.hasOwn(direct, key)) continue;
    if (value === "YES") rows.push([key, 0, -2.25]);
    if (value === "NO") rows.push([key, -2.25, 0]);
  }
  return rows;
}

export function rankedQuery({ remote = false, evidence, category, excluded = [], limit }) {
  const categoryFilter = category ? "WHERE e.category = ?" : "WHERE 1=1";
  const omit = excluded.length ? " AND e.id NOT IN (" + excluded.map(() => "?").join(",") + ")" : "";
  if (remote) {
    // Legacy remote indexes may be missing rows or retain superseded facts.
    // Read the authoritative booleans, sort IDs, then transfer only the winners.
    const terms = evidence.map(() => "CASE json_type(e.entity_json, ?) WHEN 'true' THEN ? WHEN 'false' THEN ? ELSE 0 END");
    return {
      sql: `WITH ranked AS (
        SELECT e.id, (${terms.join(" + ")}) AS rank_score, e.popularity
        FROM kb_entities e ${categoryFilter}${omit} AND json_valid(e.entity_json)
        ORDER BY rank_score DESC, e.popularity DESC, e.id LIMIT ?
      )
      SELECT e.entity_json, r.rank_score FROM ranked r JOIN kb_entities e ON e.id = r.id
      ORDER BY r.rank_score DESC, r.popularity DESC, r.id`,
      args: [...evidence.flatMap(([key, yes, no]) => ["$.attributes." + JSON.stringify(key), yes, no]),
        ...(category ? [category] : []), ...excluded, limit],
    };
  }
  // Materialize scores before loading any entity JSON. The left join retains
  // sparse profiles ahead of known contradictions, even for all-negative games.
  return {
    sql: `WITH clues(attribute, yes, no) AS (VALUES ${evidence.map(() => "(?,?,?)").join(",")}),
      contributions AS (
        SELECT a.entity_id, CASE a.value WHEN 'true' THEN c.yes WHEN 'false' THEN c.no ELSE 0 END AS delta
        FROM clues c JOIN attribute_index a ON a.attribute = c.attribute
      ),
      scores AS (
        SELECT entity_id, SUM(delta) score, MIN(delta) worst, SUM(delta > 0) support
        FROM contributions GROUP BY entity_id
      )
      SELECT e.id, COALESCE(s.score,0) AS rank_score,
        CASE WHEN s.worst < 0 AND s.support >= 3 THEN s.score - s.worst END AS recovery_score
      FROM entities e LEFT JOIN scores s ON s.entity_id = e.id
      ${categoryFilter}${omit}
      ORDER BY rank_score DESC, e.popularity DESC, e.id LIMIT ?`,
    args: [...evidence.flat(), ...(category ? [category] : []), ...excluded, limit],
  };
}
