import { normalizeAnswer } from "../engine/probability.js";

function clamp(value, min = 0, max = 1) {
  return Math.max(min, Math.min(max, value));
}

/**
 * Manages persistent continuous learning across MindPeek sessions while separating
 * verified facts vs provisional vs single-player submitted claims (anti-poisoning).
 */
export class LearningStore {
  constructor(database) {
    this.db = database;
    this._ensureSchema();
    this._prepareStatements();
    this.statsCache = null;
    this.reliabilityCache = null;
  }

  _ensureSchema() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS question_stats (
        attribute TEXT PRIMARY KEY,
        times_asked INTEGER NOT NULL DEFAULT 0,
        total_info_gain REAL NOT NULL DEFAULT 0,
        avg_info_gain REAL NOT NULL DEFAULT 0,
        unknown_count INTEGER NOT NULL DEFAULT 0,
        unknown_rate REAL NOT NULL DEFAULT 0,
        useful_split_count INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS answer_reliability_stats (
        attr_cat_key TEXT PRIMARY KEY,
        attribute TEXT NOT NULL,
        category TEXT NOT NULL,
        total_answers INTEGER NOT NULL DEFAULT 0,
        unknown_answers INTEGER NOT NULL DEFAULT 0,
        contradiction_answers INTEGER NOT NULL DEFAULT 0,
        empirical_reliability REAL NOT NULL DEFAULT 0.9,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS wrong_guess_failures (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id TEXT,
        category TEXT NOT NULL,
        wrong_entity TEXT NOT NULL,
        actual_entity TEXT NOT NULL,
        questions_at_wrong INTEGER NOT NULL DEFAULT 0,
        discriminating_traits_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS regional_coverage_gaps (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        category TEXT NOT NULL,
        region_hint TEXT NOT NULL,
        actual_entity TEXT NOT NULL,
        won INTEGER NOT NULL DEFAULT 0,
        questions_asked INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS calibration_outcomes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id TEXT,
        category TEXT NOT NULL,
        predicted_confidence REAL NOT NULL,
        raw_confidence REAL NOT NULL,
        independent_clues INTEGER NOT NULL DEFAULT 0,
        correct INTEGER NOT NULL,
        created_at TEXT NOT NULL
      );
    `);
  }

  _prepareStatements() {
    this.getQuestionStatStmt = this.db.prepare(
      "SELECT * FROM question_stats WHERE attribute = ?"
    );
    this.allQuestionStatsStmt = this.db.prepare("SELECT * FROM question_stats");
    this.upsertQuestionStatStmt = this.db.prepare(`
      INSERT OR REPLACE INTO question_stats (
        attribute, times_asked, total_info_gain, avg_info_gain,
        unknown_count, unknown_rate, useful_split_count, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);

    this.getReliabilityStmt = this.db.prepare(
      "SELECT * FROM answer_reliability_stats WHERE attr_cat_key = ?"
    );
    this.upsertReliabilityStmt = this.db.prepare(`
      INSERT OR REPLACE INTO answer_reliability_stats (
        attr_cat_key, attribute, category, total_answers, unknown_answers,
        contradiction_answers, empirical_reliability, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);

    this.insertFailureStmt = this.db.prepare(`
      INSERT INTO wrong_guess_failures (
        session_id, category, wrong_entity, actual_entity,
        questions_at_wrong, discriminating_traits_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
    `);

    this.insertGapStmt = this.db.prepare(`
      INSERT INTO regional_coverage_gaps (
        category, region_hint, actual_entity, won, questions_asked, created_at
      ) VALUES (?, ?, ?, ?, ?, ?)
    `);

    this.insertCalibrationStmt = this.db.prepare(`
      INSERT INTO calibration_outcomes (
        session_id, category, predicted_confidence, raw_confidence,
        independent_clues, correct, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
    `);

    this.recentCalibrationStmt = this.db.prepare(`
      SELECT predicted_confidence AS predictedConfidence,
             raw_confidence AS rawConfidence,
             independent_clues AS independentClues,
             correct
      FROM calibration_outcomes
      ORDER BY id DESC
      LIMIT ?
    `);

    this.topFailuresStmt = this.db.prepare(`
      SELECT category, wrong_entity AS wrongEntity, actual_entity AS actualEntity,
             questions_at_wrong AS questionsAtWrong
      FROM wrong_guess_failures
      ORDER BY id DESC
      LIMIT ?
    `);

    this.gapSummaryStmt = this.db.prepare(`
      SELECT region_hint AS regionHint,
             category,
             COUNT(*) AS totalRounds,
             SUM(won) AS wins
      FROM regional_coverage_gaps
      GROUP BY region_hint, category
      ORDER BY totalRounds DESC
      LIMIT ?
    `);
  }

  recordQuestionOutcome({
    attribute,
    category = "anything",
    answer,
    informationGain = 0,
    hadContradiction = false,
  }) {
    if (!attribute) return;
    const normAns = normalizeAnswer(answer);
    const isUnknown = normAns === "UNKNOWN" ? 1 : 0;
    const ig = clamp(Number(informationGain || 0), 0, 2);
    const usefulSplit = ig >= 0.14 && !isUnknown ? 1 : 0;
    const nowIso = new Date().toISOString();

    const prevQ = this.getQuestionStatStmt.get(attribute);
    const timesAsked = Number(prevQ?.times_asked || 0) + 1;
    const totalInfoGain = Number(prevQ?.total_info_gain || 0) + ig;
    const avgInfoGain = totalInfoGain / timesAsked;
    const unknownCount = Number(prevQ?.unknown_count || 0) + isUnknown;
    const unknownRate = unknownCount / timesAsked;
    const usefulSplitCount = Number(prevQ?.useful_split_count || 0) + usefulSplit;

    this.upsertQuestionStatStmt.run(
      attribute,
      timesAsked,
      totalInfoGain,
      avgInfoGain,
      unknownCount,
      unknownRate,
      usefulSplitCount,
      nowIso
    );

    const key = `${category}::${attribute}`;
    const prevR = this.getReliabilityStmt.get(key);
    const totalAns = Number(prevR?.total_answers || 0) + 1;
    const unkAns = Number(prevR?.unknown_answers || 0) + isUnknown;
    const contraAns = Number(prevR?.contradiction_answers || 0) + (hadContradiction ? 1 : 0);

    // Bayesian shrunk empirical reliability (shrink toward 0.90 prior so tiny noise doesn't swing it)
    const priorWeight = 12;
    const penaltyMass = unkAns * 0.65 + contraAns * 0.9;
    const empiricalRel = clamp(
      (0.9 * priorWeight + Math.max(0, totalAns - penaltyMass)) / (totalAns + priorWeight),
      0.55,
      0.96
    );

    this.upsertReliabilityStmt.run(
      key,
      attribute,
      category,
      totalAns,
      unkAns,
      contraAns,
      empiricalRel,
      nowIso
    );

    this.statsCache = null;
    this.reliabilityCache = null;
  }

  getQuestionStatsMap() {
    if (this.statsCache) return this.statsCache;
    const rows = this.allQuestionStatsStmt.all();
    const map = {};
    for (const r of rows) {
      map[r.attribute] = {
        timesAsked: Number(r.times_asked),
        avgInfoGain: Number(r.avg_info_gain),
        unknownRate: Number(r.unknown_rate),
        usefulSplitCount: Number(r.useful_split_count),
      };
    }
    this.statsCache = map;
    return map;
  }

  getReliabilityForAttribute(attribute, category = "anything") {
    const key = `${category}::${attribute}`;
    const row = this.getReliabilityStmt.get(key);
    if (!row || Number(row.total_answers) < 8) return null;
    return Number(row.empirical_reliability);
  }

  recordCalibrationOutcome({
    sessionId = null,
    category = "anything",
    predictedConfidence,
    rawConfidence = predictedConfidence,
    independentClues = 0,
    correct,
  }) {
    const p = Number(predictedConfidence);
    if (!Number.isFinite(p)) return;
    this.insertCalibrationStmt.run(
      sessionId,
      category,
      clamp(p, 0, 1),
      clamp(Number(rawConfidence ?? p), 0, 1),
      Number(independentClues || 0),
      correct ? 1 : 0,
      new Date().toISOString()
    );
  }

  getCalibrationHistory(limit = 500) {
    return this.recentCalibrationStmt.all(limit).map((r) => ({
      predictedConfidence: Number(r.predictedConfidence),
      rawConfidence: Number(r.rawConfidence),
      independentClues: Number(r.independentClues),
      correct: Boolean(r.correct),
    }));
  }

  recordWrongGuessFailure({
    sessionId = null,
    category = "anything",
    wrongEntity,
    actualEntity,
    questionsAtWrong = 0,
    discriminatingTraits = [],
  }) {
    if (!wrongEntity || !actualEntity) return;
    this.insertFailureStmt.run(
      sessionId,
      category,
      String(wrongEntity).slice(0, 120),
      String(actualEntity).slice(0, 120),
      Number(questionsAtWrong || 0),
      JSON.stringify(discriminatingTraits.slice(0, 12)),
      new Date().toISOString()
    );
  }

  recordRegionalOutcome({
    category = "anything",
    knownAttributes = {},
    actualEntity,
    won = false,
    questionsAsked = 0,
  }) {
    let regionHint = "global_or_unspecified";
    if (knownAttributes.origin_south_india === "YES") regionHint = "south_india";
    else if (knownAttributes.origin_india === "YES") regionHint = "india";
    else if (knownAttributes.origin_east_asia === "YES") regionHint = "east_asia";
    else if (knownAttributes.origin_asia === "YES") regionHint = "asia";
    else if (knownAttributes.origin_europe === "YES") regionHint = "europe";
    else if (knownAttributes.origin_north_america === "YES") regionHint = "north_america";
    else if (knownAttributes.origin_south_america === "YES") regionHint = "south_america";
    else if (knownAttributes.origin_africa === "YES") regionHint = "africa";

    this.insertGapStmt.run(
      category,
      regionHint,
      String(actualEntity || "unknown").slice(0, 120),
      won ? 1 : 0,
      Number(questionsAsked || 0),
      new Date().toISOString()
    );
  }

  getSummary(limit = 10) {
    return {
      questionStatsCount: Object.keys(this.getQuestionStatsMap()).length,
      recentFailures: this.topFailuresStmt.all(limit),
      regionalCoverage: this.gapSummaryStmt.all(limit),
      calibrationSampleCount: this.getCalibrationHistory(500).length,
    };
  }

  exportSyncSnapshot(calibrationLimit = 150) {
    const questionStats = this.allQuestionStatsStmt.all().map((r) => ({
      attribute: r.attribute,
      timesAsked: Number(r.times_asked || 0),
      totalInfoGain: Number(r.total_info_gain || 0),
      avgInfoGain: Number(r.avg_info_gain || 0),
      unknownCount: Number(r.unknown_count || 0),
      unknownRate: Number(r.unknown_rate || 0),
      usefulSplitCount: Number(r.useful_split_count || 0),
      updatedAt: r.updated_at || new Date().toISOString(),
    }));

    const answerReliability = this.db
      .prepare("SELECT * FROM answer_reliability_stats ORDER BY total_answers DESC LIMIT 200")
      .all()
      .map((r) => ({
        key: r.attr_cat_key,
        attribute: r.attribute,
        category: r.category,
        totalAnswers: Number(r.total_answers || 0),
        unknownAnswers: Number(r.unknown_answers || 0),
        contradictionAnswers: Number(r.contradiction_answers || 0),
        empiricalReliability: Number(r.empirical_reliability || 0.9),
        updatedAt: r.updated_at || new Date().toISOString(),
      }));

    const calibrationOutcomes = this.db
      .prepare(
        `SELECT session_id AS sessionId, category, predicted_confidence AS predictedConfidence,
                raw_confidence AS rawConfidence, independent_clues AS independentClues,
                correct, created_at AS createdAt
         FROM calibration_outcomes ORDER BY id DESC LIMIT ?`
      )
      .all(Math.min(Math.max(Number(calibrationLimit) || 150, 1), 300));

    return {
      questionStats,
      answerReliability,
      calibrationOutcomes,
    };
  }

  importSyncSnapshot(snapshot = {}) {
    if (!snapshot || typeof snapshot !== "object") return;
    const nowIso = new Date().toISOString();

    for (const q of snapshot.questionStats || []) {
      if (!q?.attribute) continue;
      const prev = this.getQuestionStatStmt.get(q.attribute);
      if (prev && Number(prev.times_asked || 0) >= Number(q.timesAsked || 0)) continue;
      this.upsertQuestionStatStmt.run(
        q.attribute,
        Number(q.timesAsked || 0),
        Number(q.totalInfoGain || 0),
        Number(q.avgInfoGain || 0),
        Number(q.unknownCount || 0),
        Number(q.unknownRate || 0),
        Number(q.usefulSplitCount || 0),
        q.updatedAt || nowIso
      );
    }

    for (const r of snapshot.answerReliability || []) {
      if (!r?.key || !r?.attribute) continue;
      const prev = this.getReliabilityStmt.get(r.key);
      if (prev && Number(prev.total_answers || 0) >= Number(r.totalAnswers || 0)) continue;
      this.upsertReliabilityStmt.run(
        r.key,
        r.attribute,
        r.category || "anything",
        Number(r.totalAnswers || 0),
        Number(r.unknownAnswers || 0),
        Number(r.contradictionAnswers || 0),
        Number(r.empiricalReliability || 0.9),
        r.updatedAt || nowIso
      );
    }

    if (Array.isArray(snapshot.calibrationOutcomes) && snapshot.calibrationOutcomes.length > 0) {
      const existingRows = this.db
        .prepare("SELECT session_id, created_at, predicted_confidence FROM calibration_outcomes ORDER BY id DESC LIMIT 300")
        .all();
      const existingSig = new Set(
        existingRows.map((row) => `${row.session_id || ""}::${row.created_at || ""}::${row.predicted_confidence}`)
      );
      for (const c of [...snapshot.calibrationOutcomes].reverse()) {
        const sig = `${c.sessionId || ""}::${c.createdAt || ""}::${c.predictedConfidence}`;
        if (existingSig.has(sig)) continue;
        existingSig.add(sig);
        this.insertCalibrationStmt.run(
          c.sessionId || null,
          c.category || "anything",
          clamp(Number(c.predictedConfidence ?? 0.5), 0, 1),
          clamp(Number(c.rawConfidence ?? c.predictedConfidence ?? 0.5), 0, 1),
          Number(c.independentClues || 0),
          c.correct ? 1 : 0,
          c.createdAt || nowIso
        );
      }
    }

    this.statsCache = null;
    this.reliabilityCache = null;
  }
}
