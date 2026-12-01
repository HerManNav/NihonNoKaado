# Practice sessions

## Selection and prompts

Home offers Japanese-first or English-first and sizes 5, 10, 20, Whole deck. Empty deck cannot start. The current Whole deck target is the sum of card meaning counts in both directions. This can repeat multi-meaning cards in Japanese-first sessions; do not assume the target equals card count.

Japanese-first uses weighted random permutations without replacement within a batch; batches repeat for a larger target, avoiding identical adjacent cards across batches when possible. Reveal shows all meanings/examples. English-first draws a card by weight, selects an unseen meaning, and keeps the card in the pool until all its meanings have appeared. The pool resets after all meanings are exhausted. Prompt is the selected translation; reveal shows Japanese and its corresponding example. Weights are snapshotted at session start, so current grades affect later sessions.

## State and gestures

`practicePhase` guards guessing, flipping, revealed, confirmingCorrect, committingMiss, exiting, and complete states. Tap/Space reveals first; another action confirms correct. Left swipe on a revealed active card grades correct. Remember me later/downward drag grades incorrect. Short, cancelled, or unrevealed drags do not grade. Review via progress dots/right swipe shows earlier revealed cards without grading; left swipe during review advances through history toward the current card.

Grade commit is guarded by session position, phase, direction, and existing grade. Animation completion and timers must never double-grade or advance after leaving practice. Correct click feedback pulses 360 ms, holds 150 ms, then exits for 190 ms; a revealed left swipe starts the exit directly. Reduced-motion handling retains visible correct feedback. Popup dismissal consumes the relevant touch action before card advancement/miss grading.

Progress tracks completed/current/review positions and shown indices. Future unseen dots cannot jump ahead. Summary counts attempt grades and lists every missed attempt, including repeated misses of the same word. Learning history is local per deck/direction; see [data and storage](data-storage.md).

## Guided first session

The optional ten-tip learning part of the [tutorial](navigation-language.md#first-use-tutorial) starts after the fifteen-tip deck tour or directly from Home's `i`. It supplies a six-word beginner pool to `startPractice` and fixes its target at five attempts. Examples have at most three romaji words, with per-word meanings. Both directions use normal selection and learning logic. Outside the guide, session selection is unchanged.

Optional `JapaneseCardsTutorial` hooks notify the guide after session start, card rendering, flip completion, and summary rendering. `beforePracticeAdvance` can hold the first post-instruction correct/incorrect result until its tooltip is dismissed. The actual grade is already committed once, and resuming only advances; it does not commit another grade. Skipping drops the held callback and normal navigation cancels timers. Later repeats of either grade type show no tooltip. The second revealed card's example uses the ordinary word-translation popup.

Tutorial instruction review does not alter the current card or attempt grades. Finishing the final tutorial tip leaves the summary and its Back to main button active. The guided session's saved cards and real learning history remain available for future sessions.

While a tutorial tooltip is visible, Space advances it or performs its required action, including reveal and correct grading. Its key release is consumed to prevent a second native button activation after focus moves. In free-practice intervals, ordinary practice Space behavior resumes. The example tip sits above/right of the complete card; the results tip sits above Session complete.

## Ownership and evidence

`app.js`: `startPractice`, `renderPracticeCard`, `commitCurrentGrade`, `confirmCurrentCorrect`, `commitCurrentMiss`, `reviewPracticeCard`, `renderSessionProgress`, `renderPracticeSummary`, `cancelPracticeTimers`, flashcard drag handlers. `deck-core.js`: `createPracticeDeck`, `createMeaningPracticeRun`, `getSessionProgressState`, `nextReviewIndex`.

`tests/deck-core.test.js` checks sampling/meaning runs/progress. `tests/practice-swipe.test.js` checks grade guards, timing, review, summary, history, cancellation, and popup interactions. `tests/all-default-decks-behavior.test.js` checks shipped cards through core behavior. Optional `tests/tutorial-browser.test.js` exercises a real five-attempt tutorial in both directions, pointer drags/clicks, word lookup, one-time frequency hints, all-correct/all-missed results, five history commits, instruction review, and skip while advancement is held. Fake event/timer tests cannot fully establish real touch physics, rendered transitions, or accessibility.
