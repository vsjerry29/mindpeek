import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";

import { KnowledgeBase } from "../knowledge/importer.js";
import { runBackupAndMigrateAll } from "../knowledge/migrateDb.js";
import { GameStore } from "../services/sessionStore.js";
import {
  isNonEntityNoise,
  validateEntityForCategory,
  isAcceptableSearchMatch,
  isCompatibleWithEvidence,
} from "../knowledge/entityValidator.js";
import { CandidatePool } from "../engine/candidates.js";
import { Guesser } from "../engine/guesser.js";
import { SelfCorrectionMonitor } from "../engine/selfCorrection.js";
import { scoreEntityEvidence } from "../engine/probability.js";
import {
  getAvailableQuestions,
  getCategoryAttributes,
  propagateImplications,
} from "../engine/questionGraph.js";
import {
  extractQuestionTraitDependencies,
  getCanonicalQuestionIntent,
  validateSimpleQuestion,
} from "../engine/questionLanguage.js";
import { scoreQuestion } from "../engine/questionScoring.js";
import { buildSessionEvidenceState } from "../engine/evidenceState.js";
import { ExternalKnowledgeRetriever } from "../knowledge/externalRetriever.js";
import { HybridEngine } from "../services/hybridEngine.js";
import {
  detectQuestionIssue,
  sanitizeDiscoveryPayload,
  proposeCandidatesAndQuestions,
  getProviderAvailability,
  resetProviderCooldowns,
} from "../services/aiClient.js";
import { parseAnswerOption } from "../evaluation/liveBenchmarkV3.js";

function createCleanKb() {
  return new KnowledgeBase(":memory:");
}

test("1. Strict entity validator rejects noise, fuzzy mismatches, contradicted facts & cross-category leaks across all 8 categories", () => {
  // Noise titles across any category
  for (const noisy of [
    "Trial of John Doe",
    "Jane Smith filmography",
    "List of skyscrapers in Tokyo",
    "Mercury (disambiguation)",
    "2024 in film",
  ]) {
    assert.equal(isNonEntityNoise({ label: noisy, summary: "Encyclopedia list." }), true, noisy);
    assert.equal(validateEntityForCategory({ label: noisy }, "characters").valid, false, noisy);
  }

  // Per-category rejection & acceptance checks across all 8 categories
  const categoryCases = [
    {
      category: "characters",
      bad: { label: "City Lights", summary: "1931 American romantic comedy film", wikidataInstanceIds: ["Q11424"] },
      bad2: { label: "Trial of John Doe", summary: "Court case in 2014", wikidataInstanceIds: ["Q16510064"] },
      good: { label: "Albert Einstein", summary: "German-born theoretical physicist", wikidataInstanceIds: ["Q5"] },
    },
    {
      category: "animals",
      bad: { label: "Rolex", summary: "Swiss watch designer and manufacturer brand", wikidataInstanceIds: ["Q4830453"] },
      bad2: { label: "Marie Curie", summary: "Polish and French physicist", wikidataInstanceIds: ["Q5"] },
      good: { label: "Red Fox", summary: "Largest of the true foxes native to the Northern Hemisphere", wikidataInstanceIds: ["Q16521"] },
    },
    {
      category: "objects",
      bad: { label: "Hayao Miyazaki", summary: "Japanese animator and filmmaker", wikidataInstanceIds: ["Q5"] },
      bad2: { label: "Casablanca", summary: "1942 romantic drama film", wikidataInstanceIds: ["Q11424"] },
      good: { label: "Compass", summary: "Magnetized navigational instrument used for orientation", attributes: { physical_object: true, handheld: true } },
    },
    {
      category: "places",
      bad: { label: "Abbey Road", summary: "Studio album released in 1969 by a rock band", wikidataInstanceIds: ["Q482994"] },
      bad2: { label: "Serena Williams", summary: "American tennis player", wikidataInstanceIds: ["Q5"] },
      good: { label: "Kyoto", summary: "City in the Kansai region of Japan", wikidataInstanceIds: ["Q515"] },
    },
    {
      category: "movies",
      bad: { label: "Charlie Chaplin", summary: "English comic actor and filmmaker", wikidataInstanceIds: ["Q5"] },
      bad2: { label: "Tokyo", summary: "Capital city of Japan", wikidataInstanceIds: ["Q5119"] },
      good: { label: "Parasite", summary: "2019 South Korean black comedy thriller film", wikidataInstanceIds: ["Q11424"] },
    },
    {
      category: "brands",
      bad: { label: "Amazon River", summary: "River in South America", wikidataInstanceIds: ["Q4022"] },
      bad2: { label: "Neil Armstrong", summary: "American astronaut", wikidataInstanceIds: ["Q5"] },
      good: { label: "Nintendo", summary: "Japanese multinational video game company and consumer electronics brand", wikidataInstanceIds: ["Q4830453"] },
    },
    {
      category: "food",
      bad: { label: "Lemon Tree", summary: "1995 pop song by German band", wikidataInstanceIds: ["Q7366"] },
      bad2: { label: "Italy", summary: "Country in Southern Europe", wikidataInstanceIds: ["Q6256"] },
      good: { label: "Croissant", summary: "Flaky French crescent-shaped pastry made with butter", wikidataInstanceIds: ["Q746549"] },
    },
    {
      category: "anything",
      bad: { label: "Phoenix (disambiguation)", summary: "Disambiguation page" },
      bad2: { label: "Albert Einstein filmography", summary: "List of appearances" },
      good: { label: "Aurora Borealis", summary: "Natural electrical light display in high-latitude skies", attributes: { concept: true } },
    },
  ];

  for (const item of categoryCases) {
    assert.equal(validateEntityForCategory(item.bad, item.category).valid, false, `${item.category} bad1`);
    if (item.bad2) {
      assert.equal(validateEntityForCategory(item.bad2, item.category).valid, false, `${item.category} bad2`);
    }
    assert.equal(validateEntityForCategory(item.good, item.category).valid, true, `${item.category} good`);
  }

  // Fuzzy surname hallucination rejection vs legitimate disambiguated match
  assert.equal(isAcceptableSearchMatch("Christian Bale", { label: "Christian Balek", aliases: [] }), false);
  assert.equal(isAcceptableSearchMatch("Paul Smith", { label: "Paul Smithe", aliases: [] }), false);
  assert.equal(isAcceptableSearchMatch("Paul Smith", { label: "Paul Smith (fashion designer)", aliases: ["Paul Smith"] }), true);

  // Accumulated evidence compatibility guard (contradicted rejected, missing unknown preserved)
  assert.equal(
    isCompatibleWithEvidence(
      { label: "Bollywood Star", attributes: { origin_india: true, human: true } },
      { origin_india: "NO", human: "YES" }
    ),
    false
  );
  assert.equal(
    isCompatibleWithEvidence(
      { label: "Danish Composer", attributes: { human: true } }, // origin_india unknown
      { origin_india: "NO", human: "YES" }
    ),
    true
  );
});

