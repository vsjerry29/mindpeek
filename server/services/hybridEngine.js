import { CandidatePool } from "../engine/candidates.js";
import { ConfidenceCalibrator } from "../engine/calibration.js";
import { buildSessionEvidenceState } from "../engine/evidenceState.js";
import { Game, DEFAULT_MAX_QUESTIONS } from "../engine/game.js";
import {
  getCategoryAttributes,
  getQuestionDefinition,
  isRedundant,
  propagateImplications,
} from "../engine/questionGraph.js";
import {
  getCanonicalQuestionIntent,
  validateSimpleQuestion,
} from "../engine/questionLanguage.js";
import { evaluateQuestionInformationGain } from "../engine/questionSelector.js";
import { scoreQuestion } from "../engine/questionScoring.js";
import {
  isCompatibleWithEvidence,
  validateEntityForCategory,
} from "../knowledge/entityValidator.js";
import {
  deduplicateCandidates,
  ExternalKnowledgeRetriever,
  mergeEntityRecords,
} from "../knowledge/externalRetriever.js";
import {
  normalizeAttributeKey,
  normalizeAttributes,
  normalizeKey,
} from "../knowledge/normalizer.js";
import { TRUST_LEVELS } from "../knowledge/schema.js";
import { seedKnowledgeBase } from "../knowledge/seedData.js";
import {
  detectQuestionIssue,
  normalizeEntityKey,
  proposeCandidatesAndQuestions,
  sanitizeText,
} from "./aiClient.js";

function inferAttributeKeyFromText(text) {
  const clean = sanitizeText(text, 200).toLowerCase();
  if (!clean) return null;
  const knownAttrs = getCategoryAttributes("anything");
  for (const attr of knownAttrs) {
    const q = getQuestionDefinition(attr).question.toLowerCase();
    if (q === clean) return attr;
  }
  const canonical = getCanonicalQuestionIntent(clean);
  if (canonical && knownAttrs.includes(canonical)) {
    return canonical;
  }
  return null;
}

function formatArticleLabel(label, category) {
  const clean = sanitizeText(label, 110);
  if (!clean) return "Unknown";
  if (/^(the|a|an)\s+/i.test(clean)) return clean;
  if (category === "objects" || category === "animals") {
    const first = clean[0]?.toLowerCase();
    const article = ["a", "e", "i", "o", "u"].includes(first) ? "An" : "A";
    return `${article} ${clean}`;
  }
  return clean;
}

export class HybridEngine {
  constructor({
    knowledgeBase,
    externalRetriever = new ExternalKnowledgeRetriever(),
    proposeFn = proposeCandidatesAndQuestions,
    callGeminiFn,
    callGroqFn,
  } = {}) {
    this.knowledgeBase = knowledgeBase;
    this.externalRetriever = externalRetriever;
    this.proposeFn = proposeFn;
    this.callGeminiFn = callGeminiFn;
    this.callGroqFn = callGroqFn;

    seedKnowledgeBase(this.knowledgeBase);
    const calHistory =
      this.knowledgeBase?.learning?.getCalibrationHistory?.(500) || [];
    this.calibrator = new ConfidenceCalibrator(calHistory);
  }

