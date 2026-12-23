import { CandidatePool } from "./candidates.js";
import { selectBestQuestion } from "./questionSelector.js";
import {
  getAvailableQuestions,
  getCategoryAttributes,
  getQuestionCluster,
  getQuestionText,
  propagateImplications,
} from "./questionGraph.js";
import { rankQuestions } from "./questionScoring.js";
import { Guesser } from "./guesser.js";
import { CandidateRetriever } from "./retriever.js";
import { candidateEntropy } from "./entropy.js";
import { normalizeAnswer, resolveCorrelationGroup } from "./probability.js";
import { SelfCorrectionMonitor } from "./selfCorrection.js";
import { deduplicateCandidates } from "../knowledge/externalRetriever.js";
import { canonicalizeAttributeKey } from "./questionRegistry.js";
import {
  decideReasoningMode,
  evaluateConceptQuestionGain,
  updateConceptHypotheses,
} from "./conceptPlanner.js";
import { buildSessionEvidenceState } from "./evidenceState.js";

export const DEFAULT_MAX_QUESTIONS = 80;

export class Game {
  constructor(knowledgeBase, attributes = null, options = {}) {
    this.knowledgeBase = knowledgeBase;
    this.category = options.category || "anything";
    this.maxQuestions = Number(options.maxQuestions ?? DEFAULT_MAX_QUESTIONS);
    this.lookaheadDepth = Number(options.lookaheadDepth ?? 2);
    this.questionMarginals =
      options.questionMarginals ||
      knowledgeBase?.getQuestionMarginals?.(this.category) ||
      null;
    this.questionStats =
      options.questionStats ||
      knowledgeBase?.learning?.getQuestionStatsMap?.() ||
      null;
    this.attributes =
      Array.isArray(attributes) && attributes.length > 0
        ? attributes
        : getCategoryAttributes(this.category);

    this.answers = [];
    this.knownAttributes = {};
    this.expandedKnown = {};
    this.rejectedHistory = [];
    this.turnsSinceLastGuess = 0;
    this.lastRejectTurnIndex = 0;

    this.retriever = new CandidateRetriever(knowledgeBase, {
      maxCandidates: options.maxCandidates ?? 250,
      minCandidates: options.minCandidates ?? 30,
    });

    const initialCandidates = options.deferInitialCandidates ? [] : deduplicateCandidates(
      this.retriever.getInitialCandidates({ category: this.category })
    );

    this.candidates = new CandidatePool(initialCandidates, {
      includeUnknownHypothesis: options.includeUnknownHypothesis ?? true,
      unknownPriorWeight: options.unknownPriorWeight ?? 3.2,
    });

    this.selfCorrectionMonitor = new SelfCorrectionMonitor();
    this.guesser = new Guesser({
      ...(options.guesser || {}),
      ...(options.calibrator ? { calibrator: options.calibrator } : {}),
    });
    this.undoStack = [];
  }

  _saveUndoSnapshot() {
    this.undoStack.push({
      answers: this.answers.map((a) => ({ ...a })),
      knownAttributes: { ...this.knownAttributes },
      expandedKnown: { ...this.expandedKnown },
      rejectedHistory: this.rejectedHistory.map((r) => ({ ...r })),
      turnsSinceLastGuess: this.turnsSinceLastGuess,
      lastRejectTurnIndex: this.lastRejectTurnIndex,
      excludedIds: [...this.candidates.excludedIds],
      excludedKeys: [...this.candidates.excludedKeys],
    });
  }

  addExternalCandidates(entities = []) {
    if (!entities || entities.length === 0) return 0;
    const deduped = deduplicateCandidates(entities);
    let addedCount = 0;
    for (const raw of deduped) {
      if (!raw || !raw.id) continue;
      if (!this.candidates.isExcluded(raw)) {
        const res = this.candidates.add(raw, null, { deferNormalize: true });
        if (res) addedCount++;
      }
    }
    this.candidates.normalize();
    return addedCount;
  }

