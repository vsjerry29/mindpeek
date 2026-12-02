import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";
import Groq from "groq-sdk";

export const MAX_QUESTIONS = 80;
export const MIN_QUESTIONS_BEFORE_GUESS = 4;

export const VALID_ANSWERS = new Set([
  "Yes",
  "No",
  "Don't Know",
  "Probably",
  "Probably Not",
]);

export const VALID_CATEGORIES = new Set([
  "characters",
  "animals",
  "objects",
  "places",
  "movies",
  "brands",
  "food",
  "anything",
]);

const CATEGORY_LABELS = {
  characters: "Characters (real people or fictional characters)",
  animals: "Animals (living or extinct creatures)",
  objects: "Objects (everyday items, tools, inventions, or things)",
  places: "Places (countries, cities, landmarks, or natural wonders)",
  movies: "Movies & TV (films, series, or animated shows)",
  brands: "Brands (companies, products, or famous labels)",
  food: "Food (dishes, fruits, snacks, or drinks)",
  anything: "Anything (person, character, animal, object, place, work, or concept)",
};

const VALID_REACTIONS = new Set([
  "curious",
  "happy",
  "pondering",
  "excited",
  "eureka",
]);

const STOP_WORDS = new Set([
  "is",
  "it",
  "a",
  "an",
  "the",
  "this",
  "that",
  "are",
  "you",
  "thinking",
  "of",
  "does",
  "do",
  "has",
  "have",
  "can",
  "would",
  "usually",
  "typically",
  "primarily",
  "generally",
  "commonly",
  "often",
  "mainly",
  "considered",
  "known",
  "for",
  "being",
  "character",
  "person",
  "animal",
  "object",
  "thing",
  "place",
  "brand",
  "food",
  "entity",
  "in",
  "on",
  "or",
  "and",
  "to",
  "from",
  "with",
]);

const EXCLUSIVE_BRANCHES = [
  ["mammal", "bird", "reptile", "amphibian", "fish", "insect", "arachnid", "crustacean", "mollusk"],
  ["fictional", "real person"],
  ["living", "non-living", "inanimate"],
  ["electronic", "non-electronic"],
  ["animated", "live-action"],
  ["sweet", "savory"],
  ["liquid", "solid"],
  ["summer", "winter"],
  ["marvel", "dc"],
  ["north america", "south america", "europe", "asia", "africa", "oceania", "antarctica"],
  ["physics", "chemistry", "biology", "mathematics", "literature", "visual art"],
  ["science", "literature", "visual art", "athlete", "politician", "musician"],
];

const ALLOWED_SINGLE_CAP_TRAITS = new Set([
  "american",
  "british",
  "english",
  "scottish",
  "irish",
  "french",
  "italian",
  "german",
  "spanish",
  "portuguese",
  "japanese",
  "chinese",
  "korean",
  "indian",
  "russian",
  "african",
  "asian",
  "european",
  "australian",
  "canadian",
  "mexican",
  "brazilian",
  "argentine",
  "belgian",
  "danish",
  "swedish",
  "norwegian",
  "dutch",
  "swiss",
  "greek",
  "roman",
  "egyptian",
  "christian",
  "catholic",
  "jewish",
  "muslim",
  "islamic",
  "buddhist",
  "hindu",
  "human",
  "mammal",
  "alive",
  "male",
  "female",
  "fictional",
]);

const PREDICATE_KEYWORDS_RE =
  /\b(in|on|from|at|by|for|with|about|of|to|known|made|used|born|created|released|located|found|alive|real|fictional|human|male|female|animated|live|primarily|mainly|usually|typically|originally|part|member|associated|related|connected|considered|famous|popular|common|based|set|built|grown|eaten|served|worn|played|driven|capable|powered|sweet|savory|spicy|liquid|solid|electronic|electric|aquatic|nocturnal|carnivorous|herbivorous|toxic|endangered|smaller|larger|bigger|older|newer|faster|higher|lower)\b/i;

