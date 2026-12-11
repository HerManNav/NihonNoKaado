const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const vm = require("node:vm");

const root = join(__dirname, "..");
const app = readFileSync(join(root, "app.js"), "utf8");
const html = readFileSync(join(root, "index.html"), "utf8");
const styles = readFileSync(join(root, "styles.css"), "utf8");
const language = readFileSync(join(root, "language.js"), "utf8");

function functionSource(name) {
  const start = app.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `Expected ${name} in app.js`);
  const open = app.indexOf("{", start);
  let depth = 0;
  for (let index = open; index < app.length; index += 1) {
    if (app[index] === "{") depth += 1;
    else if (app[index] === "}" && --depth === 0) return app.slice(start, index + 1);
  }
  throw new Error(`Could not find end of ${name}`);
}

class FakeElement {
  constructor() {
    this.classes = new Set();
    this.style = { setProperty(k, v) { this[k] = v; }, removeProperty(k) { delete this[k]; } };
    this.rect = { width: 320, height: 280 };
    this.disabled = false;
    this.listeners = {};
    this.childNodes = [];
    this.dataset = {};
    this._textContent = "";
    this.hidden = false;
    this.attributes = {};
  }
  set textContent(value) { this._textContent = String(value); this.childNodes = []; }
  get textContent() { return this._textContent + this.childNodes.map((child) => child.textContent || "").join(""); }
  replaceChildren(...children) { this.childNodes = children; }
  append(...children) { this.childNodes.push(...children); }
  setAttribute(key, value) { this.attributes[key] = String(value); }
  getAttribute(key) { return this.attributes[key]; }
  get classList() {
    return { add: (...items) => items.forEach((item) => this.classes.add(item)), remove: (...items) => items.forEach((item) => this.classes.delete(item)), contains: (item) => this.classes.has(item), toggle: (item, force) => { const add = force === undefined ? !this.classes.has(item) : force; if (add) this.classes.add(item); else this.classes.delete(item); return add; } };
  }
  getBoundingClientRect() { return this.rect; }
  setPointerCapture() {}
  animate(frames, timing) {
    this.animation = { frames, timing };
    return this.animation;
  }
}

