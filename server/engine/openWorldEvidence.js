import { resolveCorrelationGroup } from "./probability.js";

const SEARCH_DOMAIN = {
  characters: "person", animals: "animal", objects: "object", places: "place",
  movies: "film", brands: "brand", food: "food",
};

const QUESTION_WORDS = new Set(
  "a an the is are was were do does did can could has have had it its this that you your something character they them their he she him her people use used known usually often mainly mostly ever really also kind type".split(" ")
);
const NEGATION = /\b(?:not|never|neither|without|no)\b|n[’']t\b/i;

function clueTokens(text) {
  return (String(text || "").toLowerCase().match(/[\p{L}\p{N}]+/gu) || [])
    .filter(word => word.length > 1 && !QUESTION_WORDS.has(word));
}

function normalizePassage(text) {
  return String(text || "").normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase();
}

export function selectEvidencePassages(text, history) {
  const clues = history.filter(clue => clue.normalizedAnswer === "YES")
    .map(clue => clueTokens(clue.question)).filter(tokens => tokens.length >= 2);
  return String(text || "").split(/(?<=[.!?])\s+|\n+/u)
    .map(passage => {
      const tokens = new Set(clueTokens(passage));
      return {
        passage,
        score: clues.reduce((score, clue) =>
          score + (clue.every(word => tokens.has(word)) ? clue.length : 0), 0),
      };
    }).filter(item => item.score > 0).sort((a, b) => b.score - a.score)
    .slice(0, 6).map(item => item.passage).join("\n").slice(0, 1200);
}

export function buildEvidenceQueries(category, history) {
  const positives = history
    .filter(clue => clue.normalizedAnswer === "YES" && !NEGATION.test(clue.question))
    .map(clue => ({
      ...clue,
      tokens: [...new Set(clueTokens(clue.question))].slice(0, 6),
      group: resolveCorrelationGroup(clue.attribute),
    }))
    .filter(clue => clue.tokens.length > 0)
    .sort((a, b) => b.tokens.join("").length - a.tokens.join("").length || b.turnIndex - a.turnIndex);

  const selected = [];
  const groups = new Set();
  for (const clue of positives) {
    if (groups.has(clue.group)) continue;
    selected.push(clue);
    groups.add(clue.group);
    if (selected.length === 3) break;
  }
  if (selected.length === 0 || (selected.length === 1 && selected[0].tokens.length < 3)) return [];
  const domain = SEARCH_DOMAIN[category];
  const query = (clues, includeDomain) => [...new Set([
    ...clues.flatMap(clue => clue.tokens),
    ...(domain && includeDomain ? [domain] : []),
  ])].join(" ");
  return [...new Set([
    query(selected, true),
    query(selected.slice(0, 2), false),
  ])].filter(value => value.split(" ").length >= 3);
}

// Match phrases from asked questions against source passages. Missing mentions stay unknown.
export function readSourceEvidence(entity, history, claims = []) {
  const source = entity.metadata?.evidenceText;
  if (!source) return entity;
  const passages = source.split(/(?<=[.!?])\s+|\n+/u);
  const attributes = { ...entity.attributes };
  const attributeReliability = { ...entity.metadata?.attributeReliability };
  const sourceEvidence = new Set(entity.metadata?.sourceEvidence);
  const asked = new Map(history.filter(clue => clue.attribute && clue.question)
    .map(clue => [clue.attribute, clue]));
  for (const [attribute, clue] of asked) {
    if (typeof attributes[attribute] === "boolean" || NEGATION.test(clue.question)) continue;
    const tokens = clueTokens(clue.question);
    if (tokens.length < 2) continue;
    const phrase = tokens.join(" ");
    const hasPhrase = passages.some(passage =>
      !NEGATION.test(passage) && ` ${clueTokens(passage).join(" ")} `.includes(` ${phrase} `)
    );
    if (hasPhrase) {
      attributes[attribute] = true;
      attributeReliability[attribute] = 0.84;
      sourceEvidence.add(attribute);
    }
  }
  const normalizedSource = normalizePassage(source);
  for (const { attribute, value, quote } of claims) {
    if (!asked.has(attribute) || typeof value !== "boolean" || typeof entity.attributes?.[attribute] === "boolean") continue;
    const passage = normalizePassage(quote);
    if (passage.length < 20 || !normalizedSource.includes(passage)) continue;
    attributes[attribute] = value;
    attributeReliability[attribute] = 0.86;
    sourceEvidence.add(attribute);
  }
  return {
    ...entity, attributes,
    metadata: { ...entity.metadata, attributeReliability, sourceEvidence: [...sourceEvidence] },
  };
}