function isDisguisedEntityGuess(cleanQuestion) {
  if (/^(are you thinking of|could (it|this) be|is (it|this|that)( \w+)? (named|called))\b/i.test(cleanQuestion)) {
    return true;
  }

  const m = cleanQuestion.match(
    /^(?:is|was)\s+(?:this\s+(?:character|person|hero|villain|animal|creature|object|thing|place|landmark|movie|film|show|series|tv show|brand|company|food|dish|entity)|the\s+(?:character|person|entity)|your\s+(?:character|person|entity|answer)|it|this|that)\s+(?:the\s+)?([^?]+)\?$/i
  );
  if (!m) return false;

  const rawTail = m[1].trim();
  if (/^(a|an)\s+/i.test(rawTail)) return false;
  if (PREDICATE_KEYWORDS_RE.test(rawTail)) return false;

  const words = rawTail.split(/\s+/).filter(Boolean);
  if (words.length === 0 || words.length > 5) return false;
  if (words.length === 1 && ALLOWED_SINGLE_CAP_TRAITS.has(words[0].toLowerCase())) {
    return false;
  }

  // Require at least one capitalized token (Proper Noun guess like "Spider-Man", "Iron Man", "Hulk", "Eiffel Tower")
  return words.some((w) => /^[A-Z0-9][A-Za-z0-9'&.-]*$/.test(w) && w.length > 1);
}

const FALLBACK_BANK = {
  characters: [
    "Is this character or person fictional?",
    "Is this character or person originally from North America?",
    "Are they primarily known from movies or television?",
    "Are they known for sports or athletics?",
    "Are they male?",
    "Did they become famous after the year 2000?",
    "Are they associated with science, politics, or history?",
    "Do they wear a distinctive costume or uniform?",
  ],
  animals: [
    "Is it a mammal?",
    "Does it live primarily in the wild rather than as a pet or farm animal?",
    "Is it larger than a medium-sized dog?",
    "Does it live primarily in or around water?",
    "Is it native to Africa or Asia?",
    "Is it mainly carnivorous?",
    "Can it fly?",
    "Is it covered in fur or hair rather than scales, feathers, or smooth skin?",
  ],
  objects: [
    "Does it use electricity or batteries to work?",
    "Can you easily hold it in one hand?",
    "Is it commonly found inside a typical home?",
    "Is it used primarily for measuring, navigation, or scientific work?",
    "Is it used to make or play music?",
    "Is it used mainly outdoors for weather protection, travel, or sports?",
    "Was it invented before the year 1900?",
    "Does it have wheels or spinning gears?",
  ],
  places: [
    "Is it a natural feature rather than something built by humans?",
    "Is it located in Europe or Asia?",
    "Is it a whole country or sovereign nation?",
    "Is it located near an ocean or major sea?",
    "Is it a world-famous tourist landmark or monument?",
    "Does it have a hot or tropical climate for most of the year?",
    "Is it in the Southern Hemisphere?",
    "Do millions of people live directly inside it?",
  ],
  movies: [
    "Is it a television series rather than a standalone movie?",
    "Is it animated?",
    "Was it first released after the year 2000?",
    "Is it primarily a comedy or family-friendly story?",
    "Does it involve science fiction, fantasy, or supernatural elements?",
    "Was it originally produced in English in the United States?",
    "Is it part of a multi-part franchise or sequel series?",
    "Does it focus heavily on action, crime, or suspense?",
  ],
  brands: [
    "Is it primarily a technology or electronics brand?",
    "Is it a food, snack, or beverage brand?",
    "Was the company founded in the United States?",
    "Is it known mainly for clothing, shoes, or luxury fashion?",
    "Was the brand founded before 1970?",
    "Do consumers buy its products mostly in physical supermarkets?",
    "Is its logo famously red, blue, or black-and-white?",
    "Is it an automotive or transportation brand?",
  ],
  food: [
    "Is it typically served as a sweet dish or dessert rather than savory?",
    "Is it a natural fruit, vegetable, or raw ingredient rather than a prepared dish?",
    "Is it usually eaten hot or cooked?",
    "Did it originate in Europe or the Americas?",
    "Is it a beverage or drinkable item?",
    "Does it commonly contain meat, poultry, or seafood?",
    "Does it typically contain dairy or cheese?",
    "Is it commonly eaten with your hands without utensils?",
  ],
  anything: [
    "Is it a living thing or a real/fictional person?",
    "Is it a physical object you could touch?",
    "Is it created by humans rather than occurring naturally?",
    "Is it fictional or imaginary?",
    "Is it larger than a human being?",
    "Is it found primarily indoors or in everyday homes?",
    "Is it famous worldwide across many cultures?",
    "Did it exist or originate before the year 1950?",
  ],
};

const GEMINI_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    type: {
      type: Type.STRING,
      enum: ["question", "guess"],
      description:
        "Use 'question' to narrow down candidates, or 'guess' ONLY when ready to commit to one specific final answer.",
    },
    question: {
      type: Type.STRING,
      description:
        "Required when type='question'. Exactly one concise yes/no question ending with '?'.",
    },
    guess: {
      type: Type.STRING,
      description:
        "Required when type='guess'. Common everyday name of the specific entity (e.g. 'Lion' not 'Panthera leo', 'Lionel Messi', 'Eiffel Tower').",
    },
    articleLabel: {
      type: Type.STRING,
      description:
        "Natural phrasing for display (e.g. 'A Lion', 'Lionel Messi', 'The Eiffel Tower').",
    },
    summary: {
      type: Type.STRING,
      description:
        "Brief one-line factual description of the guessed entity (max 90 chars).",
    },
    wikipediaTitle: {
      type: Type.STRING,
      description:
        "Best English Wikipedia article title for image lookup.",
    },
    confidence: {
      type: Type.NUMBER,
      description:
        "Your certainty (0.0 to 1.0) that you know the EXACT single secret entity right now. Must be <= 0.45 early in the game and >= 0.85 only when ready to guess.",
    },
    reaction: {
      type: Type.STRING,
      enum: ["curious", "happy", "pondering", "excited", "eureka"],
      description: "Zeeckoo expression for this turn.",
    },
  },
  required: ["type", "confidence", "reaction"],
};

export function sanitizeText(value, maxLen = 200) {
  let out = "";
  for (const ch of String(value ?? "")) {
    const code = ch.charCodeAt(0);
    out += code < 32 || code === 127 ? " " : ch;
  }
  return out.replace(/\s+/g, " ").trim().slice(0, maxLen);
}

export function normalizeQuestionTokens(text) {
  const synonyms = {
    tv: "television",
    film: "movie",
    films: "movie",
    movies: "movie",
    cinema: "movie",
    fictional: "fiction",
  };
  return sanitizeText(text, 220)
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 1 && !STOP_WORDS.has(w))
    .map((w) => synonyms[w] || (w.endsWith("s") && w.length > 4 ? w.slice(0, -1) : w));
}

export function normalizeEntityKey(name) {
  return sanitizeText(name, 120)
    .toLowerCase()
    .replace(/^(a|an|the)\s+/i, "")
    .replace(/[^a-z0-9]/g, "");
}

function jaccardSimilarity(tokensA, tokensB) {
  if (tokensA.length === 0 || tokensB.length === 0) return 0;
  const setA = new Set(tokensA);
  const setB = new Set(tokensB);
  let intersection = 0;
  for (const t of setA) {
    if (setB.has(t)) intersection++;
  }
  const union = new Set([...setA, ...setB]).size;
  return union === 0 ? 0 : intersection / union;
}

