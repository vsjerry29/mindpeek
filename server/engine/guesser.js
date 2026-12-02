import { candidateEntropy } from "./entropy.js";
import { normalizeAnswer } from "./probability.js";

function clamp(value, min = 0, max = 1) {
  return Math.max(min, Math.min(max, value));
}

export function isCloselyRelatedEntity(candidateEntity, rejectedEntity) {
  if (!candidateEntity || !rejectedEntity) return false;
  const aAttrs = candidateEntity.attributes || {};
  const bAttrs = rejectedEntity.attributes || {};

  let sharedTrue = 0;
  let unionTrue = 0;
  for (const key of new Set([...Object.keys(aAttrs), ...Object.keys(bAttrs)])) {
    const aVal = aAttrs[key];
    const bVal = bAttrs[key];
    if (aVal === true || bVal === true) {
      unionTrue++;
      if (aVal === true && bVal === true) sharedTrue++;
    }
  }
  if (unionTrue >= 3 && sharedTrue / unionTrue >= 0.65) {
    return true;
  }

  const aTypes = new Set(candidateEntity.types || []);
  const sharedTypes = (rejectedEntity.types || []).filter((t) => aTypes.has(t));
  return sharedTypes.length > 0 && sharedTrue >= 2;
}

export class Guesser {
  constructor({
    confidenceThreshold = 0.85,
    gapThreshold = 0.25,
    minimumQuestions = 4,
    minimumSupportingClues = 3,
    minRecoveryQuestions = 10,
    uncertainRecoveryQuestions = 15,
    maxEntropy = 1.05,
    maxUnknownProbability = 0.22,
  } = {}) {
    this.confidenceThreshold = confidenceThreshold;
    this.gapThreshold = gapThreshold;
    this.minimumQuestions = minimumQuestions;
    this.minimumSupportingClues = minimumSupportingClues;
    this.minRecoveryQuestions = minRecoveryQuestions;
    this.uncertainRecoveryQuestions = uncertainRecoveryQuestions;
    this.maxEntropy = maxEntropy;
    this.maxUnknownProbability = maxUnknownProbability;
  }

  calculateCalibratedConfidence({ candidatePool, topCandidate }) {
    if (!topCandidate) {
      return {
        calibratedConfidence: 0,
        rawPosterior: 0,
        unknownProbability: candidatePool.getUnknownProbability(),
        attributeCompleteness: 0,
        supportingClues: 0,
        contradictingClues: 0,
      };
    }

    const rawPosterior = topCandidate.probability || 0;
    const unknownProbability = candidatePool.getUnknownProbability();
    const attrs = topCandidate.entity.attributes || {};
    const boolAttrCount = Object.values(attrs).filter((v) => v === true || v === false).length;
    const attributeCompleteness = clamp(boolAttrCount / 5, 0.25, 1);

    const supportingClues = topCandidate.supportingClues ?? 0;
    const contradictingClues = topCandidate.contradictingClues ?? 0;
    const strongContradictions = topCandidate.strongContradictions ?? 0;

    const clueSupportFactor = clamp(supportingClues / this.minimumSupportingClues, 0.2, 1);
    const softContradictions = Math.max(0, contradictingClues - strongContradictions);
    const contradictionFactor = clamp(
      1 - strongContradictions * 0.45 - softContradictions * 0.18,
      0.05,
      1
    );

    const unknownDampener = 1 - clamp(unknownProbability, 0, 0.9) * 0.45;
    const coverageMultiplier = 0.5 + 0.5 * attributeCompleteness * clueSupportFactor;

    const calibratedConfidence = clamp(
      rawPosterior * unknownDampener * coverageMultiplier * contradictionFactor,
      0,
      1
    );

    return {
      calibratedConfidence,
      rawPosterior,
      unknownProbability,
      attributeCompleteness,
      supportingClues,
      contradictingClues,
      strongContradictions,
    };
  }