test("2. Hierarchical constraints prune child regions/taxonomies without false sibling assumptions", () => {
  const charAttrs = getCategoryAttributes("characters");
  const placeAttrs = getCategoryAttributes("places");
  const movieAttrs = getCategoryAttributes("movies");
  const anyAttrs = getCategoryAttributes("anything");

  const expandedNoAsia = propagateImplications({ origin_asia: "NO" });
  assert.equal(expandedNoAsia.origin_asia, "NO");
  assert.equal(expandedNoAsia.origin_europe, undefined); // never assumes sibling positive
  assert.equal(expandedNoAsia.origin_india, undefined); // does not forge artificial unasked facts

  const availableAfterAsiaNo = getAvailableQuestions(charAttrs, expandedNoAsia, "characters");
  for (const suppressedChild of [
    "origin_india",
    "origin_japan",
    "origin_south_korea",
    "origin_sri_lanka",
    "origin_singapore",
    "origin_east_asia",
  ]) {
    assert.equal(
      availableAfterAsiaNo.includes(suppressedChild),
      false,
      `${suppressedChild} must be suppressed after origin_asia=NO`
    );
  }

  const availableAfterNaNo = getAvailableQuestions(charAttrs, propagateImplications({ origin_north_america: "NO" }), "characters");
  assert.equal(availableAfterNaNo.includes("origin_us"), false);

  const availableAfterEuNo = getAvailableQuestions(placeAttrs, propagateImplications({ origin_europe: "NO" }), "places");
  assert.equal(availableAfterEuNo.includes("origin_uk"), false);
  assert.equal(availableAfterEuNo.includes("origin_france"), false);
  assert.equal(availableAfterEuNo.includes("origin_portugal"), false);

  const availableAfterNotAnimal = getAvailableQuestions(anyAttrs, propagateImplications({ animal: "NO" }), "anything");
  assert.equal(availableAfterNotAnimal.includes("mammal"), false);
  assert.equal(availableAfterNotAnimal.includes("bird"), false);

  const availableAfterNotObj = getAvailableQuestions(anyAttrs, propagateImplications({ physical_object: "NO" }), "anything");
  assert.equal(availableAfterNotObj.includes("electronic"), false);
  assert.equal(availableAfterNotObj.includes("handheld"), false);

  // Rule 9: characters / confirmed humans never receive movie language or setting questions
  const charAvail = getAvailableQuestions(charAttrs, { human: "YES" }, "characters");
  for (const movieAttr of ["language_tamil", "language_hindi", "language_korean", "set_in_india", "filmed_in_india"]) {
    assert.equal(charAvail.includes(movieAttr), false, `${movieAttr} leaked into characters`);
  }

  const movieAvail = getAvailableQuestions(movieAttrs, { movie: "YES" }, "movies");
  assert.equal(movieAvail.includes("language_tamil"), true);
  assert.equal(movieAvail.includes("set_in_india"), true);
});

test("3. Empty/incomplete stubs cannot outrank well-supported candidates & SelfCorrectionMonitor catches low-support dominance", () => {
  const answers = [
    { attribute: "human", answer: "YES", reliability: 0.9 },
    { attribute: "actor", answer: "YES", reliability: 0.9 },
    { attribute: "origin_europe", answer: "YES", reliability: 0.9 },
    { attribute: "male", answer: "YES", reliability: 0.9 },
    { attribute: "living", answer: "YES", reliability: 0.9 },
    { attribute: "famous_for_movies", answer: "YES", reliability: 0.9 },
  ];

  const strongCandidate = {
    id: "eu_actor",
    label: "European Lead Actor",
    prior: 0.5,
    attributes: {
      human: true,
      actor: true,
      origin_europe: true,
      male: true,
      living: true,
      famous_for_movies: false, // 1 soft/unexpected difference
    },
  };
  const emptyStub = {
    id: "wd_stub",
    label: "Unrelated Event Stub",
    prior: 0.95, // even higher prior!
    attributes: {
      live_action: true, // zero overlap with all 6 asked traits
    },
  };

  const strongScore = scoreEntityEvidence(strongCandidate, answers);
  const stubScore = scoreEntityEvidence(emptyStub, answers);
  assert.ok(stubScore.completenessAdjustment < 0, "Empty stub must receive negative completeness penalty");
  assert.ok(
    strongScore.evidenceLog + strongScore.completenessAdjustment >
      stubScore.evidenceLog + stubScore.completenessAdjustment,
    "Supported candidate must beat 0-clue stub despite 1 contradiction"
  );

  // CandidatePool + SelfCorrectionMonitor + Guesser enforcement
  const pool = new CandidatePool([emptyStub], { includeUnknownHypothesis: true });
  for (const a of answers) {
    pool.applyEvidence(a.attribute, a.answer, a.reliability);
  }
  const monitor = new SelfCorrectionMonitor();
  const analysis = monitor.analyze({
    category: "characters",
    candidatePool: pool,
    answers,
    knownAttributes: propagateImplications(Object.fromEntries(answers.map((a) => [a.attribute, a.answer]))),
    entropy: 0.6,
  });
  assert.equal(analysis.signals.includes("incomplete_candidate_profiles_dominant"), true);
  assert.equal(analysis.suppressGuess, true);

  const guesser = new Guesser();
  const decision = guesser.evaluate({
    candidatePool: pool,
    questionsAsked: answers.length,
    questionsRemaining: 10,
    selfCorrection: analysis,
  });
  assert.equal(decision.shouldGuess, false);
  assert.equal(decision.reason, "incomplete_candidate_profiles");

  // Also check stagnant probability & unproductive negative streak signals
  const flatCandidates = Array.from({ length: 10 }, (_, idx) => ({
    id: `flat_${idx}`,
    label: `Flat Entity ${idx}`,
    prior: 0.5,
    attributes: { living: true, human: true },
  }));
  const flatPool = new CandidatePool(flatCandidates);
  const negAnswers = [
    { attribute: "human", answer: "YES", reliability: 0.9 },
    { attribute: "origin_us", answer: "NO", reliability: 0.9 },
    { attribute: "musician", answer: "NO", reliability: 0.9 },
    { attribute: "athlete", answer: "NO", reliability: 0.9 },
    { attribute: "politician", answer: "NO", reliability: 0.9 },
    { attribute: "scientist", answer: "NO", reliability: 0.9 },
  ];
  for (const a of negAnswers) flatPool.applyEvidence(a.attribute, a.answer, a.reliability);
  const stagnantCheck = monitor.analyze({
    category: "characters",
    candidatePool: flatPool,
    answers: negAnswers,
    knownAttributes: {},
    entropy: 2.35,
  });
  assert.equal(stagnantCheck.signals.includes("stagnant_probability_distribution"), true);
  assert.equal(stagnantCheck.signals.includes("unproductive_negative_questioning"), true);
  assert.equal(stagnantCheck.expandCandidatePool, true);
});

