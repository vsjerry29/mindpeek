import { Game, DEFAULT_MAX_QUESTIONS } from "../engine/game.js";
import {
  getCategoryAttributes,
  getQuestionDefinition,
  isRedundant,
  propagateImplications,
} from "../engine/questionGraph.js";
import { evaluateQuestionInformationGain } from "../engine/questionSelector.js";
import { scoreQuestion } from "../engine/questionScoring.js";
import { ExternalKnowledgeRetriever } from "../knowledge/externalRetriever.js";
import { normalizeAttributeKey, normalizeAttributes, normalizeKey } from "../knowledge/normalizer.js";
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
  if (clean.includes("real person")) return "human";
  if (clean.includes("fictional")) return "fictional";
  if (clean.includes("tamil")) return "language_tamil";
  if (clean.includes("hindi")) return "language_hindi";
  if (clean.includes("japanese")) return "language_japanese";
  if (clean.includes("korean")) return "language_korean";
  if (clean.includes("english")) return "language_english";
  if (clean.includes("south india")) return "origin_south_india";
  if (clean.includes("india")) return "origin_india";
  if (clean.includes("north america") || clean.includes("united states")) return "origin_north_america";
  if (clean.includes("europe")) return "origin_europe";
  if (clean.includes("east asia")) return "origin_east_asia";
  if (clean.includes("asia")) return "origin_asia";
  if (clean.includes("tv") || clean.includes("television")) return "tv_series";
  if (clean.includes("movie") || clean.includes("feature film")) return "movie";
  if (clean.includes("animated")) return "animated";
  if (clean.includes("crime") || clean.includes("gangster")) return "genre_crime_gangster";
  if (clean.includes("sci-fi") || clean.includes("science fiction")) return "genre_scifi_fantasy";
  if (clean.includes("mammal")) return "mammal";
  if (clean.includes("bird")) return "bird";
  if (clean.includes("electric")) return "electronic";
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
      guesser: {
        confidenceThreshold: 0.85,
        gapThreshold: 0.25,
        minimumQuestions: 4,
        minimumSupportingClues: 3,
        minRecoveryQuestions: 10,
        uncertainRecoveryQuestions: 15,
      },
    });

    if (discoveredEntities.length > 0) {
      game.addExternalCandidates(discoveredEntities);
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

    // Also exclude any plain rejected label strings missing from rejectedRecords
    for (const label of session.rejectedGuesses || []) {
      if (!rejectedRecords.some((r) => normalizeKey(r.label) === normalizeKey(label))) {
        game.rejectGuess(label);
      }
    }

    return { game, discoveredEntities };
  }

  _buildCandidateFromProposal(proposed, category, kbMatches = []) {
    const key = normalizeEntityKey(proposed.label);
    const wdMatch = kbMatches.find(
      (e) =>
        normalizeEntityKey(e.label) === key ||
        (e.aliases || []).some((a) => normalizeEntityKey(a) === key)
    );

    const llmAttrs = normalizeAttributes(proposed.attributes || {});
    if (wdMatch) {
      // Verified Wikidata attributes take precedence over LLM-inferred attributes
      const mergedAttrs = { ...llmAttrs, ...wdMatch.attributes };
      return {
        ...wdMatch,
        attributes: mergedAttrs,
        metadata: {
          ...wdMatch.metadata,
          summary: wdMatch.metadata?.summary || proposed.summary || "",
          wikipediaTitle: wdMatch.metadata?.wikipediaTitle || proposed.wikipediaTitle || wdMatch.label,
        },
      };
    }

    return {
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
  }

  async nextTurn(session) {
    const startMs = Date.now();
    const { game, discoveredEntities } = this._reconstructGame(session);
    const updatedDiscovered = new Map(discoveredEntities.map((e) => [e.id, e]));

    const answers = session.answers || [];
    let activeProvider = "local:bayesian-kb";
    let fallbackUsed = false;
    let aiLatMs = 0;

    let preDecision = game.getGuessDecision();
    let preRanking = game.getQuestionRanking();
    const bestKbGain = preRanking[0]?.informationGain ?? 0;

    const needsExternalDiscovery =
      !preDecision.shouldGuess &&
      !preDecision.shouldStopUncertain &&
      (answers.length >= 2 || preRanking.length === 0 || bestKbGain < 0.14) &&
      (preDecision.unknownProbability > 0.2 ||
        game.candidates.size < 8 ||
        game.rejectedHistory.length > 0 ||
        bestKbGain < 0.25);

    let llmQuestions = [];

    if (needsExternalDiscovery && typeof this.proposeFn === "function") {
      const discovery = await this.proposeFn(
        {
          category: game.category,
          answers,
          rejectedGuesses: session.rejectedGuesses || [],
          currentLeaders: game.getTopCandidates(5).map((c) => ({
            label: c.label,
            probability: Number(c.probability.toFixed(3)),
          })),
          knownAttributes: game.expandedKnown,
        },
        {
          ...(this.callGeminiFn ? { callGeminiFn: this.callGeminiFn } : {}),
          ...(this.callGroqFn ? { callGroqFn: this.callGroqFn } : {}),
        }
      );

      activeProvider = discovery.provider || activeProvider;
      fallbackUsed = Boolean(discovery.fallbackUsed);
      aiLatMs = discovery.latencyMs || 0;

      const queries = [
        ...(discovery.searchQueries || []),
        ...(discovery.candidates || []).map((c) => c.label),
      ].slice(0, 4);

      const externalMatches = await this.externalRetriever.searchAndRetrieve({
        queries,
        category: game.category,
        knowledgeBase: this.knowledgeBase,
        limit: 8,
      });

      const incomingEntities = [];
      for (const ext of externalMatches) {
        if (!game.candidates.isExcluded(ext)) {
          incomingEntities.push(ext);
        }
      }
      for (const prop of discovery.candidates || []) {
        const built = this._buildCandidateFromProposal(prop, game.category, externalMatches);
        if (!game.candidates.isExcluded(built)) {
          incomingEntities.push(built);
        }
      }

      if (incomingEntities.length > 0) {
        for (const ent of incomingEntities) {
          updatedDiscovered.set(ent.id, ent);
        }
        game.addExternalCandidates(incomingEntities);
        preDecision = game.getGuessDecision();
        preRanking = game.getQuestionRanking();
      }

      llmQuestions = discovery.candidateQuestions || [];
    }

    // Re-check deterministic guess gate BEFORE picking a question
    if (preDecision.shouldGuess && preDecision.candidate) {
      const entity = preDecision.candidate;
      const diag = this._buildDiagnostics({
        game,
        decision: preDecision,
        selectedQuestion: null,
        provider: activeProvider,
        latencyMs: Date.now() - startMs,
        aiCallsUsed: session.aiCallsUsed + (aiLatMs > 0 ? 1 : 0),
      });
      return {
        type: "guess",
        guess: entity.label,
        articleLabel: formatArticleLabel(entity.label, game.category),
        summary: entity.metadata?.summary || "",
        wikipediaTitle: entity.metadata?.wikipediaTitle || entity.label,
        confidence: Number(preDecision.confidence.toFixed(3)),
        reaction: "eureka",
        provider: activeProvider,
        fallbackUsed,
        latencyMs: Date.now() - startMs,
        didCallAi: aiLatMs > 0,
        engineState: {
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

    // Score ALL structured KB questions + LLM-proposed dynamic questions jointly using Information Gain
    const expandedKnown = propagateImplications(game.knownAttributes);
    const candidatesScored = [];

    for (const kbItem of preRanking.slice(0, 6)) {
      const qText = getQuestionDefinition(kbItem.attribute).question;
      if (detectQuestionIssue(qText, answers)) continue;
      candidatesScored.push({
        source: "kb",
        attribute: kbItem.attribute,
        question: qText,
        informationGain: kbItem.informationGain,
        score: kbItem.score,
        topic: kbItem.topic,
        entityAnswers: null,
      });
    }

    for (let i = 0; i < llmQuestions.length; i++) {
      const lq = llmQuestions[i];
      if (detectQuestionIssue(lq.question, answers)) continue;
      const attrHint =
        normalizeAttributeKey(lq.attributeHint) || `dyn_${answers.length}_${i}`;
      if (expandedKnown[attrHint] || isRedundant(attrHint, expandedKnown)) {
        continue;
      }

      const entityMap = lq.entityAnswers || {};
      const igResult = evaluateQuestionInformationGain(game.candidates, attrHint, {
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
        candidatePool: game.candidates,
        attribute: attrHint,
        informationGain: Math.max(igResult.informationGain, 0.18),
        recentAttributes: answers.slice(-3).map((a) => a.attribute).filter(Boolean),
        askedAttributes: answers.map((a) => a.attribute).filter(Boolean),
        knownAttributes: expandedKnown,
        questionsAsked: answers.length,
      });

      candidatesScored.push({
        source: "llm_hybrid",
        attribute: attrHint,
        question: lq.question,
        informationGain: igResult.informationGain,
        score: scored.score + (igResult.knownMass > 0.3 ? 0.08 : 0.02),
        topic: lq.topic || "trait",
        entityAnswers: entityMap,
      });
    }

    candidatesScored.sort((a, b) => b.score - a.score);
    const chosen = candidatesScored[0] || null;

    // Never force an unsupported guess if limit reached or no useful questions remain
    if (!chosen || preDecision.shouldStopUncertain || answers.length >= game.maxQuestions) {
      const diag = this._buildDiagnostics({
        game,
        decision: { ...preDecision, shouldStopUncertain: true },
        selectedQuestion: null,
        provider: activeProvider,
        latencyMs: Date.now() - startMs,
        aiCallsUsed: session.aiCallsUsed + (aiLatMs > 0 ? 1 : 0),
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

    // Apply predicted entityAnswers for the selected dynamic question onto cached entities
    // so answering on the next turn updates Bayesian posteriors coherently!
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
      latencyMs: Date.now() - startMs,
      aiCallsUsed: session.aiCallsUsed + (aiLatMs > 0 ? 1 : 0),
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

  _buildDiagnostics({ game, decision, selectedQuestion, provider, latencyMs, aiCallsUsed }) {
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
      leadingCandidates: state.candidates,
      unknownEntityProbability: Number((state.unknownProbability || 0).toFixed(3)),
      entropy: Number((state.entropy || 0).toFixed(3)),
      establishedClues,
      uncertainClues,
      rejectedCandidates: state.rejectedHistory,
      selectedQuestion: selectedQuestion
        ? {
            question: selectedQuestion.question,
            attribute: selectedQuestion.attribute,
            source: selectedQuestion.source,
            expectedInformationGain: Number((selectedQuestion.informationGain || 0).toFixed(4)),
            score: Number((selectedQuestion.score || 0).toFixed(4)),
          }
        : null,
      guessDecision: {
        allowed: Boolean(decision.shouldGuess),
        reason: decision.reason,
        calibratedConfidence: Number((decision.confidence || 0).toFixed(3)),
        rawPosterior: Number((decision.rawPosterior || 0).toFixed(3)),
        topGap: Number((decision.gap || 0).toFixed(3)),
        requiredRecoveryQuestions: decision.requiredRecoveryQuestions || 0,
      },
      provider,
      latencyMs,
      aiCallsUsed,
    };
  }

  async recordRevealedOutcome({ session, revealedAnswer, won = false }) {
    const cleanName = sanitizeText(revealedAnswer || "", 80);
    if (!cleanName) return null;

    const resolved = await this.externalRetriever.resolveCanonicalEntity(
      cleanName,
      session.category,
      this.knowledgeBase
    );

    return this.knowledgeBase.recordCompletedGame({
      sessionId: session.sessionId,
      category: session.category,
      targetName: cleanName,
      targetEntityId: resolved?.id || null,
      won,
      questionsAsked: session.answers?.length || 0,
      wrongGuesses: session.wrongGuesses || 0,
      history: (session.answers || []).map((a) => ({
        attribute: a.attribute || inferAttributeKeyFromText(a.question),
        question: a.question,
        answer: a.answer,
      })),
    });
  }
}