  _reconstructGame(session) {
    const category = session.category || "anything";
    const maxQuestions = Number(session.maxQuestions || DEFAULT_MAX_QUESTIONS);
    const engineState = session.engineState || {};
    const discoveredEntities = Array.isArray(engineState.discoveredEntities)
      ? engineState.discoveredEntities
      : [];
    const rejectedRecords = Array.isArray(engineState.rejectedRecords)
      ? engineState.rejectedRecords
      : [];

    const extraDynamicAttrs = [];
    for (const ans of session.answers || []) {
      if (ans.attribute && !extraDynamicAttrs.includes(ans.attribute)) {
        extraDynamicAttrs.push(ans.attribute);
      }
    }

    const attrs = getCategoryAttributes(category, extraDynamicAttrs);
    const game = new Game(this.knowledgeBase, attrs, {
      category,
      maxQuestions,
      includeUnknownHypothesis: true,
      lookaheadDepth: 2,
      calibrator: this.calibrator,
      questionStats:
        this.knowledgeBase?.learning?.getQuestionStatsMap?.() || null,
      guesser: {
        confidenceThreshold: 0.78,
        gapThreshold: 0.22,
        minimumQuestions: 4,
        minimumSupportingClues: 3,
        minimumIndependentClusters: 2,
      },
    });

    const validDiscovered = deduplicateCandidates(discoveredEntities).filter(
      (ent) => validateEntityForCategory(ent, category).valid
    );
    if (validDiscovered.length > 0) {
      game.addExternalCandidates(validDiscovered);
    }

    const answersList = session.answers || [];
    const rejectsByTurn = new Map();
    for (const rej of rejectedRecords) {
      const idx = Number(rej.atQuestion ?? 0);
      if (!rejectsByTurn.has(idx)) rejectsByTurn.set(idx, []);
      rejectsByTurn.get(idx).push(rej);
    }

    if (rejectsByTurn.has(0)) {
      for (const r of rejectsByTurn.get(0)) {
        game.rejectGuess(r.entity || r.label);
      }
    }

    for (let i = 0; i < answersList.length; i++) {
      const item = answersList[i];
      const attr = item.attribute || inferAttributeKeyFromText(item.question) || `q_${i}`;
      game.answer(attr, item.answer, { questionText: item.question });

      if (rejectsByTurn.has(i + 1)) {
        for (const r of rejectsByTurn.get(i + 1)) {
          game.rejectGuess(r.entity || r.label);
        }
      }
    }

    for (const label of session.rejectedGuesses || []) {
      if (!rejectedRecords.some((r) => normalizeKey(r.label) === normalizeKey(label))) {
        game.rejectGuess(label);
      }
    }

    return { game, discoveredEntities: validDiscovered };
  }

  _buildCandidateFromProposal(proposed, category, kbMatches = [], gameCandidates = null) {
    const key = normalizeEntityKey(proposed.label);
    const allMatchSources = [...(kbMatches || [])];
    if (this.knowledgeBase) {
      allMatchSources.push(...this.knowledgeBase.searchAlias(proposed.label, 3, { category }));
    }
    if (gameCandidates) {
      for (const c of gameCandidates.getAll()) {
        allMatchSources.push(c.entity);
      }
    }

    const canonicalMatch = allMatchSources.find(
      (e) =>
        normalizeEntityKey(e.label) === key ||
        (e.aliases || []).some((a) => normalizeEntityKey(a) === key)
    );

    const llmAttrs = normalizeAttributes(proposed.attributes || {});
    const rawCandidate = {
      id: `llm_${key}_${category}`,
      label: sanitizeText(proposed.label, 100),
      aliases: proposed.aliases || [],
      category,
      types: [category],
      attributes: llmAttrs,
      metadata: {
        popularity: 45,
        sourceConfidence: 0.78,
        trustLevel: TRUST_LEVELS.PROVISIONAL,
        summary: sanitizeText(proposed.summary || "", 120),
        wikipediaTitle: sanitizeText(proposed.wikipediaTitle || proposed.label, 120),
        sources: [{ name: "llm_discovery", retrievedAt: new Date().toISOString() }],
      },
    };

    if (canonicalMatch) {
      return mergeEntityRecords(canonicalMatch, rawCandidate);
    }
    return rawCandidate;
  }

