import assert from "node:assert/strict";
import http from "node:http";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";

import { createMindPeekApp } from "../index.js";
import { CandidatePool } from "../engine/candidates.js";
import { evaluateQuestionQualityGate } from "../engine/questionQualityGate.js";
import {
  buildQuestionHistoryEntry,
  getGeographyLevel,
  resolveCanonicalQuestion,
} from "../engine/questionRegistry.js";
import { KnowledgeBase } from "../knowledge/importer.js";
import { ExternalKnowledgeRetriever } from "../knowledge/externalRetriever.js";
import { seedKnowledgeBase } from "../knowledge/seedData.js";
import { TRUST_LEVELS } from "../knowledge/schema.js";
import { HybridEngine } from "../services/hybridEngine.js";
import { TursoHttpClient } from "../services/tursoClient.js";
import { TursoKnowledgeSync } from "../services/tursoKnowledgeSync.js";

/**
 * Stateful in-memory SQLite remote Turso simulator.
 * Executes real SQL queries, optimistic revision CAS, ALTER TABLE migrations,
 * and instruments kb_entities row reads to prove zero unbounded full-DB fetches per turn.
 */
function createSqlBackedTursoMock() {
  const remoteDb = new DatabaseSync(":memory:");
  const metrics = {
    sqlCount: 0,
    unboundedKbScans: 0,
    maxKbEntityRowsRead: 0,
    casConflicts: 0,
    turnHydrationFetches: 0,
    queries: [],
  };

  function decodeArg(arg) {
    if (!arg || arg.type === "null") return null;
    if (arg.type === "integer" || arg.type === "float") return Number(arg.value);
    return String(arg.value ?? "");
  }

  function encodeCell(val) {
    if (val === null || val === undefined) return { type: "null" };
    if (typeof val === "number") {
      return Number.isInteger(val)
        ? { type: "integer", value: String(val) }
        : { type: "float", value: String(val) };
    }
    if (typeof val === "bigint") {
      return { type: "integer", value: val.toString() };
    }
    return { type: "text", value: String(val) };
  }

  const client = new TursoHttpClient({
    url: "libsql://mindpeek-v5-test.turso.io",
    authToken: "mock-v5-token",
    fetchFn: async (_url, init) => {
      const body = JSON.parse(init.body);
      const results = [];
      for (const req of body.requests || []) {
        if (req.type !== "execute") {
          if (req.type === "close") {
            results.push({ type: "ok", response: { type: "close" } });
          }
          continue;
        }

        const sql = String(req.stmt?.sql || "").trim();
        const params = (req.stmt?.args || []).map(decodeArg);
        metrics.sqlCount += 1;
        metrics.queries.push(sql);

        try {
          if (
            params.length === 0 &&
            sql.split(";").filter((part) => part.trim()).length > 1
          ) {
            remoteDb.exec(sql);
            results.push({
              type: "ok",
              response: {
                type: "execute",
                result: { cols: [], rows: [], affected_row_count: 0 },
              },
            });
            continue;
          }

          const isReader =
            /^\s*(SELECT|PRAGMA|WITH|EXPLAIN)\b/i.test(sql) || /\bRETURNING\b/i.test(sql);
          const stmt = remoteDb.prepare(sql);
          if (isReader) {
            const rawRows = stmt.all(...params);
            const colDefs =
              rawRows.length > 0
                ? Object.keys(rawRows[0]).map((name) => ({ name }))
                : (stmt.columns?.() || []).map((c) => ({ name: c.name }));
            const colNames = colDefs.map((c) => c.name);
            const rows = rawRows.map((row) => colNames.map((n) => encodeCell(row[n])));

            if (/FROM\s+kb_entities\b/i.test(sql)) {
              if (!/\bWHERE\b/i.test(sql) && !/\bLIMIT\b/i.test(sql)) {
                metrics.unboundedKbScans += 1;
              }
              if (colNames.includes("entity_json")) {
                metrics.turnHydrationFetches += 1;
                metrics.maxKbEntityRowsRead = Math.max(
                  metrics.maxKbEntityRowsRead,
                  rows.length
                );
              }
            }

            results.push({
              type: "ok",
              response: {
                type: "execute",
                result: { cols: colDefs, rows, rows_read: rows.length },
              },
            });
          } else {
            const info = stmt.run(...params);
            const affected = Number(info.changes || 0);
            if (/^UPDATE\s+sessions\b.*revision\s*=\s*\?/is.test(sql) && affected === 0) {
              metrics.casConflicts += 1;
            }
            results.push({
              type: "ok",
              response: {
                type: "execute",
                result: {
                  cols: [],
                  rows: [],
                  affected_row_count: affected,
                  last_insert_rowid: info.lastInsertRowid
                    ? String(info.lastInsertRowid)
                    : null,
                },
              },
            });
          }
        } catch (err) {
          results.push({
            type: "error",
            error: { message: err.message, code: "SQLITE_ERROR" },
          });
        }
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ results }),
        text: async () => JSON.stringify({ results }),
      };
    },
  });

  return { remoteDb, client, metrics };
}

