import { installIntelligenceViews } from "./migration.js";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { normalizeKey, lookupKey } from "../knowledge/normalizer.js";
import { getCategoryAttributes } from "../engine/questionGraph.js";
import { addCodes, invertedLinks } from "./evidenceIndex.js";
import { domainKeys } from "./facets.js";
import { derive, assertion, special } from "./ontology.js";
import { mergeEntityRecords } from "../knowledge/externalRetriever.js";

let search;
function* secondary(category) {
  search ??= JSON.parse(
    gunzipSync(
      readFileSync(new URL("../knowledge/search.json.gz", import.meta.url)),
    ),
  );
  for (const [
    c,
    id,
    label,
    summary,
    links,
    title,
    hits,
    translations,
    ancestors,
    alternate,
  ] of search) {
    if (
      category !== "anything" &&
      c !== category &&
      !alternate?.includes(category)
    )
      continue;
    yield {
      category: category === "anything" ? c : category,
      id: "wd_Q" + id,
      label,
      aliases: [title, ...(translations || "").split("|")].filter(Boolean),
      metadata: {
        summary,
        wikipediaTitle: title || label,
        links,
        hits,
        ancestors,
        source: "wikidata-search",
        trustLevel: "verified_external",
        sourceConfidence: 0.87,
      },
      attributes: {},
    };
  }
}

const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
export const spelling = new Map(
  [
    ["words", "have more than one word"],
    ["start", "start with a vowel"],
    ["end", "end with a vowel"],
    ["half", "start with a letter from A to M"],
    ["repeat", "contain a repeated letter"],
    ["number", "contain a number"],
    ...[4, 6, 8, 10, 12, 16].map((n) => [
      "length_" + n,
      "have more than " + n + " letters",
    ]),
    ...[...alphabet].map((letter) => [
      "has_" + letter.toLowerCase(),
      "contain the letter " + letter,
    ]),
  ].map(([key, q]) => [
    "spelling_" + key,
    "Does the English name or title " + q + "?",
  ]),
);

function nameSignals(name) {
  const letters = name
    .normalize("NFD")
    .toUpperCase()
    .replace(/[^A-Z]/g, "");
  if (!letters || /[^\p{Script=Latin}\p{N}\p{M}\s\p{P}\p{S}]/u.test(name))
    return [];
  const chars = new Set(letters);
  return [
    /\s/.test(name.trim()),
    /[AEIOU]/.test(letters[0]),
    /[AEIOU]/.test(letters.at(-1)),
    letters[0] <= "M",
    chars.size < letters.length,
    /\d/.test(name),
    ...[4, 6, 8, 10, 12, 16].map((n) => letters.length > n),
    ...[...alphabet].map((l) => chars.has(l)),
  ];
}

export function prior(row) {
  const m = row.metadata || {};
  if (m.source === "wikidata-search")
    return (
      0.5 +
      Math.pow(Math.min(240, m.links) / 40, 1.65) +
      Math.log1p(m.hits || 0) ** 2 / 3
    );
  if (m.trustLevel === "provisional") return 1;
  return (
    (1 + Math.exp((Math.min(100, Number(m.popularity) || 0) - 45) / 15)) *
    (1 + Math.log1p(m.hits || 0) / 4 + Math.min(240, m.links || 0) / 180)
  );
}

function encode(row, fields) {
  const facts = derive(row),
    codes = new Int8Array(fields.size);
  for (const key of new Set([
    ...Object.keys(facts),
    ...Object.keys(row.attributes || {}),
  ])) {
    const j = fields.get(key);
    if (j == null) continue;
    const a = assertion(row, key, facts, true);
    if (a.value === null) continue;
    codes[j] =
      (a.value ? 1 : -1) *
      (a.confidence >= 0.94
        ? 4
        : a.confidence >= 0.83
          ? 3
          : a.confidence >= 0.7
            ? 2
            : 1);
  }
  addCodes(row, fields, codes);
  // A legal suffix is rarely part of a spoken brand name.
  const display =
    row.category === "brands"
      ? row.label.replace(
          /,?\s+(?:Inc\.?|LLC|Ltd\.?|AG|plc|Corporation|Company|Group|Limited|Holdings|Co\.?)$/i,
          "",
        )
      : row.label;
  const name = nameSignals(display);
  let i = 0;
  for (const key of spelling.keys()) {
    if (name.length) codes[fields.get(key)] = name[i++] ? 5 : -5;
  }
  return codes;
}

