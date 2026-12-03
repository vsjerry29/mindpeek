import { propagateImplications } from "../engine/questionGraph.js";
import { evaluateQuestionQualityGate } from "../engine/questionQualityGate.js";
import { ExternalKnowledgeRetriever } from "../knowledge/externalRetriever.js";
import { KnowledgeBase } from "../knowledge/importer.js";
import { seedKnowledgeBase } from "../knowledge/seedData.js";
import { HybridEngine } from "../services/hybridEngine.js";

function createSeededRng(seed = 20261203) {
  let state = seed >>> 0;
  return function nextRandom() {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

/**
 * Open-world DEV cases (none present in seedData.js; spans all 8 categories).
 */
export const ADVERSARIAL_DEV_CASES = [
  {
    id: "dev_char_shelby",
    label: "Tommy Shelby",
    category: "characters",
    condition: "open_world_fictional_tv_live_action_missing_from_db",
    aliases: ["Thomas Shelby"],
    summary: "British fictional crime boss in the television series Peaky Blinders.",
    attributes: {
      human: false,
      fictional: true,
      human_species: true,
      live_action: true,
      animated: false,
      tv_series: true,
      movie: false,
      male: true,
      villain_antagonist: false,
      criminal_role: true,
      supernatural_powers: false,
      origin_europe: true,
      origin_uk: true,
      historical: false,
    },
    sparseDiscovery: true,
    distractors: [
      {
        label: "Billy Kimber",
        summary: "Fictional British gangster antagonist in Peaky Blinders.",
        attributes: {
          human: false,
          fictional: true,
          human_species: true,
          live_action: true,
          tv_series: true,
          male: true,
          criminal_role: true,
          villain_antagonist: true,
          origin_europe: true,
          origin_uk: true,
        },
      },
    ],
    dynamicSplit: {
      question: "Does this character lead a Birmingham family gang?",
      entityAnswers: { tommyshelby: true, billykimber: false },
    },
  },
  {
    id: "dev_char_goodall",
    label: "Jane Goodall",
    category: "characters",
    condition: "open_world_real_person_missing_from_db",
    aliases: ["Dr Jane Goodall"],
    summary: "British primatologist and anthropologist famous for studying chimpanzees.",
    attributes: {
      human: true,
      fictional: false,
      human_species: true,
      male: false,
      currently_alive: true,
      scientist: true,
      actor: false,
      athlete: false,
      musician: false,
      origin_europe: true,
      origin_uk: true,
      animal: false,
    },
  },
  {
    id: "dev_anim_okapi",
    label: "Okapi",
    category: "animals",
    condition: "open_world_missing_sparse_external",
    aliases: ["Forest giraffe"],
    summary: "Herbivorous forest mammal native to the Democratic Republic of the Congo.",
    attributes: {
      animal: true,
      mammal: true,
      bird: false,
      reptile: false,
      marine: false,
      land_animal: true,
      predator: false,
      herbivore: true,
      carnivore: false,
      domestic_pet: false,
      has_horns_antlers: true,
      nocturnal: false,
      large_size: true,
      small_size: false,
      origin_africa: true,
    },
    sparseDiscovery: true,
  },
  {
    id: "dev_obj_calipers",
    label: "Vernier Caliper",
    category: "objects",
    condition: "open_world_technical_tool_missing_from_db",
    aliases: ["Calipers"],
    summary: "Precision hand instrument used to measure internal and external dimensions.",
    attributes: {
      physical_object: true,
      electronic: false,
      handheld: true,
      tool_instrument: true,
      measuring_tool: true,
      construction_tool: true,
      kitchen_item: false,
      household_item: false,
      worn_on_body: false,
      metallic: true,
      musical: false,
      ancient_pre1900: true,
    },
    noisyAnswers: true,
  },
  {
    id: "dev_place_reykjavik",
    label: "Reykjavik",
    category: "places",
    condition: "open_world_nordic_island_cold_city",
    aliases: ["Reykjavík"],
    summary: "Capital and largest city of Iceland.",
    attributes: {
      man_made: true,
      country: false,
      city: true,
      natural_wonder: false,
      island_place: true,
      cold_climate: true,
      water_body: false,
      mountain: false,
      ancient_pre1900: false,
      origin_europe: true,
      origin_nordic: true,
    },
  },
  {
    id: "dev_mov_chernobyl",
    label: "Chernobyl",
    category: "movies",
    condition: "open_world_miniseries_vs_movie_skew",
    aliases: ["Chernobyl HBO"],
    summary: "2019 historical drama television miniseries about the nuclear disaster.",
    attributes: {
      movie: false,
      tv_series: true,
      animated: false,
      live_action: true,
      origin_europe: true,
      origin_uk: true,
      origin_north_america: true,
      language_english: true,
      released_after_2010: true,
      genre_drama: true,
      genre_comedy: false,
      genre_action_thriller: true,
      urban_realistic_setting: true,
    },
  },
  {
    id: "dev_brand_leica",
    label: "Leica",
    category: "brands",
    condition: "open_world_european_camera_optics_brand",
    aliases: ["Leica Camera"],
    summary: "German optics and high-precision camera manufacturer.",
    attributes: {
      tech_brand: true,
      automotive_brand: false,
      apparel_brand: false,
      food_brand: false,
      outdoor_gear: false,
      watch_jewelry: false,
      origin_europe: true,
      origin_germany: true,
      origin_north_america: false,
    },
  },
  {
    id: "dev_food_bibimbap",
    label: "Bibimbap",
    category: "food",
    condition: "open_world_korean_savory_dish",
    aliases: ["Korean Mixed Rice"],
    summary: "Korean warm rice bowl topped with vegetables, chili paste, and meat.",
    attributes: {
      sweet: false,
      savory: true,
      spicy: true,
      beverage: false,
      baked_bread_pastry: false,
      cooked_hot: true,
      origin_asia: true,
      origin_korea: true,
      origin_india: false,
      origin_japan: false,
    },
    providerFailureTest: true,
  },
  {
    id: "dev_any_photosynthesis",
    label: "Photosynthesis",
    category: "anything",
    condition: "open_world_abstract_scientific_phenomenon",
    aliases: ["Light Reaction"],
    summary: "Biological process used by plants to convert light energy into chemical fuel.",
    attributes: {
      human: false,
      animal: false,
      physical_object: false,
      abstract_concept: true,
      scientific_phenomenon: true,
      psychological_effect: false,
    },
  },
  {
    id: "dev_char_samus",
    label: "Samus Aran",
    category: "characters",
    condition: "open_world_video_game_hero_missing_from_db",
    aliases: ["Samus"],
    summary: "Fictional bounty hunter protagonist of the Metroid video game series.",
    attributes: {
      human: false,
      fictional: true,
      human_species: true,
      live_action: false,
      animated: true,
      video_game_character: true,
      tv_series: false,
      movie: false,
      male: false,
      hero_protagonist: true,
      villain_antagonist: false,
      supernatural_powers: false,
      origin_asia: true,
      origin_japan: true,
    },
  },
  {
    id: "dev_obj_astrolabe",
    label: "Astrolabe",
    category: "objects",
    condition: "open_world_ancient_navigation_device",
    aliases: ["Planispheric Astrolabe"],
    summary: "Ancient astronomical handheld instrument used for measuring altitude of stars.",
    attributes: {
      physical_object: true,
      electronic: false,
      handheld: true,
      tool_instrument: true,
      measuring_tool: true,
      construction_tool: false,
      kitchen_item: false,
      household_item: false,
      worn_on_body: false,
      metallic: true,
      musical: false,
      ancient_pre1900: true,
    },
  },
  {
    id: "dev_food_focaccia",
    label: "Focaccia",
    category: "food",
    condition: "open_world_baked_bread_europe",
    aliases: ["Italian Flatbread"],
    summary: "Flat oven-baked Italian yeast bread topped with olive oil and herbs.",
    attributes: {
      sweet: false,
      savory: true,
      spicy: false,
      beverage: false,
      baked_bread_pastry: true,
      cooked_hot: true,
      origin_europe: true,
    },
  },
];

/**
 * Strictly held-out adversarial cases across all 8 categories (never used during tuning).
 */
export const ADVERSARIAL_HELDOUT_CASES = [
  {
    id: "held_char_homelander",
    label: "Homelander",
    category: "characters",
    condition: "heldout_fictional_live_action_villain",
    aliases: ["John Gillman"],
    summary: "Main supervillain antagonist in the live-action television series The Boys.",
    attributes: {
      human: false,
      fictional: true,
      human_species: true,
      live_action: true,
      animated: false,
      tv_series: true,
      movie: false,
      male: true,
      villain_antagonist: true,
      hero_protagonist: false,
      supernatural_powers: true,
      origin_north_america: true,
      origin_us: true,
    },
    sparseDiscovery: true,
  },
  {
    id: "held_char_cvraman",
    label: "C. V. Raman",
    category: "characters",
    condition: "heldout_real_indian_nobel_scientist",
    aliases: ["Chandrasekhara Venkata Raman"],
    summary: "Indian physicist who discovered the Raman scattering effect.",
    attributes: {
      human: true,
      fictional: false,
      human_species: true,
      male: true,
      currently_alive: false,
      historical: true,
      scientist: true,
      actor: false,
      athlete: false,
      origin_asia: true,
      origin_india: true,
      origin_south_india: true,
    },
  },
  {
    id: "held_anim_capybara",
    label: "Capybara",
    category: "animals",
    condition: "heldout_herbivorous_mammal_water",
    aliases: ["Hydrochoerus hydrochaeris"],
    summary: "Largest living rodent native to South America, living near water.",
    attributes: {
      animal: true,
      mammal: true,
      bird: false,
      reptile: false,
      marine: false,
      land_animal: true,
      predator: false,
      herbivore: true,
      carnivore: false,
      domestic_pet: false,
      has_horns_antlers: false,
      large_size: false,
      small_size: true,
    },
    noisyAnswers: true,
  },
  {
    id: "held_obj_telescope",
    label: "Telescope",
    category: "objects",
    condition: "heldout_optical_instrument",
    aliases: ["Refracting Telescope"],
    summary: "Optical instrument designed to observe distant celestial objects.",
    attributes: {
      physical_object: true,
      electronic: false,
      handheld: false,
      tool_instrument: true,
      measuring_tool: false,
      household_item: false,
      worn_on_body: false,
      metallic: true,
      musical: false,
      ancient_pre1900: true,
    },
  },
  {
    id: "held_place_petra",
    label: "Petra",
    category: "places",
    condition: "heldout_ancient_rock_city",
    aliases: ["Al-Khazneh Petra"],
    summary: "Historic archaeological city carved into rose sandstone cliffs in Jordan.",
    attributes: {
      man_made: true,
      country: false,
      city: true,
      natural_wonder: false,
      island_place: false,
      cold_climate: false,
      water_body: false,
      mountain: false,
      ancient_pre1900: true,
      origin_asia: true,
    },
  },
  {
    id: "held_mov_inthemood",
    label: "In the Mood for Love",
    category: "movies",
    condition: "heldout_east_asian_live_action_film",
    aliases: ["Hua yang nian hua"],
    summary: "2000 Hong Kong romantic drama film directed by Wong Kar-wai.",
    attributes: {
      movie: true,
      tv_series: false,
      animated: false,
      live_action: true,
      origin_asia: true,
      origin_india: false,
      origin_north_america: false,
      language_english: false,
      released_before_1995: false,
      released_after_2010: false,
      genre_drama: true,
      genre_comedy: false,
      genre_action_thriller: false,
      urban_realistic_setting: true,
    },
  },
  {
    id: "held_brand_patagonia",
    label: "Patagonia",
    category: "brands",
    condition: "heldout_us_outdoor_gear_brand",
    aliases: ["Patagonia Inc"],
    summary: "American outdoor clothing and mountain gear company.",
    attributes: {
      tech_brand: false,
      automotive_brand: false,
      apparel_brand: true,
      outdoor_gear: true,
      food_brand: false,
      watch_jewelry: false,
      origin_north_america: true,
      origin_us: true,
    },
  },
  {
    id: "held_food_tiramisu",
    label: "Tiramisu",
    category: "food",
    condition: "heldout_italian_sweet_dessert",
    aliases: ["Tiramisù"],
    summary: "Italian coffee-flavoured sweet layered dessert.",
    attributes: {
      sweet: true,
      savory: false,
      spicy: false,
      beverage: false,
      baked_bread_pastry: false,
      cooked_hot: false,
      origin_europe: true,
    },
  },
  {
    id: "held_any_placebo",
    label: "Placebo Effect",
    category: "anything",
    condition: "heldout_psychological_concept",
    aliases: ["Placebo response"],
    summary: "Beneficial clinical or psychological response triggered by an inert treatment.",
    attributes: {
      human: false,
      animal: false,
      physical_object: false,
      abstract_concept: true,
      scientific_phenomenon: true,
      psychological_effect: true,
    },
    providerFailureTest: true,
  },
  {
    id: "held_anim_falcon",
    label: "Peregrine Falcon",
    category: "animals",
    condition: "heldout_fast_flying_predator_bird",
    aliases: ["Duck hawk"],
    summary: "Cosmopolitan bird of prey known as the fastest animal in a dive.",
    attributes: {
      animal: true,
      mammal: false,
      bird: true,
      reptile: false,
      marine: false,
      land_animal: false,
      predator: true,
      herbivore: false,
      carnivore: true,
      domestic_pet: false,
      large_size: false,
      small_size: true,
    },
  },
  {
    id: "held_place_banff",
    label: "Banff National Park",
    category: "places",
    condition: "heldout_cold_mountain_park_canada",
    aliases: ["Banff"],
    summary: "Canada's oldest national park located in the Rocky Mountains.",
    attributes: {
      man_made: false,
      country: false,
      city: false,
      natural_wonder: true,
      island_place: false,
      cold_climate: true,
      water_body: true,
      mountain: true,
      origin_north_america: true,
      origin_canada: true,
    },
  },
  {
    id: "held_brand_omega",
    label: "Omega SA",
    category: "brands",
    condition: "heldout_swiss_watchmaker",
    aliases: ["Omega Watches"],
    summary: "Swiss luxury watchmaker based in Biel/Bienne.",
    attributes: {
      tech_brand: false,
      automotive_brand: false,
      apparel_brand: true,
      watch_jewelry: true,
      outdoor_gear: false,
      food_brand: false,
      origin_europe: true,
    },
  },
];

export function simulateAdversarialAnswer(testCase, attribute, { noisy = false, rng }) {
  const expanded = {};
  for (const [k, v] of Object.entries(testCase.attributes || {})) {
    expanded[k] = v ? "YES" : "NO";
  }
  const propagated = propagateImplications(expanded);

  let boolVal;
  if (typeof testCase.attributes?.[attribute] === "boolean") {
    boolVal = testCase.attributes[attribute];
  } else if (propagated[attribute] === "YES") {
    boolVal = true;
  } else if (propagated[attribute] === "NO") {
    boolVal = false;
  } else {
    return "Don't Know";
  }

  if (noisy) {
    const r = rng();
    if (r < 0.08) return "Don't Know";
    if (r < 0.24) return boolVal ? "Probably" : "Probably Not";
  }
  return boolVal ? "Yes" : "No";
}

function makeMockOpenWorldProposeFn(testCase) {
  let calls = 0;
  return async ({ answers, rejectedGuesses }) => {
    calls++;
    const fullAttrs = { ...testCase.attributes };
    const sparseAttrs = {};
    let kept = 0;
    for (const [k, v] of Object.entries(fullAttrs)) {
      if (testCase.sparseDiscovery && kept >= 2) break;
      sparseAttrs[k] = v;
      kept++;
    }

    const candidates = [
      {
        label: testCase.label,
        aliases: testCase.aliases || [],
        summary: testCase.summary,
        wikipediaTitle: testCase.label,
        attributes: sparseAttrs,
      },
    ];
    for (const dist of testCase.distractors || []) {
      if (!(rejectedGuesses || []).includes(dist.label)) {
        candidates.push({
          label: dist.label,
          summary: dist.summary,
          wikipediaTitle: dist.label,
          attributes: dist.attributes,
        });
      }
    }

    const candidateQuestions = [];
    if (testCase.dynamicSplit && answers.length >= 3) {
      candidateQuestions.push({
        question: testCase.dynamicSplit.question,
        attributeHint: `dyn_${testCase.id}`,
        topic: "trait",
        entityAnswers: testCase.dynamicSplit.entityAnswers,
      });
    }

    return {
      provider: testCase.providerFailureTest
        ? "groq:openai/gpt-oss-120b"
        : "gemini:gemini-3.5-flash-lite",
      fallbackUsed: Boolean(testCase.providerFailureTest),
      providerErrors: testCase.providerFailureTest
        ? ["gemini: 429 Too Many Requests"]
        : [],
      latencyMs: 14,
      searchQueries: [testCase.label],
      candidates,
      candidateQuestions,
      _callCount: calls,
    };
  };
}

function makeMockExternalRetriever(testCase) {
  const allStubs = [testCase, ...(testCase.distractors || [])];
  return new ExternalKnowledgeRetriever({
    fetchFn: async (url) => {
      if (url.includes("wbsearchentities")) {
        const hit = allStubs.find((s) =>
          url.toLowerCase().includes(encodeURIComponent(s.label).toLowerCase()) ||
          decodeURIComponent(url).toLowerCase().includes(s.label.toLowerCase())
        );
        return {
          ok: true,
          json: async () => ({
            search: hit ? [{ id: `Q_MOCK_${hit.label.replace(/\W+/g, "")}`, label: hit.label }] : [],
          }),
        };
      }
      if (url.includes("wbgetentities")) {
        const entities = {};
        for (const s of allStubs) {
          const qid = `Q_MOCK_${s.label.replace(/\W+/g, "")}`;
          entities[qid] = {
            id: qid,
            labels: { en: { value: s.label } },
            aliases: { en: (s.aliases || []).map((a) => ({ value: a })) },
            descriptions: { en: { value: s.summary || "" } },
            claims: {},
            sitelinks: { enwiki: { title: s.label } },
          };
        }
        return { ok: true, json: async () => ({ entities }) };
      }
      if (url.includes("page/summary")) {
        const match = allStubs.find((s) =>
          decodeURIComponent(url).toLowerCase().includes(s.label.toLowerCase().replace(/\s+/g, "_"))
        );
        if (!match) return { ok: false };
        return {
          ok: true,
          json: async () => ({
            title: match.label,
            description: match.summary,
            extract: match.summary,
            content_urls: { desktop: { page: `https://en.wikipedia.org/wiki/${encodeURIComponent(match.label)}` } },
          }),
        };
      }
      return { ok: false };
    },
  });
}

export async function runAdversarialCase(
  testCase,
  { seed = 20261203, maxQuestions = 30 } = {}
) {
  const rng = createSeededRng(seed);
  const kb = new KnowledgeBase(":memory:");
  seedKnowledgeBase(kb);
  const proposeFn = makeMockOpenWorldProposeFn(testCase);
  const retriever = makeMockExternalRetriever(testCase);
  const engine = new HybridEngine({
    knowledgeBase: kb,
    externalRetriever: retriever,
    proposeFn,
  });

  const session = {
    sessionId: `adv_${testCase.id}`,
    category: testCase.category,
    maxQuestions,
    answers: [],
    rejectedGuesses: [],
    wrongGuesses: 0,
    turnsSinceLastGuess: 0,
    aiCallsUsed: 0,
    engineState: {},
  };

  let won = false;
  let uncertain = false;
  let aiCalls = 0;
  const gateViolations = [];
  const incompatibleQuestions = [];
  const transcript = [];

  try {
    for (let step = 0; step < maxQuestions + 3; step++) {
      const turn = await engine.nextTurn(session);
      if (turn.engineState) session.engineState = turn.engineState;
      if (turn.didCallAi) aiCalls++;

      if (turn.type === "guess") {
        const isCorrect =
          turn.guess.toLowerCase() === testCase.label.toLowerCase() ||
          (testCase.aliases || []).some((a) => a.toLowerCase() === turn.guess.toLowerCase());
        transcript.push({ kind: "guess", guess: turn.guess, correct: isCorrect, q: session.answers.length });
        if (isCorrect) {
          won = true;
          break;
        }
        session.rejectedGuesses.push(turn.guess);
        session.wrongGuesses++;
        session.turnsSinceLastGuess = 0;
        session.engineState.rejectedRecords = [
          ...(session.engineState.rejectedRecords || []),
          { label: turn.guess, atQuestion: session.answers.length, entity: null },
        ];
        if (session.answers.length >= maxQuestions) break;
        continue;
      }

      if (turn.type === "uncertain") {
        uncertain = true;
        transcript.push({ kind: "uncertain", reason: turn.reason, q: session.answers.length });
        break;
      }

      // Inspect question via Unified V4 Quality Gate independently
      const rawKnown = {};
      for (const a of session.answers) {
        if (!a.attribute) continue;
        if (a.answer === "Yes") rawKnown[a.attribute] = "YES";
        else if (a.answer === "No") rawKnown[a.attribute] = "NO";
        else if (a.answer === "Probably") rawKnown[a.attribute] = "PROBABLY_YES";
        else if (a.answer === "Probably Not") rawKnown[a.attribute] = "PROBABLY_NO";
      }
      const gate = evaluateQuestionQualityGate({
        question: turn.question,
        attribute: turn.attribute,
        category: testCase.category,
        answers: session.answers,
        knownAttributes: rawKnown,
        conceptGain: turn.diagnostics?.selectedQuestion?.conceptGain ?? 0.1,
        entityGain: turn.diagnostics?.selectedQuestion?.expectedInformationGain ?? 0.1,
        autoSimplify: false,
      });
      if (!gate.valid) {
        gateViolations.push({ at: session.answers.length + 1, question: turn.question, reason: gate.reason });
      }
      if (
        (testCase.category === "characters" || rawKnown.human === "YES") &&
        /\b(filmed in|shot in|set in|takes place in|language it was|tamil movie|hindi movie)\b/i.test(turn.question)
      ) {
        incompatibleQuestions.push(turn.question);
      }

      const ans = simulateAdversarialAnswer(testCase, turn.attribute, {
        noisy: Boolean(testCase.noisyAnswers),
        rng,
      });
      transcript.push({
        kind: "question",
        q: session.answers.length + 1,
        attribute: turn.attribute,
        question: turn.question,
        answer: ans,
        mode: turn.diagnostics?.reasoningMode,
      });
      session.answers.push({ attribute: turn.attribute, question: turn.question, answer: ans });
      session.turnsSinceLastGuess++;
    }
  } finally {
    kb.close();
  }

  return {
    id: testCase.id,
    label: testCase.label,
    category: testCase.category,
    condition: testCase.condition,
    won,
    uncertain,
    questionsAsked: session.answers.length,
    wrongGuesses: session.wrongGuesses,
    aiCalls,
    gateViolations,
    incompatibleQuestions,
    prematureUncertain: uncertain && session.answers.length < maxQuestions,
    transcript,
  };
}

export async function runAdversarialEvaluationSuite({ cases = ADVERSARIAL_HELDOUT_CASES, maxQuestions = 30 } = {}) {
  const results = [];
  for (let i = 0; i < cases.length; i++) {
    results.push(await runAdversarialCase(cases[i], { seed: 20261203 + i, maxQuestions }));
  }
  const n = results.length || 1;
  const wins = results.filter((r) => r.won).length;
  const totalGateViolations = results.reduce((s, r) => s + r.gateViolations.length, 0);
  const totalIncompatible = results.reduce((s, r) => s + r.incompatibleQuestions.length, 0);
  const prematureUncertainCount = results.filter((r) => r.prematureUncertain).length;
  const avgQuestions = results.reduce((s, r) => s + r.questionsAsked, 0) / n;
  const avgWrongGuesses = results.reduce((s, r) => s + r.wrongGuesses, 0) / n;
  const avgAiCalls = results.reduce((s, r) => s + r.aiCalls, 0) / n;

  return {
    totalCases: results.length,
    wins,
    winRate: Number((wins / n).toFixed(3)),
    avgQuestions: Number(avgQuestions.toFixed(2)),
    avgWrongGuesses: Number(avgWrongGuesses.toFixed(2)),
    avgAiCalls: Number(avgAiCalls.toFixed(2)),
    totalGateViolations,
    totalIncompatible,
    prematureUncertainCount,
    passed:
      totalGateViolations === 0 &&
      totalIncompatible === 0 &&
      prematureUncertainCount === 0 &&
      wins / n >= 0.75,
    results,
  };
}

const isCli =
  process.argv[1] &&
  import.meta.url.endsWith(process.argv[1].replace(/\\/g, "/").split("/").pop());

if (isCli) {
  const devReport = await runAdversarialEvaluationSuite({ cases: ADVERSARIAL_DEV_CASES });
  const heldReport = await runAdversarialEvaluationSuite({ cases: ADVERSARIAL_HELDOUT_CASES });
  console.log(
    JSON.stringify(
      {
        devSummary: {
          totalCases: devReport.totalCases,
          wins: devReport.wins,
          winRate: devReport.winRate,
          avgQuestions: devReport.avgQuestions,
          avgWrongGuesses: devReport.avgWrongGuesses,
          avgAiCalls: devReport.avgAiCalls,
          totalGateViolations: devReport.totalGateViolations,
          totalIncompatible: devReport.totalIncompatible,
          prematureUncertainCount: devReport.prematureUncertainCount,
        },
        heldoutSummary: {
          totalCases: heldReport.totalCases,
          wins: heldReport.wins,
          winRate: heldReport.winRate,
          avgQuestions: heldReport.avgQuestions,
          avgWrongGuesses: heldReport.avgWrongGuesses,
          avgAiCalls: heldReport.avgAiCalls,
          totalGateViolations: heldReport.totalGateViolations,
          totalIncompatible: heldReport.totalIncompatible,
          prematureUncertainCount: heldReport.prematureUncertainCount,
        },
      },
      null,
      2
    )
  );
}
