import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { CandidatePool } from "../engine/candidates.js";
import { Guesser } from "../engine/guesser.js";
import { buildSessionEvidenceState } from "../engine/evidenceState.js";
import { readSourceEvidence } from "../engine/openWorldEvidence.js";
import { getQuestionText } from "../engine/questionGraph.js";
import { evaluateQuestionQualityGate } from "../engine/questionQualityGate.js";
import { resolveCanonicalQuestion } from "../engine/questionRegistry.js";
import { evaluateQuestionInformationGain } from "../engine/questionSelector.js";
import { createMindPeekApp } from "../index.js";
import { ExternalKnowledgeRetriever, extractTraitsFromTextDescription } from "../knowledge/externalRetriever.js";
import { KnowledgeBase } from "../knowledge/importer.js";
import { installReviewedProfiles } from "../knowledge/reviewedProfiles.js";
import { refreshImportedTraits } from "../knowledge/traitEvidence.js";
import { TursoKnowledgeSync } from "../services/tursoKnowledgeSync.js";
import { HybridEngine } from "../services/hybridEngine.js";

const bathysphereClues = [
  ["physical_object", "Is it something you can touch?", "YES"],
  ["kitchen_item", "Is it used in a kitchen?", "NO"],
  ["steel_cable", "Does it use a steel cable?", "YES"],
  ["quartz_windows", "Does it have quartz windows?", "YES"],
  ["two_occupants", "Can it carry two people?", "YES"],
  ["diving_chamber", "Is it a diving chamber?", "YES"],
  ["self_propelled", "Can it propel itself?", "NO"],
  ["handheld", "Can you hold it in one hand?", "NO"],
].map(([attribute, question, answer]) => ({ attribute, question, answer }));

test("novel spoken clues retrieve and support a held-out object without a model or catalog entry", async () => {
  const kb = new KnowledgeBase(":memory:");
  const requests = [];
  const articleLookups = [];
  const retriever = new ExternalKnowledgeRetriever({
    fetchFn: async url => {
      const params = new URL(url).searchParams;
      const title = params.get("titles");
      if (title) {
        articleLookups.push(title);
        return { ok: true, json: async () => ({ query: { pages: [{
          title, extract: "It was lowered on a steel cable. It could carry two people.",
        }] } }) };
      }
      const search = params.get("gsrsearch") || "";
      requests.push(search);
      const pages = search.includes("quartz windows") && search.includes("steel cable") ? [{
        pageid: 17,
        title: "Bathysphere",
        description: "Spherical deep-sea diving chamber and scientific device",
        extract: "The crew conducted dives for underwater research.",
      }] : [];
      const snippets = pages.length ? [{
        pageid: 17,
        snippet: 'It had <span class="searchmatch">quartz windows</span>.',
      }] : [];
      return { ok: true, json: async () => ({ query: { pages, search: snippets } }) };
    },
  });
  const engine = new HybridEngine({
    knowledgeBase: kb, proposeFn: null, enableWikimediaDiscovery: true, externalRetriever: retriever,
  });
  try {
    assert.equal(kb.searchAlias("Bathysphere", 1).length, 0);
    const turn = await engine.nextTurn({
      category: "objects", answers: bathysphereClues,
      rejectedGuesses: [], maxQuestions: 80, aiCallsUsed: 0, engineState: {},
    });
    assert.ok(requests.some(query => query.includes("quartz windows") &&
      query.includes("steel cable") && !query.includes("propel")));
    assert.equal(turn.diagnostics.discovery.addedCount, 1);
    assert.deepEqual(articleLookups, ["Bathysphere"]);
    assert.equal(turn.type, "guess", JSON.stringify({
      decision: turn.diagnostics.guessDecision, top: turn.diagnostics.leadingCandidates.slice(0, 2),
    }));
    assert.equal(turn.guess, "Bathysphere");
    const saved = kb.searchAlias("Bathysphere", 1)[0];
    assert.equal(saved.label, "Bathysphere");
    assert.equal(saved.attributes.steel_cable, undefined, "Round-specific inference must stay out of shared facts");
  } finally {
    kb.close();
  }
});