  evaluate({
    candidatePool,
    questionsAsked = 0,
    questionsRemaining = 1,
    maxQuestions = 80,
    turnsSinceLastGuess = questionsAsked,
    rejectedHistory = [],
    answersAfterLastReject = [],
    bestQuestion = null,
  }) {
    const ranked = candidatePool.getRanked(2);
    const top = ranked[0] || null;
    const gap = candidatePool.getTopGap();
    const entropy = candidateEntropy(candidatePool);
    const informationGain = bestQuestion?.informationGain ?? 0;

    const metrics = this.calculateCalibratedConfidence({
      candidatePool,
      topCandidate: top,
    });

    if (!top) {
      return {
        shouldGuess: false,
        shouldStopUncertain: questionsAsked >= maxQuestions || questionsRemaining === 0,
        reason: "no_viable_candidates",
        candidate: null,
        confidence: 0,
        rawPosterior: 0,
        gap: 0,
        entropy,
        unknownProbability: metrics.unknownProbability,
        informationGain,
        requiredRecoveryQuestions: 0,
      };
    }

    const baseOut = {
      candidate: top.entity,
      confidence: metrics.calibratedConfidence,
      rawPosterior: metrics.rawPosterior,
      gap,
      entropy,
      unknownProbability: metrics.unknownProbability,
      supportingClues: metrics.supportingClues,
      contradictingClues: metrics.contradictingClues,
      attributeCompleteness: metrics.attributeCompleteness,
      informationGain,
      requiredRecoveryQuestions: 0,
    };

    // 1. Wrong-guess recovery interval & closely related entity check
    if (rejectedHistory.length > 0) {
      const highUncertainty =
        entropy > this.maxEntropy ||
        metrics.unknownProbability > this.maxUnknownProbability ||
        rejectedHistory.length >= 2;

      const latestRejection = rejectedHistory[rejectedHistory.length - 1];
      const relatedToRejected = rejectedHistory.some((r) =>
        isCloselyRelatedEntity(top.entity, r.entity)
      );

      let newDistinguishingClues = 0;
      if (relatedToRejected && latestRejection?.entity) {
        for (const item of answersAfterLastReject) {
          const norm = normalizeAnswer(item.answer);
          if (norm === "UNKNOWN") continue;
          const topVal = top.entity.attributes?.[item.attribute];
          const rejVal = latestRejection.entity.attributes?.[item.attribute];
          if (typeof topVal === "boolean" && typeof rejVal === "boolean" && topVal !== rejVal) {
            newDistinguishingClues++;
          }
        }
      }

      const requiredRecovery =
        highUncertainty || (relatedToRejected && newDistinguishingClues < 2)
          ? this.uncertainRecoveryQuestions
          : this.minRecoveryQuestions;

      if (turnsSinceLastGuess < requiredRecovery) {
        return {
          ...baseOut,
          shouldGuess: false,
          shouldStopUncertain: questionsAsked >= maxQuestions || questionsRemaining === 0,
          reason: "recovery_interval_active",
          requiredRecoveryQuestions: requiredRecovery,
          turnsSinceLastGuess,
        };
      }

      if (relatedToRejected && newDistinguishingClues === 0) {
        return {
          ...baseOut,
          shouldGuess: false,
          shouldStopUncertain: questionsAsked >= maxQuestions || questionsRemaining === 0,
          reason: "closely_related_without_distinguishing_clue",
          requiredRecoveryQuestions: requiredRecovery,
          turnsSinceLastGuess,
        };
      }
    }

    // 2. Minimum question floor before any guess
    if (questionsAsked < this.minimumQuestions) {
      return {
        ...baseOut,
        shouldGuess: false,
        shouldStopUncertain: false,
        reason: "minimum_questions",
      };
    }

    // 3. Reject premature guesses on sparse attributes, unknown tail dominance, or contradictions
    if (metrics.strongContradictions > 0) {
      return {
        ...baseOut,
        shouldGuess: false,
        shouldStopUncertain: questionsAsked >= maxQuestions || questionsRemaining === 0,
        reason: "contradictory_evidence",
      };
    }

    if (metrics.supportingClues < this.minimumSupportingClues) {
      return {
        ...baseOut,
        shouldGuess: false,
        shouldStopUncertain: questionsAsked >= maxQuestions || questionsRemaining === 0,
        reason: "insufficient_supporting_clues",
      };
    }

    if (metrics.unknownProbability > this.maxUnknownProbability) {
      return {
        ...baseOut,
        shouldGuess: false,
        shouldStopUncertain: questionsAsked >= maxQuestions || questionsRemaining === 0,
        reason: "unknown_entity_probability_high",
      };
    }

    // 4. Confidence-based decision (default >= 0.85) + separation gap & bounded entropy
    if (
      metrics.calibratedConfidence >= this.confidenceThreshold &&
      gap >= this.gapThreshold &&
      entropy <= this.maxEntropy
    ) {
      return {
        ...baseOut,
        shouldGuess: true,
        shouldStopUncertain: false,
        reason: "calibrated_confidence_met",
      };
    }

    // 5. Never force an unsupported guess at question limit or exhaustion
    if (questionsAsked >= maxQuestions || questionsRemaining === 0) {
      return {
        ...baseOut,
        shouldGuess: false,
        shouldStopUncertain: true,
        reason:
          questionsAsked >= maxQuestions
            ? "safety_limit_uncertain"
            : "no_useful_questions_uncertain",
      };
    }

    return {
      ...baseOut,
      shouldGuess: false,
      shouldStopUncertain: false,
      reason: "continue_questioning",
    };
  }
}
