import { normalizeAnswer } from "../engine/probability.js";
import { canonicalizeAttributeKey } from "../engine/questionRegistry.js";
import {
  normalizeAttributes,
  normalizeKey,
  lookupKey,
} from "../knowledge/normalizer.js";
import {
  getProviderHealthStatus,
  proposeCandidatesAndQuestions,
  sanitizeText,
} from "../services/aiClient.js";
import { mergeEntityRecords } from "../knowledge/externalRetriever.js";
import {
  readSourceEvidence,
  buildEvidenceQueries,
} from "../engine/openWorldEvidence.js";
import { spelling, view } from "./catalog.js";
import { infer } from "./belief.js";
import { lookupTitles } from "./titles.js";
import { getAvailableQuestions } from "../engine/questionGraph.js";
import { facetQuestions } from "./facets.js";

export async function bounded(task, ms, fallback) {
  let timer;
  try {
    return await Promise.race([
      Promise.resolve().then(task),
      new Promise((resolve) => {
        timer = setTimeout(() => resolve(fallback), ms);
      }),
    ]);
  } catch {
    return fallback;
  } finally {
    clearTimeout(timer);
  }
}

function safeKey(raw) {
  const key = canonicalizeAttributeKey(raw);
  return key &&
    /^[a-z][a-z0-9_]{1,79}$/.test(key) &&
    !/^(constructor$|prototype$|spelling_|wd_|credit_)/.test(key)
    ? key
    : null;
}

export function proposals(
  response,
  category,
  previous,
  sourceRows,
  leaders = [],
) {
  const identities = new Map(),
    aliases = new Map();
  function add(row) {
    const key = normalizeKey(row.label);
    if (!row.id || !key) return;
    const priorId = aliases.get(key);
    const prior =
      identities.get(row.id) || (priorId && identities.get(priorId));
    if (
      prior &&
      (prior.id === row.id ||
        !prior.id.startsWith("wd_") ||
        !row.id.startsWith("wd_"))
    ) {
      identities.delete(prior.id);
      row = mergeEntityRecords(prior, row);
    }
    identities.set(row.id, row);
    for (const label of [row.label, ...(row.aliases || [])]) {
      const k = normalizeKey(label);
      aliases.set(
        k,
        aliases.has(k) &&
          aliases.get(k) !== row.id &&
          aliases.get(k) !== prior?.id
          ? null
          : row.id,
      );
    }
  }
  for (const row of [...previous, ...sourceRows]) add(row);
  const predictions = new Map();
  const predict = (label, key, val) => {
    const name = normalizeKey(label);
    if (!name || !key || typeof val !== "boolean") return;
    if (!predictions.has(name)) predictions.set(name, {});
    predictions.get(name)[key] = val;
  };
  const questions = [];
  for (const q of (response?.candidateQuestions || []).slice(0, 10)) {
    const key = safeKey(q.attributeHint || q.canonicalIntent);
    if (!key || !q.question || q.question.length > 155) continue;
    const answers = Array.isArray(q.entityAnswers)
      ? q.entityAnswers.map((v) => [v.label, v.value])
      : Object.entries(q.entityAnswers || {});
    for (const [label, value] of answers) predict(label, key, value);
    questions.push({ attributeHint: key, question: q.question });
  }
  for (const e of (response?.candidates || []).slice(0, 16)) {
    const label = sanitizeText(e.label, 95),
      name = normalizeKey(label);
    if (!name || /[\n<>{}]/.test(label)) continue;
    for (const [raw, v] of Object.entries(
      normalizeAttributes(e.attributes),
    ).slice(0, 48))
      predict(label, safeKey(raw), v);
    if (
      !aliases.has(name) &&
      !leaders.some((l) => normalizeKey(l.entity.label) === name)
    )
      add({
        id: "proposal_" + name,
        label,
        category,
        attributes: {},
        aliases: [],
        metadata: {
          trustLevel: "provisional",
          source: "llm",
          sourceConfidence: 0.64,
        },
      });
  }
  for (const { entity } of leaders) {
    if (
      predictions.has(normalizeKey(entity.label)) &&
      !aliases.has(normalizeKey(entity.label))
    )
      add(entity);
  }
  for (const [label, attributes] of predictions) {
    const prior = identities.get(aliases.get(label));
    if (!prior) continue;
    const overlay = {
      ...prior,
      attributes,
      metadata: {
        trustLevel: "provisional",
        sourceConfidence: 0.64,
        provisionalAttributeKeys: Object.keys(attributes),
      },
    };
    const updated = mergeEntityRecords(prior, overlay);
    if (prior.metadata?.trustLevel === "provisional")
      updated.attributes = { ...prior.attributes, ...attributes };
    identities.set(prior.id, updated);
  }
  return { entities: [...identities.values()], questions };
}