test("retrieved prose supports unseen predicates and prevents unquoted claims from becoming facts", () => {
  const { history } = buildSessionEvidenceState({ category: "objects", answers: bathysphereClues });
  const entity = {
    attributes: { physical_object: true },
    metadata: { evidenceText: "The spherical device was lowered on a steel cable. It had windows made of fused quartz." },
  };
  const grounded = readSourceEvidence(entity, history, [
    { attribute: "quartz_windows", value: true, quote: "It had windows made of fused quartz." },
    { attribute: "self_propelled", value: true, quote: "It could travel on its own with a motor." },
  ]);
  assert.equal(grounded.attributes.steel_cable, true);
  assert.equal(grounded.attributes.quartz_windows, true);
  assert.equal(grounded.attributes.self_propelled, undefined);
  assert.equal(grounded.attributes.handheld, undefined);
  assert.deepEqual(entity.attributes, { physical_object: true });
});

test("a Wikipedia cooldown leaves exact-title Wikidata verification available", async () => {
  const requests = [];
  const result = data => ({ ok: true, json: async () => data });
  const retriever = new ExternalKnowledgeRetriever({
    fetchFn: async url => {
      const request = new URL(url);
      requests.push(request.hostname);
      if (request.hostname === "en.wikipedia.org") return { ok: false, status: 429 };
      if (request.searchParams.get("action") === "wbsearchentities") {
        return result({ search: [{ id: "Q2185131" }] });
      }
      return result({ entities: { Q2185131: {
        id: "Q2185131",
        labels: { en: { value: "Bathysphere" } },
        descriptions: { en: { value: "spherical deep-sea diving chamber and scientific device" } },
        sitelinks: { enwiki: { title: "Bathysphere" } },
        claims: {},
      } } });
    },
  });
  const hits = await retriever.searchAndRetrieve({
    category: "objects", queries: ["Bathysphere"], lookupTitles: ["Bathysphere"],
  });
  assert.deepEqual(hits.map(hit => hit.label), ["Bathysphere"]);
  assert.equal(retriever.isCoolingDown(), true);
  assert.equal(retriever.isCoolingDown("https://www.wikidata.org"), false);
  assert.deepEqual(requests, ["en.wikipedia.org", "www.wikidata.org", "www.wikidata.org"]);
});

test("the planner can distinguish two retrieved candidates with an unseen question", async () => {
  const kb = new KnowledgeBase(":memory:");
  const description = "Spherical deep-sea diving chamber and scientific device lowered on a steel cable.";
  const pages = [
    { title: "Bathysphere", description, extract: "It had quartz windows and could carry two people." },
    { title: "Benthoscope", description, extract: "It had quartz windows and carried one observer." },
  ];
  const externalRetriever = new ExternalKnowledgeRetriever({
    fetchFn: async () => ({ ok: true, json: async () => ({ query: { pages } }) }),
  });
  const engine = new HybridEngine({
    knowledgeBase: kb, externalRetriever,
    proposeFn: async ({ sourceCandidates }) => {
      assert.equal(sourceCandidates.length, 2);
      assert.ok(sourceCandidates.some(({ label, text }) => label === "Bathysphere" && text.includes("carry two")));
      return {
        provider: "mock:planner", searchQueries: [], candidates: [],
        candidateQuestions: [{
          question: "Can it carry two people?",
          attributeHint: "two_occupants",
          entityAnswers: { Bathysphere: true, Benthoscope: false },
        }],
      };
    },
  });
  const session = {
    category: "objects", maxQuestions: 80, rejectedGuesses: [], aiCallsUsed: 0, engineState: {},
    answers: [...bathysphereClues.filter(clue => clue.attribute !== "two_occupants"),
      { attribute: "wooden", question: "Is it often made of wood?", answer: "NO" }],
  };
  try {
    const turn = await engine.nextTurn(session);
    assert.equal(turn.type, "question");
    assert.equal(turn.question, "Can it carry two people?");
    assert.equal(turn.diagnostics.selectedQuestion.source, "llm_hybrid_v3");
    assert.equal(turn.engineState.discoveredEntities.length, 2);
  } finally {
    kb.close();
  }
});