  _scoreDynamicQuestionOverActivePool({ game, lq, attrHint, answers, expandedKnown, questionStatsMap }) {
    const entityMap = lq.entityAnswers || {};
    // Focus IG computation over the active plausible pool (top 14 candidates by weight/support)
    // so irrelevant tail items lacking dynamic tags do not zero-out real discriminators.
    const ranked = game.candidates.getRanked(14);
    const activePool = new CandidatePool([], { includeUnknownHypothesis: false });
    activePool.answersHistory = [...game.candidates.answersHistory];
    for (const r of ranked) {
      activePool.candidates.set(r.entity.id, { ...r });
    }
    activePool.normalize();

    const igResult = evaluateQuestionInformationGain(activePool, attrHint, {
      customExtractor: (ent) => {
        const val = ent.attributes?.[attrHint];
        if (typeof val === "boolean") return val;
        const ek = normalizeEntityKey(ent.label);
        if (typeof entityMap[ek] === "boolean") return entityMap[ek];
        for (const alias of ent.aliases || []) {
          const ak = normalizeEntityKey(alias);
          if (typeof entityMap[ak] === "boolean") return entityMap[ak];
        }
        return undefined;
      },
    });

    const scored = scoreQuestion({
      candidatePool: activePool,
      attribute: attrHint,
      informationGain: Math.max(igResult.informationGain, 0.2),
      lookaheadGain: Math.max(igResult.informationGain, 0.2),
      category: game.category,
      recentAttributes: answers.slice(-3).map((a) => a.attribute).filter(Boolean),
      askedAttributes: answers.map((a) => a.attribute).filter(Boolean),
      knownAttributes: expandedKnown,
      questionsAsked: answers.length,
      unknownAnswerStats: game.candidates.getUnknownAnswerStats(),
      clusterUsage: game.candidates.getClusterUsage(),
      questionStats: questionStatsMap,
    });

    const boost = igResult.knownMass >= 0.25 ? 0.14 : 0.05;
    return {
      igResult,
      score: Math.max(scored.score, 0.06) + boost,
      cluster: scored.cluster,
      tier: scored.tier,
    };
  }