function register(names, key, i) {
  if (!key) return;
  if (!names.has(key)) names.set(key, i);
  else if (names.get(key) !== i) names.set(key, -1);
}
function makePool(storage, category) {
  const rows = [],
    ids = new Map(),
    names = new Map(),
    localLabels = new Map();
  const add = (row) => {
    const i = rows.length;
    rows.push(row);
    ids.set(row.id, i);
    for (const n of [row.label, ...(row.aliases || [])])
      register(names, lookupKey(n), i);
  };
  const query =
    category === "anything"
      ? "SELECT * FROM entities"
      : "SELECT * FROM entities WHERE category=?";
  const localRows = [],
    occurrences = new Map();
  for (const raw of storage.database
    .prepare(query)
    .iterate(...(category === "anything" ? [] : [category]))) {
    const entity = storage.deserializeEntity(raw, { category });
    if (!entity) continue;
    localRows.push(entity);
    const key = entity.category + "::" + normalizeKey(entity.label);
    occurrences.set(key, (occurrences.get(key) || 0) + 1);
  }
  for (const entity of localRows) {
    const key = entity.category + "::" + normalizeKey(entity.label);
    const prev = localLabels.get(key);
    if (
      prev != null &&
      occurrences.get(key) === 2 &&
      (entity.id.startsWith("seed_") || rows[prev].id.startsWith("seed_"))
    ) {
      const old = rows[prev];
      rows[prev] = entity.id.startsWith("seed_")
        ? mergeEntityRecords(entity, old)
        : mergeEntityRecords(old, entity);
      ids.set(entity.id, prev);
      const linked = [entity, old].find((e) => e.id.startsWith("wd_Q"));
      if (linked) rows[prev].metadata.evidenceId = linked.id;
      for (const n of rows[prev].aliases || [])
        register(names, lookupKey(n), prev);
      continue;
    }
    localLabels.set(key, rows.length);
    add(entity);
  }
  const count = rows.length;
  const waiting = new Map();
  for (const row of secondary(category)) {
    if (ids.has(row.id)) {
      const local = rows[ids.get(row.id)];
      if (local.category === row.category)
        local.metadata = {
          ...local.metadata,
          evidenceId: row.id,
          ancestors: row.metadata.ancestors || local.metadata.ancestors,
          links: row.metadata.links,
          hits: row.metadata.hits,
        };
      for (const label of row.aliases)
        register(names, lookupKey(label), ids.get(row.id));
      continue;
    }
    const key = row.category + "::" + normalizeKey(row.label);
    const i = localLabels.get(key);
    if (
      occurrences.get(key) === 1 &&
      i != null &&
      rows[i].id.startsWith("seed_") &&
      !rows[i].metadata?.evidenceId
    ) {
      // A seed may share its title with several people or adaptations. Wait
      // until the end of the scan to resolve the join, preserving homonyms.
      if (!waiting.has(i)) waiting.set(i, []);
      waiting.get(i).push(row);
    } else add(row);
  }
  for (const [i, matches] of waiting) {
    const local = rows[i];
    const title = lookupKey(local.metadata?.wikipediaTitle || local.label);
    const exact = matches.filter(
      (e) => lookupKey(e.metadata.wikipediaTitle) === title,
    );
    if (exact.length !== 1) {
      for (const row of matches) add(row);
      continue;
    }
    const match = exact[0];
    local.metadata = {
      ...local.metadata,
      evidenceId: match.id,
      links: match.metadata.links,
      hits: match.metadata.hits,
      ancestors: match.metadata.ancestors || local.metadata?.ancestors,
    };
    ids.set(match.id, i);
    for (const name of match.aliases) register(names, lookupKey(name), i);
    for (const row of matches) if (row !== match) add(row);
  }
  const fields = new Map(
    [
      ...new Set([
        ...getCategoryAttributes(category),
        ...Object.keys(special).filter(
          (k) =>
            category === "anything" ||
            (k === "chemical_element" && category === "objects"),
        ),
        ...(category === "anything"
          ? Object.values(domainKeys).flat()
          : domainKeys[category] || []),
        ...spelling.keys(),
      ]),
    ].map((key, j) => [key, j]),
  );
  const columns = Array.from(fields, () => new Int8Array(rows.length));
  const priors = Float64Array.from(rows, prior);
  for (const { entity, rounds } of storage.database
    .prepare("SELECT entity,rounds FROM v4_repeat_targets WHERE category=?")
    .all(category)) {
    const i = ids.get(entity);
    if (i != null) priors[i] *= 1 + Math.min(0.3, Math.log1p(rounds) * 0.07);
  }
  const totals = new Map();
  let first = 0,
    second = 0;
  rows.forEach((row, i) => {
    const group = (i < count ? "local:" : "search:") + row.category;
    totals.set(group, (totals.get(group) || 0) + priors[i]);
    const codes = encode(row, fields);
    for (let j = 0; j < codes.length; j++) columns[j][i] = codes[j];
  });
  // With no category supplied, give broad domains equal prior mass so
  // importing more names in one domain cannot drown out entire branches.
  for (let i = 0; i < rows.length; i++) {
    if (category === "anything")
      priors[i] /= totals.get(
        (i < count ? "local:" : "search:") + rows[i].category,
      );
    if (i < count) first += priors[i];
    else second += priors[i];
  }
  // A mixture of local and external recall protects both the long tail and the
  // player's likely head choices. Indexed status is never inferred from a game.
  for (let i = 0; i < rows.length; i++)
    priors[i] *= i < count ? 0.62 / first : 0.38 / second;
  return {
    rows,
    ids,
    names,
    count,
    priors,
    fields,
    columns,
    postings: invertedLinks(rows),
  };
}

