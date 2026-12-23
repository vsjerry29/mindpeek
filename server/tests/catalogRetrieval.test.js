import { ExternalKnowledgeRetriever, mapWikidataRecordToEntity } from "../knowledge/externalRetriever.js";
import { directGraphFilters } from "../knowledge/graphFacts.js";
import { CandidateRetriever } from "../engine/retriever.js";
import { validateStoredEntity } from "../knowledge/migration.js";
import { evaluateQuestionQualityGate } from "../engine/questionQualityGate.js";
import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { KnowledgeBase } from "../knowledge/importer.js";
import { HybridEngine } from "../services/hybridEngine.js";
import { TursoKnowledgeSync } from "../services/tursoKnowledgeSync.js";
import { normalizeKey } from "../knowledge/normalizer.js";
import { refreshImportedTraits, extractDistinctiveTraits } from "../knowledge/traitEvidence.js";
import { CandidatePool } from "../engine/candidates.js";
import { evaluateQuestionInformationGain } from "../engine/questionSelector.js";

function memoryRemote(kb) {
  const db = new DatabaseSync(":memory:");
  const tursoClient = {
    enabled: true,
    async execute(sql, args = []) { return { rows: db.prepare(sql).all(...args) }; },
    async executeBatch(stmts) { return Promise.all(stmts.map(stmt => this.execute(stmt.sql, stmt.args))); },
  };
  return { db, sync: new TursoKnowledgeSync({ knowledgeBase: kb, tursoClient }) };
}

const object = (id, attributes, popularity = 90) => ({
  id, label: "Instrument " + id, category: "objects", types: ["object"],
  attributes: { physical_object: true, ...attributes }, metadata: { popularity, trustLevel: "trusted" },
});

test("title-case answers reach the full remote index before limiting, including weak negatives", async () => {
  const kb = new KnowledgeBase();
  const { db, sync } = memoryRemote(kb);
  try {
    const entities = Array.from({ length: 600 }, (_, i) => object("item" + i,
      { handheld: true, electronic: true, metallic: false }));
    const rare = object("rare", { handheld: true, electronic: false, metallic: true, uses_magnets: true }, 1);
    entities.push(rare);
    assert.ok(await sync.pushKnowledgeBatch(entities));
    // Simulate the missing/stale remote index rows observed on historical imports.
    db.prepare("DELETE FROM kb_attribute_index WHERE entity_id=?").run(rare.id);
    const engine = new HybridEngine({ knowledgeBase: kb, knowledgeSync: sync, proposeFn: null });
    const answers = [
      ["uses_magnets", "Yes"], ["handheld", "Yes"], ["electronic", "No"], ["metallic", "Probably"],
      ["wooden", "Probably Not"], ["portable", "Don't Know"],
    ].map(([attribute, answer]) => ({ attribute, answer, question: "Is it " + attribute + "?" }));
    await engine.nextTurn({ category: "objects", answers, engineState: {}, aiCallsUsed: 0 });
    assert.equal(kb.get(rare.id)?.label, rare.label);
    assert.ok(kb.getEntityCount("objects") < 300);
    kb.addMany(entities);
    assert.equal(kb.queryCandidates({ category: "objects", limit: 1,
      observed: Object.fromEntries(answers.map(item => [item.attribute, item.answer])) })[0].id, rare.id);
  } finally { db.close(); kb.close(); }
});

test("generated distinctions survive normal DB replay but never become verified catalog facts", async () => {
  const kb = new KnowledgeBase();
  try {
    const engine = new HybridEngine({ knowledgeBase: kb, proposeFn: null });
    const rows = Array.from({ length: 14 }, (_, i) => object("gear" + i, { wooden: false }, 100));
    kb.addMany(rows);
    const session = { category: "objects", answers: [{ attribute: "wooden", answer: "No", question: "Is it wooden?" }],
      engineState: { bufferedQuestions: [{ question: "Can it fold in half?", attributeHint: "folds_in_half",
        entityAnswers: Object.fromEntries(rows.map((row, i) => [row.label, i % 2 === 0])) }] }, aiCallsUsed: 0 };
    const turn = await engine.nextTurn(session);
    assert.equal(turn.attribute, "folds_in_half");
    const { game } = engine._reconstructGame({ ...session, engineState: turn.engineState,
      answers: [...session.answers, { question: turn.question, attribute: turn.attribute, answer: "Yes" }] });
    const mapped = game.candidates.getAll().filter(entry => entry.entity.id.startsWith("gear"));
    assert.ok(mapped.some(entry => entry.entity.attributes.folds_in_half === false));
    assert.ok(mapped.some(entry => entry.entity.attributes.folds_in_half === true));
    assert.equal(kb.get(rows[0].id).attributes.folds_in_half, undefined);
    assert.deepEqual(engine._normalizeEntityAnswersMap([{ label: "Other", value: "unknown" }]), {});
  } finally { kb.close(); }
});