function makeHarness() {
  let nextTimer = 0;
  const timers = new Map();
  const stored = new Map();
  const flashcard = new FakeElement();
  const context = vm.createContext({
    Element: FakeElement,
    LEARNING_KEY: "japanese-cards.learning.v2",
    DECK_IDENTITY_KEY: "japanese-cards.deck-identity.v1",
    fingerprintRegistrationSequence: 0,
    fingerprintRegistrationByContent: Object.create(null),
    pendingFingerprintRegistrations: new Map(),
    resetInProgress: false,
    flashcard,
    window: { setTimeout(fn, delay = 0) { const id = ++nextTimer; timers.set(id, { fn, delay }); return id; }, clearTimeout(id) { timers.delete(id); }, matchMedia: () => ({ matches: false }) },
    setTimeout: (...args) => context.window.setTimeout(...args),
    clearTimeout: (...args) => context.window.clearTimeout(...args),
    localStorage: { getItem: (key) => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value) },
    wordTranslationPopup: { hidden: true },
    suppressFlashcardClick: false,
    suppressFlashcardClickTimeout: null,
    deniedSwipeFeedbackTimeout: null,
    advancingPractice: false,
    screens: { practice: new FakeElement() },
    practiceAdvanceTimer: null,
    practiceAdvanceAfterExitDialog: null,
    practiceExitDialog: { open: false },
    flipUnlockTimer: null,
    flipGeneration: 0,
    practiceAdvanceGeneration: 0,
    gradePopupDismissTap: false,
    summaryTouch: null,
    reviewIndex: null,
    practicePhase: "guessing",
    answerRevealed: false,
    practiceIndex: 0,
    practiceTarget: 3,
    practiceDeck: [{ japanese: "neko", meanings: ["cat"] }],
    attemptGrades: [null, null, null],
    sessionDeckId: "deck:test",
    activeDeckId: "deck:test",
    deckSync: null,
    deckIdentity: { version: 1, activeDeckId: "deck:test", fingerprints: Object.create(null) },
    fingerprintDeck: async () => "a".repeat(64),
    makeDeckId: (prefix) => `${prefix}:generated`,
    sessionDirection: "japanese",
    originLanguage: { value: "japanese" },
    commitLearning(_card, grade) { context.lastCommit = { grade, deckId: context.sessionDeckId, direction: context.sessionDirection }; },
    swipeRevealHint: new FakeElement(),
    resetFlashcardDrag() { context.flashcardDrag = null; flashcard.classList.remove("is-dragging"); flashcard.classList.add("is-drag-snap"); },
    clearFlashcardDragStyles() {},
    wordPopupBlocksCardAdvance: false,
    hideWordTranslationPopup() {},
    summaryCorrect: new FakeElement(),
    summaryBackButton: new FakeElement(),
    summaryMissedList: new FakeElement(),
    practiceSummary: new FakeElement(),
    practiceConfetti: new FakeElement(),
    practiceContent: new FakeElement(),
    practiceCardStage: new FakeElement(),
    practiceFinale: new FakeElement(),
    correctDropZone: new FakeElement(),
    laterDropZone: new FakeElement(),
    renderPracticeCard() { context.renderCount = (context.renderCount || 0) + 1; },
    nextReviewIndex: (review, current) => review + 1 < current ? review + 1 : null,
    navigator: { vibrate(pattern) { context.lastVibration = pattern; } },
    document: {
      querySelector: () => new FakeElement(),
      createElement: () => new FakeElement(),
    },
  });
  [
    "normalizeDeckWord", "isValidDeckId", "persistActiveDeckIdentity", "loadDeckIdentity", "defaultDeckIdentityId",
    "canonicalDeckContent", "startFlashcardDrag", "moveFlashcardDrag", "endFlashcardDrag", "cancelFlashcardDrag",
    "flashcardGradeThreshold", "flashcardReleaseSpeed", "commitCurrentGrade", "gradePracticeCard", "setGradeZonesEnabled",
    "schedulePracticeAdvance", "prefersReducedPracticeMotion", "transitionFlashcardSwipe", "navigateWithFlashcardSwipe", "showSwipeDeniedFeedback",
    "advanceReview", "finishPracticeAdvance", "cancelPracticeTimers", "handleFlashcardAction", "handlePracticeGradeAction",
    "renderPracticeSummary", "pickPracticeFinishLabel", "playPracticeConfetti", "loadLearningStore", "saveLearningStore", "learningWeightFromStore", "commitLearning",
    "migrateLearningKey",
  ].forEach((name) => vm.runInContext(functionSource(name), context));
  context.commitLearning = (_card, grade) => { context.lastCommit = { grade, deckId: context.sessionDeckId, direction: context.sessionDirection }; };
  return { context, flashcard, timers, stored };
}

function pointer(context, type, x, y, target = {}, timeStamp = 0) {
  return { pointerId: 1, pointerType: type, clientX: x, clientY: y, timeStamp, target, isPrimary: true, button: 0, cancelable: true, preventDefault() {} };
}

test("the session finish button can choose any of ten distinct labels", () => {
  const { context } = makeHarness();
  const labels = vm.runInContext(`Array.from({ length: 10 }, (_, index) => {
    Math.random = () => (index + .5) / 10;
    return pickPracticeFinishLabel();
  })`, context);
  assert.equal(new Set(labels.map(([label]) => label)).size, 10);
  assert.deepEqual([...labels[0]], ["Let's go!", "🚄"]);
  assert.ok(labels.some(([label]) => label === "Nothing will stop me! 💪"));
});