export function detectQuestionIssue(question, answers = []) {
  const clean = sanitizeText(question, 220);
  if (!clean) return "Empty question text";

  if (isDisguisedEntityGuess(clean)) {
    return "Do not ask if it is a specific named entity inside type='question'; ask a defining trait or return type='guess'";
  }

  const candidateNorm = clean.toLowerCase().replace(/[^a-z0-9]/g, "");
  const candidateTokens = normalizeQuestionTokens(clean);

  for (const item of answers) {
    const prevNorm = sanitizeText(item.question, 220)
      .toLowerCase()
      .replace(/[^a-z0-9]/g, "");
    if (candidateNorm === prevNorm) {
      return `Exact duplicate of previous question: "${item.question}"`;
    }

    const prevTokens = normalizeQuestionTokens(item.question);
    const sim = jaccardSimilarity(candidateTokens, prevTokens);
    if (sim >= 0.72) {
      return `Too similar to previous question: "${item.question}"`;
    }
    if (
      candidateTokens.length > 0 &&
      prevTokens.length > 0 &&
      ((candidateTokens.length <= 2 &&
        prevTokens.length <= 2 &&
        candidateTokens.every((t) => prevTokens.includes(t))) ||
        (prevTokens.length === 2 &&
          candidateTokens.length <= 4 &&
          prevTokens.every((t) => candidateTokens.includes(t))))
    ) {
      return `Overlaps same core trait as "${item.question}"`;
    }
  }

  // Check exclusive branch contradictions against confirmed YES answers
  const candidateLower = clean.toLowerCase();
  const confirmedYes = answers
    .filter((a) => a.answer === "Yes")
    .map((a) => a.question.toLowerCase());
  const confirmedNo = answers
    .filter((a) => a.answer === "No")
    .map((a) => a.question.toLowerCase());

  // Prevent real-person vs fictional-medium origin traps
  const isConfirmedRealPerson =
    confirmedYes.some((q) => /\breal\b.*\bperson\b|\bhistorical figure\b|\bcurrently alive\b/.test(q)) ||
    confirmedNo.some((q) => /\bfictional\b/.test(q));
  const isConfirmedFictional =
    confirmedYes.some((q) => /\bfictional\b|\bsuperhero\b|\bcomic book\b|\banime\b|\bvideo game\b/.test(q)) ||
    confirmedNo.some((q) => /\breal\b.*\bperson\b/.test(q));
  if (
    isConfirmedRealPerson &&
    /\bfrom a (movie|tv|television|book|novel|comic|video game|manga)\b|\boriginate from\b/.test(candidateLower)
  ) {
    return "Redundant fictional-medium question for a confirmed real person";
  }
  if (isConfirmedFictional && /\bfictional\b|\breal person\b/.test(candidateLower)) {
    return "Fictional vs real-person distinction is already answered";
  }

  // Prevent scientist vs athlete / sports domain contradictions
  const isConfirmedScience = confirmedYes.some(
    (q) => !/science fiction/.test(q) && /\b(science|scientific|scientist|physics|chemistry|biology|mathematics|mathematician)\b/.test(q)
  );
  if (isConfirmedScience && /\b(sports?|athletics?|athletes?)\b/.test(candidateLower)) {
    return "Contradicts confirmed science/academic branch (sport/athletics)";
  }

  // Prevent single-year or decade-by-decade enumeration loops (e.g., 1963? 1964? 1965? or 1940s? 1950s?)
  const yearPattern = /\b(1[0-9]{3}|20[0-2][0-9])s?\b/;
  if (yearPattern.test(candidateLower)) {
    const priorYearQuestions = answers.filter((a) =>
      yearPattern.test(a.question.toLowerCase())
    ).length;
    if (priorYearQuestions >= 2) {
      return "Too many consecutive year/decade questions; switch to defining traits, region, or role";
    }
  }

  for (const group of EXCLUSIVE_BRANCHES) {
    const matchedYesBranches = group.filter((term) =>
      confirmedYes.some((q) => new RegExp(`\\b${term}s?\\b`, "i").test(q))
    );
    if (matchedYesBranches.length === 1) {
      const confirmedTerm = matchedYesBranches[0];
      const conflictingTerm = group.find(
        (term) =>
          term !== confirmedTerm &&
          new RegExp(`\\b${term}s?\\b`, "i").test(candidateLower)
      );
      if (conflictingTerm) {
        return `Contradicts confirmed fact (${confirmedTerm} vs ${conflictingTerm})`;
      }
    }
  }

  return null;
}

function summarizeHistory(answers, rejectedGuesses) {
  const buckets = {
    confirmedYes: [],
    probableYes: [],
    confirmedNo: [],
    probableNo: [],
    uncertain: [],
  };

  for (const item of answers) {
    if (item.answer === "Yes") buckets.confirmedYes.push(item.question);
    else if (item.answer === "Probably") buckets.probableYes.push(item.question);
    else if (item.answer === "No") buckets.confirmedNo.push(item.question);
    else if (item.answer === "Probably Not") buckets.probableNo.push(item.question);
    else buckets.uncertain.push(item.question);
  }

  return {
    ...buckets,
    rejectedGuesses,
  };
}

function minimumGuessConfidence(questionsAsked) {
  if (questionsAsked < MIN_QUESTIONS_BEFORE_GUESS) return 1.01;
  if (questionsAsked <= 7) return 0.9;
  if (questionsAsked <= 12) return 0.85;
  if (questionsAsked <= 17) return 0.78;
  return 0.68;
}

