// A common vocabulary for lead-text, linked-data and language-model designs.
// Match evidence in the right domain. Absence of a phrase never means "No".
const rules = {
  characters: {
    violinist: ["Do they play the violin?", /violinist/],
    basketball: ["Do they play basketball?", /basketball player/],
    baseball: ["Do they play baseball?", /baseball player/],
    motor_racing: ["Are they a racing driver?", /racing driver/],
    goalkeeper: ["Do they play as a goalkeeper?", /goalkeeper/],
    midfield: ["Do they play in midfield?", /midfielder/],
    defence: ["Do they play as a defender?", /plays? as a defender/],
    filmfare: [
      "Have they won a Filmfare Award?",
      /won (?:a |the )?filmfare award/,
    ],
    sings_pop: [
      "Are they known for pop music?",
      /pop (?:music|singer|star)|dance-pop|pop rock/,
    ],
    plays_rock: [
      "Are they known for rock music?",
      /rock (?:music|band|singer|guitarist)|rock and roll|heavy metal/,
    ],
    jazz_music: [
      "Are they known for jazz?",
      /jazz (?:music|singer|pianist|trumpeter|guitarist)/,
    ],
    classical_music: [
      "Are they known for classical music?",
      /classical (?:music|composer|pianist)|opera composer|romantic era|symphonies/,
    ],
    comedy_performer: [
      "Are they known for comedy?",
      /comedian|comic actor|comedy (?:actor|actress|roles)|stand-up comic/,
    ],
    news_media: [
      "Are they known for journalism?",
      /journalist|news presenter|news anchor|news correspondent/,
    ],
    business_person: [
      "Did they run a business?",
      /entrepreneur|businessman|businesswoman|chief executive officer|co-founder of/,
    ],
    activism: [
      "Did they campaign for social change?",
      /rights activist|political activist|social reformer|independence activist|civil rights leader/,
    ],
    military: [
      "Did they serve in the military?",
      /military officer|served in the (?:army|navy|air force)|military commander|army officer/,
    ],
    royalty: [
      "Were they part of a royal family?",
      /(?:king|queen|emperor|prince|princess) of|royal family/,
    ],
    nobel: [
      "Did they win a Nobel Prize?",
      /nobel (?:peace )?(?:prize|laureate)/,
    ],
    oscar_person: [
      "Have they won an Oscar?",
      /(?:won|winner of|received) (?:an |the |two |three )?academy awards?/,
    ],
    screenwriter: [
      "Have they written a film script?",
      /screenwriter|wrote (?:the )?screenplay/,
    ],
    ball_sport: [
      "Do they play a sport with a ball?",
      /footballer|soccer player|cricketer|(?:baseball|basketball|tennis|volleyball|football) player/,
    ],
    band_member: [
      "Were they in a music group?",
      /(?:member|lead singer|guitarist|drummer|bassist|vocalist|frontman) of (?:the )?(?:\w+ ){0,3}(?:band|group)/,
    ],
    magic_user: [
      "Does your character use magic?",
      /wizard|witch|sorcerer|magical (?:powers|abilities)/,
    ],
    detective: [
      "Does your character investigate crimes?",
      /detective|private investigator|police inspector/,
    ],
    nonhuman_animal: [
      "Is your character an animal?",
      /anthropomorphic (?:animal|dog|cat|mouse|bear|duck|rabbit)|fictional (?:dog|cat|mouse|bear|duck|rabbit)/,
    ],
    wears_mask: [
      "Does your character wear a mask?",
      /wears (?:a|an|his|her) (?:\w+ ){0,2}mask|masked (?:hero|vigilante)/,
    ],
    space_story: [
      "Is your character connected to outer space?",
      /space opera|space fantasy|space travel|intergalactic|space adventure/,
    ],
    birth_before_1900: ["Were they born before 1900?"],
    birth_before_1970: ["Were they born before 1970?"],
    birth_before_1990: ["Were they born before 1990?"],
  },
  movies: {
    adaptation: [
      "Is it adapted from an earlier work?",
      /film adaptation|adapted from/,
    ],
    space_setting: [
      "Does much of the story happen in space?",
      /space opera|space adventure|outer space|interstellar travel|space exploration/,
    ],
    school_setting: [
      "Is the story set at a school?",
      /(?:set|takes place) (?:at|in) (?:a |an )?(?:\w+ ){0,2}(?:school|university)|high school students/,
    ],
    police_story: [
      "Does it involve a police investigation?",
      /police procedural|police detective|investigates? (?:a|the) murder/,
    ],
    based_on_life: [
      "Is it based on a real person's life?",
      /biographical (?:film|drama|movie)|biopic|based on the life of/,
    ],
    superhero_film: [
      "Does it feature a superhero?",
      /superhero|comic book hero/,
    ],
    genre_adventure: [
      "Is it an adventure story?",
      /adventure (?:film|movie|comedy|drama|series)|action.adventure/,
    ],
    sport_story: [
      "Is a sport central to the story?",
      /sports? (?:film|movie|drama|comedy)|football team|cricket team/,
    ],
    animated_3d: [
      "Does it use computer animation?",
      /computer.animated|3d animation/,
    ],
    streaming_release: [
      "Was it first released on a streaming service?",
      /netflix original|debuted on (?:netflix|amazon prime video)|released (?:on|by) netflix/,
    ],
    period_story: [
      "Is it set in a past historical era?",
      /historical (?:film|series|drama)|period (?:film|drama|piece)/,
    ],
    language_telugu: [
      "Was it originally in Telugu?",
      /telugu.language|telugu (?:film|movie)/,
    ],
    language_malayalam: [
      "Was it originally in Malayalam?",
      /malayalam.language|malayalam (?:film|movie)/,
    ],
    language_french: ["Was it originally in French?", /french.language/],
    language_spanish: ["Was it originally in Spanish?", /spanish.language/],
    debut_before_1960: ["Did it first come out before 1960?"],
    debut_before_2000: ["Did it first come out before 2000?"],
  },
  animals: {
    water_bird: [
      "Is it a water bird?",
      /waterfowl|waterbird|seabird|wading bird|aquatic bird/,
    ],
    hooves: [
      "Does it have hooves?",
      /ungulate|hoofed mammal|hooves|bovid|equine/,
    ],
    antlers: ["Does it grow antlers?", /antlers/],
    dog_family: [
      "Is it part of the dog family?",
      /canid|family canidae|dog family/,
    ],
    bear_family: [
      "Is it a type of bear?",
      /family ursidae|species of bear|bear family/,
    ],
    flightless: ["Is it a bird that cannot fly?", /flightless bird/],
    long_neck: [
      "Does it have a noticeably long neck?",
      /long.necked|long (?:slender )?neck/,
    ],
    tusks: ["Does it have tusks?", /tusks|tusked/],
    fur: ["Does it have fur?", /fur|furry coat|thick coat|hairy coat/],
    black_white: [
      "Is it mainly black and white?",
      /black.and.white (?:fur|plumage|feathers|coat|body|stripes)/,
    ],
    endangered: [
      "Has it been listed as threatened with extinction?",
      /(?:critically )?endangered species|listed as (?:endangered|vulnerable)|threatened with extinction/,
    ],
    scavenger: ["Does it feed on dead animals?", /scavenger|feeds on carrion/],
    grassland: [
      "Does it live in grasslands?",
      /savanna|savannah|grasslands?|prairies?/,
    ],
    pouch: [
      "Does it carry its young in a pouch?",
      /marsupial pouch|in (?:its|the|a) pouch/,
    ],
    hard_shell: [
      "Does it have a hard shell?",
      /protective shell|hard shell|carapace/,
    ],
  },
  brands: {
    retail: ["Does it run shops?", /retail chain|chain of stores/],
    pharmaceuticals: [
      "Does it make medicines?",
      /pharmaceutical (?:company|manufacturer)/,
    ],
    oil_company: [
      "Is it an oil company?",
      /petroleum company|oil and gas company/,
    ],
    food_chain: [
      "Does it run restaurants or cafés?",
      /restaurant chain|chain of (?:restaurants|coffeehouses)|fast.food (?:company|chain)|coffeehouse chain/,
    ],
    makes_phones: [
      "Does it make mobile phones?",
      /(?:manufactures?|makes?|produces?|products include) (?:\w+ ){0,5}(?:mobile phones|smartphones)|smartphone manufacturer/,
    ],
    microchips: [
      "Does it make computer chips?",
      /semiconductor (?:company|manufacturer)|graphics processing units|microprocessors/,
    ],
    makes_planes: [
      "Does it build aircraft?",
      /aircraft manufacturer|manufactures aircraft|manufactures airplanes|aerospace manufacturer/,
    ],
    motorcycle: [
      "Does it make motorcycles?",
      /motorcycle manufacturer|manufactures (?:\w+ ){0,3}motorcycles|automobiles and motorcycles/,
    ],
    airline: ["Is it an airline?", /airline|flag carrier/],
    shopping: [
      "Can you shop through its website or app?",
      /online shopping|e.commerce|online marketplace|online retail/,
    ],
    footwear_brand: [
      "Is it known for shoes?",
      /footwear|athletic shoes|sports shoes/,
    ],
    social_network: [
      "Does it run a social network?",
      /social (?:networking|media) (?:service|platform|website|company)/,
    ],
    streaming: [
      "Is it known for streaming music or video?",
      /streaming (?:service|platform|media)|video on demand|music streaming/,
    ],
    founded_before_1900: ["Was it founded before 1900?"],
    founded_before_1990: ["Was it founded before 1990?"],
  },
  food: {
    legumes: [
      "Does it usually contain beans or lentils?",
      /lentils?|chickpeas?|kidney beans|black beans|urad dal|black gram/,
    ],
    egg_dish: [
      "Is egg a main ingredient?",
      /egg.based|made (?:from|with) (?:beaten )?eggs/,
    ],
    wheat_food: [
      "Is it usually made with wheat?",
      /wheat flour|semolina|durum wheat/,
    ],
    nuts: [
      "Does it normally contain nuts?",
      /chopped nuts|pistachios|walnuts|cashew nuts|almonds/,
    ],
    fermented_batter: [
      "Is it made from fermented batter?",
      /fermented (?:rice )?batter/,
    ],
    folded_filled: [
      "Does it have a filling?",
      /filled with|stuffed with|filling of|wrapped around/,
    ],
    layered: [
      "Is it made in layers?",
      /layers of|layered (?:dish|dessert|pastry)/,
    ],
    flat_food: [
      "Is it usually thin and flat?",
      /flatbread|thin pancake|thin flat|flat cake/,
    ],
    coffee_drink: [
      "Does it contain coffee?",
      /coffee.based|made (?:with|from) coffee|espresso.based/,
    ],
    tea_drink: ["Is it made with tea?", /tea.based|made (?:with|from) tea/],
    fruit_food: [
      "Is fruit a main ingredient?",
      /fruit.based|made (?:from|with) fruit|fruit juice/,
    ],
    south_indian: [
      "Is it associated with southern India?",
      /south indian|southern india|tamil cuisine|south india/,
    ],
  },
  places: {
    historic_building: [
      "Is it a historic building?",
      /historic building|historical building|ancient temple|medieval castle/,
    ],
    waterfall: ["Is it a waterfall?", /waterfalls?|group of falls/],
    protected_area: [
      "Is it a protected natural area?",
      /nature reserve|national park|protected area|wildlife sanctuary/,
    ],
    ancient_city: [
      "Was it a city in ancient times?",
      /ancient city|ancient capital|ancient settlement/,
    ],
    monument: ["Is it a monument?", /monument|memorial/],
    mediterranean: [
      "Is it by the Mediterranean Sea?",
      /mediterranean (?:coast|sea|island)/,
    ],
    pacific: [
      "Is it in or beside the Pacific Ocean?",
      /pacific ocean|pacific coast|pacific island/,
    ],
    atlantic: [
      "Is it in or beside the Atlantic Ocean?",
      /atlantic (?:ocean|coast)/,
    ],
    landlocked: ["Does it lack a coastline?", /landlocked/],
    federation: [
      "Is it made up of states or provinces in a federation?",
      /federal republic|federal state|federal parliamentary|federation of/,
    ],
    southern_island: [
      "Is it an island in the Southern Hemisphere?",
      /island in the southern hemisphere/,
    ],
  },
  objects: {
    cleaning: [
      "Is it used for cleaning?",
      /used (?:for cleaning|to clean)|cleaning tool|cleaning instrument/,
    ],
    medical: [
      "Is it used in medicine?",
      /medical (?:device|instrument|equipment)|surgical instrument/,
    ],
    cutting: [
      "Is it used for cutting?",
      /cutting tool|cutting instrument|used (?:to cut|for cutting)/,
    ],
    cooking: [
      "Is it used to cook food?",
      /cooking (?:vessel|utensil|device)|used (?:for cooking|to cook)/,
    ],
    storage_container: [
      "Is it meant to hold things?",
      /type of (?:container|bag)|container (?:used|designed|for)|storage container/,
    ],
    vehicle: [
      "Do people travel in or on it?",
      /vehicle|means of transport|mode of transport/,
    ],
    wheels: ["Does it have wheels?", /wheeled|two.wheel|four.wheel|wheels/],
    bowed: ["Is it played with a bow?", /bowed string|played with a bow/],
    brass_wind: ["Is it a brass instrument?", /brass instrument|brass family/],
    woodwind: [
      "Is it a woodwind instrument?",
      /woodwind instrument|woodwind family/,
    ],
    gas_element: [
      "Is it a gas at room temperature?",
      /gas at (?:room temperature|standard)|noble gas|colourless gas|colorless gas/,
    ],
    radioactive: [
      "Is it a radioactive element?",
      /radioactive (?:element|metal)|no stable isotopes|highly radioactive/,
    ],
    precious_metal: ["Is it considered a precious metal?", /precious metal/],
    atomic_under_30: ["Is its atomic number below 30?"],
    atomic_under_60: ["Is its atomic number below 60?"],
  },
  anything: {
    light_effect: [
      "Does it involve light?",
      /optical (?:effect|phenomenon)|light waves?|rays? of light|visible light|optics/,
    ],
    electrical: [
      "Does it involve electricity?",
      /electric(?:al)? (?:current|charge|field|conduction|resistance)|electromagnetic/,
    ],
    magnetic: [
      "Does it involve magnetism?",
      /magnetic (?:field|force|materials)|magnetism/,
    ],
    nuclear: [
      "Does it involve atomic nuclei?",
      /atomic (?:nuclei|nucleus)|nuclear (?:reaction|physics|process)/,
    ],
    heat_effect: [
      "Does it involve heat or temperature?",
      /heat transfer|thermodynamics|temperature difference|thermal (?:energy|motion|conduction)/,
    ],
    liquids: [
      "Does it involve the movement of liquids or gases?",
      /fluid dynamics|fluid mechanics|fluid flow|flow of a fluid|fluid motion/,
    ],
    wave_effect: [
      "Does it involve waves?",
      /wave (?:motion|propagation|speed|frequency)|waves? (?:of|in)|sound waves?|wavelength/,
    ],
    astronomy: [
      "Is it connected with astronomy?",
      /astronomy|astrophysics|black holes?|stars? and galaxies|solar system/,
    ],
    named_person: [
      "Is it named after a person?",
      /named (?:after|for) (?:the )?(?:\w+ ){0,3}(?:scientist|physicist|mathematician|chemist)/,
    ],
    festival: [
      "Is it a festival or holiday?",
      /festival|public holiday|celebration|religious holiday/,
    ],
    dice: [
      "Do players roll dice?",
      /dice game|rolling dice|roll of (?:a |the )?di[ec]/,
    ],
    board: [
      "Do people play it on a board?",
      /board game|playing board|game board/,
    ],
    two_players: [
      "Is it usually played by two people?",
      /two.player|for two players|played by two players/,
    ],
    puzzle: ["Is it a puzzle?", /puzzle|logic game/],
  },
};
export const facetQuestions = Object.fromEntries(
  Object.values(rules).flatMap((group) =>
    Object.entries(group).map(([k, [question]]) => [k, question]),
  ),
);
export const domainKeys = Object.fromEntries(
  Object.entries(rules).map(([k, v]) => [k, Object.keys(v)]),
);
export function readFacets(domain, lead) {
  const result = {};
  for (const [key, [, pattern]] of Object.entries(rules[domain] || {})) {
    if (pattern?.test(lead)) result[key] = true;
  }
  return result;
}
