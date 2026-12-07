import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { backup, DatabaseSync } from "node:sqlite";
import { createMindPeekApp } from "../index.js";

// Player answers are independent of the engine's database and verified profiles.
const cases = [
  {
    category: "characters", target: "Hypatia", aliases: ["Hypatia of Alexandria"],
    yes: "human human_species historical origin_africa origin_egypt philosopher mathematician lived_in_ancient_times",
    no: "fictional male alive athlete footballer cricketer actor director musician politician head_of_state superhero team_group",
    probably: "scientist writer", origins: "origin_africa origin_egypt",
  },
  {
    category: "animals", target: "Olm", aliases: ["Proteus anguinus","human fish"],
    yes: "animal amphibian aquatic wild_animal carnivore lays_eggs has_tail origin_europe cave_dwelling lives_in_fresh_water blind_animal adult_external_gills",
    no: "mammal bird reptile fish invertebrate larger_than_dog can_fly herbivore domestic_pet has_horns_antlers venomous_poisonous stripes_spots farm_animal climbs_trees forest_jungle fast_runner_swimmer spiral_horns mountain_animal",
    probably: "has_four_legs", origins: "origin_europe origin_slovenia origin_croatia origin_bosnia",
  },
  {
    category: "objects", target: "Planimeter", aliases: ["polar planimeter"],
    yes: "physical_object portable measuring_tool ancient_pre1900 measures_area mechanical_tool traces_outline measures_on_maps",
    no: "electronic larger_than_car musical_instrument household_item wearable kitchen_item wooden keeps_time outdoor_gear_item optical_lens writing_reading",
    probably: "metallic handheld construction_tool sharp_blade",
  },
  {
    category: "places", target: "Socotra", aliases: ["Socotra Island","Soqotra"],
    yes: "natural_feature island_place coastal_sea warm_tropical desert_dry origin_yemen indian_ocean_island unusual_native_plants",
    no: "human_made sovereign_country city water_body cold_climate capital_city religious_site big_population snow_winter near_major_river english_widely_spoken archipelago shares_island",
    probably: "popular_tourist_spot", origins: "origin_yemen",
  },
  {
    category: "movies", target: "The Lunchbox", aliases: ["Dabba"],
    yes: "movie live_action released_after_2010 genre_drama genre_romance urban_realistic_setting set_in_india filmed_in_india language_hindi language_english origin_asia origin_india multi_origin international_coproduction written_messages_plot food_deliveries_plot mistaken_delivery_plot",
    no: "tv_series animated released_before_1995 released_after_2020 genre_crime_gangster genre_scifi_fantasy genre_action_thriller genre_horror franchise_sequel language_tamil language_japanese language_korean origin_south_india",
    probably: "genre_comedy", origins: "origin_asia origin_india origin_europe origin_france origin_germany",
  },
  {
    category: "brands", target: "Moleskine", aliases: ["Moleskine SpA"],
    yes: "origin_europe origin_italy stationery_brand primarily_notebooks pocket_notebooks",
    no: "tech_brand apparel_brand food_brand automotive_brand outdoor_gear watch_jewelry founded_before_1970 video_games_brand sports_brand sells_online_digital named_after_founder beauty_personal_care media_entertainment_brand household_appliances enterprise_software_brand open_source_brand released_after_2010",
    probably: "luxury_segment everyday_affordable", origins: "origin_europe origin_italy",
  },
  {
    category: "food", target: "Khao soi", aliases: [],
    yes: "savory contains_meat cooked_hot spicy has_noodles_pasta street_food soup_or_stew origin_asia origin_thailand coconut_milk origin_southeast_asia",
    no: "sweet beverage contains_dairy fermented baked_bread_pastry has_rice eaten_with_hands eaten_cold contains_cheese vegetarian_friendly dessert_item steamed_food",
    probably: "seafood_dish deep_fried breakfast_food", origins: "origin_asia origin_thailand",
  },
  {
    category: "anything", target: "Leidenfrost effect", aliases: [],
    yes: "scientific_phenomenon heat_effect involves_liquid involves_vapor ancient_pre1900",
    no: "human human_species fictional animal physical_object psychological_effect movie tv_series multi_origin light_effect sound_effect motion_effect",
    probably: "abstract_concept",
  },
  {
    category: "animals", target: "Markhor", aliases: ["Capra falconeri","screw-horned goat"],
    yes: "animal mammal wild_animal larger_than_dog herbivore has_horns_antlers has_tail has_four_legs origin_asia origin_pakistan spiral_horns mountain_animal wild_goat steep_rocky_habitat multi_origin",
    no: "bird reptile amphibian fish invertebrate aquatic carnivore can_fly domestic_pet lays_eggs venomous_poisonous stripes_spots farm_animal climbs_trees fast_runner_swimmer cave_dwelling lives_in_fresh_water",
    probably: "lives_cold_places forest_jungle lives_in_groups", origins: "origin_asia origin_pakistan origin_afghanistan origin_india origin_china",
  },
  {
    category: "places", target: "Timor-Leste", aliases: ["East Timor","Democratic Republic of Timor-Leste"],
    yes: "sovereign_country island_place coastal_sea warm_tropical origin_asia origin_southeast_asia big_population shares_island recent_independence official_portuguese",
    no: "human_made city landmark water_body cold_climate capital_city religious_site snow_winter near_major_river english_widely_spoken desert_dry archipelago",
    probably: "popular_tourist_spot natural_feature", origins: "origin_asia origin_timor_leste",
  },
  {
    category: "food", target: "Dhokla", aliases: [],
    yes: "savory has_rice fermented street_food eaten_with_hands vegetarian_friendly breakfast_food origin_asia origin_india steamed_food",
    no: "beverage contains_meat baked_bread_pastry has_noodles_pasta contains_cheese soup_or_stew deep_fried seafood_dish dessert_item origin_south_india coconut_milk",
    probably: "sweet spicy cooked_hot eaten_cold contains_dairy", origins: "origin_asia origin_india",
  },
  {
    category: "brands", target: "Red Hat", aliases: ["Red Hat Inc","Red Hat Inc."],
    yes: "tech_brand origin_north_america origin_us enterprise_software_brand open_source_brand linux_distribution_brand paid_software_support",
    no: "apparel_brand food_brand automotive_brand outdoor_gear watch_jewelry founded_before_1970 video_games_brand sports_brand sells_online_digital named_after_founder beauty_personal_care media_entertainment_brand household_appliances luxury_segment sold_in_supermarkets stationery_brand released_after_2010",
    probably: "everyday_affordable", origins: "origin_north_america origin_us",
  },
];
const questionBudget = 24;
const normalizeName = (value) => String(value ?? "").normalize("NFD")
  .replace(/\p{Diacritic}/gu, "").toLowerCase().replace(/[^\p{Letter}\p{Number}]+/gu, " ").trim();