test("a left swipe on the current revealed card snaps back and plays the tap feedback without grading", () => {
  const { context, flashcard, timers } = makeHarness();
  context.practicePhase = "revealed";
  context.swipeRevealHint.classList.add("is-hidden");
  context.event = pointer(context, "touch", 160, 140);
  vm.runInContext("startFlashcardDrag(event)", context);
  context.event = pointer(context, "touch", 80, 130);
  vm.runInContext("moveFlashcardDrag(event)", context);
  assert.equal(vm.runInContext("flashcardDrag.axis", context), "horizontal");
  assert.equal(flashcard.style["--drag-x"], "-80px");
  context.event = pointer(context, "touch", 80, 130);
  vm.runInContext("endFlashcardDrag(event)", context);
  assert.equal(context.attemptGrades[0], null);
  assert.equal(context.practicePhase, "revealed");
  assert.equal(flashcard.classList.contains("is-dragging"), false);
  assert.equal(flashcard.classList.contains("is-drag-snap"), true);
  const feedback = timers.get(context.deniedSwipeFeedbackTimeout);
  assert.ok(feedback);
  feedback.fn();
  assert.equal(flashcard.classList.contains("is-drag-snap"), false);
  assert.equal(flashcard.classList.contains("is-denied-jitter"), true);
  assert.equal(context.practiceCardStage.classList.contains("is-guiding-grade"), true);
  assert.equal(context.swipeRevealHint.classList.contains("is-hidden"), true);
  assert.equal(context.attemptGrades[0], null);
  assert.equal(context.practiceIndex, 0);
  assert.equal(context.practiceAdvanceTimer, null);
});

test("a revealed-card click highlights both drop zones and jitters without committing", () => {
  const click = makeHarness();
  click.context.practicePhase = "revealed";
  vm.runInContext("handleFlashcardAction()", click.context);
  assert.equal(click.context.practiceCardStage.classList.contains("is-guiding-grade"), true);
  assert.equal(click.flashcard.classList.contains("is-denied-jitter"), true);
  assert.equal(click.context.attemptGrades[0], null);
  assert.equal(click.context.practiceAdvanceTimer, null);
});

test("an upward drag spins out, vibrates long then short, and grades only once", () => {
  const swipe = makeHarness();
  swipe.context.practicePhase = "revealed";
  swipe.context.event = pointer(swipe.context, "touch", 160, 140);
  vm.runInContext("startFlashcardDrag(event)", swipe.context);
  swipe.context.event = pointer(swipe.context, "touch", 160, 40);
  vm.runInContext("moveFlashcardDrag(event)", swipe.context);
  assert.equal(swipe.context.correctDropZone.classList.contains("is-drop-approaching"), true);
  vm.runInContext("endFlashcardDrag(event)", swipe.context);
  assert.equal(swipe.context.attemptGrades[0], "correct");
  assert.equal(swipe.context.practicePhase, "exiting");
  assert.equal(swipe.flashcard.classList.contains("is-correct-exit"), true);
  assert.deepEqual([...swipe.context.lastVibration], [170, 100, 55]);
  assert.equal(vm.runInContext('gradePracticeCard("incorrect")', swipe.context), false);
  const exit = swipe.timers.get(swipe.context.practiceAdvanceTimer);
  assert.equal(exit.delay, 390);
  exit.fn();
  assert.equal(swipe.context.practiceIndex, 1);
});

test("release speed adds carry to both grades and stops after a pause", () => {
  function carry(direction, duration, pause = 5, reduceMotion = false) {
    const { context, flashcard } = makeHarness();
    context.window.matchMedia = () => ({ matches: reduceMotion });
    context.practicePhase = "revealed";
    context.event = pointer(context, "touch", 160, 140, {}, 100);
    vm.runInContext("startFlashcardDrag(event)", context);
    for (const fraction of [1 / 3, 2 / 3, 1]) {
      context.event = pointer(context, "touch", 160, 140 + direction * 120 * fraction, {}, 100 + duration * fraction);
      vm.runInContext("moveFlashcardDrag(event)", context);
    }
    context.event = pointer(context, "touch", 160, 140 + direction * 120, {}, 100 + duration + pause);
    vm.runInContext("endFlashcardDrag(event)", context);
    assert.equal(context.attemptGrades[0], direction < 0 ? "correct" : "incorrect");
    return parseFloat(flashcard.style["--release-carry"]);
  }

  const slowUp = carry(-1, 240);
  const fastUp = carry(-1, 60);
  const slowDown = carry(1, 240);
  const fastDown = carry(1, 60);
  assert.ok(fastUp > 120 && fastUp > slowUp && slowUp >= 50);
  assert.ok(fastDown > 90 && fastDown <= 110 && fastDown > slowDown && slowDown >= 30);
  assert.ok(fastUp > fastDown);
  const sparseUp = carry(-1, 360);
  assert.ok(sparseUp > 0 && sparseUp < slowUp);
  assert.equal(carry(-1, 60, 120), 0);
  assert.equal(carry(1, 60, 120), 0);
  assert.equal(carry(-1, 60, 5, true), 0);
  assert.equal(carry(1, 60, 5, true), 0);
});