  answer(
    attribute,
    answer,
    { reliability = null, questionText = null, questionId = null, canonicalIntent = null, deferCandidateUpdate = false } = {}
  ) {
    this._saveUndoSnapshot();

    const canonicalAttr = canonicalizeAttributeKey(attribute) || attribute;
    const learnedRel =
      reliability ??
      this.knowledgeBase?.learning?.getReliabilityForAttribute?.(canonicalAttr, this.category) ??
      0.9;
    const normalizedAnswer = normalizeAnswer(answer);
    const cluster = resolveCorrelationGroup(canonicalAttr, getQuestionCluster(canonicalAttr));

    this.answers.push({
      attribute: canonicalAttr,
      cluster,
      answer: normalizedAnswer,
      reliability: learnedRel,
      question: questionText || getQuestionText(canonicalAttr, this.category),
      ...(questionId ? { questionId } : {}),
      canonicalIntent: canonicalIntent || canonicalAttr,
    });

    this.knownAttributes[canonicalAttr] = normalizedAnswer;
    this.expandedKnown = propagateImplications(this.knownAttributes);
    this.turnsSinceLastGuess += 1;

    if (deferCandidateUpdate) return;

    this.candidates.setImpliedKnown?.(this.expandedKnown, { recompute: false });
    this.candidates.applyEvidence(canonicalAttr, normalizedAnswer, learnedRel, { cluster });

    this.refreshCandidates();
  }

  refreshCandidates() {
    const retrieved = this.retriever.retrieve({
      observed: this.knownAttributes,
      category: this.category,
      knownAttributes: this.expandedKnown,
      excludeIds: [...this.candidates.excludedIds],
    });

    if (retrieved.length > 0) {
      this.addExternalCandidates(retrieved);
    }
  }

  finishEvidenceReplay() {
    this.candidates.answersHistory = this.answers.map(({ attribute, answer, reliability, cluster }) =>
      ({ attribute, answer, reliability, cluster })
    );
    this.candidates.setImpliedKnown(this.expandedKnown);
    this.refreshCandidates();
  }

  rejectGuess(entityOrLabel, { deferCandidateUpdate = false } = {}) {
    this._saveUndoSnapshot();

    const label =
      typeof entityOrLabel === "object" ? entityOrLabel.label : String(entityOrLabel || "");
    const entityObj =
      typeof entityOrLabel === "object"
        ? entityOrLabel
        : this.candidates
            .getAll()
            .find((c) => c.entity.label.toLowerCase() === label.toLowerCase())?.entity || null;

    const assumedTraits = [];
    if (entityObj) {
      for (const item of this.answers) {
        const val = entityObj.attributes?.[item.attribute];
        if (val === true && (item.answer === "YES" || item.answer === "PROBABLY_YES")) {
          assumedTraits.push(item.attribute);
        }
      }
    }

    this.rejectedHistory.push({
      id: entityObj?.id || null,
      label,
      entity: entityObj,
      atQuestion: this.answers.length,
      assumedTraits,
    });

    this.turnsSinceLastGuess = 0;
    this.lastRejectTurnIndex = this.answers.length;

    if (entityObj) {
      this.candidates.excludeEntity(entityObj);
    } else if (label) {
      this.candidates.excludeEntity(label);
    }

    if (!deferCandidateUpdate) this.refreshCandidates();

    return {
      rejectedLabel: label,
      assumedTraits,
      remainingCandidates: this.candidates.size,
    };
  }

  undo() {
    if (this.undoStack.length === 0) return false;
    const prev = this.undoStack.pop();
    this.answers = prev.answers;
    this.knownAttributes = prev.knownAttributes;
    this.expandedKnown = prev.expandedKnown;
    this.rejectedHistory = prev.rejectedHistory;
    this.turnsSinceLastGuess = prev.turnsSinceLastGuess;
    this.lastRejectTurnIndex = prev.lastRejectTurnIndex;

    const currentEntities = this.candidates.getAll().map((c) => c.entity);
    const rebuilt = new CandidatePool([], {
      includeUnknownHypothesis: this.candidates.includeUnknownHypothesis,
      excludedIds: prev.excludedIds,
      excludedKeys: prev.excludedKeys,
    });
    const retrieved = this.retriever.retrieve({
      category: this.category,
      knownAttributes: this.expandedKnown,
      excludeIds: prev.excludedIds,
    });
    const combined = deduplicateCandidates([...retrieved, ...currentEntities]);
    rebuilt.answersHistory = this.answers.map((a) => ({
      attribute: a.attribute,
      answer: a.answer,
      reliability: a.reliability ?? 0.9,
      cluster: a.cluster || resolveCorrelationGroup(a.attribute),
    }));
    rebuilt.addMany(combined);
    this.candidates = rebuilt;
    return true;
  }

