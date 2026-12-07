// Traits that distinguish members of a category and can be grounded in a source description.
export const DISTINCTIVE_TRAITS = {
  characters: {
    philosopher: ["Was this person a philosopher?", /\bphilosophers?\b/i, "philosophy"],
    mathematician: ["Is this person known for math?", /\bmathematicians?\b/i, "math"],
    lived_in_ancient_times: ["Did this person live before the year 500?", null, "history"],
  },
  animals: {
    cave_dwelling: ["Does it live in caves?", /\b(?:cave[- ]dwelling|cave[- ]adapted|lives? in (?:underground )?caves?)\b/i, "habitat"],
    mountain_animal: ["Does it live in the mountains?", /\b(?:mountain[- ]dwelling|(?:inhabits?|native to|found in|lives? in)[^.]{0,45}\bmountains?)\b/i, "habitat"],
    spiral_horns: ["Does it have twisted horns?", /\b(?:spiral\w*|twisted|corkscrew|screw[- ]shaped)[^.]{0,30}\bhorns\b|\bhorns\b[^.]{0,45}\b(?:spiral\w*|corkscrew|twisted)\b/i, "body_shape"],
    lives_in_fresh_water: ["Does it live in fresh water?", /\b(?:freshwater|fresh water)\b/i, "habitat"],
    blind_animal: ["Is it blind?", /\b(?:naturally blind|blind cave[- ]dwelling|has no functional eyes)\b/i, "vision"],
    adult_external_gills: ["Does it keep gills as an adult?", /\b(?:retains?|keeps?) (?:its )?(?:external )?gills (?:as an adult|in adulthood)\b/i, "breathing"],
    wild_goat: ["Is it a kind of wild goat?", /\b(?:species of wild goat|wild goat species)\b/i, "animal_family"],
    steep_rocky_habitat: ["Does it live on steep rocky slopes?", /\b(?:steep rocky slopes|rocky cliffs|steep arid hillsides)\b/i, "terrain"],
  },
  objects: {
    measures_area: ["Does it measure how much space a shape covers?", /\b(?:measur\w*|determin\w*|calculat\w*)\b[^.]{0,30}\b(?:the area|surface areas?|areas? of)\b/i, "purpose"],
    mechanical_tool: ["Does it work by moving parts?", /\b(?:mechanical (?:tool|device|instrument)|gears? and levers?)\b/i, "mechanism"],
    traces_outline: ["Do you use it to follow the edge of a shape?", /\b(?:trace|tracing|tracer)\b[^.]{0,55}\b(?:outline|boundary)\b/i, "operation"],
    measures_on_maps: ["Can it measure areas on a map or drawing?", /\b(?:measur\w* areas? (?:on|of) maps?|measur\w* maps?, plans)\b/i, "use_case"],
  },
  places: {
    archipelago: ["Is it a group of islands?", /\b(?:is an? archipelago|is a group of islands|is a chain of islands)\b/i, "place_kind"],
    shares_island: ["Does it share an island with another country?", /\b(?:shares? (?:the |an? )?island (?:of [^.]{1,22} )?with|eastern half of the island of|western half of the island of)\b/i, "border"],
    indian_ocean_island: ["Is it in the Indian Ocean?", /\b(?:island in the (?:western )?Indian Ocean)\b/i, "ocean"],
    unusual_native_plants: ["Is it known for plants that grow only there?", /\b(?:endemic plants|plants found nowhere else)\b/i, "wildlife"],
    recent_independence: ["Did it become independent after 1990?", null, "independence"],
    official_portuguese: ["Is Portuguese one of its official languages?", /\b(?:Portuguese is an official language|official languages are (?:Tetum and Portuguese|Portuguese and Tetum))\b/i, "civic_language"],
  },
  movies: {
    international_coproduction: ["Was it made by teams from different countries?", /\b(?:international co[- ]production|co[- ]produced by companies from)\b/i, "production"],
    written_messages_plot: ["Do the main characters send each other letters?", /\b(?:exchange(?:s|d)? letters|exchange(?:s|d)? notes|write(?:s)? letters to each other|correspond through letters)\b/i, "plot"],
    food_deliveries_plot: ["Do food deliveries matter to the story?", /\b(?:lunchbox delivery|meal delivery|food delivery)\b/i, "story_device"],
    mistaken_delivery_plot: ["Does a delivery go to the wrong person?", /\b(?:mistaken delivery|delivered to the wrong person)\b/i, "story_event"],
  },
  brands: {
    stationery_brand: ["Does it make notebooks or writing supplies?", /\b(?:stationery (?:company|brand|manufacturer)|(?:makes|produces|manufactures|sells)[^.]{0,35}\bnotebooks?)\b/i, "brand_sector"],
    enterprise_software_brand: ["Does it mainly make software for businesses?", /\b(?:enterprise software|enterprise linux|software for businesses|business software)\b/i, "brand_sector"],
    open_source_brand: ["Is it known for open-source software?", /\bopen[- ]source (?:software|company|operating system|solutions)\b/i, "software"],
    linux_distribution_brand: ["Is it known for a Linux operating system?", /\b(?:Linux distribution|enterprise Linux|Linux operating system)\b/i, "operating_system"],
    paid_software_support: ["Does it sell support for its software?", /\b(?:paid software support|commercial support subscriptions|subscriptions that include support)\b/i, "service"],
    primarily_notebooks: ["Is it best known for its notebooks?", /\b(?:known for its notebooks|flagship notebooks)\b/i, "flagship_product"],
    pocket_notebooks: ["Does it make small notebooks that fit in a pocket?", /\bpocket(?:[- ]sized)? notebooks?\b/i, "product_format"],
  },
  food: {
    steamed_food: ["Is it cooked with steam?", /\b(?:steamed (?:dish|snack|cake|batter|bun|bread)|(?:batter|dough|rice)[^.]{0,30}\bis steamed)\b/i, "preparation"],
    coconut_milk: ["Does it usually have coconut milk?", /\b(?:coconut milk|coconut cream)\b/i, "ingredient"],
  },
  anything: {
    heat_effect: ["Does it happen because of heat?", /\b(?:very hot surface|heat transfer|thermal expansion|temperature difference|high temperatures?)\b/i, "cause"],
    involves_liquid: ["Does it happen to a liquid?", /\b(?:liquid(?: droplets?)? (?:close to|on|above)|liquid[- ]vapor|droplets? of (?:a )?liquid|liquid turns)\b/i, "material"],
    involves_vapor: ["Does it make a gas or vapour?", /\b(?:vapou?r layer|layer of vapou?r|cushion of vapou?r|vapou?r bubbles?|turns into a gas)\b/i, "result"],
    light_effect: ["Does it involve light or colour?", /\b(?:optical phenomenon|light waves?|light rays?|visible light)\b/i, "cause"],
    sound_effect: ["Does it involve sound?", /\b(?:acoustic phenomenon|sound waves?|sound frequency)\b/i, "cause"],
    motion_effect: ["Does it happen because something moves?", /\b(?:relative motion|moving relative|motion of (?:the |a )?source)\b/i, "movement"],
  },
};