test("short and cancelled horizontal swipes do not grade", () => {
  const { context } = makeHarness();
  context.practicePhase = "revealed";
  context.event = pointer(context, "touch", 160, 140);
  vm.runInContext("startFlashcardDrag(event)", context);
  context.event = pointer(context, "touch", 120, 140);
  vm.runInContext("moveFlashcardDrag(event)", context);
  vm.runInContext("endFlashcardDrag(event)", context);
  assert.equal(context.attemptGrades[0], null);
  context.event = pointer(context, "touch", 160, 140);
  vm.runInContext("startFlashcardDrag(event)", context);
  context.event = pointer(context, "touch", 80, 140);
  vm.runInContext("moveFlashcardDrag(event)", context);
  vm.runInContext("cancelFlashcardDrag(event)", context);
  assert.equal(context.attemptGrades[0], null);
});

test("review left and right swipes stay ungraded", () => {
  const { context, flashcard, timers } = makeHarness();
  context.reviewIndex = 1;
  context.practiceIndex = 2;
  context.event = pointer(context, "touch", 160, 140);
  vm.runInContext("startFlashcardDrag(event)", context);
  context.event = pointer(context, "touch", 80, 130);
  vm.runInContext("moveFlashcardDrag(event)", context);
  context.event = pointer(context, "touch", 80, 130);
  vm.runInContext("endFlashcardDrag(event)", context);
  assert.equal(flashcard.classList.contains("is-swipe-exit-left"), true);
  timers.get(context.practiceAdvanceTimer).fn();
  assert.equal(context.reviewIndex, null);
  assert.equal(context.attemptGrades[0], null);
  context.advancingPractice = false;
  context.event = pointer(context, "touch", 160, 140);
  vm.runInContext("startFlashcardDrag(event)", context);
  context.event = pointer(context, "touch", 240, 130);
  vm.runInContext("moveFlashcardDrag(event)", context);
  context.event = pointer(context, "touch", 240, 130);
  vm.runInContext("endFlashcardDrag(event)", context);
  assert.equal(flashcard.classList.contains("is-swipe-exit-right"), true);
  timers.get(context.practiceAdvanceTimer).fn();
  assert.equal(context.reviewIndex, 1);
  assert.equal(context.attemptGrades[0], null);
});

test("revealed vertical drag commits a miss only at threshold; cancel and short drag do not", () => {
  const { context } = makeHarness();
  context.practicePhase = "revealed";
  context.event = pointer(context, "touch", 160, 100);
  vm.runInContext("startFlashcardDrag(event)", context);
  context.event = pointer(context, "touch", 160, 200);
  vm.runInContext("moveFlashcardDrag(event)", context);
  context.event = pointer(context, "touch", 160, 200);
  vm.runInContext("cancelFlashcardDrag(event)", context);
  assert.equal(context.attemptGrades[0], null);
  context.event = pointer(context, "touch", 160, 100);
  vm.runInContext("startFlashcardDrag(event)", context);
  context.event = pointer(context, "touch", 160, 159);
  vm.runInContext("moveFlashcardDrag(event)", context);
  context.event = pointer(context, "touch", 160, 159);
  vm.runInContext("endFlashcardDrag(event)", context);
  assert.equal(context.attemptGrades[0], null);
  context.event = pointer(context, "touch", 160, 100);
  vm.runInContext("startFlashcardDrag(event)", context);
  context.event = pointer(context, "touch", 160, 190);
  vm.runInContext("moveFlashcardDrag(event)", context);
  context.event = pointer(context, "touch", 160, 190);
  vm.runInContext("endFlashcardDrag(event)", context);
  assert.equal(context.attemptGrades[0], "incorrect");
});

