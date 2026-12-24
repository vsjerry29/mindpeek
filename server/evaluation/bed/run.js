import { appendFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { profiles, answerer, identity } from "./oracle.js";

const [
  root = ".",
  split = "holdout",
  file = "games.jsonl",
  shard = "0",
  size = "1",
] = process.argv.slice(2);
process.env.AWS_LAMBDA_FUNCTION_NAME = "isolated";
// Only the category, answers and rejection of an emitted guess cross the game
// boundary. Network access is opt-in for the separate provider checks.
const live = process.argv.includes("--live");
if (live && split !== "live")
  throw Error("Live mode requires the dedicated live panel");
if (!live)
  globalThis.fetch = async () => {
    throw Error("offline benchmark");
  };
const { createMindPeekApp } = await import(
  pathToFileURL(path.resolve(root, "server/index.js"))
);
const {
  hybridEngine: engine,
  store,
  knowledgeBase: kb,
} = createMindPeekApp({
  disableRemoteSync: true,
  ...(live
    ? { enableWikimediaDiscovery: true }
    : { enableWikimediaDiscovery: false, proposeFn: null }),
});
const meter = live ? await import("../../services/aiClient.js") : null;
const catalog = new Set();
for (const r of kb.storage.database
  .prepare("select label,aliases from entities")
  .all())
  for (const name of [r.label, ...JSON.parse(r.aliases)])
    catalog.add(identity(name));
const rows = profiles(split);
const devIds = new Set(
  [...profiles("development"), ...profiles("calibration")].flatMap((r) =>
    r.labels.map(identity),
  ),
);
if (
  split === "holdout" &&
  (rows.length < 200 ||
    rows.some((r) => r.labels.some((l) => devIds.has(identity(l)))))
)
  throw Error("Invalid split");
if (split === "confirmation") {
  const old = new Set([
    ...devIds,
    ...profiles("holdout").flatMap((r) => r.labels.map(identity)),
  ]);
  if (
    rows.length !== 200 ||
    rows.some((r) => r.labels.some((l) => old.has(identity(l))))
  )
    throw Error("Overlapping confirmation set");
}
if (split === "context") {
  const previous = [
    "development",
    "calibration",
    "holdout",
    "confirmation",
    "live",
  ].flatMap((name) => profiles(name));
  const old = new Set(previous.flatMap((r) => r.labels.map(identity)));
  if (rows.some((r) => r.labels.some((l) => old.has(identity(l)))))
    throw Error("Overlapping contextual panel");
}
writeFileSync(file, "");
for (const [i, row] of rows.entries()) {
  if (i % Number(size) !== Number(shard)) continue;
  const s = {
    sessionId: crypto.randomUUID(),
    category: row.category,
    answers: [],
    questionHistory: [],
    engineState: {},
    rejectedGuesses: [],
    wrongGuesses: 0,
    maxQuestions: Number(process.env.GAME_BUDGET) || 25,
    turnsSinceLastGuess: 0,
    aiCallsUsed: 0,
  };
  meter?.resetApiUsageStats();
  const respond = answerer(row, i);
  const play = (t) =>
    process.env.WITHOUT_SPELLING === "1" && t.attribute?.startsWith("spelling_")
      ? "Don't Know"
      : respond(t);
  const keys = row.labels.map(identity);
  const record = {
    i,
    budget: s.maxQuestions,
    target: row.labels[0],
    category: s.category,
    known: keys.some((k) => catalog.has(k)),
    noisy: i % 5 === 2,
    uncertain: i % 4 === 1,
    win: false,
    guesses: [],
    trace: [],
    ms: [],
  };
  try {
    for (let step = 0; step < s.maxQuestions + 4; step++) {
      const start = performance.now();
      const t = await engine.nextTurn(s);
      if (t.didCallAi) s.aiCallsUsed++;
      if (live)
        (record.providers ??= []).push({
          provider: t.provider,
          fallback: t.fallbackUsed || false,
        });
      record.ms.push(Math.round(performance.now() - start));
      s.engineState = t.engineState || s.engineState;
      if (t.type === "guess") {
        record.guesses.push({
          label: t.guess,
          at: s.answers.length,
          p: t.rawConfidence,
          cal: t.confidence,
          source: t.diagnostics?.guessSource,
        });
        if (keys.includes(identity(t.guess))) {
          record.win = true;
          break;
        }
        if (record.guesses.length >= 3 || s.answers.length >= s.maxQuestions)
          break;
        s.rejectedGuesses.push(t.guess);
        s.wrongGuesses++;
        s.turnsSinceLastGuess = 0;
        (s.engineState.rejectedRecords ??= []).push({
          label: t.guess,
          atQuestion: s.answers.length,
          entity: null,
        });
        continue;
      }
      if (t.type !== "question" || s.answers.length >= s.maxQuestions) {
        record.reason = t.reason || t.type;
        break;
      }
      const { attribute, question } = t,
        answer = play(t);
      s.answers.push({
        attribute,
        question,
        answer,
        informationGain: s.engineState.lastQuestionInfoGain,
      });
      s.questionHistory.push({
        attribute,
        question,
        canonicalIntent: t.canonicalIntent,
      });
      record.trace.push([question, answer, attribute]);
      s.turnsSinceLastGuess++;
    }
  } catch (error) {
    record.error = error.message;
    console.error(error.stack?.slice(0, 500));
  }
  if (live) record.usage = meter.getApiUsageStats();
  appendFileSync(file, JSON.stringify(record) + "\n");
}
store.close();
kb.close();
