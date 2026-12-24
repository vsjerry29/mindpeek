// Offline refresh. Inputs are public Wikimedia data, independent of gameplay.
// See MISSION.md for source and acquisition details. Never read player data.
import { readFileSync, createReadStream, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { gzipSync } from "node:zlib";
import { join } from "node:path";
import { lookupKey } from "../knowledge/normalizer.js";
import { bucket, buckets } from "./titles.js";
const folder = process.argv[2];
const lines = (file) =>
  createInterface({
    input: createReadStream(join(folder, file)),
    crlfDelay: Infinity,
  });
const index = new Map(),
  tail = new Map();
const nouns = new Map(
  Object.entries(
    JSON.parse(readFileSync(join(folder, "english-nouns.json"), "utf8")),
  ),
);
function select(id, n, label, description, title, hits, aliases, translated) {
  if (
    !label ||
    !description ||
    label.length > 65 ||
    /[[\]{}|<>]/.test(label) ||
    !/[a-zA-Z]/.test(label) ||
    /Wikimedia|disambiguation|list of|template|surname|given name|Wikipedia|^year\b|Wiktionary|encyclopedia|^article /i.test(
      description,
    )
  )
    return;
  const regional =
    translated ||
    /\b(Indian|Tamil|Telugu|Hindi|Malayalam|Bengali|Kannada|Sri Lankan|Pakistani|Bangladeshi|Nepalese)\b/i.test(
      description,
    );
  const d = (description + " " + (title.slice(label.length) || ""))
    .toLowerCase()
    .replace(/[()]/g, " ");
  const noun = title === label ? nouns.get(label.toLowerCase()) : null;
  // Prefer explicit geographical heads over incidental tokens (a city may
  // be described as a manufacturing centre or a former royal residence).
  const location =
    /^(?:(?:a|an|the|historic|large|largest|capital|major|important|national|public|former|ancient|small|coastal|port|metropolitan|urban|administrative|tourist|famous|notable|independent|autonomous|populated|sovereign|second.largest|third.largest|fourth.largest|[a-z-]+an) ){0,4}(?:city|town|municipality|capital|island|peninsula|coast|mountain|lake|river|beach|temple|district|hill station|shrine|country|archipelago|territory|metropolis|village|waterfall|bridge|monument|palace|cathedral|national park|ocean|fort|sea)\b/.test(
      d,
    );
  const category = location
    ? "places"
    : noun?.[0] ||
      (/\b(fictional (?:character|person|protagonist|supervillain)|comic strip|animated character|cartoon character|anime character|character created|literary character|fictional|character (in|of|from)|comic book character|superhero)\b/.test(
        d,
      )
        ? "characters"
        : /\b(film|movie|cinema|animated|sitcom|miniseries|streaming series|television program|tv show|television drama|television series|television show|drama series|web series|tv series)\b/.test(
              d,
            ) &&
            !/\b(actor|director|actress|producer|writer|composer|critic|artist|maker|filmmaker|company|award|festival|studio|editor|performer|cinematographer|genre|character|list|industry|singer|score|soundtrack)\b/.test(
              d,
            )
          ? "movies"
          : /\b(company|firm|brand|corporate group|cooperative|trademark|consumer electronics|e.commerce|corporate|food processing|telecommunications|business group|fashion house|restaurant|supermarket|sports club|holding|start.up|supplier|organization|retail chain|sportswear|consumer goods|product line|label|healthcare|franchise|luxury|automobile|car maker|sports equipment|subsidiary|chains|foodservice|trading name|industrial group|industrial conglomerate|merchant|airways|online store|television network|fast food|proprietary software|consumer products|supplier of|provider|retail|retailer|service|platform|app|streaming|business|website|chain|manufacturer|operator|maker of|factory|developer of|corporation|multinational|automaker|manufacturer|chain of|airline|football club|conglomerate|retailer|enterprise|software company|bank based|fast.food chain)\b/.test(
                d,
              )
            ? "brands"
            : /\b(dish|beverage|dessert|sweet|snack|cuisine|sauce|bread|pastry|drink|dairy product|soup|salad|candy|food|smoothie|tortilla|delicacy|edible|porridge|paste|spread|cake|pudding|sandwich|dip|vegetable|curry|flatbread|pancake|rice cake|fruit|sandwich|cheese|ice cream|biscuit|stew|noodle|confectionery|dumpling|flatbread|cocktail|spice|pasta)\b/.test(
                  d,
                )
              ? "food"
              : /\b(mammal|animal|amphibian|reptile|bird|fish|shark|snake|lizard|insect|spider|carnivoran|primate|marsupial|rodent|frog|bear|whale|crustacean|butterfly|eagle|arthropod|crocodilian|mollusc|turtle|deer|jellyfish|dolphin|parrot|fox|cat|dog|horse|penguin|owl|beetle|bat|monkey|bovid|ape|arachnid|salamander|waterfowl|cephalopod|fauna|amphibians|vertebrate|ungulate|cattle|snail|poultry|predator|canid|feline|canine|porpoise|raptor|arachnid|butterfly|crab|freshwater fish|pachyderm|pelagic fish|water bird|tropical bird)s?\b/.test(
                    d,
                  ) && !/\b(plant|tree|game|breed|genus|musician)\b/.test(d)
                ? "animals"
                : /\b(actor|actress|director|writer|poet|dramatist|author|singer|musician|cricketer|politician|player|athlete|footballer|president|poet|journalist|comedian|activist|composer|author|scientist|physicist|mathematician|boxer|painter|artist|entrepreneur|lawyer|philosopher|architect|king|queen|emperor|inventor|goddess|deity|businessman|dancer|filmmaker|swimmer|sprinter|youtuber|engineer|rapper|performer|novelist|model|guitarist|tennis player|chef)\b/.test(
                      d,
                    )
                  ? "characters"
                  : /\b(country|sovereign state|capital (?:city|of)|city|island|metropolis|town|sanctuary|church|shrine|region|valley|district|destination|bay|waterfall|geographic feature|port|protected area|garden|continent|province|hill station|metropolitan area|municipality|municipal corporation|state capital|archipelago|mountain|river|temple|volcano|lake|ocean|waterfall|monument|museum|national park|palace|beach|cathedral|mosque|tower|landmark|bridge|desert|fortress|historic site|valley|waterfalls)\b/.test(
                        d,
                      )
                    ? "places"
                    : /\b(tool|device|instrument|machine|appliance|utensil|vehicle|furniture|equipment|clothing|garment|weapon|chemical element|container|object|accessory|apparatus|household appliance|electrical appliance|headgear|spectacles|paper product|hand tool|writing material|commodity|stationery|supply|optical|electrical device|fabric|vehicle part|personal accessory|footwear|keyboard|implement|apparatus|toy|material|fabric|cleaning|brush|cookware|kitchenware|oven|cutlery|container|item|personal care|utensil|household|percussion|chordophone|accessory|gadget|dishware|instrumentation|technology|electronic|computer hardware)\b/.test(
                          d,
                        )
                      ? "objects"
                      : /\b(effect|process|theory|game|concept|phenomenon|bias|event|revolution|war|festival|holiday|law|interaction|weather|puzzle|observance|cultural|religious|custom|sport|principle|tradition|emotion|practice|belief|technique|activity|philosophy|paradox|movement|celebration|force|property|season|condition|system|discipline|religion|science)\b/.test(
                            d,
                          )
                        ? "anything"
                        : "");
  // Thresholds apply to entire domains. The three anonymous traffic samples
  // supplement sitelinks to include regional and recently popular articles.
  if (!category && (n < 65 || hits < 8)) return;
  const threshold = {
    characters: 55,
    places: 62,
    movies: 24,
    objects: 18,
    food: 12,
    brands: 18,
    animals: 23,
    anything: 40,
  };
  const readership = {
    characters: 220,
    places: 100,
    movies: 110,
    objects: 45,
    food: 20,
    brands: 55,
    animals: 50,
    anything: 130,
  };
  const local = {
    characters: 38,
    places: 28,
    movies: 15,
    objects: 9,
    food: 4,
    brands: 8,
    animals: 18,
    anything: 18,
  };
  const outside =
    !noun &&
    n < threshold[category] &&
    hits < readership[category] &&
    !(regional && hits >= local[category]);
  if (
    outside &&
    !regional &&
    n < 15 &&
    hits < 24 &&
    !["objects", "food"].includes(category)
  )
    return;
  if (/^\d+$/.test(label) || (/^(?:genus|family|order) of /.test(d) && n < 35))
    return;
  if (category === "animals" && n < 35 && /^[A-Z][a-z]+ [a-z]+$/.test(label))
    return;
  const alternate = [];
  // A description can support multiple types. Keep one QID, admitting it
  // to a second domain only when the article supplies evidence.
  if (
    category !== "places" &&
    /\b(?:capital city|city in|hill station|island in|temple in|shrine in|beach in|village in|district of|metropolis|mountain in|port city|town in|municipality in|regional capital)\b/.test(
      d,
    )
  )
    alternate.push("places");
  if (
    category !== "objects" &&
    /\b(?:instrument|tool|equipment|appliance|implement|device|utensil)\b/.test(
      d,
    )
  )
    alternate.push("objects");
  if (
    category !== "brands" &&
    /\b(?:company|brand|corporation|retailer|manufacturer)\b/.test(d)
  )
    alternate.push("brands");
  if (outside) {
    // Secondary source for article hints. This does not become part of the
    // initial belief and cannot be consulted with a player's secret.
    tail.set(id, [
      category,
      id,
      label,
      description.slice(0, 130),
      n,
      title === label ? "" : title,
      Math.min(5000, hits),
      aliases || "",
    ]);
    return;
  }
  index.set(id, [
    category || "anything",
    id,
    label,
    description.slice(0, 150),
    n,
    title === label ? "" : title,
    Math.min(5000, hits),
    aliases || "",
    noun?.[1] || null,
    alternate,
  ]);
}
for await (const line of lines("english.tsv")) {
  const [id, n, label, d, t, hits, aliases, regional] = line.split("\t");
  select(+id, +n, label, d, t, +hits, aliases, regional === "true");
}
const reserve = [...tail.values()].sort(
  (a, b) => a[0].localeCompare(b[0]) || b[4] - a[4],
);
console.log(
  "Title lookup",
  Object.fromEntries(
    Object.entries(Object.groupBy(reserve, (v) => v[0])).map(([k, v]) => [
      k,
      v.length,
    ]),
  ),
);
const partitions = Array.from({ length: buckets }, () => []);
for (const row of reserve) {
  const keys = [row[2], row[5], ...row[7].split("|")]
    .filter(Boolean)
    .map(lookupKey);
  for (const i of new Set(keys.map(bucket))) partitions[i].push(row);
}
const header = Buffer.alloc((buckets + 1) * 4);
let offset = header.length;
const blocks = partitions.map((rows, i) => {
  header.writeUInt32LE(offset, i * 4);
  const block = gzipSync(JSON.stringify(rows));
  offset += block.length;
  return block;
});
header.writeUInt32LE(offset, 4 * buckets);
writeFileSync(
  new URL("../knowledge/titles.bin", import.meta.url),
  Buffer.concat([header, ...blocks]),
);
const data = [...index.values()].sort(
  (a, b) => a[0].localeCompare(b[0]) || b[4] - a[4],
);
console.log(
  Object.fromEntries(
    Object.entries(Object.groupBy(data, (v) => v[0])).map(([k, v]) => [
      k,
      v.length,
    ]),
  ),
);
writeFileSync(
  new URL("../knowledge/search.json.gz", import.meta.url),
  gzipSync(JSON.stringify(data), { level: 9 }),
);