test("4. Global deduplication merges across sources and prevents rejected alias resurrection", () => {
  const pool = new CandidatePool([
    {
      id: "seed_char_miyazaki",
      label: "Hayao Miyazaki",
      aliases: ["Miyazaki Hayao"],
      category: "characters",
      source: "seed",
      prior: 0.85,
      attributes: { human: true, filmmaker: true, origin_japan: true, living: true },
    },
  ]);

  // Add sparse external / LLM duplicate by alias
  pool.add({
    id: "llm_miyazakihayao_characters",
    label: "Miyazaki Hayao",
    aliases: ["H. Miyazaki"],
    category: "characters",
    source: "llm_proposal",
    attributes: {},
  });

  assert.equal(pool.size, 1, "Canonical merge must prevent duplicate entries in active pool");
  const merged = pool.getAll()[0].entity;
  assert.equal(merged.attributes.origin_japan, true, "Rich attributes preserved on merge");
  assert.ok(merged.aliases.includes("H. Miyazaki"), "Alias merged");

  // Exclude entity and verify neither new ID nor alias can re-enter
  pool.excludeEntity("Hayao Miyazaki");
  assert.equal(pool.size, 0);
  const addedAfterExclude = pool.add({
    id: "wd_Q55400",
    label: "Miyazaki Hayao",
    aliases: ["Hayao Miyazaki"],
    category: "characters",
    attributes: { human: true },
  });
  assert.equal(addedAfterExclude, null, "Excluded entity alias cannot re-enter CandidatePool");
  assert.equal(pool.size, 0);

  // Payload sanitizer drops rejected guesses & category-invalid proposals
  const cleaned = sanitizeDiscoveryPayload(
    {
      candidates: [
        { label: "Hayao Miyazaki", summary: "Japanese filmmaker" },
        { label: "Spirited Away", summary: "2001 Japanese animated film" },
        { label: "Makoto Shinkai", summary: "Japanese animator and filmmaker", attributes: { origin_japan: true } },
      ],
      candidateQuestions: [
        { question: "Are they known for Korean-language films?", targetEntity: "Park Chan-wook" },
        { question: "Did this filmmaker co-found an animation studio?", targetEntity: "Makoto Shinkai" },
      ],
    },
    [{ question: "Is this person from Japan?", attribute: "origin_japan", answer: "YES" }],
    ["Hayao Miyazaki"],
    { expandedKnown: { human: "YES", origin_japan: "YES" }, category: "characters" }
  );

  assert.deepEqual(
    cleaned.candidates.map((c) => c.label),
    ["Makoto Shinkai"]
  );
  assert.deepEqual(
    cleaned.candidateQuestions.map((q) => q.question),
    ["Did this filmmaker co-found an animation studio?"]
  );
});

test("5. Canonical semantic question identity catches pronoun/paraphrase duplicates & category mismatches", () => {
  const past = [{ question: "Is it from Europe?", attribute: "origin_europe", answer: "YES" }];
  const expanded = propagateImplications({ origin_europe: "YES", human: "YES", origin_asia: "NO" });

  assert.deepEqual(extractQuestionTraitDependencies("Is he a European actor?").sort(), ["actor", "origin_europe"]);
  assert.equal(
    getCanonicalQuestionIntent("Is he from Europe?"),
    getCanonicalQuestionIntent("Is it from Europe?")
  );

  const euIssue1 = detectQuestionIssue("Is he from Europe?", past, expanded, "characters");
  assert.ok(euIssue1 && /already|duplicate/i.test(euIssue1), `Expected duplicate/established issue, got ${euIssue1}`);
  const euIssue2 = detectQuestionIssue("Does this person come from Europe?", past, expanded, "characters");
  assert.ok(euIssue2 && /already|duplicate/i.test(euIssue2), `Expected duplicate/established issue, got ${euIssue2}`);

  // When only generic non-trait paraphrase repeats without expanded trait match, canonical token duplicate catches it too
  const freePast = [{ question: "Did he win an Olympic gold medal?", attribute: null, answer: "NO" }];
  const semanticDup = detectQuestionIssue(
    "Did she win an Olympic gold medal?",
    freePast,
    { human: "YES" },
    "characters"
  );
  assert.ok(semanticDup && /semantic duplicate|duplicate/i.test(semanticDup), `Unexpected issue: ${semanticDup}`);

  const jpIssue = detectQuestionIssue("Is he from Japan?", past, expanded, "characters");
  assert.ok(jpIssue && /excluded|already/i.test(jpIssue), `Expected exclusion issue, got ${jpIssue}`);
  const filmIssue = detectQuestionIssue("Are they known for Tamil cinema?", past, expanded, "characters");
  assert.ok(filmIssue, "Film language/cinema question must be rejected for characters");
  assert.equal(detectQuestionIssue("Did this person win an Academy Award?", past, expanded, "characters"), null);
});

