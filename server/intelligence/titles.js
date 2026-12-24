import { closeSync, openSync, readSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { lookupKey } from "../knowledge/normalizer.js";
import { validateEntityForCategory } from "../knowledge/entityValidator.js";

// One compressed bucket per lookup. Verify the complete normalized name after
// routing. A collision or an ambiguous alias never establishes identity.
export const buckets = 1024;
export function bucket(key) {
  let value = 0;
  for (let i = 0; i < key.length; i++)
    value = (31 * value + key.charCodeAt(i)) % buckets;
  return value;
}
const path = new URL("../knowledge/titles.bin", import.meta.url);
const cache = new Map();
function readBlock(index) {
  if (cache.has(index)) return cache.get(index);
  const file = openSync(path, "r");
  try {
    const pair = Buffer.alloc(8);
    if (readSync(file, pair, 0, 8, index * 4) !== 8)
      throw Error("Truncated title directory");
    const start = pair.readUInt32LE(),
      size = pair.readUInt32LE(4) - start;
    if (size <= 0 || size > 4000000) throw Error("Invalid title block");
    const block = Buffer.alloc(size);
    if (readSync(file, block, 0, size, start) !== size)
      throw Error("Truncated title block");
    const result = JSON.parse(gunzipSync(block));
    if (cache.size >= 12) cache.delete(cache.keys().next().value);
    cache.set(index, result);
    return result;
  } finally {
    closeSync(file);
  }
}

export function lookupTitles(category, titles) {
  const out = new Map();
  for (const title of titles) {
    const key = lookupKey(title);
    if (key.length < 2) continue;
    const choices = [];
    for (const [
      c,
      id,
      label,
      summary,
      links,
      article,
      hits,
      translated,
    ] of readBlock(bucket(key))) {
      if (category !== "anything" && c !== category) continue;
      const aliases = [article, ...translated.split("|")].filter(Boolean);
      if (![label, ...aliases].some((name) => lookupKey(name) === key))
        continue;
      const entity = {
        category: c,
        id: "wd_Q" + id,
        label,
        aliases,
        attributes: {},
        metadata: {
          summary,
          links,
          hits,
          source: "wikimedia-title",
          trustLevel: "verified_external",
          sourceConfidence: 0.84,
          wikipediaTitle: article || label,
          sources: [{ name: "wikidata", id: "Q" + id }],
        },
      };
      if (validateEntityForCategory(entity, c).valid) choices.push(entity);
    }
    // Multiple people can share a name. Require a qualified article title.
    const exact = choices.filter(
      (e) => lookupKey(e.metadata.wikipediaTitle) === key,
    );
    const unique =
      choices.length === 1 ? choices[0] : exact.length === 1 ? exact[0] : null;
    if (unique) out.set(unique.id, unique);
  }
  return [...out.values()];
}
