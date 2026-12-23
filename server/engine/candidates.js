import { mergeEntityRecords } from "../knowledge/externalRetriever.js";
import { calculateEntityLogPrior } from "./prior.js";
import {
  DEFAULT_RELIABILITY,
  normalizeAnswer,
  resolveCorrelationGroup,
  scoreEntityEvidence,
} from "./probability.js";

function normalizeEntityKey(name) {
  return String(name || "")
    .trim()
    .toLowerCase()
    .replace(/^(a|an|the)\s+/i, "")
    .normalize("NFKC")
    .replace(/[^\p{L}\p{M}\p{N}]/gu, "");
}

function getAllCanonicalKeys(entity) {
  if (!entity) return [];
  const keys = [];
  const main = normalizeEntityKey(entity.label);
  if (main) keys.push(main);
  for (const alias of entity.aliases || []) {
    const ak = normalizeEntityKey(alias);
    if (ak && !keys.includes(ak)) keys.push(ak);
  }
  return keys;
}

export class CandidatePool {
  constructor(
    entities = [],
    {
      includeUnknownHypothesis = false,
      unknownPriorWeight = 3.2,
      excludedIds = [],
      excludedKeys = [],
    } = {}
  ) {
    this.candidates = new Map();
    this.rankedCandidates = null;
    this.canonicalKeyToId = new Map();
    this.includeUnknownHypothesis = Boolean(includeUnknownHypothesis);
    this.baseUnknownLogWeight = Math.log(Math.max(unknownPriorWeight, 0.05));
    this.unknownLogWeight = this.baseUnknownLogWeight;
    this.unknownProbability = 0;
    this.excludedIds = new Set(excludedIds);
    this.excludedKeys = new Set(excludedKeys.map(normalizeEntityKey).filter(Boolean));
    this.answersHistory = [];
    this.impliedKnown = {};

    if (entities && typeof entities[Symbol.iterator] === "function") {
      this.addMany(entities);
    }
  }

  isExcluded(entity) {
    if (!entity) return true;
    if (this.excludedIds.has(entity.id)) return true;
    for (const key of getAllCanonicalKeys(entity)) {
      if (this.excludedKeys.has(key)) return true;
    }
    return false;
  }

  excludeEntity(entityOrLabel) {
    if (!entityOrLabel) return;
    if (typeof entityOrLabel === "object") {
      if (entityOrLabel.id) this.excludedIds.add(entityOrLabel.id);
      for (const key of getAllCanonicalKeys(entityOrLabel)) {
        this.excludedKeys.add(key);
        const mappedId = this.canonicalKeyToId.get(key);
        if (mappedId) {
          this.excludedIds.add(mappedId);
          this.candidates.delete(mappedId);
        }
      }
      this.candidates.delete(entityOrLabel.id);
    } else {
      const targetKey = normalizeEntityKey(entityOrLabel);
      if (!targetKey) return;
      this.excludedKeys.add(targetKey);
      for (const [id, entry] of this.candidates.entries()) {
        if (this.isExcluded(entry.entity)) {
          this.excludedIds.add(id);
          this.candidates.delete(id);
        }
      }
    }
    this.normalize();
  }

  _registerCanonicalKeys(entity) {
    for (const key of getAllCanonicalKeys(entity)) {
      this.canonicalKeyToId.set(key, entity.id);
    }
  }

  _applyEvidenceSummary(record, summary) {
    record.evidenceLog = summary.evidenceLog;
    record.completenessAdjustment = summary.completenessAdjustment ?? 0;
    record.rawLogWeight =
      record.priorLog + summary.evidenceLog + (summary.completenessAdjustment ?? 0);
    record.supportingClues = summary.supportingClues;
    record.strongSupportingClues = summary.strongSupportingClues;
    record.contradictingClues = summary.contradictingClues;
    record.strongContradictions = summary.strongContradictions;
    record.unknownClues = summary.unknownClues;
    record.independentSupportClusters = summary.independentSupportClusters;
    record.independentConflictClusters = summary.independentConflictClusters;
    record.independentClues = summary.independentClues;
    return record;
  }