  async nextTurn(session) {
    const startMs = Date.now();
    const { game, discoveredEntities } = this._reconstructGame(session);
    const updatedDiscovered = new Map(
      deduplicateCandidates(discoveredEntities).map((e) => [e.id, e])
    );

    const answers = session.answers || [];
    let activeProvider = "local:bayesian-v3";
    let fallbackUsed = false;
    let aiLatMs = 0;
    let discoveryTriggered = false;
    let discoveryAddedCount = 0;
    let providerErrors = [];

    const lastAnswer = answers[answers.length - 1];
    if (lastAnswer?.attribute && this.knowledgeBase?.learning) {
      try {
        this.knowledgeBase.learning.recordQuestionOutcome({
          attribute: lastAnswer.attribute,
          category: game.category,
          answer: lastAnswer.answer,
          informationGain: session.engineState?.lastQuestionInfoGain ?? 0.2,
          hadContradiction: Boolean(
            game.getSelfCorrectionState()?.signals?.includes("all_top_candidates_contradicted")
          ),
        });
      } catch {
        // Non-fatal learning telemetry failure
      }
    }

    let preDecision = game.getGuessDecision();
    let preRanking = game.getQuestionRanking();
    const bestKbGain = preRanking[0]?.informationGain ?? 0;
    const expandedKnown = propagateImplications(game.knownAttributes);

    // Inspect cached buffered LLM questions from earlier batch before calling LLM again (Rule 11)
    const rawBuffered = Array.isArray(session.engineState?.bufferedQuestions)
      ? session.engineState.bufferedQuestions
      : [];
    const usableBuffered = rawBuffered.filter((bq) => {
      if (!bq?.question) return false;
      const simple = validateSimpleQuestion(bq.question, {
        category: game.category,
        autoSimplify: true,
      });
      return (
        simple.valid &&
        !detectQuestionIssue(simple.simplified, answers, expandedKnown, game.category)
      );
    });

    const lastDiscoveryTurn = Number(session.engineState?.lastDiscoveryTurn ?? -99);
    const turnsSinceDiscovery = answers.length - lastDiscoveryTurn;
    const justRejected = game.turnsSinceLastGuess === 0 && game.rejectedHistory.length > 0;
    const signals = preDecision.selfCorrection?.signals || [];
    const poolStarved =
      signals.includes("incomplete_candidate_profiles_dominant") ||
      signals.includes("all_top_candidates_contradicted") ||
      signals.includes("stagnant_probability_distribution") ||
      signals.includes("unproductive_negative_questioning") ||
      game.candidates.size < 6;

    // Smart discovery gating: avoid burning LLM calls every turn when local KB or buffered questions already narrow strongly!
    const needsExternalDiscovery =
      !preDecision.shouldGuess &&
      !preDecision.shouldStopUncertain &&
      typeof this.proposeFn === "function" &&
      (justRejected ||
        (answers.length >= 2 &&
          usableBuffered.length === 0 &&
          (poolStarved ||
            preDecision.unknownProbability > 0.22 ||
            bestKbGain < 0.14 ||
            (answers.length >= 4 && turnsSinceDiscovery >= 3 && bestKbGain < 0.24))));

    let llmQuestions = [];
    let updatedLastDiscoveryTurn = lastDiscoveryTurn;

    if (needsExternalDiscovery) {
      discoveryTriggered = true;
      updatedLastDiscoveryTurn = answers.length;
      const evidenceSummary = buildSessionEvidenceState({
        category: game.category,
        answers,
        knownAttributes: game.knownAttributes,
        rejectedHistory: game.rejectedHistory,
      });

      const discovery = await this.proposeFn(
        {
          category: game.category,
          answers,
          rejectedGuesses: evidenceSummary.rejectedLabels,
          currentLeaders: game
            .getTopCandidates(4)
            .filter((c) => c.supportingClues >= 1)
            .map((c) => ({
              label: c.label,
              probability: Number(c.probability.toFixed(3)),
            })),
          knownAttributes: expandedKnown,
        },
        {
          ...(this.callGeminiFn ? { callGeminiFn: this.callGeminiFn } : {}),
          ...(this.callGroqFn ? { callGroqFn: this.callGroqFn } : {}),
        }
      );

      activeProvider = discovery.provider || activeProvider;
      fallbackUsed = Boolean(discovery.fallbackUsed);
      aiLatMs =
        discovery.provider && discovery.provider !== "local:kb-engine"
          ? Math.max(1, Number(discovery.latencyMs || 1))
          : Number(discovery.latencyMs || 0);
      providerErrors = discovery.providerErrors || discovery.errors || [];

      // Evidence-driven external search queries (never passing eliminated/popular unrelated leader names!)
      const queries = [
        ...(discovery.searchQueries || []),
        ...(discovery.candidates || []).map((c) => c.label),
        ...(discovery.searchQueries?.length === 0 && discovery.candidates?.length === 0
          ? evidenceSummary.fallbackSearchQueries
          : []),
      ].slice(0, 5);

      const externalMatches = await this.externalRetriever.searchAndRetrieve({
        queries,
        category: game.category,
        knowledgeBase: this.knowledgeBase,
        knownAttributes: expandedKnown,
        limit: 8,
      });

      const incomingEntities = [];
      for (const ext of externalMatches) {
        if (
          !game.candidates.isExcluded(ext) &&
          validateEntityForCategory(ext, game.category).valid &&
          isCompatibleWithEvidence(ext, expandedKnown)
        ) {
          incomingEntities.push(ext);
        }
      }
      for (const prop of discovery.candidates || []) {
        const built = this._buildCandidateFromProposal(
          prop,
          game.category,
          externalMatches,
          game.candidates
        );
        if (
          !game.candidates.isExcluded(built) &&
          validateEntityForCategory(built, game.category).valid &&
          isCompatibleWithEvidence(built, expandedKnown)
        ) {
          incomingEntities.push(built);
        }
      }

      const cleanIncoming = deduplicateCandidates(incomingEntities);
      if (cleanIncoming.length > 0) {
        for (const ent of cleanIncoming) {
          updatedDiscovered.set(ent.id, ent);
        }
        discoveryAddedCount = game.addExternalCandidates(cleanIncoming);
        preDecision = game.getGuessDecision();
        preRanking = game.getQuestionRanking();
      }

      llmQuestions = discovery.candidateQuestions || [];
    }

    if (preDecision.shouldGuess && preDecision.candidate) {
      const entity = preDecision.candidate;
      const diag = this._buildDiagnostics({
        game,
        decision: preDecision,
        selectedQuestion: null,
        provider: activeProvider,
        providerErrors,
        latencyMs: Date.now() - startMs,
        aiCallsUsed: session.aiCallsUsed + (aiLatMs > 0 ? 1 : 0),
        discoveryTriggered,
        discoveryAddedCount,
      });
      return {
        type: "guess",
        guess: entity.label,
        articleLabel: formatArticleLabel(entity.label, game.category),
        summary: entity.metadata?.summary || "",
        wikipediaTitle: entity.metadata?.wikipediaTitle || entity.label,
        confidence: Number(preDecision.confidence.toFixed(3)),
        rawConfidence: Number((preDecision.rawPosterior || preDecision.confidence).toFixed(3)),
        independentSupportClusters: preDecision.independentSupportClusters || 0,
        reaction: "eureka",
        provider: activeProvider,
        fallbackUsed,
        latencyMs: Date.now() - startMs,
        didCallAi: aiLatMs > 0,
        engineState: {
          lastDiscoveryTurn: updatedLastDiscoveryTurn,
          bufferedQuestions: usableBuffered.slice(0, 6),
          discoveredEntities: [...updatedDiscovered.values()].slice(-40),
          rejectedRecords: game.rejectedHistory.map((r) => ({
            label: r.label,
            atQuestion: r.atQuestion,
            entity: r.entity,
          })),
        },
        diagnostics: diag,
      };
    }

    // Merge buffered + fresh LLM questions jointly with filtered positive-utility KB questions
    const candidatesScored = [];
    const seenIntents = new Set();
    const questionStatsMap =
      this.knowledgeBase?.learning?.getQuestionStatsMap?.() || null;

    const allDynamicPool = [...llmQuestions, ...usableBuffered];
    const validDynamicScored = [];

    for (let i = 0; i < allDynamicPool.length; i++) {
      const lq = allDynamicPool[i];
      const simpleCheck = validateSimpleQuestion(lq.question, {
        category: game.category,
        autoSimplify: true,
      });
      const qText = simpleCheck.simplified;
      if (
        !simpleCheck.valid ||
        detectQuestionIssue(qText, answers, expandedKnown, game.category)
      ) {
        continue;
      }

      const canonIntent =
        lq.canonicalIntent || getCanonicalQuestionIntent(qText, lq.attributeHint);
      if (seenIntents.has(canonIntent)) continue;
      seenIntents.add(canonIntent);

      const attrHint =
        normalizeAttributeKey(lq.attributeHint) || `dyn_${answers.length}_${i}`;
      if (expandedKnown[attrHint] || isRedundant(attrHint, expandedKnown)) {
        continue;
      }

      const dynEval = this._scoreDynamicQuestionOverActivePool({
        game,
        lq,
        attrHint,
        answers,
        expandedKnown,
        questionStatsMap,
      });

      const entry = {
        source: lq._fromBuffer ? "llm_buffered_v3" : "llm_hybrid_v3",
        canonicalIntent: canonIntent,
        attribute: attrHint,
        question: qText,
        informationGain: dynEval.igResult.informationGain,
        lookaheadGain: dynEval.igResult.informationGain,
        score: dynEval.score * simpleCheck.simplicityScore,
        topic: lq.topic || "trait",
        cluster: dynEval.cluster,
        tier: dynEval.tier,
        entityAnswers: lq.entityAnswers || {},
        _raw: lq,
      };
      validDynamicScored.push(entry);
      candidatesScored.push(entry);
    }

    for (const kbItem of preRanking.slice(0, 8)) {
      // If a static KB question has near-zero gain & dynamic questions are available, skip noise (Rule 8)
      if (kbItem.score <= 0 || (kbItem.informationGain < 0.015 && validDynamicScored.length > 0)) {
        continue;
      }
      const qDef = getQuestionDefinition(kbItem.attribute, game.category);
      if (detectQuestionIssue(qDef.question, answers, expandedKnown, game.category)) continue;
      const canonIntent = getCanonicalQuestionIntent(qDef.question, kbItem.attribute);
      if (seenIntents.has(canonIntent)) continue;
      seenIntents.add(canonIntent);

      candidatesScored.push({
        source: "kb_v3_lookahead",
        canonicalIntent: canonIntent,
        attribute: kbItem.attribute,
        question: qDef.question,
        informationGain: kbItem.informationGain,
        lookaheadGain: kbItem.lookaheadGain ?? kbItem.informationGain,
        score: kbItem.score,
        topic: qDef.topic,
        cluster: kbItem.cluster,
        tier: kbItem.tier,
        entityAnswers: null,
      });
    }

    if (
      preDecision.selfCorrection?.clarificationQuestion &&
      candidatesScored.length > 0 &&
      preDecision.selfCorrection.signals.includes("all_top_candidates_contradicted")
    ) {
      const cq = preDecision.selfCorrection.clarificationQuestion;
      if (!detectQuestionIssue(cq.question, answers, expandedKnown, game.category)) {
        candidatesScored.unshift({
          source: "self_correction_clarifier",
          canonicalIntent: getCanonicalQuestionIntent(cq.question, cq.attribute),
          attribute: cq.attribute,
          question: cq.question,
          informationGain: candidatesScored[0].informationGain,
          lookaheadGain: candidatesScored[0].lookaheadGain,
          score: candidatesScored[0].score * 1.15,
          topic: cq.topic || "clarify",
          cluster: "clarification",
          tier: "broad",
          entityAnswers: null,
        });
      }
    }

    candidatesScored.sort((a, b) => b.score - a.score);
    const chosen = candidatesScored[0] || null;

    // Retain remaining unused dynamic questions for future turns without extra LLM calls
    const nextBufferedQuestions = validDynamicScored
      .filter((entry) => !chosen || entry.canonicalIntent !== chosen.canonicalIntent)
      .slice(0, 6)
      .map((entry) => ({
        question: entry.question,
        canonicalIntent: entry.canonicalIntent,
        attributeHint: entry.attribute,
        topic: entry.topic,
        entityAnswers: entry.entityAnswers || {},
        _fromBuffer: true,
      }));

    if (!chosen || preDecision.shouldStopUncertain || answers.length >= game.maxQuestions) {
      const diag = this._buildDiagnostics({
        game,
        decision: { ...preDecision, shouldStopUncertain: true },
        selectedQuestion: null,
        provider: activeProvider,
        providerErrors,
        latencyMs: Date.now() - startMs,
        aiCallsUsed: session.aiCallsUsed + (aiLatMs > 0 ? 1 : 0),
        discoveryTriggered,
        discoveryAddedCount,
      });
      return {
        type: "uncertain",
        reason: preDecision.reason || "uncertain_insufficient_evidence",
        topCandidate: preDecision.candidate?.label || null,
        confidence: Number((preDecision.confidence || 0).toFixed(3)),
        provider: activeProvider,
        fallbackUsed,
        latencyMs: Date.now() - startMs,
        didCallAi: aiLatMs > 0,
        engineState: {
          lastDiscoveryTurn: updatedLastDiscoveryTurn,
          bufferedQuestions: nextBufferedQuestions,
          discoveredEntities: [...updatedDiscovered.values()].slice(-40),
          rejectedRecords: game.rejectedHistory.map((r) => ({
            label: r.label,
            atQuestion: r.atQuestion,
            entity: r.entity,
          })),
        },
        diagnostics: diag,
      };
    }

    if (chosen.entityAnswers) {
      for (const [id, ent] of updatedDiscovered.entries()) {
        if (typeof ent.attributes?.[chosen.attribute] === "boolean") continue;
        const ek = normalizeEntityKey(ent.label);
        let mappedVal = chosen.entityAnswers[ek];
        if (mappedVal === undefined) {
          for (const alias of ent.aliases || []) {
            const ak = normalizeEntityKey(alias);
            if (typeof chosen.entityAnswers[ak] === "boolean") {
              mappedVal = chosen.entityAnswers[ak];
              break;
            }
          }
        }
        if (typeof mappedVal === "boolean") {
          updatedDiscovered.set(id, {
            ...ent,
            attributes: { ...ent.attributes, [chosen.attribute]: mappedVal },
          });
        }
      }
    }

    const diag = this._buildDiagnostics({
      game,
      decision: preDecision,
      selectedQuestion: chosen,
      provider: activeProvider,
      providerErrors,
      latencyMs: Date.now() - startMs,
      aiCallsUsed: session.aiCallsUsed + (aiLatMs > 0 ? 1 : 0),
      discoveryTriggered,
      discoveryAddedCount,
    });

    return {
      type: "question",
      attribute: chosen.attribute,
      question: chosen.question,
      confidence: Number((preDecision.confidence || 0).toFixed(3)),
      reaction: answers.length > 0 ? "pondering" : "curious",
      provider: activeProvider,
      fallbackUsed,
      latencyMs: Date.now() - startMs,
      didCallAi: aiLatMs > 0,
      engineState: {
        lastDiscoveryTurn: updatedLastDiscoveryTurn,
        lastQuestionInfoGain: Number((chosen.informationGain || 0).toFixed(4)),
        bufferedQuestions: nextBufferedQuestions,
        discoveredEntities: [...updatedDiscovered.values()].slice(-40),
        rejectedRecords: game.rejectedHistory.map((r) => ({
          label: r.label,
          atQuestion: r.atQuestion,
          entity: r.entity,
        })),
      },
      diagnostics: diag,
    };
  }