test("grade guard uses the session direction and refuses review or duplicate commits", () => {
  const { context } = makeHarness();
  context.practicePhase = "revealed";
  context.reviewIndex = 0;
  vm.runInContext("commitCurrentGrade('correct')", context);
  assert.equal(context.attemptGrades[0], null, "review never commits a grade");
  context.reviewIndex = null;
  vm.runInContext("commitCurrentGrade('correct')", context);
  assert.equal(context.attemptGrades[0], "correct");
  assert.equal(context.lastCommit.deckId, "deck:test");
  assert.equal(context.lastCommit.direction, "japanese");
  vm.runInContext("commitCurrentGrade('incorrect')", context);
  assert.equal(context.attemptGrades[0], "correct");
});

test("practice exit timers cannot advance after leaving practice", () => {
  const { context, timers } = makeHarness();
  context.advanced = false;
  vm.runInContext("transitionFlashcardSwipe(-1, () => { advanced = true })", context);
  assert.equal(context.correctDropZone.disabled, true);
  assert.equal(context.laterDropZone.disabled, true);
  const callback = [...timers.values()][0].fn;
  vm.runInContext("cancelPracticeTimers()", context);
  callback();
  assert.equal(context.advanced, false);
  assert.equal(vm.runInContext("practiceAdvanceTimer", context), null);
});

test("a miss pulses at the release position then slides left with a single vibration", () => {
  const { context, flashcard, timers } = makeHarness();
  context.practicePhase = "revealed";
  vm.runInContext('gradePracticeCard("incorrect", 120)', context);
  assert.equal(context.practicePhase, "exiting");
  assert.equal(context.attemptGrades[0], "incorrect");
  assert.equal(context.lastVibration, 65);
  assert.equal(flashcard.style["--drag-y"], "120px");
  assert.equal(flashcard.style["--release-carry"], "0px");
  assert.equal(flashcard.classList.contains("is-drag-snap"), false);
  assert.equal(flashcard.classList.contains("is-confirming-miss"), true);
  const hold = timers.get(context.practiceAdvanceTimer);
  assert.equal(hold.delay, 510);
  hold.fn();
  assert.equal(flashcard.classList.contains("is-miss-exit"), true);
  assert.equal(flashcard.style["--drag-y"], "120px");
  const exit = timers.get(context.practiceAdvanceTimer);
  assert.equal(exit.delay, 320);
  exit.fn();
  assert.equal(context.practiceIndex, 1);
});

test("the finale delays the summary and can be cancelled by navigation", () => {
  const { context, timers } = makeHarness();
  context.practiceTarget = 1;
  context.attemptGrades = ["correct"];
  context.practiceSummary.hidden = true;
  vm.runInContext("finishPracticeAdvance()", context);
  assert.equal(context.practiceFinale.hidden, false);
  assert.equal(context.practiceSummary.hidden, true);
  const finale = timers.get(context.practiceAdvanceTimer);
  assert.equal(finale.delay, 760);
  vm.runInContext("cancelPracticeTimers()", context);
  finale.fn();
  assert.equal(context.practiceSummary.hidden, true);
  assert.equal(context.practiceFinale.hidden, true);
  vm.runInContext("finishPracticeAdvance()", context);
  timers.get(context.practiceAdvanceTimer).fn();
  assert.equal(context.practiceFinale.hidden, true);
  assert.equal(context.practiceSummary.hidden, false);
  assert.deepEqual([...context.lastVibration], [210, 75, 135, 85, 360]);
});

