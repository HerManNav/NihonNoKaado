# Data contracts and storage

## Cards and portable JSON

Runtime shape: `{id, japanese, hiragana, english, meanings, examples}`. `japanese` stores the romaji headword; `english` is the first-meaning compatibility field even for Spanish content. `examples[i]` belongs to `meanings[i]`, with `{romaji, hiragana, english, wordMeanings?}`. Annotation items are positional `{romaji, meaning, entryId?, senseNumber?}`.

`parseImportedDeck` accepts a plain card array or `{cards}` object, current `japanese-cards-deck` and legacy `japanese-cards-dictionary` format markers, and versions 1–3. It trims fields, accepts legacy `english` string/array or `meanings`, requires a Japanese word and nonblank meaning, generates missing hiragana, fills example slots, and creates runtime IDs. Unsupported explicit format/version or malformed cards fail. `prepareDefaultDeck` validates positive integer count and enough imported cards, then slices to catalog size.

A device-file import into a nonempty deck shows an in-app replacement confirmation with both card counts. Cancel, Escape, and Android Back keep the current deck and the import list open, and clear the selected file so it can be chosen again.

`serializeDeck` exports format `japanese-cards-deck`, version 3, name, timestamp, optional `deckId`, and cards. Single-meaning cards use `english`; multiple meanings use `meanings`. It preserves examples, valid annotations, and portable card `syncId` when present. Runtime IDs and learning history stay local. Import/export normalization discards an annotation array as a unit unless its token count, order, text, and nonempty meanings match the example. Valid source entry IDs and positive sense numbers are retained.

## Local persistence

| Key | Purpose |
| --- | --- |
| `japanese-cards.deck.v1` | Current card array |
| `japanese-cards.dictionary.v1` | Legacy key, moved to deck key when needed |
| `japanese-cards.deck-identity.v1` | Version 1 active deck ID and content fingerprint aliases |
| `japanese-cards.learning.v2` | Version 2 deck/direction/normalized-headword correct and incorrect counts |
| `japanese-cards.context-annotation-migration.v1` | Content signature guarding restoration of legacy contextual annotations |
| `japanese-cards.current-language` | Selected UI language, also mirrored in session storage |
| `japanese-cards.tutorial-seen.v1` | Suppresses automatic tutorial after its first start |

Default identity is `default:<deck file path>`; English/Spanish decks therefore differ. Custom IDs use a random identifier. Import prefers valid explicit `deckId`, then known SHA-256 canonical-content fingerprint, then a new ID. When Drive sync is configured, new legacy imports without an ID use their canonical fingerprint as a shared ID where available. Fingerprints omit runtime IDs and annotations but include ordered words/readings/meanings/example text. Pending fingerprint registration is awaited for exact reimports; older async work cannot overwrite newer registrations for the same content. See [Drive sync](deck-sync.md) for the replication journal and identity recovery.

Learning uses `japanese` or `english` direction buckets and trimmed lowercase headwords, not runtime card UUIDs. Weight is `1 + min(4, max(0, incorrect - correct))`. Counts are validated, bounded at 1,000,000,000, and stored in prototype-safe maps. Renaming a word merges both direction histories into the new key. Old unsplit history is ignored. Clear removes current cards and selects a new custom ID; it does not erase all historical learning/fingerprint records.

Entering the [learning tutorial](navigation-language.md#first-use-tutorial) through Start learning or Home's `i` adds six demonstration words if missing. Ending part one with Maybe later does not add them. Cards use ordinary storage/history; no separate format is introduced. Existing normalized headwords are retained, and replay does not duplicate samples. New examples use curated utterances of at most three romaji words, with English/Spanish translations and per-word annotations. Existing saved examples remain unchanged, while the guided practice pool uses the beginner versions. Saved cards survive completion, skipping, and Reset setup.

Malformed card storage yields an empty deck with a warning. Card-save failures block the corresponding mutation; identity persistence is optional and learning writes can fail without blocking practice. Legacy examples can restore annotations from matching default sentences; asynchronous migration checks content before replacing saved cards.

## Reset setup

The learning tutorial is currently disabled by its release switch; it adds no demo words while disabled. Existing demonstration cards and learning history remain unchanged.

Settings → Reset setup shows an in-app confirmation before deleting anything. `resetUserSetup` removes app-owned local/session storage keys, CacheStorage caches, and IndexedDB databases whose names start with `japanese-cards.` or `japanese-cards-` (including the old `japanese-cards-settings` database). The current `japanese-cards.deck.v1` local storage value is never removed or rewritten, so card content, examples, IDs, and annotations are preserved. Unrelated origin data is left alone. Browser-managed HTTP cache and exported files are outside this app-owned reset.

Reset removes language, pending language/return navigation, tutorial completion, history for both practice directions, identity aliases, and annotation-migration markers. Reload drops in-memory suggestion/lookup state and restores initial direction/session defaults. Startup creates a fresh deck identity and may rebuild migration metadata, but correct/incorrect counts start at zero. The language selector and tutorial appear again with the retained deck.

Cache/database deletion finishes before preferences are removed and the page reloads. During reset, the app is inert, system Back is consumed, card saves are blocked, and pending fingerprint/annotation work cannot repopulate storage. A blocked or failed deletion reports an error and restores the settings controls; the deck remains untouched. Cancellation does not change app data. On browsers without IndexedDB database enumeration, reset deletes the app's known legacy settings database.

## Export destinations

`export-storage.js` delegates to Capacitor `DeckExport` on Android; otherwise it downloads a JSON Blob and revokes its URL after one second. It removes obsolete IndexedDB folder-handle settings. The export screen collects a deck name, sanitizes filename, shows destination/status, blocks duplicate saves, and reports success/failure. Import requests replacement confirmation for a nonempty deck. See [platforms](platforms.md) for native storage details.

## Ownership and evidence

`deck-core.js`: `parseImportedDeck`, `serializeDeck`, `normalizeWordMeanings`. `app.js`: `loadCards`, `saveCards`, `resolveDeckId`, `canonicalDeckContent`, `registerDeckFingerprint`, `loadLearningStore`, `migrateLearningKey`, `restoreContextMeaningsForSavedCards`, `importDeck`, `saveDeckExport`, `clearDeck`, `resetUserSetup`.

Tests: `tests/deck-core.test.js`, `tests/practice-swipe.test.js` (learning, identities, and late fingerprint/reset races), `tests/word-popup-interactions.test.js` (migrations), `tests/export-storage.test.js`, `tests/example-workflow.test.js`. Optional `tests/tutorial-browser.test.js` verifies reset against real local/session storage, CacheStorage, and IndexedDB, deck preservation, fresh language/tutorial entry, zero learning counts, cancellation, and cache failures. Native Downloads and real storage-quota behavior are not fully proved by these JS tests.