export function extractDistinctiveTraits(text, category) {
  const traits = {};
  for (const [attribute, [, pattern]] of Object.entries(DISTINCTIVE_TRAITS[category] || {})) {
    if (pattern?.test(text)) traits[attribute] = true;
  }
  if (category === "anything" && (
    Object.keys(traits).length > 0 ||
    /\b(?:physical|chemical|scientific|optical|acoustic|thermal) (?:law|effect|phenomenon)\b/i.test(text)
  )) {
    traits.scientific_phenomenon = true;
    traits.abstract_concept = true;
  }
  if (category === "animals") {
    if (/\b(?:salamander|newt|frog|toad|amphibian)\b/i.test(text)) traits.amphibian = true;
    if (/\b(?:aquatic|freshwater|fresh water)\b/i.test(text)) traits.aquatic = true;
    if (/\b(?:wild goat|wild sheep|caprine)\b/i.test(text)) {
      traits.mammal = true;
      traits.wild_animal = true;
    }
    if (traits.spiral_horns) traits.has_horns_antlers = true;
  }
  if (category === "places") {
    if (/\b(?:sovereign state|island nation|island country|independent country)\b/i.test(text)) {
      traits.sovereign_country = true;
    }
    if (traits.archipelago || /\b(?:island(?:s| nation| country)?|off the coast)\b/i.test(text)) {
      traits.island_place = true;
      traits.coastal_sea = true;
    }
    if (/\b(?:southeast asia|south[- ]east asia|southeastern asia)\b/i.test(text)) {
      traits.origin_southeast_asia = true;
      traits.origin_asia = true;
    }
  }
  if (category === "movies") {
    if (/\b(?:set in|takes? place in) (?:mumbai|chennai|delhi|india|kolkata|bengaluru)\b/i.test(text)) {
      traits.set_in_india = true;
      traits.urban_realistic_setting = true;
    }
    if (/\b(?:filmed|shot) (?:on location )?in (?:mumbai|chennai|delhi|india|kolkata|bengaluru)\b/i.test(text)) {
      traits.filmed_in_india = true;
    }
  }
  if (category === "brands" && (traits.enterprise_software_brand || traits.open_source_brand)) {
    traits.tech_brand = true;
  }
  if (category === "food") {
    if (/\b(?:thai|thailand)\b/i.test(text)) {
      traits.origin_thailand = true;
      traits.origin_southeast_asia = true;
      traits.origin_asia = true;
    }
    if (/\bvegetarian (?:steamed |savory |savoury |traditional )?(?:dish|food|snack)\b/i.test(text)) {
      traits.vegetarian_friendly = true;
      traits.contains_meat = false;
    }
    if (/\bferment(?:ed|ation)\b/i.test(text)) traits.fermented = true;
    if (/\b(?:curry noodle soup|noodle soup|soup made with)\b/i.test(text)) {
      if (/\bnoodles?\b/i.test(text)) traits.has_noodles_pasta = true;
      traits.soup_or_stew = true;
      traits.cooked_hot = true;
    }
    if (traits.steamed_food && !/\b(?:baked|oven[- ]baked|steamed or baked)\b/i.test(text)) {
      traits.baked_bread_pastry = false;
    }
  }
  return traits;
}

