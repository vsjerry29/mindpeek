# MindPeek Intelligence V4

## Release checklist

- [x] Inspect existing local and hosted knowledge, sessions, importers, deployment, providers, gameplay failures and historical implementations.
- [x] Capture runnable baseline at 8c5acb7. Preserve existing user storage and UI.
- [x] Review research and available implementations.
- [ ] Integrate a single new production decision path, typed facts, open-world discovery, answer uncertainty, sequential design and verified learning.
- [ ] Run disjoint development/calibration and 200+ held-out games with paired baseline budgets. Record unsuccessful and successful turns.
- [ ] Check 90% known, 75% open, median successful length ≤20, relevance, recovery, repetition and fallback.
- [ ] Validate real app persistence, concurrent use, undo, reveal, browsers, regressions, security and build.
- [ ] Publish verified changes separately from a live release. Report any unmet requirements.

## Evidence log

The archived retrieval fixes alone left 6,840 distinct boolean profiles among 12,519 public rows. Even those profiles contained unreliable deductions. Earlier independent 20-question checks missed 16/16 on a popular sample while curated replays passed. Turso had 12,072 records but only two completed games at inspection. This cannot support fitting a reward network or a latent factor model. The public catalog is a cold-start resource. Private databases, credentials and player transcripts stay out of Git.

## Research translated to decisions

