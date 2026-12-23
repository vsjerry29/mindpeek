import { getCandidateAttributeReliability, normalizeAnswer } from "../engine/probability.js";
import { ConfidenceCalibrator } from "../engine/calibration.js";
import {
  decideReasoningMode,
  evaluateConceptQuestionGain,
  getUnresolvedSemanticDimensions,
} from "../engine/conceptPlanner.js";
import { Game, DEFAULT_MAX_QUESTIONS } from "../engine/game.js";
import { buildSessionEvidenceState } from "../engine/evidenceState.js";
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
import { readSourceEvidence } from "../engine/openWorldEvidence.js";
import { collectCatalogQuestions, planCatalogExpansion } from "../engine/adaptiveInquiry.js";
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
  normalizeEntity,
  normalizeKey,
  lookupKey,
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

function withSessionPrediction(entity, key, answers) {
  if (typeof entity.attributes?.[key] === "boolean") return entity;
  const value = [entity.label, ...(entity.aliases || [])]
    .map(label => answers[normalizeEntityKey(label)]).find(answer => typeof answer === "boolean");
  if (value === undefined) return entity;
  return {
    ...entity,
    attributes: { ...entity.attributes, [key]: value },
    metadata: {
      ...entity.metadata,
      provisionalAttributeKeys: [...new Set([...(entity.metadata?.provisionalAttributeKeys || []), key])],
      attributeReliability: { ...entity.metadata?.attributeReliability, [key]: 0.65 },
    },
  };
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
    // Replaying a turn already runs a full ranked lookup. Avoid mixing in an
    // unrelated popularity slice and scoring those records a second time.
    const deferred = Boolean(session.answers?.length && !rejectedRecords.length && !session.rejectedGuesses?.length);
    const game = new Game(this.knowledgeBase, attrs, {
      deferInitialCandidates: deferred,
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

    let validDiscovered = deduplicateCandidates(discoveredEntities).filter(
      (ent) => validateEntityForCategory(ent, category).valid
    );

    const answersList = session.answers || [];
    if (validDiscovered.some(entity => entity.metadata?.evidenceText)) {
      const { history } = buildSessionEvidenceState({ category, answers: answersList });
      validDiscovered = validDiscovered.map(entity => readSourceEvidence(entity, history));
    }
    if (!deferred && validDiscovered.length > 0) game.addExternalCandidates(validDiscovered);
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
    if (deferred && validDiscovered.length) game.addExternalCandidates(validDiscovered);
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
        provisionalAttributeKeys: Object.keys(llmAttrs)
          .filter(attr => typeof canonicalMatch?.attributes?.[attr] !== "boolean"),
        sourceConfidence: 0.78,
        trustLevel: TRUST_LEVELS.PROVISIONAL,
        summary: sanitizeText(proposed.summary || "", 120),
        wikipediaTitle: sanitizeText(proposed.wikipediaTitle || proposed.label, 120),
        sources: [{ name: "llm_discovery", retrievedAt: new Date().toISOString() }],
      },
    };

    if (canonicalMatch) {
      // Preserve the proposal's own source reliability when the merged
      // entity inherits a verified record's trust and confidence.
      rawCandidate.metadata.attributeReliability = Object.fromEntries(
        rawCandidate.metadata.provisionalAttributeKeys.map(key =>
          [key, getCandidateAttributeReliability(rawCandidate, key, 1)])
      );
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
        if (![true, false, "true", "false"].includes(item.value)) continue;
        const val = item.value === true || item.value === "true";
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
    // A perfect split among low-probability leaders must not be scored
    // like a split across the entire posterior. Unmapped rows stay unknown.
    let activePool = game.candidates;
    if (Object.keys(entityMap).length) {
      // Use the same projected facts for entropy, pair disagreement, and replay.
      // Do not refit priors or discard the probability of an unknown entity.
      activePool = Object.create(game.candidates);
      activePool.rankedCandidates = null;
      activePool.candidates = new Map(game.candidates.candidates);
      for (const record of game.candidates.getRanked(40)) {
        const entity = withSessionPrediction(record.entity, attrHint, entityMap);
        if (entity !== record.entity) activePool.candidates.set(entity.id, { ...record, entity });
      }
    }
    const igResult = evaluateQuestionInformationGain(activePool, attrHint);

    const conceptGain = evaluateConceptQuestionGain(attrHint, conceptState, game.category);
    const hasTrueEntitySplit =
      igResult.informationGain >= 0.14 && igResult.knownMass >= 0.25;
    const scored = scoreQuestion({
      candidatePool: activePool,
      attribute: attrHint,
      informationGain: igResult.informationGain,
      lookaheadGain: igResult.informationGain,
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
      pairSplit: scored.pairSplit,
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
    relationSignature = null,
  }) {
    const expandedKnown = semanticState.expandedKnown;
    const hasInjectedAi =
      this.proposeFn !== proposeCandidatesAndQuestions ||
      Boolean(this.callGeminiFn) ||
      Boolean(this.callGroqFn);
    const aiHealth = hasInjectedAi ? null : getProviderHealthStatus();
    const anyAiReady =
      hasInjectedAi || Boolean(aiHealth?.gemini?.ready || aiHealth?.groq?.ready);

    const prevQueriedSet = new Set(queriedFallbackQueries.map(query => query.toLowerCase()));
    const descriptiveQueries = this.enableWikimediaDiscovery && !this.externalRetriever.isCoolingDown?.()
      ? [...new Set([
          ...(semanticState.evidenceSearchQueries || []).slice(0, 1),
          ...(semanticState.fallbackSearchQueries || []),
          ...(semanticState.evidenceSearchQueries || []).slice(1),
        ])].filter(query => !prevQueriedSet.has(query.toLowerCase())).slice(0, 2)
      : [];
    const searchOptions = {
      category: game.category,
      knowledgeBase: this.knowledgeBase,
      knownAttributes: expandedKnown,
      observations: game.answers,
      limit: 8,
    };
    const [graphSearch, hydratedRelations, evidenceMatches, comparisons] = await Promise.all([
      relationSignature && this.externalRetriever.searchByRelations
        ? this.externalRetriever.searchByRelations({ category: game.category,
            attributes: Object.fromEntries(Object.entries(semanticState.userFacts).map(([key, fact]) => [key, fact.answer])) })
          .catch(() => ({ ok: false, entities: [] }))
        : { ok: false, entities: [] },
      this.enableWikimediaDiscovery && answers.length >= 5 && this.externalRetriever.hydrateRelationRecords
        ? this.externalRetriever.hydrateRelationRecords(
          game.candidates.getRanked(10).map(({ entity }) => entity), game.category,
        ).catch(() => [])
        : [],
      descriptiveQueries.length
        ? this.externalRetriever.searchAndRetrieve({
          ...searchOptions, queries: descriptiveQueries, descriptiveQueries,
        }).catch(() => [])
        : [],
      this.enableWikimediaDiscovery && answers.length >= 5 && this.externalRetriever.compareCatalogLeaders
        ? this.externalRetriever.compareCatalogLeaders(game.candidates.getRanked(6)).catch(() => [])
        : [],
    ]);
    if (graphSearch.ok) prevQueriedSet.add(relationSignature);
    if (!this.externalRetriever.isCoolingDown?.()) {
      for (const query of descriptiveQueries) prevQueriedSet.add(query.toLowerCase());
    }
    if (answers.length >= 6 && typeof this.externalRetriever.findSupportingPassages === "function") {
      const promising = evidenceMatches
        .map((entity, index) => ({
          index,
          count: readSourceEvidence(entity, semanticState.history).metadata?.sourceEvidence?.length || 0,
        }))
        .filter(({ count }) => count > 0 && count < 3)
        .sort((a, b) => b.count - a.count)
        .slice(0, 2);
      await Promise.all(promising.map(async ({ index }) => {
        evidenceMatches[index] = await this.externalRetriever.findSupportingPassages(
          evidenceMatches[index], semanticState.history,
        );
      }));
    }
    const sessionSources = deduplicateCandidates([
      ...comparisons, ...graphSearch.entities, ...evidenceMatches, ...hydratedRelations, ...updatedDiscovered.values(),
    ]).filter(entity => entity.metadata?.evidenceText && !game.candidates.isExcluded(entity))
      .map(entity => readSourceEvidence(entity, semanticState.history))
      .filter(entity => isCompatibleWithEvidence(entity, expandedKnown, game.answers));

    let discovery;
    if (useAi && typeof this.proposeFn === "function" && anyAiReady) {
      discovery = await this.proposeFn(
        {
          category: game.category,
          answers,
          rejectedGuesses: semanticState.rejectedLabels,
          currentLeaders: game
            .getTopCandidates(8)
            .filter((c) => c.independentSupportClusters >= 2)
            .map((c) => ({
              label: c.label,
              probability: Number(c.probability.toFixed(3)),
            })),
          knownAttributes: expandedKnown,
          sourceCandidates: sessionSources.slice(0, 4).map(entity => ({
            label: entity.label,
            text: entity.metadata.evidenceText,
          })),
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

    const titles = [...new Set([
      ...(discovery.lookupTitles || []),
      ...(discovery.candidates || []).map((c) => c.label),
    ])].filter(Boolean).slice(0, 3);
    const titleKeys = new Set(titles.map(title => title.toLowerCase()));
    const plannedQueries = (discovery.searchQueries || []).filter(query =>
      !prevQueriedSet.has(query.toLowerCase()) && !titleKeys.has(query.toLowerCase())
    ).slice(0, Math.min(2, 5 - descriptiveQueries.length - titles.length));
    const plannedMatches = titles.length || plannedQueries.length
      ? await this.externalRetriever.searchAndRetrieve({
          ...searchOptions, queries: [...titles, ...plannedQueries], descriptiveQueries: plannedQueries,
          lookupTitles: discovery.lookupTitles || [],
        }).catch(() => [])
      : [];
    if (!this.externalRetriever.isCoolingDown?.()) {
      for (const query of plannedQueries) prevQueriedSet.add(query.toLowerCase());
    }

    const externalMatches = deduplicateCandidates([
      ...graphSearch.entities, ...evidenceMatches, ...plannedMatches, ...hydratedRelations,
    ]);
    const claimsByLabel = new Map();
    for (const claim of discovery.sourceClaims || []) {
      const label = normalizeEntityKey(claim.label);
      if (!claimsByLabel.has(label)) claimsByLabel.set(label, []);
      claimsByLabel.get(label).push(claim);
    }
    const incomingEntities = [];
    for (const match of deduplicateCandidates([...externalMatches, ...sessionSources])) {
      const ext = readSourceEvidence(
        normalizeEntity(match), semanticState.history, claimsByLabel.get(normalizeEntityKey(match.label)),
      );
      if (
        !game.candidates.isExcluded(ext) &&
        validateEntityForCategory(ext, game.category).valid &&
        isCompatibleWithEvidence(ext, expandedKnown, game.answers)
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
        isCompatibleWithEvidence(built, expandedKnown, game.answers)
      ) {
        incomingEntities.push(built);
      }
    }

    let cleanIncoming = deduplicateCandidates(incomingEntities);
    const sharedSources = this.knowledgeBase.ingestVerifiedEntities(externalMatches);
    let addedCount = 0;
    if (externalMatches.length > 0 && typeof this.externalRetriever.enrichSparseCandidates === "function") {
      const enriched = await this.externalRetriever
        .enrichSparseCandidates(externalMatches, {
          category: game.category,
          maxToEnrich: 2,
        })
        .catch(() => []);
      if (enriched.length > 0) {
        cleanIncoming = deduplicateCandidates([...cleanIncoming, ...enriched])
          .map(entity => readSourceEvidence(entity, semanticState.history))
          .filter(entity => isCompatibleWithEvidence(entity, expandedKnown, game.answers));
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
          entities: sharedSources,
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
        source: lq._catalogSource || (lq._fromBuffer ? "llm_buffered_v3" : "llm_hybrid_v3"),
        canonicalIntent: gate.canonicalIntent,
        attribute: attrHint,
        question: gate.question,
        informationGain: dynEval.igResult.informationGain,
        conceptGain: dynEval.conceptGain,
        lookaheadGain: dynEval.igResult.informationGain,
        score: dynEval.score * gate.simplicityScore,
        pairSplit: dynEval.pairSplit,
        topic: lq.topic || "trait",
        cluster: dynEval.cluster,
        tier: dynEval.tier,
        entityAnswers: dynEval.entityMap,
        groundedSplit: Boolean(lq._catalogSource && dynEval.igResult.informationGain >= 0.08 &&
          dynEval.igResult.knownMass >= 0.25),
        _raw: lq,
      };
      if (!lq._catalogSource) validDynamicScored.push(entry);
      candidatesScored.push(entry);
    }

    const focusedAttrs = new Set(getFocusedAttributes(game.category, expandedKnown));
    if (game.category === "characters" && !answers.length) focusedAttrs.add("human");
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
        pairSplit: kbItem.pairSplit,
        informationGain: kbItem.informationGain,
        conceptGain,
        lookaheadGain: kbItem.lookaheadGain ?? kbItem.informationGain,
        score: Math.max(
          focused ? Math.max(kbItem.informationGain, conceptGain) : 0,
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
    if (!candidatesScored.some(candidate => candidate.groundedSplit) && (
      allowZeroEntityConceptSweep ||
      candidatesScored.length === 0 ||
      (modeInfo.mode === "concept" && !justRejected && !hasStrongDynamicSplit)
    )) {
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

        const split = evaluateQuestionInformationGain(game.candidates, attr);
        const fallbackScored = scoreQuestion({
          candidatePool: game.candidates,
          attribute: attr,
          informationGain: split.informationGain,
          lookaheadGain: split.informationGain,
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
          informationGain: split.informationGain,
          conceptGain,
          lookaheadGain: split.informationGain,
          score: fallbackScored.score,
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
      const split = evaluateQuestionInformationGain(game.candidates, cq.attribute);
      const conceptGain = evaluateConceptQuestionGain(cq.attribute, conceptState, game.category);
      const gate = evaluateQuestionQualityGate({
        question: cq.question,
        attribute: cq.attribute,
        category: game.category,
        answers,
        questionHistory,
        knownAttributes: expandedKnown,
        conceptGain,
        enforceContinentHierarchy: true,
        autoSimplify: true,
      });
      if (gate.valid && !seenIntents.has(gate.canonicalIntent)) {
        candidatesScored.unshift({
          source: "self_correction_clarifier",
          canonicalIntent: gate.canonicalIntent,
          attribute: cq.attribute,
          question: gate.question,
          informationGain: split.informationGain,
          conceptGain,
          lookaheadGain: split.informationGain,
          score: Math.max(split.informationGain, conceptGain),
          topic: cq.topic || "clarify",
          cluster: "clarification",
          tier: "broad",
          entityAnswers: null,
        });
      }
    }

    // Prefer measurable splits. Keep open-world probes available when a
    // category is sparse, and keep clarifiers when every leader conflicts.
    // Do not drift through other professions after the player identifies
    // one. A second occupation is still useful when leaders actually differ.
    const careers = ["athlete", "writer", "politician", "actor", "director", "scientist", "musician"];
    const established = careers.filter(key => expandedKnown[key] === "YES");
    if (game.category === "characters" && established.length && !preDecision.selfCorrection?.suppressGuess) {
      const broadRoles = new Set([...careers, "mathematician", "philosopher", "voice_performer",
        "medical_professional", "visual_artist", "stage_dancer", "composer_music", "team_group"]);
      const leaders = game.candidates.getRanked(6);
      for (let i = candidatesScored.length - 1; i >= 0; i--) {
        const item = candidatesScored[i];
        if (!broadRoles.has(item.attribute) || item.pairSplit || focusedAttrs.has(item.attribute) ||
            item.source === "self_correction_clarifier") continue;
        if (!leaders.some(({ entity }) => entity.attributes[item.attribute] === true &&
            established.some(role => entity.attributes[role] === true))) candidatesScored.splice(i, 1);
      }
    }
    const canSplit = candidatesScored.some(item => item.informationGain >= 0.08);
    // Resolve the identity branch before asking questions specific to a
    // fictional universe or a real career. A tentative abstract answer
    // calls for a clarifying question, not a hard exclusion.
    const branch = new Set();
    if (game.category === "characters" && established.length && !focusedAttrs.has(answers.at(-1)?.attribute)) {
      for (const attr of focusedAttrs) branch.add(attr);
    }
    if (game.category === "characters" && !answers.length) {
      branch.add("human");
      branch.add("fictional");
    }
    if (game.category === "anything" && expandedKnown.abstract_concept === "PROBABLY_YES") {
      if (!expandedKnown.physical_object) branch.add("physical_object");
      else if (expandedKnown.physical_object === "NO") {
        branch.add("scientific_phenomenon");
        branch.add("psychological_effect");
      }
    }
    // Prefer a different subject after repeated geography or era probes,
    // unless no other answerable split is available.
    const family = attr => /^(?:origin_|wd_p(?:17|131)_)/.test(attr) ? "place" :
      /^(?:(?:debut|birth)_before_|released_|ancient_pre)/.test(attr) ? "date" : null;
    const last = family(answers.at(-1)?.attribute);
    const pivot = last && last === family(answers.at(-2)?.attribute) &&
      candidatesScored.some(item => family(item.attribute) !== last && item.informationGain > 0.005);
    // When two indistinguishable hypotheses carry most of the posterior,
    // prefer an actual disagreement between them to splits among outsiders.
    const [first, second] = game.candidates.getRanked(2);
    const tied = second && first.probability + second.probability > 0.5 &&
      first.strongSupportingClues === second.strongSupportingClues &&
      first.strongContradictions === second.strongContradictions;
    const separates = item => Boolean(tied && item.pairSplit && item.informationGain > 0);
    const clarifies = item => branch.has(item.attribute) && (item.informationGain > 0 || item.conceptGain > 0);
    candidatesScored.sort((a, b) => {
      if (separates(a) !== separates(b)) return Number(separates(b)) - Number(separates(a));
      if (clarifies(a) !== clarifies(b)) return Number(clarifies(b)) - Number(clarifies(a));
      if (canSplit && !preDecision.selfCorrection?.signals?.includes("all_top_candidates_contradicted")) {
        const useful = item => item.informationGain > 0.005 || (!hasStrongDynamicSplit && item.conceptGain >= 0.08);
        if (useful(a) !== useful(b)) return Number(useful(b)) - Number(useful(a));
      }
      if (pivot && (family(a.attribute) === last) !== (family(b.attribute) === last)) {
        return Number(family(a.attribute) === last) - Number(family(b.attribute) === last);
      }
      return b.score - a.score;
    });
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
      const rawKnown = {};
      for (const ans of session.answers || []) {
        const resolved = resolveCanonicalQuestion(ans.question, ans.attribute, category);
        const key = resolved.attributeKey;
        if (!key) continue;
        rawKnown[key] = normalizeAnswer(ans.answer);
      }
      const implied = propagateImplications(rawKnown);
      const excludeIds = (session.engineState?.rejectedRecords || [])
        .map((r) => r?.id || r?.entity?.id)
        .filter(Boolean);
      [, questionMarginals] = await Promise.all([
        this.knowledgeSync.fetchCandidatesForTurn({
          category,
          observed: rawKnown, expanded: implied,
          excludeIds,
          limit: 220,
        }).catch(() => []),
        session.answers?.length >= 3 ? null : this.knowledgeSync.fetchQuestionMarginals(category).catch(() => null),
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

    // Account for answers once, inside the completed-round transaction.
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
    const resolveRelationLabels = async ids => {
      const labels = new Map(ids.map(id => [id, this.knowledgeBase.get(`wd_${id}`)?.label]).filter(([, label]) => label));
      const missing = ids.filter(id => !labels.has(id));
      if (missing.length && this.enableWikimediaDiscovery && answers.length >= 3 &&
          typeof this.externalRetriever.resolveRelationLabels === "function") {
        for (const [id, label] of await this.externalRetriever.resolveRelationLabels(missing)) labels.set(id, label);
      }
      return labels;
    };
    let catalogQuestions = await collectCatalogQuestions(game, resolveRelationLabels);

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
      allDynamicPool: [...catalogQuestions, ...usableBuffered],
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

    const evidenceCount = Object.keys(semanticState.userFacts).length;
    const canExplore = answers.length < game.maxQuestions && !preDecision.shouldGuess;
    const expansion = planCatalogExpansion({
      category, evidence: semanticState, queried: queriedFallbackQueries,
      answers: answers.length, turnsSinceDiscovery,
      credibleLead: topCandidateProb >= 0.42 && preDecision.independentSupportClusters >= 3 && !poolStarved,
    });
    const overdueDiscovery = expansion.unexplained && lastDiscoveryTurn < 0 && !hasStrongBufferedSplit;
    const graphDiscovery = canExplore && this.enableWikimediaDiscovery &&
      Boolean(expansion.relationSignature) && turnsSinceDiscovery >= 2;
    const needsExternalDiscovery =
      canExplore &&
      typeof this.proposeFn === "function" &&
      (overdueDiscovery || (!richKbActive && answers.length >= 3 && lastDiscoveryTurn < 0 &&
        evidenceCount >= 2 && !hasStrongBufferedSplit && topCandidateProb < 0.5) || (!deterministicSufficientNow &&
      ((justRejected && !strongBackupAfterReject) ||
        (preDecision.shouldStopUncertain && stagnationRecoveries < 3) ||
        !topDeterministic ||
        (answers.length >= (richKbActive ? 4 : 3) &&
          usableBuffered.length === 0 &&
          turnsSinceDiscovery >= (richKbActive ? 4 : 3) &&
          (poolStarved ||
            preDecision.unknownProbability > (richKbActive ? 0.42 : 0.25) ||
            bestKbGain < (richKbActive ? 0.08 : 0.15) ||
            (modeInfo.mode === "concept" && bestKbGain < (richKbActive ? 0.08 : 0.16)))))));
    const hasFreshSearch = this.enableWikimediaDiscovery && !this.externalRetriever.isCoolingDown?.() &&
      [...semanticState.evidenceSearchQueries, ...semanticState.fallbackSearchQueries]
      .some((query) => !queriedFallbackQueries.includes(query.toLowerCase()));
    const newEvidenceQuery = semanticState.evidenceSearchQueries.some(query =>
      !queriedFallbackQueries.includes(query.toLowerCase())
    );
    const distinctiveTraits = DISTINCTIVE_TRAITS[category] || {};
    const newDistinctiveClue = answers.slice(-3).some(({ attribute, answer }) =>
      normalizeAnswer(answer) === "YES" && Object.hasOwn(distinctiveTraits, attribute)
    );
    const needsWikimediaSearch =
      hasFreshSearch && !preDecision.shouldGuess && answers.length >= 4 &&
      turnsSinceDiscovery >= 4 && answers.length < game.maxQuestions &&
      (overdueDiscovery || newDistinctiveClue || (newEvidenceQuery && evidenceCount >= 4 && turnsSinceDiscovery >= 5) ||
        poolStarved || preDecision.shouldStopUncertain ||
        (bestKbGain < 0.12 && preDecision.unknownProbability > 0.2) ||
        (answers.length >= 10 && preDecision.independentSupportClusters < 3));

    let llmQuestions = [];
    let updatedLastDiscoveryTurn = lastDiscoveryTurn;

    if (needsExternalDiscovery || needsWikimediaSearch || graphDiscovery) {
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
          relationSignature: graphDiscovery ? expansion.relationSignature : null,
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
        catalogQuestions = await collectCatalogQuestions(game, resolveRelationLabels);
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
          allDynamicPool: [...catalogQuestions, ...llmQuestions, ...usableBuffered],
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
        preDecision = game.getGuessDecision(preRanking);
        catalogQuestions = await collectCatalogQuestions(game, resolveRelationLabels);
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
        allDynamicPool: [...catalogQuestions, ...llmQuestions, ...usableBuffered],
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
    const exhausted = !candidatesScored.some(item => item.informationGain > 0 || item.conceptGain > 0);
    if (exhausted && !hardStopReached && game.candidates.size > 0) {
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

    // Keep provisional predictions in this session only. Pin the candidates whose
    // mapped answers actually contributed to the chosen split, including DB hits.
    if (chosen.entityAnswers && Object.keys(chosen.entityAnswers).length) {
      for (const { entity } of game.candidates.getRanked(40).reverse()) {
        const projected = withSessionPrediction(entity, chosen.attribute, chosen.entityAnswers);
        if (projected === entity) continue;
        updatedDiscovered.delete(entity.id);
        updatedDiscovered.set(entity.id, projected);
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
    const state = game.getState(decision);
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

    const key = normalizeKey(cleanName);
    if (!key) return null;
    const exact = entity => [entity?.label, ...(entity?.aliases || [])]
      .some(label => normalizeKey(label) === key);
    const local = this.knowledgeBase.searchAlias(cleanName, 10, { category: session.category });
    const matches = local.filter(exact);
    const folded = local.filter(entity => [entity.label, ...(entity.aliases || [])]
      .some(name => lookupKey(name) === lookupKey(cleanName)));
    // Ambiguous aliases must not transfer votes to a different public figure.
    const unambiguous = matches.length ? matches : folded;
    let resolved = unambiguous.length === 1 ? unambiguous[0] : null;
    let ambiguous = unambiguous.length > 1;
    if (!resolved && !ambiguous && this.knowledgeSync?.enabled && this.knowledgeSync.searchAliasRemote) {
      const remote = await this.knowledgeSync.searchAliasRemote(cleanName, session.category);
      const remoteMatches = remote.filter(exact);
      if (remoteMatches.length === 1) resolved = remoteMatches[0];
      else if (remoteMatches.length > 1) ambiguous = true;
    }
    if (!resolved && !ambiguous && this.externalRetriever?.resolveCanonicalEntity) {
      const candidate = await this.externalRetriever.resolveCanonicalEntity(
        cleanName, session.category, this.knowledgeBase
      ).catch(() => null);
      if (candidate && exact(candidate) && candidate.metadata?.trustLevel === TRUST_LEVELS.VERIFIED_EXTERNAL &&
          validateEntityForCategory(candidate, session.category).valid) {
        [resolved] = this.knowledgeBase.ingestVerifiedEntities([candidate]);
      }
    }
    if (resolved && this.knowledgeSync?.enabled && this.knowledgeSync.hydrateTargetRounds) {
      await this.knowledgeSync.hydrateTargetRounds(resolved.id, session.category, resolved.label).catch(() => {});
    }

    const history = (session.answers || []).map((a) => ({
      attribute:
        canonicalizeAttributeKey(a.attribute) ||
        inferAttributeKeyFromText(a.question, session.category),
      question: a.question,
      answer: a.answer,
      informationGain: Number(a.informationGain || 0),
    }));

    const result = this.knowledgeBase.recordCompletedGame({
      sessionId: session.sessionId,
      category: session.category,
      targetName: resolved?.label || cleanName,
      targetEntityId: resolved?.id || null,
      won,
      questionsAsked: session.answers?.length || 0,
      wrongGuesses: session.wrongGuesses || 0,
      history,
    });

    if (!result) return null;
    if (result.duplicate && !this.knowledgeSync?.enabled) return result;
    if (!result.duplicate && this.knowledgeBase?.learning) {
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

        if (Array.isArray(session.rejectedGuesses) && session.rejectedGuesses.length > 0) {
          for (const wrongName of session.rejectedGuesses) {
            const wrong = session.engineState?.rejectedRecords?.find(record =>
              normalizeKey(record.label) === normalizeKey(wrongName));
            const discriminatingTraits = history.filter(({ attribute, answer }) => {
              const value = resolved?.attributes?.[attribute];
              return typeof value === "boolean" && wrong?.entity?.attributes?.[attribute] === !value &&
                normalizeAnswer(answer) === (value ? "YES" : "NO");
            }).map(item => item.attribute);
            this.knowledgeBase.learning.recordWrongGuessFailure({
              sessionId: session.sessionId,
              category: session.category,
              wrongEntity: wrongName,
              actualEntity: cleanName,
              questionsAtWrong: wrong?.atQuestion ?? session.answers?.length ?? 0,
              discriminatingTraits,
            });
          }
        }
      } catch {
        // Non-fatal telemetry failure
      }
    }

    if (this.knowledgeSync?.enabled) {
      const persisted = await this.knowledgeSync
        .pushCompletedRoundLearning({
          sessionId: session.sessionId,
          category: session.category,
          targetName: resolved?.label || cleanName,
          targetEntityId: resolved?.id || null,
          won,
          questionsAsked: session.answers?.length || 0,
          wrongGuesses: session.wrongGuesses || 0,
          history,
        })
        .catch(() => false);
      result.remotePersisted = Boolean(persisted);
    }

    return result;
  }
}
