import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import dotenv from "dotenv";
import Groq from "groq-sdk";

import { createMindPeekApp } from "../index.js";
import {
  detectQuestionIssue,
  generateNextTurn,
  MAX_QUESTIONS,
  normalizeEntityKey,
} from "../services/aiClient.js";

dotenv.config();

const BENCHMARK_CASES = [
  // Characters (3 common, 2 obscure)
  { category: "characters", name: "Lionel Messi", aliases: ["Messi", "Leo Messi"], tier: "common", hints: "Real living Argentine male footballer, won 2022 World Cup and 8 Ballon d'Or awards, plays for Inter Miami." },
  { category: "characters", name: "Spider-Man", aliases: ["Spiderman","Peter Parker"], tier: "common", hints: "Fictional Marvel Comics superhero Peter Parker from New York City (1962), bitten by a radioactive spider, shoots webs, wears red/blue costume; not X-Men, not Defenders." },
  { category: "characters", name: "Albert Einstein", aliases: ["Einstein"], tier: "common", hints: "Real deceased German-born theoretical physicist (1879-1955), did key physics work in the 20th century (1905 relativity E=mc^2, 1921 Nobel Prize), wild white hair." },
  { category: "characters", name: "Ada Lovelace", aliases: ["Augusta Ada King"], tier: "obscure", hints: "Real 19th-century English female mathematician, daughter of Lord Byron, wrote first computer algorithm for Babbage's Analytical Engine." },
  { category: "characters", name: "Hercule Poirot", aliases: ["Poirot"], tier: "obscure", hints: "Fictional Belgian detective with a curled mustache created by Agatha Christie." },

  // Animals (3 common, 2 obscure)
  { category: "animals", name: "Lion", aliases: ["African Lion", "Panthera leo"], tier: "common", hints: "Large African wild cat mammal, carnivorous, males have manes, lives in prides in savannas." },
  { category: "animals", name: "Penguin", aliases: ["Emperor Penguin"], tier: "common", hints: "Flightless black-and-white aquatic bird mostly in the Southern Hemisphere / Antarctica, swims well." },
  { category: "animals", name: "Octopus", aliases: [], tier: "common", hints: "Marine invertebrate cephalopod with 8 arms, 3 hearts, blue blood, high intelligence, squirts ink." },
  { category: "animals", name: "Axolotl", aliases: ["Mexican walking fish"], tier: "obscure", hints: "Neotenic pink/dark aquatic salamander amphibian native to Lake Xochimilco in Mexico with feathery external gills." },
  { category: "animals", name: "Pangolin", aliases: ["Scaly anteater"], tier: "obscure", hints: "Nocturnal mammal covered in keratin scales that curls into a ball and eats ants/termites in Africa and Asia." },

  // Objects (3 common, 2 obscure)
  { category: "objects", name: "Smartphone", aliases: ["Mobile phone", "Cell phone", "iPhone"], tier: "common", hints: "Handheld electronic touchscreen device used daily for calls, apps, camera, and internet." },
  { category: "objects", name: "Bicycle", aliases: ["Bike"], tier: "common", hints: "Human-powered two-wheeled pedal vehicle with handlebars and chain, non-electric standard form." },
  { category: "objects", name: "Umbrella", aliases: [], tier: "common", hints: "Handheld folding canopy made of fabric and ribs used to shelter from rain or sun." },
  { category: "objects", name: "Sextant", aliases: [], tier: "obscure", hints: "Traditional brass maritime navigation instrument measuring angle between a celestial body and the horizon." },
  { category: "objects", name: "Theremin", aliases: [], tier: "obscure", hints: "Early electronic musical instrument invented by Leon Theremin in 1920, played without physical contact using two antennas." },

  // Places (3 common, 2 obscure)
  { category: "places", name: "Eiffel Tower", aliases: ["Tour Eiffel"], tier: "common", hints: "Iconic wrought-iron lattice tower landmark in Paris, France built in 1889." },
  { category: "places", name: "Japan", aliases: [], tier: "common", hints: "Island country in East Asia, capital Tokyo, known for Mount Fuji, sushi, anime." },
  { category: "places", name: "Grand Canyon", aliases: [], tier: "common", hints: "Massive steep-sided natural gorge carved by the Colorado River in Arizona, USA." },
  { category: "places", name: "Machu Picchu", aliases: [], tier: "obscure", hints: "15th-century Inca citadel ruin high in the Andes Mountains of Peru." },
  { category: "places", name: "Lake Baikal", aliases: ["Baikal"], tier: "obscure", hints: "World's deepest and oldest freshwater rift lake located in Siberia, Russia." },

  // Movies & TV (3 common, 2 obscure)
  { category: "movies", name: "Titanic", aliases: [], tier: "common", hints: "1997 James Cameron live-action romantic disaster film starring Leonardo DiCaprio and Kate Winslet about the sinking ship." },
  { category: "movies", name: "Breaking Bad", aliases: [], tier: "common", hints: "American live-action crime drama TV series (2008-2013) about high school chemistry teacher Walter White making meth." },
  { category: "movies", name: "Spirited Away", aliases: ["Sen to Chihiro no Kamikakushi"], tier: "common", hints: "2001 Japanese animated Studio Ghibli fantasy film by Hayao Miyazaki about girl Chihiro trapped in a spirit world." },
  { category: "movies", name: "12 Angry Men", aliases: ["Twelve Angry Men"], tier: "obscure", hints: "1957 black-and-white American courtroom drama movie set mostly in one jury room deciding a murder verdict." },
  { category: "movies", name: "Parasite", aliases: ["Gisaengchung"], tier: "obscure", hints: "2019 South Korean black comedy thriller film directed by Bong Joon-ho that won the Best Picture Oscar." },

  // Brands (3 common, 2 obscure)
  { category: "brands", name: "Apple", aliases: ["Apple Inc"], tier: "common", hints: "American technology brand founded by Steve Jobs, Wozniak, Wayne; bitten apple logo; makes iPhone and Mac." },
  { category: "brands", name: "Nike", aliases: [], tier: "common", hints: "American sportswear and footwear brand with the Swoosh logo and 'Just Do It'." },
  { category: "brands", name: "Lego", aliases: ["The Lego Group"], tier: "common", hints: "Danish toy brand famous for interlocking plastic building bricks, founded in 1932." },
  { category: "brands", name: "Patagonia", aliases: [], tier: "obscure", hints: "American outdoor clothing and gear brand founded by Yvon Chouinard known for environmental activism and mountain silhouette logo." },
  { category: "brands", name: "Bang & Olufsen", aliases: ["B&O", "Bang and Olufsen"], tier: "obscure", hints: "Danish luxury consumer electronics brand founded in 1925 famous for minimalist sculptural speakers and audio systems." },

  // Food (3 common, 2 obscure)
  { category: "food", name: "Pizza", aliases: ["Neapolitan Pizza"], tier: "common", hints: "Savory hot Italian dish with baked flatbread crust, tomato sauce, mozzarella cheese, and toppings." },
  { category: "food", name: "Sushi", aliases: [], tier: "common", hints: "Japanese dish of vinegared rice combined with raw or cooked fish, seaweed, and vegetables, typically served cold/room temp." },
  { category: "food", name: "Croissant", aliases: [], tier: "common", hints: "Crescent-shaped flaky French laminated yeast pastry made with lots of butter." },
  { category: "food", name: "Durian", aliases: [], tier: "obscure", hints: "Large spiky Southeast Asian tropical fruit infamous for its pungent strong odor and creamy yellow custardy flesh." },
  { category: "food", name: "Kimchi", aliases: [], tier: "obscure", hints: "Traditional Korean spicy fermented side dish made primarily from napa cabbage and Korean radish with chili and garlic." },

  // Anything (3 common, 2 obscure)
  { category: "anything", name: "Chess", aliases: [], tier: "common", hints: "Two-player abstract strategy board game played on an 8x8 checkered board with king, queen, rooks, knights, pawns." },
  { category: "anything", name: "Bitcoin", aliases: ["BTC"], tier: "common", hints: "First decentralized digital cryptocurrency created in 2009 under pseudonym Satoshi Nakamoto using blockchain." },
  { category: "anything", name: "Solar Eclipse", aliases: ["Eclipse"], tier: "common", hints: "Astronomical event when the Moon passes directly between the Earth and Sun, casting a shadow on Earth." },
  { category: "anything", name: "Voyager 1", aliases: ["Voyager One"], tier: "obscure", hints: "NASA space probe launched in 1977, farthest human-made object from Earth, carrying the Golden Record into interstellar space." },
  { category: "anything", name: "Origami", aliases: [], tier: "obscure", hints: "Traditional Japanese art of folding paper into intricate figures without cutting or gluing." },
];