test("Remind me later dismisses an open token popup before grading", () => {
  const { context } = makeHarness();
  context.practicePhase = "revealed";
  context.wordPopupBlocksCardAdvance = true;
  context.wordTranslationPopup.hidden = false;
  context.gradePopupDismissTap = true;
  context.event = { currentTarget: context.laterDropZone, preventDefault() { context.prevented = true; } };
  vm.runInContext("handlePracticeGradeAction(event)", context);
  assert.equal(context.attemptGrades[0], null);
  assert.equal(context.wordPopupBlocksCardAdvance, false);
  assert.equal(context.prevented, true);
  context.wordTranslationPopup.hidden = true;
  vm.runInContext("handlePracticeGradeAction(event)", context);
  assert.equal(context.attemptGrades[0], "incorrect");
});

test("summary counts grades and keeps every repeated missed attempt", () => {
  const { context } = makeHarness();
  context.practiceTarget = 4;
  context.attemptGrades = ["correct", "incorrect", null, "incorrect"];
  context.practiceDeck = [
    { japanese: "inu", hiragana: "いぬ", meanings: ["dog"] },
    { japanese: "neko", hiragana: "ねこ", meanings: ["cat"] },
    { japanese: "tori", hiragana: "とり", meanings: ["bird"] },
    { japanese: "inu", hiragana: "いぬ", meanings: ["dog"] },
  ];
  vm.runInContext("renderPracticeSummary()", context);
  assert.equal(context.summaryCorrect.textContent, "1 / 4 correct");
  assert.equal(context.summaryMissedList.childNodes.length, 2);
  const [first, second] = context.summaryMissedList.childNodes.map(item => item.childNodes[0]);
  assert.equal(first.childNodes[0].textContent, "neko");
  assert.equal(second.childNodes[0].textContent, "inu");
  assert.equal(first.getAttribute("aria-expanded"), "false");
  assert.equal(first.childNodes[1].getAttribute("aria-hidden"), "true");
  context.attemptGrades = ["correct"];
  context.practiceTarget = 1;
  vm.runInContext("renderPracticeSummary()", context);
  assert.equal(context.summaryMissedList.childNodes[0].textContent, "No failed cards.");
});

test("a perfect summary celebrates, clears confetti, and honors reduced motion", () => {
  const { context } = makeHarness();
  context.practiceTarget = 1;
  context.attemptGrades = ["correct"];
  vm.runInContext("Math.random = () => .01; renderPracticeSummary()", context);
  const bursts = context.practiceConfetti.childNodes;
  assert.equal(bursts.length, 9);
  assert.equal(new Set(bursts.map((burst) => `${burst.style.left},${burst.style.top}`)).size, bursts.length);
  assert.ok(bursts.every((burst, index) => burst.animation.timing.delay === index * 115));
  assert.ok(bursts.every((burst) => burst.childNodes.length === 17
    && burst.childNodes.every((piece) => piece.animation.frames.at(-1).opacity === 0)));
  assert.deepEqual([...context.lastVibration], [210, 75, 135, 85, 360]);
  assert.equal(context.summaryBackButton.childNodes[0].textContent, "🚄");
  assert.equal(context.summaryBackButton.childNodes[0].getAttribute("aria-hidden"), "true");

  vm.runInContext("cancelPracticeTimers()", context);
  assert.equal(context.practiceConfetti.childNodes.length, 0);
  context.window.matchMedia = () => ({ matches: true });
  vm.runInContext("renderPracticeSummary()", context);
  assert.equal(context.practiceConfetti.childNodes.length, 0);
  assert.ok(Array.isArray(context.lastVibration));

  context.attemptGrades = ["incorrect"];
  context.window.matchMedia = () => ({ matches: false });
  vm.runInContext("renderPracticeSummary()", context);
  assert.equal(context.practiceConfetti.childNodes.length, 0);
  assert.equal(context.lastVibration, 180);
});