  _buildCandidateRecord(entity, explicitLogPrior = null) {
    const priorLog =
      explicitLogPrior !== null ? explicitLogPrior : calculateEntityLogPrior(entity);
    const summary = scoreEntityEvidence(
      entity,
      this.answersHistory,
      DEFAULT_RELIABILITY,
      this.impliedKnown
    );
    return this._applyEvidenceSummary(
      {
        entity,
        priorLog,
        probability: 0,
      },
      summary
    );
  }

  _recomputeAllEvidence() {
    for (const record of this.candidates.values()) {
      const summary = scoreEntityEvidence(
        record.entity,
        this.answersHistory,
        DEFAULT_RELIABILITY,
        this.impliedKnown
      );
      this._applyEvidenceSummary(record, summary);
    }
  }

  setImpliedKnown(expandedKnown = {}, { recompute = true } = {}) {
    this.impliedKnown = expandedKnown && typeof expandedKnown === "object" ? { ...expandedKnown } : {};
    if (recompute) {
      this._recomputeAllEvidence();
      this.normalize();
    }
  }

  add(entity, explicitWeight = null, { deferNormalize = false } = {}) {
    if (!entity || this.isExcluded(entity)) return null;
    this.rankedCandidates = null;

    // Global canonical deduplication across seed, Wikidata, Wikipedia, and LLM entries
    let existingId = this.candidates.has(entity.id) ? entity.id : null;
    if (!existingId) {
      for (const key of getAllCanonicalKeys(entity)) {
        const hitId = this.canonicalKeyToId.get(key);
        if (hitId && this.candidates.has(hitId)) {
          existingId = hitId;
          break;
        }
      }
    }

    if (existingId) {
      const existingRecord = this.candidates.get(existingId);
      const mergedEntity = mergeEntityRecords(existingRecord.entity, entity);
      if (this.isExcluded(mergedEntity)) {
        this.excludeEntity(mergedEntity);
        return null;
      }
      const rebuilt = this._buildCandidateRecord(
        mergedEntity,
        calculateEntityLogPrior(mergedEntity)
      );
      if (mergedEntity.id !== existingId) {
        this.candidates.delete(existingId);
      }
      this.candidates.set(mergedEntity.id, rebuilt);
      this._registerCanonicalKeys(mergedEntity);
      if (!deferNormalize) {
        this.normalize();
      }
      return rebuilt;
    }

    const logPrior =
      typeof explicitWeight === "number" && Number.isFinite(explicitWeight) && explicitWeight > 0
        ? Math.log(explicitWeight)
        : null;

    const record = this._buildCandidateRecord(entity, logPrior);
    this.candidates.set(entity.id, record);
    this._registerCanonicalKeys(entity);

    if (!deferNormalize) {
      this.normalize();
    }
    return record;
  }

  addMany(entities = [], explicitWeight = null) {
    let added = 0;
    for (const entity of entities) {
      if (this.add(entity, explicitWeight, { deferNormalize: true })) {
        added++;
      }
    }
    this.normalize();
    return added;
  }

  get size() {
    return this.candidates.size;
  }

  getAll() {
    return [...this.candidates.values()];
  }

  getRanked(limit = 10) {
    if (!this.rankedCandidates) {
      this.rankedCandidates = this.getAll().sort((a, b) => {
        if (b.rawLogWeight !== a.rawLogWeight) {
          return b.rawLogWeight - a.rawLogWeight;
        }
        return String(a.entity.id).localeCompare(String(b.entity.id));
      });
    }
    return this.rankedCandidates.slice(0, limit);
  }

  applyEvidence(
    attribute,
    answer,
    reliability = DEFAULT_RELIABILITY,
    { cluster = null } = {}
  ) {
    const normalizedAnswer = normalizeAnswer(answer);
    const resolvedCluster = cluster || resolveCorrelationGroup(attribute);
    this.answersHistory.push({
      attribute,
      answer: normalizedAnswer,
      reliability,
      cluster: resolvedCluster,
    });

    this._recomputeAllEvidence();
    this.normalize();
  }