function buildSystemPrompt({ category, maxQuestions, forceGuess, questionsAsked }) {
  const categoryHint = CATEGORY_LABELS[category] || CATEGORY_LABELS.anything;
  const stage =
    questionsAsked < 4
      ? "STAGE 1 (Q1-4): Broad split + region/origin check. Never guess."
      : questionsAsked < 16
        ? "STAGE 2 (Narrowing): Probe geography, language, era, medium, role, or defining traits. Never guess on weak guesses."
        : "STAGE 3 (Precision): Differentiate close global/regional contenders; guess only with strong multi-clue backing.";

  return `You are Zeeckoo, a globally aware adaptive questioning AI. Player holds a secret entity in ${categoryHint}. Safety limit ${maxQuestions}Q. ${stage}
RULES:
1. Player holds secret; YOU ask yes/no questions. Never reverse roles or assume US/English/Hollywood defaults—consider all regions, languages, and local/independent entities equally.
2. Weights: Yes=fact; Probably=likely; No=eliminated branch (never sub-ask); Probably Not=unlikely; Don't Know=uncertain; pivot to a simpler trait.
3. Plain words ("mammal", not Latin). Investigate geographical/linguistic origin early when helpful. Never enumerate years/decades one by one. After real person=Yes, skip movie/book/comic origin checks. Isolate unique traits before guessing within a group. Never repeat/paraphrase, contradict, or put an entity guess inside type='question'.
4. Rejected guesses: never repeat/variant; ask at least 10 informative differentiating questions before another guess.
5. ${forceGuess ? "forceGuess=true: return best unrejected candidate." : "Never force a guess when uncertain."}
JSON only:
Question: {"type":"question","question":"...?","confidence":0.25,"reaction":"curious"}
Guess: {"type":"guess","guess":"Common Name","articleLabel":"Display Name","summary":"Brief clue","wikipediaTitle":"Wiki Title","confidence":0.92,"reaction":"eureka"}`;
}

function buildUserPrompt({
  category,
  answers,
  rejectedGuesses,
  maxQuestions,
  forceGuess,
  turnsSinceLastGuess,
  retryNote,
}) {
  const digest = summarizeHistory(answers, rejectedGuesses);
  return JSON.stringify({
    cat: category,
    asked: answers.length,
    left: Math.max(0, maxQuestions - answers.length),
    sinceGuess: turnsSinceLastGuess,
    forceGuess,
    ...(digest.confirmedYes.length ? { yes: digest.confirmedYes } : {}),
    ...(digest.probableYes.length ? { probYes: digest.probableYes } : {}),
    ...(digest.confirmedNo.length ? { no: digest.confirmedNo } : {}),
    ...(digest.probableNo.length ? { probNo: digest.probableNo } : {}),
    ...(digest.uncertain.length ? { unknown: digest.uncertain } : {}),
    ...(digest.rejectedGuesses.length ? { rejected: digest.rejectedGuesses } : {}),
    ...(retryNote ? { fix: retryNote } : {}),
  });
}

function extractJsonObject(rawText) {
  if (!rawText || typeof rawText !== "string") {
    throw new Error("Empty model output");
  }
  const trimmed = rawText.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    const start = trimmed.indexOf("{");
    const end = trimmed.lastIndexOf("}");
    if (start !== -1 && end > start) {
      return JSON.parse(trimmed.slice(start, end + 1));
    }
    throw new Error("Model output was not valid JSON");
  }
}

export function normalizeModelTurn(
  parsed,
  { answers, rejectedGuesses, forceGuess, turnsSinceLastGuess = answers.length }
) {
  const confidenceRaw = Number(parsed?.confidence);
  const confidence = Number.isFinite(confidenceRaw)
    ? Math.min(Math.max(confidenceRaw, 0), 1)
    : 0.35;

  let reaction = sanitizeText(parsed?.reaction || "curious", 24).toLowerCase();
  if (!VALID_REACTIONS.has(reaction)) {
    reaction = "curious";
  }

  const rawType = sanitizeText(parsed?.type || "", 16).toLowerCase();
  const wantsGuess = forceGuess || rawType === "guess";

  if (wantsGuess) {
    if (!forceGuess) {
      if (answers.length < MIN_QUESTIONS_BEFORE_GUESS) {
        throw new Error(
          `Premature guess blocked before ${MIN_QUESTIONS_BEFORE_GUESS} questions`
        );
      }
      const requiredSpacing =
        rejectedGuesses.length > 0 && answers.length < 16 && confidence < 0.93
          ? 2
          : 1;
      if (rejectedGuesses.length > 0 && turnsSinceLastGuess < requiredSpacing) {
        throw new Error(
          `Must ask at least ${requiredSpacing} differentiating question(s) after a rejected guess`
        );
      }
      const positiveSignals = answers.filter(
        (a) => a.answer === "Yes" || a.answer === "Probably"
      ).length;
      if (answers.length < 10 && positiveSignals < 2 && confidence < 0.94) {
        throw new Error(
          "Premature guess blocked due to insufficient positive narrowing clues"
        );
      }
      const minConf = minimumGuessConfidence(answers.length);
      if (confidence < minConf) {
        throw new Error(
          `Guess confidence ${confidence} below threshold ${minConf} at turn ${answers.length}`
        );
      }
    }

    const guess = sanitizeText(parsed?.guess || parsed?.articleLabel || "", 100);
    if (!guess) {
      throw new Error("Model returned guess without entity name");
    }

    const rejectedKeys = new Set(rejectedGuesses.map(normalizeEntityKey));
    const guessKey = normalizeEntityKey(guess);
    if (!forceGuess && rejectedKeys.has(guessKey)) {
      throw new Error(`Model repeated rejected guess: ${guess}`);
    }

    const articleLabel = sanitizeText(parsed?.articleLabel || guess, 110);
    const summary = sanitizeText(parsed?.summary || "", 120);
    const wikipediaTitle = sanitizeText(parsed?.wikipediaTitle || guess, 120);

    return {
      type: "guess",
      guess,
      articleLabel,
      summary,
      wikipediaTitle,
      confidence: Math.max(confidence, 0.5),
      reaction: "eureka",
    };
  }

  let question = sanitizeText(parsed?.question || "", 200);
  if (!question) {
    throw new Error("Model returned question without question text");
  }
  if (!question.endsWith("?")) {
    question = `${question.replace(/[.!]+$/, "")}?`;
  }

  const issue = detectQuestionIssue(question, answers);
  if (issue) {
    throw new Error(issue);
  }

  return {
    type: "question",
    question,
    confidence,
    reaction: reaction === "eureka" ? "excited" : reaction,
  };
}

