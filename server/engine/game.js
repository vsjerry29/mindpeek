import { CandidatePool } from "./candidates.js";
import { selectBestQuestion } from "./questionSelector.js";
import {
  getAvailableQuestions,
  getCategoryAttributes,
  getQuestionText,
  propagateImplications,
} from "./questionGraph.js";
import { rankQuestions } from "./questionScoring.js";
import { Guesser } from "./guesser.js";
import { CandidateRetriever } from "./retriever.js";
import { normalizeAnswer } from "./probability.js";

export const DEFAULT_MAX_QUESTIONS = 80;

export class Game {
  constructor(knowledgeBase, attributes = null, options = {}) {
    this.knowledgeBase = knowledgeBase;
    this.category = options.category || "anything";
    this.maxQuestions = Number(options.maxQuestions ?? DEFAULT_MAX_QUESTIONS);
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
      maxCandidates: options.maxCandidates ?? 200,
      minCandidates: options.minCandidates ?? 30,
    });

    const initialCandidates = this.retriever.getInitialCandidates({
      category: this.category,
    });

    this.candidates = new CandidatePool(initialCandidates, {
      includeUnknownHypothesis: options.includeUnknownHypothesis ?? true,
      unknownPriorWeight: options.unknownPriorWeight ?? 3.2,
    });

    this.guesser = new Guesser(options.guesser);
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

  _rebuildPoolFromState(extraEntities = []) {
    const retrieved = this.retriever.retrieve({
      category: this.category,
      knownAttributes: this.expandedKnown,
      excludeIds: [...this.candidates.excludedIds],
    });

    const merged = new Map();
    for (const entry of this.candidates.getAll()) {
      merged.set(entry.entity.id, entry.entity);
    }
    for (const ent of [...retrieved, ...extraEntities]) {
      if (ent && ent.id) merged.set(ent.id, ent);
    }

    const rebuilt = new CandidatePool([], {
      includeUnknownHypothesis: this.candidates.includeUnknownHypothesis,
      excludedIds: [...this.candidates.excludedIds],
      excludedKeys: [...this.candidates.excludedKeys],
    });

    // Replay complete answer history in order over all entities simultaneously (zero insertion-order bias)
    rebuilt.answersHistory = this.answers.map((a) => ({
      attribute: a.attribute,
      answer: a.answer,
      reliability: a.reliability ?? 0.9,
    }));
    rebuilt.addMany([...merged.values()]);
    this.candidates = rebuilt;
  }

  addExternalCandidates(entities = []) {
    if (!entities || entities.length === 0) return 0;
    let addedCount = 0;
    for (const raw of entities) {
      if (!raw || !raw.id) continue;
      if (!this.candidates.isExcluded(raw)) {
        const res = this.candidates.add(raw, null, { deferNormalize: true });
        if (res) addedCount++;
      }
    }
    this.candidates.normalize();
    return addedCount;
  }

  answer(attribute, answer, { reliability = 0.9, questionText = null } = {}) {
    this._saveUndoSnapshot();

    const normalizedAnswer = normalizeAnswer(answer);
    this.answers.push({
      attribute,
      answer: normalizedAnswer,
      reliability,
      question: questionText || getQuestionText(attribute),
    });

    this.knownAttributes[attribute] = normalizedAnswer;
    this.expandedKnown = propagateImplications(this.knownAttributes);
    this.turnsSinceLastGuess += 1;

    this.candidates.applyEvidence(attribute, normalizedAnswer, reliability);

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

    // Identify which attributes supported the failed prediction so diagnostics/recovery highlight them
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

    // Expand candidate pool cleanly on rejection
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
    rebuilt.answersHistory = this.answers.map((a) => ({
      attribute: a.attribute,
      answer: a.answer,
      reliability: a.reliability ?? 0.9,
    }));
    const retrieved = this.retriever.retrieve({
      category: this.category,
      knownAttributes: this.expandedKnown,
      excludeIds: prev.excludedIds,
    });
    const combined = new Map();
    for (const ent of [...retrieved, ...currentEntities]) {
      if (ent && ent.id) combined.set(ent.id, ent);
    }
    rebuilt.addMany([...combined.values()]);
    this.candidates = rebuilt;
    return true;
  }

  getAvailableAttributes() {
    const asked = new Set(this.answers.map((a) => a.attribute));
    return getAvailableQuestions(this.attributes, this.expandedKnown).filter(
      (attr) => !asked.has(attr)
    );
  }

  getQuestionRanking() {
    const available = this.getAvailableAttributes();
    if (available.length === 0) return [];

    const informationRanking = selectBestQuestion(this.candidates, available);
    const informationGainMap = {};
    for (const res of informationRanking) {
      informationGainMap[res.attribute] = res.informationGain;
    }

    const askedAttributes = this.answers.map((a) => a.attribute);
    const recentAttributes = this.answers.slice(-3).map((a) => a.attribute);

    return rankQuestions({
      candidatePool: this.candidates,
      questions: available,
      informationGainMap,
      recentAttributes,
      askedAttributes,
      knownAttributes: this.expandedKnown,
      questionsAsked: this.answers.length,
    });
  }

  getNextQuestion() {
    const ranking = this.getQuestionRanking();
    if (ranking.length === 0) return null;
    const best = ranking[0];
    return {
      attribute: best.attribute,
      question: getQuestionText(best.attribute),
      informationGain: best.informationGain,
      score: best.score,
      coverage: best.coverage,
      balance: best.balance,
      topic: best.topic,
    };
  }

  getGuessDecision() {
    const ranking = this.getQuestionRanking();
    const bestQuestion = ranking[0] || null;
    const questionsRemaining = Math.min(
      ranking.length,
      Math.max(0, this.maxQuestions - this.answers.length)
    );

    return this.guesser.evaluate({
      candidatePool: this.candidates,
      questionsAsked: this.answers.length,
      questionsRemaining,
      maxQuestions: this.maxQuestions,
      turnsSinceLastGuess: this.turnsSinceLastGuess,
      rejectedHistory: this.rejectedHistory,
      answersAfterLastReject: this.answers.slice(this.lastRejectTurnIndex),
      bestQuestion,
    });
  }

  getTopCandidates(limit = 5) {
    return this.candidates.getRanked(limit).map((c) => ({
      id: c.entity.id,
      label: c.entity.label,
      probability: c.probability,
      supportingClues: c.supportingClues,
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
      };
    }

    const question = this.getNextQuestion();
    if (!question || decision.shouldStopUncertain) {
      return {
        type: "uncertain",
        reason: decision.reason || "no_viable_candidate",
        topCandidate: decision.candidate,
        confidence: decision.confidence,
      };
    }

    return {
      type: "question",
      ...question,
      decisionReason: decision.reason,
    };
  }
}
