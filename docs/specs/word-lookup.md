# Word lookup, annotations, and romaji

## Popup

On revealed Japanese text, romaji tokens are separate targets while original whitespace/punctuation remain text. Valid positional annotations resolve repeated words by position and bypass full dictionary loading. A single-meaning headword can use its card meaning; otherwise lookup supplies candidates. The core lookup returns up to four explanations, but current popup displays only the first fallback meaning.

Desktop hover follows pointer within an 8 px margin; touch anchors above the token. Outside tap, card change, screen exit, and system Back dismiss it. Pending lookup cannot reopen a popup after the active target changes. An unrevealed token tap reveals the card first. Touch popup interaction must consume dismissal before grading/advancement.

In both add-card forms and when editing a card, press and hold a word in **Example (romaji)** to see its meaning below the field. This leaves the space above the text for the native selection menu. The lookup accounts for the text field's horizontal scroll and shows the contextual meaning at the word's position in a saved or suggested example. Custom text shows up to four candidates from the local romaji dictionary, including distinct words or grammatical forms that share a reading. The meanings can scroll within the available space below the field. Typing, Escape, tapping outside, or system Back dismisses the popup. An ordinary tap still positions the caret.

For custom text with a middle dot inside a reading, the editor checks whether the complete compound has a dictionary entry. Holding either component of `bideo・shoppu` then shows the meaning of the whole compound. A punctuation-separated list such as `neko・inu` still allows lookup of each word. Saved contextual annotations retain their original positions.

`getRomajiLookup` lazily fetches the English or Spanish lookup asset, shares requests within that language, validates lookup format, and permits retry after failure. Browser builds serve gzip and Android packages expanded JSON. The build preserves apostrophes that distinguish readings such as `kin'yuu` and `kinyuu`, supports common loanword spellings such as `kafe`, and honors the source dictionary's reading restrictions. Earlier spellings resolve as aliases when the typed spelling has no separate reading. Spanish combines published JMdict glosses with reviewed additions from WordNet, WikDict, Wikipedia language links, the Korean Basic Dictionary, Japanese Wiktionary, and pinned TKG examples. Each lookup asset preserves part of speech for inflection lookup. Unsupported loading produces no fallback popup result.

## Morphology

`findWordMeanings(key, data, previousKey)` combines direct senses, ranked homographs, particle hints, irregular/rule forms, noun copula, appropriate plural pronouns, spaced/attached suru compounds, and validated te-form auxiliaries. Explanations include base lemma and grammatical role: past/negative/polite, passive/potential/causative, continuing forms and requests. POS/rule validation blocks arbitrary adjective/noun chains, false suru splits, impossible potential forms of state verbs, and inanimate noun plurals. Prior word context helps spaced compounds. Candidates deduplicate and cap at four.

Learner annotations add compound components, grammatical explanations, and reviewed tense and context corrections. The lookup renders Spanish and English grammar labels and compound explanations directly. Reviewed Spanish suru terms can give the verb its own meaning, such as `denwa shita` (llamó por teléfono), while keeping the noun meaning of `denwa` (teléfono, llamada telefónica). Continuing-form analysis uses the validated verb and its sense before formatting the explanation. Their build helpers live under `scripts/`. The expanded Spanish asset still has fewer readings than the English asset.

## Romaji conversion

`deck-core.js` converts common syllables, digraphs, alternate spellings, geminated consonants including `tch`, syllabic n/apostrophes, punctuation, and quoted examples. It preserves spaces/existing Japanese/unsupported characters; manual hiragana is respected by form wiring. This entry converter differs from search-key normalization and source romanization. When changing spelling rules, check all three paths rather than assuming they are interchangeable.

## Ownership and evidence

`app.js`: `getRomajiLookup`, `showWordTranslation`, `appendRomajiTokens`, `positionWordTranslationPopup`. `word-form-lookup.js`: `findWordMeanings`, continuous-form helpers. `deck-core.js`: `romajiToHiragana`, `normalizeWordMeanings`. Generated lookup: `decks/romaji-english-jmdict-2026-11-02.json.gz`; builder: `scripts/build-romaji-lookup.mjs`.

Tests: `tests/word-popup-interactions.test.js`, `tests/word-form-lookup.test.js`, `tests/word-form-lookup-edge.test.js`, `tests/word-form-lookup-negative.test.js`, `tests/japanese-inflections-edge.test.js`, `tests/continuous-forms.test.js`, `tests/passive-copula.test.js`, `tests/tense-forms.test.js`, `tests/suru-expressions.test.js`, `tests/learner-grammar-tips.test.js`, `tests/deck-core.test.js`. Independent references are finite cross-checks, not proof of every inferred form.