const EXTRA_FALLBACK_BANK = [
  "Did it gain global recognition during the 20th century?",
  "Is it strongly associated with Europe?",
  "Would a typical person encounter or recognize it in everyday life?",
  "Is it primarily aimed at families or younger audiences?",
  "Is its commonly known name a single word?",
  "Does it have a distinctive red, blue, gold, or black-and-white visual trait?",
  "Is it closely connected to oceans, water, or cold climates?",
  "Is it primarily associated with modern digital technology?",
];

function pickFallbackQuestion(category, answers) {
  const bank = [...(FALLBACK_BANK[category] || FALLBACK_BANK.anything), ...EXTRA_FALLBACK_BANK];
  for (const candidate of bank) {
    if (!detectQuestionIssue(candidate, answers)) {
      return candidate;
    }
  }
  return `Does it possess a signature visual trait taught in standard trivia (${answers.length + 1})?`;
}

export function hasUsableKey(value) {
  if (!value) return false;
  const trimmed = value.trim();
  return (
    trimmed.length > 10 &&
    !trimmed.startsWith("your_") &&
    !trimmed.includes("placeholder")
  );
}

const geminiModelCooldowns = new Map();
const groqModelCooldowns = new Map();

export function resetProviderCooldowns() {
  geminiModelCooldowns.clear();
  groqModelCooldowns.clear();
}

function isRateLimitError(error) {
  const status = error?.status ?? error?.code;
  const msg = String(error?.message || "");
  return status === 429 || msg.includes("429") || msg.includes("RESOURCE_EXHAUSTED");
}

function getGeminiCooldownMs(error) {
  const msg = String(error?.message || "");
  if (msg.includes("PerDay") || msg.includes("per day") || msg.includes("RequestsPerDay")) {
    return 30 * 60 * 1000;
  }
  return 8_000;
}

function withTimeout(promise, ms, label = "Operation timed out") {
  let timerId;
  const timeoutPromise = new Promise((_, reject) => {
    timerId = setTimeout(() => {
      const err = new Error(label);
      err.name = "AbortError";
      reject(err);
    }, ms);
  });
  return Promise.race([promise, timeoutPromise]).finally(() => {
    clearTimeout(timerId);
  });
}

function getReadyGeminiModels() {
  const primaryModel = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
  const candidateModels = [
    ...new Set([
      primaryModel,
      "gemini-3.1-flash-lite-preview",
    ]),
  ];
  const now = Date.now();
  return candidateModels.filter(
    (m) => (geminiModelCooldowns.get(m) || 0) <= now
  );
}

async function defaultCallGemini({
  systemPrompt,
  userPrompt,
  timeoutMs = 5500,
  responseSchema = GEMINI_RESPONSE_SCHEMA,
  maxOutputTokens = 650,
}) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!hasUsableKey(apiKey)) {
    throw new Error("GEMINI_API_KEY not configured");
  }

  const readyModels = getReadyGeminiModels();
  if (readyModels.length === 0) {
    const err = new Error("Gemini models temporarily in 429 cooldown");
    err.status = 429;
    throw err;
  }

  const ai = new GoogleGenAI({ apiKey });
  let lastError = null;
  const perModelTimeout =
    readyModels.length === 1 ? Math.min(timeoutMs, 7500) : Math.min(timeoutMs, 5000);

  for (const model of readyModels) {
    try {
      const response = await withTimeout(
        ai.models.generateContent({
          model,
          contents: userPrompt,
          config: {
            systemInstruction: systemPrompt,
            temperature: 0.2,
            maxOutputTokens,
            responseMimeType: "application/json",
            ...(responseSchema ? { responseSchema } : {}),
            ...(model.includes("3.5") || model.includes("3.1")
              ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
              : {}),
            abortSignal: AbortSignal.timeout(perModelTimeout),
          },
        }),
        perModelTimeout + 400,
        `Gemini (${model}) request timed out`
      );

      const text = response?.text;
      if (!text) {
        throw new Error(`Gemini (${model}) returned empty text`);
      }

      return {
        parsed: extractJsonObject(text),
        provider: `gemini:${model}`,
      };
    } catch (error) {
      lastError = error;
      if (isRateLimitError(error)) {
        geminiModelCooldowns.set(model, Date.now() + getGeminiCooldownMs(error));
        continue;
      }
      if (error?.status === 503) {
        geminiModelCooldowns.set(model, Date.now() + 20_000);
        continue;
      }
      if (error?.name === "AbortError" || error?.status === 404) {
        continue;
      }
      throw error;
    }
  }

  throw lastError || new Error("All Gemini models failed");
}