  getAvailableAttributes() {
    const asked = new Set(this.answers.map((a) => a.attribute));
    return getAvailableQuestions(this.attributes, this.expandedKnown, this.category).filter(
      (attr) => !asked.has(attr)
    );
  }

  getConceptState() {
    return updateConceptHypotheses(this.category, this.expandedKnown);
  }

  getSemanticState(discoveryState = {}) {
    return buildSessionEvidenceState({
      category: this.category,
      answers: this.answers,
      knownAttributes: this.knownAttributes,
      rejectedHistory: this.rejectedHistory,
      discoveryState,
    });
  }

  getSelfCorrectionState() {
    const entropy = candidateEntropy(this.candidates);
    const conceptState = this.getConceptState();
    return this.selfCorrectionMonitor.analyze({
      category: this.category,
      candidatePool: this.candidates,
      answers: this.answers,
      rejectedHistory: this.rejectedHistory,
      knownAttributes: this.expandedKnown,
      entropy,
      conceptState,
      availableAttributes: this.getAvailableAttributes(),
    });
  }

  getQuestionRanking() {
    const available = this.getAvailableAttributes();
    if (available.length === 0) return [];

    const informationRanking = selectBestQuestion(this.candidates, available, {
      lookaheadDepth: this.lookaheadDepth,
      knownAttributes: this.expandedKnown,
      followupAttributes: this.attributes.filter((attribute) =>
        !Object.hasOwn(this.knownAttributes, attribute)),
      category: this.category,
    });

    const informationGainMap = {};
    const lookaheadGainMap = {};
    const populationGain = {};
    let maxGlobalCount = 0;
    if (this.questionMarginals && this.answers.length < 3) {
      for (const m of Object.values(this.questionMarginals)) {
        const c = Number(m?.trueCount || 0) + Number(m?.falseCount || 0);
        if (c > maxGlobalCount) maxGlobalCount = c;
      }
    }
    for (const res of informationRanking) {
      const gain = res.informationGain;
      if (this.answers.length < 3 && maxGlobalCount >= 15 && this.questionMarginals?.[res.attribute]) {
        const m = this.questionMarginals[res.attribute];
        const total = Number(m.trueCount || 0) + Number(m.falseCount || 0);
        if (total >= 10) {
          const p = Math.min(0.999, Math.max(0.001, m.trueCount / total));
          const hGlobal = -(p * Math.log2(p) + (1 - p) * Math.log2(1 - p));
          const cov = Math.min(1, total / maxGlobalCount);
          const globalGain = hGlobal * (0.25 + 0.75 * cov);
          populationGain[res.attribute] = globalGain;
        }
      }
      informationGainMap[res.attribute] = gain;
      lookaheadGainMap[res.attribute] = res.lookaheadGain ?? gain;
    }

    const conceptState = this.getConceptState();
    const conceptGainMap = {};
    for (const attr of available) {
      conceptGainMap[attr] = evaluateConceptQuestionGain(attr, conceptState, this.category);
    }

    const bestEntityGain = informationRanking[0]?.informationGain ?? 0;
    const modeInfo = decideReasoningMode({
      category: this.category,
      knownAttributes: this.expandedKnown,
      conceptState,
      candidatePool: this.candidates,
      bestEntityGain,
    });

    const askedAttributes = this.answers.map((a) => a.attribute);
    const recentAttributes = this.answers.slice(-3).map((a) => a.attribute);

    const ranking = rankQuestions({
      candidatePool: this.candidates,
      questions: available,
      informationGainMap,
      lookaheadGainMap,
      conceptGainMap,
      reasoningMode: modeInfo.mode,
      category: this.category,
      recentAttributes,
      askedAttributes,
      knownAttributes: this.expandedKnown,
      questionsAsked: this.answers.length,
      unknownAnswerStats: this.candidates.getUnknownAnswerStats(),
      clusterUsage: this.candidates.getClusterUsage(),
      questionStats: this.questionStats,
    });

    // Population balance is a tie-breaker, never evidence about this game's gain.
    for (const item of ranking) item.score *= 1 + 0.15 * (populationGain[item.attribute] || 0);
    ranking.sort((a, b) => b.score - a.score);
    const correction = this.getSelfCorrectionState();
    if (correction.pivotBranch && correction.cooledClusters.length > 0) {
      const cooled = new Set(correction.cooledClusters);
      for (const item of ranking) {
        const g = resolveCorrelationGroup(item.attribute, item.cluster);
        if (cooled.has(g)) {
          item.score *= 0.45;
        }
      }
      ranking.sort((a, b) => b.score - a.score);
    }

    return ranking;
  }

