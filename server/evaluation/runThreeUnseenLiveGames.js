import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import dotenv from "dotenv";

import { createMindPeekApp } from "../index.js";
import {
  IndependentTestPlayer,
  isGuessCorrect,
  runSingleLiveGame,
} from "./liveBenchmarkV3.js";

dotenv.config();

const OUTPUT_FILE = path.resolve("server/evaluation/three-unseen-live-report.json");

const UNSEEN_TARGETS = [
  {
    category: "characters",
    name: "Lorne Malvo",
    aliases: ["Malvo"],
    notes:
      "Fictional American male antagonist and ruthless hitman/contract killer from the TV series Fargo Season 1 (played by Billy Bob Thornton, 2014). Works alone as an assassin and psychological manipulator in Minnesota, cold-blooded criminal villain, middle-aged man, wears dark coat/hair, NOT a real person, NOT from comics/anime/video games, has no superpowers.",
  },
  {
    category: "animals",
    name: "Saiga antelope",
    aliases: ["Saiga", "Saiga tatarica"],
    notes:
      "Wild herbivorous mammal (antelope) native to Eurasian/Central Asian steppes (Kazakhstan, Mongolia, Russia). Famous for its large, bulbous, overhanging flexible snout/nose. Males have ringed horns. About goat-to-small-deer size (roughly medium/large dog to sheep size). Cannot fly, not aquatic, eats plants (not carnivore).",
  },
  {
    category: "objects",
    name: "Plumb bob",
    aliases: ["Plummet", "Plumb line", "Plumb-bob"],
    notes:
      "Traditional non-electronic hand/construction surveying tool: a pointed heavy weight (usually brass, lead, or steel) suspended from a string/cord used to establish a true vertical line via gravity. Ancient origin (before 1900). Used mainly in building, carpentry, masonry, surveying. Handheld weight, metallic, portable, not a musical instrument, does not use electricity.",
  },
];

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function main() {
  const dbPath = path.resolve("server/evaluation/scratch-three-live-sess.db");
  const kbPath = path.resolve("server/evaluation/scratch-three-live-kb.db");
  for (const p of [
    dbPath,
    `${dbPath}-wal`,
    `${dbPath}-shm`,
    kbPath,
    `${kbPath}-wal`,
    `${kbPath}-shm`,
  ]) {
    if (fs.existsSync(p)) fs.unlinkSync(p);
  }

  const { app, store, knowledgeBase } = createMindPeekApp({
    databasePath: dbPath,
    knowledgeDatabasePath: kbPath,
    disableRemoteSync: true,
    disableRateLimit: true,
    enableDiagnostics: true,
  });

  // Assert strictly unseen: none of the three targets may exist in initial KB
  const allInitial = knowledgeBase.getAllEntities(5000);
  for (const target of UNSEEN_TARGETS) {
    const aliasHits = knowledgeBase.searchAlias(target.name, 5, { category: target.category });
    const fullHits = allInitial.filter((e) => isGuessCorrect(e.label, null, target));
    if (aliasHits.some((h) => isGuessCorrect(h.label, null, target)) || fullHits.length > 0) {
      throw new Error(`Target "${target.name}" already present in initial KB`);
    }
  }

  const report = {
    startedAt: new Date().toISOString(),
    initialKbStats: knowledgeBase.stats(),
    games: [],
    stoppedEarlyReason: null,
  };

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  const player = new IndependentTestPlayer();

  const runWithProgress = async (target) => {
    const partial = {
      target: target.name,
      category: target.category,
      outcome: "in_progress",
      transcript: [],
    };
    const pBefore = player.apiRequestsConsumed;
    const errStart = player.errors.length;
    try {
      const res = await runSingleLiveGame({
        baseUrl,
        target,
        player,
        onTurn: (state) => {
          partial.transcript = state.transcript;
          partial.wrongGuesses = state.wrongGuesses;
          partial.aiCallsConsumedByEngine = state.aiCallsConsumedByEngine;
          partial.providerCounts = state.providerCounts;
          partial.questionIssues = state.questionIssues;
          report.inProgressGame = partial;
          fs.writeFileSync(OUTPUT_FILE, JSON.stringify(report, null, 2));
        },
      });
      res.playerApiRequests = player.apiRequestsConsumed - pBefore;
      res.playerErrors = player.errors.slice(errStart);
      res.completedAt = new Date().toISOString();
      delete report.inProgressGame;
      return res;
    } catch (err) {
      partial.outcome = "harness_error";
      partial.haltReason = err?.message || String(err);
      partial.playerApiRequests = player.apiRequestsConsumed - pBefore;
      partial.playerErrors = player.errors.slice(errStart);
      partial.completedAt = new Date().toISOString();
      delete report.inProgressGame;
      return partial;
    }
  };

  try {
    // Run Game 1: Lorne Malvo
    const first = UNSEEN_TARGETS[0];
    console.log(`\n▶ Game 1 [${first.category}] ${first.name}...`);
    const g1 = await runWithProgress(first);
    report.games.push(g1);
    fs.writeFileSync(OUTPUT_FILE, JSON.stringify(report, null, 2));

    console.log(
      `  -> ${g1.correct ? "✅ WON" : "❌ " + g1.outcome.toUpperCase()} | guess: ${g1.actualGuess || "none"} | Qs: ${g1.questionsRequired ?? g1.transcript.length} | wrong: ${g1.wrongGuessCount ?? 0} | engineAI: ${g1.aiCallsConsumedByEngine ?? 0} | playerAPI: ${g1.playerApiRequests}`
    );

    if (!g1.correct) {
      report.stoppedEarlyReason = `Game 1 (${first.name}) ended with outcome=${g1.outcome}${g1.haltReason ? ` (${g1.haltReason})` : ""}; per test protocol, remaining unseen targets were not started.`;
    } else {
      for (let i = 1; i < UNSEEN_TARGETS.length; i++) {
        await sleep(1500);
        const target = UNSEEN_TARGETS[i];
        console.log(`\n▶ Game ${i + 1} [${target.category}] ${target.name}...`);
        const res = await runWithProgress(target);
        report.games.push(res);
        fs.writeFileSync(OUTPUT_FILE, JSON.stringify(report, null, 2));

        console.log(
          `  -> ${res.correct ? "✅ WON" : "❌ " + res.outcome.toUpperCase()} | guess: ${res.actualGuess || "none"} | Qs: ${res.questionsRequired ?? res.transcript.length} | wrong: ${res.wrongGuessCount ?? 0} | engineAI: ${res.aiCallsConsumedByEngine ?? 0} | playerAPI: ${res.playerApiRequests}`
        );

        if (res.quotaHit || res.outcome === "harness_error") {
          report.stoppedEarlyReason = `Stopped during Game ${i + 1} (${target.name}): ${res.haltReason}`;
          break;
        }
      }
    }

    report.finalKbStats = knowledgeBase.stats();
    report.quarantinedDuringRun = knowledgeBase.getQuarantinedEntities(50);
    report.finishedAt = new Date().toISOString();
    fs.writeFileSync(OUTPUT_FILE, JSON.stringify(report, null, 2));
  } finally {
    store.close();
    knowledgeBase.close();
    server.close();
    for (const p of [
      dbPath,
      `${dbPath}-wal`,
      `${dbPath}-shm`,
      kbPath,
      `${kbPath}-wal`,
      `${kbPath}-shm`,
    ]) {
      try {
        if (fs.existsSync(p)) fs.unlinkSync(p);
      } catch {
        // Ignore cleanup handle lock
      }
    }
  }

  console.log(`\nSaved 3-game live report to ${OUTPUT_FILE}`);
}

main().catch((err) => {
  console.error("Live 3-game runner error:", err);
  process.exit(1);
});