test("established domains admit relevant questions and suppress unrelated ones", () => {
  const check = (attribute, category, knownAttributes, question = getQuestionText(attribute, category)) =>
    evaluateQuestionQualityGate({ attribute, question, category, knownAttributes });
  assert.equal(check("sovereign_country", "places", { human_made: "NO" }).valid, true);
  const habitat = check("cave_dwelling", "animals", { amphibian: "YES" });
  assert.equal(habitat.valid, true);
  assert.equal(habitat.canonicalId, "cave_dwelling");
  assert.equal(check("language_english", "brands", {}).valid, false);
  const science = { scientific_phenomenon: "YES" };
  assert.equal(check("involves_vapor", "anything", science).valid, true);
  for (const attribute of ["filmed_in_india", "sold_in_supermarkets", "video_games_brand"]) {
    assert.equal(check(attribute, "anything", science).valid, false, attribute);
  }
  assert.equal(check("dyn_4_0", "anything", science, "Do grocery stores sell it?").valid, false);
  assert.equal(resolveCanonicalQuestion("Is it in Southeast Asia?", null, "places").canonicalId,
    "origin_southeast_asia");
});

test("lookahead finds an unlocked regional follow-up and ignores unrelated questions", () => {
  const pool = new CandidatePool([
    { id: "a", label: "Asian coastal town", attributes: { origin_asia: true, origin_south_india: true, actor: true } },
    { id: "b", label: "Asian inland town", attributes: { origin_asia: true, origin_south_india: false, actor: false } },
    { id: "c", label: "European coastal town", attributes: { origin_asia: false, origin_south_india: false, actor: true } },
    { id: "d", label: "European inland town", attributes: { origin_asia: false, origin_south_india: false, actor: false } },
  ]);
  const evaluate = (allAttributes) => evaluateQuestionInformationGain(pool, "origin_asia", {
    category: "places", lookaheadDepth: 2, allAttributes,
  });
  const unrelated = evaluate(["origin_asia", "actor"]);
  assert.equal(unrelated.lookaheadGain, unrelated.informationGain);
  const regional = evaluate(["origin_asia", "origin_south_india", "actor"]);
  assert.ok(regional.lookaheadGain > regional.informationGain);
});

test("anime is distinct from general animation, and unrelated country and franchise questions are gated", () => {
  const question = "Is your character from an anime?";
  const resolved = resolveCanonicalQuestion(question, "animated", "characters");
  assert.equal(resolved.canonicalId, "anime_character");
  assert.equal(resolved.attributeKey, "anime_character");
  const combined = resolveCanonicalQuestion("Is your character from a cartoon or anime?", "animated", "characters");
  assert.equal(combined.canonicalId, "animated");
  const answers = [{ question, attribute: "animated", answer: "Yes" }];
  const check = (attribute, text, history = answers) =>
    evaluateQuestionQualityGate({ attribute, question: text, category: "characters", answers: history });
  assert.equal(check("dyn_8_0", "Is your character from Marvel?").valid, false);
  assert.equal(check("dyn_8_1", "Is your character from India?").valid, false);
  assert.equal(check("dc", "Is your character from DC Comics?").valid, false);
  assert.equal(check("marvel", "Is your character from Marvel?", [
    ...answers,
    { question: "Is your character a superhero?", attribute: "superhero", answer: "Yes" },
    { question: "Is your character from comics or manga?", attribute: "comic_character", answer: "Yes" },
  ]).valid, false);
  assert.equal(check("supernatural_powers", "Does your character have superpowers?").valid, true);
  assert.equal(check("anime_character", question, [{
    question: "Is your character from a cartoon or anime?", attribute: "animated", answer: "Yes",
  }]).valid, true);
  assert.equal(check("marvel", "Is your character from Marvel?", [
    { question: "Is your character fictional?", attribute: "fictional", answer: "Yes" },
    { question: "Is your character a superhero?", attribute: "superhero", answer: "Yes" },
  ]).valid, true);
});

