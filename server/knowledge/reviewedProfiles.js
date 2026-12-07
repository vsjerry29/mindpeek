// Corrections grounded in the cited sources. Keep disputed or ambiguous traits unknown.
const REVIEWED_PROFILES = [
  {
    id: "wd_Q15856", label: "Olm", category: "animals", types: ["animal"],
    aliases: ["Proteus anguinus", "Human fish"],
    source: "https://www.zsl.org/what-we-do/species/olm",
    summary: "Aquatic, cave-dwelling salamander native to the western Balkans.",
    attributes: {
      animal: true, amphibian: true, mammal: false, bird: false, reptile: false, fish: false,
      aquatic: true, cave_dwelling: true, lives_in_fresh_water: true, blind_animal: true,
      adult_external_gills: true, wild_animal: true, domestic_pet: false, carnivore: true,
      herbivore: false, has_tail: true, lays_eggs: true, larger_than_dog: false,
      has_horns_antlers: false, can_fly: false, origin_europe: true,
    },
    remove: ["origin_germany"],
  },
  {
    id: "wd_Q187927", label: "Markhor", category: "animals", types: ["animal"],
    aliases: ["Capra falconeri", "Screw-horned goat"],
    source: "https://www.mnhn.fr/en/markhor",
    summary: "Wild mountain goat with spiral horns, native to Central and South Asia.",
    attributes: {
      animal: true, mammal: true, wild_animal: true, wild_goat: true, domestic_pet: false,
      mountain_animal: true, steep_rocky_habitat: true, herbivore: true, carnivore: false,
      spiral_horns: true, has_horns_antlers: true, has_tail: true, has_four_legs: true,
      lays_eggs: false, aquatic: false, larger_than_dog: true, can_fly: false,
      origin_asia: true, origin_pakistan: true, origin_india: true, multi_origin: true,
    },
    remove: ["origin_china"],
  },
  {
    id: "wd_Q626974", label: "Planimeter", category: "objects", types: ["object"],
    aliases: ["Platometer", "Polar planimeter"],
    source: "https://collection.sciencemuseumgroup.org.uk/objects/co60776/sangs-platometer",
    summary: "Instrument that measures an area by tracing the outline of the shape.",
    attributes: {
      physical_object: true, measuring_tool: true, measures_area: true, mechanical_tool: true,
      traces_outline: true, measures_on_maps: true, ancient_pre1900: true, portable: true,
      metallic: true, electronic: false, wearable: false, keeps_time: false,
      optical_lens: false, kitchen_item: false, musical_instrument: false, larger_than_car: false,
    },
  },
  {
    id: "wd_Q82859", label: "Socotra", category: "places", types: ["place"],
    aliases: ["Socotra Island", "Soqotra"],
    source: "https://world-heritage-datasheets.unep-wcmc.org/datasheet/output/site/socotra-archipelago/",
    summary: "Yemeni island in the Indian Ocean, known for its unusual native plants.",
    attributes: {
      island_place: true, archipelago: false, sovereign_country: false, shares_island: false,
      indian_ocean_island: true, unusual_native_plants: true, natural_feature: true,
      human_made: false, coastal_sea: true, desert_dry: true, warm_tropical: true,
      snow_winter: false, city: false, water_body: false, big_population: false,
      origin_yemen: true, origin_middle_east: true,
    },
    remove: ["origin_india"],
  },
  {
    id: "wd_Q574", label: "Timor-Leste", category: "places", types: ["place"],
    aliases: ["East Timor", "Democratic Republic of Timor-Leste"],
    source: "https://timor-leste.gov.tl/?lang=en&p=547",
    summary: "Southeast Asian country that shares the island of Timor with Indonesia.",
    attributes: {
      sovereign_country: true, island_place: true, shares_island: true, archipelago: false,
      origin_asia: true, origin_southeast_asia: true, origin_timor_leste: true,
      recent_independence: true, official_portuguese: true, city: false, landmark: false,
      water_body: false, big_population: true, warm_tropical: true, coastal_sea: true,
      cold_climate: false, snow_winter: false, desert_dry: false,
    },
    remove: ["origin_oceania"],
  },
  {
    id: "wd_Q13423399", label: "The Lunchbox", category: "movies", types: ["work"],
    aliases: ["Dabba"],
    source: "https://archives.semainedelacritique.com/EN/films/2013/2013_comp_The_Lunchbox.php",
    summary: "A misdelivered lunch in Mumbai leads two strangers to correspond by letter.",
    attributes: {
      movie: true, tv_series: false, animated: false, live_action: true, genre_drama: true,
      genre_romance: true, genre_crime_gangster: false, genre_scifi_fantasy: false,
      genre_action_thriller: false, genre_horror: false, franchise_sequel: false,
      language_hindi: true, language_english: true, released_after_2010: true,
      released_after_2020: false, released_before_1995: false, origin_india: true,
      origin_asia: true, multi_origin: true, international_coproduction: true,
      set_in_india: true, filmed_in_india: true, urban_realistic_setting: true,
      written_messages_plot: true, food_deliveries_plot: true, mistaken_delivery_plot: true,
    },
    remove: ["origin_north_america", "origin_us"],
  },
  {
    id: "wd_Q568068", label: "Moleskine", category: "brands", types: ["organization"],
    aliases: ["Moleskine SpA"],
    source: "https://www.moleskine.com/en-gb/the-world-of-moleskine/our-heritage/",
    summary: "Italian stationery company best known for its notebooks.",
    attributes: {
      stationery_brand: true, primarily_notebooks: true, pocket_notebooks: true,
      origin_europe: true, origin_italy: true, founded_before_1970: false, released_after_2010: false,
      tech_brand: false, apparel_brand: false, food_brand: false, automotive_brand: false,
      outdoor_gear: false, watch_jewelry: false, sports_brand: false, video_games_brand: false,
      sells_online_digital: false, named_after_founder: false,
      enterprise_software_brand: false, open_source_brand: false,
    },
  },
  {
    id: "wd_Q485593", label: "Red Hat", category: "brands", types: ["organization"],
    aliases: ["Red Hat Inc."],
    source: "https://www.redhat.com/en/about/brand/standards/history",
    summary: "US enterprise software company whose flagship product is Red Hat Enterprise Linux.",
    attributes: {
      tech_brand: true, enterprise_software_brand: true, open_source_brand: true,
      linux_distribution_brand: true, paid_software_support: true, origin_us: true,
      origin_north_america: true, founded_before_1970: false, released_after_2010: false,
      sells_online_digital: false, apparel_brand: false, food_brand: false,
      automotive_brand: false, stationery_brand: false, named_after_founder: false,
    },
  },
];

const PROFILE_REVISION = 1;

export function installReviewedProfiles(knowledgeBase) {
  const updates = [];
  for (const { source, summary, remove = [], ...profile } of REVIEWED_PROFILES) {
    const stored = knowledgeBase.get(profile.id);
    if (stored?.metadata?.reviewedProfileRevision === PROFILE_REVISION) continue;
    const attributes = { ...stored?.attributes, ...profile.attributes };
    for (const attribute of remove) delete attributes[attribute];
    updates.push({
      ...stored,
      ...profile,
      aliases: [...new Set([...(stored?.aliases || []), ...profile.aliases])],
      attributes,
      metadata: {
        ...stored?.metadata,
        summary,
        wikipediaTitle: stored?.metadata?.wikipediaTitle || profile.label,
        trustLevel: "verified_external",
        sourceConfidence: 0.98,
        sources: [...(stored?.metadata?.sources || []), { name: "reviewed_reference", url: source }],
        reviewedProfileRevision: PROFILE_REVISION,
      },
    });
  }
  if (updates.length) knowledgeBase.addMany(updates);
}