function buildRichSparseFixtures() {
  const mk = (id, label, category, popularity, attributes, aliases = []) => ({
    id,
    label,
    aliases,
    category,
    types: [category],
    attributes,
    metadata: {
      popularity,
      trustLevel: TRUST_LEVELS.VERIFIED,
      sourceConfidence: 0.94,
      summary: `${label} (${category})`,
      wikipediaTitle: label,
      sources: [{ name: "v5_fixture", retrievedAt: "2026-12-03T00:00:00Z" }],
    },
  });

  const entities = [
    // Uncommon / difficult + iconic benchmark fixtures across all 8 categories
    mk("wd_fix_char_tesla", "Nikola Tesla", "characters", 93, {
      human: true,
      human_species: true,
      fictional: false,
      alive: false,
      male: true,
      scientist: true,
      origin_europe: true,
      origin_us: true,
      historical: true,
      language_english: true,
    }),
    mk("fix_char_malvo", "Lorne Malvo", "characters", 54, {
      human: false,
      human_species: true,
      fictional: true,
      villain_antagonist: true,
      criminal_role: true,
      male: true,
      live_action: true,
      tv_series: true,
      origin_north_america: true,
      origin_us: true,
      supernatural_powers: false,
      superhero: false,
      animated: false,
      comic_character: false,
      movie: false,
      language_english: true,
    }),
    mk("fix_char_kurosawa_hero", "Sanjuro Kuwabatake", "characters", 48, {
      human: false,
      human_species: true,
      fictional: true,
      male: true,
      historical: true,
      live_action: true,
      origin_asia: true,
      origin_japan: true,
      language_japanese: true,
      animated: false,
    }),
    mk("fix_char_obama", "Barack Obama", "characters", 96, {
      human: true,
      human_species: true,
      fictional: false,
      alive: true,
      male: true,
      politician: true,
      head_of_state: true,
      origin_north_america: true,
      origin_us: true,
      language_english: true,
    }, ["Barack Hussein Obama"]),

    mk("fix_ani_saiga", "Saiga antelope", "animals", 38, {
      animal: true,
      mammal: true,
      bird: false,
      reptile: false,
      aquatic: false,
      wild_animal: true,
      herbivore: true,
      carnivore: false,
      has_horns_antlers: true,
      has_four_legs: true,
      lives_in_groups: true,
      distinctive_nose_snout: true,
      origin_asia: true,
      can_fly: false,
      domestic_pet: false,
      larger_than_dog: true,
    }),
    mk("fix_ani_kakapo", "Kakapo", "animals", 42, {
      animal: true,
      mammal: false,
      bird: true,
      reptile: false,
      aquatic: false,
      wild_animal: true,
      herbivore: true,
      can_fly: false,
      nocturnal: true,
      lays_eggs: true,
      origin_oceania: true,
      domestic_pet: false,
    }),
    mk("fix_ani_fossa", "Fossa", "animals", 36, {
      animal: true,
      mammal: true,
      bird: false,
      reptile: false,
      aquatic: false,
      wild_animal: true,
      carnivore: true,
      has_tail: true,
      climbs_trees: true,
      origin_africa: true,
      can_fly: false,
      domestic_pet: false,
    }),

    mk("fix_obj_plumb", "Plumb bob", "objects", 34, {
      physical_object: true,
      construction_tool: true,
      measuring_tool: true,
      electronic: false,
      handheld: true,
      metallic: true,
      ancient_pre1900: true,
      portable: true,
      household_item: false,
      musical_instrument: false,
      wearable: false,
    }),
    mk("fix_obj_spirit", "Spirit level", "objects", 46, {
      physical_object: true,
      construction_tool: true,
      measuring_tool: true,
      electronic: false,
      handheld: true,
      household_item: true,
      portable: true,
      metallic: true,
      ancient_pre1900: false,
    }),

    mk("fix_plc_svalbard", "Svalbard", "places", 48, {
      island_place: true,
      sovereign_country: false,
      city: false,
      natural_feature: true,
      human_made: false,
      origin_europe: true,
      origin_nordic: true,
      origin_norway: true,
      cold_climate: true,
      snow_winter: true,
      coastal_sea: true,
      big_population: false,
    }),
    mk("fix_plc_bled", "Lake Bled", "places", 45, {
      sovereign_country: false,
      city: false,
      water_body: true,
      natural_feature: true,
      origin_europe: true,
      popular_tourist_spot: true,
      island_place: true,
    }),

    mk("fix_mov_coherence", "Coherence", "movies", 52, {
      movie: true,
      tv_series: false,
      live_action: true,
      animated: false,
      language_english: true,
      origin_north_america: true,
      origin_us: true,
      released_after_2010: true,
      released_after_2020: false,
      released_before_1995: false,
      genre_scifi_fantasy: true,
      genre_action_thriller: true,
      urban_realistic_setting: true,
      franchise_sequel: false,
    }),
    mk("fix_mov_guilty", "The Guilty", "movies", 44, {
      movie: true,
      tv_series: false,
      live_action: true,
      animated: false,
      language_english: false,
      origin_europe: true,
      origin_nordic: true,
      origin_denmark: true,
      released_after_2010: true,
      genre_action_thriller: true,
      genre_drama: true,
    }),

    mk("fix_brd_tissot", "Tissot", "brands", 62, {
      tech_brand: false,
      apparel_brand: false,
      watch_jewelry: true,
      luxury_segment: true,
      founded_before_1970: true,
      released_after_2010: false,
      origin_europe: true,
      origin_switzerland: true,
      automotive_brand: false,
      food_brand: false,
    }),
    mk("fix_brd_fjallraven", "Fjallraven", "brands", 55, {
      tech_brand: false,
      apparel_brand: true,
      outdoor_gear: true,
      luxury_segment: false,
      founded_before_1970: true,
      released_after_2010: false,
      origin_europe: true,
      origin_nordic: true,
      origin_sweden: true,
    }),

    mk("fix_foo_khachapuri", "Khachapuri", "food", 42, {
      sweet: false,
      savory: true,
      spicy: false,
      cooked_hot: true,
      baked_bread_pastry: true,
      contains_meat: false,
      contains_dairy: true,
      contains_cheese: true,
      vegetarian_friendly: true,
      eaten_with_hands: true,
      beverage: false,
      street_food: false,
      origin_europe: true,
      origin_asia: true,
    }),
    mk("fix_foo_poffertjes", "Poffertjes", "food", 40, {
      sweet: true,
      savory: false,
      cooked_hot: true,
      baked_bread_pastry: true,
      contains_dairy: true,
      street_food: true,
      dessert_item: true,
      origin_europe: true,
      origin_netherlands: true,
    }),

    mk("fix_any_doppler", "Doppler effect", "anything", 58, {
      scientific_phenomenon: true,
      psychological_effect: false,
      sound_effect: true,
      light_effect: true,
      motion_effect: true,
      abstract_concept: true,
      human: false,
      animal: false,
      physical_object: false,
      fictional: false,
      human_made: false,
      natural_feature: false,
      ancient_pre1900: true,
    }),
    mk("fix_any_pareidolia", "Pareidolia", "anything", 46, {
      scientific_phenomenon: true,
      psychological_effect: true,
      abstract_concept: true,
      human: false,
      animal: false,
      physical_object: false,
      fictional: false,
      human_made: false,
      natural_feature: false,
    }),
  ];

  // Add 350+ realistic sparse entities across all 8 categories so CandidatePool scales past 220+
  // while leaving varying subsets of attributes omitted (true sparse DB reality).
  const countries = [
    ["origin_europe", "origin_france"],
    ["origin_europe", "origin_uk"],
    ["origin_europe", "origin_germany"],
    ["origin_europe", "origin_italy"],
    ["origin_asia", "origin_japan"],
    ["origin_asia", "origin_korea"],
    ["origin_asia", "origin_india"],
    ["origin_north_america", "origin_us"],
    ["origin_south_america", "origin_brazil"],
  ];

  for (let i = 0; i < 65; i++) {
    const [cont, ctry] = countries[i % countries.length];
    const isFictional = i % 2 === 0;
    const attrs = {
      human: !isFictional,
      human_species: i % 5 !== 0,
      fictional: isFictional,
      male: i % 3 !== 0,
      alive: !isFictional && i % 4 === 1,
      movie: isFictional && i % 4 === 0,
      tv_series: isFictional && i % 6 === 0,
      [cont]: true,
      [ctry]: true,
    };
    if (i % 4 === 0) attrs.actor = true;
    if (i % 7 === 0) attrs.musician = true;
    if (i % 9 === 0) attrs.athlete = true;
    if (i % 11 === 0) attrs.scientist = true;
    if (i % 8 === 0) attrs.superhero = true;
    entities.push(
      mk(`wd_sparse_char_${i}`, `Sparse Character ${i}`, "characters", 40 + (i % 45), attrs)
    );
  }

  for (let i = 0; i < 45; i++) {
    const [cont] = countries[i % countries.length];
    entities.push(
      mk(`wd_sparse_ani_${i}`, `Sparse Animal ${i}`, "animals", 35 + (i % 40), {
        animal: true,
        mammal: i % 3 === 0,
        bird: i % 3 === 1,
        aquatic: i % 5 === 0,
        wild_animal: true,
        carnivore: i % 2 === 0,
        herbivore: i % 2 === 1,
        can_fly: i % 3 === 1,
        domestic_pet: false,
        [cont]: true,
      })
    );
  }

  for (let i = 0; i < 45; i++) {
    const [cont] = countries[i % countries.length];
    const catList = ["objects", "places", "movies", "brands", "food", "anything"];
    const cat = catList[i % catList.length];
    const attrs =
      cat === "objects"
        ? { physical_object: true, construction_tool: i % 2 === 0, electronic: i % 2 === 1, handheld: i % 3 === 0 }
        : cat === "places"
          ? { [cont]: true, sovereign_country: i % 4 === 0, city: i % 4 === 1, coastal_sea: i % 2 === 0 }
          : cat === "movies"
            ? {
                [cont]: true,
                movie: i % 3 !== 0,
                tv_series: i % 3 === 0,
                animated: i % 5 === 0,
                released_after_2010: i % 2 === 0,
              }
            : cat === "brands"
              ? { [cont]: true, tech_brand: i % 2 === 0, apparel_brand: i % 2 === 1 }
              : cat === "food"
                ? { [cont]: true, sweet: i % 2 === 0, savory: i % 2 === 1, cooked_hot: i % 3 === 0 }
                : {
                    scientific_phenomenon: i % 2 === 0,
                    abstract_concept: true,
                    human: false,
                    animal: false,
                  };
    entities.push(mk(`wd_sparse_${cat}_${i}`, `Sparse ${cat} ${i}`, cat, 38 + (i % 45), attrs));
  }

  for (let i = 0; i < 40; i++) {
    const [cont, ctry] = countries[i % countries.length];
    entities.push(
      mk(`wd_sparse_plc_extra_${i}`, `Sparse Place Extra ${i}`, "places", 40 + (i % 40), {
        [cont]: true,
        [ctry]: true,
        natural_feature: i % 2 === 0,
        human_made: i % 2 === 1,
        coastal_sea: i % 3 === 0,
        island_place: i % 5 === 0,
      })
    );
  }

  return entities;
}

