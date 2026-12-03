import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { backupSqliteDatabase, runKnowledgeStorageMigrations } from "./migration.js";
import { KnowledgeStorage } from "./storage.js";

function inspectLeaderboardDb(dbPath) {
  if (!fs.existsSync(dbPath)) return null;
  const db = new DatabaseSync(dbPath);
  try {
    const integrity = db.prepare("PRAGMA integrity_check").get()?.integrity_check;
    const tables = new Set(
      db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name)
    );
    return {
      integrity,
      gameResults: tables.has("game_results")
        ? Number(db.prepare("SELECT COUNT(*) AS c FROM game_results").get()?.c || 0)
        : 0,
      sessions: tables.has("sessions")
        ? Number(db.prepare("SELECT COUNT(*) AS c FROM sessions").get()?.c || 0)
        : 0,
    };
  } finally {
    db.close();
  }
}

export function runBackupAndMigrateAll({
  backupRoot = path.resolve("server/data/backups"),
  stamp = new Date().toISOString().replace(/[:.]/g, "-"),
  leaderboardPath = path.resolve("server/data/leaderboard.db"),
  knowledgePaths = [
    path.resolve("server/data/knowledge.db"),
    path.resolve("test-mindpeek.db"),
  ],
} = {}) {
  const backupDir = path.join(backupRoot, stamp);
  fs.mkdirSync(backupDir, { recursive: true });

  const report = {
    backupDir,
    backups: [],
    leaderboard: null,
    knowledgeMigrations: [],
  };

  if (fs.existsSync(leaderboardPath)) {
    const before = inspectLeaderboardDb(leaderboardPath);
    const lbBackup = backupSqliteDatabase(leaderboardPath, backupDir);
    const after = inspectLeaderboardDb(leaderboardPath);
    report.backups.push({ source: leaderboardPath, backup: lbBackup });
    report.leaderboard = { path: leaderboardPath, before, after };
  }

  for (const kbPath of knowledgePaths) {
    if (!fs.existsSync(kbPath)) continue;
    const kbBackup = backupSqliteDatabase(kbPath, backupDir);
    report.backups.push({ source: kbPath, backup: kbBackup });

    const storage = new KnowledgeStorage(kbPath, { autoMigrate: false });
    try {
      const migResult = runKnowledgeStorageMigrations(storage, {
        backup: false,
        backupDir,
      });
      report.knowledgeMigrations.push({
        path: kbPath,
        result: migResult,
        statsAfter: storage.stats(),
        quarantinedSample: storage.getQuarantinedEntities(20),
      });
    } finally {
      storage.close();
    }
  }

  return report;
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) ===
    path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));

if (isMain) {
  const report = runBackupAndMigrateAll();
  console.log(JSON.stringify(report, null, 2));
}
