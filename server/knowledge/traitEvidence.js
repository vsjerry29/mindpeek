import { createHash } from "node:crypto";

// Traits that distinguish members of a category and can be grounded in a source description.
export const DISTINCTIVE_TRAITS = {
  characters: {
    running_sport: ["Are they known for running races?", /\b(?:sprinter|long-distance runner|middle-distance runner|marathon runner|hurdler)\b/i, "sport_event"],
    racket_sport: ["Do they play a sport with a racket?", /\b(?:tennis|badminton|squash) player\b/i, "sport_event"],
    aquatic_sport: ["Do they compete in water?", /\b(?:competitive swimmer|Olympic swimmer|water polo player|competitive diver)\b/i, "sport_event"],
    combat_sport: ["Do they compete in a fighting sport?", /\b(?:boxer|judoka|mixed martial artist|kickboxer)\b/i, "sport_event"],
    novel_author: ["Do they write novels?", /\bnovelist\b/i, "literary_form"],
    theatre_author: ["Did they write plays?", /\b(?:playwright|dramatist)\b/i, "literary_form"],
    plays_keyboard: ["Are they known for playing the piano?", /\b(?:pianist|concert pianist)\b/i, "instrument"],
    plays_guitar: ["Are they known for playing guitar?", /\b(?:guitarist|guitar player)\b/i, "instrument"],
    stage_dancer: ["Are they known for dancing?", /\b(?:dancer|ballerina|choreographer)\b/i, "performance"],
    visual_artist: ["Are they known for making visual art?", /\b(?:painter|sculptor|illustrator|visual artist)\b/i, "profession"],
    medical_professional: ["Did they work as a doctor?", /\b(?:physician|surgeon|medical doctor)\b/i, "profession"],
    poet: ["Are they known for writing poetry?", /\b(?:poet|poetess)\b/i, "writing"],
    film_industry_tamil: ["Have they worked in Tamil cinema?", /\b(?:Tamil (?:cinema|film actor|film actress|film director|film industry))\b/i, "performance"],
    film_industry_hindi: ["Have they worked in Bollywood?", /\b(?:Bollywood (?:actor|actress|film director|filmmaker)|works? in (?:Hindi cinema|Bollywood))\b/i, "performance"],
    olympic_competitor: ["Have they competed in the Olympics?", /\b(?:Olympian|Olympic (?:athlete|swimmer|medallist|medalist|champion|gymnast))\b/i, "competition"],
    physics_research: ["Are they known for work in physics?", /\b(?:physicist|astrophysicist)\b/i, "scientific_field"],
    life_science: ["Do they study living things?", /\b(?:biologist|geneticist|zoologist|botanist|ecologist)\b/i, "scientific_field"],
    voice_performer: ["Are they known for voice acting?", /\bvoice (?:actor|actress|artist)\b/i, "performance"],
    sports_coach: ["Have they coached a sports team?", /\b(?:football|basketball|soccer|rugby|baseball|hockey) (?:coach|manager)\b/i, "career_sports"],
    head_of_government: ["Have they served as prime minister?", /\bprime minister of\b/i, "political_office"],
    composer_music: ["Do they compose music?", /\bcomposer\b/i, "music"],
    birth_before_1950: ["Were they born before 1950?", null, "birth_era"],
    birth_before_1980: ["Were they born before 1980?", null, "birth_era"],
    birth_before_2000: ["Were they born before 2000?", null, "birth_era"],
    philosopher: ["Was this person a philosopher?", /\bphilosophers?\b/i, "philosophy"],
    mathematician: ["Is this person known for math?", /\bmathematicians?\b/i, "math"],
    lived_in_ancient_times: ["Did this person live before the year 500?", null, "history"],
  },
  animals: {
    marsupial: ["Is it a marsupial?", /\b(?:marsupial|kangaroo|wallaby|wombat)\b/i, "animal_family"],
    feline: ["Is it part of the cat family?", /\b(?:felid|feline|wild cat|family Felidae)\b/i, "animal_family"],
    marine_habitat: ["Does it live in the sea?", /\b(?:marine mammal|marine species|marine fish|oceanic dolphin|saltwater fish|sea turtle)\b/i, "habitat"],
    bird_of_prey: ["Is it a bird of prey?", /\b(?:bird of prey|species of (?:eagle|hawk|falcon|owl))\b/i, "animal_family"],
    burrows: ["Does it dig burrows?", /\b(?:burrowing (?:animal|mammal|rodent)|digs? burrows)\b/i, "habitat"],
    reptile_snake: ["Is it a snake?", /\b(?:species of (?:venomous |nonvenomous )?snake|species of viper)\b/i, "animal_family"],
    insect_species: ["Is it an insect?", /\b(?:species of (?:an )?insect|beetle|butterfly|moth|wasp|dragonfly)\b/i, "animal_taxonomy"],
    primate_species: ["Is it a primate?", /\b(?:primate|monkey|ape|lemur|macaque)\b/i, "animal_taxonomy"],
    rodent_species: ["Is it a rodent?", /\b(?:rodent|squirrel|hamster|porcupine)\b/i, "animal_taxonomy"],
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
    wind_instrument: ["Do you blow into it to play it?", /\b(?:woodwind instrument|brass instrument|mouth-blown instrument|end-blown flute)\b/i, "instrument"],
    keyboard_instrument: ["Does it have a musical keyboard?", /\b(?:keyboard instrument|musical keyboard|piano keyboard)\b/i, "instrument"],
    glass_material: ["Is it made mostly of glass?", /\b(?:glass (?:vessel|container|bottle|tube)|made (?:mainly )?of glass)\b/i, "material"],
    sitting_furniture: ["Do people sit on it?", /\b(?:type of (?:seat|chair|sofa)|piece of furniture for sitting)\b/i, "purpose"],
    time_measurement: ["Does it measure elapsed time?", /\b(?:measures? elapsed time|timing device|time intervals)\b/i, "purpose"],
    string_instrument: ["Does it have strings?", /\b(?:stringed|string) (?:musical )?instrument\b/i, "instrument"],
    percussion_instrument: ["Do you play it by hitting it?", /\b(?:drum|xylophone|cymbal|gong)\b/i, "instrument"],
    footwear_item: ["Do you wear it on your feet?", /\b(?:footwear|shoe|sock|boot|sandal)s?\b/i, "clothing"],
    measures_area: ["Does it measure how much space a shape covers?", /\b(?:measur\w*|determin\w*|calculat\w*)\b[^.]{0,30}\b(?:the area|surface areas?|areas? of)\b/i, "purpose"],
    mechanical_tool: ["Does it work by moving parts?", /\b(?:mechanical (?:tool|device|instrument)|gears? and levers?)\b/i, "mechanism"],
    traces_outline: ["Do you use it to follow the edge of a shape?", /\b(?:trace|tracing|tracer)\b[^.]{0,55}\b(?:outline|boundary)\b/i, "operation"],
    measures_on_maps: ["Can it measure areas on a map or drawing?", /\b(?:measur\w* areas? (?:on|of) maps?|measur\w* maps?, plans)\b/i, "use_case"],
  },
  places: {
    volcanic: ["Is it a volcano?", /\b(?:stratovolcano|active volcano|shield volcano|dormant volcano)\b/i, "landform"],
    port_city: ["Is it a port city?", /\b(?:port city|seaport city|port town)\b/i, "settlement"],
    royal_building: ["Was it built for royalty?", /\b(?:royal palace|royal residence|imperial palace)\b/i, "building"],
    rail_station: ["Is it a train station?", /\b(?:railway station|railroad station|train station)\b/i, "transport"],
    lake_place: ["Is it a lake?", /\b(?:freshwater lake|lake in|lake on)\b/i, "water_type"],
    mountain_place: ["Is it a mountain?", /\b(?:mountain in|mountain on|mountain peak|stratovolcano)\b/i, "landform"],
    archipelago: ["Is it a group of islands?", /\b(?:is an? archipelago|is a group of islands|is a chain of islands)\b/i, "place_kind"],
    shares_island: ["Does it share an island with another country?", /\b(?:shares? (?:the |an? )?island (?:of [^.]{1,22} )?with|eastern half of the island of|western half of the island of)\b/i, "border"],
    indian_ocean_island: ["Is it in the Indian Ocean?", /\b(?:island in the (?:western )?Indian Ocean)\b/i, "ocean"],
    unusual_native_plants: ["Is it known for plants that grow only there?", /\b(?:endemic plants|plants found nowhere else)\b/i, "wildlife"],
    recent_independence: ["Did it become independent after 1990?", null, "independence"],
    official_portuguese: ["Is Portuguese one of its official languages?", /\b(?:Portuguese is an official language|official languages are (?:Tetum and Portuguese|Portuguese and Tetum))\b/i, "civic_language"],
  },
  movies: {
    based_on_book: ["Is it based on a book?", /\b(?:based on (?:the |a |an )?(?:[a-z]+ )?novel|adaptation of (?:the |a )?book)\b/i, "source_material"],
    short_film: ["Is it a short film?", /\b(?:short film|animated short)\b/i, "format"],
    musical_film: ["Is it a musical?", /\b(?:musical film|musical comedy film|musical drama film)\b/i, "genre"],
    war_film: ["Is it about a war?", /\b(?:war film|war drama film|anti-war film)\b/i, "story"],
    sitcom_format: ["Is it a sitcom?", /\b(?:sitcom|situation comedy)\b/i, "tv_format"],
    reality_format: ["Is it a reality show?", /\breality (?:tv|television|show|series)\b/i, "tv_format"],
    childrens_show: ["Was it made for children?", /\b(?:children['’]s|kids['’]) (?:television|show|program|series|film)\b/i, "audience"],
    documentary_format: ["Is it a documentary?", /\bdocu(?:mentary|series)\b/i, "genre"],
    debut_before_1980: ["Did it first come out before 1980?", null, "release_era"],
    debut_before_1990: ["Did it first come out before 1990?", null, "release_era"],
    debut_before_2005: ["Did it first come out before 2005?", null, "release_era"],
    debut_before_2016: ["Did it first come out before 2016?", null, "release_era"],
    international_coproduction: ["Was it made by teams from different countries?", /\b(?:international co[- ]production|co[- ]produced by companies from)\b/i, "production"],
    written_messages_plot: ["Do the main characters send each other letters?", /\b(?:exchange(?:s|d)? letters|exchange(?:s|d)? notes|write(?:s)? letters to each other|correspond through letters)\b/i, "plot"],
    food_deliveries_plot: ["Do food deliveries matter to the story?", /\b(?:lunchbox delivery|meal delivery|food delivery)\b/i, "story_device"],
    mistaken_delivery_plot: ["Does a delivery go to the wrong person?", /\b(?:mistaken delivery|delivered to the wrong person)\b/i, "story_event"],
  },
  brands: {
    hotel_chain: ["Does it run hotels?", /\b(?:hotel chain|hotel group)\b/i, "industry"],
    banking_brand: ["Does it offer banking services?", /\b(?:bank|banking company)\b/i, "industry"],
    passenger_transport: ["Does it carry passengers?", /\b(?:passenger airline|passenger rail|passenger ferry)\b/i, "industry"],
    stationery_brand: ["Does it make notebooks or writing supplies?", /\b(?:stationery (?:company|brand|manufacturer)|(?:makes|produces|manufactures|sells)[^.]{0,35}\bnotebooks?)\b/i, "brand_sector"],
    enterprise_software_brand: ["Does it mainly make software for businesses?", /\b(?:enterprise software|enterprise linux|software for businesses|business software)\b/i, "brand_sector"],
    open_source_brand: ["Is it known for open-source software?", /\bopen[- ]source (?:software|company|operating system|solutions)\b/i, "software"],
    linux_distribution_brand: ["Is it known for a Linux operating system?", /\b(?:Linux distribution|enterprise Linux|Linux operating system)\b/i, "operating_system"],
    paid_software_support: ["Does it sell support for its software?", /\b(?:paid software support|commercial support subscriptions|subscriptions that include support)\b/i, "service"],
    primarily_notebooks: ["Is it best known for its notebooks?", /\b(?:known for its notebooks|flagship notebooks)\b/i, "flagship_product"],
    pocket_notebooks: ["Does it make small notebooks that fit in a pocket?", /\bpocket(?:[- ]sized)? notebooks?\b/i, "product_format"],
  },
  food: {
    chocolate_food: ["Does it usually contain chocolate?", /\b(?:chocolate (?:cake|dessert|bar|confection|cookie|biscuit))\b/i, "ingredient"],
    potato_food: ["Are potatoes a main ingredient?", /\b(?:potato (?:dish|pancake|dumpling)|made (?:mostly )?(?:of|from) potatoes)\b/i, "ingredient"],
    frozen_food: ["Is it served frozen?", /\b(?:frozen dessert|ice cream dessert)\b/i, "preparation"],
    alcoholic_drink: ["Does it contain alcohol?", /\b(?:alcoholic beverage|alcoholic drink|distilled spirit|fortified wine)\b/i, "drink_type"],
    flatbread_food: ["Is it a flatbread?", /\bflatbread\b/i, "bread_type"],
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
    if (pattern?.test(text) && !(attribute === "alcoholic_drink" && /non[- ]?alcoholic/i.test(text))) traits[attribute] = true;
  }
  if (category === "anything" &&
      /\b(?:psychological|cognitive|psychosocial|psychophysiological) (?:response|effect|bias|phenomenon|reaction)\b/i.test(text)) {
    traits.psychological_effect = true;
  }
  if (category === "anything" && (
    Object.keys(traits).length > 0 ||
    /\b(?:physical|chemical|biological|biochemical|physiological|geological|scientific|optical|acoustic|thermal) (?:law|effect|phenomenon|process)\b/i.test(text)
  )) {
    traits.scientific_phenomenon = true;
    traits.abstract_concept = true;
    // A process itself is distinct from an organism or object involved in it.
    if (/^(?:an? )?(?:physical|chemical|biological|biochemical|physiological|geological|optical|acoustic|thermal) (?:process|phenomenon)\b/i.test(text.trim())) {
      traits.human = false;
      traits.animal = false;
      traits.physical_object = false;
    }
  }
  if (category === "objects" && (traits.keyboard_instrument || traits.wind_instrument)) traits.musical_instrument = true;
  if (category === "characters") {
    if (traits.running_sport || traits.racket_sport || traits.aquatic_sport || traits.combat_sport) traits.athlete = true;
    if (traits.novel_author || traits.theatre_author || traits.poet) traits.writer = true;
  }
  if (category === "characters" && (traits.plays_keyboard || traits.plays_guitar)) traits.musician = true;
  if (category === "animals") {
    if (/\b(?:salamander|newt|frog|toad|amphibian)\b/i.test(text)) traits.amphibian = true;
    if (/\b(?:aquatic|freshwater|fresh water)\b/i.test(text)) traits.aquatic = true;
    if (/\b(?:wild goat|wild sheep|caprine)\b/i.test(text)) {
      traits.mammal = true;
      traits.wild_animal = true;
    }
    if (/\bflightless bird\b/i.test(text)) { traits.can_fly = false; traits.bird = true; }
    if (traits.marine_habitat) traits.aquatic = true;
    if (traits.reptile_snake) traits.reptile = true;
    if (traits.feline || traits.marsupial) traits.mammal = true;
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
  if (category === "brands") {
    if (/\b(?:automobile manufacturer|car manufacturer|automaker)\b/i.test(text)) traits.automotive_brand = true;
    if (/\b(?:clothing (?:company|brand|retailer)|fashion house|apparel company)\b/i.test(text)) traits.apparel_brand = true;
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

// Extract only explicit attributions. Absence of a work or credit is not a No.
function creditQuestions(entity, description) {
  const questions = {};
  const add = (kind, raw) => {
    const name = raw.trim().replace(/\.$/, "");
    if (name.length < 2 || name.length > 44 || !/^[\p{Lu}\p{N}][\p{L}\p{M}\p{N} .’':&-]+$/u.test(name)) return;
    if (name.toLowerCase() === String(entity.label || "").toLowerCase()) return;
    const key = createHash("sha256").update(name.normalize("NFKC").toLowerCase()).digest("hex").slice(0, 16);
    questions[kind + "_" + key] = kind === "credit_director"
      ? "Was it directed by " + name + "?"
      : "Does your character appear in " + name + "?";
  };
  if (entity.category === "movies") {
    const match = description.match(/\bfilm (?:directed )?by (.+)$/i);
    if (match) for (const person of match[1].split(/, | and /).slice(0, 3)) add("credit_director", person);
  } else if (entity.category === "characters" && entity.attributes.fictional === true) {
    const match = description.match(/^(?:fictional )?character (?:from|in) (.+)$/i);
    if (match) add("credit_work", match[1]);
  }
  return questions;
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
  if (entity.category === "characters" && entity.attributes.human === true) {
    const match = description.match(/\((?:born\s+)?(\d{4})(?:\)|\s*[–—-]\s*\d{4}\))/i);
    if (match) for (const year of [1950, 1980, 2000]) traits["birth_before_" + year] = Number(match[1]) < year;
  }
  if (entity.category === "movies") {
    const match = description.match(/^(\d{4})\s|\((\d{4})(?:\)|\s*[–—-])/);
    if (match) for (const year of [1980, 1990, 2005, 2016]) {
      traits["debut_before_" + year] = Number(match[1] || match[2]) < year;
    }
    if (traits.sitcom_format) traits.genre_comedy = true;
  }
  const credits = creditQuestions(entity, description);
  for (const key of Object.keys(credits)) traits[key] = true;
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
  return Object.keys(credits).length
    ? { ...entity, attributes, metadata: { ...entity.metadata, creditQuestions: credits } }
    : { ...entity, attributes };
}
