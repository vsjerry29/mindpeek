import { directGraphFilters, graphQuestionKey, readGraphQuestionKey, relationQuestion } from "../knowledge/graphFacts.js";

// Collect bounded, data-derived alternatives before running the ordinary Bayesian selector.
// A Wikidata claim supports Yes. Missing claims are left unknown.
export async function collectCatalogQuestions(game, resolveLabels) {
  const questions = new Map();
  const add = (attribute, proposal, weight) => {
    if (game.expandedKnown[attribute]) return;
    const current = questions.get(attribute);
    questions.set(attribute, current ? { ...current, mass: current.mass + weight } : { ...proposal, attribute, mass: weight });
  };
  for (const { entity, probability } of game.candidates.getRanked(18)) {
    for (const [property, ids] of Object.entries(entity.relationships?.wikidata || {})) {
      for (const value of ids) {
        const attribute = graphQuestionKey(property, value);
        if (readGraphQuestionKey(attribute, game.category)) {
          add(attribute, {
            property, value, source: "wikidata_relation",
            category: game.category === "anything" ? entity.category : game.category,
          }, probability);
        }
      }
    }
    if ((game.answers?.length || 0) >= 4) {
      for (const [attribute, question] of Object.entries(entity.metadata?.creditQuestions || {})) {
        const director = attribute.startsWith("credit_director_");
        if (director ? game.expandedKnown.movie !== "YES" :
          game.expandedKnown.fictional !== "YES" && game.expandedKnown.human !== "NO") continue;
        const previous = game.answers.filter(item => item.attribute.startsWith(director ? "credit_director_" : "credit_work_"));
        if (previous.length >= 2 || previous.some(item => item.answer !== "NO")) continue;
        add(attribute, { question, source: "source_credit" }, probability);
      }
    }
    for (const [attribute, question] of Object.entries(entity.metadata?.learnedQuestions || {})) {
      if (typeof entity.attributes?.[attribute] === "boolean") {
        add(attribute, { question, source: "corroborated_play" }, probability);
      }
    }
  }
  const shortlist = [...questions.values()].sort((a, b) =>
    Math.min(b.mass, 1 - b.mass) - Math.min(a.mass, 1 - a.mass)
  ).slice(0, 12);
  const ids = [...new Set(shortlist.map(item => item.value).filter(Boolean))];
  const labels = ids.length && resolveLabels ? await resolveLabels(ids) : new Map();
  return shortlist.flatMap(item => {
    const question = item.question || relationQuestion(item.category || game.category, item.property, labels.get(item.value));
    return question ? [{
      question, attributeHint: item.attribute, topic: item.property || "learned_trait",
      _catalogSource: item.source,
    }] : [];
  });
}

export function planCatalogExpansion({ category, evidence, queried, answers, turnsSinceDiscovery, credibleLead }) {
  const facts = Object.keys(evidence.userFacts);
  const relations = facts.filter(attribute =>
    evidence.userFacts[attribute].answer === "YES" && readGraphQuestionKey(attribute, category)
  ).sort();
  const direct = Object.fromEntries(Object.entries(evidence.userFacts).map(([key, fact]) => [key, fact.answer]));
  const filters = answers >= 5 && !credibleLead && turnsSinceDiscovery >= 3 ? directGraphFilters(category, direct) : [];
  const relationSignature = relations.length ? "graph:" + relations.join(",") :
    filters.length ? "facts:" + filters.map(f => f.property + f.value).join(",").toLowerCase() : null;
  return {
    relationSignature: relationSignature && !queried.includes(relationSignature) ? relationSignature : null,
    // Expand even when the current pool still offers informative splits.
    unexplained: answers >= 8 && facts.length >= 4 && turnsSinceDiscovery >= 5 && !credibleLead,
  };
}
