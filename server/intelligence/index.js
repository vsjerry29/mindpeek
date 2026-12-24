import { Feedback, formatArticleLabel } from "./feedback.js";
import { lookupTitles } from "./titles.js";
import { fit } from "./temperature.js";
import { Catalog, view } from "./catalog.js";
import { evidence, infer } from "./belief.js";
import { discover, bounded } from "./discovery.js";
import { plan, decide } from "./planner.js";
import { validateEntityForCategory } from "../knowledge/entityValidator.js";
import { normalizeKey, lookupKey } from "../knowledge/normalizer.js";

export class MindPeekIntelligence extends Feedback {
  constructor(options) {
    super(options);
    this.catalog = new Catalog(this.knowledgeBase.storage);
  }

  async nextTurn(session) {
    const base = this.catalog.get(session.category);
    const history = evidence(session);
    const prev = session.engineState || {};
    let pool = view(base, prev.discoveredEntities, session.rejectedGuesses);
    let belief = infer(pool, history);
    const discovery = await discover(
      this,
      base,
      session,
      history,
      belief,
      prev,
      pool,
    );
    const { state } = discovery;
    if (state !== prev) {
      pool = view(base, state.discoveredEntities, session.rejectedGuesses);
      belief = infer(pool, history);
    }
    const top = belief.leaders[0];
    const raw = top?.probability || 0;
    const calibrated =
      raw === 0 ? 0 : 1 / (1 + Math.pow((1 - raw) / raw, 1 / fit.temperature));
    // Switch to in-product empirical estimates once enough feedback exists.
    const confidence =
      this.calibrator.sampleCount >= 100
        ? this.calibrator.calibrate(raw)
        : calibrated;
    const resolve =
      this.enableWikimediaDiscovery && session.answers.length >= 5 && raw > 0.05
        ? (ids) =>
            bounded(
              () => this.externalRetriever.resolveRelationLabels(ids),
              900,
              new Map(),
            )
        : null;
    const question = await plan(
      pool,
      belief,
      history,
      session,
      state.bufferedQuestions || [],
      resolve,
      this.knowledgeBase.learning.getQuestionStatsMap(),
    );
    const decision = decide(
      belief,
      question,
      session,
      confidence,
      history.groups.size,
    );
    const diagnostics = {
      engine: "mindpeek-intelligence-v4",
      candidates: pool.rows.length,
      undiscovered: belief.other,
      local: pool.local,
      conflicts: history.conflicts,
      leadingCandidates: belief.leaders
        .slice(0, 5)
        .map(({ entity, probability }) => ({
          label: entity.label,
          probability,
        })),
      selectedQuestion: question,
      guessDecision: decision,
      guessSource:
        top?.i < pool.local
          ? "local"
          : top?.i < pool.priors.length
            ? "search"
            : "discovery",
    };
    const common = {
      provider: discovery.provider || "local:mindpeek-v4",
      didCallAi: Boolean(discovery.didCallAi),
      fallbackUsed: Boolean(discovery.fallbackUsed),
      diagnostics,
      engineState: {
        ...state,
        lastQuestionInfoGain: decision === "question" ? question.gain : 0,
      },
    };
    if (decision === "question")
      return {
        ...common,
        type: "question",
        question: question.question,
        attribute: question.attribute,
        questionId: question.attribute,
        canonicalIntent: question.canonicalIntent || question.attribute,
        reaction: "thinking",
      };
    if (decision === "guess") {
      const { entity } = top;
      return {
        ...common,
        type: "guess",
        guess: entity.label,
        articleLabel: formatArticleLabel(entity.label, session.category),
        wikipediaTitle: entity.metadata?.wikipediaTitle || entity.label,
        summary: entity.metadata?.summary || null,
        rawConfidence: raw,
        confidence,
        independentSupportClusters: history.groups.size,
        reaction: "eureka",
      };
    }
    return {
      ...common,
      type: "uncertain",
      reason: "uncertain_insufficient_evidence",
    };
  }

  async recordRevealedOutcome(payload) {
    const { revealedAnswer, session } = payload;
    const key = normalizeKey(revealedAnswer);
    const candidates = (session.engineState?.discoveredEntities || []).filter(
      (e) => normalizeKey(e.label) === key,
    );
    const verified = candidates.filter(
      (e) =>
        e.metadata?.source !== "wikimedia-title" &&
        e.metadata?.trustLevel === "verified_external" &&
        !e.metadata?.provisionalAttributeKeys?.length,
    );
    if (verified.length === 0 && key) {
      const base = this.catalog.get(session.category);
      // Re-read the public record independently of any per-game predictions.
      // An ambiguous alias is a reason to skip promotion, even after a loss.
      const slot = base.names.get(lookupKey(revealedAnswer));
      const matched =
        slot == null
          ? (
              await bounded(
                () => lookupTitles(session.category, [revealedAnswer]),
                650,
                [],
              )
            )[0]
          : base.rows[slot];
      if (
        ["wikidata-search", "wikimedia-title"].includes(
          matched?.metadata?.source,
        ) &&
        [matched.label, ...(matched.aliases || [])].some(
          (name) => normalizeKey(name) === key,
        )
      ) {
        const types = {
          food: "food",
          objects: "object",
          places: "place",
          characters: "other",
          animals: "animal",
          movies: "work",
          brands: "organization",
          anything: "concept",
        };
        verified.push({
          ...matched,
          types: [types[matched.category]],
          metadata: {
            ...matched.metadata,
            sources: [{ name: "wikidata", id: matched.id.slice(3) }],
            retrievedAt: new Date().toISOString(),
          },
        });
      }
    }
    if (
      verified.length === 1 &&
      validateEntityForCategory(verified[0], session.category).valid &&
      !this.knowledgeBase.storage.getEntity(verified[0].id)
    )
      this.knowledgeBase.ingestVerifiedEntities(verified);
    return super.recordRevealedOutcome(payload);
  }
}
