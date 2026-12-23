import { ConfidenceCalibrator } from "./calibration.js";
import { candidateEntropy } from "./entropy.js";
import { normalizeAnswer, resolveCorrelationGroup } from "./probability.js";
import { DISTINCTIVE_TRAITS } from "../knowledge/traitEvidence.js";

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
    confidenceThreshold = 0.78,
    gapThreshold = 0.22,
    minimumQuestions = 4,
    minimumSupportingClues = 3,
    minimumIndependentClusters = 2,
    maxEntropy = 1.05,
    maxUnknownProbability = 0.25,
    calibrator = null,
    // Kept optional only if explicit override passed by legacy harnesses; V3 computes dynamic recovery by uncertainty
    minRecoveryQuestions = null,
    uncertainRecoveryQuestions = null,
  } = {}) {
    this.confidenceThreshold = confidenceThreshold;
    this.gapThreshold = gapThreshold;
    this.minimumQuestions = minimumQuestions;
    this.minimumSupportingClues = minimumSupportingClues;
    this.minimumIndependentClusters = minimumIndependentClusters;
    this.maxEntropy = maxEntropy;
    this.maxUnknownProbability = maxUnknownProbability;
    this.calibrator = calibrator instanceof ConfidenceCalibrator ? calibrator : new ConfidenceCalibrator();
    this.explicitMinRecoveryOverride = minRecoveryQuestions;
    this.explicitUncertainRecoveryOverride = uncertainRecoveryQuestions;
  }

  calculateCalibratedConfidence({ candidatePool, topCandidate }) {
    if (!topCandidate) {
      return {
        calibratedConfidence: 0,
        rawCompositeConfidence: 0,
        rawPosterior: 0,
        unknownProbability: candidatePool.getUnknownProbability(),
        attributeCompleteness: 0,
        supportingClues: 0,
        independentSupportClusters: 0,
        contradictingClues: 0,
        strongContradictions: 0,
      };
    }

    const rawPosterior = topCandidate.probability || 0;
    const unknownProbability = candidatePool.getUnknownProbability();
    const attrs = topCandidate.entity.attributes || {};
    const boolAttrCount = Object.values(attrs).filter((v) => v === true || v === false).length;
    const attributeCompleteness = clamp(boolAttrCount / 5, 0.25, 1);

    const supportingClues = topCandidate.supportingClues ?? 0;
    const independentClusters =
      topCandidate.independentSupportClusters ?? Math.min(supportingClues, 2);
    const contradictingClues = topCandidate.contradictingClues ?? 0;
    const strongContradictions = topCandidate.strongContradictions ?? 0;

    const clueSupportFactor = clamp(supportingClues / this.minimumSupportingClues, 0.2, 1);
    const independenceFactor = clamp(independentClusters / Math.max(2, this.minimumIndependentClusters), 0.35, 1);
    const softContradictions = Math.max(0, contradictingClues - strongContradictions);
    const contradictionFactor = clamp(
      1 - strongContradictions * 0.42 - softContradictions * 0.16,
      0.08,
      1
    );

    const unknownDampener = 1 - clamp(unknownProbability, 0, 0.9) * 0.48;
    const coverageMultiplier = 0.45 + 0.55 * attributeCompleteness * clueSupportFactor * (0.65 + 0.35 * independenceFactor);

    const rawCompositeConfidence = clamp(
      rawPosterior * unknownDampener * coverageMultiplier * contradictionFactor,
      0,
      1
    );

    const calibratedConfidence = this.calibrator
      ? this.calibrator.calibrate(rawCompositeConfidence)
      : rawCompositeConfidence;

    return {
      calibratedConfidence,
      rawCompositeConfidence,
      rawPosterior,
      unknownProbability,
      attributeCompleteness,
      supportingClues,
      independentSupportClusters: independentClusters,
      contradictingClues,
      strongContradictions,
    };
  }

  /**
   * Computes dynamic evidence-driven recovery requirements after a rejected guess.
   * Never uses a rigid 10-question delay: if differentiating evidence clearly separates
   * an unrejected candidate in 2-3 turns under low uncertainty, allow guessing promptly;
   * if pool uncertainty/entropy remains high, gather deeper distinguishing evidence.
   */
  _computeDynamicRecoveryRequirement({
    topEntity,
    gap,
    entropy,
    unknownProbability,
    rejectedHistory,
    answersAfterLastReject,
  }) {
    if (this.explicitMinRecoveryOverride !== null) {
      const highUnc =
        entropy > this.maxEntropy ||
        unknownProbability > this.maxUnknownProbability ||
        rejectedHistory.length >= 2;
      return {
        requiredTurns: highUnc
          ? this.explicitUncertainRecoveryOverride ?? this.explicitMinRecoveryOverride
          : this.explicitMinRecoveryOverride,
        distinguishingClues: 0,
        relatedToRejected: rejectedHistory.some((r) => isCloselyRelatedEntity(topEntity, r.entity)),
      };
    }

    const latestRejection = rejectedHistory[rejectedHistory.length - 1];
    const relatedToRejected = rejectedHistory.some((r) =>
      isCloselyRelatedEntity(topEntity, r.entity)
    );

    let distinguishingClues = 0;
    const postRejectClusters = new Set();

    for (const item of answersAfterLastReject) {
      const norm = normalizeAnswer(item.answer);
      if (norm === "UNKNOWN") continue;
      postRejectClusters.add(resolveCorrelationGroup(item.attribute));

      const topVal = topEntity?.attributes?.[item.attribute];
      const rejVal = latestRejection?.entity?.attributes?.[item.attribute];
      if (typeof topVal === "boolean" && typeof rejVal === "boolean" && topVal !== rejVal) {
        distinguishingClues++;
      } else if (
        typeof topVal === "boolean" &&
        ((norm === "YES" && topVal === true) || (norm === "NO" && topVal === false))
      ) {
        distinguishingClues += 0.5;
      }
    }

    // Determine minimum recovery depth proportionally to actual uncertainty & ambiguity
    let requiredTurns = 2;
    if (unknownProbability > 0.28 || entropy > 1.25 || gap < 0.18) {
      requiredTurns = 6;
    } else if (relatedToRejected || entropy > 0.85 || gap < 0.3) {
      requiredTurns = 4;
    } else if (rejectedHistory.length >= 2) {
      requiredTurns = 5;
    }

    // Fast-track exit when strong differentiating clues cleanly separate from rejected candidates
    if (
      !relatedToRejected &&
      distinguishingClues >= 2 &&
      postRejectClusters.size >= 2 &&
      gap >= 0.32 &&
      entropy <= 0.8
    ) {
      requiredTurns = Math.min(requiredTurns, 2);
    }

    return {
      requiredTurns,
      distinguishingClues,
      postRejectClusters: postRejectClusters.size,
      relatedToRejected,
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
    selfCorrection = null,
  }) {
    const ranked = candidatePool.getRanked(2);
    const top = ranked[0] || null;
    const gap = candidatePool.getTopGap();
    const entropy = candidateEntropy(candidatePool);
    const informationGain = bestQuestion?.informationGain ?? 0;
    const lookaheadGain = bestQuestion?.lookaheadGain ?? informationGain;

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
        lookaheadGain,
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
      independentSupportClusters: metrics.independentSupportClusters,
      contradictingClues: metrics.contradictingClues,
      strongContradictions: metrics.strongContradictions,
      attributeCompleteness: metrics.attributeCompleteness,
      informationGain,
      lookaheadGain,
      requiredRecoveryQuestions: 0,
    };

    // 1. High-priority self-correction overrides (contradictions or overconfidence)
    if (
      selfCorrection?.suppressGuess &&
      selfCorrection.suppressedReason !== "incomplete_candidate_profiles"
    ) {
      return {
        ...baseOut,
        shouldGuess: false,
        shouldStopUncertain: questionsAsked >= maxQuestions || questionsRemaining === 0,
        reason: selfCorrection.suppressedReason || "self_correction_suppressed_guess",
      };
    }

    // 2. Evidence-driven wrong-guess recovery (no fixed 10-question wait!)
    if (rejectedHistory.length > 0) {
      const recovery = this._computeDynamicRecoveryRequirement({
        topEntity: top.entity,
        gap,
        entropy,
        unknownProbability: metrics.unknownProbability,
        rejectedHistory,
        answersAfterLastReject,
      });

      const canExhaustedTest =
        questionsRemaining === 0 &&
        questionsAsked < maxQuestions &&
        rejectedHistory.length <= 1 &&
        metrics.strongContradictions === 0 &&
        metrics.unknownProbability <= 0.65 &&
        ((metrics.supportingClues >= 3 && top.probability >= 0.18) ||
          (metrics.supportingClues >= 2 &&
            metrics.independentSupportClusters >= 2 &&
            top.probability >= 0.35 &&
            gap >= 0.2));

      if (!canExhaustedTest && turnsSinceLastGuess < recovery.requiredTurns) {
        return {
          ...baseOut,
          shouldGuess: false,
          shouldStopUncertain: questionsAsked >= maxQuestions || questionsRemaining === 0,
          reason: "evidence_recovery_in_progress",
          requiredRecoveryQuestions: recovery.requiredTurns,
          turnsSinceLastGuess,
          distinguishingClues: recovery.distinguishingClues,
        };
      }

      if (!canExhaustedTest && recovery.relatedToRejected && recovery.distinguishingClues < 1) {
        return {
          ...baseOut,
          shouldGuess: false,
          shouldStopUncertain: questionsAsked >= maxQuestions || questionsRemaining === 0,
          reason: "closely_related_without_distinguishing_clue",
          requiredRecoveryQuestions: recovery.requiredTurns,
          turnsSinceLastGuess,
        };
      }
    }

    // 2b. Suppress guess when dominant candidates are incomplete sparse stubs (unless pool is exhausted with strong clues)
    if (selfCorrection?.suppressGuess && !(questionsRemaining === 0 && metrics.supportingClues >= 5)) {
      return {
        ...baseOut,
        shouldGuess: false,
        shouldStopUncertain: questionsAsked >= maxQuestions || questionsRemaining === 0,
        reason: selfCorrection.suppressedReason || "incomplete_candidate_profiles",
      };
    }

    const uniqueExhaustedLead =
      questionsRemaining === 0 &&
      questionsAsked < maxQuestions &&
      questionsAsked >= 2 &&
      (rejectedHistory.length === 0 || (rejectedHistory.length === 1 && turnsSinceLastGuess >= 0)) &&
      metrics.supportingClues >= 2 &&
      metrics.strongContradictions === 0 &&
      metrics.unknownProbability <= 0.55 &&
      top.probability >= 0.18;

    // A large pool of sparse records can dilute the posterior even when only one
    // verified candidate explains several distinct, confirmed clues.
    const strongRelativeLead = metrics.rawPosterior >= 0.18 && top.strongSupportingClues >= 5 &&
      (!ranked[1] || ranked[1].probability < top.probability * 0.25);
    const sourcedClueClusters = new Set(candidatePool.answersHistory.filter(({ attribute, answer }) =>
      (answer === "YES" || answer === "NO") &&
      top.entity.attributes?.[attribute] === (answer === "YES") &&
      top.entity.metadata?.sourceEvidence?.includes(attribute)
    ).map(({ cluster }) => cluster));
    const decisiveSourceEvidence =
      sourcedClueClusters.size >= 3 && metrics.rawPosterior >= 0.3 && gap >= 0.18 &&
      (!ranked[1] || ranked[1].probability < top.probability * 0.58);
    const canTestGroundedLead =
      (decisiveSourceEvidence || questionsRemaining === 0 || strongRelativeLead ||
        (informationGain <= 0.055 && lookaheadGain <= 0.085)) &&
      questionsAsked >= this.minimumQuestions &&
      questionsAsked < maxQuestions && rejectedHistory.length === 0 &&
      top.entity.metadata?.trustLevel === "verified_external" &&
      metrics.strongContradictions === 0 && top.strongSupportingClues >= 4 &&
      metrics.independentSupportClusters >= 4 &&
      metrics.unknownProbability <= 0.2 &&
      (decisiveSourceEvidence || !ranked[1] || ranked[1].probability < top.probability * 0.52);
    let groundedLead = false;
    if (canTestGroundedLead) {
      const sameCategory = candidatePool.getAll().filter(({ entity }) => entity.category === top.entity.category);
      const distinctiveRules = DISTINCTIVE_TRAITS[top.entity.category] || {};
      const matching = candidatePool.answersHistory.filter(({ attribute, answer }) => {
        if (answer !== "YES" || top.entity.attributes?.[attribute] !== true ||
            top.entity.metadata?.provisionalAttributeKeys?.includes(attribute)) return false;
        if (Object.hasOwn(distinctiveRules, attribute) ||
            top.entity.metadata?.sourceEvidence?.includes(attribute)) return true;
        if (sameCategory.length < 30) return false;
        const support = sameCategory.filter(({ entity }) => entity.attributes?.[attribute] === true).length;
        return support <= sameCategory.length * 0.15;
      });
      groundedLead = new Set(matching.map(({ cluster }) => cluster)).size >= 2 &&
        sameCategory.every((candidate) => candidate === top ||
          candidate.strongContradictions > 0 ||
          matching.some(({ attribute }) => candidate.entity.attributes?.[attribute] !== true));
    }

    const exhaustedPostRejectLead =
      questionsRemaining === 0 &&
      questionsAsked < maxQuestions &&
      rejectedHistory.length === 1 &&
      metrics.supportingClues >= 3 &&
      metrics.strongContradictions === 0 &&
      metrics.unknownProbability <= 0.65 &&
      top.probability >= 0.18;

    // 3. Minimum questions guard (only bypassed if zero valid questions remain AND a unique decisive lead stands alone)
    if (questionsAsked < this.minimumQuestions && !uniqueExhaustedLead) {
      return {
        ...baseOut,
        shouldGuess: false,
        shouldStopUncertain: false,
        reason: "minimum_questions",
      };
    }

    // 4. Reject premature guesses on unresolved strong contradictions, thin clusters, or dominant unknown tail
    if (metrics.strongContradictions > 0 && metrics.supportingClues < 4) {
      return {
        ...baseOut,
        shouldGuess: false,
        shouldStopUncertain: questionsAsked >= maxQuestions || questionsRemaining === 0,
        reason: "contradictory_evidence",
      };
    }

    if (metrics.supportingClues < this.minimumSupportingClues && !uniqueExhaustedLead) {
      return {
        ...baseOut,
        shouldGuess: false,
        shouldStopUncertain: questionsAsked >= maxQuestions || questionsRemaining === 0,
        reason: "insufficient_supporting_clues",
      };
    }

    if (metrics.independentSupportClusters < this.minimumIndependentClusters && !uniqueExhaustedLead) {
      return {
        ...baseOut,
        shouldGuess: false,
        shouldStopUncertain: questionsAsked >= maxQuestions || questionsRemaining === 0,
        reason: "insufficient_independent_dimensions",
      };
    }

    if (
      metrics.unknownProbability > this.maxUnknownProbability &&
      !exhaustedPostRejectLead &&
      !uniqueExhaustedLead && !groundedLead
    ) {
      return {
        ...baseOut,
        shouldGuess: false,
        shouldStopUncertain: questionsAsked >= maxQuestions || questionsRemaining === 0,
        reason: "unknown_entity_probability_high",
      };
    }

    // 5. Expected Value of One More Question (VOI) vs Wrong-Guess Cost
    const nextQuestionValue = Math.max(informationGain, lookaheadGain * 0.85);
    const hasHighValueSplitLeft =
      questionsRemaining > 0 &&
      nextQuestionValue >= 0.24 &&
      gap < 0.42 &&
      metrics.independentSupportClusters < 3;
    if (hasHighValueSplitLeft) {
      return {
        ...baseOut,
        shouldGuess: false,
        shouldStopUncertain: false,
        reason: "high_value_question_preferred",
      };
    }

    // Multi-signal decision boundary weighted by independent clues, gap, and calibrated confidence
    const adaptiveConfidenceFloor =
      metrics.independentSupportClusters >= 4
        ? Math.max(0.66, this.confidenceThreshold - 0.1)
        : metrics.independentSupportClusters >= 3
          ? Math.max(0.72, this.confidenceThreshold - 0.04)
          : this.confidenceThreshold;

    const effectiveMaxEntropy =
      gap >= 0.4 && metrics.independentSupportClusters >= 3
        ? Math.max(this.maxEntropy, 1.45)
        : gap >= 0.3 && metrics.independentSupportClusters >= 3
          ? Math.max(this.maxEntropy, 1.2)
          : this.maxEntropy;

    const multiSignalReady =
      metrics.calibratedConfidence >= adaptiveConfidenceFloor &&
      gap >= this.gapThreshold &&
      entropy <= effectiveMaxEntropy &&
      (metrics.strongContradictions === 0 || metrics.supportingClues >= 6);

    // Pool exhaustion with decisive best-supported lead (no informative questions left to ask)
    const noHighValueSplitLeft = nextQuestionValue < 0.08 || questionsRemaining === 0;
    const exhaustedDecisiveLead =
      noHighValueSplitLeft &&
      metrics.strongContradictions === 0 &&
      (questionsRemaining === 0
        ? uniqueExhaustedLead ||
          exhaustedPostRejectLead ||
          (metrics.supportingClues >= 4 &&
            metrics.independentSupportClusters >= 2 &&
            metrics.unknownProbability <= 0.32 &&
            top.probability >= 0.22 &&
            metrics.calibratedConfidence >= 0.24)
        : (
          metrics.calibratedConfidence >= 0.56 &&
          metrics.rawPosterior >= 0.56 &&
          metrics.supportingClues >= 4 &&
          metrics.independentSupportClusters >= 2 &&
          metrics.unknownProbability <= 0.32 &&
          gap >= Math.max(0.2, this.gapThreshold)
        ) || (
          questionsAsked < maxQuestions &&
          metrics.calibratedConfidence >= 0.50 &&
          top.strongSupportingClues >= 5 &&
          metrics.independentSupportClusters >= 4 &&
          metrics.unknownProbability <= 0.25 &&
          gap >= Math.max(0.27, this.gapThreshold)
        ));

    if (multiSignalReady || exhaustedDecisiveLead || groundedLead) {
      return {
        ...baseOut,
        shouldGuess: true,
        shouldStopUncertain: false,
        reason: multiSignalReady
          ? "multi_signal_confidence_met"
          : groundedLead ? "verified_distinctive_evidence" : "decisive_lead_no_more_splitting_clues",
      };
    }

    // 6. Never force an unsupported guess at question limit or exhaustion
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
