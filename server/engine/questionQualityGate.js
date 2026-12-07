import { getAvailableQuestions, isRedundant, meetsRequirements, propagateImplications } from "./questionGraph.js";
import {
  extractQuestionTraitDependencies,
  resolveCanonicalQuestion,
  validateSimpleQuestion,
} from "./questionLanguage.js";
import { canonicalizeAttributeKey } from "./questionRegistry.js";
import { detectQuestionIssue } from "../services/aiClient.js";

/**
 * Unified Question Quality Gate (V5).
 * Every candidate question — static KB, concept-space, fresh LLM, buffered, or recovery clarifier —
 * passes through this exact gate + canonical session history before reaching a player.
 */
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

  const expanded = propagateImplications(knownAttributes);
  const cleanText = simple.simplified;
  const canonicalAttr = canonicalizeAttributeKey(attribute) || attribute;
  const canonRecord = resolveCanonicalQuestion(cleanText, canonicalAttr, category);

  // Enforce attribute-level constraint propagation when attribute key is known cleanly
  if (canonicalAttr && !/^dyn_\d+/.test(canonicalAttr) && !canonicalAttr.startsWith("concept_")) {
    if (isRedundant(canonicalAttr, expanded)) {
      return {
        valid: false,
        question: cleanText,
        reason: `attribute_redundant:${canonicalAttr}`,
      };
    }
    if (!meetsRequirements(canonicalAttr, expanded, category)) {
      return {
        valid: false,
        question: cleanText,
        reason: `attribute_hierarchy_excluded:${canonicalAttr}`,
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
    const deps = extractQuestionTraitDependencies(cleanText);
    const hasNovelDynamicIntent = deps.length === 0;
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