// Discard only after all sources have competed on the same evidence.
export function retained(base, entities, h, rejections, limit = 48) {
  if (entities.length <= limit) return entities;
  const pool = view(base, entities, rejections);
  const scores = infer(pool, h).p;
  const weight = (e) => scores[pool.positions.get(e.id)] || 0;
  return entities.toSorted((a, b) => weight(b) - weight(a)).slice(0, limit);
}

export async function discover(engine, base, session, h, belief, state, pool) {
  const { category, answers } = session,
    n = answers.length;
  const ext = engine.externalRetriever;
  const previous = state.discoveredEntities || [];
  const maxCalls = Math.max(
    0,
    Math.min(5, Number(process.env.MINDPEEK_AI_BATCHES ?? 2)),
  );
  const health = getProviderHealthStatus();
  const allowed =
    engine.proposeFn &&
    (session.aiCallsUsed || 0) < maxCalls &&
    (engine.proposeFn !== proposeCandidatesAndQuestions ||
      engine.callGeminiFn ||
      engine.callGroqFn ||
      health.gemini.ready ||
      health.groq.ready);
  const useWeb = engine.enableWikimediaDiscovery && !ext.isCoolingDown?.();
  const weak =
    !belief.leaders.length ||
    h.groups.size < 4 ||
    belief.leaders[0].probability < 0.45 ||
    belief.other > 0.18;
  const rejected = (session.wrongGuesses || 0) > (state.lastRejection || 0);
  // Reserve a batch for evidence collected beyond the broad opening clues.
  const first = base.count < 100 ? 3 : 6;
  const stalled =
    answers.slice(-4).filter((a) => normalizeAnswer(a.answer) === "UNKNOWN")
      .length >= 3;
  const spacing = state.searches === 1 && !stalled ? 10 : 6;
  const trigger =
    n >= first &&
    h.observations.length >= 2 &&
    weak &&
    (!state.lastSearch || n - state.lastSearch >= spacing || rejected) &&
    (state.searches || 0) < 3;
  const remote = engine.knowledgeSync?.enabled && (n === 0 || trigger);
  if (!remote && (!trigger || (!allowed && !useWeb))) return { state };
  const history = answers
    .map((a, turnIndex) => ({
      ...a,
      turnIndex,
      normalizedAnswer: normalizeAnswer(a.answer),
    }))
    .filter((a) => !spelling.has(a.attribute));
  const leaders = belief.leaders.slice(0, 6);
  const supports = (leader, a, positive) => {
    const code = pool.column(a.attribute)[leader.i];
    if (!code || a.normalizedAnswer === "UNKNOWN") return false;
    return (code > 0 === a.normalizedAnswer.endsWith("YES")) === positive;
  };
  const options = {
    category,
    knownAttributes: null,
    observations: history,
    knowledgeBase: engine.knowledgeBase,
    limit: 8,
  };
  const wiki = trigger && useWeb;
  const [synced, relations, comparisons] = await Promise.all([
    remote
      ? bounded(
          () =>
            engine.knowledgeSync.fetchCandidatesForTurn({
              category,
              observed: h.known,
              expanded: h.expanded,
              limit: 40,
            }),
          1300,
          [],
        )
      : [],
    wiki
      ? bounded(
          () => ext.searchByRelations({ category, attributes: h.known }),
          1800,
          {},
        )
      : {},
    wiki && n >= 8
      ? bounded(
          () =>
            ext.compareCatalogLeaders(
              leaders.map((l) => ({
                ...l,
                independentSupportClusters: history.filter((a) =>
                  supports(l, a, true),
                ).length,
                strongContradictions: history.filter(
                  (a) =>
                    ["YES", "NO"].includes(a.normalizedAnswer) &&
                    supports(l, a, false),
                ).length,
              })),
            ),
          1800,
          [],
        )
      : [],
  ]);
  const batch = Boolean(trigger && allowed);
  const result = batch
    ? await bounded(
        () =>
          engine.proposeFn(
            {
              category,
              answers,
              rejectedGuesses: session.rejectedGuesses,
              knownAttributes: h.known,
              currentLeaders: leaders.map(({ entity, probability }) => ({
                label: entity.label,
                probability,
              })),
              sourceCandidates: comparisons
                .slice(0, 4)
                .map((e) => ({
                  label: e.label,
                  text: e.metadata?.evidenceText,
                })),
              unresolvedDimensions: getAvailableQuestions(
                [...base.fields.keys()].filter(
                  (k) => !h.asked.has(k) && !spelling.has(k),
                ),
                h.known,
                category,
              )
                .filter(
                  (k) =>
                    !k.startsWith("origin_") &&
                    !facetQuestions[k] &&
                    leaders.some((l) => !pool.column(k)[l.i]),
                )
                .slice(0, 10),
              reasoningMode: "open_world",
            },
            {
              callGeminiFn: engine.callGeminiFn,
              callGroqFn: engine.callGroqFn,
              timeoutMs: 5900,
            },
          ),
        7000,
        null,
      )
    : null;
  const descriptions = wiki
    ? buildEvidenceQueries(category, history).slice(0, 1)
    : [];
  const titles = [
    ...new Set([
      ...(result?.candidates || []).map((c) => c.label),
      ...(result?.lookupTitles || []),
    ]),
  ].filter((label) => !base.names.has(lookupKey(label)));
  const references = titles.length
    ? await bounded(() => lookupTitles(category, titles), 650, [])
    : [];
  const unverified = titles.filter(
    (title) =>
      !references.some((ref) =>
        [ref.label, ...ref.aliases].some(
          (a) => lookupKey(a) === lookupKey(title),
        ),
      ),
  );
  const queries = [
    ...new Set([
      ...unverified,
      ...descriptions,
      ...(result?.searchQueries || []),
      ...titles,
    ]),
  ].slice(0, 2);
  const search =
    wiki && queries.length
      ? await bounded(
          () =>
            ext.searchAndRetrieve({
              ...options,
              queries,
              descriptiveQueries: descriptions,
              lookupTitles: titles,
            }),
          2000,
          [],
        )
      : [];
  const mentioned = [
    ...(result?.candidates || []).map((c) => c.label),
    ...(result?.lookupTitles || []),
  ];
  const existing = mentioned
    .map((label) => base.rows[base.names.get(lookupKey(label))])
    .filter(Boolean);
  const sources = [
    ...comparisons,
    ...search,
    ...(relations?.entities || []),
    ...references,
    ...existing,
    ...synced.filter(
      (e) => !base.ids.has(e.id) || e.metadata?.learnedAttributeKeys?.length,
    ),
  ].map((e) =>
    readSourceEvidence(
      e,
      history,
      (result?.sourceClaims || []).filter(
        (c) => normalizeKey(c.label) === normalizeKey(e.label),
      ),
    ),
  );
  const { entities, questions } = proposals(
    result,
    category,
    previous,
    sources,
    leaders,
  );
  return {
    didCallAi: batch && !result?.cacheHit,
    provider: result?.provider,
    fallbackUsed: Boolean(
      batch &&
        (!result || result.fallbackUsed || result.providerErrors?.length),
    ),
    state: {
      ...state,
      discoveredEntities: retained(base, entities, h, session.rejectedGuesses),
      bufferedQuestions: [
        ...(state.bufferedQuestions || []),
        ...questions,
      ].slice(-24),
      ...(trigger
        ? {
            lastSearch: n,
            searches: (state.searches || 0) + 1,
            lastRejection: session.wrongGuesses || 0,
          }
        : {}),
    },
  };
}