const groq = new Groq({ apiKey: process.env.GROQ_API_KEY, maxRetries: 0 });

const VALID_SIM_ANSWERS = ["Yes", "No", "Probably", "Probably Not", "Don't Know"];

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseSimulatedAnswer(rawText) {
  const cleaned = String(rawText || "")
    .trim()
    .replace(/^["'`]+|["'`.!,:;]+$/g, "")
    .toLowerCase();
  if (cleaned === "yes" || cleaned.startsWith("yes")) return "Yes";
  if (cleaned === "probably not" || cleaned.startsWith("probably not")) return "Probably Not";
  if (cleaned === "probably" || cleaned.startsWith("probably")) return "Probably";
  if (cleaned === "don't know" || cleaned === "dont know" || cleaned.includes("don't know")) {
    return "Don't Know";
  }
  if (cleaned === "no" || cleaned.startsWith("no")) return "No";
  return null;
}

function isGuessMatch(guessText, articleLabel, target) {
  const candidates = [guessText, articleLabel].filter(Boolean).map(normalizeEntityKey);
  const targetKeys = [target.name, ...(target.aliases || [])].map(normalizeEntityKey);
  for (const c of candidates) {
    if (!c) continue;
    for (const t of targetKeys) {
      if (c === t) return true;
      if (c.length >= 5 && t.length >= 5 && (c.includes(t) || t.includes(c))) {
        return true;
      }
    }
  }
  return false;
}

async function simulatePlayerAnswer(target, question) {
  const playerSystem = `You are playing 20 Questions as the human thinking of the Secret. Even if the question contains "or" choices, answer Yes if ANY option fits the Secret, No if none fit, Probably if likely, Probably Not if unlikely, Don't Know only if truly unknowable.
NEVER answer with nouns like "Science" or "Comic Book".
Example:
Question: Is it known for movies or comics?
Allowed output: Yes
Reply ONLY with one of: Yes | No | Probably | Probably Not | Don't Know`;
  const playerPrompt = `Secret: ${target.name}\nFacts: ${target.hints}\nQuestion: ${question}\nAllowed output:`;

  // Primary: fast isolated allam-2-7b (keeps Gemini and primary Groq fallback quotas clean)
  for (let attempt = 0; attempt < 2; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const completion = await Promise.race([
        groq.chat.completions.create(
          {
            model: "allam-2-7b",
            messages: [
              { role: "system", content: playerSystem },
              { role: "user", content: playerPrompt },
            ],
            temperature: 0,
            max_tokens: 10,
          },
          { signal: controller.signal }
        ),
        new Promise((_, reject) => setTimeout(() => reject(new Error("Sim timeout")), 5500)),
      ]);
      const parsed = parseSimulatedAnswer(completion?.choices?.[0]?.message?.content);
      if (parsed) return parsed;
    } catch (err) {
      if (err?.status === 429) {
        await sleep(900);
      } else {
        await sleep(200);
      }
    } finally {
      clearTimeout(timer);
    }
  }

  // Backup: gpt-oss-20b if allam-2-7b ever fails
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const completion = await Promise.race([
      groq.chat.completions.create(
        {
          model: "openai/gpt-oss-20b",
          messages: [
            { role: "system", content: `${playerSystem} Return JSON {"answer":"..."}.` },
            { role: "user", content: playerPrompt },
          ],
          temperature: 0.1,
          max_tokens: 140,
          response_format: { type: "json_object" },
          reasoning_effort: "low",
        },
        { signal: controller.signal }
      ),
      new Promise((_, reject) => setTimeout(() => reject(new Error("Sim timeout")), 5500)),
    ]);
    const parsed = JSON.parse(completion?.choices?.[0]?.message?.content || "{}");
    if (VALID_SIM_ANSWERS.includes(parsed?.answer)) {
      return parsed.answer;
    }
  } catch {
    // fallback below
  } finally {
    clearTimeout(timer);
  }
  return "Don't Know";
}

