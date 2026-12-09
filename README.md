# NihonNoKaado
Learn Japanese with ready-made flashcard decks, or... create your own!

## Android demo

### Learning loop

Choose a direction and session size. Try to recall the answer, then tap the card to reveal it. Drag the revealed card up for **I got it!** or down for **Remind me later**. The touch ring shows where your finger moves. At the end, tap a missed word to review its translation.

| Reveal and drag to grade | Finish the session and review misses |
| --- | --- |
| <img src="docs/media/android-practice-start.gif" width="200" alt="A touch ring follows each drag up for I got it! and down for Remind me later in a five-card session"> | <img src="docs/media/android-practice-results.gif" width="200" alt="A touch ring follows the remaining drags before a missed translation is opened in the session summary"> |

### Add a word to your deck

Open your deck and enter the romaji and English meaning. Hiragana fills in as you type. Tap **Add card to deck** to save the word.

| Enter the word and meaning | Save the new card |
| --- | --- |
| <img src="docs/media/android-add-word.gif" width="200" alt="Entering yuuyake and its English meaning, sunset glow, with a plain Android keyboard"> | <img src="docs/media/android-add-save.gif" width="200" alt="Tapping Add card to deck and seeing Yuuyake at the top of the deck"> |

### Sync a deck between devices

Enable **Sync decks** under **Google Drive sync** in **Settings**. Sign in with the same Google account on both devices and open the same deck.

<img src="docs/media/android-sync-settings.gif" width="200" alt="Opening Settings on Android and showing that Google Drive deck sync is on">

Add a card on Android. It appears in the desktop deck automatically.

<img src="docs/media/android-deck-sync.gif" width="376" alt="Full screens show Yuuyake saved to the Android deck and then appearing in the desktop web app through Google Drive">

### Look up words in an example sentence

Reveal a practice card, then tap individual romaji words in the example sentence. Each tap shows the meaning of that word.

| Look up the first words | Continue through the sentence |
| --- | --- |
| <img src="docs/media/android-word-lookup.gif" width="200" alt="Tapping kono and kaban shows the meanings this and bag"> | <img src="docs/media/android-word-lookup-more.gif" width="200" alt="Tapping yasui and desu shows the meanings cheap and is"> |

## Project layout

For feature behavior, source ownership, test coverage, and maintenance workflows, start with the [feature spec index](docs/specs/README.md).

- `index.html`, `app.js`, and `styles.css` are the web app.
- `decks/` contains the default decks, catalog, and romaji lookup data.
- `android-app/` contains the Capacitor Android project.
- `android-pwa/` contains the installable web app wrapper.
- `sync-server/` contains the optional [Google Drive sync Worker and deployment steps](sync-server/README.md).

## Run locally

Start your local web server with the repository root as its serving directory, then open [http://127.0.0.1:5500/index.html](http://127.0.0.1:5500/index.html). The app loads its decks and lookup data over HTTP, so opening `index.html` directly from disk will not work.

For Android, install Node.js, JDK 21, and the Android SDK. From `android-app/`, run `npm install` and `npm run sync:android`. Then build and install the debug APK from PowerShell:

```powershell
Set-Location android
.\gradlew.bat assembleDebug
adb install -r app\build\outputs\apk\debug\app-debug.apk
```

The APK is written to `android-app/android/app/build/outputs/apk/debug/app-debug.apk`. With ADB configured and a device connected with USB debugging enabled, the last command installs or updates NihonNoKaado on the device.

Example fields unlock after the Japanese word, hiragana, and that meaning are filled in. Focusing Example (romaji), by Tab or tap, suggests a sense-matched bundled sentence only when all three example fields are empty. Suggestions remain editable. Words or senses without a match show a message and accept a custom example.

If that requested example lookup finds no match and the current deck also has no matching word, a small “Did you mean…?” list replaces the empty-deck-search message. Suggestions combine close romaji spellings (including missing long vowels) with the entered meaning, rather than showing unrelated words. Selecting a suggestion updates the word and reading, preserves the entered meaning, and requests an example for the correction. Editing the fields dismisses stale suggestions. The fallback checks at most six example parts and displays at most five corrections.

Practice starts with a guess: tap or press Space to flip the card, then tap again or swipe left to mark it correct. Use “Remember me later” or drag a revealed card downward to record an incorrect guess; failed cards get a higher chance of appearing in future sessions. Progress dots and a right swipe review earlier cards without grading them. Correct and missed counts are stored in this browser separately for each deck and practice direction. Deck exports carry a portable deck identifier so imports can reconnect to local history; grades and learning records stay in browser storage and are never exported.

Meanings may contain alternatives separated by `/`, semicolons, commas, full stops, pipes, or newlines. Search scores each alternative separately, recognizes common English inflections and sense-specific JMdict synonyms, and ranks matching sentences for readability. Romaji spaces, hyphens, common Hepburn/Kunrei spellings, long vowels, pronounced particles, and source conjugations are indexed. Homographs still have to match the requested sense.

Bracketed notes are optional: `ticket (bus, train)` searches for `ticket`, without creating `bus` or `train` alternatives. Nested round/square/brace notes and unfinished notes are handled conservatively. Separators inside quotations, common abbreviations, decimal numbers, and fractions remain literal. Explicit conflicting homograph qualifiers and negation retain their sense checks.

Dictionary-part indexing reuses normalized lexeme/conjugation keys instead of recomputing them for each example. Spelling queries keep bounded 16-entry caches for nearby spellings and final correction lists, alongside the eight-part parsed-data cache. Identical concurrent queries share work; failures can be retried, and cached results are copied before returning them. These speed improvements add no dictionary assets.

The expanded English collection has 116,970 searchable records covering 29,556 normalized romaji readings, including 129 linked-sentence fallbacks for senses without a usable example in their own entry. `decks/example-suggestions.json` is now a search index; sentences live in 64 JSON parts under `decks/example-suggestions/` (about 132 MB combined, each under 2.4 MB). The loader fetches only relevant parts and shares cached requests. Android bundles all parts for offline use; the PWA caches parts as they are used. Spanish keeps the existing translated default examples and benefits from the matching improvements.

Both card entry surfaces and the Android bundle save per-token `wordMeanings`. Known sentences reuse their stored contextual annotations, including editorial corrections for reviewed defaults; custom sentences use the local word-form lookup, the supplied card meaning, and translation overlap. Most expanded-corpus annotations are automatic. This offline analysis is approximate for ambiguous words and particles. Unknown custom tokens are explicitly marked for review. Separate words with spaces in romaji for token analysis. The corpus is finite and cannot supply every possible word, new compound, or situation.

Regenerate the offline suggestion dictionary after changing source examples or default decks with `node scripts/build-example-suggestions.mjs`, then run `npm run sync:android` from `android-app/` to update Android assets.

## Tests

Run the project checks with `node --test tests/*.test.js`. Android checks run from `android-app/android` with Gradle (`testDebugUnitTest lintDebug assembleDebug`).

Default decks are based on Noos's Japanese frequency list and TKG Japanese-English Learner's Dictionary. See `decks/SOURCES.md` for data sources and licensing.