  _buildDiagnostics({
    game,
    decision,
    selectedQuestion,
    provider,
    providerErrors = [],
    latencyMs,
    aiCallsUsed,
    discoveryTriggered = false,
    discoveryAddedCount = 0,
  }) {
    const state = game.getState();
    const establishedClues = {};
    const uncertainClues = [];
    for (const ans of game.answers) {
      if (ans.answer === "YES" || ans.answer === "NO") {
        establishedClues[ans.attribute] = ans.answer;
      } else {
        uncertainClues.push({ attribute: ans.attribute, answer: ans.answer, question: ans.question });
      }
    }
    return {
      engineVersion: "3.0",
      leadingCandidates: state.candidates,
      unknownEntityProbability: Number((state.unknownProbability || 0).toFixed(3)),
      entropy: Number((state.entropy || 0).toFixed(3)),
      establishedClues,
      uncertainClues,
      rejectedCandidates: state.rejectedHistory,
      selfCorrection: state.selfCorrection || null,
      discovery: {
        triggered: discoveryTriggered,
        addedCount: discoveryAddedCount,
      },
      calibration: this.calibrator.getSummary(),
      selectedQuestion: selectedQuestion
        ? {
            question: selectedQuestion.question,
            attribute: selectedQuestion.attribute,
            source: selectedQuestion.source,
            canonicalIntent: selectedQuestion.canonicalIntent || null,
            cluster: selectedQuestion.cluster || null,
            tier: selectedQuestion.tier || null,
            expectedInformationGain: Number((selectedQuestion.informationGain || 0).toFixed(4)),
            lookaheadGain: Number((selectedQuestion.lookaheadGain || selectedQuestion.informationGain || 0).toFixed(4)),
            score: Number((selectedQuestion.score || 0).toFixed(4)),
          }
        : null,
      guessDecision: {
        allowed: Boolean(decision.shouldGuess),
        reason: decision.reason,
        calibratedConfidence: Number((decision.confidence || 0).toFixed(3)),
        rawPosterior: Number((decision.rawPosterior || 0).toFixed(3)),
        topGap: Number((decision.gap || 0).toFixed(3)),
        independentSupportClusters: decision.independentSupportClusters || 0,
        requiredRecoveryQuestions: decision.requiredRecoveryQuestions || 0,
      },
      provider,
      ...(providerErrors.length > 0 ? { providerErrors } : {}),
      latencyMs,
      aiCallsUsed,
    };
  }