  setIncludeUnknownHypothesis(enabled, unknownPriorWeight = null) {
    this.includeUnknownHypothesis = Boolean(enabled);
    if (unknownPriorWeight !== null) {
      this.baseUnknownLogWeight = Math.log(Math.max(unknownPriorWeight, 0.05));
      this.unknownLogWeight = this.baseUnknownLogWeight;
    }
    this.normalize();
  }

  getUnknownAnswerStats() {
    const total = this.answersHistory.length;
    if (total === 0) {
      return { total: 0, unknownCount: 0, unknownRate: 0, recentUnknownStreak: 0 };
    }
    let unknownCount = 0;
    let recentUnknownStreak = 0;
    for (let i = 0; i < total; i++) {
      if (this.answersHistory[i].answer === "UNKNOWN") {
        unknownCount++;
      }
    }
    for (let i = total - 1; i >= 0; i--) {
      if (this.answersHistory[i].answer === "UNKNOWN") {
        recentUnknownStreak++;
      } else {
        break;
      }
    }
    return {
      total,
      unknownCount,
      unknownRate: unknownCount / total,
      recentUnknownStreak,
    };
  }

  getClusterUsage() {
    const counts = {};
    for (const item of this.answersHistory) {
      if (item.answer === "UNKNOWN") continue;
      const g = item.cluster || resolveCorrelationGroup(item.attribute);
      counts[g] = (counts[g] || 0) + 1;
    }
    return counts;
  }

  normalize() {
    this.rankedCandidates = null;
    const candidates = this.getAll();
    if (candidates.length === 0) {
      this.unknownLogWeight = this.baseUnknownLogWeight;
      this.unknownProbability = this.includeUnknownHypothesis ? 1 : 0;
      return;
    }

    const uncontradictedCount = candidates.filter((c) => c.strongContradictions === 0).length;
    const poolBaselineFactor = Math.log(Math.max(1, candidates.length / 22)) * 0.35;
    const activeFactor = Math.log(Math.max(1, uncontradictedCount / 22)) * 0.65;
    this.unknownLogWeight =
      this.baseUnknownLogWeight + Math.max(poolBaselineFactor, activeFactor);

    let maxLog = candidates[0].rawLogWeight;
    for (const c of candidates) {
      if (c.rawLogWeight > maxLog) maxLog = c.rawLogWeight;
    }
    if (this.includeUnknownHypothesis && this.unknownLogWeight > maxLog) {
      maxLog = this.unknownLogWeight;
    }

    let totalExp = 0;
    const expMap = new Map();
    for (const c of candidates) {
      const w = Math.exp(c.rawLogWeight - maxLog);
      expMap.set(c.entity.id, w);
      totalExp += w;
    }

    const unknownExp = this.includeUnknownHypothesis
      ? Math.exp(this.unknownLogWeight - maxLog)
      : 0;
    totalExp += unknownExp;

    if (totalExp <= 0 || !Number.isFinite(totalExp)) {
      const count = candidates.length + (this.includeUnknownHypothesis ? 1 : 0);
      const uniform = 1 / Math.max(count, 1);
      for (const c of candidates) {
        c.probability = uniform;
      }
      this.unknownProbability = this.includeUnknownHypothesis ? uniform : 0;
      return;
    }

    for (const c of candidates) {
      c.probability = expMap.get(c.entity.id) / totalExp;
    }
    this.unknownProbability = this.includeUnknownHypothesis ? unknownExp / totalExp : 0;
  }

  getTopCandidate() {
    return this.getRanked(1)[0] || null;
  }

  getConfidence() {
    return this.getTopCandidate()?.probability || 0;
  }

  getUnknownProbability() {
    return this.unknownProbability || 0;
  }

  getTopGap() {
    const ranked = this.getRanked(2);
    if (ranked.length < 2) {
      return Math.max(0, (ranked[0]?.probability || 0) - this.unknownProbability);
    }
    return Math.max(0, ranked[0].probability - ranked[1].probability);
  }
}