test("6. Dynamic scoring beats zero-IG static attributes & HybridEngine buffers questions to cut API calls with surfaced fallback diagnostics", async () => {
  // Zero-IG static trait must not receive gain credit and must lose to informative splitter
  const pool = new CandidatePool([
    { id: "c1", label: "Candidate One", category: "objects", attributes: { handheld: true, metal: true } },
    { id: "c2", label: "Candidate Two", category: "objects", attributes: { handheld: true, metal: true } },
  ]);
  const zeroIgScore = scoreQuestion({
    attribute: "handheld",
    informationGain: 0,
    lookaheadGain: 0,
    coverage: 1,
    balance: 0,
    category: "objects",
    knownAttributes: {},
    questionStats: {},
    unknownAnswerStats: {},
    candidatePool: pool,
  });
  const goodScore = scoreQuestion({
    attribute: "dynamic_splitter",
    informationGain: 0.72,
    lookaheadGain: 0.72,
    coverage: 1,
    balance: 1,
    category: "objects",
    knownAttributes: {},
    questionStats: {},
    unknownAnswerStats: {},
    candidatePool: pool,
  });
  assert.equal(zeroIgScore.informationGain, 0);
  assert.ok(goodScore.score > zeroIgScore.score);

  // HybridEngine end-to-end test: buffered question reuse + evidence state + provider fallback diagnostics
  const kb = createCleanKb();
  try {
    let llmCalls = 0;
    const session = {
      sessionId: "v3-corr-sess-1",
      category: "objects",
      maxQuestions: 40,
      wrongGuesses: 0,
      rejectedGuesses: ["Sextant", "Compass"],
      answers: [
        { attribute: "physical_object", question: "Is it a physical object?", answer: "Yes" },
        { attribute: "handheld", question: "Can you hold it in one hand?", answer: "Yes" },
        { attribute: "metallic", question: "Is it mostly made of metal?", answer: "Yes" },
        { attribute: "electronic", question: "Is it electronic?", answer: "No" },
        { attribute: "household_item", question: "Is it a common household item?", answer: "No" },
        { attribute: "worn_on_body", question: "Do you wear it on your body?", answer: "No" },
        { attribute: "tool_instrument", question: "Is it a tool or instrument?", answer: "Yes" },
        { attribute: "musical", question: "Is it used to play music?", answer: "No" },
      ],
      engineState: {
        bufferedQuestions: [],
        lastDiscoveryTurn: -99,
        recentExternalSearches: [],
        discoveredEntities: [
          {
            id: "obj_a",
            label: "Astrolabe",
            category: "objects",
            prior: 0.75,
            attributes: {
              physical_object: true,
              handheld: true,
              metallic: true,
              tool_instrument: true,
              household_item: false,
              worn_on_body: false,
              electronic: false,
              musical: false,
            },
          },
          {
            id: "obj_b",
            label: "Planimeter",
            category: "objects",
            prior: 0.75,
            attributes: {
              physical_object: true,
              handheld: true,
              metallic: true,
              tool_instrument: true,
              household_item: false,
              worn_on_body: false,
              electronic: false,
              musical: false,
            },
          },
        ],
      },
    };

    const hybrid = new HybridEngine({
      knowledgeBase: kb,
      enableLLM: true,
      enableExternalSearch: false,
      proposeFn: async ({ knownAttributes, rejectedGuesses }) => {
        llmCalls++;
        assert.equal(knownAttributes?.physical_object, "YES");
        assert.ok(rejectedGuesses.includes("Sextant"));
        return {
          provider: "groq:llama-3.3-70b-versatile",
          model: "llama-3.3-70b-versatile",
          fallbackUsed: true,
          providerErrors: ["gemini/gemini-2.5-flash-lite: 429 Too Many Requests"],
          searchQueries: [],
          candidates: [
            {
              label: "Armillary Sphere",
              summary: "Brass celestial sphere model of circles in the sky.",
              wikipediaTitle: "Armillary sphere",
              attributes: {
                physical_object: true,
                handheld: true,
                metallic: true,
                tool_instrument: true,
                household_item: false,
                worn_on_body: false,
                electronic: false,
                musical: false,
              },
            },
          ],
          candidateQuestions: [
            {
              question: "Was it used on maps to trace flat areas?",
              targetEntity: "Planimeter",
              entityAnswers: [
                { label: "Planimeter", value: "true" },
                { label: "Astrolabe", value: "false" },
                { label: "Armillary Sphere", value: "false" },
              ],
            },
            {
              question: "Is it made of interlocking brass rings?",
              targetEntity: "Armillary Sphere",
              entityAnswers: [
                { label: "Armillary Sphere", value: "true" },
                { label: "Astrolabe", value: "false" },
                { label: "Planimeter", value: "false" },
              ],
            },
            {
              question: "Did sailors use it to measure star angles?",
              targetEntity: "Astrolabe",
              entityAnswers: [
                { label: "Astrolabe", value: "true" },
                { label: "Armillary Sphere", value: "true" },
                { label: "Planimeter", value: "false" },
              ],
            },
          ],
        };
      },
    });

    const t1 = await hybrid.nextTurn(session);
    assert.equal(llmCalls, 1);
    assert.equal(t1.type, "question");
    assert.equal(t1.didCallAi, true);
    assert.equal(t1.provider, "groq:llama-3.3-70b-versatile");
    assert.equal(t1.fallbackUsed, true);
    assert.equal(t1.diagnostics.selectedQuestion?.source, "llm_hybrid_v3");
    assert.ok(t1.attribute.startsWith("dyn_") || t1.attribute.startsWith("llm_"));
    assert.ok(t1.diagnostics.providerErrors.some((e) => e.includes("429")));
    session.engineState = t1.engineState;
    assert.ok(session.engineState.bufferedQuestions.length >= 1, "Remaining dynamic questions must be buffered");

    const evState = buildSessionEvidenceState({
      category: "objects",
      answers: session.answers,
      knownAttributes: propagateImplications({ physical_object: "YES", electronic: "NO" }),
      rejectedHistory: session.rejectedGuesses,
    });
    assert.equal(evState.positiveTraits.includes("physical_object"), true);
    assert.equal(evState.negativeTraits.includes("electronic"), true);

    // Answer Turn 1 & request Turn 2 -> should consume buffered question WITHOUT invoking proposeFn again!
    session.answers.push({
      attribute: t1.attribute,
      question: t1.question,
      answer: "No",
    });
    const t2 = await hybrid.nextTurn(session);
    assert.equal(llmCalls, 1, "Buffered question reuse + discovery gating must avoid calling LLM on consecutive turn");
    assert.equal(t2.type, "question");
    assert.equal(t2.didCallAi, false);
    assert.equal(t2.diagnostics.selectedQuestion?.source, "llm_buffered_v3");
    assert.notEqual(getCanonicalQuestionIntent(t2.question, t2.attribute), getCanonicalQuestionIntent(t1.question, t1.attribute));
  } finally {
    kb.close();
  }
});

