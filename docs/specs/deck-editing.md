# Deck editing and search

## Entry surfaces

The current-deck list renders an inline entry row above existing cards. Tap or click a saved card to edit it, or focus it and press Enter or Space. Each card has a separate Remove button with a centered trash icon on the right. Saved cards display romaji, hiragana, and meanings with a 1.25 cm left inset. Inline save prepends a new card; the separate add form appends a new card. Both allow multiple meanings, each with its own three example fields. On web and Android, the separate form's Add another meaning button appends and focuses a blank meaning in both add and edit modes. Save waits for pending suggestions/annotation, then rejects stale results if the form changed or was left. Storage failures show feedback and prevent replacing current in-memory cards with an unsaved result.

Romaji edits auto-fill hiragana until manually edited, unless the reading is empty. Saved readings compact whitespace. Clearing the Japanese input or pressing Escape there clears dependent meaning/example fields. Editing preserves unchanged token annotations; changed examples are analyzed again. Separate-form save/cancel returns to the prior screen and restores deck scroll/card position. Successful add resets entry fields and returns focus to Japanese input.

Duplicates use trimmed, lowercased Japanese headwords. New entry matching an existing word opens an overwrite dialog; cancel preserves cards. Overwrite updates that card's content. Remove deletes the selected card. Clear uses a separate confirmation screen; see [storage](data-storage.md).

## Keyboard and filtering

- Tab from Japanese skips hiragana and focuses meaning; Shift+Tab keeps backward navigation.
- In inline meanings, Tab from the last meaning creates another meaning; Enter advances through meanings or saves from the last.
- Separate add form also supports Enter submit and multiple meanings.
- The Japanese input filters existing deck cards, both in inline deck entry and add-form matches. Results retain source card indices so edit/remove affect the correct card.
- `searchDeckCards` uses case-insensitive, trimmed literal substrings first. Fuzzy whole-word Levenshtein allows 0 edits below 3 query code points, 1 at 3–4, and 2 at 5+. Results sort by distance then original index. Literal highlight ranges map to original UTF-16 offsets and merge overlaps; fuzzy-only matches have no literal highlight. Empty query restores original order.
- Deck tools open with touch/click, keyboard focus, or pointer hover; hover bridge must not intercept option clicks.
- The [first-use tutorial](navigation-language.md#first-use-tutorial) demonstrates `mizu` through the existing example controller without saving it. The optional learning part and Home's `i` are temporarily disabled by the release switch in `tutorial.js`; their sample-saving implementation is retained for restoration. Existing cards and any prior inline draft are preserved. Clear/export/default-deck explanations temporarily suppress hover styling and prevent destructive actions.
- Import from device storage opens the local JSON file picker. It remains available alongside Retry if the starter-deck catalog fails.

## Ownership

`app.js`: `createDeckEntryRow`, `addDeckEntry`, `requestCardOverwrite`, `filterDeckList`, `renderAddDeckMatches`, `startAddingWord`, `startEditingCard`, `cancelCardForm`, `focusDeckCard`, card-form submit/input handlers. `deck-core.js`: `searchDeckCards`, `romajiToHiragana`, `getDeckEntryKeyAction`, `shouldAutoConvertHiragana`, `updateCardAt`, `removeCardAt`. Layout and menu hit areas: `styles.css`.

Example locking, cycling, corrections, and async guards are specified in [example search](example-search.md).

## Evidence

`tests/deck-inline-entry.test.js`, `tests/deck-search.test.js`, `tests/deck-core.test.js`, `tests/card-form-reset.test.js`, `tests/edit-return-position.test.js`, `tests/deck-menu-hover.test.js`, `tests/example-workflow.test.js`. The browser test in `tests/tutorial-browser.test.js` covers card activation, the text inset, and the position, centering, and separate action of the trash button on desktop and touch layouts.