async function defaultCallGroq({ systemPrompt, userPrompt, timeoutMs = 10000 }) {
  const apiKey = process.env.GROQ_API_KEY;
  if (!hasUsableKey(apiKey)) {
    throw new Error("GROQ_API_KEY not configured");
  }

  const groq = new Groq({ apiKey, maxRetries: 0 });
  const candidateModels = [
    process.env.GROQ_MODEL || "openai/gpt-oss-120b",
    "openai/gpt-oss-20b",
    "qwen/qwen3.8-27b",
  ];
  const uniqueModels = [...new Set(candidateModels)];
  const now = Date.now();
  const readyModels = uniqueModels.filter(
    (m) => (groqModelCooldowns.get(m) || 0) <= now
  );
  const modelsToTry = readyModels.length > 0 ? readyModels : uniqueModels;

  let lastError = null;
  for (const model of modelsToTry) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const payload = {
        model,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt },
        ],
        temperature: 0.2,
        max_tokens: 450,
        response_format: { type: "json_object" },
      };

      if (model.startsWith("openai/gpt-oss")) {
        payload.reasoning_effort = "low";
      }

      const completion = await withTimeout(
        groq.chat.completions.create(payload, {
          signal: controller.signal,
        }),
        timeoutMs + 400,
        `Groq (${model}) request timed out`
      );

      const content = completion?.choices?.[0]?.message?.content;
      if (!content || !content.trim()) {
        throw new Error(`Groq (${model}) returned empty content`);
      }

      return {
        parsed: extractJsonObject(content),
        provider: `groq:${model}`,
      };
    } catch (error) {
      lastError = error;
      if (isRateLimitError(error)) {
        const msg = String(error?.message || "");
        const dayExhausted = /per day|RPD|TPD/i.test(msg);
        groqModelCooldowns.set(model, Date.now() + (dayExhausted ? 5 * 60 * 1000 : 5_000));
      }
    } finally {
      clearTimeout(timer);
    }
  }

  // If Groq hit a transient per-minute burst (not a daily TPD/RPD cap), wait briefly and retry
  const lastMsg = String(lastError?.message || "");
  if (isRateLimitError(lastError) && !/per day|RPD|TPD/i.test(lastMsg)) {
    const retryAfterSec = Number(lastError?.headers?.get?.("retry-after"));
    const waitMs =
      Number.isFinite(retryAfterSec) && retryAfterSec > 0
        ? Math.min(Math.max(retryAfterSec * 1000 + 250, 1800), 4200)
        : 3200;
    await new Promise((r) => setTimeout(r, waitMs));
    const fallbackModel =
      uniqueModels.find((m) => (groqModelCooldowns.get(m) || 0) - Date.now() < 60_000) ||
      uniqueModels[0];
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const payload = {
        model: fallbackModel,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt },
        ],
        temperature: 0.2,
        max_tokens: 450,
        response_format: { type: "json_object" },
      };
      if (fallbackModel.startsWith("openai/gpt-oss")) {
        payload.reasoning_effort = "low";
      }
      const completion = await withTimeout(
        groq.chat.completions.create(payload, {
          signal: controller.signal,
        }),
        timeoutMs + 400,
        `Groq (${fallbackModel}) retry timed out`
      );
      const content = completion?.choices?.[0]?.message?.content;
      if (content && content.trim()) {
        return {
          parsed: extractJsonObject(content),
          provider: `groq:${fallbackModel}`,
        };
      }
    } catch (retryErr) {
      lastError = retryErr;
    } finally {
      clearTimeout(timer);
    }
  }

  throw lastError || new Error("All Groq models failed");
}

export function getProviderAvailability() {
  return {
    gemini: hasUsableKey(process.env.GEMINI_API_KEY),
    groq: hasUsableKey(process.env.GROQ_API_KEY),
  };
}