test("7. Realistic noisy multi-turn simulations across all 8 categories keep simple phrasing & avoid repetition", async () => {
  const unseenByCategory = {
    characters: {
      target: { label: "Satyajit Ray", summary: "Indian filmmaker and author", attributes: { human: true, filmmaker: true, origin_india: true, living: false, male: true, writer: true } },
      setup: [
        { attribute: "human", answer: "Yes", question: "Is this a real person?" },
        { attribute: "origin_asia", answer: "Yes", question: "Are they from Asia?" },
        { attribute: "origin_india", answer: "Yes", question: "Are they from India?" },
        { attribute: "filmmaker", answer: "Yes", question: "Are they a filmmaker?" },
        { attribute: "living", answer: "No", question: "Are they still alive?" },
        { attribute: "actor", answer: "No", question: "Are they an actor?" },
      ],
      clueQuestion: "Did this director make the Apu trilogy?",
    },
    animals: {
      target: { label: "Axolotl", summary: "Neotenic Mexican salamander", attributes: { animal: true, amphibian: true, aquatic: true, endangered: true } },
      setup: [
        { attribute: "animal", answer: "Yes", question: "Is it an animal?" },
        { attribute: "aquatic", answer: "Yes", question: "Does it live in water?" },
        { attribute: "mammal", answer: "No", question: "Is it a mammal?" },
        { attribute: "bird", answer: "No", question: "Is it a bird?" },
        { attribute: "domestic_pet", answer: "Yes", question: "Do people keep it as a pet?" },
      ],
      clueQuestion: "Can this amphibian grow back lost legs?",
    },
    objects: {
      target: { label: "Astrolabe", summary: "Ancient handheld brass astronomical tool", attributes: { physical_object: true, handheld: true, metal: true, ancient_historical: true } },
      setup: [
        { attribute: "physical_object", answer: "Yes", question: "Is it a physical object?" },
        { attribute: "handheld", answer: "Yes", question: "Can you hold it in one hand?" },
        { attribute: "electronic", answer: "No", question: "Is it electronic?" },
        { attribute: "metal", answer: "Yes", question: "Is it made of metal?" },
        { attribute: "used_for_cooking", answer: "No", question: "Do people use it in cooking?" },
      ],
      clueQuestion: "Did sailors use this brass disc to read stars?",
    },
    places: {
      target: { label: "Angkor Wat", summary: "Historic temple complex in Cambodia", attributes: { place: true, monument_landmark: true, origin_asia: true, ancient_historical: true } },
      setup: [
        { attribute: "place", answer: "Yes", question: "Is it a place?" },
        { attribute: "origin_asia", answer: "Yes", question: "Is it in Asia?" },
        { attribute: "monument_landmark", answer: "Yes", question: "Is it a famous landmark?" },
        { attribute: "origin_india", answer: "No", question: "Is it in India?" },
        { attribute: "origin_japan", answer: "No", question: "Is it in Japan?" },
      ],
      clueQuestion: "Is this famous stone temple complex inside Cambodia?",
    },
    movies: {
      target: { label: "Rashomon", summary: "1950 Japanese period drama film", attributes: { movie: true, language_japanese: true, live_action: true, released_before_1995: true } },
      setup: [
        { attribute: "movie", answer: "Yes", question: "Is it a movie?" },
        { attribute: "language_japanese", answer: "Yes", question: "Is it mainly in Japanese?" },
        { attribute: "released_before_1995", answer: "Yes", question: "Did it release before 1995?" },
        { attribute: "animated", answer: "No", question: "Is it animated?" },
        { attribute: "genre_sci_fi", answer: "No", question: "Is it sci-fi?" },
      ],
      clueQuestion: "Do four people tell different stories about one crime?",
    },
    brands: {
      target: { label: "Patagonia", summary: "American outdoor clothing brand", attributes: { brand: true, clothing_fashion: true, origin_us: true } },
      setup: [
        { attribute: "brand", answer: "Yes", question: "Is it a brand?" },
        { attribute: "clothing_fashion", answer: "Yes", question: "Does it sell clothing?" },
        { attribute: "origin_us", answer: "Yes", question: "Is it from the United States?" },
        { attribute: "luxury", answer: "No", question: "Is it luxury?" },
        { attribute: "tech_brand", answer: "No", question: "Is it a tech brand?" },
      ],
      clueQuestion: "Is this outdoor clothing brand named after South America?",
    },
    food: {
      target: { label: "Bibimbap", summary: "Korean warm rice bowl dish with vegetables", attributes: { food: true, origin_south_korea: true, savory: true, vegetarian: true } },
      setup: [
        { attribute: "food", answer: "Yes", question: "Is it food or drink?" },
        { attribute: "savory", answer: "Yes", question: "Is it savory?" },
        { attribute: "origin_east_asia", answer: "Yes", question: "Is it from East Asia?" },
        { attribute: "sweet", answer: "No", question: "Is it sweet?" },
        { attribute: "beverage", answer: "No", question: "Is it a drink?" },
      ],
      clueQuestion: "Is this Korean meal warm rice topped with vegetables?",
    },
    anything: {
      target: { label: "Origami", summary: "Japanese art of paper folding", attributes: { activity: true, origin_japan: true, ancient_historical: true } },
      setup: [
        { attribute: "physical_object", answer: "No", question: "Is it a physical object?" },
        { attribute: "living", answer: "No", question: "Is it alive?" },
        { attribute: "origin_japan", answer: "Yes", question: "Does it come from Japan?" },
        { attribute: "movie", answer: "No", question: "Is it a movie?" },
        { attribute: "food", answer: "No", question: "Is it food or drink?" },
      ],
      clueQuestion: "Does this craft fold paper without using scissors?",
    },
  };

  const kb = createCleanKb();
  try {
    for (const [category, scenario] of Object.entries(unseenByCategory)) {
      const askedIntents = new Set(scenario.setup.map((a) => getCanonicalQuestionIntent(a.question, a.attribute)));
      const session = {
        sessionId: `v3-sim-${category}`,
        category,
        maxQuestions: 40,
        wrongGuesses: 0,
        rejectedGuesses: [],
        answers: [...scenario.setup],
        engineState: {
          bufferedQuestions: [],
          lastDiscoveryTurn: -99,
          recentExternalSearches: [],
          discoveredEntities: [
            { id: `stub_${category}`, label: `Noisy Stub ${category}`, category, prior: 0.9, attributes: {} },
          ],
        },
      };

      const hybrid = new HybridEngine({
        knowledgeBase: kb,
        enableLLM: true,
        enableExternalSearch: false,
        proposeFn: async () => ({
          provider: "gemini",
          model: "gemini-2.5-flash",
          candidates: [
            {
              label: scenario.target.label,
              summary: scenario.target.summary,
              wikipediaTitle: scenario.target.label,
              attributes: scenario.target.attributes,
            },
          ],
          candidateQuestions: [
            {
              question: scenario.clueQuestion,
              targetEntity: scenario.target.label,
              entityAnswers: [
                { label: scenario.target.label, value: "true" },
                { label: `Noisy Stub ${category}`, value: "false" },
              ],
            },
          ],
        }),
      });

      const turn = await hybrid.nextTurn(session);
      if (turn.type === "question") {
        const phrasing = validateSimpleQuestion(turn.question, { category });
        assert.equal(phrasing.valid, true, `${category} question invalid phrasing: ${turn.question}`);
        const intent = getCanonicalQuestionIntent(turn.question, turn.attribute);
        assert.equal(askedIntents.has(intent), false, `${category} emitted duplicate intent ${intent}`);
        if (category === "characters") {
          assert.equal(/language|set in india|tamil|hindi|korean cinema/i.test(turn.question), false);
        }
      }

      const rankedLabels = (turn.diagnostics?.leadingCandidates || []).map((c) => c.label);
      const stubIdx = rankedLabels.indexOf(`Noisy Stub ${category}`);
      const targetIdx = rankedLabels.indexOf(scenario.target.label);
      if (targetIdx !== -1 && stubIdx !== -1) {
        assert.ok(targetIdx < stubIdx, `${category} discovered target must rank above empty stub`);
      }
      assert.notEqual(
        turn.diagnostics?.leadingCandidates?.[0]?.label,
        `Noisy Stub ${category}`,
        `${category} sparse empty stub must never rank #1`
      );
    }
  } finally {
    kb.close();
  }
});