test("answering Yes to anime in a resumed round keeps the next eight API questions on branch", async () => {
  const { app, store, knowledgeBase } = createMindPeekApp({
    databasePath: ":memory:", disableRemoteSync: true, proposeFn: null,
    imageLookupFn: async () => ({}),
  });
  const { sessionId, sessionToken, session } = store.createSession({ category: "characters" });
  session.answers = [{ question: "Is your character a real person?", attribute: "human", answer: "No" }];
  session.currentQuestion = "Is your character from anime?";
  session.currentAttribute = "animated";
  session.activeQuestionId = "animated";
  session.activeTurnId = randomUUID();
  store.saveSession(session);

  const server = await new Promise((resolve) => {
    const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
  });
  const post = async (endpoint, body) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/game/${endpoint}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sessionId, sessionToken, ...body }),
    });
    assert.equal(response.status, 200);
    return response.json();
  };
  try {
    let turn = await post("resume", {});
    assert.equal(turn.question, session.currentQuestion);
    for (let i = 0; i < 8; i++) {
      turn = await post("answer", {
        answer: i === 0 ? "Yes" : "Don't Know", revision: turn.revision,
        questionId: turn.questionId, turnId: turn.turnId, requestId: randomUUID(),
      });
      assert.equal(turn.type, "question");
      assert.doesNotMatch(turn.question, /\b(?:marvel|dc comics|india|japan)\b/i);
      assert.doesNotMatch(turn.attribute, /^(?:origin_|birthplace_|residence_)/);
    }
    assert.equal(store.getAuthorizedSession(sessionId, sessionToken).answers[1].attribute, "anime_character");
  } finally {
    await new Promise((resolve) => server.close(resolve));
    store.close();
    knowledgeBase.close();
  }
});

test("source-grounded traits replace broken assumptions from older imports", () => {
  const food = refreshImportedTraits({
    id: "wd_Q1", category: "food",
    metadata: { summary: "Vegetarian steamed snack made with fermented batter.", wikidataInstanceIds: ["Q746549"] },
    attributes: { baked_bread_pastry: true, fermented: true },
  });
  assert.equal(food.attributes.steamed_food, true);
  assert.equal(food.attributes.baked_bread_pastry, false);
  assert.equal(food.attributes.contains_meat, false);
  const brand = refreshImportedTraits({
    id: "wd_Q2", category: "brands",
    metadata: { summary: "American enterprise software company.", wikidataInstanceIds: ["Q4830453"] },
    attributes: { tech_brand: true, sells_online_digital: true },
  });
  assert.equal(brand.attributes.enterprise_software_brand, true);
  assert.equal(brand.attributes.sells_online_digital, undefined);
  const animal = extractTraitsFromTextDescription("An aquatic, cave-dwelling salamander.", "animals");
  assert.equal(animal.cave_dwelling, true);
  assert.equal(animal.aquatic, true);
  assert.equal(animal.amphibian, true);
  assert.equal(animal.released_after_2010, undefined);
});

test("reviewed profiles replace conflicting facts, preserve existing aliases and index the new evidence", () => {
  const kb = new KnowledgeBase(":memory:");
  try {
    kb.add({
      id: "wd_Q626974", label: "planimeter", category: "objects", aliases: ["Area meter"], types: ["object"],
      attributes: { measures_area: true, electronic: true, reading: false, physical_object: true },
      metadata: { trustLevel: "verified_external" },
    });
    installReviewedProfiles(kb);
    const count = kb.getEntityCount();
    installReviewedProfiles(kb);
    assert.equal(kb.getEntityCount(), count);
    const instrument = kb.searchAlias("Area meter", 1, { category: "objects" })[0];
    assert.equal(instrument.attributes.electronic, false);
    assert.equal(instrument.metadata.sources.filter((item) => item.name === "reviewed_reference").length, 1);
    assert.ok(kb.getByAttribute("traces_outline", true).some(({ id }) => id === instrument.id));
  } finally {
    kb.close();
  }
});

