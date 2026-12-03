import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import dotenv from "dotenv";
import Groq from "groq-sdk";

import { createMindPeekApp } from "../index.js";
import { validateSimpleQuestion } from "../engine/questionLanguage.js";
import { detectQuestionIssue, normalizeEntityKey } from "../services/aiClient.js";

dotenv.config();

const PROGRESS_FILE = path.resolve(
  "server/evaluation/live-benchmark-v3-progress.json"
);

// 3 batches of 8 subjects (1 per category in each batch)
const BATCHES = {
  1: [
    {
      category: "characters",
      name: "Mads Mikkelsen",
      aliases: ["Mads Dittmann Mikkelsen"],
      notes:
        "Real living Danish male actor born 1965. Speaks Danish and English. Known for Casino Royale (Le Chiffre), Hannibal (TV series), Another Round, The Hunt, Doctor Strange, Rogue One, Death Stranding. Often plays villains/antagonists. Not an athlete, politician, or scientist.",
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
    {
      category: "places",
      name: "Svalbard",
      aliases: ["Spitsbergen"],
      notes:
        "Norwegian archipelago in the High Arctic Ocean (Northern Europe / Arctic). Administered by Norway (not an independent sovereign country). Remote icy islands known for polar bears, Longyearbyen, Global Seed Vault, midnight sun and polar night. Natural archipelago/region with small human settlements (human-built town & vault on natural islands), not a single monument or single lake.",
    },
    {
      category: "movies",
      name: "Coherence",
      aliases: ["Coherence (2013)", "Coherence film"],
      notes:
        "2013 American independent live-action sci-fi psychological thriller feature film directed by James Ward Byrkit. Original English-language film (in the US), came out after 2010, NOT animated, NOT a TV series, NOT part of a sequel/franchise. Set at a suburban dinner party in one house while a comet passes overhead, causing parallel realities and doppelgängers.",
    },
    {
      category: "brands",
      name: "Fjällräven",
      aliases: ["Fjallraven"],
      notes:
        "Swedish outdoor apparel and outdoor gear company founded in 1960 by Åke Nordin (Europe / Sweden). Famous worldwide for its square Kånken backpacks and red Arctic fox logo. Makes outdoor jackets, trousers, backpacks, and camping gear. Not a tech/software, food, or car brand.",
    },
    {
      category: "food",
      name: "Khachapuri",
      aliases: ["Adjarian khachapuri", "Adjaruli khachapuri"],
      notes:
        "Traditional savory hot Georgian dish of leavened fermented yeast bread filled with melted salty/brined cheese (such as sulguni/imeruli), and in the Adjarian style shaped like a boat topped with egg yolk and butter. Served hot/baked, savory (not sweet), contains dairy, traditionally vegetarian (no meat), originates in Georgia (Caucasus region at the Europe/Asia crossroads).",
    },
    {
      category: "anything",
      name: "Doppler effect",
      aliases: ["Doppler shift"],
      notes:
        "Abstract scientific / physics wave phenomenon (NOT a person, NOT fictional, NOT an animal, NOT a physical object you hold). Described by Austrian physicist Christian Doppler in 1842 (Europe, before 1950). Explains the apparent shift in frequency/pitch of sound or light waves when the wave source and observer move relative to each other (heard in passing ambulance sirens; used in astronomy redshift and speed radar).",
    },
  ],
  2: [
    {
      category: "characters",
      name: "Shunsuke Nakamura",
      aliases: [],
      notes:
        "Real living Japanese male former professional footballer (born 1978), famous left-footed free-kick specialist who played for Yokohama F. Marinos and Celtic FC in Scotland.",
    },
    {
      category: "animals",
      name: "Fossa",
      aliases: ["Cryptoprocta ferox"],
      notes:
        "Wild carnivorous mammal endemic exclusively to Madagascar (Africa). Cat-like agile predator related to mongooses, eats lemurs, lives in forests, climbs trees, cannot fly, not aquatic.",
    },
    {
      category: "objects",
      name: "Shoe horn",
      aliases: ["Shoehorn"],
      notes:
        "Curved smooth handheld tool (plastic, metal, wood, or horn) used to help slide a heel easily into a shoe without crushing the back counter. Non-electronic, household everyday item, portable.",
    },
    {
      category: "places",
      name: "Lake Bled",
      aliases: ["Bled Lake"],
      notes:
        "Scenic glacial freshwater alpine lake in northwestern Slovenia (Europe), famous for its tiny tear-shaped island with a pilgrimage church and medieval cliffside Bled Castle.",
    },
    {
      category: "movies",
      name: "The Guilty",
      aliases: ["Den skyldige", "The Guilty (2018)"],
      notes:
        "2018 Danish crime-thriller drama feature film directed by Gustav Möller (Danish language, Europe, came out after 2010, live-action, NOT the 2021 US remake), set almost entirely inside an emergency 112 dispatch call center.",
    },
    {
      category: "brands",
      name: "Tissot",
      aliases: ["Tissot SA"],
      notes:
        "Traditional Swiss luxury/mid-luxury wristwatch brand founded in 1853 in Le Locle, Switzerland (Europe), part of the Swatch Group, official timekeeper for MotoGP and NBA.",
    },
    {
      category: "food",
      name: "Okonomiyaki",
      aliases: [],
      notes:
        "Savory hot Japanese grilled pancake/fritter made with wheat flour batter, shredded cabbage, egg, often topped with pork belly or seafood, okonomiyaki sauce, mayonnaise, and bonito flakes.",
    },
    {
      category: "anything",
      name: "Pareidolia",
      aliases: [],
      notes:
        "Abstract psychological / perceptual phenomenon in which the human brain perceives familiar shapes—especially faces—in random visual patterns like clouds, rocks, toast, or wall sockets.",
    },
  ],
  3: [
    {
      category: "characters",
      name: "Kim Wexler",
      aliases: ["Kimberly Wexler"],
      notes:
        "Fictional American female lawyer character from the TV series Better Call Saul (played by Rhea Seehorn), blonde ponytail, skilled corporate/criminal attorney closely tied to Jimmy McGill / Saul Goodman.",
    },
    {
      category: "animals",
      name: "Kakapo",
      aliases: ["Kākāpō", "Night parrot", "Owl parrot"],
      notes:
        "Critically endangered large flightless nocturnal herbivorous parrot (bird) native exclusively to New Zealand (Oceania), mossy green feathers, world's heaviest parrot.",
    },
    {
      category: "objects",
      name: "Spirit level",
      aliases: ["Bubble level"],
      notes:
        "Carpentry and construction measuring tool featuring a liquid-filled sealed vial with an air bubble used to check whether a surface is perfectly horizontal (level) or vertical (plumb). Standard form is non-electronic, metallic/plastic beam.",
    },
    {
      category: "places",
      name: "Gjirokastër",
      aliases: ["Gjirokastra", "Gjirokaster"],
      notes:
        "Historic stone hilltop town and UNESCO World Heritage city in southern Albania (Balkans / Europe), famed for Ottoman-era stone houses, slate roofs, and Gjirokastër Fortress.",
    },
    {
      category: "movies",
      name: "The Fall",
      aliases: ["The Fall (2006)"],
      notes:
        "2006 epic adventure fantasy drama feature film directed by Tarsem Singh (English language, filmed across over 20 countries including India/South Africa/Italy, live-action, pre-2010), about an injured silent-film stuntman telling an imaginative story to a young girl in a 1920s Los Angeles hospital.",
    },
    {
      category: "brands",
      name: "Onitsuka Tiger",
      aliases: ["ASICS Tiger"],
      notes:
        "Japanese athletic and retro heritage sneaker/apparel fashion brand founded in 1949 by Kihachiro Onitsuka in Kobe, Japan (Asia / East Asia), predecessor to ASICS, famous for the Mexico 66 shoe with tiger stripes.",
    },
    {
      category: "food",
      name: "Poffertjes",
      aliases: [],
      notes:
        "Traditional sweet hot Dutch batter treat (mini fluffy silver-dollar pancakes) made with yeast and buckwheat flour, cooked in a dimpled cast-iron pan and served warm dusted with powdered sugar and butter.",
    },
    {
      category: "anything",
      name: "Quantum tunnelling",
      aliases: ["Quantum tunneling"],
      notes:
        "Abstract quantum mechanics physics phenomenon where subatomic particles pass straight through a potential energy barrier they classically lack enough energy to overcome (essential to nuclear fusion in stars, flash memory, and scanning tunneling microscopes).",
    },
  ],
};

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function parseAnswerOption(raw) {
  const clean = String(raw || "")
    .trim()
    .replace(/^[*_"'`:\s-]+|[*_"'`.!,:;\s]+$/g, "")
    .replace(/^answer\s*:\s*/i, "")
    .toLowerCase();
  if (clean === "yes" || clean.startsWith("yes")) return "Yes";
  if (
    clean === "probably not" ||
    clean.startsWith("probably not") ||
    clean.startsWith("probably no")
  ) {
    return "Probably Not";
  }
  if (
    clean === "probably yes" ||
    clean.startsWith("probably yes") ||
    clean === "probably" ||
    clean.startsWith("probably")
  ) {
    return "Probably";
  }
  if (clean.includes("don't know") || clean.includes("dont know") || clean === "unknown") {
    return "Don't Know";
  }
  if (clean === "no" || clean.startsWith("no")) return "No";

  const matched = clean.match(
    /\b(probably not|probably no|probably yes|don't know|dont know|probably|yes|no)\b/i
  );
  if (matched) {
    const token = matched[1].toLowerCase();
    if (token === "yes") return "Yes";
    if (token === "no") return "No";
    if (token === "probably" || token === "probably yes") return "Probably";
    if (token === "probably not" || token === "probably no") return "Probably Not";
    return "Don't Know";
  }
  return null;
}

export function isGuessCorrect(guessText, articleLabel, target) {
  const candidates = [guessText, articleLabel].filter(Boolean).map(normalizeEntityKey);
  const targets = [target.name, ...(target.aliases || [])].map(normalizeEntityKey);
  for (const c of candidates) {
    if (!c) continue;
    for (const t of targets) {
      if (c === t) return true;
      if (c.length >= 5 && t.length >= 5 && (c.includes(t) || t.includes(c))) {
        return true;
      }
    }
  }
  return false;
}

function isQuotaError(errOrMsg) {
  const msg = String(errOrMsg?.message || errOrMsg || "");
  return (
    errOrMsg?.status === 429 ||
    /429|quota|rate limit|RESOURCE_EXHAUSTED|PerDay|RPD|TPD|RPM/i.test(msg)
  );
}

export class IndependentTestPlayer {
  constructor() {
    this.groq = new Groq({ apiKey: process.env.GROQ_API_KEY, maxRetries: 0 });
    this.apiRequestsConsumed = 0;
    this.errors = [];
  }

  async answerQuestion(target, question) {
    const systemPrompt = `You are an accurate human player in MindPeek thinking strictly of "${target.name}" (category: ${target.category}).
Read the factual notes carefully and answer the yes/no question honestly.
Answer rules:
- "Yes": clearly true of the secret target.
- "No": clearly false of the secret target.
- "Probably": usually or likely true / partially fits.
- "Probably Not": usually false / doubtful.
- "Don't Know": genuinely unknowable, ambiguous, or unclear.
For "A or B?" questions, answer "Yes" if ANY part clearly applies to "${target.name}".
Reply ONLY with one exact label: Yes, No, Probably, Probably Not, or Don't Know.`;

    const userPrompt = `Target: ${target.name}
Factual ground-truth notes: ${target.notes}
Question: ${question}
Answer:`;

    // Strictly isolate player calls from MindPeek's Gemini and Groq reasoning models (openai/gpt-oss-120b/20b)
    const models = ["qwen/qwen3.8-27b"];
    let lastErr = null;
    for (const model of models) {
      this.apiRequestsConsumed++;
      try {
        const res = await this.groq.chat.completions.create(
          {
            model,
            messages: [
              { role: "system", content: systemPrompt },
              { role: "user", content: userPrompt },
            ],
            temperature: 0,
            max_tokens: 20,
          },
          { signal: AbortSignal.timeout(25000) }
        );
        const content = res?.choices?.[0]?.message?.content || "";
        const parsedAns = parseAnswerOption(content);
        if (parsedAns) {
          return { answer: parsedAns, model };
        }
        const parseErr = new Error(`Unparseable player output from ${model}: ${JSON.stringify(content.slice(0, 80))}`);
        this.errors.push(parseErr.message);
        lastErr = parseErr;
      } catch (err) {
        const msg = `${model}: ${err?.message || "unknown error"}`;
        this.errors.push(msg);
        lastErr = err;
        if (isQuotaError(err)) {
          const qErr = new Error(`Player LLM quota/rate-limit hit (${msg})`);
          qErr.isQuota = true;
          throw qErr;
        }
      }
    }

    throw lastErr || new Error("Independent player failed to produce a valid answer");
  }
}

export async function httpJson(baseUrl, route, body = null) {
  const t0 = Date.now();
  const res = await fetch(`${baseUrl}${route}`, {
    method: body ? "POST" : "GET",
    headers: {
      "Content-Type": "application/json",
      "x-mindpeek-dev": "1",
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(45_000),
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { rawText: text };
  }
  return {
    status: res.status,
    json,
    elapsedMs: Date.now() - t0,
  };
}

function loadProgress() {
  if (!fs.existsSync(PROGRESS_FILE)) {
    return {
      benchmarkVersion: "v3",
      startedAt: new Date().toISOString(),
      completedBatches: [],
      games: [],
      quotaHalted: false,
      haltReason: null,
    };
  }
  return JSON.parse(fs.readFileSync(PROGRESS_FILE, "utf8"));
}

function saveProgress(data) {
  fs.mkdirSync(path.dirname(PROGRESS_FILE), { recursive: true });
  fs.writeFileSync(PROGRESS_FILE, JSON.stringify(data, null, 2));
}

export async function runSingleLiveGame({ baseUrl, target, player, onTurn = null }) {
  const startWall = Date.now();
  const transcript = [];
  const askedTexts = [];
  const questionIssues = [];
  const wrongGuesses = [];
  const providerCounts = {};
  const turnLatencies = [];
  let aiCallsConsumedByEngine = 0;
  let actualGuess = null;
  let outcome = "in_progress";
  let haltReason = null;

  const pushTurn = (entry) => {
    transcript.push(entry);
    if (typeof onTurn === "function") {
      try {
        onTurn({
          entry,
          transcript,
          wrongGuesses,
          aiCallsConsumedByEngine,
          providerCounts,
          questionIssues,
        });
      } catch {
        // Ignore progress hook failure
      }
    }
  };

  const startRes = await httpJson(baseUrl, "/api/game/start", {
    category: target.category,
  });
  turnLatencies.push(startRes.elapsedMs);

  if (startRes.status === 429 || isQuotaError(startRes.json?.error)) {
    return {
      target: target.name,
      category: target.category,
      outcome: "halted_quota",
      quotaHit: true,
      haltReason: `HTTP ${startRes.status}: ${startRes.json?.error || "quota"}`,
      transcript,
    };
  }
  if (startRes.status !== 201) {
    return {
      target: target.name,
      category: target.category,
      outcome: "error",
      haltReason: `Start failed HTTP ${startRes.status}: ${startRes.json?.error || ""}`,
      transcript,
    };
  }

  const sessionId = startRes.json.sessionId;
  const sessionToken = startRes.json.sessionToken;
  let currentTurn = startRes.json;

  // Inspect safety limit from MindPeek API responses cleanly (never restarting completed games)
  for (let safety = 0; safety < 85; safety++) {
    if (currentTurn?.diagnostics?.aiCallsUsed !== undefined) {
      aiCallsConsumedByEngine = currentTurn.diagnostics.aiCallsUsed;
    }
    if (currentTurn?.provider) {
      providerCounts[currentTurn.provider] = (providerCounts[currentTurn.provider] || 0) + 1;
    }

    // Rule 13: Stop immediately if both Gemini & Groq failed with quota/rate limits
    if (currentTurn?.provider === "local:kb-engine" && currentTurn?.fallbackUsed) {
      return {
        target: target.name,
        category: target.category,
        outcome: "halted_quota",
        quotaHit: true,
        haltReason: "MindPeek fell back to local:kb-engine after both Gemini and Groq failed.",
        actualGuess,
        correct: false,
        questionsAsked: transcript.filter((t) => t.kind === "question").length,
        wrongGuesses,
        aiCallsConsumedByEngine,
        providerCounts,
        turnLatencies,
        transcript,
      };
    }

    if (currentTurn.status === "uncertain" || currentTurn.type === "uncertain") {
      outcome = "uncertain";
      break;
    }

    if (currentTurn.type === "guess") {
      const guessLabel = currentTurn.guess || currentTurn.articleLabel;
      const correct = isGuessCorrect(currentTurn.guess, currentTurn.articleLabel, target);
      pushTurn({
        turn: transcript.length + 1,
        kind: "guess",
        guess: guessLabel,
        correct,
        provider: currentTurn.provider,
        latencyMs: currentTurn.diagnostics?.latencyMs ?? null,
        topCandidates: currentTurn.diagnostics?.leadingCandidates || [],
        guessDecision: currentTurn.diagnostics?.guessDecision || null,
      });

      const confirmRes = await httpJson(baseUrl, "/api/game/guess", {
        sessionId,
        sessionToken,
        confirmed: correct,
      });
      turnLatencies.push(confirmRes.elapsedMs);

      if (confirmRes.status === 429 || isQuotaError(confirmRes.json?.error)) {
        return {
          target: target.name,
          category: target.category,
          outcome: "halted_quota",
          quotaHit: true,
          haltReason: `HTTP ${confirmRes.status}: ${confirmRes.json?.error || "rate limit"}`,
          actualGuess: guessLabel,
          correct: false,
          questionsAsked: transcript.filter((t) => t.kind === "question").length,
          wrongGuesses,
          aiCallsConsumedByEngine,
          providerCounts,
          turnLatencies,
          transcript,
        };
      }

      if (correct) {
        actualGuess = guessLabel;
        outcome = "won";
        break;
      }

      wrongGuesses.push(guessLabel);
      if (confirmRes.json?.status === "uncertain") {
        outcome = "uncertain";
        break;
      }
      currentTurn = confirmRes.json;
      await sleep(300);
      continue;
    }

    if (currentTurn.type === "question") {
      const qText = currentTurn.question;
      const simpleAudit = validateSimpleQuestion(qText, {
        category: target.category,
        autoSimplify: false,
      });
      const pastHistory = askedTexts.map((q, idx) => ({
        question: q,
        attribute:
          transcript.filter((t) => t.kind === "question")[idx]?.attribute || null,
        answer:
          transcript.filter((t) => t.kind === "question")[idx]?.answer || "Don't Know",
      }));
      const expandedAuditKnown = {};
      for (const item of pastHistory) {
        if (!item.attribute) continue;
        if (item.answer === "Yes") expandedAuditKnown[item.attribute] = "YES";
        else if (item.answer === "Probably") expandedAuditKnown[item.attribute] = "PROBABLY_YES";
        else if (item.answer === "No") expandedAuditKnown[item.attribute] = "NO";
        else if (item.answer === "Probably Not") expandedAuditKnown[item.attribute] = "PROBABLY_NO";
      }
      const dupAudit = detectQuestionIssue(
        qText,
        pastHistory,
        expandedAuditKnown,
        target.category
      );

      if (!simpleAudit.valid || dupAudit) {
        questionIssues.push({
          questionNumber: currentTurn.questionNumber,
          question: qText,
          simplicityIssues: simpleAudit.issues,
          duplicateOrLogicIssue: dupAudit,
        });
      }

      const playerResp = await player.answerQuestion(target, qText);
      pushTurn({
        turn: transcript.length + 1,
        questionNumber: currentTurn.questionNumber,
        kind: "question",
        question: qText,
        attribute: currentTurn.attribute || null,
        source: currentTurn.diagnostics?.selectedQuestion?.source || null,
        provider: currentTurn.provider,
        providerErrors: currentTurn.diagnostics?.providerErrors || [],
        answer: playerResp.answer,
        latencyMs: currentTurn.diagnostics?.latencyMs ?? null,
        topCandidates: (currentTurn.diagnostics?.leadingCandidates || []).slice(0, 3),
        discoveryTriggered: Boolean(currentTurn.diagnostics?.discovery?.triggered),
        discoveryAdded: currentTurn.diagnostics?.discovery?.addedCount || 0,
        selfCorrectionSignals: currentTurn.diagnostics?.selfCorrection?.signals || [],
        unknownEntityProbability: currentTurn.diagnostics?.unknownEntityProbability ?? null,
        simpleValid: simpleAudit.valid,
        wordCount: simpleAudit.wordCount,
      });
      askedTexts.push(qText);

      const ansRes = await httpJson(baseUrl, "/api/game/answer", {
        sessionId,
        sessionToken,
        answer: playerResp.answer,
      });
      turnLatencies.push(ansRes.elapsedMs);

      if (ansRes.status === 429 || isQuotaError(ansRes.json?.error)) {
        return {
          target: target.name,
          category: target.category,
          outcome: "halted_quota",
          quotaHit: true,
          haltReason: `HTTP ${ansRes.status}: ${ansRes.json?.error || "rate limit"}`,
          actualGuess,
          correct: false,
          questionsAsked: askedTexts.length,
          wrongGuesses,
          aiCallsConsumedByEngine,
          providerCounts,
          turnLatencies,
          questionIssues,
          transcript,
        };
      }

      if (ansRes.status >= 400) {
        outcome = "error";
        haltReason = `HTTP ${ansRes.status}: ${ansRes.json?.error || "error"}`;
        break;
      }

      currentTurn = ansRes.json;
      await sleep(300);
      continue;
    }

    outcome = "unexpected_turn_type";
    haltReason = `Unexpected turn payload: ${JSON.stringify(currentTurn).slice(0, 120)}`;
    break;
  }

  if (outcome === "uncertain") {
    await httpJson(baseUrl, "/api/game/reveal", {
      sessionId,
      sessionToken,
      revealedAnswer: target.name,
    }).catch(() => {});
  }

  const avgTurnLatencyMs =
    turnLatencies.length > 0
      ? Math.round(turnLatencies.reduce((s, v) => s + v, 0) / turnLatencies.length)
      : 0;

  return {
    target: target.name,
    category: target.category,
    outcome,
    correct: outcome === "won",
    actualGuess,
    questionsRequired: askedTexts.length,
    wrongGuesses,
    wrongGuessCount: wrongGuesses.length,
    aiCallsConsumedByEngine,
    providerCounts,
    avgHttpLatencyMs: avgTurnLatencyMs,
    maxHttpLatencyMs: turnLatencies.length > 0 ? Math.max(...turnLatencies) : 0,
    totalDurationMs: Date.now() - startWall,
    questionIssues,
    haltReason,
    transcript,
  };
}

async function main() {
  const batchArgIdx = process.argv.indexOf("--batch");
  const batchNum = batchArgIdx !== -1 ? Number(process.argv[batchArgIdx + 1]) : 1;
  const targets = BATCHES[batchNum];
  if (!targets) {
    console.error(`Unknown batch ${batchNum}. Use --batch 1, 2, or 3.`);
    process.exit(1);
  }

  const progress = loadProgress();
  const completedKeys = new Set(progress.games.map((g) => `${g.category}::${g.target}`));

  // Completely isolated scratch databases (no pre-seeded test targets, no touching live leaderboard.db/knowledge.db)
  const dbPath = path.resolve(`server/evaluation/scratch-bench-b${batchNum}-sess.db`);
  const kbPath = path.resolve(`server/evaluation/scratch-bench-b${batchNum}-kb.db`);
  for (const p of [dbPath, `${dbPath}-wal`, `${dbPath}-shm`, kbPath, `${kbPath}-wal`, `${kbPath}-shm`]) {
    if (fs.existsSync(p)) fs.unlinkSync(p);
  }

  const { app, store, knowledgeBase } = createMindPeekApp({
    databasePath: dbPath,
    knowledgeDatabasePath: kbPath,
    disableRemoteSync: true,
    disableRateLimit: true,
    enableDiagnostics: true,
  });

  // Verify Rule 1 explicitly: NO test target may exist in initial KnowledgeBase
  for (const t of targets) {
    const preMatch = knowledgeBase.searchAlias(t.name, 3);
    if (preMatch.some((m) => isGuessCorrect(m.label, null, t))) {
      throw new Error(`Rule 1 violated: target ${t.name} already present in initial KB`);
    }
  }

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  const player = new IndependentTestPlayer();

  console.log(`\n=== Running MindPeek V3 Live Benchmark Batch ${batchNum} (${targets.length} subjects) ===\n`);

  try {
    for (const target of targets) {
      const key = `${target.category}::${target.name}`;
      if (completedKeys.has(key)) {
        console.log(`[SKIP ALREADY COMPLETED] ${target.category}: ${target.name}`);
        continue;
      }

      console.log(`▶ Starting [${target.category}] ${target.name}...`);
      const startPlayerCalls = player.apiRequestsConsumed;
      let gameResult;
      try {
        gameResult = await runSingleLiveGame({ baseUrl, target, player });
      } catch (err) {
        if (err?.isQuota || isQuotaError(err)) {
          progress.quotaHalted = true;
          progress.haltReason = err.message;
          saveProgress(progress);
          console.error(`⛔ QUOTA/RATE-LIMIT HALT: ${err.message}`);
          break;
        }
        throw err;
      }

      gameResult.batch = batchNum;
      gameResult.playerApiRequests = player.apiRequestsConsumed - startPlayerCalls;
      gameResult.completedAt = new Date().toISOString();

      progress.games.push(gameResult);
      if (gameResult.quotaHit) {
        progress.quotaHalted = true;
        progress.haltReason = gameResult.haltReason;
        saveProgress(progress);
        console.error(`⛔ ENGINE QUOTA/RATE-LIMIT HALT on ${target.name}: ${gameResult.haltReason}`);
        break;
      }

      saveProgress(progress);
      console.log(
        `  -> ${gameResult.correct ? "✅ CORRECT" : "❌ " + gameResult.outcome.toUpperCase()} | guess: ${gameResult.actualGuess || "none"} | Qs: ${gameResult.questionsRequired} | wrong: ${gameResult.wrongGuessCount} | engineAI: ${gameResult.aiCallsConsumedByEngine} | playerAPI: ${gameResult.playerApiRequests} | avgMs: ${gameResult.avgHttpLatencyMs}`
      );
      await sleep(750);
    }

    if (!progress.quotaHalted && !progress.completedBatches.includes(batchNum)) {
      progress.completedBatches.push(batchNum);
      saveProgress(progress);
    }
  } finally {
    store.close();
    knowledgeBase.close();
    server.close();
    for (const p of [dbPath, `${dbPath}-wal`, `${dbPath}-shm`, kbPath, `${kbPath}-wal`, `${kbPath}-shm`]) {
      try {
        if (fs.existsSync(p)) fs.unlinkSync(p);
      } catch {
        // Ignore cleanup handle lock
      }
    }
  }

  console.log(`\n=== Batch ${batchNum} finished. Saved to ${PROGRESS_FILE} ===`);
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) ===
    path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));

if (isMain) {
  main().catch((err) => {
    console.error("Benchmark fatal error:", err);
    process.exit(1);
  });
}