test("direction histories stay separate and Japanese key edits migrate both buckets", () => {
  const { context, stored } = makeHarness();
  stored.set("japanese-cards.learning.v2", JSON.stringify({ version: 2, decks: {
    "deck:test": {
      japanese: { inu: { correct: 1, incorrect: 4 } },
      english: { inu: { correct: 3, incorrect: 4 } },
    },
  } }));
  vm.runInContext("practiceDeck[0].japanese = 'inu'", context);
  assert.equal(vm.runInContext("learningWeightFromStore(practiceDeck[0], loadLearningStore(), 'deck:test', 'japanese')", context), 4);
  assert.equal(vm.runInContext("learningWeightFromStore(practiceDeck[0], loadLearningStore(), 'deck:test', 'english')", context), 2);
  vm.runInContext("migrateLearningKey('inu', 'dog')", context);
  const result = JSON.parse(stored.get("japanese-cards.learning.v2"));
  assert.deepEqual(result.decks["deck:test"].japanese.dog, { correct: 1, incorrect: 4 });
  assert.deepEqual(result.decks["deck:test"].english.dog, { correct: 3, incorrect: 4 });
});

test("legacy unsplit learning is ignored and grade storage accepts prototype-like words safely", () => {
  const { context, stored } = makeHarness();
  vm.runInContext(functionSource("commitLearning"), context);
  stored.set("japanese-cards.learning.v2", JSON.stringify({ version: 1, decks: { "deck:test": { inu: { correct: 8, incorrect: 0 } } } }));
  assert.equal(vm.runInContext("Object.keys(loadLearningStore().decks).length", context), 0);
  context.practiceDeck = [{ japanese: "__proto__", meanings: ["prototype"] }];
  vm.runInContext("sessionDirection = 'english'; commitLearning(practiceDeck[0], 'incorrect')", context);
  const result = JSON.parse(stored.get("japanese-cards.learning.v2"));
  assert.deepEqual(result.decks["deck:test"].english.__proto__, { correct: 0, incorrect: 1 });
});

test("deck identities reuse exact-content aliases, explicit IDs, and language-specific defaults", async () => {
  const { context, stored } = makeHarness();
  const resolveDeckId = await vm.runInContext(`(async () => { async ${functionSource("resolveDeckId")} return resolveDeckId; })()`, context);
  context.deckIdentity.fingerprints["a".repeat(64)] = "custom:known";
  assert.equal(await resolveDeckId([], null), "custom:known");
  assert.equal(await resolveDeckId([], "portable:exported"), "portable:exported");
  context.fingerprintDeck = async () => "b".repeat(64);
  assert.equal(await resolveDeckId([], null), "custom:generated");
  context.deckSync = {};
  assert.equal(await resolveDeckId([], null), `legacy:${"b".repeat(64)}`);
  assert.equal(vm.runInContext("defaultDeckIdentityId('english/most-common-50.json')", context), "default:english/most-common-50.json");
  assert.equal(vm.runInContext("defaultDeckIdentityId('spanish/most-common-50-es.json')", context), "default:spanish/most-common-50-es.json");
  vm.runInContext("activeDeckId = 'legacy:stable'; persistActiveDeckIdentity(activeDeckId)", context);
  const identity = JSON.parse(stored.get("japanese-cards.deck-identity.v1"));
  assert.equal(identity.activeDeckId, "legacy:stable");
  stored.set("japanese-cards.deck-identity.v1", JSON.stringify(identity));
  assert.equal(vm.runInContext("loadDeckIdentity().activeDeckId", context), "legacy:stable");
});

test("an ID-free exact reimport waits for the current saved-deck fingerprint", async () => {
  const { context } = makeHarness();
  let releaseHash;
  context.fingerprintDeck = () => new Promise((resolve) => { releaseHash = resolve; });
  const helpers = await vm.runInContext(`(async () => { async ${functionSource("registerDeckFingerprint")} async ${functionSource("resolveDeckId")} return { registerDeckFingerprint, resolveDeckId }; })()`, context);
  const cards = [{ japanese: "inu", hiragana: "いぬ", meanings: ["dog"], examples: [] }];
  const registering = helpers.registerDeckFingerprint(cards, "custom:existing");
  const resolving = helpers.resolveDeckId(cards, null);
  context.fingerprintDeck = async () => "c".repeat(64);
  releaseHash("c".repeat(64));
  await registering;
  assert.equal(await resolving, "custom:existing");
});

