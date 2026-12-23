import assert from "node:assert/strict";
import test from "node:test";
import { collectCatalogQuestions } from "../engine/adaptiveInquiry.js";
import { CandidatePool } from "../engine/candidates.js";
import { evaluateQuestionInformationGain } from "../engine/questionSelector.js";
import { ExternalKnowledgeRetriever, mapWikidataRecordToEntity } from "../knowledge/externalRetriever.js";
import { KnowledgeBase } from "../knowledge/importer.js";
import { HybridEngine } from "../services/hybridEngine.js";

const claim = id => ({ rank: "normal", mainsnak: { datavalue: { value: { id } } } });
function film(id, director) {
  return {
    id, labels: { en: { value: `Film ${id}` } },
    aliases: { en: [{ value: `Release ${id}` }] },
    descriptions: { en: { value: "Feature film" } },
    claims: { P31: [claim("Q11424")], P57: director ? [claim(director)] : [] },
  };
}
const ok = payload => ({ ok: true, json: async () => payload });

test("structured imports create questions for arbitrary relations and leave missing claims unknown", async () => {
  const records = Array.from({ length: 24 }, (_, i) =>
    mapWikidataRecordToEntity(film(`Q${1000 + i}`, i < 12 ? "Q9001" : i === 12 ? "Q9002" : null), "movies")
  );
  const candidates = new CandidatePool(records);
  const labels = new Map([["Q9001", "Director One"], ["Q9002", "Director Two"]]);
  const game = { category: "movies", expandedKnown: {}, candidates };
  const questions = await collectCatalogQuestions(game, async ids =>
    new Map(ids.map(id => [id, labels.get(id)]))
  );
  assert.equal(questions[0].question, "Was it directed by Director One?");
  assert.equal(records[0].attributes.wd_p57_q9001, true);
  assert.equal(records[20].attributes.wd_p57_q9001, undefined);
  const gain = attribute => evaluateQuestionInformationGain(candidates, attribute).informationGain;
  assert.ok(gain("wd_p57_q9001") > gain("wd_p57_q9002"));
});

test("a confirmed generated relation discovers and persists new identities independently of the model", async () => {
  const kb = new KnowledgeBase(":memory:");
  const calls = [];
  const entity = film("Q6000", "Q9001");
  const externalRetriever = new ExternalKnowledgeRetriever({
    fetchFn: async raw => {
      const url = new URL(raw);
      calls.push(url);
      if (url.hostname === "query.wikidata.org") {
        return ok({ results: { bindings: [{ item: { value: "http://www.wikidata.org/entity/Q6000" } }] } });
      }
      if (url.searchParams.has("ids")) return ok({ entities: { Q6000: entity } });
      return ok({ query: { pages: [] } });
    },
  });
  const engine = new HybridEngine({ knowledgeBase: kb, externalRetriever, proposeFn: null, enableWikimediaDiscovery: true });
  try {
    assert.equal(kb.get("wd_Q6000"), null);
    const turn = await engine.nextTurn({
      category: "movies", maxQuestions: 80, aiCallsUsed: 0, rejectedGuesses: [], engineState: {},
      answers: [{ attribute: "wd_p57_q9001", answer: "YES", question: "Was it directed by Director One?" }],
    });
    assert.ok(calls.some(url => url.searchParams.get("query")?.includes("wdt:P57 wd:Q9001")));
    const stored = kb.get("wd_Q6000");
    assert.deepEqual(stored.relationships.wikidata.P57, ["Q9001"]);
    assert.equal(stored.aliases[0], "Release Q6000");
    assert.equal(turn.diagnostics.discovery.addedCount, 1);
  } finally {
    kb.close();
  }
});

test("normal gameplay chooses an informative generated question when catalog entities share broad traits", async () => {
  const kb = new KnowledgeBase(":memory:");
  try {
    const records = Array.from({ length: 160 }, (_, i) => mapWikidataRecordToEntity(
      film(`Q${2000 + i}`, i % 2 ? "Q9001" : "Q9002"), "movies",
    ));
    kb.ingestVerifiedEntities(records);
    kb.addMany(["Q9001", "Q9002"].map((id, index) => ({
      id: `wd_${id}`, label: `Director ${index + 1}`, category: "characters",
      types: ["human"], attributes: { human: true, director: true },
    })));
    const engine = new HybridEngine({ knowledgeBase: kb, proposeFn: null });
    const turn = await engine.nextTurn({
      category: "movies", maxQuestions: 80, aiCallsUsed: 0, rejectedGuesses: [], engineState: {},
      answers: [
        { attribute: "movie", answer: "YES", question: "Is it a movie?" },
        { attribute: "animated", answer: "NO", question: "Is it animated?" },
        { attribute: "genre_horror", answer: "NO", question: "Is it scary or horror?" },
      ],
    });
    assert.equal(turn.type, "question");
    assert.equal(turn.diagnostics.selectedQuestion.source, "wikidata_relation");
    assert.match(turn.question, /^Was it directed by Director [12]\?$/);
  } finally {
    kb.close();
  }
});

test("completed guesses and corrections create reusable questions exactly once per round", async () => {
  const kb = new KnowledgeBase(":memory:");
  try {
    const entity = mapWikidataRecordToEntity(film("Q6001", "Q9001"), "movies");
    kb.ingestVerifiedEntities([entity]);
    const input = {
      category: "movies", targetName: entity.label, targetEntityId: entity.id,
      history: [{ attribute: "unreliable_narrator", answer: "Yes", question: "Does it have an unreliable narrator?" }],
    };
    kb.recordCompletedGame({ ...input, sessionId: "win", won: true });
    kb.recordCompletedGame({ ...input, sessionId: "win", won: true });
    assert.equal(kb.get(entity.id).attributes.unreliable_narrator, undefined);
    kb.recordCompletedGame({ ...input, sessionId: "miss-a", won: false });
    kb.recordCompletedGame({ ...input, sessionId: "miss-b", won: false });
    kb.ingestVerifiedEntities([entity]);
    const stored = kb.get(entity.id);
    assert.equal(stored.attributes.unreliable_narrator, true);
    assert.equal(kb.getProvisionalClaimsForEntity(entity.label)[0].positiveVotes, 3);
    const game = { category: "movies", expandedKnown: {}, candidates: new CandidatePool([stored]) };
    const reusable = await collectCatalogQuestions(game);
    assert.ok(reusable.some(question => question.question === input.history[0].question));
  } finally {
    kb.close();
  }
});

test("structured discovery can use graph results when the separate entity API is rate-limited", async () => {
  const retriever = new ExternalKnowledgeRetriever({
    fetchFn: async url => new URL(url).hostname === "query.wikidata.org"
      ? ok({ results: { bindings: [{
          item: { value: "https://www.wikidata.org/entity/Q6002" },
          itemLabel: { value: "Film Q6002" },
          itemDescription: { value: "Feature film" },
          instance: { value: "http://www.wikidata.org/entity/Q11424" },
        }] } })
      : { ok: false, status: 429 },
  });
  const result = await retriever.searchByRelations({
    category: "movies", attributes: { wd_p57_q9001: "YES" },
  });
  assert.equal(result.ok, true);
  assert.equal(result.entities[0].attributes.wd_p57_q9001, true);
  assert.equal(result.entities[0].metadata.wikidataGraphVersion, undefined);
});