- [BED-LLM](https://arxiv.org/abs/2508.21184) and [reference implementation](https://github.com/DeeproChoudhury/BED-LLM). Use the prior and likelihood pairing. Generate multiple designs per batch. Evaluate response entropy minus conditional response entropy locally over a finite belief state. Use the same channel for filtering and design, with soft errors instead of discarding candidates. This avoids a model call for each pair.
- [Active task disambiguation](https://arxiv.org/abs/2502.04485) and [code](https://github.com/kasia-kobalczyk/active-task-disambiguation). Retain competing interpretations and seek disagreement. Measure actual decisions instead of whether an answer appeared among samples.
- [Adaptive elicitation](https://proceedings.mlr.press/v267/wang25ff.html) and [code](https://github.com/namkoong-lab/adaptive-elicitation). Separate elicitation from posterior estimation and check out-of-sample calibration.
- [Learning-to-Ask](https://arxiv.org/abs/1806.08554), [policy RL](https://arxiv.org/abs/1808.07645) and [training code](https://github.com/stonyhu/Q20-DeepRL). Keep sparse observations separate from claims. Repeated evidence matters. No justification here for training on simulated rewards.
- [Graph 20Q](https://arxiv.org/abs/1911.05161) and [code](https://github.com/harshj94/20Q-Game). Traverse typed relationships when known. Missing edges do not establish negations.
- [GuessingGame](https://aclanthology.org/2025.emnlp-main.876/), [code](https://github.com/cincynlp/GuessingGame), [20Q strategy](https://aclanthology.org/2023.inlg-main.11/) and [code](https://github.com/leobertolazzi/20q-chatgpt). Track concept reuse and usefulness with a separate answerer. Question count alone misses semantic repetition.
- [BLINK](https://aclanthology.org/2020.emnlp-main.519/) and [code](https://github.com/facebookresearch/BLINK). Separate inexpensive recall from evidence-aware reranking. Use indexed names and structured properties under the CPU constraint.
- [Wikidata data access](https://www.wikidata.org/wiki/Help:Data_access). Preserve QIDs and provenance. Cache public CC0 structured data and bound network work. No third-party model weights or paper code incorporated.


## Implementation log

- Production creation in server/index.js uses MindPeekIntelligence. The previous policy is retained for historical tests. Shared feedback is independent of both policies. Searches and proposals add provisional cells to a session overlay. Source facts, conflicts and corroborated feedback remain distinct. Snapshot 8c5acb7 is the paired baseline.
- The five-output channel includes response errors, tentative answers and abstention. V4 normalizes in log space, using the unknown-target response marginal as the likelihood ratio reference. Each design integrates over the whole candidate distribution and uses one-step expected MAP accuracy for stopping. Repeated concepts are discounted. Spelling is an explicit fallback when factual profiles have little separation. Declining two name questions suppresses further spelling prompts.
- The reversible SQLite view and index live in server/intelligence/migration.js. Repeated independently completed, resolved targets have a capped prior contribution. Turso retains its existing completed-round format. No remote migration or player-table rewrite is needed.
- Independent, manually selected evaluation files live under server/evaluation/bed. Holdout contains 25 names per category. The profiles use human-entered properties and simple implications. Missing answers become Don't Know. A separate interpreter handles generated surface questions. Every fifth game flips its third known response and every fourth uses tentative responses. The oracle is synthetic, English spelling is available and many semantic answers are sparse. These are significant limitations.
- Before fitting, 48 development games exposed dependence on surface clues and gaps in coverage. Calibration uses 40 different names with a single regularized temperature fitted to emitted guesses. The first 200-game run returned 136/142 known and 33/58 outside the initial catalog. After broader multilingual retrieval, the repeated panel returned 137/142 and 41/58. Later results on this same panel constitute regression evidence, not fresh blind verification. The offline protocol does not exercise discovery beyond the packaged search source.
- Operational checks use isolated SQLite, mocked provider failures and separate real-provider calls. A live fallback from two model 404s recovered through Groq. API charges cannot be inferred from a successful response. No deployment is implied.

## Search data and licence

The original game code is separate from server/knowledge/search.json.gz. That data file is an adaptation of [Wikimedia title and description data](https://huggingface.co/datasets/wikimedia/wikidata-title-desc/tree/4e2b0b368762a15a3dafd1bcf353825513851695/data) by Wikimedia and contributors, snapshot 2026-03-30. The adapted file is distributed under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). Changes include joining QIDs to multilingual titles, removing title qualifiers, categorizing descriptions, shortening fields, selection by general coverage and traffic, and compression. [Wikimedia pageview counts](https://dumps.wikimedia.org/other/pageviews/readme.html) and [Wikidata structured data](https://www.wikidata.org/wiki/Wikidata:Licensing) are CC0. No Wikipedia article prose or player evidence is in either packaged data file.

To reproduce the search data, put the en, ta, hi, bn, te, ml and ja train.parquet files in a working directory under the corresponding language filenames such as en.parquet. Add the three hourly pageviews files from the March 2026 Wikimedia dumps named by their timestamps in prepareSearch.py. Use a two-column TSV named pop.tsv from the Wikidata query below. Its counts change over time. Run server/intelligence/prepareSearch.py from that directory with DuckDB installed, then node server/intelligence/buildSearch.js with the directory as its argument. These are offline refresh dependencies only.

```sparql
SELECT ?item ?n WHERE {
  ?item wikibase:sitelinks ?n .
  hint:Prior hint:rangeSafe true .
  FILTER(?n >= 12)
}
```


## V4 reasoning checkpoint

- A second panel, confirmation.txt, used 200 unique names disjoint from development, calibration and the earlier panel. First run v4.json returned 142/146 known and 33/54 outside the original catalog. Baseline on the same panel returned 0 wins with 2 guesses. The abstention control original-no-name.json returned 25/200 correct and abstained on 2936/3944 turns. This fails release.
- Later runs on this panel include wordnet.json and integrated.json. These are repeated checks. Changes include first noun sense inheritance, multilingual alias lookup, density by domain, and earlier opportunities to use remaining guesses. Additional verification is required. The temperature fit is learned separately.
- The noun lookup uses WordNet 3.0 from the [NLTK data archive](https://github.com/nltk/nltk_data/tree/gh-pages/packages/corpora), licensed under [the included terms](server/knowledge/WORDNET-LICENSE.txt). Run nouns.py next to wordnet.zip before buildSearch.js. Changes to the derived data use the source terms.
- The three additional live regional games missed all three unindexed subjects. No active release. Earlier browser checks covered undo, the five buttons, rejection on tablet, confirmation and restart on mobile. The source UI was preserved.
