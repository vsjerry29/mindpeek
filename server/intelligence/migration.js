// Derived statistics only. Source rows and their schema are unchanged.
// Remote games already hydrate through the existing Turso completed-round log.
export function installIntelligenceViews(db){
  db.exec(
    "CREATE INDEX IF NOT EXISTS v4_resolved_rounds ON completed_games(category,target_entity_id,won) "+
    "WHERE target_entity_id IS NOT NULL;"+
    "CREATE VIEW IF NOT EXISTS v4_repeat_targets AS "+
    "SELECT category,target_entity_id AS entity,COUNT(*) AS rounds FROM completed_games "+
    "WHERE target_entity_id IS NOT NULL AND questions_asked>=3 "+
    "GROUP BY category,target_entity_id HAVING COUNT(*)>=3 AND SUM(won)>0"
  );
}

export function rollbackIntelligenceViews(db){
  db.exec("DROP VIEW IF EXISTS v4_repeat_targets; DROP INDEX IF EXISTS v4_resolved_rounds;");
}
