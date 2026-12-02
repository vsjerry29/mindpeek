import { calculateEntityLogPrior } from "./prior.js";
import {
  classifyEvidenceMatch,
  DEFAULT_RELIABILITY,
  getLogLikelihoodDelta,
  normalizeAnswer,
  scoreEntityEvidence,
} from "./probability.js";

function normalizeEntityKey(name) {
  return String(name || "")
    .trim()
    .toLowerCase()
    .replace(/^(a|an|the)\s+/i, "")
    .replace(/[^a-z0-9]/g, "");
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
    this.includeUnknownHypothesis = Boolean(includeUnknownHypothesis);
    this.unknownLogWeight = Math.log(Math.max(unknownPriorWeight, 0.05));
    this.unknownProbability = 0;
    this.excludedIds = new Set(excludedIds);
    this.excludedKeys = new Set(excludedKeys.map(normalizeEntityKey).filter(Boolean));
    this.answersHistory = [];

    if (entities && typeof entities[Symbol.iterator] === "function") {
      this.addMany(entities);
    }
  }

  isExcluded(entity) {
    if (!entity) return true;
    if (this.excludedIds.has(entity.id)) return true;
    const labelKey = normalizeEntityKey(entity.label);
    if (labelKey && this.excludedKeys.has(labelKey)) return true;
    for (const alias of entity.aliases || []) {
      const ak = normalizeEntityKey(alias);
      if (ak && this.excludedKeys.has(ak)) return true;
    }
    return false;
  }

  excludeEntity(entityOrLabel) {
    if (!entityOrLabel) return;
    if (typeof entityOrLabel === "object") {
      if (entityOrLabel.id) this.excludedIds.add(entityOrLabel.id);
      if (entityOrLabel.label) this.excludedKeys.add(normalizeEntityKey(entityOrLabel.label));
      for (const alias of entityOrLabel.aliases || []) {
        const ak = normalizeEntityKey(alias);
        if (ak) this.excludedKeys.add(ak);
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

  _buildCandidateRecord(entity, explicitLogPrior = null) {
    const priorLog =
      explicitLogPrior !== null ? explicitLogPrior : calculateEntityLogPrior(entity);
    const evidenceSummary = scoreEntityEvidence(
      entity,
      this.answersHistory,
      DEFAULT_RELIABILITY
    );
    return {
      entity,
      priorLog,
      evidenceLog: evidenceSummary.evidenceLog,
      rawLogWeight: priorLog + evidenceSummary.evidenceLog,
      supportingClues: evidenceSummary.supportingClues,
      strongSupportingClues: evidenceSummary.strongSupportingClues,
      contradictingClues: evidenceSummary.contradictingClues,
      strongContradictions: evidenceSummary.strongContradictions,
      unknownClues: evidenceSummary.unknownClues,
      probability: 0,
    };
  }

  add(entity, explicitWeight = null, { deferNormalize = false } = {}) {
    if (!entity || this.isExcluded(entity)) return null;
    if (this.candidates.has(entity.id)) return this.candidates.get(entity.id);

    const logPrior =
      typeof explicitWeight === "number" && Number.isFinite(explicitWeight) && explicitWeight > 0
        ? Math.log(explicitWeight)
        : null;

    const record = this._buildCandidateRecord(entity, logPrior);
    this.candidates.set(entity.id, record);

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
    return this.getAll()
      .sort((a, b) => {
        if (b.rawLogWeight !== a.rawLogWeight) {
          return b.rawLogWeight - a.rawLogWeight;
        }
        return String(a.entity.id).localeCompare(String(b.entity.id));
      })
      .slice(0, limit);
  }

  applyEvidence(attribute, answer, reliability = DEFAULT_RELIABILITY) {
    const normalizedAnswer = normalizeAnswer(answer);
    this.answersHistory.push({ attribute, answer: normalizedAnswer, reliability });

    for (const candidate of this.candidates.values()) {
      const delta = getLogLikelihoodDelta({
        entity: candidate.entity,
        attribute,
        answer: normalizedAnswer,
        reliability,
      });
      candidate.evidenceLog += delta;
      candidate.rawLogWeight = candidate.priorLog + candidate.evidenceLog;

      const outcome = classifyEvidenceMatch(candidate.entity, attribute, normalizedAnswer);
      if (outcome === "strong_support") {
        candidate.supportingClues += 1;
        candidate.strongSupportingClues += 1;
      } else if (outcome === "soft_support") {
        candidate.supportingClues += 0.5;
      } else if (outcome === "strong_conflict") {
        candidate.contradictingClues += 1;
        candidate.strongContradictions += 1;
      } else if (outcome === "soft_conflict") {
        candidate.contradictingClues += 0.5;
      } else if (normalizedAnswer !== "UNKNOWN") {
        candidate.unknownClues += 1;
      }
    }

    this.normalize();
  }

  setIncludeUnknownHypothesis(enabled, unknownPriorWeight = null) {
    this.includeUnknownHypothesis = Boolean(enabled);
    if (unknownPriorWeight !== null) {
      this.unknownLogWeight = Math.log(Math.max(unknownPriorWeight, 0.05));
    }
    this.normalize();
  }

  normalize() {
    const candidates = this.getAll();
    if (candidates.length === 0) {
      this.unknownProbability = this.includeUnknownHypothesis ? 1 : 0;
      return;
    }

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