async function postJson(baseUrl, route, body) {
  const res = await fetch(`${baseUrl}${route}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30000),
  });
  const json = await res.json();
  return { status: res.status, json };
}

async function runFallbackBenchmark() {
  const modes = [
    { label: "500", fn: async () => { const e = new Error("500"); e.status = 500; throw e; } },
    { label: "timeout", fn: async () => { const e = new Error("Timeout"); e.name = "AbortError"; throw e; } },
    { label: "429", fn: async () => { const e = new Error("429 RESOURCE_EXHAUSTED"); e.status = 429; throw e; } },
  ];
  let ok = 0;
  for (let i = 0; i < 6; i++) {
    const mode = modes[i % modes.length];
    try {
      const turn = await generateNextTurn(
        {
          category: "animals",
          answers: [{ question: "Is it a mammal?", answer: "Yes" }],
          rejectedGuesses: [],
          maxQuestions: MAX_QUESTIONS,
        },
        { callGeminiFn: mode.fn, timeoutMs: 8000 }
      );
      if (turn.fallbackUsed && turn.provider.startsWith("groq:")) {
        ok++;
      }
    } catch {
      // counted as fallback miss
    }
    await sleep(300);
  }
  return { attempts: 6, successes: ok, ratePct: +((ok / 6) * 100).toFixed(1) };
}

async function main() {
  const args = process.argv.slice(2);
  const fromArg = args.indexOf("--from");
  const toArg = args.indexOf("--to");
  const reset = args.includes("--reset");
  const startIdx = fromArg !== -1 ? Number(args[fromArg + 1]) : 0;
  const endIdx = toArg !== -1 ? Number(args[toArg + 1]) : BENCHMARK_CASES.length;
  const progressFile = path.resolve("server/tests/sim-progress.json");

  let existingData = { games: {}, latencies: [], repeatedQuestions: 0, totalQuestions: 0, naturalFallbacks: 0, naturalFallbackSuccesses: 0, questionBankFallbacks: 0 };
  if (!reset && startIdx > 0 && fs.existsSync(progressFile)) {
    existingData = JSON.parse(fs.readFileSync(progressFile, "utf8"));
  }

  const { app, store } = createMindPeekApp({
    databasePath: ":memory:",
    disableRateLimit: true,
    imageLookupFn: async () => ({ imageUrl: null, summary: null, wikiUrl: null }),
  });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  const allLatencies = [...existingData.latencies];
  let totalQuestionsAsked = existingData.totalQuestions;
  let totalRepeatedQuestions = existingData.repeatedQuestions;
  let naturalFallbacks = existingData.naturalFallbacks;
  let naturalFallbackSuccesses = existingData.naturalFallbackSuccesses;
  let questionBankFallbacks = existingData.questionBankFallbacks;

  console.log(`Starting real AI simulation games [${startIdx}..${endIdx}) out of ${BENCHMARK_CASES.length}...`);

  try {
    for (let idx = startIdx; idx < endIdx; idx++) {
      const target = BENCHMARK_CASES[idx];
      const askedQuestions = [];
      let won = false;
      let finalGuess = null;
      let wrongGuesses = 0;
      let gameIncomplete = false;
      const providersUsed = new Set();

      const tStart = Date.now();
      const startRes = await postJson(baseUrl, "/api/game/start", {
        category: target.category,
      });
      allLatencies.push(Date.now() - tStart);

      if (startRes.status !== 201) {
        console.log(`[${idx + 1}/${BENCHMARK_CASES.length}] ${target.name} -> START FAILED (${startRes.status})`);
        existingData.games[idx] = { target, won: false, incomplete: true, questions: 0, wrongGuesses: 0 };
        continue;
      }

      const { sessionId, sessionToken } = startRes.json;
      let currentTurn = startRes.json;

      for (let guard = 0; guard < 28; guard++) {
        if (currentTurn.provider) {
          providersUsed.add(currentTurn.provider);
          if (currentTurn.provider === "fallback:question-bank") {
            questionBankFallbacks++;
          } else if (currentTurn.provider.startsWith("groq:")) {
            naturalFallbacks++;
            naturalFallbackSuccesses++;
          }
        }

        if (currentTurn.status === "won") {
          won = true;
          break;
        }
        if (currentTurn.status === "lost") {
          won = false;
          break;
        }

        if (currentTurn.type === "guess") {
          finalGuess = currentTurn.guess;
          const matched = isGuessMatch(currentTurn.guess, currentTurn.articleLabel, target);
          const tGuess = Date.now();
          const guessRes = await postJson(baseUrl, "/api/game/guess", {
            sessionId,
            sessionToken,
            confirmed: matched,
          });
          allLatencies.push(Date.now() - tGuess);

          if (guessRes.status !== 200) {
            gameIncomplete = true;
            break;
          }
          if (guessRes.json.won) {
            won = true;
            break;
          }
          wrongGuesses = guessRes.json.wrongGuesses ?? wrongGuesses + 1;
          if (guessRes.json.status === "lost") {
            won = false;
            break;
          }
          currentTurn = guessRes.json;
          await sleep(600);
          continue;
        }

        const qText = currentTurn.question;
        if (!qText) {
          gameIncomplete = true;
          break;
        }

        if (detectQuestionIssue(qText, askedQuestions)) {
          totalRepeatedQuestions++;
        }

        const playerAnswer = await simulatePlayerAnswer(target, qText);
        askedQuestions.push({ question: qText, answer: playerAnswer });
        totalQuestionsAsked++;
        if (askedQuestions.length % 5 === 0) {
          console.log(`  ..[${idx + 1}] Q${askedQuestions.length}: ${qText} -> ${playerAnswer} (${currentTurn.provider})`);
        }

        await sleep(currentTurn.provider?.startsWith("groq:") ? 1200 : 2900);
        const tAns = Date.now();
        const ansRes = await postJson(baseUrl, "/api/game/answer", {
          sessionId,
          sessionToken,
          answer: playerAnswer,
        });
        allLatencies.push(Date.now() - tAns);

        if (ansRes.status !== 200) {
          gameIncomplete = true;
          break;
        }
        currentTurn = ansRes.json;
      }

      const qCount = askedQuestions.length;
      const statusLabel = gameIncomplete ? "INCOMPLETE" : won ? "WON" : "LOST";
      console.log(
        `[${idx + 1}/${BENCHMARK_CASES.length}] (${target.category}/${target.tier}) ${target.name} => ${statusLabel} in ${qCount}Q | wrongGuesses=${wrongGuesses} | lastGuess=${finalGuess || "-"} | providers=${[...providersUsed].join(",")}`
      );

      existingData.games[idx] = {
        target,
        won,
        incomplete: gameIncomplete,
        questions: qCount,
        wrongGuesses,
        finalGuess,
        history: askedQuestions,
      };
      existingData.latencies = allLatencies;
      existingData.totalQuestions = totalQuestionsAsked;
      existingData.repeatedQuestions = totalRepeatedQuestions;
      existingData.naturalFallbacks = naturalFallbacks;
      existingData.naturalFallbackSuccesses = naturalFallbackSuccesses;
      existingData.questionBankFallbacks = questionBankFallbacks;
      fs.writeFileSync(progressFile, JSON.stringify(existingData), "utf8");

      await sleep(1200);
    }

    if (endIdx < BENCHMARK_CASES.length) {
      console.log(`Batch [${startIdx}..${endIdx}) complete and saved to sim-progress.json.`);
      return;
    }

    const results = BENCHMARK_CASES.map((_, i) => existingData.games[i]).filter(Boolean);
    const fallbackStress = await runFallbackBenchmark();

    const completed = results.filter((r) => !r.incomplete);
    const wins = completed.filter((r) => r.won);
    const common = completed.filter((r) => r.target.tier === "common");
    const obscure = completed.filter((r) => r.target.tier === "obscure");

    const byCategory = {};
    for (const r of completed) {
      const cat = r.target.category;
      byCategory[cat] ??= { total: 0, wins: 0, questions: 0 };
      byCategory[cat].total++;
      if (r.won) byCategory[cat].wins++;
      byCategory[cat].questions += r.questions;
    }

    const avgLatencyMs =
      allLatencies.length > 0
        ? Math.round(allLatencies.reduce((a, b) => a + b, 0) / allLatencies.length)
        : 0;
    const avgQuestionsAll =
      completed.length > 0
        ? +(completed.reduce((s, r) => s + r.questions, 0) / completed.length).toFixed(2)
        : 0;
    const avgQuestionsWins =
      wins.length > 0
        ? +(wins.reduce((s, r) => s + r.questions, 0) / wins.length).toFixed(2)
        : 0;

    const summary = {
      totalGames: results.length,
      completedGames: completed.length,
      incompleteGames: results.length - completed.length,
      wins: wins.length,
      correctGuessingPct: +((wins.length / Math.max(completed.length, 1)) * 100).toFixed(1),
      commonPct: +((common.filter((r) => r.won).length / Math.max(common.length, 1)) * 100).toFixed(1),
      obscurePct: +((obscure.filter((r) => r.won).length / Math.max(obscure.length, 1)) * 100).toFixed(1),
      avgQuestionsAll,
      avgQuestionsWins,
      avgApiResponseMs: avgLatencyMs,
      totalQuestionsAsked,
      repeatedQuestions: totalRepeatedQuestions,
      repeatedQuestionPct: +(
        (totalRepeatedQuestions / Math.max(totalQuestionsAsked, 1)) * 100
      ).toFixed(2),
      naturalFallbacks,
      naturalFallbackSuccesses,
      questionBankFallbacks,
      simulatedFallbackStress: fallbackStress,
      byCategory,
      misses: completed
        .filter((r) => !r.won)
        .map((r) => ({
          name: r.target.name,
          category: r.target.category,
          tier: r.target.tier,
          questions: r.questions,
          wrongGuesses: r.wrongGuesses,
          finalGuess: r.finalGuess,
          sampleHistory: r.history.slice(-5),
        })),
    };

    const outPath = path.resolve("server/tests/last-simulation-report.json");
    fs.writeFileSync(outPath, JSON.stringify(summary, null, 2), "utf8");
    console.log("\n=== SIMULATION SUMMARY ===");
    console.log(JSON.stringify(summary, null, 2));
  } finally {
    store.close();
    await new Promise((resolve) => server.close(resolve));
  }
}

main().catch((err) => {
  console.error("Simulation failed:", err);
  process.exit(1);
});
