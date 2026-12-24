import { ConfidenceCalibrator } from "../engine/calibration.js";
import { normalizeAnswer } from "../engine/probability.js";
import { getCategoryAttributes, getQuestionDefinition, propagateImplications } from "../engine/questionGraph.js";
import { getCanonicalQuestionIntent } from "../engine/questionLanguage.js";
import { resolveCanonicalQuestion, canonicalizeAttributeKey } from "../engine/questionRegistry.js";
import { ExternalKnowledgeRetriever } from "../knowledge/externalRetriever.js";
import { validateEntityForCategory } from "../knowledge/entityValidator.js";
import { normalizeKey, lookupKey } from "../knowledge/normalizer.js";
import { TRUST_LEVELS } from "../knowledge/schema.js";
import { seedKnowledgeBase } from "../knowledge/seedData.js";
import { proposeCandidatesAndQuestions, sanitizeText } from "../services/aiClient.js";

export function inferAttributeKeyFromText(text, category = "anything") {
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

export function formatArticleLabel(label, category) {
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

export class Feedback {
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
    this.calibrator = new ConfidenceCalibrator(calHistory.map(r=>({...r,predictedConfidence:r.rawConfidence??r.predictedConfidence})));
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
        this.knowledgeBase.learning.getCalibrationHistory(500).map(r=>({...r,predictedConfidence:r.rawConfidence??r.predictedConfidence}))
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
    if (!resolved && !ambiguous && this.enableWikimediaDiscovery && this.externalRetriever?.resolveCanonicalEntity) {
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