test("a fingerprint finishing during setup reset cannot restore identity storage", async () => {
  const { context, stored } = makeHarness();
  let releaseHash;
  context.fingerprintDeck = () => new Promise(resolve => { releaseHash = resolve; });
  const register = await vm.runInContext(`(async () => { async ${functionSource("registerDeckFingerprint")} return registerDeckFingerprint; })()`, context);
  const pending = register([{ japanese: "neko", meanings: ["cat"] }], "custom:old");
  context.resetInProgress = true;
  releaseHash("a".repeat(64));
  await pending;
  assert.equal(stored.has("japanese-cards.deck-identity.v1"), false);
  assert.equal(Object.keys(context.deckIdentity.fingerprints).length, 0);
  assert.equal(context.pendingFingerprintRegistrations.size, 0);
});

test("feedback layout, miss action, summary, and responsive gesture affordances exist", () => {
  assert.match(app, /transitionend[\s\S]*finishFlip\(flipGeneration\)/);
  assert.match(app, /zone\.addEventListener\("click", handlePracticeGradeAction\)/);
  assert.match(app, /practicePhase = "summary"/);
  assert.match(html, /id="practice-summary"/);
  assert.ok(html.indexOf('id="flashcard"') < html.indexOf('class="session-progress"'));
  assert.ok(html.indexOf('id="correctly-guessed-button"') < html.indexOf('id="flashcard"'));
  assert.ok(html.indexOf('id="flashcard"') < html.indexOf('id="remember-later-button"'));
  assert.doesNotMatch(html, /practice-action-slot/);
  assert.match(styles, /\.session-progress \{[^\n]*flex: none;[^\n]*width: 100%/);
  assert.match(styles, /\.is-confirming-miss\.is-miss-exit \{ transform: translate3d\(-115%, var\(--miss-y/);
  assert.match(styles, /\.practice-drop-zone \{[^\n]*justify-content: center/);
  assert.match(styles, /\.summary-missed-list \{[^\n]*text-align: center/);
  assert.match(styles, /\.summary-missed-list li \{[^\n]*text-align: center/);
  assert.match(styles, /\.summary-translation\[aria-hidden="true"\] \{ filter: blur\(/);
  assert.doesNotMatch(app, /summaryDetail|incorrect · .* skipped/);
  assert.doesNotMatch(html, /summary-detail|practice-credit/);
  assert.match(html, /<h2 id="summary-missed-title">Failed cards<\/h2>/);
  assert.doesNotMatch(html, /Tap a word to show or hide its translation/);
  assert.match(html, /<p class="subtle-text">Romaji meanings use <a href="https:\/\/www\.edrdg\.org\//);
  assert.match(language, /"Failed cards": "Tarjetas falladas"/);
  assert.match(language, /"No failed cards\.": "No hay tarjetas falladas\."/);
  assert.doesNotMatch(language, /incorrect · .* skipped/);
  assert.match(styles, /miss-pulse 360ms/);
  assert.match(app, /flashcard\.classList\.add\("is-render-reset"\)/);
  assert.match(app, /flashcard\.classList\.remove\("is-render-reset"\);\s*void flashcardInner\.offsetWidth;\s*flashcard\.classList\.add\("is-flipped"\)/);
  assert.match(styles, /\.flashcard\.is-render-reset \.flashcard-inner \{ transition: none; \}/);
  assert.match(styles, /touch-action:\s*none/);
  assert.match(styles, /\.flashcard\.is-correct-exit/);
  assert.match(styles, /\.flashcard:disabled:not\(\.is-confirming-miss\) \{ opacity: 1; \}/);
  assert.doesNotMatch(styles, /\.flashcard\.is-swipe-exit-left, \.flashcard\.is-swipe-exit-right \{ opacity:/);
  assert.doesNotMatch(styles, /@keyframes swipe-enter-from-(left|right) \{ from \{ opacity:/);
});