test("misses and wins survive stale serverless caches, duplicate sessions and the recent-round limit", async () => {
  const kb = new KnowledgeBase();
  const { db, sync } = memoryRemote(kb);
  const cold = new KnowledgeBase();
  try {
    const entity = object("telescope", { electronic: false });
    kb.add(entity);
    const engine = new HybridEngine({ knowledgeBase: kb, knowledgeSync: sync, proposeFn: null });
    const learn = (service, id, won) => service.recordRevealedOutcome({
      session: { sessionId: id, category: "objects", answers: [
        { attribute: "has_tripod", answer: "Yes", question: "Does it have a tripod?" },
        { attribute: "electronic", answer: "Yes", question: "Is it electronic?" },
      ] }, revealedAnswer: entity.label, won,
    });
    await learn(engine, "round-a", false);
    await learn(engine, "round-a", false);
    const freshSync = new TursoKnowledgeSync({ knowledgeBase: cold, tursoClient: sync.turso });
    const fresh = new HybridEngine({ knowledgeBase: cold, knowledgeSync: freshSync, proposeFn: null });
    await learn(fresh, "round-b", true);
    assert.equal(cold.get(entity.id).attributes.has_tripod, true);
    assert.equal(cold.get(entity.id).attributes.electronic, false);
    assert.equal(db.prepare("SELECT count(*) n FROM kb_completed_games").get().n, 2);
    assert.equal(db.prepare("SELECT value FROM kb_attribute_index WHERE entity_id=? AND attribute='has_tripod'").get(entity.id).value, "true");
  } finally { db.close(); kb.close(); cold.close(); }
});

test("description dates separate otherwise identical profiles and absent fields yield zero gain", () => {
  const rows = [1975, 1995].map(year => refreshImportedTraits({ id: "wd_Q" + year,
    category: "characters", label: "Person " + year, attributes: { human: true },
    metadata: { wikidataInstanceIds: ["Q5"], summary: "Actor (born " + year + ")" } }));
  const pool = new CandidatePool(rows);
  assert.ok(evaluateQuestionInformationGain(pool, "birth_before_1980").informationGain > 0.3);
  assert.equal(evaluateQuestionInformationGain(pool, "unrecorded_fact").informationGain, 0);
  assert.notEqual(normalizeKey("東京"), normalizeKey("京都"));
});

test("habitat clues remain available after mammals imply non-human identity", () => {
  for (const [attribute, question] of [["lives_in_groups", "Does it live in big groups?"],
    ["wild_animal", "Does it live in the wild?"]]) {
    const result = evaluateQuestionQualityGate({ attribute, question, knownAttributes: { mammal: "YES" }, category: "animals" });
    assert.equal(result.valid, true);
    assert.equal(result.canonicalId, attribute);
  }
});

test("mixed legacy sources cannot introduce model traits into verified records", () => {
  const entity = object("legacy", { portable: true });
  entity.metadata = { trustLevel: "verified_external", sources: [{ name: "wikidata" }, { name: "llm_discovery" }] };
  assert.equal(validateStoredEntity(entity).valid, false);
  const kb = new KnowledgeBase();
  try {
    kb.ingestVerifiedEntities([entity]);
    assert.equal(kb.getEntityCount(), 0);
  } finally { kb.close(); }
});

test("abstract descriptions distinguish processes from participants and cognitive effects", () => {
  const process = extractDistinctiveTraits("Geological process involving water and rock", "anything");
  assert.equal(process.scientific_phenomenon, true);
  assert.equal(process.physical_object, false);
  assert.equal(process.psychological_effect, undefined);
  const bias = extractDistinctiveTraits("Cognitive bias affecting risk perception", "anything");
  assert.equal(bias.psychological_effect, true);
  assert.equal(bias.abstract_concept, true);
  assert.deepEqual(extractDistinctiveTraits("A book on cognitive bias", "objects"), {});
});

test("one erroneous answer does not hide an otherwise well-supported candidate behind the shortlist", () => {
  const kb = new KnowledgeBase();
  try {
    const shared = { wooden: true, portable: true };
    kb.addMany(Array.from({ length: 36 }, (_, i) => object("common" + i, shared)));
    kb.add(object("rare", { ...shared, musical_instrument: true, electronic: false }, 1));
    const observed = { wooden: "YES", portable: "YES", physical_object: "YES",
      musical_instrument: "YES", electronic: "YES" };
    const retriever = new CandidateRetriever(kb, { maxCandidates: 20 });
    const rows = retriever.retrieve({ category: "objects", observed });
    assert.ok(rows.some(row => row.id === "rare"));
    const pool = new CandidatePool(rows);
    for (const [key, answer] of Object.entries(observed)) pool.applyEvidence(key, answer);
    assert.equal(pool.getAll().find(c => c.entity.id === "rare").strongContradictions, 1);
    rows[0].attributes.wooden = false;
    assert.equal(retriever.retrieve({ category: "objects", observed })[0].attributes.wooden, true);
  } finally { kb.close(); }
});

