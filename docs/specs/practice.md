# Practice sessions

## Selection and prompts

Home offers Japanese-first or English-first and sizes 5, 10, 20, Whole deck. Empty deck cannot start. The current Whole deck target is the sum of card meaning counts in both directions. This can repeat multi-meaning cards in Japanese-first sessions; do not assume the target equals card count.

Japanese-first uses weighted random permutations without replacement within a batch; batches repeat for a larger target, avoiding identical adjacent cards across batches when possible. Reveal shows all meanings/examples. English-first draws a card by weight, selects an unseen meaning, and keeps the card in the pool until all its meanings have appeared. The pool resets after all meanings are exhausted. Prompt is the selected translation; reveal shows Japanese and its corresponding example. Weights are snapshotted at session start, so current grades affect later sessions.

## State and gestures

`practicePhase` guards guessing, flipping, revealed, exiting, and summary states. Tap or Space reveals a card. Tapping the revealed card outside a lookup token jiggles the card and pulses both drop zones twice. A forward swipe on the current revealed card snaps back and plays the same feedback. Drag up to I got it! or down to Remind me later. Both actions grade the current card and advance after their animation. The drop-zone buttons and keyboard arrows are also available. Short, cancelled, or unrevealed drags do not grade. Review via progress dots or right swipe shows earlier revealed cards. Left swipe during review moves toward the current card.

Grade commit checks session position, phase, direction, and existing grade. Navigation cancels pending animations and invalidates their callbacks. Vertical drags carry the release speed into the exit, with up to 180 CSS pixels of extra travel upward and 110 downward. Correct cards make two full turns around the Y axis, stretch vertically, and fade over 390 ms. They request 170 ms and 55 ms vibrations separated by 100 ms. A downward drag reduces opacity to 68% at the grading threshold. Missed cards keep the release opacity for the whole exit. They drift for 160 ms during the 360 ms red pulse, hold for 150 ms, then slide left and rotate clockwise by 20° over 320 ms. They request one 65 ms vibration. A paused release and button or keyboard grading produce no momentum. Reduced-motion mode omits momentum and spinning and shortens exits. Popup dismissal consumes the relevant touch action before grading.

Back or Escape during an unfinished session opens an in-app confirmation with focus on Keep studying. Cancelling dismisses the modal and resumes any card transition held while it was open. End session returns to Home through the existing fade and cancels pending transitions. Completed sessions can return directly to Home.

The card and drop zones are centered in the space above the progress rail. The rail stays about 2 cm above the viewport bottom, with clearance for the device safe area. It tracks completed, current, and review positions. Only shown dots can be selected. The card uses its standard size for short content and grows to fit longer prompts or answers, up to the available space between the drop zones. A vertical scrollbar appears only when the visible face's layout exceeds that limit. The answer's animated offset on review does not count as overflow. Drag the bar or use its keyboard controls to scroll the content. Drag the card to grade it. The card passes in front of the progress rail when they overlap.

A full-screen card spins and settles before the summary fades in with a long vibration on devices that support it. Summary counts attempts and lists every miss, including repeated words. Translations start blurred and toggle with each row activation. On touchscreens a finger sweep toggles each contacted row once per gesture. The list scrolls if results exceed available space. The button below the results chooses one of ten labels at random and returns to Home. Learning history is local per deck and direction. See [data and storage](data-storage.md).

The return labels include playful icons. A completed session with every attempt correct sets off nine staggered confetti bursts across the screen and requests three vibration pulses totaling 705 ms on supported devices. Each burst expands, falls, and fades. Reduced-motion mode skips the confetti. Leaving the summary clears any remaining pieces.

## Guided first session

Temporarily disabled by `LEARNING_TUTORIAL_ENABLED = false` in `tutorial.js`. The implementation below remains available for restoration; ordinary learning sessions are unaffected.

The optional ten-tip learning part of the [tutorial](navigation-language.md#first-use-tutorial) starts after the fifteen-tip deck tour or directly from Home's `i`. It supplies a six-word beginner pool to `startPractice` and fixes its target at five attempts. Examples have at most three romaji words, with per-word meanings. Both directions use normal selection and learning logic. Outside the guide, session selection is unchanged.

Optional `JapaneseCardsTutorial` hooks notify the guide after session start, card rendering, flip completion, and summary rendering. `beforePracticeAdvance` can hold the first post-instruction correct/incorrect result until its tooltip is dismissed. The actual grade is already committed once, and resuming only advances; it does not commit another grade. Skipping drops the held callback and normal navigation cancels timers. Later repeats of either grade type show no tooltip. The second revealed card's example uses the ordinary word-translation popup.

Tutorial instruction review does not alter the current card or attempt grades. Finishing the final tutorial tip leaves the summary and its return button active. The guided session's saved cards and real learning history remain available for future sessions.

While a tutorial tooltip is visible, Space advances it or performs its required action, including reveal and correct grading. Its key release is consumed to prevent a second native button activation after focus moves. In free-practice intervals, ordinary practice Space behavior resumes. The example tip sits above/right of the complete card; the results tip sits above Session complete.

## Ownership and evidence

`app.js` owns `startPractice`, `renderPracticeCard`, `gradePracticeCard`, `commitCurrentGrade`, `reviewPracticeCard`, `renderSessionProgress`, `renderPracticeSummary`, `cancelPracticeTimers`, and the card and results gesture handlers. `deck-core.js` owns `createPracticeDeck`, `createMeaningPracticeRun`, `getSessionProgressState`, and `nextReviewIndex`.

`tests/deck-core.test.js` checks sampling, meaning runs, and progress. `tests/practice-swipe.test.js` checks grade guards, timing, review, summary, history, cancellation, and popup interactions. `tests/all-default-decks-behavior.test.js` checks shipped cards through core behavior. The optional `tests/tutorial-browser.test.js` exercises grading, lookup, frequency hints, history, review, and skip in the guided tutorial. It also checks the fixed progress position, scrollbar visibility on oversized cards and short reviews, release opacity and exit rotation, vibration requests, the finale, and translation sweeps in the regular session.
