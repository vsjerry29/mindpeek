import { getAvailableQuestions, isRedundant, meetsRequirements, propagateImplications } from "./questionGraph.js";
import {
  resolveCanonicalQuestion,
  validateSimpleQuestion,
} from "./questionLanguage.js";
import { OCCUPATION_QID_MAP, GENRE_QID_MAP, COUNTRY_QID_TO_ATTR } from "../knowledge/graphFacts.js";
import { canonicalizeAttributeKey } from "./questionRegistry.js";
import { detectQuestionIssue } from "../services/aiClient.js";

/**
 * Unified Question Quality Gate (V5).
 * Every candidate question — static KB, concept-space, fresh LLM, buffered, or recovery clarifier —
 * passes through this exact gate + canonical session history before reaching a player.
 */
// Keep graph IDs for discovery while sharing the question history.
function equivalentFact(key) {
  if (key === "birth_before_1950") return "historical";
  const [, property, id] = /^wd_(p106|p136|p17)_(q[0-9]+)$/.exec(key || "") || [];
  if (!id) return key;
  const qid = id.toUpperCase();
  return (property === "p106" ? OCCUPATION_QID_MAP[qid]?.[0] :
    property === "p136" ? GENRE_QID_MAP[qid] : COUNTRY_QID_TO_ATTR[qid]) || key;
}

export function evaluateQuestionQualityGate({
  question,
  attribute = null,
  category = "anything",
  answers = [],
  questionHistory = null,
  knownAttributes = {},
  conceptGain = 0,
  entityGain = 0,
  requireMeaningfulGain = false,
  enforceContinentHierarchy = false,
  autoSimplify = true,
}) {
  const simple = validateSimpleQuestion(question, { category, autoSimplify });
  if (!simple.valid) {
    return {
      valid: false,
      question: simple.simplified,
      reason: `language_gate_failed: ${simple.issues.join("; ")}`,
    };
  }

  const observed = {};
  for (const entry of answers) {
    const resolved = resolveCanonicalQuestion(entry.question, entry.attribute || entry.questionId, category);
    const key = resolved.canonicalId === "anime_character"
      ? resolved.attributeKey
      : canonicalizeAttributeKey(entry.attribute) || resolved.attributeKey;
    if (key) observed[key] = entry.answer;
  }
  const expanded = propagateImplications({ ...knownAttributes, ...observed });
  const cleanText = simple.simplified;
  const canonicalAttr = canonicalizeAttributeKey(attribute) || attribute;
  const canonRecord = resolveCanonicalQuestion(cleanText, canonicalAttr, category);
  if (Object.keys(expanded).some(key => key !== canonicalAttr && equivalentFact(key) === equivalentFact(canonicalAttr))) {
    return { valid: false, question: cleanText, reason: "equivalent_fact_already_asked" };
  }
  const dependencies = canonRecord.dependencies;
  const domainTraits = [canonicalAttr, canonRecord.canonicalId, ...dependencies].filter(Boolean);
  if (domainTraits.some((trait) =>
    !trait.startsWith("dyn_") && !trait.startsWith("concept_") &&
      !meetsRequirements(trait, expanded, category)
  ) || (
    (expanded.scientific_phenomenon === "YES" || expanded.psychological_effect === "YES") &&
    !domainTraits.some((trait) => meetsRequirements(trait, expanded, category))
  )) {
    return { valid: false, question: cleanText, reason: "question_domain_excluded" };
  }

  // Enforce attribute-level constraint propagation when attribute key is known cleanly
  if (canonicalAttr && !/^dyn_\d+/.test(canonicalAttr) && !canonicalAttr.startsWith("concept_")) {
    if (isRedundant(canonicalAttr, expanded)) {
      return {
        valid: false,
        question: cleanText,
        reason: `attribute_redundant:${canonicalAttr}`,
      };
    }
  }

  // Enforce full semantic, category, evidence, compound-dependency, Don't Know & duplicate check
  const semanticIssue = detectQuestionIssue(cleanText, answers, expanded, category, {
    attributeHint: canonicalAttr,
    questionHistory,
    allowContinentBeforeCountryCheck: enforceContinentHierarchy,
  });
  if (semanticIssue) {
    return {
      valid: false,
      question: cleanText,
      reason: semanticIssue,
    };
  }

  // Check if any unresolved traits exist when meaningful gain is required
  if (requireMeaningfulGain && conceptGain <= 0.005 && entityGain <= 0.005) {
    const hasNovelDynamicIntent = dependencies.length === 0;
    if (!hasNovelDynamicIntent) {
      return {
        valid: false,
        question: cleanText,
        reason: "zero_information_value",
      };
    }
  }

  return {
    valid: true,
    question: cleanText,
    canonicalId: canonRecord.canonicalId,
    canonicalIntent: canonRecord.canonicalId,
    semanticPredicate: canonRecord.semanticPredicate,
    relationship: canonRecord.relationship,
    geoInfo: canonRecord.geoInfo,
    simplicityScore: simple.simplicityScore,
    wordCount: simple.wordCount,
  };
}

/**
 * Returns remaining deterministic attributes that ALSO pass the unified quality gate.
 */
export function getGateValidatedStaticAttributes({
  attributes,
  knownAttributes,
  category,
  answers,
  getQuestionTextFn,
}) {
  const avail = getAvailableQuestions(attributes, knownAttributes, category);
  return avail.filter((attr) => {
    const text = getQuestionTextFn(attr, category);
    return evaluateQuestionQualityGate({
      question: text,
      attribute: attr,
      category,
      answers,
      knownAttributes,
    }).valid;
  });
}
