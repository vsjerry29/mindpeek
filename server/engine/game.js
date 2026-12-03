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

    const initialCandidates = deduplicateCandidates(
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

  answer(attribute, answer, { reliability = null, questionText = null } = {}) {
    this._saveUndoSnapshot();

    const learnedRel =
      reliability ??
      this.knowledgeBase?.learning?.getReliabilityForAttribute?.(attribute, this.category) ??
      0.9;
    const normalizedAnswer = normalizeAnswer(answer);
    const cluster = resolveCorrelationGroup(attribute, getQuestionCluster(attribute));

    this.answers.push({
      attribute,
      cluster,
      answer: normalizedAnswer,
      reliability: learnedRel,
      question: questionText || getQuestionText(attribute, this.category),
    });

    this.knownAttributes[attribute] = normalizedAnswer;
    this.expandedKnown = propagateImplications(this.knownAttributes);
    this.turnsSinceLastGuess += 1;

    this.candidates.setImpliedKnown?.(this.expandedKnown, { recompute: false });
    this.candidates.applyEvidence(attribute, normalizedAnswer, learnedRel, { cluster });

    // Retrieve matching entities dynamically and replay complete evidence onto any new candidates
    const retrieved = this.retriever.retrieve({
      category: this.category,
      knownAttributes: this.expandedKnown,
      excludeIds: [...this.candidates.excludedIds],
    });

    if (retrieved.length > 0) {
      this.addExternalCandidates(retrieved);
    }
  }

  rejectGuess(entityOrLabel) {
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

    const expanded = this.retriever.retrieve({
      category: this.category,
      knownAttributes: this.expandedKnown,
      excludeIds: [...this.candidates.excludedIds],
    });
    if (expanded.length > 0) {
      this.addExternalCandidates(expanded);
    }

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
    });

    const informationGainMap = {};
    const lookaheadGainMap = {};
    for (const res of informationRanking) {
      informationGainMap[res.attribute] = res.informationGain;
      lookaheadGainMap[res.attribute] = res.lookaheadGain ?? res.informationGain;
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

  getGuessDecision() {
    const ranking = this.getQuestionRanking();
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

  getState() {
    const decision = this.getGuessDecision();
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