test("8. Independent benchmark player answer parser, mocked Gemini 429 fallback & ExternalKnowledgeRetriever noise guard work cleanly", async () => {
  assert.equal(parseAnswerOption("Yes"), "Yes");
  assert.equal(parseAnswerOption("**No.**"), "No");
  assert.equal(parseAnswerOption("Answer: Probably Yes\n"), "Probably");
  assert.equal(parseAnswerOption("Probably no (depends on definition)"), "Probably Not");
  assert.equal(parseAnswerOption("I don't know."), "Don't Know");
  assert.equal(parseAnswerOption("Uncertain prose without choice"), null);

  resetProviderCooldowns();
  const prevGeminiKey = process.env.GEMINI_API_KEY;
  const prevGroqKey = process.env.GROQ_API_KEY;
  process.env.GEMINI_API_KEY = "test-gemini-key-for-mock";
  process.env.GROQ_API_KEY = "test-groq-key-for-mock";
  try {
    const avail = getProviderAvailability();
    assert.equal(avail.gemini, true);
    assert.equal(avail.groq, true);

    const fallbackOut = await proposeCandidatesAndQuestions(
      {
        category: "characters",
        answers: [{ question: "Is this a real person?", attribute: "human", answer: "YES" }],
        rejectedGuesses: [],
        currentLeaders: [],
        knownAttributes: { human: "YES", origin_asia: "NO" },
      },
      {
        callGeminiFn: async () => {
          const err = new Error("429 Too Many Requests: quota exhausted");
          err.status = 429;
          throw err;
        },
        callGroqFn: async () => ({
          provider: "groq:llama-3.3-70b-versatile",
          model: "llama-3.3-70b-versatile",
          parsed: {
            searchQueries: ["Danish actor"],
            candidates: [
              {
                label: "Viggo Mortensen",
                summary: "Danish-American actor and filmmaker",
                attributes: { human: true, actor: true, male: true, origin_europe: true },
              },
              {
                label: "Tokyo Drift",
                summary: "2006 action film set in Japan",
                attributes: { movie: true, origin_asia: true },
              },
            ],
            candidateQuestions: [
              {
                question: "Did this actor star in a fantasy trilogy filmed in New Zealand?",
                targetEntity: "Viggo Mortensen",
                entityAnswers: [{ label: "Viggo Mortensen", value: "true" }],
              },
            ],
          },
        }),
      }
    );

    assert.equal(fallbackOut.provider, "groq:llama-3.3-70b-versatile");
    assert.equal(fallbackOut.fallbackUsed, true);
    assert.ok(Array.isArray(fallbackOut.providerErrors) && fallbackOut.providerErrors.length >= 1);
    assert.deepEqual(
      fallbackOut.candidates.map((c) => c.label),
      ["Viggo Mortensen"],
      "Contradicted Asia film proposal must be filtered even on fallback"
    );
  } finally {
    resetProviderCooldowns();
    if (prevGeminiKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevGeminiKey;
    if (prevGroqKey === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = prevGroqKey;
  }

  // ExternalKnowledgeRetriever rejects noise titles, category leaks, and contradicted facts
  const retriever = new ExternalKnowledgeRetriever({
    fetchFn: async (url) => {
      if (String(url).includes("action=wbsearchentities")) {
        return {
          ok: true,
          json: async () => ({
            search: [
              { id: "Q1", label: "Trial of John Doe", description: "court case" },
              { id: "Q2", label: "City Lights", description: "1931 silent film" },
              { id: "Q3", label: "Paul Smithe", description: "fictional misspelling" },
              { id: "Q4", label: "Paul Smith", description: "British fashion designer" },
            ],
          }),
        };
      }
      if (String(url).includes("wbgetentities")) {
        return {
          ok: true,
          json: async () => ({
            entities: {
              Q1: { id: "Q1", labels: { en: { value: "Trial of John Doe" } }, descriptions: { en: { value: "court case" } }, claims: { P31: [{ mainsnak: { datavalue: { value: { id: "Q16510064" } } } }] } },
              Q2: { id: "Q2", labels: { en: { value: "City Lights" } }, descriptions: { en: { value: "1931 American film" } }, claims: { P31: [{ mainsnak: { datavalue: { value: { id: "Q11424" } } } }] } },
              Q3: { id: "Q3", labels: { en: { value: "Paul Smithe" } }, descriptions: { en: { value: "British person" } }, claims: { P31: [{ mainsnak: { datavalue: { value: { id: "Q5" } } } }] } },
              Q4: { id: "Q4", labels: { en: { value: "Paul Smith" } }, descriptions: { en: { value: "British fashion designer" } }, claims: { P31: [{ mainsnak: { datavalue: { value: { id: "Q5" } } } }], P27: [{ mainsnak: { datavalue: { value: { id: "Q145" } } } }] } },
            },
          }),
        };
      }
      return { ok: false };
    },
  });

  const fetched = await retriever.searchAndRetrieve({
    queries: ["Paul Smith"],
    category: "characters",
    limit: 5,
    knownAttributes: { origin_india: "NO", human: "YES" },
  });
  assert.deepEqual(
    fetched.map((e) => e.label),
    ["Paul Smith"]
  );
});

test("9. Database backup and legacy migration validate, deduplicate, quarantine invalid records & preserve leaderboard/gameplay history", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mindpeek-mig-"));
  const lbPath = path.join(tmpDir, "leaderboard.db");
  const kbPath = path.join(tmpDir, "knowledge.db");
  const backupRoot = path.join(tmpDir, "backups");

  try {
    // Seed legitimate leaderboard + session records in GameStore
    const store = new GameStore(lbPath, { disableRemoteSync: true });
    const created = store.createSession("characters");
    const sess = store.getAuthorizedSession(created.sessionId, created.sessionToken);
    sess.status = "won";
    sess.answers = [{ attribute: "human", question: "Is it a real person?", answer: "Yes" }];
    store.saveSession(sess);
    store.recordLeaderboardFromSession({
      sessionId: created.sessionId,
      sessionToken: created.sessionToken,
      playerName: "LegacyWinner",
    });
    store.close();

    // Seed dirty V1/mixed legacy knowledge database with invalid, noisy, corrupt, empty & duplicate records + completed_games
    const legacyDb = new DatabaseSync(kbPath);
    legacyDb.exec(`
      CREATE TABLE entities (
        id TEXT PRIMARY KEY,
        label TEXT NOT NULL,
        aliases TEXT NOT NULL,
        types TEXT NOT NULL,
        attributes TEXT NOT NULL,
        relationships TEXT NOT NULL,
        metadata TEXT NOT NULL
      );
      CREATE TABLE attribute_index (attribute TEXT NOT NULL, value TEXT NOT NULL, entity_id TEXT NOT NULL, PRIMARY KEY (attribute, value, entity_id));
      CREATE TABLE type_index (type TEXT NOT NULL, entity_id TEXT NOT NULL, PRIMARY KEY (type, entity_id));
      CREATE TABLE alias_index (alias TEXT NOT NULL, entity_id TEXT NOT NULL, PRIMARY KEY (alias, entity_id));
      CREATE TABLE completed_games (id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT UNIQUE, category TEXT NOT NULL, target_name TEXT NOT NULL, target_key TEXT NOT NULL, target_entity_id TEXT, won INTEGER NOT NULL, questions_asked INTEGER NOT NULL, wrong_guesses INTEGER NOT NULL DEFAULT 0, history_json TEXT NOT NULL, created_at TEXT NOT NULL);
      CREATE TABLE provisional_claims (claim_key TEXT PRIMARY KEY, entity_key TEXT NOT NULL, entity_label TEXT NOT NULL, category TEXT NOT NULL, attribute TEXT NOT NULL, attribute_value TEXT NOT NULL, question_text TEXT NOT NULL, positive_votes INTEGER NOT NULL DEFAULT 0, negative_votes INTEGER NOT NULL DEFAULT 0, sessions_json TEXT NOT NULL DEFAULT '[]', promoted INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL);
    `);

    const ins = legacyDb.prepare(
      "INSERT INTO entities (id, label, aliases, types, attributes, relationships, metadata) VALUES (?, ?, ?, ?, ?, ?, ?)"
    );
    ins.run(
      "seed_miyazaki",
      "Hayao Miyazaki",
      JSON.stringify(["H. Miyazaki"]),
      JSON.stringify(["human"]),
      JSON.stringify({ human: true, filmmaker: true, origin_japan: true }),
      JSON.stringify({}),
      JSON.stringify({ source: "seed", popularity: 85, trustLevel: "trusted" })
    );
    ins.run(
      "wd_miyazaki_dup",
      "H. Miyazaki",
      JSON.stringify(["Hayao Miyazaki"]),
      JSON.stringify(["human"]),
      JSON.stringify({ human: true }),
      JSON.stringify({}),
      JSON.stringify({ source: "wikidata", popularity: 20, trustLevel: "verified_external" })
    );
    ins.run(
      "noise_trial",
      "Trial of John Doe",
      JSON.stringify([]),
      JSON.stringify([]),
      JSON.stringify({}),
      JSON.stringify({}),
      JSON.stringify({ source: "wikidata", summary: "Court case" })
    );
    ins.run(
      "empty_ext_stub",
      "Sparse Mystery Figure",
      JSON.stringify([]),
      JSON.stringify(["human"]),
      JSON.stringify({}),
      JSON.stringify({}),
      JSON.stringify({ source: "wikidata", summary: "Incomplete stub", trustLevel: "provisional" })
    );
    ins.run("corrupt_row", "Broken Entity", "[", "[]", "{", "{}", "{}");
    legacyDb.prepare(
      "INSERT INTO completed_games (session_id, category, target_name, target_key, target_entity_id, won, questions_asked, wrong_guesses, history_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    ).run("hist-1", "characters", "Hayao Miyazaki", "hayao_miyazaki", "seed_miyazaki", 1, 7, 0, "[]", "2026-10-01T00:00:00Z");
    legacyDb.close();

    const report = runBackupAndMigrateAll({
      backupRoot,
      stamp: "test-run",
      leaderboardPath: lbPath,
      knowledgePaths: [kbPath],
    });

    assert.equal(report.backups.length, 2);
    for (const b of report.backups) {
      assert.equal(fs.existsSync(b.backup), true);
    }
    assert.equal(report.leaderboard.before.gameResults, 1);
    assert.equal(report.leaderboard.after.gameResults, 1);
    assert.equal(report.leaderboard.before.sessions, 1);
    assert.equal(report.leaderboard.after.sessions, 1);

    const mig = report.knowledgeMigrations[0];
    assert.equal(mig.result.scanned, 5);
    assert.equal(mig.result.validKept, 1);
    assert.equal(mig.result.quarantinedInvalid, 3);
    assert.equal(mig.result.quarantinedDuplicates, 1);
    assert.equal(mig.result.categoryRepaired, 2);
    assert.equal(mig.statsAfter.completedGames, 1, "completed_games preserved across migration");

    // Verify re-opening migrated DB is idempotent & preserves merged attributes
    const verifiedKb = new KnowledgeBase(kbPath);
    try {
      const mig2 = verifiedKb.runMigrations();
      assert.equal(mig2.skipped, true);
      const survived = verifiedKb.get("seed_miyazaki");
      assert.equal(survived?.label, "Hayao Miyazaki");
      assert.equal(survived?.category, "characters");
      assert.equal(verifiedKb.getQuarantinedEntities().length, 4);
    } finally {
      verifiedKb.close();
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("10. Database reads enforce entity validation directly even on unmigrated/bypassed rows", () => {
  const kb = new KnowledgeBase(":memory:", { autoMigrate: false });
  try {
    kb.add({
      id: "char_ok",
      label: "Marie Curie",
      aliases: ["Madame Curie"],
      category: "characters",
      types: ["human"],
      attributes: { human: true, scientist: true, female: true },
    });

    // Simulate dirty external rows present directly inside SQLite tables bypassing importer validation
    const rawIns = kb.storage.database.prepare(
      "INSERT INTO entities (id, label, category, popularity, trust_level, aliases, types, attributes, relationships, metadata, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    );
    rawIns.run(
      "dirty_film_in_char",
      "City Lights",
      "characters",
      90,
      "verified_external",
      "[]",
      '["work"]',
      '{}',
      "{}",
      JSON.stringify({ source: "wikidata", wikidataInstanceIds: ["Q11424"], summary: "1931 American romantic comedy film" }),
      ""
    );
    rawIns.run(
      "dirty_noise_trial",
      "Trial of John Doe",
      "characters",
      95,
      "provisional",
      '["John Doe Trial"]',
      "[]",
      "{}",
      "{}",
      JSON.stringify({ source: "wikidata", wikidataInstanceIds: ["Q16510064"], summary: "Court case" }),
      ""
    );
    rawIns.run(
      "dirty_empty_stub",
      "Unfilled Person",
      "characters",
      80,
      "provisional",
      "[]",
      '["human"]',
      "{}",
      "{}",
      JSON.stringify({ source: "wikidata", trustLevel: "provisional", summary: "Some stub" }),
      ""
    );
    kb.storage.insertAttribute.run("human", "true", "dirty_film_in_char");
    kb.storage.insertType.run("human", "dirty_empty_stub");
    kb.storage.insertAlias.run("john doe trial", "dirty_noise_trial");
    kb.storage.insertAlias.run("city lights", "dirty_film_in_char");

    // Every single read path must reject invalid records on read
    assert.equal(kb.get("dirty_film_in_char"), null);
    assert.equal(kb.get("dirty_noise_trial"), null);
    assert.equal(kb.get("dirty_empty_stub"), null);
    assert.equal(kb.searchAlias("John Doe Trial", 5, { category: "characters" }).length, 0);
    assert.equal(kb.searchAlias("City Lights", 5, { category: "characters" }).length, 0);
    assert.deepEqual(
      kb.getByAttribute("human", true, 20, { category: "characters" }).map((e) => e.id),
      ["char_ok"]
    );
    assert.deepEqual(
      kb.getByType("human", 20, { category: "characters" }).map((e) => e.id),
      ["char_ok"]
    );
    assert.deepEqual(
      kb.getBoundedEntities({ category: "characters", limit: 20 }).map((e) => e.id),
      ["char_ok"]
    );
    assert.deepEqual(
      kb.queryCandidates({ category: "characters", positiveAttrs: ["human"], limit: 20 }).map((e) => e.id),
      ["char_ok"]
    );
  } finally {
    kb.close();
  }
});