  getNextQuestion() {
    const ranking = this.getQuestionRanking();
    if (ranking.length === 0) return null;
    const best = ranking[0];
    return {
      attribute: best.attribute,
      question: getQuestionText(best.attribute, this.category),
      informationGain: best.informationGain,
      lookaheadGain: best.lookaheadGain,
      conceptGain: best.conceptGain ?? 0,
      reasoningMode: best.reasoningMode || "hybrid",
      score: best.score,
      coverage: best.coverage,
      balance: best.balance,
      topic: best.topic,
      cluster: best.cluster,
      simplicityScore: best.simplicityScore,
    };
  }

  getGuessDecision(ranking = this.getQuestionRanking()) {
    const bestQuestion = ranking[0] || null;
    const questionsRemaining = Math.min(
      ranking.length,
      Math.max(0, this.maxQuestions - this.answers.length)
    );
    const selfCorrection = this.getSelfCorrectionState();

    const decision = this.guesser.evaluate({
      candidatePool: this.candidates,
      questionsAsked: this.answers.length,
      questionsRemaining,
      maxQuestions: this.maxQuestions,
      turnsSinceLastGuess: this.turnsSinceLastGuess,
      rejectedHistory: this.rejectedHistory,
      answersAfterLastReject: this.answers.slice(this.lastRejectTurnIndex),
      bestQuestion,
      selfCorrection,
    });

    return {
      ...decision,
      selfCorrection,
    };
  }

  getTopCandidates(limit = 5) {
    return this.candidates.getRanked(limit).map((c) => ({
      id: c.entity.id,
      label: c.entity.label,
      probability: c.probability,
      supportingClues: c.supportingClues,
      independentSupportClusters: c.independentSupportClusters,
      contradictingClues: c.contradictingClues,
    }));
  }

  getState(decision = this.getGuessDecision()) {
    return {
      category: this.category,
      questionsAsked: this.answers.length,
      maxQuestions: this.maxQuestions,
      candidateCount: this.candidates.size,
      confidence: decision.confidence,
      rawPosterior: decision.rawPosterior,
      unknownProbability: decision.unknownProbability,
      topGap: decision.gap,
      entropy: decision.entropy,
      guess: decision,
      candidates: this.getTopCandidates(5),
      knownAttributes: { ...this.expandedKnown },
      selfCorrection: decision.selfCorrection,
      rejectedHistory: this.rejectedHistory.map((r) => ({
        label: r.label,
        atQuestion: r.atQuestion,
        assumedTraits: r.assumedTraits,
      })),
    };
  }

  next() {
    const decision = this.getGuessDecision();
    if (decision.shouldGuess) {
      return {
        type: "guess",
        candidate: decision.candidate,
        confidence: decision.confidence,
        rawPosterior: decision.rawPosterior,
        gap: decision.gap,
        reason: decision.reason,
        selfCorrection: decision.selfCorrection,
      };
    }

    const question = this.getNextQuestion();
    if (!question || decision.shouldStopUncertain) {
      return {
        type: "uncertain",
        reason: decision.reason || "no_viable_candidate",
        topCandidate: decision.candidate,
        confidence: decision.confidence,
        selfCorrection: decision.selfCorrection,
      };
    }

    return {
      type: "question",
      ...question,
      decisionReason: decision.reason,
      selfCorrection: decision.selfCorrection,
    };
  }
}