export class Catalog {
  constructor(storage) {
    installIntelligenceViews(storage.database);
    this.storage = storage;
    this.pools = new Map();
  }
  get(category) {
    const version = this.storage.database
      .prepare("PRAGMA data_version")
      .get().data_version;
    const rev = version + ":" + (this.storage.entityRevision || 0);
    if (rev !== this.rev) {
      this.pools.clear();
      this.rev = rev;
    }
    if (!this.pools.has(category))
      this.pools.set(category, makePool(this.storage, category));
    return this.pools.get(category);
  }
}

// A game may add rows and amend uncertain cells. All affected columns are
// private to that turn. A second player never inherits an unverified prediction.
export function view(pool, discoveries = [], rejections = []) {
  const { fields, columns, names, ids } = pool;
  const changes = new Map(),
    extra = new Map(),
    positions = new Map();
  const rows = discoveries.length ? pool.rows.slice() : pool.rows;
  for (const entity of discoveries) {
    let i = ids.get(entity.id) ?? extra.get(entity.id);
    if (i == null && !entity.id.startsWith("wd_"))
      i = names.get(lookupKey(entity.label));
    if (i == null || i < 0) {
      i = rows.length;
      rows.push(entity);
      extra.set(entity.id, i);
    } else rows[i] = mergeEntityRecords(rows[i], entity);
    positions.set(entity.id, i);
    changes.set(i, encode(rows[i], fields));
  }
  const excluded = new Set();
  for (const label of rejections) {
    const i = names.get(lookupKey(label));
    if (i >= 0) excluded.add(i);
    for (let j = 0; j < rows.length; j++)
      if (normalizeKey(rows[j].label) === normalizeKey(label)) excluded.add(j);
  }
  const cache = new Map();
  const column = (key) => {
    if (cache.has(key)) return cache.get(key);
    const j = fields.get(key);
    if (j != null && !changes.size) return columns[j];
    const values = new Int8Array(rows.length);
    if (j == null) {
      const posted = pool.postings.get(key);
      if (posted) for (const i of posted) values[i] = 4;
      const scan = (r, i) => {
        if (key.startsWith("wd_")) {
          const [, prop, id] = key.toUpperCase().split("_");
          if (r.relationships?.wikidata?.[prop]?.includes(id)) {
            values[i] = 4;
            return;
          }
        }
        if (typeof r.attributes?.[key] !== "boolean") return;
        const a = assertion(r, key, {});
        if (a.value !== null)
          values[i] = (a.value ? 1 : -1) * (a.confidence > 0.8 ? 3 : 1);
      };
      if (posted) for (const i of changes.keys()) scan(rows[i], i);
      else rows.forEach(scan);
    } else {
      values.set(columns[j]);
      for (const [i, codes] of changes) values[i] = codes[j];
    }
    cache.set(key, values);
    return values;
  };
  return {
    rows,
    column,
    positions,
    excluded,
    fields,
    priors: pool.priors,
    local: pool.count,
  };
}
