export const SEED_ENTITIES = [
  // === MOVIES & TV (Globally diverse: Hollywood, Tamil/Hindi/Telugu/Malayalam Indian, Korean, Japanese, European, Latin American) ===
  {
    id: "seed_movie_interstellar",
    label: "Interstellar",
    category: "movies",
    types: ["work"],
    attributes: {
      movie: true, tv_series: false, animated: false,
      origin_north_america: true, language_english: true,
      released_after_2010: true, genre_scifi_fantasy: true,
      genre_crime_gangster: false, genre_comedy: false, urban_realistic_setting: false, franchise_sequel: false,
    },
    metadata: { popularity: 92, trustLevel: "trusted", summary: "2014 sci-fi space epic directed by Christopher Nolan.", wikipediaTitle: "Interstellar (film)" },
  },
  {
    id: "seed_movie_titanic",
    label: "Titanic",
    category: "movies",
    types: ["work"],
    attributes: {
      movie: true, tv_series: false, animated: false,
      origin_north_america: true, language_english: true,
      released_after_2010: false, genre_scifi_fantasy: false, genre_crime_gangster: false,
      genre_comedy: false, urban_realistic_setting: false, franchise_sequel: false,
    },
    metadata: { popularity: 95, trustLevel: "trusted", summary: "1997 romantic disaster film directed by James Cameron.", wikipediaTitle: "Titanic (1997 film)" },
  },
  {
    id: "seed_movie_breaking_bad",
    label: "Breaking Bad",
    category: "movies",
    types: ["work"],
    attributes: {
      movie: false, tv_series: true, animated: false,
      origin_north_america: true, language_english: true,
      released_after_2010: false, genre_crime_gangster: true, genre_scifi_fantasy: false,
      genre_action_thriller: true, urban_realistic_setting: true, franchise_sequel: false,
    },
    metadata: { popularity: 94, trustLevel: "trusted", summary: "American crime drama series about chemistry teacher Walter White.", wikipediaTitle: "Breaking Bad" },
  },
  {
    id: "seed_movie_spirited_away",
    label: "Spirited Away",
    aliases: ["Sen to Chihiro no Kamikakushi"],
    category: "movies",
    types: ["work"],
    attributes: {
      movie: true, tv_series: false, animated: true,
      origin_asia: true, origin_east_asia: true, language_japanese: true, language_english: false,
      released_after_2010: false, genre_scifi_fantasy: true, genre_crime_gangster: false, urban_realistic_setting: false,
    },
    metadata: { popularity: 90, trustLevel: "trusted", summary: "2001 Japanese animated fantasy film by Hayao Miyazaki.", wikipediaTitle: "Spirited Away" },
  },
  {
    id: "seed_movie_parasite",
    label: "Parasite",
    aliases: ["Gisaengchung"],
    category: "movies",
    types: ["work"],
    attributes: {
      movie: true, tv_series: false, animated: false,
      origin_asia: true, origin_east_asia: true, language_korean: true, language_english: false,
      released_after_2010: true, genre_crime_gangster: false, genre_action_thriller: true,
      genre_scifi_fantasy: false, urban_realistic_setting: true, franchise_sequel: false,
    },
    metadata: { popularity: 89, trustLevel: "trusted", summary: "2019 South Korean black-comedy thriller by Bong Joon-ho.", wikipediaTitle: "Parasite (2019 film)" },
  },
  {
    id: "seed_movie_kaithi",
    label: "Kaithi",
    category: "movies",
    types: ["work"],
    attributes: {
      movie: true, tv_series: false, animated: false,
      origin_asia: true, origin_india: true, origin_south_india: true, language_tamil: true, language_english: false,
      released_after_2010: true, genre_action_thriller: true, genre_crime_gangster: true,
      genre_scifi_fantasy: false, urban_realistic_setting: true, franchise_sequel: true,
    },
    metadata: { popularity: 62, trustLevel: "trusted", summary: "2019 Tamil action-thriller directed by Lokesh Kanagaraj.", wikipediaTitle: "Kaithi (2019 film)" },
  },
  {
    id: "seed_movie_nayakan",
    label: "Nayakan",
    aliases: ["Nayagan"],
    category: "movies",
    types: ["work"],
    attributes: {
      movie: true, tv_series: false, animated: false,
      origin_asia: true, origin_india: true, origin_south_india: true, language_tamil: true, language_english: false,
      released_after_2010: false, released_before_1995: true, genre_crime_gangster: true,
      genre_action_thriller: true, genre_scifi_fantasy: false, urban_realistic_setting: true, franchise_sequel: false,
    },
    metadata: { popularity: 58, trustLevel: "trusted", summary: "1987 Tamil gangster drama directed by Mani Ratnam.", wikipediaTitle: "Nayakan" },
  },
  {
    id: "seed_movie_drishyam",
    label: "Drishyam",
    category: "movies",
    types: ["work"],
    attributes: {
      movie: true, tv_series: false, animated: false,
      origin_asia: true, origin_india: true, origin_south_india: true, language_english: false,
      released_after_2010: true, genre_crime_gangster: true, genre_action_thriller: true,
      genre_scifi_fantasy: false, urban_realistic_setting: true, franchise_sequel: true,
    },
    metadata: { popularity: 65, trustLevel: "trusted", summary: "2013 Malayalam crime thriller film.", wikipediaTitle: "Drishyam" },
  },
  {
    id: "seed_movie_3_idiots",
    label: "3 Idiots",
    category: "movies",
    types: ["work"],
    attributes: {
      movie: true, tv_series: false, animated: false,
      origin_asia: true, origin_india: true, origin_south_india: false, language_hindi: true, language_english: false,
      released_after_2010: false, released_before_1995: false, genre_comedy: true, genre_crime_gangster: false,
      genre_scifi_fantasy: false, urban_realistic_setting: true, franchise_sequel: false,
    },
    metadata: { popularity: 80, trustLevel: "trusted", summary: "2009 Hindi coming-of-age comedy-drama film.", wikipediaTitle: "3 Idiots" },
  },
  {
    id: "seed_movie_baahubali",
    label: "Baahubali: The Beginning",
    aliases: ["Baahubali", "Bahubali"],
    category: "movies",
    types: ["work"],
    attributes: {
      movie: true, tv_series: false, animated: false,
      origin_asia: true, origin_india: true, origin_south_india: true, language_english: false,
      released_after_2010: true, genre_action_thriller: true, genre_scifi_fantasy: true,
      genre_crime_gangster: false, urban_realistic_setting: false, franchise_sequel: true,
    },
    metadata: { popularity: 76, trustLevel: "trusted", summary: "2015 Indian epic action film directed by S. S. Rajamouli.", wikipediaTitle: "Baahubali: The Beginning" },
  },
  {
    id: "seed_movie_oldboy",
    label: "Oldboy",
    category: "movies",
    types: ["work"],
    attributes: {
      movie: true, tv_series: false, animated: false,
      origin_asia: true, origin_east_asia: true, language_korean: true, language_english: false,
      released_after_2010: false, genre_action_thriller: true, genre_crime_gangster: true,
      genre_scifi_fantasy: false, urban_realistic_setting: true,
    },
    metadata: { popularity: 78, trustLevel: "trusted", summary: "2003 South Korean neo-noir thriller directed by Park Chan-wook.", wikipediaTitle: "Oldboy (2003 film)" },
  },
  {
    id: "seed_movie_city_of_god",
    label: "City of God",
    aliases: ["Cidade de Deus"],
    category: "movies",
    types: ["work"],
    attributes: {
      movie: true, tv_series: false, animated: false,
      origin_south_america: true, language_english: false,
      released_after_2010: false, genre_crime_gangster: true, genre_action_thriller: true,
      genre_scifi_fantasy: false, urban_realistic_setting: true,
    },
    metadata: { popularity: 81, trustLevel: "trusted", summary: "2002 Brazilian crime drama set in Rio de Janeiro.", wikipediaTitle: "City of God (2002 film)" },
  },
  {
    id: "seed_movie_12_angry_men",
    label: "12 Angry Men",
    aliases: ["Twelve Angry Men"],
    category: "movies",
    types: ["work"],
    attributes: {
      movie: true, tv_series: false, animated: false,
      origin_north_america: true, language_english: true,
      released_after_2010: false, released_before_1995: true, genre_crime_gangster: true,
      genre_scifi_fantasy: false, genre_comedy: false, urban_realistic_setting: true,
    },
    metadata: { popularity: 83, trustLevel: "trusted", summary: "1957 American courtroom drama directed by Sidney Lumet.", wikipediaTitle: "12 Angry Men (1957 film)" },
  },
  {
    id: "seed_movie_dark",
    label: "Dark",
    category: "movies",
    types: ["work"],
    attributes: {
      movie: false, tv_series: true, animated: false,
      origin_europe: true, language_english: false,
      released_after_2010: true, genre_scifi_fantasy: true, genre_crime_gangster: false,
      urban_realistic_setting: true,
    },
    metadata: { popularity: 82, trustLevel: "trusted", summary: "German sci-fi time-travel thriller series.", wikipediaTitle: "Dark (TV series)" },
  },

  // === CHARACTERS ===
  {
    id: "seed_char_ronaldo",
    label: "Cristiano Ronaldo",
    aliases: ["CR7", "Ronaldo"],
    category: "characters",
    types: ["human"],
    attributes: {
      human: true, fictional: false, alive: true, male: true,
      origin_europe: true, portuguese: true, athlete: true, footballer: true,
      cricketer: false, actor: false, musician: false, scientist: false, politician: false,
    },
    metadata: { popularity: 96, trustLevel: "trusted", summary: "Portuguese footballer, five-time Ballon d'Or winner.", wikipediaTitle: "Cristiano Ronaldo" },
  },
  {
    id: "seed_char_messi",
    label: "Lionel Messi",
    aliases: ["Messi", "Leo Messi"],
    category: "characters",
    types: ["human"],
    attributes: {
      human: true, fictional: false, alive: true, male: true,
      origin_south_america: true, argentine: true, athlete: true, footballer: true,
      cricketer: false, actor: false, musician: false, scientist: false, politician: false,
    },
    metadata: { popularity: 96, trustLevel: "trusted", summary: "Argentine footballer, 2022 World Cup champion.", wikipediaTitle: "Lionel Messi" },
  },
  {
    id: "seed_char_kohli",
    label: "Virat Kohli",
    aliases: ["Kohli", "King Kohli"],
    category: "characters",
    types: ["human"],
    attributes: {
      human: true, fictional: false, alive: true, male: true,
      origin_asia: true, origin_india: true, athlete: true, cricketer: true, footballer: false,
      actor: false, musician: false, scientist: false, politician: false,
    },
    metadata: { popularity: 86, trustLevel: "trusted", summary: "Indian international cricketer and former national captain.", wikipediaTitle: "Virat Kohli" },
  },
  {
    id: "seed_char_rahman",
    label: "A. R. Rahman",
    aliases: ["AR Rahman", "Allah Rakha Rahman"],
    category: "characters",
    types: ["human"],
    attributes: {
      human: true, fictional: false, alive: true, male: true,
      origin_asia: true, origin_india: true, origin_south_india: true,
      musician: true, actor: false, athlete: false, scientist: false, politician: false,
    },
    metadata: { popularity: 74, trustLevel: "trusted", summary: "Academy Award-winning Indian music composer and singer.", wikipediaTitle: "A. R. Rahman" },
  },
  {
    id: "seed_char_einstein",
    label: "Albert Einstein",
    aliases: ["Einstein"],
    category: "characters",
    types: ["human"],
    attributes: {
      human: true, fictional: false, alive: false, male: true,
      origin_europe: true, scientist: true, athlete: false, actor: false, musician: false, politician: false,
    },
    metadata: { popularity: 96, trustLevel: "trusted", summary: "German-born theoretical physicist known for relativity.", wikipediaTitle: "Albert Einstein" },
  },
  {
    id: "seed_char_lovelace",
    label: "Ada Lovelace",
    aliases: ["Augusta Ada King"],
    category: "characters",
    types: ["human"],
    attributes: {
      human: true, fictional: false, alive: false, male: false,
      origin_europe: true, scientist: true, athlete: false, actor: false, musician: false, politician: false,
    },
    metadata: { popularity: 76, trustLevel: "trusted", summary: "19th-century English mathematician and pioneer of computing.", wikipediaTitle: "Ada Lovelace" },
  },
  {
    id: "seed_char_spiderman",
    label: "Spider-Man",
    aliases: ["Spiderman", "Peter Parker"],
    category: "characters",
    types: ["fictional_character"],
    attributes: {
      human: false, fictional: true, male: true,
      origin_north_america: true, superhero: true, marvel: true, dc: false, comic_character: true,
    },
    metadata: { popularity: 95, trustLevel: "trusted", summary: "Marvel Comics superhero bitten by a radioactive spider.", wikipediaTitle: "Spider-Man" },
  },
  {
    id: "seed_char_batman",
    label: "Batman",
    aliases: ["Bruce Wayne"],
    category: "characters",
    types: ["fictional_character"],
    attributes: {
      human: false, fictional: true, male: true,
      origin_north_america: true, superhero: true, marvel: false, dc: true, comic_character: true,
    },
    metadata: { popularity: 94, trustLevel: "trusted", summary: "DC Comics superhero protecting Gotham City.", wikipediaTitle: "Batman" },
  },
  {
    id: "seed_char_poirot",
    label: "Hercule Poirot",
    aliases: ["Poirot"],
    category: "characters",
    types: ["fictional_character"],
    attributes: {
      human: false, fictional: true, male: true,
      origin_europe: true, superhero: false, marvel: false, dc: false, comic_character: false,
    },
    metadata: { popularity: 72, trustLevel: "trusted", summary: "Fictional Belgian detective created by Agatha Christie.", wikipediaTitle: "Hercule Poirot" },
  },
  {
    id: "seed_char_naruto",
    label: "Naruto Uzumaki",
    aliases: ["Naruto"],
    category: "characters",
    types: ["fictional_character"],
    attributes: {
      human: false, fictional: true, male: true,
      origin_asia: true, origin_east_asia: true, language_japanese: true,
      superhero: false, marvel: false, dc: false, comic_character: true,
    },
    metadata: { popularity: 85, trustLevel: "trusted", summary: "Japanese manga and anime ninja protagonist.", wikipediaTitle: "Naruto Uzumaki" },
  },

  // === ANIMALS ===
  {
    id: "seed_animal_elephant",
    label: "Elephant",
    aliases: ["African Elephant", "Asian Elephant"],
    category: "animals",
    types: ["animal"],
    attributes: {
      animal: true, mammal: true, bird: false, reptile: false, amphibian: false,
      aquatic: false, wild_animal: true, carnivore: false, larger_than_dog: true, can_fly: false,
      origin_africa: true, origin_asia: true,
    },
    metadata: { popularity: 94, trustLevel: "trusted", summary: "Largest living land mammal, known for its trunk and tusks.", wikipediaTitle: "Elephant" },
  },
  {
    id: "seed_animal_lion",
    label: "Lion",
    aliases: ["African Lion", "Panthera leo"],
    category: "animals",
    types: ["animal"],
    attributes: {
      animal: true, mammal: true, bird: false, reptile: false, amphibian: false,
      aquatic: false, wild_animal: true, carnivore: true, larger_than_dog: true, can_fly: false,
      origin_africa: true, origin_asia: true,
    },
    metadata: { popularity: 94, trustLevel: "trusted", summary: "Large carnivorous wild cat native to Africa and India.", wikipediaTitle: "Lion" },
  },
  {
    id: "seed_animal_penguin",
    label: "Penguin",
    aliases: ["Emperor Penguin"],
    category: "animals",
    types: ["animal"],
    attributes: {
      animal: true, mammal: false, bird: true, reptile: false, amphibian: false,
      aquatic: true, wild_animal: true, carnivore: true, larger_than_dog: false, can_fly: false,
    },
    metadata: { popularity: 91, trustLevel: "trusted", summary: "Flightless aquatic bird adapted to Southern Hemisphere oceans.", wikipediaTitle: "Penguin" },
  },
  {
    id: "seed_animal_octopus",
    label: "Octopus",
    category: "animals",
    types: ["animal"],
    attributes: {
      animal: true, mammal: false, bird: false, reptile: false, amphibian: false,
      aquatic: true, wild_animal: true, carnivore: true, larger_than_dog: false, can_fly: false,
    },
    metadata: { popularity: 87, trustLevel: "trusted", summary: "Intelligent eight-armed marine cephalopod.", wikipediaTitle: "Octopus" },
  },
  {
    id: "seed_animal_axolotl",
    label: "Axolotl",
    category: "animals",
    types: ["animal"],
    attributes: {
      animal: true, mammal: false, bird: false, reptile: false, amphibian: true,
      aquatic: true, wild_animal: true, carnivore: true, larger_than_dog: false, can_fly: false,
      origin_south_america: false, origin_north_america: true,
    },
    metadata: { popularity: 74, trustLevel: "trusted", summary: "Neotenic aquatic salamander native to Mexico.", wikipediaTitle: "Axolotl" },
  },
  {
    id: "seed_animal_pangolin",
    label: "Pangolin",
    aliases: ["Scaly anteater"],
    category: "animals",
    types: ["animal"],
    attributes: {
      animal: true, mammal: true, bird: false, reptile: false, amphibian: false,
      aquatic: false, wild_animal: true, carnivore: true, larger_than_dog: false, can_fly: false,
      origin_africa: true, origin_asia: true,
    },
    metadata: { popularity: 66, trustLevel: "trusted", summary: "Nocturnal scaled mammal native to Africa and Asia.", wikipediaTitle: "Pangolin" },
  },

  // === OBJECTS ===
  {
    id: "seed_obj_smartphone",
    label: "Smartphone",
    aliases: ["Mobile phone", "Cell phone"],
    category: "objects",
    types: ["object"],
    attributes: {
      physical_object: true, electronic: true, handheld: true, portable: true,
      metallic: true, musical_instrument: false, household_item: true,
    },
    metadata: { popularity: 95, trustLevel: "trusted", summary: "Handheld touchscreen mobile computing device.", wikipediaTitle: "Smartphone" },
  },
  {
    id: "seed_obj_bicycle",
    label: "Bicycle",
    aliases: ["Bike"],
    category: "objects",
    types: ["object"],
    attributes: {
      physical_object: true, electronic: false, handheld: false, portable: false,
      metallic: true, musical_instrument: false, household_item: false,
    },
    metadata: { popularity: 93, trustLevel: "trusted", summary: "Human-powered two-wheeled pedal vehicle.", wikipediaTitle: "Bicycle" },
  },
  {
    id: "seed_obj_umbrella",
    label: "Umbrella",
    category: "objects",
    types: ["object"],
    attributes: {
      physical_object: true, electronic: false, handheld: true, portable: true,
      metallic: false, musical_instrument: false, household_item: true,
    },
    metadata: { popularity: 89, trustLevel: "trusted", summary: "Folding handheld canopy used for rain or sun.", wikipediaTitle: "Umbrella" },
  },
  {
    id: "seed_obj_sextant",
    label: "Sextant",
    category: "objects",
    types: ["object"],
    attributes: {
      physical_object: true, electronic: false, handheld: true, portable: true,
      metallic: true, musical_instrument: false, household_item: false,
    },
    metadata: { popularity: 54, trustLevel: "trusted", summary: "Doubly reflecting maritime navigation instrument.", wikipediaTitle: "Sextant" },
  },
  {
    id: "seed_obj_theremin",
    label: "Theremin",
    category: "objects",
    types: ["object"],
    attributes: {
      physical_object: true, electronic: true, handheld: false, portable: true,
      metallic: true, musical_instrument: true, household_item: false,
    },
    metadata: { popularity: 56, trustLevel: "trusted", summary: "Electronic musical instrument played without physical contact.", wikipediaTitle: "Theremin" },
  },

  // === PLACES ===
  {
    id: "seed_place_eiffel_tower",
    label: "Eiffel Tower",
    aliases: ["Tour Eiffel"],
    category: "places",
    types: ["place"],
    attributes: {
      natural_feature: false, human_made: true, sovereign_country: false,
      landmark: true, water_body: false, origin_europe: true,
    },
    metadata: { popularity: 96, trustLevel: "trusted", summary: "Wrought-iron lattice landmark tower in Paris, France.", wikipediaTitle: "Eiffel Tower" },
  },
  {
    id: "seed_place_taj_mahal",
    label: "Taj Mahal",
    category: "places",
    types: ["place"],
    attributes: {
      natural_feature: false, human_made: true, sovereign_country: false,
      landmark: true, water_body: false, origin_asia: true, origin_india: true,
    },
    metadata: { popularity: 95, trustLevel: "trusted", summary: "Ivory-white marble mausoleum in Agra, India.", wikipediaTitle: "Taj Mahal" },
  },
  {
    id: "seed_place_japan",
    label: "Japan",
    category: "places",
    types: ["place"],
    attributes: {
      natural_feature: false, human_made: false, sovereign_country: true,
      landmark: false, water_body: false, origin_asia: true, origin_east_asia: true,
    },
    metadata: { popularity: 95, trustLevel: "trusted", summary: "Island country in East Asia.", wikipediaTitle: "Japan" },
  },
  {
    id: "seed_place_grand_canyon",
    label: "Grand Canyon",
    category: "places",
    types: ["place"],
    attributes: {
      natural_feature: true, human_made: false, sovereign_country: false,
      landmark: true, water_body: false, origin_north_america: true,
    },
    metadata: { popularity: 90, trustLevel: "trusted", summary: "Steep-sided gorge carved by the Colorado River in Arizona.", wikipediaTitle: "Grand Canyon" },
  },
  {
    id: "seed_place_machu_picchu",
    label: "Machu Picchu",
    category: "places",
    types: ["place"],
    attributes: {
      natural_feature: false, human_made: true, sovereign_country: false,
      landmark: true, water_body: false, origin_south_america: true,
    },
    metadata: { popularity: 85, trustLevel: "trusted", summary: "15th-century Inca citadel high in the Peruvian Andes.", wikipediaTitle: "Machu Picchu" },
  },
  {
    id: "seed_place_lake_baikal",
    label: "Lake Baikal",
    aliases: ["Baikal"],
    category: "places",
    types: ["place"],
    attributes: {
      natural_feature: true, human_made: false, sovereign_country: false,
      landmark: false, water_body: true, origin_asia: true,
    },
    metadata: { popularity: 68, trustLevel: "trusted", summary: "World's deepest freshwater rift lake in Siberia.", wikipediaTitle: "Lake Baikal" },
  },

  // === BRANDS ===
  {
    id: "seed_brand_apple",
    label: "Apple",
    aliases: ["Apple Inc"],
    category: "brands",
    types: ["organization"],
    attributes: {
      tech_brand: true, apparel_brand: false, food_brand: false, automotive_brand: false,
      luxury_segment: true, origin_north_america: true,
    },
    metadata: { popularity: 97, trustLevel: "trusted", summary: "American technology company known for iPhone and Mac.", wikipediaTitle: "Apple Inc." },
  },
  {
    id: "seed_brand_nike",
    label: "Nike",
    category: "brands",
    types: ["organization"],
    attributes: {
      tech_brand: false, apparel_brand: true, food_brand: false, automotive_brand: false,
      luxury_segment: false, origin_north_america: true,
    },
    metadata: { popularity: 95, trustLevel: "trusted", summary: "American athletic footwear and apparel corporation.", wikipediaTitle: "Nike, Inc." },
  },
  {
    id: "seed_brand_amul",
    label: "Amul",
    category: "brands",
    types: ["organization"],
    attributes: {
      tech_brand: false, apparel_brand: false, food_brand: true, automotive_brand: false,
      luxury_segment: false, origin_asia: true, origin_india: true,
    },
    metadata: { popularity: 72, trustLevel: "trusted", summary: "Indian dairy cooperative brand based in Gujarat.", wikipediaTitle: "Amul" },
  },
  {
    id: "seed_brand_toyota",
    label: "Toyota",
    category: "brands",
    types: ["organization"],
    attributes: {
      tech_brand: false, apparel_brand: false, food_brand: false, automotive_brand: true,
      luxury_segment: false, origin_asia: true, origin_east_asia: true,
    },
    metadata: { popularity: 92, trustLevel: "trusted", summary: "Japanese multinational automotive manufacturer.", wikipediaTitle: "Toyota" },
  },
  {
    id: "seed_brand_bang_olufsen",
    label: "Bang & Olufsen",
    aliases: ["B&O"],
    category: "brands",
    types: ["organization"],
    attributes: {
      tech_brand: true, apparel_brand: false, food_brand: false, automotive_brand: false,
      luxury_segment: true, origin_europe: true,
    },
    metadata: { popularity: 62, trustLevel: "trusted", summary: "Danish luxury consumer audio brand founded in 1925.", wikipediaTitle: "Bang & Olufsen" },
  },

  // === FOOD ===
  {
    id: "seed_food_pizza",
    label: "Pizza",
    category: "food",
    types: ["food"],
    attributes: {
      sweet: false, savory: true, beverage: false, contains_meat: false,
      contains_dairy: true, cooked_hot: true, fermented: true, origin_europe: true,
    },
    metadata: { popularity: 96, trustLevel: "trusted", summary: "Italian baked flatbread dish with tomato sauce and cheese.", wikipediaTitle: "Pizza" },
  },
  {
    id: "seed_food_sushi",
    label: "Sushi",
    category: "food",
    types: ["food"],
    attributes: {
      sweet: false, savory: true, beverage: false, contains_meat: true,
      contains_dairy: false, cooked_hot: false, fermented: false, origin_asia: true, origin_east_asia: true,
    },
    metadata: { popularity: 93, trustLevel: "trusted", summary: "Japanese dish of vinegared rice with seafood or vegetables.", wikipediaTitle: "Sushi" },
  },
  {
    id: "seed_food_masala_dosa",
    label: "Masala Dosa",
    aliases: ["Dosa"],
    category: "food",
    types: ["food"],
    attributes: {
      sweet: false, savory: true, beverage: false, contains_meat: false,
      contains_dairy: false, cooked_hot: true, fermented: true,
      origin_asia: true, origin_india: true, origin_south_india: true,
    },
    metadata: { popularity: 76, trustLevel: "trusted", summary: "Crispy South Indian fermented rice-lentil crepe with potato filling.", wikipediaTitle: "Masala dosa" },
  },
  {
    id: "seed_food_kimchi",
    label: "Kimchi",
    category: "food",
    types: ["food"],
    attributes: {
      sweet: false, savory: true, beverage: false, contains_meat: false,
      contains_dairy: false, cooked_hot: false, fermented: true, origin_asia: true, origin_east_asia: true,
    },
    metadata: { popularity: 80, trustLevel: "trusted", summary: "Traditional Korean fermented vegetable side dish.", wikipediaTitle: "Kimchi" },
  },
  {
    id: "seed_food_croissant",
    label: "Croissant",
    category: "food",
    types: ["food"],
    attributes: {
      sweet: true, savory: false, beverage: false, contains_meat: false,
      contains_dairy: true, cooked_hot: true, fermented: true, origin_europe: true,
    },
    metadata: { popularity: 89, trustLevel: "trusted", summary: "Flaky French crescent-shaped laminated butter pastry.", wikipediaTitle: "Croissant" },
  },

  // === ANYTHING ===
  {
    id: "seed_any_chess",
    label: "Chess",
    category: "anything",
    types: ["concept"],
    attributes: {
      human: false, fictional: false, animal: false, physical_object: false,
      abstract_concept: true, origin_asia: true, origin_india: true,
    },
    metadata: { popularity: 95, trustLevel: "trusted", summary: "Two-player abstract strategy board game played on an 8x8 grid.", wikipediaTitle: "Chess" },
  },
  {
    id: "seed_any_bitcoin",
    label: "Bitcoin",
    aliases: ["BTC"],
    category: "anything",
    types: ["concept"],
    attributes: {
      human: false, fictional: false, animal: false, physical_object: false,
      abstract_concept: true, released_after_2010: false,
    },
    metadata: { popularity: 91, trustLevel: "trusted", summary: "First decentralized cryptocurrency launched in 2009.", wikipediaTitle: "Bitcoin" },
  },
  {
    id: "seed_any_solar_eclipse",
    label: "Solar Eclipse",
    aliases: ["Eclipse"],
    category: "anything",
    types: ["event"],
    attributes: {
      human: false, fictional: false, animal: false, physical_object: false,
      abstract_concept: true,
    },
    metadata: { popularity: 88, trustLevel: "trusted", summary: "Astronomical alignment when the Moon casts its shadow on Earth.", wikipediaTitle: "Solar eclipse" },
  },
  {
    id: "seed_any_voyager_1",
    label: "Voyager 1",
    category: "anything",
    types: ["object"],
    attributes: {
      human: false, fictional: false, animal: false, physical_object: true,
      abstract_concept: false, electronic: true, origin_north_america: true,
    },
    metadata: { popularity: 79, trustLevel: "trusted", summary: "NASA space probe launched in 1977 in interstellar space.", wikipediaTitle: "Voyager 1" },
  },
];

export function seedKnowledgeBase(knowledgeBase) {
  if (!knowledgeBase) return 0;
  if (knowledgeBase.getEntityCount() >= SEED_ENTITIES.length) {
    return 0;
  }
  const existingIds = new Set(knowledgeBase.getEntityIds(5000));
  const missing = SEED_ENTITIES.filter((e) => !existingIds.has(e.id));
  if (missing.length > 0) {
    knowledgeBase.addMany(missing);
  }
  return missing.length;
}
