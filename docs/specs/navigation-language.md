# Navigation and language

## Behavior

- First launch without a saved language shows English/Spanish choice. A valid saved choice skips the selector on later launches; the old session-only preference migrates to local storage.
- Choosing a language for entry shows a staged 1.5-second animation ending at 80%, followed by fade into the app. This is a timed presentation, not measured deck/download progress.
- Changing language sets a pending session preference and reloads. Spanish translation traverses UI text/attributes and observes added nodes, including in-app confirmations. Alert and prompt messages are translated too. Existing card content is not translated in place.
- Settings offers Language, Google Drive sync, Reset setup, Tutorial (immediately above About), and About. Drive sync offers an enable switch and Log out. Returning from the settings selector or choosing the same language restores the app without repeating entry loading. About introduces JapanCards and optional Drive sync across devices and credits the deck and romaji lookup sources under Sources and licenses. The web opens the public Privacy Policy and Terms of Service in new tabs. Android shows the bundled documents in the app, where the on-screen Back button and Android Back both return to About. See [Drive sync](deck-sync.md).
- Reset setup confirms in an in-app dialog, removes app preferences, learning history, and cached app data while keeping the stored current deck untouched, then reloads into language selection. After selecting a language, the first-use tutorial runs again. See [storage reset](data-storage.md#reset-setup).
- Home selects practice direction and session size; its plus opens the current deck. Deck tools expose import/defaults, export, and clear. Their return screen is remembered.
- Home displays the rendered Harukaze NihonNoKaado wordmark used on Android cold start. The language picker, tutorial welcome, and Home's decorative hiragana use the bundled Yuji Syuku font.
- Home's learning-session `i` button is temporarily hidden. The learning tutorial remains implemented but disabled by `LEARNING_TUTORIAL_ENABLED = false` in `tutorial.js`.
- Screen changes use View Transitions when available. Leaving practice cancels timers and dismisses popup state. In normal-motion sessions, returning from practice to Home fades the practice screen out before fading Home in.
- The web app and PWA record visited app screens in the browser's same-page history, including the language picker opened from Settings. Browser Back and Forward traverse those visits. Home at the start of the app history is the usual browser navigation boundary.

## Back priority

On web and Android, the seven on-screen Back arrow buttons share an icon centered vertically with their localized label.

Android Back, Escape, and Cancel dismiss the Reset setup, deck replacement, and Drive trash dialogs and leave their parent screens open. Outside practice, an active tutorial otherwise consumes `JapaneseCardsHandleBack` and shows the skip/replay reminder. Back dismisses the overwrite dialog, language selector, word popup, and open deck menu before screen navigation. On a starter-deck confirmation, Android Back, Escape, and Cancel return to the starter-deck list and focus the selected option. While the deck is loading, the confirmation stays open. Back from the starter-deck list returns to its caller. Back also exits forms through their cancellation path, blocks export navigation while saving, returns About to Settings, and returns other deck features to their caller. In practice, browser Back, Android Back, and Escape open the in-app exit dialog for an unfinished session. Back or Escape while the dialog is open closes it and resumes practice. Browser Forward to an ended practice entry starts a new session if necessary. At the root the handler returns false so Android can perform its normal Back behavior.

## First-use tutorial

`tutorial.js` runs after `language.js`. It waits until the language gate reveals the app, then automatically starts if `japanese-cards.tutorial-seen.v1` is absent. The marker is written when the tour starts, so completion, skipping, or reloading partway through never triggers another automatic tour unless Reset setup removes the marker. If browser storage is unavailable, the once-only guarantee lasts for the current page session. Settings → Tutorial always starts a fresh tour from Home without repeating language selection.

The shipped tutorial currently has fifteen deck-setup tips. Tip `15/15` is a centered Settings → Tutorial replay reminder with Finish; it returns Home without adding demo cards. The learning-session choice and Home `i` are hidden, and `start(true)` / `startLearning()` cannot launch part two. To restore the preserved second part, set `LEARNING_TUTORIAL_ENABLED` to `true` in `tutorial.js`; this also restores the Home button and tip-fifteen choice. No tutorial marker or existing deck/history is reset by this switch.

When enabled, the two parts have separate counters: `1/15`–`15/15` for deck setup and `1/10`–`10/10` for the optional learning session. Conditional frequency tips can skip one learning-part number when the user uses only one grade type. The retained learning behavior is documented below.

Part one:

1. Welcome to NihonNoKaado; ready-made decks or your own cards.
2. Current deck card count, including a fresh deck's zero count.
3. Click the Home + button to open Current deck.
4. Manual romaji entry with the unsaved `mizu` sample and Tab guidance.
5. Automatically converted `みず`; editable readings in normal use.
6. Prefilled `water` (`agua` in Spanish); press Tab to request an example.
7. Focus the real Example (romaji) input to request romaji/hiragana/translation suggestions; all three remain editable.
8. Previous/next example arrows and their position counter.
9. Click the bottom-right deck-tools button.
10. Clear explanation, including its separate confirmation and backup advice.
11. JSON export explanation.
12. Click Import deck.
13. All five Most common starter-deck sizes as one highlighted group, with examples and replacement confirmation explained.
14. Import from device storage and JSON replacement/backup guidance.
15. Return Home with the centered replay reminder and Finish. When the learning switch is enabled, offer Start learning or Maybe later instead; Maybe later shows the Settings/i reminder, still at `15/15`, then Finish returns Home without adding demo cards.

Part two (temporarily disabled; when enabled, also available directly from Home's `i`):

1. Highlight Show me and its dropdown; choose Japanese-first or translation-first.
2. Highlight session size and Start session; lock the guided session to five attempts.
3. Click the first card to reveal its answer.
4. Click the revealed first card for correct, or drag it down for incorrect.
5. On the second card, ask the user to complete all five attempts.
6. After revealing the second card, highlight its example. The tooltip sits above the entire card, aligned right. Hover a romaji word for its meaning, or tap on touch screens.
7. Explain the first correct/incorrect grade after the first card: correct helps a card appear less often, incorrect makes it appear more often in future sessions.
8. Explain the other grade type if the user uses it. Each type appears once; the first card never consumes either explanation.
9. Highlight the failed-card heading and list on results, including the empty-list case. Its tooltip stays above Session complete.
10. Centered Settings → Tutorial reminder. Finish dismisses the tutorial while keeping results visible; the user clicks Back to main independently.

Each tooltip fades upward into view, except with reduced motion enabled. Its bottom row puts the part's `X/N` counter on the left and elongated Prev/Next buttons on the right (at least 86px wide, 32px high). When space is tight, the instructions scroll independently of this row. Prev is disabled at each part's first tip; backward navigation restores the appropriate Home, entry, menu, or import page. During practice, Prev reviews already shown instructions without rewinding, regrading, or restarting the session. Returning through Next restores the live instruction. Next remains visible but disabled on action-required tips; its small Press Spacebar hint remains visible below it. The meaning tip asks for Tab, with a separate Tab key button on touch devices. Maybe later has a light red background. The welcome and closing title/message are centered.

Spacebar advances every visible tip and performs required click, Tab, session-start, reveal, or correct-grade actions instead of bypassing them. Held-key repeats are ignored, and the matching key release is consumed so focus changes cannot accidentally reveal/grade another card or activate Back to main/Settings. Between visible tips, normal practice Space behavior applies. Skip tutorial remains available on every tip and through a small persistent button during free practice. Skipping, Escape, or Android Back shows the replay reminder; Got it returns Home.

Tips use short English/Spanish copy and compact tooltips (maximum width 300px, 14px padding). Click +, Tab, Click the deck tools button, and Click Import deck are emphasized with real `strong` elements. Four fixed panels retain the light 0.6px blur and 35% dark tint. Part-one tip 2 sits eight pixels below the deck-count text. Clear/export explanations (10/11) and the starter-deck group (13) temporarily use neutral hover styles and a default cursor; normal styles return afterward.

Other placement prefers space outside related controls. It measures the full tooltip content before applying the height limit, keeping Prev and Next steady when space is tight. Tutorial-only space keeps fields clear and reserves room above the learning card or Session complete heading. The results tooltip and spotlight follow reflow when the practice screen changes padding. At deck tip 13, `#starter-deck-options` contains all available starter decks; short viewports scroll within this highlighted group. Personal import remains separate. Background app subtrees become inert; capture handlers restrict clicks, trap Tab within the explained controls/tooltip, and prevent accidental saves or grades while reviewing instructions. Positions update for scroll, resize, visual viewport, popup, form, and catalog changes. Browser scroll anchoring is disabled during the tour. Deck-menu dismissal is held during its explanations. Screen View Transitions are bypassed while the tour is active.

Manual entry uses `createDeckEntryRow`, normal romaji conversion, and the existing example service. Entering part two through Start learning or `i` calls `saveTutorialWords`, appending only missing normalized headwords through `saveCards`. Existing cards are preserved on replay. Part one alone does not add cards. A save failure keeps the choice open (or returns Home for a direct launch) instead of starting an unsaved demo. Saved cards survive completion, reload, and skipping.

The six demonstration words are `mizu`, `konnichiwa`, `konbanwa`, `sumimasen`, `arigatou gozaimasu`, and `nani`. Learning examples are curated independently of the manual form's corpus suggestion: Water, please; Hello, Yuki; Good evening, teacher; Excuse me, the toilet; Thank you very much; What is this. Each Japanese utterance has at most three romaji words and an immediate meaning annotation for every word. English and Spanish translations are supplied. Existing saved examples are not overwritten, but the learning demo always uses these beginner examples.

The guided session practises the six demonstration words through the normal weighted selection, reveal, drag/click grading, word popup, history, and summary code. The source pool is limited to those six words, with five attempts; an existing homograph can remain unchanged in the user's deck while the guided pool uses the demonstration meaning/example. The first card teaches reveal/grading, and its grade is excluded from frequency reminders. The second card teaches lookup; its tooltip reserves space for the word popup so meanings do not cover the tutorial buttons. Each later grade type gets one explanation after its exit animation; advancement waits for Next so a reminder cannot be lost, including on the fifth card. Between tips the blur and tooltip disappear, leaving normal practice controls and Skip tutorial. Learning history records actual grades once; the weights affect future sessions, as specified in [practice](practice.md).

Exit removes the temporary inline row, restores any pre-existing draft and session-size selection/button states, resets the deck filter, removes inert state, closes the menu, and restores normal navigation. A skipped held grade cannot resume or grade another card. Successful completion stays on the summary; skipping returns Home. Starter-deck fetch errors retain Retry and Import from device storage; the tour can continue to practice. Clear, export, starter-deck loading, and device-file import remain explanatory and do not execute during their tips.

## Ownership and contracts

| File | Symbols / contract |
| --- | --- |
| `app.js` | `screens`, `showScreen`, `returnFromDeckFeature`, `openSettings`, `resetUserSetup`, `JapaneseCardsHandleBack` |
| `language.js` | `startSelection`, `showLanguageSelector`, `returnToAppFromLanguageSelector`, `JapaneseCardsLanguageNavigation` |
| `tutorial.js` | `JapaneseCardsTutorial` exposes `active`, `keepsMenuOpen`, `session`, `start`, `startLearning`, `skip`, and practice lifecycle hooks; owns both parts, the choice/closing flow, Space actions, saved examples, spotlight, input isolation, history, held advancement, and first-use marker |
| `index.html`, `styles.css` | Screen IDs, language gate, settings/about, responsive transitions and ARIA attributes |

Storage: `japanese-cards.current-language` in local/session storage, plus session `pending-language` and `return-to-settings` keys under the same prefix. Practice direction (`japanese`/`english`) is separate from UI/content language (`en`/`es`). Default import chooses `spanishFile` when Spanish is active; switching UI language does not replace the active deck.

## Evidence and limits

The shipped fifteen-tip ending is checked in English/Spanish, including blocked learning entry points, unchanged decks, Settings replay, and persistent completion. Existing learning-part cases enable the retained flag only in intercepted test assets, so restoration stays covered without enabling it in shipped code.

The Spanish touch test forces a late practice padding change and checks that the results tooltip and spotlight realign. The short-viewport Prev regression checks that the button stays steady at tip 14 and can return to the starter-deck group. The Reset setup browser test accounts for the fresh sync database that startup may recreate after a reset.

`tests/language-selection.test.js` covers saved preference, migration, staged animation, settings return, and translations. `tests/word-popup-interactions.test.js` covers system Back priorities. `tests/ui-configuration.test.js` checks screen wiring/configuration. These use fake DOM or static assertions.

Optional Playwright tests in `tests/tutorial-browser.test.js` cover both counters, Maybe later, direct `i` launches, full Spacebar navigation including required actions, repeat/release guards, emphasis, neutral and restored hover, preferred tooltip positions, beginner-example annotations, English/Spanish flows, real suggestions/lookup, sample persistence/deduplication, five actual grades/history, one-time reminders, all-correct/all-missed results, instruction review, skip, reset, and starter-deck confirmation dismissal with focus restoration. Verified in headless Edge; actual Android keyboard, gestures, safe areas, screen-reader behavior, and native rendering still need device verification. Two unrelated baseline failures were reproduced against unchanged `HEAD:app.js`: static example-Tab assertions in `deck-inline-entry.test.js` and `example-next.test.js`.