test("descriptive Wikipedia lookup uses one batched request and caches evidence-filtered results", async () => {
  const urls = [];
  const retriever = new ExternalKnowledgeRetriever({ fetchFn: async (url) => {
    urls.push(new URL(url));
    return { ok: true, json: async () => ({ query: { pages: [
      { index: 1, title: "Polar planimeter", description: "Mechanical instrument",
        extract: "A mechanical instrument used to determine the area of a shape." },
      { index: 2, title: "Instrument", pageprops: { disambiguation: "" }, extract: "Multiple meanings" },
    ] } }) };
  } });
  const query = "mechanical instrument measures area";
  const input = { queries: [query], descriptiveQueries: [query], category: "objects" };
  const [candidate] = await retriever.searchAndRetrieve(input);
  assert.equal(candidate.label, "Polar planimeter");
  assert.deepEqual(candidate.aliases, []);
  assert.equal(candidate.attributes.measures_area, true);
  assert.equal(urls[0].searchParams.get("generator"), "search");
  assert.deepEqual(await retriever.searchAndRetrieve({
    ...input, knownAttributes: { measures_area: "NO", mechanical_tool: "NO" },
  }), []);
  assert.equal(urls.length, 1);
});

test("the combined remote candidate queries stay within the full turn budget", async () => {
  const batches = [];
  const sync = new TursoKnowledgeSync({
    knowledgeBase: {},
    tursoClient: {
      enabled: true,
      async executeBatch(statements) {
        batches.push(statements);
        return statements.map(() => ({ rows: [] }));
      },
    },
  });
  sync.remoteReady = true;
  await sync.fetchCandidatesForTurn({ category: "anything" });
  await sync.fetchCandidatesForTurn({ category: "anything", positiveAttrs: ["aquatic"], excludeIds: ["rejected"] });
  await sync.fetchCandidatesForTurn({ category: "anything", limit: 19 });
  assert.deepEqual(batches.map((batch) => batch.reduce((total, statement) => total + statement.args.at(-1), 0)),
    [220, 220, 19]);
  assert.ok(batches[1].every(({ sql, args }) => sql.includes("NOT IN") && args.includes("rejected")));
});

test("candidate hydration retains a newer sourced knowledge profile", async () => {
  const stale = {
    id: "wd_Q626974", label: "Planimeter", category: "objects",
    attributes: { physical_object: true, measuring_tool: true, portable: true, electronic: false },
    metadata: { trustLevel: "verified_external", retrievedAt: "2025-01-01T00:00:00Z" },
  };
  const refreshed = {
    ...stale,
    attributes: { ...stale.attributes, measures_area: true },
    metadata: { ...stale.metadata, retrievedAt: "2026-01-01T00:00:00Z" },
  };
  let saved;
  const sync = new TursoKnowledgeSync({
    knowledgeBase: { get: () => refreshed, storage: { saveMany: (rows) => { saved = rows; } } },
    tursoClient: {
      enabled: true,
      executeBatch: async () => [{ rows: [{ entity_json: JSON.stringify(stale) }] }],
    },
  });
  sync.remoteReady = true;
  const rows = await sync.fetchCandidatesForTurn({ category: "objects" });
  assert.deepEqual(rows, [refreshed]);
  assert.deepEqual(saved, [refreshed]);
});

test("several independent verified clues can beat a long tail of sparse profiles", () => {
  const attributes = { scientific_phenomenon: true, heat_effect: true, involves_liquid: true, involves_vapor: true };
  const entity = (id, facts, trustLevel = "verified_external") => ({
    id, label: id, category: "anything", attributes: facts, metadata: { trustLevel },
  });
  const evaluate = (addEquallySupportedRival) => {
    const candidates = [entity("Effect with matching clues", attributes)];
    for (let index = 0; index < 90; index++) {
      candidates.push(entity(`Sparse effect ${index}`, { scientific_phenomenon: true }));
    }
    if (addEquallySupportedRival) candidates.push(entity("Also matches every clue", attributes));
    const pool = new CandidatePool(candidates);
    for (const attribute of Object.keys(attributes)) pool.applyEvidence(attribute, "YES");
    return new Guesser().evaluate({ candidatePool: pool, questionsAsked: 4, questionsRemaining: 0, maxQuestions: 80 });
  };
  assert.equal(evaluate(false).reason, "verified_distinctive_evidence");
  assert.equal(evaluate(true).shouldGuess, false);
});
