import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { graphQuestionKey } from "../knowledge/graphFacts.js";

let index;
function getIndex() {
  if (!index)
    index = JSON.parse(
      gunzipSync(
        readFileSync(new URL("../knowledge/facets.json.gz", import.meta.url)),
      ),
    );
  return index;
}
export function publicEvidence(id) {
  return id?.startsWith("wd_Q") ? getIndex().all[id.slice(4)] : null;
}
export function describeEvidence(entity, property) {
  const row = publicEvidence(entity.metadata?.evidenceId || entity.id);
  if (!row) return null;
  for (const i of [0, 1]) {
    const value = row[i].includes(property)
      ? true
      : row[i].includes("!" + property)
        ? false
        : null;
    if (value !== null)
      return {
        id: entity.id,
        property,
        value,
        source: i ? "Wikipedia lead" : "Wikidata5M",
        status: i ? "inferred" : "sourced",
        confidence: i ? 0.76 : 0.94,
        observedAt: null,
        validAt: null,
      };
  }
  return null;
}

export function addCodes(row, fields, codes) {
  const evidence = publicEvidence(row.metadata?.evidenceId || row.id);
  if (!evidence) return;
  for (const i of [0, 1])
    for (const token of evidence[i]) {
      const positive = token[0] !== "!",
        key = positive ? token : token.slice(1);
      const j = fields.get(key);
      // Explicit knowledge has its own provenance. A weak learned or generated
      // prediction must not overwrite a direct public claim.
      if (
        j == null ||
        row.metadata?.conflicts?.includes(key) ||
        row.metadata?.notApplicable?.includes(key) ||
        (typeof row.attributes?.[key] === "boolean" &&
          !row.metadata?.provisionalAttributeKeys?.includes(key) &&
          !row.metadata?.learnedAttributeKeys?.includes(key))
      )
        continue;
      const signal = (positive ? 1 : -1) * (i ? 2 : 4);
      if (
        i === 0 ||
        !codes[j] ||
        row.metadata?.provisionalAttributeKeys?.includes(key)
      )
        codes[j] = signal;
      else if (Math.sign(codes[j]) !== Math.sign(signal)) codes[j] = 0;
    }
}

export function linksFor(row) {
  const links = publicEvidence(row.metadata?.evidenceId || row.id)?.[2];
  if (!links) return row;
  return {
    ...row,
    relationships: {
      ...row.relationships,
      wikidata: { ...links, ...row.relationships?.wikidata },
    },
  };
}
export function publicLabels(ids) {
  const labels = getIndex().labels;
  return new Map(ids.filter((q) => labels[q]).map((q) => [q, labels[q]]));
}

export function invertedLinks(rows) {
  const postings = new Map();
  rows.forEach((row, i) => {
    for (const [property, ids] of Object.entries(
      linksFor(row).relationships?.wikidata || {},
    )) {
      for (const id of ids) {
        const key = graphQuestionKey(property, id);
        if (!postings.has(key)) postings.set(key, []);
        postings.get(key).push(i);
      }
    }
  });
  return postings;
}
