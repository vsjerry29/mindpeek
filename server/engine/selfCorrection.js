import { resolveCorrelationGroup } from "./probability.js";
import { validateSimpleQuestion } from "./questionLanguage.js";
import { getAvailableQuestions, getQuestionDefinition } from "./questionGraph.js";

function effectiveCandidateCount(candidatePool) {
  let sumSq = 0;
  for (const c of candidatePool.getAll()) {
    sumSq += c.probability * c.probability;
  }
  if (candidatePool.includeUnknownHypothesis && candidatePool.unknownProbability > 0) {
    sumSq += candidatePool.unknownProbability * candidatePool.unknownProbability;
  }
  return sumSq > 0 ? 1 / sumSq : 0;
}

/**
 * Monitors gameplay turns for contradictions, pool collapse, incomplete-profile dominance,
 * stagnant probability distributions, unproductive questioning, and overconfidence signals.
 */
export class SelfCorrectionMonitor {
  analyze({
    category = "anything",
    candidatePool,
    answers = [],
    rejectedHistory = [],
    knownAttributes = {},
    entropy = 0,
    conceptState = null,
    availableAttributes = [],
  }) {
    const unknownStats =
      typeof candidatePool.getUnknownAnswerStats === "function"
        ? candidatePool.getUnknownAnswerStats()
        : { unknownCount: 0, unknownRate: 0, recentUnknownStreak: 0 };

    const unknownProbability = candidatePool.getUnknownProbability();
    const ranked = candidatePool.getRanked(5);
    const top = ranked[0] || null;
    const effCount = effectiveCandidateCount(candidatePool);
    const informativeCount = answers.filter((a) => a.answer !== "UNKNOWN").length;

    const signals = [];
    let expandCandidatePool = false;
    let pivotBranch = false;
    let simplifyQuestions = false;
    let suppressGuess = false;
    let suppressedReason = null;
    const cooledClusters = new Set();

    // 1. Conflicting answers / all candidates contradicting user evidence
    const allTopContradicted =
      ranked.length > 0 && ranked.every((c) => (c.strongContradictions || 0) > 0);
    if (allTopContradicted && answers.length >= 3) {
      signals.push("all_top_candidates_contradicted");
      expandCandidatePool = true;
      suppressGuess = true;
      suppressedReason = "contradictory_pool_needs_discovery";
    }

    // 2. Incomplete-profile dominance: top candidates lack meaningful supporting clues once >=4 clues exist
    if (informativeCount >= 4 && ranked.length > 0) {
      const topSupport = top?.supportingClues ?? 0;
      const topSparseAttrs = Object.keys(top?.entity?.attributes || {}).length;
      if (topSupport === 0 || (topSupport <= 1 && topSparseAttrs <= 3)) {
        signals.push("incomplete_candidate_profiles_dominant");
        expandCandidatePool = true;
        suppressGuess = true;
        suppressedReason = suppressedReason || "incomplete_candidate_profiles";
      } else if (topSupport < 2) {
        signals.push("incomplete_candidate_profiles_dominant");
        expandCandidatePool = true;
      }
    }

    // 3. Stagnant flat probability distribution across large turns
    if (answers.length >= 6 && top && top.probability < 0.16 && entropy > 2.1) {
      signals.push("stagnant_probability_distribution");
      expandCandidatePool = true;
    }

    // 4. Candidate pool collapse or rising unknown-candidate dominance
    if (
      (candidatePool.size === 0 ||
        unknownProbability > 0.34 ||
        (answers.length >= 4 && effCount <= 1.15 && (!top || top.strongSupportingClues < 2))) &&
      answers.length >= 2
    ) {
      signals.push("candidate_pool_collapse_or_unknown_dominant");
      expandCandidatePool = true;
    }

    // 5. Stagnant repetitive cluster questioning without narrowing
    const recent = answers.slice(-3);
    if (recent.length === 3) {
      const recentClusters = recent.map((a) =>
        resolveCorrelationGroup(a.attribute, getQuestionDefinition(a.attribute).cluster)
      );
      if (recentClusters.every((c) => c === recentClusters[0])) {
        signals.push(`stagnant_branch_${recentClusters[0]}`);
        pivotBranch = true;
        cooledClusters.add(recentClusters[0]);
      }
    }

    // 6. Unproductive negative-answer streak (4+ consecutive NOs without rising confidence)
    const recentFour = answers.slice(-4);
    if (recentFour.length === 4 && recentFour.every((a) => a.answer === "NO") && (!top || top.probability < 0.25)) {
      signals.push("unproductive_negative_questioning");
      expandCandidatePool = true;
    }

    // 7. Elevated uncertainty ("Don't Know" streak or rate) -> simplify vocabulary & switch to obvious traits
    if (
      unknownStats.recentUnknownStreak >= 2 ||
      (answers.length >= 4 && unknownStats.unknownRate >= 0.35)
    ) {
      signals.push("elevated_player_uncertainty");
      simplifyQuestions = true;
    }

    // 8. Overconfidence detection: high posterior backed by too few independent clusters or provisional data
    if (top) {
      const indClusters = top.independentSupportClusters ?? 0;
      const isProvisional = top.entity?.metadata?.trustLevel === "provisional";
      if (top.probability >= 0.72 && (indClusters < 2 || (isProvisional && indClusters < 3))) {
        signals.push("overconfidence_thin_evidence");
        suppressGuess = true;
        suppressedReason = "overconfidence_insufficient_independent_clues";
      }
    }

    // 9. Post-rejection pivot check: ensure we actively search outside rejected space
    if (rejectedHistory.length > 0 && candidatePool.size < 6) {
      signals.push("post_rejection_sparse_pool");
      expandCandidatePool = true;
    }

    // 10. Static question exhaustion or unresolved high-entropy concept space
    if (
      availableAttributes.length === 0 ||
      (answers.length >= 4 && conceptState && conceptState.entropy >= 1.35 && candidatePool.size <= 15)
    ) {
      signals.push("unresolved_concept_or_static_exhausted");
      expandCandidatePool = true;
    }

    // 11. Detect candidate pool skew toward contradicted medium (e.g. cartoons dominating when animated=false or unresolved)
    if (
      category === "characters" &&
      knownAttributes?.fictional === "YES" &&
      knownAttributes?.animated !== "YES" &&
      ranked.length >= 2 &&
      ranked.slice(0, 2).every((c) => c.entity?.attributes?.animated === true || c.entity?.attributes?.comic_character === true)
    ) {
      signals.push("candidate_pool_medium_skew");
      expandCandidatePool = true;
    }

    // Suggest a clear plain-English clarification question ONLY when pool collapsed on contradictions/unknowns
    // (Respecting category constraints via getAvailableQuestions)
    let clarificationQuestion = null;
    if (
      allTopContradicted ||
      (unknownStats.recentUnknownStreak >= 2 && availableAttributes.length > 0)
    ) {
      const candidatesForClarify = getAvailableQuestions(
        availableAttributes,
        knownAttributes,
        category
      ).filter((attr) => {
        const def = getQuestionDefinition(attr, category);
        return def.difficulty === "simple" && (def.answerability ?? 0.8) >= 0.92;
      });
      const pick = candidatesForClarify[0];
      if (pick) {
        const def = getQuestionDefinition(pick, category);
        const check = validateSimpleQuestion(def.question, { category });
        if (check.valid) {
          clarificationQuestion = {
            attribute: pick,
            question: check.simplified,
            topic: def.topic,
          };
        }
      }
    }

    return {
      signals,
      expandCandidatePool,
      pivotBranch,
      simplifyQuestions,
      suppressGuess,
      suppressedReason,
      cooledClusters: [...cooledClusters],
      clarificationQuestion,
      metrics: {
        unknownRate: Number((unknownStats.unknownRate || 0).toFixed(3)),
        recentUnknownStreak: unknownStats.recentUnknownStreak || 0,
        unknownProbability: Number((unknownProbability || 0).toFixed(3)),
        effectiveCandidates: Number(effCount.toFixed(2)),
        entropy: Number((entropy || 0).toFixed(3)),
        topSupport: top?.supportingClues ?? 0,
      },
    };
  }
}
