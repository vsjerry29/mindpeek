import { CandidatePool } from "../engine/candidates.js";
import { ConfidenceCalibrator } from "../engine/calibration.js";
import {
  decideReasoningMode,
  evaluateConceptQuestionGain,
  getUnresolvedSemanticDimensions,
} from "../engine/conceptPlanner.js";
import { Game, DEFAULT_MAX_QUESTIONS } from "../engine/game.js";
import {
  getCategoryAttributes,
  getFocusedAttributes,
  getQuestionDefinition,
  isRedundant,
  propagateImplications,
} from "../engine/questionGraph.js";
import { getCanonicalQuestionIntent } from "../engine/questionLanguage.js";
import {
  canonicalizeAttributeKey,
  resolveCanonicalQuestion,
} from "../engine/questionRegistry.js";
import {
  evaluateQuestionQualityGate,
  getGateValidatedStaticAttributes,
} from "../engine/questionQualityGate.js";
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
import { DISTINCTIVE_TRAITS } from "../knowledge/traitEvidence.js";
import {
  getApiUsageStats,
  getProviderHealthStatus,
  normalizeEntityKey,
  proposeCandidatesAndQuestions,
  sanitizeText,
} from "./aiClient.js";

function inferAttributeKeyFromText(text, category = "anything") {
  const clean = sanitizeText(text, 200).toLowerCase();
  if (!clean) return null;
  const resolved = resolveCanonicalQuestion(clean, null, category);
  const knownAttrs = getCategoryAttributes("anything");
  if (resolved?.canonicalId && !resolved.canonicalId.startsWith("dyn_")) {
    return resolved.canonicalId;
  }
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
    knowledgeSync = null,
    externalRetriever = new ExternalKnowledgeRetriever(),
    proposeFn = proposeCandidatesAndQuestions,
    enableWikimediaDiscovery = proposeFn !== null,
    callGeminiFn,
    callGroqFn,
  } = {}) {
    this.knowledgeBase = knowledgeBase;
    this.knowledgeSync = knowledgeSync;
    this.externalRetriever = externalRetriever;
    this.proposeFn = proposeFn;
    this.enableWikimediaDiscovery = enableWikimediaDiscovery;
    this.callGeminiFn = callGeminiFn;
    this.callGroqFn = callGroqFn;

    seedKnowledgeBase(this.knowledgeBase);
    this.refreshCalibrator();
  }

  refreshCalibrator() {
    const calHistory =
      this.knowledgeBase?.learning?.getCalibrationHistory?.(500) || [];
    this.calibrator = new ConfidenceCalibrator(calHistory);
  }

  _reconstructGame(session, options = {}) {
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
      const resolved = resolveCanonicalQuestion(ans.question, ans.attribute, category);
      const attr =
        canonicalizeAttributeKey(ans.attribute) ||
        (resolved?.canonicalId && !resolved.canonicalId.startsWith("dyn_")
          ? resolved.canonicalId
          : null);
      if (attr && !extraDynamicAttrs.includes(attr)) {
        extraDynamicAttrs.push(attr);
      }
    }

    const attrs = getCategoryAttributes(category, extraDynamicAttrs);
    const game = new Game(this.knowledgeBase, attrs, {
      category,
      maxQuestions,
      includeUnknownHypothesis: true,
      lookaheadDepth: 2,
      calibrator: this.calibrator,
      questionMarginals:
        options.questionMarginals ||
        this.knowledgeBase?.getQuestionMarginals?.(category) ||
        null,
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
        game.rejectGuess(r.entity || r.label, { deferCandidateUpdate: true });
      }
    }

    for (let i = 0; i < answersList.length; i++) {
      const item = answersList[i];
      const resolved = resolveCanonicalQuestion(item.question, item.attribute, category);
      const canonicalFromText =
        resolved?.canonicalId && !resolved.canonicalId.startsWith("dyn_")
          ? resolved.canonicalId
          : null;
      const attr =
        resolved.canonicalId === "anime_character"
          ? resolved.attributeKey
          : canonicalizeAttributeKey(item.attribute) || canonicalFromText ||
            inferAttributeKeyFromText(item.question, category) || `q_${i}`;
      game.answer(attr, item.answer, {
        questionText: item.question,
        questionId: item.questionId || null,
        canonicalIntent: item.canonicalIntent || resolved?.canonicalId || attr,
        deferCandidateUpdate: true,
      });

      if (rejectsByTurn.has(i + 1)) {
        for (const r of rejectsByTurn.get(i + 1)) {
          game.rejectGuess(r.entity || r.label, { deferCandidateUpdate: true });
        }
      }
    }

    for (const label of session.rejectedGuesses || []) {
      if (!rejectedRecords.some((r) => normalizeKey(r.label) === normalizeKey(label))) {
        game.rejectGuess(label, { deferCandidateUpdate: true });
      }
    }

    if (answersList.length || game.rejectedHistory.length) game.finishEvidenceReplay();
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

  _normalizeEntityAnswersMap(entityAnswers) {
    if (!entityAnswers) return {};
    if (Array.isArray(entityAnswers)) {
      const out = {};
      for (const item of entityAnswers) {
        if (!item?.label) continue;
        const val =
          typeof item.value === "boolean"
            ? item.value
            : String(item.value).toLowerCase() === "true";
        out[normalizeEntityKey(item.label)] = val;
      }
      return out;
    }
    const out = {};
    for (const [k, v] of Object.entries(entityAnswers)) {
      if (typeof v === "boolean") out[normalizeEntityKey(k)] = v;
      else if (v === "true" || v === "false") out[normalizeEntityKey(k)] = v === "true";
    }
    return out;
  }

  _scoreDynamicQuestionOverActivePool({
    game,
    lq,
    attrHint,
    answers,
    expandedKnown,
    conceptState,
    reasoningMode,
    justRejected = false,
    questionStatsMap,
  }) {
    const entityMap = this._normalizeEntityAnswersMap(lq.entityAnswers);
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

    const conceptGain = evaluateConceptQuestionGain(attrHint, conceptState, game.category);
    const hasTrueEntitySplit =
      igResult.informationGain >= 0.14 && igResult.knownMass >= 0.25;
    const blendedGain = hasTrueEntitySplit
      ? Math.max(igResult.informationGain, conceptGain * 0.7)
      : reasoningMode === "concept"
        ? Math.max(conceptGain, igResult.informationGain * 0.7)
        : igResult.informationGain * 0.8 + conceptGain * 0.2;

    const scored = scoreQuestion({
      candidatePool: activePool,
      attribute: attrHint,
      informationGain: blendedGain,
      lookaheadGain: blendedGain,
      conceptGain,
      reasoningMode: hasTrueEntitySplit || justRejected ? "entity" : reasoningMode,
      category: game.category,
      recentAttributes: answers.slice(-3).map((a) => a.attribute).filter(Boolean),
      askedAttributes: answers.map((a) => a.attribute).filter(Boolean),
      knownAttributes: expandedKnown,
      questionsAsked: answers.length,
      unknownAnswerStats: game.candidates.getUnknownAnswerStats(),
      clusterUsage: game.candidates.getClusterUsage(),
      questionStats: questionStatsMap,
    });

    const honestScore = hasTrueEntitySplit
      ? Math.max(scored.score, igResult.informationGain * 0.92) * 1.02
      : Math.max(scored.score, conceptGain * 0.7) * 0.88;
    return {
      igResult,
      conceptGain,
      entityMap,
      score: honestScore,
      cluster: scored.cluster,
      tier: scored.tier,
    };
  }

  async _executeDiscoveryCycle({
    game,
    answers,
    semanticState,
    conceptState,
    modeInfo,
    signals,
    updatedDiscovered,
    stagnationPivot = false,
    queriedFallbackQueries = [],
    useAi = true,
  }) {
    const expandedKnown = semanticState.expandedKnown;
    const hasInjectedAi =
      this.proposeFn !== proposeCandidatesAndQuestions ||
      Boolean(this.callGeminiFn) ||
      Boolean(this.callGroqFn);
    const aiHealth = hasInjectedAi ? null : getProviderHealthStatus();
    const anyAiReady =
      hasInjectedAi || Boolean(aiHealth?.gemini?.ready || aiHealth?.groq?.ready);

    let discovery;
    if (useAi && typeof this.proposeFn === "function" && anyAiReady) {
      discovery = await this.proposeFn(
        {
          category: game.category,
          answers,
          rejectedGuesses: semanticState.rejectedLabels,
          currentLeaders: game
            .getTopCandidates(4)
            .filter((c) => c.supportingClues >= 1)
            .map((c) => ({
              label: c.label,
              probability: Number(c.probability.toFixed(3)),
            })),
          knownAttributes: expandedKnown,
          unresolvedDimensions: semanticState.unresolvedDimensions,
          conceptHypotheses: (conceptState?.plausibleConcepts || []).slice(0, 5).map((c) => ({
            id: c.id,
            label: c.label,
            probability: c.probability,
          })),
          reasoningMode: stagnationPivot ? "concept_recovery_pivot" : modeInfo.mode,
          stagnationSignals: signals,
        },
        {
          ...(this.callGeminiFn ? { callGeminiFn: this.callGeminiFn } : {}),
          ...(this.callGroqFn ? { callGroqFn: this.callGroqFn } : {}),
        }
      );
    } else {
      const anyConfigured = useAi && Boolean(
        aiHealth?.gemini?.configured || aiHealth?.groq?.configured
      );
      discovery = {
        searchQueries: [],
        candidates: [],
        candidateQuestions: [],
        provider: "local:kb-engine",
        fallbackUsed: true,
        rateLimited: anyConfigured,
        providerErrors: anyConfigured
          ? ["All AI providers in temporary cooldown; using deterministic & Wikimedia fallback"]
          : [],
        latencyMs: 0,
      };
    }

    const prevQueriedSet = new Set(
      (queriedFallbackQueries || []).map((q) => String(q).toLowerCase())
    );
    const unseenFallbackQueries = (semanticState.fallbackSearchQueries || []).filter(
      (q) => q && !prevQueriedSet.has(String(q).toLowerCase())
    );

    const descriptiveQueries = this.enableWikimediaDiscovery ? unseenFallbackQueries.slice(0, 2) : [];
    const queries = [...new Set([
      ...descriptiveQueries,
      ...(discovery.searchQueries || []),
      ...(discovery.candidates || []).map((c) => c.label),
    ])]
      .filter(Boolean)
      .slice(0, 5);

    const externalMatches = await this.externalRetriever.searchAndRetrieve({
      queries,
      descriptiveQueries,
      category: game.category,
      knowledgeBase: this.knowledgeBase,
      knownAttributes: expandedKnown,
      limit: 8,
    });
    if (!this.externalRetriever.isCoolingDown?.()) {
      for (const query of descriptiveQueries) prevQueriedSet.add(query.toLowerCase());
    }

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

    let cleanIncoming = deduplicateCandidates(incomingEntities);
    let addedCount = 0;
    if (cleanIncoming.length > 0 && typeof this.externalRetriever.enrichSparseCandidates === "function") {
      const enriched = await this.externalRetriever
        .enrichSparseCandidates(cleanIncoming, {
          category: game.category,
          knowledgeBase: this.knowledgeBase,
          maxToEnrich: 2,
        })
        .catch(() => []);
      if (enriched.length > 0) {
        cleanIncoming = deduplicateCandidates([...cleanIncoming, ...enriched]).filter((ent) =>
          isCompatibleWithEvidence(ent, expandedKnown)
        );
      }
    }
    if (cleanIncoming.length > 0) {
      for (const ent of cleanIncoming) {
        updatedDiscovered.set(ent.id, ent);
      }
      addedCount = game.addExternalCandidates(cleanIncoming);
    }

    if (this.knowledgeSync?.enabled && (cleanIncoming.length > 0 || !discovery.cacheHit)) {
      await this.knowledgeSync
        .pushDiscoveredKnowledge({
          entities: cleanIncoming,
          includeDiscoveryCache: Boolean(discovery.provider && discovery.provider !== "local:kb-engine" && !discovery.cacheHit),
          includeProviderCooldowns: Boolean(discovery.fallbackUsed),
        })
        .catch(() => {});
    }

    return {
      discovery,
      addedCount,
      updatedQueriedFallback: [...prevQueriedSet].slice(-12),
    };
  }

  _collectQuestionCandidates({
    game,
    answers,
    questionHistory = [],
    semanticState,
    conceptState,
    modeInfo,
    preRanking,
    preDecision,
    allDynamicPool,
    questionStatsMap,
    allowZeroEntityConceptSweep = false,
  }) {
    const expandedKnown = semanticState.expandedKnown;
    const candidatesScored = [];
    const validDynamicScored = [];
    const seenIntents = new Set();

    const justRejected = game.turnsSinceLastGuess === 0 && game.rejectedHistory.length > 0;
    for (let i = 0; i < allDynamicPool.length; i++) {
      const lq = allDynamicPool[i];
      if (!lq?.question) continue;
      const resolvedHint = lq.attributeHint
        ? canonicalizeAttributeKey(lq.attributeHint) || normalizeAttributeKey(lq.attributeHint)
        : null;
      const candidateHint = resolvedHint || `dyn_${answers.length}_${i}`;
      const resolvedQuestion = resolveCanonicalQuestion(lq.question, candidateHint, game.category);
      const attrHint = resolvedQuestion.canonicalId === "anime_character" ? resolvedQuestion.attributeKey : candidateHint;
      if (expandedKnown[attrHint] || isRedundant(attrHint, expandedKnown)) {
        continue;
      }

      const dynEval = this._scoreDynamicQuestionOverActivePool({
        game,
        lq,
        attrHint,
        answers,
        expandedKnown,
        conceptState,
        reasoningMode: modeInfo.mode,
        justRejected,
        questionStatsMap,
      });

      const gate = evaluateQuestionQualityGate({
        question: lq.question,
        attribute: attrHint,
        category: game.category,
        answers,
        questionHistory,
        knownAttributes: expandedKnown,
        conceptGain: dynEval.conceptGain,
        entityGain: dynEval.igResult.informationGain,
        enforceContinentHierarchy: true,
        autoSimplify: true,
      });
      if (!gate.valid || seenIntents.has(gate.canonicalIntent)) continue;
      seenIntents.add(gate.canonicalIntent);

      const entry = {
        source: lq._fromBuffer ? "llm_buffered_v3" : "llm_hybrid_v3",
        canonicalIntent: gate.canonicalIntent,
        attribute: attrHint,
        question: gate.question,
        informationGain: dynEval.igResult.informationGain,
        conceptGain: dynEval.conceptGain,
        lookaheadGain: dynEval.igResult.informationGain,
        score: dynEval.score * gate.simplicityScore,
        topic: lq.topic || "trait",
        cluster: dynEval.cluster,
        tier: dynEval.tier,
        entityAnswers: dynEval.entityMap,
        _raw: lq,
      };
      validDynamicScored.push(entry);
      candidatesScored.push(entry);
    }

    const focusedAttrs = new Set(getFocusedAttributes(game.category, expandedKnown));
    const rankedAttrs = new Set();
    for (const kbItem of preRanking) {
      const focused = focusedAttrs.has(kbItem.attribute);
      const shortlistSplit = answers.length >= 5 && kbItem.pairSplit > 0 &&
        kbItem.disagreement >= 0.40 && kbItem.relevance >= 0.35;
      if (!focused && !shortlistSplit && rankedAttrs.size >= 12) continue;
      const conceptGain = evaluateConceptQuestionGain(
        kbItem.attribute,
        conceptState,
        game.category
      );
      if (
        !focused && !shortlistSplit && !allowZeroEntityConceptSweep &&
        kbItem.score <= 0 &&
        conceptGain < 0.08
      ) {
        continue;
      }
      const qDef = getQuestionDefinition(kbItem.attribute, game.category);
      const gate = evaluateQuestionQualityGate({
        question: qDef.question,
        attribute: kbItem.attribute,
        category: game.category,
        answers,
        questionHistory,
        knownAttributes: expandedKnown,
        conceptGain,
        entityGain: kbItem.informationGain,
        requireMeaningfulGain: !focused && !shortlistSplit && !allowZeroEntityConceptSweep &&
          kbItem.informationGain < 0.015 && conceptGain < 0.08,
        enforceContinentHierarchy: true,
        autoSimplify: true,
      });
      if (!gate.valid || seenIntents.has(gate.canonicalIntent)) continue;
      seenIntents.add(gate.canonicalIntent);
      rankedAttrs.add(kbItem.attribute);

      candidatesScored.push({
        source: "kb_v3_lookahead",
        canonicalIntent: gate.canonicalIntent,
        attribute: kbItem.attribute,
        question: gate.question,
        informationGain: kbItem.informationGain,
        conceptGain,
        lookaheadGain: kbItem.lookaheadGain ?? kbItem.informationGain,
        score: Math.max(
          focused ? 0.24 : 0,
          shortlistSplit ? kbItem.score + 0.10 * kbItem.disagreement * kbItem.answerability : 0,
          modeInfo.mode === "concept" && conceptGain > 0.12 && kbItem.informationGain < 0.05
            ? Math.max(kbItem.score, conceptGain * 0.85)
            : kbItem.score
        ),
        topic: qDef.topic,
        cluster: kbItem.cluster,
        tier: kbItem.tier,
        entityAnswers: null,
      });
    }

    // Concept-space fallback sweep across unresolved semantic dimensions when sparse/skewed DB lacks coverage
    const hasStrongDynamicSplit = validDynamicScored.some((d) => d.informationGain >= 0.08);
    if (
      allowZeroEntityConceptSweep ||
      candidatesScored.length === 0 ||
      (modeInfo.mode === "concept" && !justRejected && !hasStrongDynamicSplit)
    ) {
      const { unresolved } = getUnresolvedSemanticDimensions(game.category, expandedKnown);
      const pendingAttrs = new Set();
      for (const dimInfo of unresolved) {
        for (const p of dimInfo.pendingPredicates || []) pendingAttrs.add(p);
      }
      for (const attr of getGateValidatedStaticAttributes({
        attributes: game.attributes,
        knownAttributes: expandedKnown,
        category: game.category,
        answers,
        getQuestionTextFn: (a, cat) => getQuestionDefinition(a, cat).question,
      })) {
        if (pendingAttrs.has(attr) || allowZeroEntityConceptSweep) {
          pendingAttrs.add(attr);
        }
      }

      for (const attr of pendingAttrs) {
        const qDef = getQuestionDefinition(attr, game.category);
        const conceptGain = evaluateConceptQuestionGain(attr, conceptState, game.category);
        const gate = evaluateQuestionQualityGate({
          question: qDef.question,
          attribute: attr,
          category: game.category,
          answers,
          questionHistory,
          knownAttributes: expandedKnown,
          conceptGain,
          entityGain: 0,
          enforceContinentHierarchy: true,
          autoSimplify: true,
        });
        if (!gate.valid || seenIntents.has(gate.canonicalIntent)) continue;
        seenIntents.add(gate.canonicalIntent);

        const isUnresolvedDim = unresolved.some((u) => (u.pendingPredicates || []).includes(attr));
        if (!allowZeroEntityConceptSweep && !isUnresolvedDim && conceptGain < 0.08) continue;

        const fallbackScored = scoreQuestion({
          candidatePool: game.candidates,
          attribute: attr,
          informationGain: Math.max(conceptGain, isUnresolvedDim ? 0.22 : 0.08),
          lookaheadGain: Math.max(conceptGain, isUnresolvedDim ? 0.22 : 0.08),
          conceptGain,
          reasoningMode: "concept",
          category: game.category,
          recentAttributes: answers.slice(-3).map((a) => a.attribute).filter(Boolean),
          askedAttributes: answers.map((a) => a.attribute).filter(Boolean),
          knownAttributes: expandedKnown,
          questionsAsked: answers.length,
          unknownAnswerStats: game.candidates.getUnknownAnswerStats(),
          clusterUsage: game.candidates.getClusterUsage(),
          questionStats: questionStatsMap,
        });

        candidatesScored.push({
          source: "concept_dimension_v4",
          canonicalIntent: gate.canonicalIntent,
          attribute: attr,
          question: gate.question,
          informationGain: Math.max(conceptGain * 0.5, 0.05),
          conceptGain,
          lookaheadGain: conceptGain,
          score: Math.max(fallbackScored.score, conceptGain * 0.75 + (isUnresolvedDim ? 0.18 : 0.04)),
          topic: qDef.topic,
          cluster: fallbackScored.cluster,
          tier: fallbackScored.tier,
          fromConceptDimension: isUnresolvedDim,
          entityAnswers: null,
        });
      }
    }

    if (
      preDecision.selfCorrection?.clarificationQuestion &&
      candidatesScored.length > 0 &&
      preDecision.selfCorrection.signals.includes("all_top_candidates_contradicted")
    ) {
      const cq = preDecision.selfCorrection.clarificationQuestion;
      const gate = evaluateQuestionQualityGate({
        question: cq.question,
        attribute: cq.attribute,
        category: game.category,
        answers,
        questionHistory,
        knownAttributes: expandedKnown,
        conceptGain: 0.25,
        enforceContinentHierarchy: true,
        autoSimplify: true,
      });
      if (gate.valid && !seenIntents.has(gate.canonicalIntent)) {
        candidatesScored.unshift({
          source: "self_correction_clarifier",
          canonicalIntent: gate.canonicalIntent,
          attribute: cq.attribute,
          question: gate.question,
          informationGain: candidatesScored[0].informationGain,
          conceptGain: 0.25,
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
    return { candidatesScored, validDynamicScored };
  }

  async nextTurn(session) {
    const startMs = Date.now();
    const category = session.category || "anything";
    const questionHistory = Array.isArray(session.questionHistory)
      ? session.questionHistory
      : [];

    let questionMarginals = null;
    if (this.knowledgeSync?.enabled) {
      const positiveAttrs = [];
      const negativeAttrs = [];
      const rawKnown = {};
      for (const ans of session.answers || []) {
        const resolved = resolveCanonicalQuestion(ans.question, ans.attribute, category);
        const key = resolved.attributeKey;
        if (!key) continue;
        if (ans.answer === "YES" || ans.answer === "PROBABLY_YES" || ans.answer === "NO" || ans.answer === "PROBABLY_NO") {
          rawKnown[key] = ans.answer;
        }
      }
      const implied = propagateImplications(rawKnown);
      const retrievalKeys = [...new Set([
        ...Object.keys(rawKnown).reverse(),
        ...Object.keys(implied),
      ])];
      for (const k of retrievalKeys) {
        const v = implied[k];
        if (v === "YES" || v === "PROBABLY_YES") positiveAttrs.push(k);
        else if (v === "NO" || v === "PROBABLY_NO") negativeAttrs.push(k);
      }
      const excludeIds = (session.engineState?.rejectedRecords || [])
        .map((r) => r?.id || r?.entity?.id)
        .filter(Boolean);
      [, questionMarginals] = await Promise.all([
        this.knowledgeSync.fetchCandidatesForTurn({
          category,
          positiveAttrs,
          negativeAttrs,
          excludeIds,
          limit: 220,
        }).catch(() => []),
        this.knowledgeSync.fetchQuestionMarginals(category).catch(() => null),
      ]);
    }

    const { game, discoveredEntities } = this._reconstructGame(session, {
      questionMarginals,
    });
    const updatedDiscovered = new Map(
      deduplicateCandidates(discoveredEntities).map((e) => [e.id, e])
    );

    const answers = session.answers || [];
    let activeProvider = "local:bayesian-v5";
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

    let preRanking = game.getQuestionRanking();
    let preDecision = game.getGuessDecision(preRanking);
    let semanticState = game.getSemanticState();
    let conceptState = semanticState.conceptualHypotheses;
    let bestKbGain = preRanking[0]?.informationGain ?? 0;
    let expandedKnown = semanticState.expandedKnown;
    let modeInfo = decideReasoningMode({
      category: game.category,
      knownAttributes: expandedKnown,
      conceptState,
      candidatePool: game.candidates,
      preDecision,
      bestEntityGain: bestKbGain,
    });
    let stagnationRecoveries = Number(session.engineState?.stagnationRecoveries || 0);
    let queriedFallbackQueries = Array.isArray(session.engineState?.queriedFallbackQueries)
      ? session.engineState.queriedFallbackQueries
      : [];

    // Filter cached buffered LLM questions through unified quality gate
    const rawBuffered = Array.isArray(session.engineState?.bufferedQuestions)
      ? session.engineState.bufferedQuestions
      : [];
    const usableBuffered = rawBuffered.filter((bq) => {
      if (!bq?.question) return false;
      const gate = evaluateQuestionQualityGate({
        question: bq.question,
        attribute: bq.attributeHint,
        category: game.category,
        answers,
        questionHistory,
        knownAttributes: expandedKnown,
        enforceContinentHierarchy: true,
        autoSimplify: true,
      });
      return gate.valid;
    });

    const questionStatsMap =
      this.knowledgeBase?.learning?.getQuestionStatsMap?.() || null;

    // Evaluate deterministic + buffered options BEFORE paying for any AI request
    const preCollect = this._collectQuestionCandidates({
      game,
      answers,
      questionHistory,
      semanticState,
      conceptState,
      modeInfo,
      preRanking,
      preDecision,
      allDynamicPool: [...usableBuffered],
      questionStatsMap,
      allowZeroEntityConceptSweep: false,
    });
    const topDeterministic = preCollect.candidatesScored[0] || null;
    const hasStrongBufferedSplit = preCollect.validDynamicScored.some(
      (d) => d.informationGain >= 0.1 || d.conceptGain >= 0.14
    );
    const kbCategoryCount =
      this.knowledgeBase?.getEntityCount?.(game.category === "anything" ? null : game.category) || 0;
    const richKbActive = kbCategoryCount >= 40;
    const adequateKbActive = kbCategoryCount >= 8;
    const hasStrongDeterministicSplit = Boolean(
      topDeterministic &&
        (topDeterministic.informationGain >= (richKbActive ? 0.08 : 0.06) ||
          (topDeterministic.conceptGain || 0) >= 0.14) &&
        preDecision.unknownProbability <= (richKbActive ? 0.42 : adequateKbActive ? 0.42 : 0.28) &&
        (modeInfo.credibleCount ?? 0) >= 2
    );

    const lastDiscoveryTurn = Number(session.engineState?.lastDiscoveryTurn ?? -99);
    const turnsSinceDiscovery = answers.length - lastDiscoveryTurn;
    const justRejected = game.turnsSinceLastGuess === 0 && game.rejectedHistory.length > 0;
    const signals = preDecision.selfCorrection?.signals || [];
    const poolStarved =
      signals.includes("all_top_candidates_contradicted") ||
      signals.includes("stagnant_probability_distribution") ||
      (!adequateKbActive &&
        (signals.includes("unresolved_concept_or_static_exhausted") ||
          signals.includes("incomplete_candidate_profiles_dominant") ||
          signals.includes("unproductive_negative_questioning") ||
          signals.includes("candidate_pool_medium_skew"))) ||
      game.candidates.size < (richKbActive ? 4 : 6);

    const strongBackupAfterReject =
      justRejected &&
      (game.candidates.getRanked(1)[0]?.probability || 0) >= 0.45 &&
      (topDeterministic?.informationGain || 0) >= 0.08;

    const topCandidateProb = game.candidates.getRanked(1)[0]?.probability || 0;
    const deterministicSufficientNow =
      (!justRejected || strongBackupAfterReject) &&
      !preDecision.shouldStopUncertain &&
      topDeterministic !== null &&
      (hasStrongBufferedSplit ||
        answers.length < 3 ||
        (game.candidates.size >= 3 && topCandidateProb >= 0.5 && preDecision.unknownProbability <= 0.42) ||
        (game.candidates.size >= 4 &&
          (topDeterministic.informationGain >= (adequateKbActive ? 0.05 : 0.08) ||
            (topDeterministic.conceptGain || 0) >= 0.14) &&
          !poolStarved) ||
        hasStrongDeterministicSplit);

    const needsExternalDiscovery =
      !preDecision.shouldGuess &&
      !deterministicSufficientNow &&
      typeof this.proposeFn === "function" &&
      answers.length < game.maxQuestions &&
      ((justRejected && !strongBackupAfterReject) ||
        (preDecision.shouldStopUncertain && stagnationRecoveries < 3) ||
        !topDeterministic ||
        (answers.length >= (richKbActive ? 4 : 3) &&
          usableBuffered.length === 0 &&
          turnsSinceDiscovery >= (richKbActive ? 4 : 3) &&
          (poolStarved ||
            preDecision.unknownProbability > (richKbActive ? 0.42 : 0.25) ||
            bestKbGain < (richKbActive ? 0.08 : 0.15) ||
            (modeInfo.mode === "concept" && bestKbGain < (richKbActive ? 0.08 : 0.16)))));
    const hasFreshSearch = this.enableWikimediaDiscovery && !this.externalRetriever.isCoolingDown?.() &&
      semanticState.fallbackSearchQueries
      .some((query) => !queriedFallbackQueries.includes(query.toLowerCase()));
    const distinctiveTraits = DISTINCTIVE_TRAITS[category] || {};
    const newDistinctiveClue = answers.slice(-3).some(({ attribute, answer }) =>
      answer === "YES" && Object.hasOwn(distinctiveTraits, attribute)
    );
    const needsWikimediaSearch =
      hasFreshSearch && !preDecision.shouldGuess && answers.length >= 4 &&
      turnsSinceDiscovery >= 4 && answers.length < game.maxQuestions &&
      (newDistinctiveClue || poolStarved || preDecision.shouldStopUncertain ||
        (bestKbGain < 0.12 && preDecision.unknownProbability > 0.2) ||
        (answers.length >= 10 && preDecision.independentSupportClusters < 3));

    let llmQuestions = [];
    let updatedLastDiscoveryTurn = lastDiscoveryTurn;

    if (needsExternalDiscovery || needsWikimediaSearch) {
      discoveryTriggered = true;
      updatedLastDiscoveryTurn = answers.length;
      const { discovery, addedCount, updatedQueriedFallback } =
        await this._executeDiscoveryCycle({
          game,
          answers,
          semanticState,
          conceptState,
          modeInfo,
          signals,
          updatedDiscovered,
          stagnationPivot: preDecision.shouldStopUncertain,
          queriedFallbackQueries,
          useAi: needsExternalDiscovery,
        });

      queriedFallbackQueries = updatedQueriedFallback;
      activeProvider = discovery.provider || activeProvider;
      fallbackUsed = Boolean(discovery.fallbackUsed);
      const isLiveAiCall =
        Boolean(discovery.provider) &&
        discovery.provider !== "local:kb-engine" &&
        !discovery.cacheHit &&
        !String(discovery.provider).startsWith("cache:");
      aiLatMs = isLiveAiCall ? Math.max(1, Number(discovery.latencyMs || 1)) : 0;
      providerErrors = discovery.providerErrors || discovery.errors || [];
      discoveryAddedCount = addedCount;
      llmQuestions = discovery.candidateQuestions || [];

      if (addedCount > 0) {
        preRanking = game.getQuestionRanking();
        preDecision = game.getGuessDecision(preRanking);
        semanticState = game.getSemanticState();
        conceptState = semanticState.conceptualHypotheses;
        expandedKnown = semanticState.expandedKnown;
        bestKbGain = preRanking[0]?.informationGain ?? 0;
        modeInfo = decideReasoningMode({
          category: game.category,
          knownAttributes: expandedKnown,
          conceptState,
          candidatePool: game.candidates,
          preDecision,
          bestEntityGain: bestKbGain,
        });
      }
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
        semanticState,
        conceptState,
        modeInfo,
        stagnationRecoveries,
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
          stagnationRecoveries,
          queriedFallbackQueries,
          reasoningMode: modeInfo.mode,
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

    let { candidatesScored, validDynamicScored } = discoveryTriggered
      ? this._collectQuestionCandidates({
          game,
          answers,
          questionHistory,
          semanticState,
          conceptState,
          modeInfo,
          preRanking,
          preDecision,
          allDynamicPool: [...llmQuestions, ...usableBuffered],
          questionStatsMap,
          allowZeroEntityConceptSweep: false,
        })
      : preCollect;

    // Bounded Stagnation Recovery before ever stopping early as uncertain
    if (
      answers.length < game.maxQuestions &&
      (candidatesScored.length === 0 || preDecision.shouldStopUncertain)
    ) {
      if (!discoveryTriggered && stagnationRecoveries < 3 &&
          (hasFreshSearch || typeof this.proposeFn === "function")) {
        discoveryTriggered = true;
        updatedLastDiscoveryTurn = answers.length;
        const { discovery, addedCount, updatedQueriedFallback } =
          await this._executeDiscoveryCycle({
            game,
            answers,
            semanticState,
            conceptState,
            modeInfo: { ...modeInfo, mode: "concept" },
            signals: [...signals, "stagnation_recovery_pivot"],
            updatedDiscovered,
            stagnationPivot: true,
            queriedFallbackQueries,
            useAi: !hasFreshSearch || typeof this.proposeFn === "function",
          });
        queriedFallbackQueries = updatedQueriedFallback;
        activeProvider = discovery.provider || activeProvider;
        fallbackUsed = fallbackUsed || Boolean(discovery.fallbackUsed);
        const isLiveAiCall =
          Boolean(discovery.provider) &&
          discovery.provider !== "local:kb-engine" &&
          !discovery.cacheHit &&
          !String(discovery.provider).startsWith("cache:");
        if (isLiveAiCall || !discovery.rateLimited) {
          stagnationRecoveries += 1;
        }
        aiLatMs = Math.max(
          aiLatMs,
          isLiveAiCall ? Math.max(1, Number(discovery.latencyMs || 1)) : 0
        );
        providerErrors = [...providerErrors, ...(discovery.providerErrors || discovery.errors || [])];
        discoveryAddedCount += addedCount;
        llmQuestions = [...llmQuestions, ...(discovery.candidateQuestions || [])];
        semanticState = game.getSemanticState();
        conceptState = semanticState.conceptualHypotheses;
        preRanking = game.getQuestionRanking();
      } else if (candidatesScored.length === 0) {
        stagnationRecoveries += 1;
      }

      const recovered = this._collectQuestionCandidates({
        game,
        answers,
        questionHistory,
        semanticState,
        conceptState,
        modeInfo: { ...modeInfo, mode: "concept" },
        preRanking,
        preDecision,
        allDynamicPool: [...llmQuestions, ...usableBuffered],
        questionStatsMap,
        allowZeroEntityConceptSweep: true,
      });
      candidatesScored = recovered.candidatesScored;
      validDynamicScored = recovered.validDynamicScored;
    }

    let chosen = candidatesScored[0] || null;
    const hardStopReached =
      answers.length >= game.maxQuestions ||
      preDecision.reason === "safety_limit_uncertain";

    // When zero gate-validated questions remain before maxQuestions, re-evaluate guesser with questionsRemaining=0
    // so well-supported unrejected leaders aren't abandoned without testing!
    if (!chosen && !hardStopReached && game.candidates.size > 0) {
      const exhaustedDecision = game.guesser.evaluate({
        candidatePool: game.candidates,
        questionsAsked: answers.length,
        questionsRemaining: 0,
        maxQuestions: game.maxQuestions,
        turnsSinceLastGuess: game.turnsSinceLastGuess,
        rejectedHistory: game.rejectedHistory,
        answersAfterLastReject: game.answersAfterLastReject,
        selfCorrection: preDecision.selfCorrection,
        informationGain: 0,
        lookaheadGain: 0,
      });
      if (exhaustedDecision.shouldGuess && exhaustedDecision.candidate) {
        const entity = exhaustedDecision.candidate;
        const diag = this._buildDiagnostics({
          game,
          decision: exhaustedDecision,
          selectedQuestion: null,
          provider: activeProvider,
          providerErrors,
          latencyMs: Date.now() - startMs,
          aiCallsUsed: session.aiCallsUsed + (aiLatMs > 0 ? 1 : 0),
          discoveryTriggered,
          discoveryAddedCount,
          semanticState,
          conceptState,
          modeInfo,
          stagnationRecoveries,
        });
        return {
          type: "guess",
          guess: entity.label,
          articleLabel: formatArticleLabel(entity.label, game.category),
          summary: entity.metadata?.summary || "",
          wikipediaTitle: entity.metadata?.wikipediaTitle || entity.label,
          confidence: Number(exhaustedDecision.confidence.toFixed(3)),
          rawConfidence: Number((exhaustedDecision.rawPosterior || exhaustedDecision.confidence).toFixed(3)),
          independentSupportClusters: exhaustedDecision.independentSupportClusters || 0,
          reaction: "eureka",
          provider: activeProvider,
          fallbackUsed,
          latencyMs: Date.now() - startMs,
          didCallAi: aiLatMs > 0,
          engineState: {
            lastDiscoveryTurn: updatedLastDiscoveryTurn,
            stagnationRecoveries,
            queriedFallbackQueries,
            reasoningMode: modeInfo.mode,
            bufferedQuestions: [],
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
      preDecision = exhaustedDecision;
    }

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

    // Rate limits or mid-game uncertainty must never terminate prematurely while a valid quality-gated question remains!
    if (!chosen || hardStopReached) {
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
        semanticState,
        conceptState,
        modeInfo,
        stagnationRecoveries,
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
          stagnationRecoveries,
          queriedFallbackQueries,
          reasoningMode: modeInfo.mode,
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
      semanticState,
      conceptState,
      modeInfo,
      stagnationRecoveries,
    });

    return {
      type: "question",
      attribute: chosen.attribute,
      canonicalIntent: chosen.canonicalIntent || chosen.attribute,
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
        stagnationRecoveries,
        queriedFallbackQueries,
        reasoningMode: modeInfo.mode,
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
    semanticState = null,
    conceptState = null,
    modeInfo = null,
    stagnationRecoveries = 0,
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
      engineVersion: "5.0",
      reasoningMode: modeInfo?.mode || "hybrid",
      reasoningModeReason: modeInfo?.reason || null,
      leadingCandidates: state.candidates,
      conceptHypotheses: (conceptState?.plausibleConcepts || []).slice(0, 4).map((c) => ({
        id: c.id,
        label: c.label,
        probability: c.probability,
      })),
      unresolvedDimensions: semanticState?.unresolvedDimensions || [],
      stagnationRecoveries,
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
      apiUsage: getApiUsageStats(),
      selectedQuestion: selectedQuestion
        ? {
            question: selectedQuestion.question,
            attribute: selectedQuestion.attribute,
            source: selectedQuestion.source,
            canonicalIntent: selectedQuestion.canonicalIntent || null,
            cluster: selectedQuestion.cluster || null,
            tier: selectedQuestion.tier || null,
            expectedInformationGain: Number((selectedQuestion.informationGain || 0).toFixed(4)),
            conceptGain: Number((selectedQuestion.conceptGain || 0).toFixed(4)),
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
      attribute:
        canonicalizeAttributeKey(a.attribute) ||
        inferAttributeKeyFromText(a.question, session.category),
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

    if (this.knowledgeSync?.enabled) {
      await this.knowledgeSync
        .pushCompletedRoundLearning({
          sessionId: session.sessionId,
          category: session.category,
          targetName: cleanName,
          targetEntityId: resolved?.id || null,
          won,
          questionsAsked: session.answers?.length || 0,
          wrongGuesses: session.wrongGuesses || 0,
          history,
        })
        .catch(() => {});
    }

    return result;
  }
}