test("the original script and folded Latin spelling both reach an exact identity", async () => {
  const kb = new KnowledgeBase();
  const urls = [];
  try {
    const retriever = new ExternalKnowledgeRetriever({ fetchFn: async url => {
      urls.push(new URL(url));
      return { ok: true, json: async () => url.includes("wbsearchentities") ? { search: [{ id: "Q123" }] } :
        { entities: { Q123: { id: "Q123", labels: { en: { value: "Café tool" }, ta: { value: "கருவி" } },
          descriptions: { en: { value: "wooden handheld tool" } }, claims: {} } } } };
    } });
    const result = await retriever.resolveCanonicalEntity("கருவி", "objects", kb);
    assert.equal(result?.id, "wd_Q123");
    assert.equal(urls[0].searchParams.get("language"), "ta");
    kb.ingestVerifiedEntities([result]);
    assert.equal(kb.searchAlias("Cafe-tool")[0]?.id, "wd_Q123");
    assert.equal(kb.searchAlias("கருவி")[0]?.id, "wd_Q123");
  } finally { kb.close(); }
});

test("completed rounds weight tentative evidence, withdraw disputed facts and count an answer once", () => {
  const kb = new KnowledgeBase();
  try {
    const item = object("testcase", { electronic: false });
    kb.add(item);
    const vote = (sessionId, answer) => kb.recordCompletedGame({ sessionId, won: true, targetName: item.label,
      category: item.category, targetEntityId: item.id, history: [
        { attribute: "folding", answer, informationGain: 0.25 }, { attribute: "electronic", answer: "Yes" },
      ] });
    vote("a", "Probably"); vote("a", "Probably"); vote("b", "Probably");
    assert.equal(kb.get(item.id).attributes.folding, undefined);
    vote("c", "Yes");
    assert.equal(kb.get(item.id).attributes.folding, true);
    vote("d", "No");
    assert.equal(kb.get(item.id).attributes.folding, undefined);
    assert.equal(kb.get(item.id).attributes.electronic, false);
    assert.equal(kb.learning.getQuestionStatsMap().folding.timesAsked, 4);
    assert.equal(kb.learning.getQuestionStatsMap().folding.avgInfoGain, 0.25);
  } finally { kb.close(); }
});

test("graph discovery uses confirmed facts, rejects arbitrary keys and never infers life from a missing death claim", () => {
  assert.deepEqual(directGraphFilters("characters", { human: "YES", actor: "YES", origin_uk: "PROBABLY_YES" }), []);
  assert.deepEqual(directGraphFilters("characters", { human: "YES", actor: "YES", origin_uk: "YES", malicious: "YES" })
    .map(item => item.property), ["P106", "P27", "P31"]);
  const entity = mapWikidataRecordToEntity({ id: "Q777", labels: { en: { value: "Example" } }, claims: {
    P31: [{ mainsnak: { datavalue: { value: { id: "Q5" } } } }],
    P569: [{ mainsnak: { datavalue: { value: { time: "+1976-01-01T00:00:00Z" } } } }],
  } }, "characters");
  assert.equal(entity.attributes.alive, undefined);
  assert.equal(entity.attributes.birth_before_1980, true);
});

test("contrastive article lookup checks the item ID and caches only public text", async () => {
  let calls = 0;
  const retriever = new ExternalKnowledgeRetriever({fetchFn: async () => {
    calls++;
    return { ok: true, json: async () => ({ query: { pages: [
      { title: "Shared name", extract: "A keyboard instrument.", pageprops: { wikibase_item: "Q111" } },
      { title: "Other", extract: "A musical keyboard.", pageprops: { wikibase_item: "Q444" } },
    ] } }) };
  }});
  const leaders = ["111", "222"].map(id => {
    const entity = object("wd_Q" + id, {});
    entity.metadata.wikipediaTitle = id === "111" ? "Shared name" : "Other";
    return { entity, strongContradictions: 0, independentSupportClusters: 3 };
  });
  const matches = await retriever.compareCatalogLeaders(leaders);
  assert.deepEqual(matches.map(item => item.id), ["wd_Q111"]);
  assert.equal(matches[0].attributes.keyboard_instrument, true);
  assert.equal(leaders[0].entity.attributes.keyboard_instrument, undefined);
  await retriever.compareCatalogLeaders(leaders);
  assert.equal(calls, 1);
});

test("graph occupations and overlapping date questions share history across wording changes", () => {
  const gate = (attribute, question, known) => evaluateQuestionQualityGate({
    category: "characters", attribute, question, knownAttributes: { human: "YES", ...known },
  });
  assert.equal(gate("wd_p106_q36180", "Is your character known as a writer?", {writer: "YES"}).valid, false);
  assert.equal(gate("historical", "Did this person live before 1950?", {birth_before_1950: "YES"}).valid, false);
  assert.equal(gate("birth_before_1950", "Were they born before 1950?", {historical: "UNKNOWN"}).valid, false);
});