  recordGuessOutcome({ session, guess, predictedConfidence, rawConfidence, independentClues, correct }) {
    if (!this.knowledgeBase?.learning) return;
    try {
      this.knowledgeBase.learning.recordCalibrationOutcome({
        sessionId: session?.sessionId || null,
        category: session?.category || "anything",
        predictedConfidence: Number(predictedConfidence ?? 0.78),
        rawConfidence: Number(rawConfidence ?? predictedConfidence ?? 0.78),
        independentClues: Number(independentClues || 0),
        correct: Boolean(correct),
      });
      this.calibrator.updateFromHistory(
        this.knowledgeBase.learning.getCalibrationHistory(500)
      );
      if (!correct && guess) {
        this.knowledgeBase.learning.recordWrongGuessFailure({
          sessionId: session?.sessionId || null,
          category: session?.category || "anything",
          wrongEntity: guess,
          actualEntity: session?.revealedAnswer || "pending_reveal",
          questionsAtWrong: session?.answers?.length || 0,
          discriminatingTraits: [],
        });
      }
    } catch {
      // Non-fatal learning failure
    }
  }

  async recordRevealedOutcome({ session, revealedAnswer, won = false }) {
    const cleanName = sanitizeText(revealedAnswer || "", 80);
    if (!cleanName) return null;

    const resolved = await this.externalRetriever.resolveCanonicalEntity(
      cleanName,
      session.category,
      this.knowledgeBase
    );

    const history = (session.answers || []).map((a) => ({
      attribute: a.attribute || inferAttributeKeyFromText(a.question),
      question: a.question,
      answer: a.answer,
    }));

    const result = this.knowledgeBase.recordCompletedGame({
      sessionId: session.sessionId,
      category: session.category,
      targetName: cleanName,
      targetEntityId: resolved?.id || null,
      won,
      questionsAsked: session.answers?.length || 0,
      wrongGuesses: session.wrongGuesses || 0,
      history,
    });

    if (this.knowledgeBase?.learning) {
      try {
        const knownMap = {};
        for (const h of history) {
          if (h.attribute) knownMap[h.attribute] = h.answer;
        }
        this.knowledgeBase.learning.recordRegionalOutcome({
          category: session.category,
          knownAttributes: propagateImplications(knownMap),
          actualEntity: cleanName,
          won,
          questionsAsked: session.answers?.length || 0,
        });

        if (!won && Array.isArray(session.rejectedGuesses) && session.rejectedGuesses.length > 0) {
          for (const wrongName of session.rejectedGuesses) {
            this.knowledgeBase.learning.recordWrongGuessFailure({
              sessionId: session.sessionId,
              category: session.category,
              wrongEntity: wrongName,
              actualEntity: cleanName,
              questionsAtWrong: session.answers?.length || 0,
              discriminatingTraits: [],
            });
          }
        }
      } catch {
        // Non-fatal telemetry failure
      }
    }

    return result;
  }
}