function answerer({ target, yes, no, probably, origins }) {
  const affirmative = new Set(yes.split(" "));
  const negative = new Set(no.split(" "));
  const tentative = new Set(probably.split(" "));
  const regionKeys = origins ? new Set(origins.split(" ")) : null;
  return (attribute) => {
    if (affirmative.has(attribute)) return "Yes";
    if (negative.has(attribute)) return "No";
    if (tentative.has(attribute)) return "Probably";
    if (regionKeys && attribute?.startsWith("origin_") && attribute !== "origin_unknown") {
      if (regionKeys.has(attribute)) {
        return target === "Markhor" && attribute === "origin_china" ? "Probably" : "Yes";
      }
      if (target !== "Socotra" || !["origin_asia", "origin_africa"].includes(attribute)) return "No";
    }
    return "Don't Know";
  };
}

async function playRound(subject, post) {
  const answerQuestion = answerer(subject);
  const correctNames = new Set([subject.target, ...subject.aliases].map(normalizeName));
  let turn = await post("start", { category: subject.category, requestId: randomUUID() });
  const { sessionId, sessionToken } = turn;
  const requests = new Set();
  const result = { target: subject.target, category: subject.category, questions: 0, wrongGuesses: [], repeats: 0 };
  while (turn.type === "question" || turn.type === "guess") {
    const input = { sessionId, sessionToken, turnId: turn.turnId, revision: turn.revision, requestId: randomUUID() };
    if (turn.type === "guess") {
      const confirmed = [turn.guess, turn.articleLabel].some((name) => correctNames.has(normalizeName(name)));
      if (!confirmed) result.wrongGuesses.push(turn.guess || turn.articleLabel);
      turn = await post("guess", { ...input, confirmed });
      if (confirmed) return { ...result, outcome: "correct" };
      continue;
    }
    if (result.questions >= questionBudget) return { ...result, outcome: "question budget" };
    if (requests.has(turn.questionId)) result.repeats++;
    requests.add(turn.questionId);
    result.questions++;
    turn = await post("answer", {
      ...input, questionId: turn.questionId, answer: answerQuestion(turn.attribute),
    });
  }
  return { ...result, outcome: turn.status || turn.type || "no guess" };
}

const databaseFile = path.resolve(process.argv[2] || "server/data/knowledge.db");
const temporaryDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "mindpeek-uncommon-"));
let server;
let appState;
try {
  const target = path.join(temporaryDirectory, "knowledge.db");
  const database = new DatabaseSync(databaseFile, { readOnly: true });
  try {
    await backup(database, target);
  } finally {
    database.close();
  }

  appState = createMindPeekApp({
    databasePath: ":memory:", knowledgeDatabasePath: target, disableRemoteSync: true,
    disableRateLimit: true, proposeFn: null, enableWikimediaDiscovery: false, imageLookupFn: async () => ({}),
  });
  server = await new Promise((resolve, reject) => {
    const instance = appState.app.listen(0, "127.0.0.1", () => resolve(instance));
    instance.once("error", reject);
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}/api/game`;
  const post = async (endpoint, body) => {
    const response = await fetch(`${baseUrl}/${endpoint}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error(`${endpoint} returned HTTP ${response.status}`);
    return response.json();
  };
  const results = [];
  for (const subject of cases) {
    const result = await playRound(subject, post);
    results.push(result);
    console.log(`${result.target}: ${result.outcome} after ${result.questions} questions`);
  }
  const correct = results.filter((row) => row.outcome === "correct").length;
  const wrongGuesses = results.reduce((count, row) => count + row.wrongGuesses.length, 0);
  const repeats = results.reduce((count, row) => count + row.repeats, 0);
  console.log(`${correct}/${cases.length} correct, ${wrongGuesses} wrong guesses, ${repeats} repeated questions`);
  if (correct !== cases.length || wrongGuesses || repeats) process.exitCode = 1;
} finally {
  if (server) await new Promise((resolve) => server.close(resolve));
  appState?.store.close();
  appState?.knowledgeBase.close();
  fs.rmSync(temporaryDirectory, { recursive: true, force: true });
}