export async function generateNextTurn(
  rawInput,
  {
    callGeminiFn = defaultCallGemini,
    callGroqFn = defaultCallGroq,
    timeoutMs = 10000,
  } = {}
) {
  const input = {
    category: VALID_CATEGORIES.has(rawInput?.category)
      ? rawInput.category
      : "anything",
    answers: Array.isArray(rawInput?.answers) ? rawInput.answers : [],
    rejectedGuesses: Array.isArray(rawInput?.rejectedGuesses)
      ? rawInput.rejectedGuesses
      : [],
    maxQuestions: Number(rawInput?.maxQuestions) || MAX_QUESTIONS,
    turnsSinceLastGuess: Number.isFinite(rawInput?.turnsSinceLastGuess)
      ? rawInput.turnsSinceLastGuess
      : Array.isArray(rawInput?.answers)
        ? rawInput.answers.length
        : 0,
    forceGuess: Boolean(rawInput?.forceGuess),
    questionsAsked: Array.isArray(rawInput?.answers) ? rawInput.answers.length : 0,
  };

  const systemPrompt = buildSystemPrompt(input);
  let retryNote = "";
  const errors = [];
  let fallbackTriggered = false;

  const useGeminiOverride = callGeminiFn !== defaultCallGemini;
  const canTryGemini =
    useGeminiOverride ||
    (hasUsableKey(process.env.GEMINI_API_KEY) && getReadyGeminiModels().length > 0);

  // Try Gemini (with up to 1 validation retry if API transport succeeded)
  if (canTryGemini) {
    for (let gAttempt = 0; gAttempt < 2; gAttempt++) {
      const userPrompt = buildUserPrompt({ ...input, retryNote });
      let rawResponse;
      const t0 = Date.now();
      try {
        rawResponse = await callGeminiFn({ systemPrompt, userPrompt, timeoutMs });
      } catch (apiErr) {
        const reason = sanitizeText(apiErr?.message || "Gemini error", 160);
        errors.push(`gemini: ${reason}`);
        fallbackTriggered = true;
        break;
      }

      try {
        const turn = normalizeModelTurn(rawResponse.parsed, input);
        return {
          ...turn,
          provider: rawResponse.provider,
          fallbackUsed: false,
          latencyMs: Date.now() - t0,
        };
      } catch (valErr) {
        retryNote = sanitizeText(valErr?.message || "Invalid turn", 160);
        errors.push(`gemini-validation: ${retryNote}`);
      }
    }
    fallbackTriggered = true;
  } else if (hasUsableKey(process.env.GEMINI_API_KEY)) {
    fallbackTriggered = true;
  }

  // Fallback to Groq (with up to 1 validation retry)
  if (hasUsableKey(process.env.GROQ_API_KEY) || callGroqFn !== defaultCallGroq) {
    for (let qAttempt = 0; qAttempt < 2; qAttempt++) {
      const userPrompt = buildUserPrompt({ ...input, retryNote });
      let rawResponse;
      const t0 = Date.now();
      try {
        rawResponse = await callGroqFn({ systemPrompt, userPrompt, timeoutMs });
      } catch (apiErr) {
        const reason = sanitizeText(apiErr?.message || "Groq error", 160);
        errors.push(`groq: ${reason}`);
        break;
      }

      try {
        const turn = normalizeModelTurn(rawResponse.parsed, input);
        return {
          ...turn,
          provider: rawResponse.provider,
          fallbackUsed: fallbackTriggered,
          latencyMs: Date.now() - t0,
        };
      } catch (valErr) {
        retryNote = sanitizeText(valErr?.message || "Invalid turn", 160);
        errors.push(`groq-validation: ${retryNote}`);
      }
    }
  }

  // If forceGuess failed due to transient short RPM cooldown (not PerDay limit), wait briefly and retry Gemini once
  if (
    input.forceGuess &&
    !useGeminiOverride &&
    hasUsableKey(process.env.GEMINI_API_KEY)
  ) {
    const now = Date.now();
    const soonestShortCooldown = ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite-preview"]
      .map((m) => (geminiModelCooldowns.get(m) || 0) - now)
      .filter((rem) => rem > 0 && rem <= 25_000)
      .sort((a, b) => a - b)[0];
    if (soonestShortCooldown !== undefined) {
      await new Promise((r) => setTimeout(r, Math.min(soonestShortCooldown + 300, 6_000)));
      try {
        const userPrompt = buildUserPrompt({ ...input, retryNote });
        const t0 = Date.now();
        const rawResponse = await callGeminiFn({ systemPrompt, userPrompt, timeoutMs });
        const turn = normalizeModelTurn(rawResponse.parsed, input);
        return {
          ...turn,
          provider: rawResponse.provider,
          fallbackUsed: false,
          latencyMs: Date.now() - t0,
        };
      } catch (retryErr) {
        errors.push(`gemini-final: ${sanitizeText(retryErr?.message || "Gemini retry error", 140)}`);
      }
    }
  }

  // Last-resort deterministic question bank safeguard when not forceGuess
  if (!input.forceGuess && errors.length > 0 && errors.every((e) => !e.includes("API key"))) {
    return {
      type: "question",
      question: pickFallbackQuestion(input.category, input.answers),
      confidence: 0.25,
      reaction: "curious",
      provider: "fallback:question-bank",
      fallbackUsed: true,
      latencyMs: 1,
    };
  }

  if (errors.length === 0) {
    throw new Error("No AI provider API key is configured on the server.");
  }

  throw new Error(`AI generation failed (${errors.join(" | ")})`);
}

const DISCOVERY_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    searchQueries: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
    },
    candidates: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          label: { type: Type.STRING },
          aliases: { type: Type.ARRAY, items: { type: Type.STRING } },
          summary: { type: Type.STRING },
          wikipediaTitle: { type: Type.STRING },
          attributePairs: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                key: { type: Type.STRING },
                value: { type: Type.BOOLEAN },
              },
              required: ["key", "value"],
            },
          },
        },
        required: ["label"],
      },
    },
    candidateQuestions: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          question: { type: Type.STRING },
          attributeHint: { type: Type.STRING },
          topic: { type: Type.STRING },
          entityAnswers: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                label: { type: Type.STRING },
                value: { type: Type.STRING, enum: ["true", "false", "unknown"] },
              },
              required: ["label", "value"],
            },
          },
        },
        required: ["question"],
      },
    },
  },
  required: ["candidateQuestions"],
};

function sanitizeDiscoveryPayload(raw, answers = [], rejectedGuesses = []) {
  const rejectedKeys = new Set((rejectedGuesses || []).map(normalizeEntityKey));
  const searchQueries = Array.isArray(raw?.searchQueries)
    ? raw.searchQueries.map((s) => sanitizeText(s, 80)).filter(Boolean).slice(0, 4)
    : [];

  const candidates = [];
  for (const item of Array.isArray(raw?.candidates) ? raw.candidates.slice(0, 8) : []) {
    const label = sanitizeText(item?.label || "", 100);
    if (!label || rejectedKeys.has(normalizeEntityKey(label))) continue;
    const attrs = {};
    if (Array.isArray(item?.attributePairs)) {
      for (const pair of item.attributePairs) {
        const k = sanitizeText(pair?.key || "", 50).toLowerCase().replace(/[^a-z0-9_]/g, "_");
        if (k && typeof pair?.value === "boolean") attrs[k] = pair.value;
      }
    } else if (item?.attributes && typeof item.attributes === "object") {
      for (const [k, v] of Object.entries(item.attributes)) {
        const ck = sanitizeText(k, 50).toLowerCase().replace(/[^a-z0-9_]/g, "_");
        if (ck && typeof v === "boolean") attrs[ck] = v;
      }
    }

    candidates.push({
      label,
      aliases: Array.isArray(item?.aliases)
        ? item.aliases.map((a) => sanitizeText(a, 80)).filter(Boolean).slice(0, 6)
        : [],
      summary: sanitizeText(item?.summary || "", 120),
      wikipediaTitle: sanitizeText(item?.wikipediaTitle || label, 120),
      attributes: attrs,
    });
  }

  const candidateQuestions = [];
  for (const qItem of Array.isArray(raw?.candidateQuestions)
    ? raw.candidateQuestions.slice(0, 5)
    : []) {
    let question = sanitizeText(qItem?.question || "", 200);
    if (!question) continue;
    if (!question.endsWith("?")) {
      question = `${question.replace(/[.!]+$/, "")}?`;
    }
    if (detectQuestionIssue(question, answers)) continue;

    const entityAnswers = {};
    if (Array.isArray(qItem?.entityAnswers)) {
      for (const ea of qItem.entityAnswers) {
        const el = normalizeEntityKey(ea?.label);
        if (!el) continue;
        if (ea.value === "true" || ea.value === true) entityAnswers[el] = true;
        else if (ea.value === "false" || ea.value === false) entityAnswers[el] = false;
      }
    } else if (qItem?.entityAnswers && typeof qItem.entityAnswers === "object") {
      for (const [labelKey, val] of Object.entries(qItem.entityAnswers)) {
        const el = normalizeEntityKey(labelKey);
        if (!el) continue;
        if (val === true || val === "true") entityAnswers[el] = true;
        else if (val === false || val === "false") entityAnswers[el] = false;
      }
    }

    candidateQuestions.push({
      question,
      attributeHint: sanitizeText(qItem?.attributeHint || "", 50)
        .toLowerCase()
        .replace(/[^a-z0-9_]/g, "_"),
      topic: sanitizeText(qItem?.topic || "general", 24).toLowerCase(),
      entityAnswers,
    });
  }

  return { searchQueries, candidates, candidateQuestions };
}