async function createServerInstance(tursoClient, { proposeFn = null } = {}) {
  const kb = new KnowledgeBase(":memory:", { autoMigrate: true });
  seedKnowledgeBase(kb);
  const knowledgeSync = new TursoKnowledgeSync({ tursoClient, knowledgeBase: kb });
  await knowledgeSync.initRemote();
  await knowledgeSync.syncFromRemote({ force: true });

  const { app, store, knowledgeBase: appKb } = createMindPeekApp({
    databasePath: ":memory:",
    knowledgeBase: kb,
    tursoClient,
    knowledgeSync,
    proposeFn:
      proposeFn ||
      (async () => ({
        provider: "local:kb-engine",
        candidateProposals: [],
        candidateQuestions: [],
        fallbackUsed: false,
      })),
  });

  await store.initRemote();

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  return {
    baseUrl,
    app,
    kb: appKb,
    close: async () => {
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
      store.close();
      appKb.close();
    },
  };
}

async function postJson(baseUrl, route, body) {
  const res = await fetch(`${baseUrl}${route}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = await res.json();
  return { status: res.status, json };
}

test("1. Serverless multi-instance CAS, idempotent retries, /resume reload recovery & bounded <=220 Turso fetches", async () => {
  const turso = createSqlBackedTursoMock();
  const seedKb = new KnowledgeBase(":memory:", { autoMigrate: true });
  seedKnowledgeBase(seedKb);
  const allFixtures = [
    ...seedKb.storage.getAllEntities(5000),
    ...buildRichSparseFixtures(),
  ];
  seedKb.storage.saveMany(allFixtures);
  seedKb.recomputeMarginals();

  const bootstrapSync = new TursoKnowledgeSync({
    tursoClient: turso.client,
    knowledgeBase: seedKb,
  });
  await bootstrapSync.initRemote();
  await bootstrapSync.pushKnowledgeBatch(allFixtures, { includeIndexes: true });
  await bootstrapSync.pushMarginalsToRemote(seedKb);
  seedKb.close();

  // Reset fetch telemetry before gameplay begins
  turso.metrics.unboundedKbScans = 0;
  turso.metrics.maxKbEntityRowsRead = 0;
  turso.metrics.turnHydrationFetches = 0;

  // Instance A starts session (cold container #1)
  let sessionId;
  let sessionToken;
  let turn1;
  const inst1 = await createServerInstance(turso.client);
  try {
    const started = await postJson(inst1.baseUrl, "/api/game/start", {
      category: "characters",
      requestId: "req-start-1",
    });
    assert.ok([200, 201].includes(started.status));
    assert.equal(started.json.revision, 1);
    assert.ok(started.json.turnId);
    assert.ok(started.json.questionId);
    sessionId = started.json.sessionId;
    sessionToken = started.json.sessionToken;
    turn1 = started.json;
  } finally {
    await inst1.close();
  }

  // Instance B handles Turn 1 answer (cold container #2)
  let ans1;
  const inst2 = await createServerInstance(turso.client);
  try {
    ans1 = await postJson(inst2.baseUrl, "/api/game/answer", {
      sessionId,
      sessionToken,
      answer: "Yes",
      turnId: turn1.turnId,
      questionId: turn1.questionId,
      revision: turn1.revision,
      requestId: "req-ans-1",
    });
    assert.equal(ans1.status, 200);
    assert.equal(ans1.json.revision, 2);
    assert.notEqual(ans1.json.turnId, turn1.turnId);
  } finally {
    await inst2.close();
  }

  // Replay identical requestId on cold Instance C -> idempotent cached response, revision unchanged
  const inst3 = await createServerInstance(turso.client);
  try {
    const ans1Replay = await postJson(inst3.baseUrl, "/api/game/answer", {
      sessionId,
      sessionToken,
      answer: "Yes",
      turnId: turn1.turnId,
      questionId: turn1.questionId,
      revision: turn1.revision,
      requestId: "req-ans-1",
    });
    assert.equal(ans1Replay.status, 200);
    assert.equal(ans1Replay.json.revision, 2);
    assert.equal(ans1Replay.json.turnId, ans1.json.turnId);

    // Stale request with NEW requestId using old turn1 revision/turnId -> 409 Conflict with currentState
    const staleRes = await postJson(inst3.baseUrl, "/api/game/answer", {
      sessionId,
      sessionToken,
      answer: "No",
      turnId: turn1.turnId,
      questionId: turn1.questionId,
      revision: turn1.revision,
      requestId: "req-stale-bad",
    });
    assert.equal(staleRes.status, 409);
    assert.equal(staleRes.json.code, "stale_session_revision");
    assert.equal(staleRes.json.currentState.revision, 2);
    assert.equal(staleRes.json.currentState.turnId, ans1.json.turnId);
  } finally {
    await inst3.close();
  }

  // Instance D simulates browser refresh via POST /api/game/resume
  let resumed;
  const inst4 = await createServerInstance(turso.client);
  try {
    resumed = await postJson(inst4.baseUrl, "/api/game/resume", {
      sessionId,
      sessionToken,
    });
    assert.equal(resumed.status, 200);
    assert.equal(resumed.json.status, "active");
    assert.equal(resumed.json.revision, 2);
    assert.equal(resumed.json.turnId, ans1.json.turnId);
    assert.equal(resumed.json.question, ans1.json.question);
    assert.equal(resumed.json.questionNumber, 2);
    assert.equal(resumed.json.questionsAsked, 1);
  } finally {
    await inst4.close();
  }

  // Undo on cold Instance E -> returns revision=3 and fresh turnId !== turn1.turnId
  const inst5 = await createServerInstance(turso.client);
  try {
    const undone = await postJson(inst5.baseUrl, "/api/game/undo", {
      sessionId,
      sessionToken,
      revision: resumed.json.revision,
      requestId: "req-undo-1",
    });
    assert.equal(undone.status, 200);
    assert.equal(undone.json.revision, 3);
    assert.equal(undone.json.questionNumber, 1);
    assert.equal(undone.json.question, turn1.question);
    assert.notEqual(undone.json.turnId, turn1.turnId);

    // Pre-undo turnId must now return 409; fresh undo turnId succeeds
    const preUndoRetry = await postJson(inst5.baseUrl, "/api/game/answer", {
      sessionId,
      sessionToken,
      answer: "No",
      turnId: turn1.turnId,
      questionId: turn1.questionId,
      revision: 1,
      requestId: "req-old-after-undo",
    });
    assert.equal(preUndoRetry.status, 409);

    const postUndoAnswer = await postJson(inst5.baseUrl, "/api/game/answer", {
      sessionId,
      sessionToken,
      answer: "No",
      turnId: undone.json.turnId,
      questionId: undone.json.questionId,
      revision: undone.json.revision,
      requestId: "req-after-undo-ok",
    });
    assert.equal(postUndoAnswer.status, 200);
    assert.equal(postUndoAnswer.json.revision, 4);
    assert.equal(postUndoAnswer.json.questionNumber, 2);
  } finally {
    await inst5.close();
  }

  // Verify zero unbounded full-DB reads occurred during gameplay turns
  assert.equal(turso.metrics.unboundedKbScans, 0);
  assert.ok(turso.metrics.turnHydrationFetches >= 2);
  assert.ok(turso.metrics.maxKbEntityRowsRead <= 220);
});

test("2. Zero-bypass canonical repetition guard blocks paraphrases & Don't Know repeats while decoupling spatial facets", async () => {
  const answers = [
    {
      question: "Is your character real?",
      attribute: "human",
      canonicalIntent: "human",
      answer: "NO",
    },
    {
      question: "Is your character a current head of state?",
      attribute: "head_of_state",
      canonicalIntent: "head_of_state",
      answer: "UNKNOWN",
    },
    {
      question: "Is your character involved in politics?",
      attribute: "politician",
      canonicalIntent: "politician",
      answer: "NO",
    },
    {
      question: "Is your character originally from Japan?",
      attribute: "origin_japan",
      canonicalIntent: "origin_japan",
      answer: "NO",
    },
  ];
  const questionHistory = answers.map((a, idx) =>
    buildQuestionHistoryEntry({
      turnNumber: idx + 1,
      questionText: a.question,
      attributeHint: a.attribute,
      category: "characters",
      answer: a.answer,
    })
  );

  // Every paraphrase or semantic duplicate must be rejected by evaluateQuestionQualityGate
  const duplicateCandidates = [
    { q: "Is he a real person?", attr: "real_person" },
    { q: "Does your character exist in real life?", attr: "dyn_real_life" },
    { q: "Is your character currently serving as a head of state?", attr: "current_head_of_state" },
    { q: "Does he hold political office?", attr: "politics" },
    { q: "Is this character from Japan?", attr: "origin_japan" },
  ];

  for (const cand of duplicateCandidates) {
    const gate = evaluateQuestionQualityGate({
      question: cand.q,
      attribute: cand.attr,
      category: "characters",
      answers,
      questionHistory,
      knownAttributes: { origin_japan: "NO", politician: "NO", human: "NO" },
      conceptGain: 0.4,
      entityGain: 0.35,
      enforceContinentHierarchy: true,
    });
    assert.equal(gate.valid, false, `Duplicate paraphrase "${cand.q}" should be blocked (${gate.reason})`);
  }

  // Distinct spatial facet (fictional setting vs nationality) in movies MUST NOT be treated as origin_japan!
  const setInJapanGate = evaluateQuestionQualityGate({
    question: "Does the story take place in Japan?",
    attribute: "set_in_japan",
    category: "movies",
    answers: [
      {
        question: "Is this movie originally from Japan?",
        attribute: "origin_japan",
        canonicalIntent: "origin_japan",
        answer: "NO",
      },
    ],
    questionHistory: [
      buildQuestionHistoryEntry({
        turnNumber: 1,
        questionText: "Is this movie originally from Japan?",
        attributeHint: "origin_japan",
        category: "movies",
        answer: "NO",
      }),
    ],
    knownAttributes: { origin_japan: "NO" },
    conceptGain: 0.3,
    entityGain: 0.25,
    enforceContinentHierarchy: true,
  });
  assert.equal(setInJapanGate.valid, true, `Expected set_in_japan valid, got: ${setInJapanGate.reason}`);
  const resolvedSetInJapan = resolveCanonicalQuestion("Does the story take place in Japan?", "set_in_japan", "movies");
  assert.equal(resolvedSetInJapan.canonicalId, "set_in_japan");
  assert.equal(resolvedSetInJapan.relationship, "story_setting");

  const offlineRetriever = new ExternalKnowledgeRetriever({
    fetchFn: async () => ({ ok: false, status: 404 }),
  });

  // Also test HybridEngine with injected duplicate buffered questions
  const kb = new KnowledgeBase(":memory:", { autoMigrate: true });
  seedKnowledgeBase(kb);
  kb.storage.saveMany(buildRichSparseFixtures());
  const engine = new HybridEngine({
    knowledgeBase: kb,
    externalRetriever: offlineRetriever,
    proposeFn: async () => ({
      provider: "mock",
      candidateProposals: [],
      candidateQuestions: [
        {
          question: "Is your character currently serving as a head of state?",
          attributeHint: "current_head_of_state",
          topic: "origin",
          entityAnswers: { "Barack Obama": true, "Lorne Malvo": false },
        },
        {
          question: "Is he a real person?",
          attributeHint: "real_person",
          topic: "identity",
          entityAnswers: { "Nikola Tesla": true, "Lorne Malvo": false },
        },
      ],
    }),
  });

  const turn = await engine.nextTurn({
    sessionId: "s-canon",
    category: "characters",
    maxQuestions: 40,
    answers,
    questionHistory,
    rejectedGuesses: [],
    aiCallsUsed: 0,
    engineState: {
      bufferedQuestions: [
        {
          question: "Is your character currently serving as a head of state?",
          attributeHint: "current_head_of_state",
          _fromBuffer: true,
        },
      ],
    },
  });
  assert.equal(turn.type, "question");
  assert.notEqual(turn.canonicalIntent, "head_of_state");
  assert.notEqual(turn.canonicalIntent, "human");
  assert.notEqual(turn.canonicalIntent, "politician");
  kb.close();
});

test("3. Hierarchical geography stops country-by-country loops and prunes child countries on rejected continent", async () => {
  const kb = new KnowledgeBase(":memory:", { autoMigrate: true });
  seedKnowledgeBase(kb);
  kb.storage.saveMany(buildRichSparseFixtures());
  kb.recomputeMarginals();

  let aiCalls = 0;
  const offlineRetriever = new ExternalKnowledgeRetriever({
    fetchFn: async () => ({ ok: false, status: 404 }),
  });
  const engine = new HybridEngine({
    knowledgeBase: kb,
    externalRetriever: offlineRetriever,
    proposeFn: async () => {
      aiCalls += 1;
      return {
        provider: "mock",
        candidateProposals: [],
        candidateQuestions: [
          {
            question: "Is your character originally from Japan?",
            attributeHint: "origin_japan",
            topic: "geography",
          },
          {
            question: "Is your character originally from France?",
            attributeHint: "origin_france",
            topic: "geography",
          },
        ],
      };
    },
  });

  // Explicit Asia=NO and Europe=NO must suppress every child country in Asia and Europe
  const session = {
    sessionId: "s-geo",
    category: "characters",
    maxQuestions: 40,
    answers: [
      { attribute: "origin_asia", canonicalIntent: "origin_asia", question: "Is your character from Asia?", answer: "NO" },
      { attribute: "origin_europe", canonicalIntent: "origin_europe", question: "Is your character from Europe?", answer: "NO" },
    ],
    questionHistory: [
      buildQuestionHistoryEntry({ turnNumber: 1, questionText: "Is your character from Asia?", attributeHint: "origin_asia", category: "characters", answer: "NO" }),
      buildQuestionHistoryEntry({ turnNumber: 2, questionText: "Is your character from Europe?", attributeHint: "origin_europe", category: "characters", answer: "NO" }),
    ],
    rejectedGuesses: [],
    aiCallsUsed: 0,
    engineState: {},
  };

  for (let step = 0; step < 8; step++) {
    const turn = await engine.nextTurn(session);
    if (turn.engineState) session.engineState = turn.engineState;
    if (turn.type !== "question") break;
    const attr = turn.attribute || turn.canonicalIntent;
    assert.ok(
      !["origin_japan", "origin_korea", "origin_china", "origin_india", "origin_uk", "origin_france", "origin_germany", "origin_italy", "origin_spain"].includes(attr),
      `Blocked child country "${attr}" was asked after parent continent was ruled out`
    );
    const ansVal = attr === "origin_north_america" || attr === "origin_us" || attr === "fictional" || attr === "human_species" ? "YES" : "NO";
    session.answers.push({
      attribute: attr,
      canonicalIntent: turn.canonicalIntent || attr,
      question: turn.question,
      answer: ansVal,
    });
    session.questionHistory.push(
      buildQuestionHistoryEntry({
        turnNumber: session.answers.length,
        questionText: turn.question,
        attributeHint: attr,
        category: "characters",
        answer: ansVal,
      })
    );
  }

  // Also test fresh game Turn 0..8 never loops countries without asking continents
  const fresh = {
    sessionId: "s-geo-fresh",
    category: "places",
    maxQuestions: 40,
    answers: [],
    questionHistory: [],
    rejectedGuesses: [],
    aiCallsUsed: 0,
    engineState: {},
  };
  let consecutiveCountries = 0;
  for (let i = 0; i < 8; i++) {
    const turn = await engine.nextTurn(fresh);
    if (turn.engineState) fresh.engineState = turn.engineState;
    if (turn.type !== "question") break;
    const geo = getGeographyLevel(turn.attribute);
    if (geo?.level === "country") {
      consecutiveCountries += 1;
      assert.ok(consecutiveCountries <= 1, "Detected consecutive country loop before higher-level split");
    } else {
      consecutiveCountries = 0;
    }
    const ansVal =
      turn.attribute === "origin_europe" ||
      turn.attribute === "natural_feature" ||
      turn.attribute === "coastal_sea" ||
      turn.attribute === "island_place"
        ? "YES"
        : "NO";
    fresh.answers.push({
      attribute: turn.attribute,
      canonicalIntent: turn.canonicalIntent || turn.attribute,
      question: turn.question,
      answer: ansVal,
    });
    fresh.questionHistory.push(
      buildQuestionHistoryEntry({
        turnNumber: fresh.answers.length,
        questionText: turn.question,
        attributeHint: turn.attribute,
        category: "places",
        answer: ansVal,
      })
    );
  }
  assert.ok(aiCalls <= 2, `Expected <= 2 AI calls in geo loop test, got ${aiCalls}`);
  kb.close();
});

test("4. Deterministic filtering across all 8 categories narrows sparse pools cleanly without live AI", async () => {
  const kb = new KnowledgeBase(":memory:", { autoMigrate: true });
  seedKnowledgeBase(kb);
  const fixtures = buildRichSparseFixtures();
  kb.storage.saveMany(fixtures);
  kb.recomputeMarginals();

  const offlineRetriever = new ExternalKnowledgeRetriever({
    fetchFn: async () => ({ ok: false, status: 404 }),
  });
  const engine = new HybridEngine({
    knowledgeBase: kb,
    externalRetriever: offlineRetriever,
    proposeFn: null,
  });

  const testCases = [
    { category: "characters", targetLabel: "Lorne Malvo" },
    { category: "animals", targetLabel: "Saiga antelope" },
    { category: "objects", targetLabel: "Plumb bob" },
    { category: "places", targetLabel: "Svalbard" },
    { category: "movies", targetLabel: "Coherence" },
    { category: "brands", targetLabel: "Tissot" },
    { category: "food", targetLabel: "Khachapuri" },
    { category: "anything", targetLabel: "Doppler effect" },
  ];

  const targetByLabel = new Map(fixtures.map((e) => [e.label, e]));

  for (const tc of testCases) {
    const target = targetByLabel.get(tc.targetLabel);
    assert.ok(target, `Missing fixture ${tc.targetLabel}`);

    const session = {
      sessionId: `e2e-${tc.category}-${tc.targetLabel}`,
      category: tc.category,
      maxQuestions: 30,
      answers: [],
      questionHistory: [],
      rejectedGuesses: [],
      aiCallsUsed: 0,
      engineState: {},
    };

    const askedIntents = new Set();
    let guessed = null;
    for (let step = 0; step < 22; step++) {
      const turn = await engine.nextTurn(session);
      assert.equal(turn.didCallAi, false);
      session.engineState = turn.engineState || session.engineState;
      if (turn.type === "guess") {
        if (turn.guess.toLowerCase() === tc.targetLabel.toLowerCase()) {
          guessed = turn.guess;
          break;
        }
        session.rejectedGuesses.push(turn.guess);
        session.engineState.rejectedRecords = [
          ...(session.engineState.rejectedRecords || []),
          { label: turn.guess, atQuestion: session.answers.length, entity: null },
        ];
        continue;
      }
      if (turn.type !== "question") break;

      const resolved = resolveCanonicalQuestion(turn.question, turn.attribute, tc.category);
      const intentKey = turn.canonicalIntent || resolved.canonicalId;
      assert.equal(askedIntents.has(intentKey), false, `Repeated canonical intent ${intentKey} in ${tc.category}`);
      askedIntents.add(intentKey);

      const val = target.attributes[turn.attribute] ?? target.attributes[intentKey];
      const answerStr = val === true ? "YES" : val === false ? "NO" : "UNKNOWN";
      session.answers.push({
        attribute: turn.attribute,
        canonicalIntent: intentKey,
        question: turn.question,
        answer: answerStr,
      });
      session.questionHistory.push(
        buildQuestionHistoryEntry({
          turnNumber: session.answers.length,
          questionText: turn.question,
          attributeHint: turn.attribute,
          category: tc.category,
          answer: answerStr,
        })
      );
    }

    assert.equal(
      guessed?.toLowerCase(),
      tc.targetLabel.toLowerCase(),
      `Expected engine to guess ${tc.targetLabel} in ${tc.category}, got ${guessed}`
    );
  }

  kb.close();
});

test("5. Corroborated learning anti-poisoning, rejected alias exclusion & total AI outage graceful handling", async () => {
  const turso = createSqlBackedTursoMock();
  const inst = await createServerInstance(turso.client, {
    proposeFn: async () => ({
      provider: "offline:rate_limited",
      fallbackUsed: true,
      rateLimited: true,
      candidateProposals: [],
      candidateQuestions: [],
      providerErrors: [{ provider: "gemini", status: 429, message: "Quota exceeded" }],
    }),
  });

  try {
    // Insert Obama with alias into KB and verify candidate alias exclusion works cleanly
    const pool = new CandidatePool(buildRichSparseFixtures(), { includeUnknownHypothesis: true });
    pool.excludeEntity("Barack Hussein Obama");
    const obamaMatch = pool.getAll().find((c) => c.entity.label === "Barack Obama");
    assert.equal(obamaMatch, undefined, "Excluding alias must also exclude canonical Barack Obama");

    // Check game continues gracefully under total AI outage and supports post-uncertain reveal
    let curr = await postJson(inst.baseUrl, "/api/game/start", {
      category: "characters",
      maxQuestions: 5,
    });
    assert.ok([200, 201].includes(curr.status));
    const { sessionId, sessionToken } = curr.json;

    let endedStatus = null;
    for (let step = 0; step < 8; step++) {
      if (curr.json.type !== "question") {
        endedStatus = curr.json.type;
        break;
      }
      const next = await postJson(inst.baseUrl, "/api/game/answer", {
        sessionId,
        sessionToken,
        answer: "Don't Know",
        turnId: curr.json.turnId,
        questionId: curr.json.questionId,
        revision: curr.json.revision,
        requestId: `outage-turn-${step}`,
      });
      assert.equal(next.status, 200);
      assert.equal(JSON.stringify(next.json).includes("AIza"), false);
      assert.equal(JSON.stringify(next.json).includes("gsk_"), false);
      if (next.json.type === "guess") {
        const rej = await postJson(inst.baseUrl, "/api/game/guess", {
          sessionId,
          sessionToken,
          confirmed: false,
          turnId: next.json.turnId,
          revision: next.json.revision,
          requestId: `outage-rej-${step}`,
        });
        assert.equal(rej.status, 200);
        curr = rej;
        continue;
      }
      curr = next;
    }
    const finalState = endedStatus || curr.json.type || curr.json.status;
    assert.ok(
      ["uncertain", "lost"].includes(finalState),
      `Short round should finish cleanly under Don't Know, got: ${JSON.stringify(curr.json)}`
    );

    // Single player reveals "Nikola Tesla" -> must stay provisional without mutating kb_entities
    const rev1 = await postJson(inst.baseUrl, "/api/game/reveal", {
      sessionId,
      sessionToken,
      revealedAnswer: "Nikola Tesla",
      won: false,
    });
    assert.equal(rev1.status, 200);

    // Corroboration requires >= 2 independent sessions before promoting attributes
    const kb = inst.kb;
    kb.storage.saveMany(buildRichSparseFixtures());
    kb.recordCompletedGame({
      sessionId: "poison-sess-1",
      category: "characters",
      targetName: "Nikola Tesla",
      targetEntityId: "wd_fix_char_tesla",
      won: false,
      questionsAsked: 4,
      wrongGuesses: 1,
      history: [{ attribute: "female", question: "Is your character female?", answer: "Yes" }],
    });
    assert.notEqual(kb.storage.getEntity("wd_fix_char_tesla")?.attributes?.female, true);
    const teslaClaims = kb.getProvisionalClaimsForEntity("Nikola Tesla");
    assert.equal(teslaClaims.some((c) => c.attribute === "female" && Number(c.promoted) === 1), false);

    kb.recordCompletedGame({
      sessionId: "good-sess-1",
      category: "objects",
      targetName: "Plumb bob",
      targetEntityId: "fix_obj_plumb",
      won: true,
      questionsAsked: 6,
      wrongGuesses: 0,
      history: [{ attribute: "used_in_masonry", question: "Is it used in masonry?", answer: "Yes" }],
    });
    assert.notEqual(kb.storage.getEntity("fix_obj_plumb")?.attributes?.used_in_masonry, true);

    kb.recordCompletedGame({
      sessionId: "good-sess-2",
      category: "objects",
      targetName: "Plumb bob",
      targetEntityId: "fix_obj_plumb",
      won: true,
      questionsAsked: 6,
      wrongGuesses: 0,
      history: [{ attribute: "used_in_masonry", question: "Is it used in masonry?", answer: "Yes" }],
    });
    const plumbClaims = kb.getProvisionalClaimsForEntity("Plumb bob");
    assert.equal(plumbClaims.some((c) => c.attribute === "used_in_masonry" && Number(c.promoted) === 1), true);
    assert.equal(kb.storage.getEntity("fix_obj_plumb")?.attributes?.used_in_masonry, true);
  } finally {
    await inst.close();
  }
});