// Keep existing imports playable while the attribute index is progressively rebuilt.
export function refreshImportedTraits(entity) {
  if (!entity.id?.startsWith("wd_") || !Array.isArray(entity.metadata?.wikidataInstanceIds)) return entity;
  const description = entity.metadata.summary || "";
  const traits = extractDistinctiveTraits(description, entity.category);
  if (entity.category === "characters" && entity.attributes.animated === true &&
      (entity.metadata.wikidataInstanceIds.includes("Q80447738") ||
        /\b(?:anime character|manga and anime|character (?:from|in) (?:an? )?anime)\b/i.test(description))) {
    traits.anime_character = true;
  }
  const attributes = { ...traits, ...entity.attributes };
  if (entity.category === "places" && traits.origin_southeast_asia &&
      !/\boceania\b/i.test(description)) {
    delete attributes.origin_oceania;
  }
  if (entity.category === "brands" && entity.attributes.tech_brand === true &&
      !/\b(?:website|search engine|social network|mobile app|online marketplace)\b/i.test(description)) {
    delete attributes.sells_online_digital;
  }
  if (entity.category === "food" && traits.baked_bread_pastry === false) {
    attributes.baked_bread_pastry = false;
  } else if (entity.category === "food" && entity.attributes.baked_bread_pastry === true &&
      !/\b(?:baked|bread|pastr(?:y|ies)|pies?|oven|croissant)\b/i.test(description) &&
      !entity.metadata.wikidataInstanceIds.some((id) => ["Q7802", "Q477248"].includes(id))) {
    delete attributes.baked_bread_pastry;
  }
  return { ...entity, attributes };
}