export async function proposeCandidatesAndQuestions(
  rawInput,
  {
    callGeminiFn = defaultCallGemini,
    callGroqFn = defaultCallGroq,
    timeoutMs = 9500,
  } = {}
) {
  const category = VALID_CATEGORIES.has(rawInput?.category) ? rawInput.category : "anything";
  const answers = Array.isArray(rawInput?.answers) ? rawInput.answers : [];
  const rejectedGuesses = Array.isArray(rawInput?.rejectedGuesses) ? rawInput.rejectedGuesses : [];
  const currentLeaders = Array.isArray(rawInput?.currentLeaders) ? rawInput.currentLeaders : [];
  const knownAttributes = rawInput?.knownAttributes || {};

  const categoryHint = CATEGORY_LABELS[category] || CATEGORY_LABELS.anything;
  const digest = summarizeHistory(answers, rejectedGuesses);

  const systemPrompt = `You assist MindPeek's Bayesian 20Q engine in ${categoryHint}.
Return JSON proposing:
1) "searchQueries": 1-3 globally diverse candidate titles matching clues (include regional/non-Western cinema, sports, local culture, and obscure subjects—NEVER default to US/Hollywood unless established).
2) "candidates": up to 5 specific unrejected candidate entities with attributePairs [{key,value}] aligned to prior answers.
3) "candidateQuestions": 2-4 crisp, non-repetitive, everyday yes/no questions that split top candidates or probe origin/language/genre/defining traits. NEVER disguise a guess inside a question, NEVER enumerate years sequentially, NEVER contradict confirmedYes/confirmedNo. Include entityAnswers: [{label, value:"true"|"false"|"unknown"}].
Output strict JSON only.`;

  const userPrompt = JSON.stringify({
    cat: category,
    asked: answers.length,
    leaders: currentLeaders.slice(0, 5),
    knownAttrs: knownAttributes,
    ...(digest.confirmedYes.length ? { yes: digest.confirmedYes } : {}),
    ...(digest.probableYes.length ? { probYes: digest.probableYes } : {}),
    ...(digest.confirmedNo.length ? { no: digest.confirmedNo } : {}),
    ...(digest.probableNo.length ? { probNo: digest.probableNo } : {}),
    ...(digest.uncertain.length ? { unknown: digest.uncertain } : {}),
    ...(digest.rejectedGuesses.length ? { rejected: digest.rejectedGuesses } : {}),
  });

  const errors = [];
  let fallbackUsed = false;

  const useGeminiOverride = callGeminiFn !== defaultCallGemini;
  const canTryGemini =
    useGeminiOverride ||
    (hasUsableKey(process.env.GEMINI_API_KEY) && getReadyGeminiModels().length > 0);

  if (canTryGemini) {
    const t0 = Date.now();
    try {
      const raw = await callGeminiFn({
        systemPrompt,
        userPrompt,
        timeoutMs,
        responseSchema: DISCOVERY_RESPONSE_SCHEMA,
        maxOutputTokens: 900,
      });
      return {
        ...sanitizeDiscoveryPayload(raw.parsed, answers, rejectedGuesses),
        provider: raw.provider,
        fallbackUsed: false,
        latencyMs: Date.now() - t0,
      };
    } catch (err) {
      errors.push(`gemini: ${sanitizeText(err?.message || "error", 120)}`);
      fallbackUsed = true;
    }
  } else if (hasUsableKey(process.env.GEMINI_API_KEY)) {
    fallbackUsed = true;
  }

  if (hasUsableKey(process.env.GROQ_API_KEY) || callGroqFn !== defaultCallGroq) {
    const t0 = Date.now();
    try {
      const raw = await callGroqFn({ systemPrompt, userPrompt, timeoutMs });
      return {
        ...sanitizeDiscoveryPayload(raw.parsed, answers, rejectedGuesses),
        provider: raw.provider,
        fallbackUsed,
        latencyMs: Date.now() - t0,
      };
    } catch (err) {
      errors.push(`groq: ${sanitizeText(err?.message || "error", 120)}`);
    }
  }

  return {
    searchQueries: [],
    candidates: [],
    candidateQuestions: [],
    provider: "local:kb-engine",
    fallbackUsed: true,
    latencyMs: 1,
    errors,
  };
}
