const STORAGE_KEY = "japanese-cards.deck.v1";
const LEGACY_STORAGE_KEY = "japanese-cards.dictionary.v1";
const CONTEXT_ANNOTATION_MIGRATION_KEY = "japanese-cards.context-annotation-migration.v1";
const DECK_IDENTITY_KEY = "japanese-cards.deck-identity.v1";
const DECK_WRITE_KEY = "japanese-cards.deck-write.v1";
const LEARNING_KEY = "japanese-cards.learning.v2";
const { parseImportedDeck, prepareDefaultDeck, serializeDeck, normalizeWordMeanings, romajiToHiragana, searchDeckCards, shouldSkipHiraganaOnTab, shouldAutoConvertHiragana, createPracticeDeck, createMeaningPracticeRun, getSessionProgressState, nextReviewIndex, removeCardAt, updateCardAt } = window.JapaneseCardsCore;
const { findWordMeanings } = window.JapaneseWordFormLookup;
document.documentElement.classList.toggle("native-app", Boolean(window.Capacitor?.isNativePlatform?.()));

const screens = {
  home: document.querySelector("#home-screen"),
  practice: document.querySelector("#practice-screen"),
  deck: document.querySelector("#deck-screen"),
  defaults: document.querySelector("#default-decks-screen"),
  defaultConfirm: document.querySelector("#default-deck-confirm-screen"),
  add: document.querySelector("#add-screen"),
  clear: document.querySelector("#clear-screen"),
  settings: document.querySelector("#settings-screen"),
  about: document.querySelector("#about-screen"),
  legal: document.querySelector("#legal-screen"),
  export: document.querySelector("#export-screen"),
};

const startButton = document.querySelector("#start-button");
const originLanguage = document.querySelector("#origin-language");
const deckCount = document.querySelector("#deck-count");
const deckListCount = document.querySelector("#deck-list-count");
const wordList = document.querySelector("#word-list");
const cardForm = document.querySelector("#card-form");
const japaneseInput = document.querySelector("#japanese-word");
const hiraganaInput = document.querySelector("#hiragana-word");
const englishMeanings = document.querySelector("#english-meanings");
const formTitle = document.querySelector("#form-title");
const formSubmitButton = cardForm.querySelector("[type='submit']");
const cancelEditButton = document.querySelector("#cancel-edit-button");
const backToLearningButton = document.querySelector("#back-to-learning-button");
const addFeedback = document.querySelector("#add-feedback");
const enterHint = document.querySelector("#enter-hint");
const overwriteDialog = document.querySelector("#overwrite-dialog");
const driveTrashDialog = document.querySelector("#drive-trash-dialog");
const practiceExitDialog = document.querySelector("#practice-exit-dialog");
const resetSetupDialog = document.querySelector("#reset-setup-dialog");
const replaceDeckDialog = document.querySelector("#replace-deck-dialog");
const legalDocument = document.querySelector("#legal-document");
const legalBackButton = document.querySelector("#legal-back-button");
let pendingOverwrite = null;
let pendingConfirmation = null;
let legalDocumentTrigger = null;

function normalizeDeckWord(value) {
  return String(value).trim().toLowerCase();
}

async function confirmAction(dialog, action) {
  if (pendingConfirmation) return false;
  dialog.returnValue = "cancel";
  dialog.showModal();
  pendingConfirmation = dialog;
  return new Promise(resolve => {
    dialog.addEventListener("close", () => {
      pendingConfirmation = null;
      resolve(dialog.returnValue === action);
    }, { once: true });
  });
}

function requestCardOverwrite(japanese, save) {
  if (overwriteDialog.open) return;
  const index = cards.findIndex((card) => normalizeDeckWord(card.japanese) === normalizeDeckWord(japanese));
  if (index === -1) { save(-1); return; }
  document.querySelector("#overwrite-word").textContent = cards[index].japanese;
  overwriteDialog.returnValue = "cancel";
  pendingOverwrite = () => save(index);
  overwriteDialog.showModal();
}

overwriteDialog.addEventListener("close", () => {
  const save = pendingOverwrite;
  pendingOverwrite = null;
  if (overwriteDialog.returnValue === "overwrite") save?.();
});

function renderDeckSearchWord(element, text, ranges) {
  element.replaceChildren();
  let cursor = 0;
  for (const [start, end] of ranges) {
    if (start > cursor) element.append(document.createTextNode(text.slice(cursor, start)));
    const mark = document.createElement("mark");
    mark.className = "deck-search-match";
    mark.textContent = text.slice(start, end);
    element.append(mark);
    cursor = end;
  }
  if (cursor < text.length) element.append(document.createTextNode(text.slice(cursor)));
}

function filterDeckList(value) {
  const query = normalizeDeckWord(value);
  const results = searchDeckCards(cards, value);
  const resultByIndex = new Map(results.map((result) => [result.index, result]));
  const rows = [...wordList.querySelectorAll(".word-row[data-card-index]")];
  const rowByIndex = new Map(rows.map((row) => [Number(row.dataset.cardIndex), row]));
  for (const row of rows) {
    const index = Number(row.dataset.cardIndex);
    const result = resultByIndex.get(index);
    row.hidden = !result;
    const strong = row.querySelector(".japanese-word-display strong");
    if (strong) renderDeckSearchWord(strong, cards[index].japanese, result?.ranges || []);
  }
  for (const result of results) {
    const row = rowByIndex.get(result.index);
    if (row) wordList.insertBefore(row, wordList.querySelector(".deck-search-empty"));
  }
  rows.filter((row) => !resultByIndex.has(Number(row.dataset.cardIndex)))
    .sort((left, right) => Number(left.dataset.cardIndex) - Number(right.dataset.cardIndex))
    .forEach((row) => wordList.insertBefore(row, wordList.querySelector(".deck-search-empty")));
  const count = results.length;
  deckListCount.textContent = query ? `${count} / ${cards.length}` : (count === 1 ? "1 word" : `${count} words`);
  wordList.querySelector(".deck-search-empty").hidden = results.length > 0;
}

function renderAddDeckMatches() {
  const suggestions = document.querySelector("#add-spelling-suggestions");
  suggestions.hidden = true;
  suggestions.replaceChildren();
  const list = document.querySelector("#add-deck-matches");
  list.replaceChildren();
  const results = searchDeckCards(cards, japaneseInput.value);
  results.forEach((result) => {
    const card = cards[result.index];
    const row = document.createElement("article");
    row.className = "word-details add-deck-match";
    const word = document.createElement("strong");
    renderDeckSearchWord(word, card.japanese, result.ranges);
    const meaning = document.createElement("p");
    meaning.textContent = card.meanings.join(" · ");
    row.append(word, meaning);
    list.append(row);
  });
  document.querySelector("#add-deck-empty").hidden = list.childElementCount > 0;
  document.querySelector("#add-deck-search").hidden = editingCardIndex !== null;
}
const flashcard = document.querySelector("#flashcard");
const flashcardFrame = flashcard.parentElement;
const flashcardInner = flashcard.querySelector(".flashcard-inner");
const flashcardScrollAreas = flashcard.querySelectorAll(".flashcard-scroll");
const flashcardScrollbar = document.querySelector("#flashcard-scrollbar");
const wordTranslationPopup = document.querySelector("#word-translation-popup");
const promptWord = document.querySelector("#prompt-word");
const backPromptWord = document.querySelector("#back-prompt-word");
const answerWord = document.querySelector("#answer-word");
const revealHint = document.querySelector("#reveal-hint");
const flashcardFront = document.querySelector("#flashcard-front");
const flashcardBack = document.querySelector("#flashcard-back");
const practiceContent = document.querySelector(".practice-content");
const practiceCardStage = document.querySelector("#practice-card-stage");
const correctDropZone = document.querySelector("#correctly-guessed-button");
const laterDropZone = document.querySelector("#remember-later-button");
const practiceFinale = document.querySelector("#practice-finale");
const practiceSummary = document.querySelector("#practice-summary");
const practiceConfetti = document.querySelector("#practice-confetti");
const summaryBackButton = document.querySelector("#summary-back-button");
const summaryCorrect = document.querySelector("#summary-correct");
const summaryMissedList = document.querySelector("#summary-missed-list");
const practiceAnnouncement = document.querySelector("#practice-announcement");
const swipeRevealHint = document.querySelector("#swipe-reveal-hint");
const sessionOptions = document.querySelectorAll("[data-session-size]");
const progressTrack = document.querySelector("#progress-track");
const progressFill = document.querySelector("#progress-fill");
const progressReviewFill = document.querySelector("#progress-review-fill");
const progressPoints = document.querySelector("#progress-points");
const cardsRemaining = document.querySelector("#cards-remaining");
const deckTools = document.querySelector("#deck-tools");
const deckToolsButton = document.querySelector("#deck-tools-button");
const addButton = document.querySelector("#add-button");
const defaultDeckList = document.querySelector("#default-deck-list");
const defaultDecksCount = document.querySelector("#default-decks-count");
const defaultDecksStatus = document.querySelector("#default-decks-status");
const defaultDeckConfirmTitle = document.querySelector("#default-deck-confirm-title");
const defaultDeckConfirmDescription = document.querySelector("#default-deck-confirm-description");
const defaultDeckConfirmWarning = document.querySelector("#default-deck-confirm-warning");
const defaultDeckConfirmStatus = document.querySelector("#default-deck-confirm-status");
const cancelDefaultDeckLoadButton = document.querySelector("#cancel-default-deck-load");
const confirmDefaultDeckLoadButton = document.querySelector("#confirm-default-deck-load");
const importFile = document.querySelector("#import-file");
let storageWarning = "";
let editingCardIndex = null;
let editingDeckScrollTop = 0;
let lastDeckScrollTop = 0;
let editingPageScrollTop = 0;
let formReturnScreen = "home";
let deckFeatureReturnScreen = "home";
let hiraganaManuallyEdited = false;
let addFeedbackTimeout = null;
let pendingDefaultDeck = null;
let pendingDefaultDeckTrigger = null;
let defaultDeckLoadInProgress = false;
let fingerprintRegistrationSequence = 0;
const fingerprintRegistrationByContent = Object.create(null);
const pendingFingerprintRegistrations = new Map();
let resetInProgress = false;
let deckSync = null;
let observedDeckStorage = null;
let driveDeckListRequest = 0;
let driveDeckLoadInProgress = false;

let cards = loadCards();
let deckIdentity = loadDeckIdentity();
const interruptedDeckId = recoverDeckWrite();
let activeDeckId = interruptedDeckId || deckIdentity.activeDeckId || makeDeckId("custom");
if (persistActiveDeckIdentity(activeDeckId) && interruptedDeckId) clearDeckWrite();
if (cards.length) void registerDeckFingerprint(cards, activeDeckId);
let practiceDeck = [];
let englishPracticeRun = null;
let practiceTarget = 0;
let practiceIndex = 0;
let reviewIndex = null;
let shownPracticeIndices = new Set();
let shownPracticeCards = new Map();
let answerRevealed = false;
let practicePhase = "guessing";
let attemptGrades = [];
let sessionDeckId = null;
let sessionDirection = "japanese";
let practiceAdvanceTimer = null;
let practiceMenuFade = null;
const browserScreens = [];
const browserScreenSession = Math.random().toString(36).slice(2);
let browserScreenIndex = 0;
let restoringBrowserScreen = false;
let practiceAdvanceAfterExitDialog = null;
let flipUnlockTimer = null;
let flipGeneration = 0;
let practiceAdvanceGeneration = 0;
let gradePopupDismissTap = false;
let summaryTouch = null;
let selectedSessionSize = 5;
let advancingPractice = false;
let keyboardNavigation = false;
let flashcardDrag = null;
let suppressFlashcardClick = false;
let suppressFlashcardClickTimeout = null;
let deniedSwipeFeedbackTimeout = null;
let romajiLookup = null;
let romajiLookupPromise = null;
let spanishRomajiLookupPromise = null;
let activeRomajiToken = null;
let activePopupMode = null;
let activePopupPointer = null;
let wordPopupBlocksCardAdvance = false;
let lastPointerType = "mouse";

const exampleService = window.JapaneseExampleSuggestions.createService({
  async loadEntryIndex() {
    const response = await fetch("decks/word-entry-index.json", {cache: "no-cache"});
    if (!response.ok) throw new Error(`Word entry request failed (${response.status}).`);
    return response.json();
  },
  async loadEntryLetter(file) {
    if (!/^word-entry-extra\/[a-z]\.json$/.test(file)) throw new Error("Invalid word entry index path.");
    const response = await fetch(`decks/${file}`);
    if (!response.ok) throw new Error(`Word entry request failed (${response.status}).`);
    return response.json();
  },
  async loadCorpus() {
    const response = await fetch("decks/example-suggestions.json", {cache: "no-cache"});
    if (!response.ok) throw new Error(`Example request failed (${response.status}).`);
    return response.json();
  },
  async loadPart(part) {
    if (!/^example-suggestions\/part-\d+\.json$/.test(part.file)) throw new Error("Invalid example part path.");
    const response = await fetch(`decks/${part.file}?v=${part.sha256}`);
    if (!response.ok) throw new Error(`Example request failed (${response.status}).`);
    return response.json();
  },
  async loadSpanishPart(part) {
    if (!/^example-suggestions-es\/part-\d+\.json\.gz$/.test(part.file)) throw new Error("Invalid Spanish example part path.");
    return fetchBundledCompressedJson(`decks/${part.file}`, part.sha256);
  },
  loadLookup: getRomajiLookup,
  findWordMeanings,
  normalizeWordMeanings,
});
const exampleControllers = new WeakMap();
const activeExampleGroups = new WeakMap();
const exampleGroupSelector = ".meaning-entry-group, .deck-entry-meaning-group";
let exampleStatusId = 0;
let refreshAddEntrySuggestions;

function hasMatchingDeckWord(value) {
  return searchDeckCards(cards, value).length > 0;
}

function renderSuggestionChoices(panel, headingText, items, choose) {
  panel.replaceChildren();
  panel.hidden = items.length === 0;
  if (!items.length) return;
  const heading = document.createElement("h3");
  heading.textContent = headingText;
  const list = document.createElement("ul");
  for (const item of items) {
    const row = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "spelling-suggestion";
    const word = document.createElement("strong");
    word.textContent = item.japanese;
    const meaning = document.createElement("span");
    meaning.textContent = item.meaning;
    button.append(word, meaning);
    button.addEventListener("click", () => choose(item));
    row.append(button);
    list.append(row);
  }
  panel.append(heading, list);
}

function renderSpellingSuggestions(host, items = [], choose) {
  const inline = host === wordList;
  const panel = inline ? wordList.querySelector(".deck-search-alternatives") : document.querySelector("#add-spelling-suggestions");
  const empty = inline ? wordList.querySelector(".deck-search-empty") : document.querySelector("#add-deck-empty");
  if (!panel || !empty) return;
  const value = inline ? wordList.querySelector(".deck-entry-japanese")?.value || "" : japaneseInput.value;
  empty.hidden = items.length > 0 || hasMatchingDeckWord(value);
  renderSuggestionChoices(panel, "Did you mean…?", items, choose);
}

function setupEntrySuggestions(word, reading, host) {
  const inline = host === wordList;
  const panel = document.createElement("section");
  panel.className = "spelling-suggestions grammar-suggestions";
  panel.hidden = true;
  panel.setAttribute("aria-label", "Word suggestions");
  panel.setAttribute("aria-live", "polite");
  word.after(panel);
  let revision = 0;
  let applying = false;
  function clear() {
    revision++;
    panel.hidden = true;
    panel.replaceChildren();
  }
  async function refresh() {
    if (applying) return;
    clear();
    const japanese = word.value.trim();
    if (!japanese) return;
    const language = document.documentElement.lang === "es" ? "es" : "en";
    const request = revision;
    const isCurrent = () => revision === request && word.isConnected && word.value.trim() === japanese
      && !(inline ? screens.deck : screens.add).hidden;
    let items;
    try { items = await exampleService.entryOptions({japanese, language}); }
    catch { return; }
    if (!isCurrent() || !items.length) return;
    const heading = items[0].grammar && !items[0].correction && !items[0].completion ? "Grammar meanings" : "Did you mean…?";
    renderSuggestionChoices(panel, heading, items, item => {
      if (!isCurrent()) return;
      const groups = [...host.querySelectorAll(exampleGroupSelector)];
      const group = groups.find(candidate => !candidate.querySelector(".meaning-translation").value.trim()) || groups[0];
      if (!group) return;
      const meaning = group.querySelector(".meaning-translation");
      const hasExample = [...group.querySelectorAll("input")].some(field => field !== meaning && field.value.trim());
      clear();
      if ((!item.grammar || item.correction || item.completion) && word.value !== item.japanese) {
        applying = true;
        if (!inline) hiraganaManuallyEdited = false;
        reading.dataset.manuallyEdited = "false";
        word.value = item.japanese;
        word.dispatchEvent(new Event("input", {bubbles: true}));
        applying = false;
      }
      const manuallyEdited = inline ? reading.dataset.manuallyEdited === "true" : hiraganaManuallyEdited;
      if (!manuallyEdited || !reading.value.trim()) {
        reading.value = item.hiragana || compactHiragana(romajiToHiragana(item.japanese.replace(/\bwa\b/g, "は")));
      }
      if (!meaning.value.trim() || (!item.correction && !hasExample && (inline || editingCardIndex === null))) {
        meaning.value = item.meaning;
      }
      refreshExampleFields(host);
      activeExampleGroups.set(host, group);
      void exampleControllers.get(group)?.focus();
    });
  }
  word.addEventListener("input", refresh);
  if (!inline) host.addEventListener("reset", clear);
  return refresh;
}

function setupExampleFields(group, row = null, savedExample = null) {
  const host = row ? wordList : cardForm;
  const prefix = row ? "deck-entry" : "meaning";
  const wrapper = group.querySelector(`.${prefix}-example-fields`);
  const fields = ["romaji", "hiragana", "english"].map(key => group.querySelector(`.${prefix}-example-${key}`));
  let romajiControl = fields[0].parentNode?.classList.contains("example-romaji-control") ? fields[0].parentNode : null;
  let navigation = group.querySelector(".example-navigation");
  let englishControl = fields[2].parentNode?.classList.contains("example-english-control") ? fields[2].parentNode : null;
  if (!romajiControl) {
    romajiControl = document.createElement("div");
    romajiControl.className = "example-romaji-control";
    fields[0].before(romajiControl);
    romajiControl.append(fields[0]);
  }
  if (!englishControl) {
    englishControl = document.createElement("div");
    englishControl.className = "example-english-control";
    fields[2].before(englishControl);
    englishControl.append(fields[2]);
  }
  let previousButton = group.querySelector(".example-previous-button");
  let nextButton = group.querySelector(".example-next-button");
  let counter = group.querySelector(".example-counter");
  if (!navigation) {
    navigation = document.createElement("div");
    navigation.className = "example-navigation";
    counter = document.createElement("span");
    counter.className = "example-counter";
    counter.setAttribute("aria-live", "polite");
    counter.textContent = "0/0";
    const buttons = document.createElement("div");
    buttons.className = "example-navigation-buttons";
    previousButton = document.createElement("button");
    previousButton.type = "button";
    previousButton.className = "example-previous-button";
    previousButton.setAttribute("aria-label", "Previous example");
    previousButton.title = "Previous example";
    const previousIcon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    previousIcon.setAttribute("viewBox", "0 0 24 24");
    previousIcon.setAttribute("width", "18");
    previousIcon.setAttribute("height", "18");
    previousIcon.setAttribute("aria-hidden", "true");
    previousIcon.setAttribute("focusable", "false");
    const previousPath = document.createElementNS("http://www.w3.org/2000/svg", "path");
    previousPath.setAttribute("d", "M19 12H5 M12 19l-7-7 7-7");
    previousPath.setAttribute("fill", "none");
    previousPath.setAttribute("stroke", "currentColor");
    previousPath.setAttribute("stroke-width", "2");
    previousPath.setAttribute("stroke-linecap", "round");
    previousPath.setAttribute("stroke-linejoin", "round");
    previousIcon.append(previousPath);
    previousButton.append(previousIcon);
    nextButton = document.createElement("button");
    nextButton.type = "button";
    nextButton.className = "example-next-button";
    nextButton.setAttribute("aria-label", "Next example");
    nextButton.title = "Next example";
    const nextIcon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    nextIcon.setAttribute("viewBox", "0 0 24 24");
    nextIcon.setAttribute("width", "18");
    nextIcon.setAttribute("height", "18");
    nextIcon.setAttribute("aria-hidden", "true");
    nextIcon.setAttribute("focusable", "false");
    const nextPath = document.createElementNS("http://www.w3.org/2000/svg", "path");
    nextPath.setAttribute("d", "M5 12h14 M12 5l7 7-7 7");
    nextPath.setAttribute("fill", "none");
    nextPath.setAttribute("stroke", "currentColor");
    nextPath.setAttribute("stroke-width", "2");
    nextPath.setAttribute("stroke-linecap", "round");
    nextPath.setAttribute("stroke-linejoin", "round");
    nextIcon.append(nextPath);
    nextButton.append(nextIcon);
    buttons.append(previousButton, nextButton);
    navigation.append(counter, buttons);
    romajiControl.append(navigation);
  }
  let controller;
  const navigate = direction => {
    activeExampleGroups.set(host, group);
    renderSpellingSuggestions(host);
    void (direction < 0 ? controller.previous() : controller.next());
  };
  previousButton.addEventListener("click", () => navigate(-1));
  nextButton.addEventListener("click", () => navigate(1));
  const status = document.createElement("p");
  status.className = "example-status";
  status.id = `example-status-${++exampleStatusId}`;
  status.hidden = true;
  status.setAttribute("role", "status");
  status.setAttribute("aria-live", "polite");
  wrapper.before(status);
  fields.forEach(field => field.setAttribute("aria-describedby", status.id));
  const context = () => ({
    japanese: (row ? row.querySelector(".deck-entry-japanese") : japaneseInput).value.trim(),
    hiragana: (row ? row.querySelector(".deck-entry-hiragana") : hiraganaInput).value.trim(),
    meaning: group.querySelector(".meaning-translation").value.trim(),
    language: document.documentElement.lang === "es" ? "es" : "en",
  });
  const isActive = () => group.isConnected && !(row ? screens.deck : screens.add).hidden;
  controller = window.JapaneseExampleSuggestions.createController({
    fields, getContext: context, suggest: (value, excluded) => exampleService.suggest(value, excluded),
    allSuggestions: exampleService.allSuggestions ? value => exampleService.allSuggestions(value) : undefined,
    findAlternatives: value => exampleService.alternatives(value),
    setNavigationState: ({disabled, busy, position, total}) => {
      previousButton.disabled = disabled;
      nextButton.disabled = disabled;
      previousButton.setAttribute("aria-busy", String(busy));
      nextButton.setAttribute("aria-busy", String(busy));
      counter.textContent = `${position}/${total}`;
    },
    canOfferAlternatives: () => {
      if (activeExampleGroups.get(host) !== group || (!row && editingCardIndex !== null)) return false;
      const {japanese} = context();
      const key = window.JapaneseExampleSearch.affixKey(japanese);
      // Bound forms only offer explicitly recorded grammar corrections.
      return key.startsWith("-") || key.endsWith("-") || !hasMatchingDeckWord(japanese);
    },
    onAlternatives: items => renderSpellingSuggestions(host, items, item => {
      const word = row ? row.querySelector(".deck-entry-japanese") : japaneseInput;
      const reading = row ? row.querySelector(".deck-entry-hiragana") : hiraganaInput;
      if (!row) hiraganaManuallyEdited = false;
      word.value = item.japanese;
      word.dispatchEvent(new Event("input", {bubbles: true}));
      reading.value = item.hiragana || compactHiragana(romajiToHiragana(item.japanese));
      reading.dataset.manuallyEdited = "false";
      refreshExampleFields(host);
      fields[0].focus();
    }),
    isActive,
    setStatus(message, state) {
      const locked = fields[0].disabled;
      wrapper.classList.toggle("example-fields-locked", locked);
      wrapper.setAttribute("aria-disabled", String(locked));
      wrapper.tabIndex = locked ? 0 : -1;
      status.textContent = message;
      status.hidden = !message;
      status.classList.remove("is-warning");
      if (state === "warning") {
        void status.offsetWidth;
        status.classList.add("is-warning");
      }
    },
  });
  fields[0].addEventListener("focus", () => {
    activeExampleGroups.set(host, group);
    renderSpellingSuggestions(host);
    void controller.focus();
  });
  // Disabled inputs do not dispatch pointer events: their wrapper receives taps.
  wrapper.addEventListener("click", controller.warn);
  wrapper.addEventListener("focus", controller.warn);
  wrapper.addEventListener("keydown", event => {
    if (event.target === wrapper && fields[0].disabled && (event.key === "Enter" || event.key === " ")) {
      event.preventDefault(); controller.warn();
    }
  });
  exampleControllers.set(group, controller);
  setupExampleWordLookup(fields[0], group, isActive, () => controller.currentAnnotatedExample() || (
    savedExample?.romaji === fields[0].value && savedExample?.english === fields[2].value
      && (savedExample.hiragana || romajiToHiragana(savedExample.romaji)) === fields[1].value ? savedExample : null
  ));
  controller.refresh();
}

function refreshExampleFields(host) {
  host.querySelectorAll(exampleGroupSelector).forEach(group => exampleControllers.get(group)?.refresh());
}

function clearCardDependentFields(row = null) {
  const host = row ? wordList : cardForm;
  activeExampleGroups.delete(host);
  if (row) {
    const hiragana = row.querySelector(".deck-entry-hiragana");
    hiragana.value = "";
    hiragana.dataset.manuallyEdited = "false";
    const group = createDeckMeaningInput();
    row.querySelector(".deck-entry-meanings").replaceChildren(group);
    setupExampleFields(group, row);
  } else {
    hiraganaInput.value = "";
    hiraganaInput.dataset.manuallyEdited = "false";
    hiraganaManuallyEdited = false;
    resetMeaningInputs();
    window.clearTimeout(addFeedbackTimeout);
    addFeedbackTimeout = null;
    addFeedback.hidden = true;
    addFeedback.textContent = "";
    addFeedback.classList.remove("is-visible");
  }
  renderSpellingSuggestions(host);
}

async function prepareExampleAnnotations(groups, japanese, examples) {
  const language = document.documentElement.lang === "es" ? "es" : "en";
  return Promise.all(examples.map((example, index) => exampleService.analyze(example, {
    japanese, meaning: groups[index].querySelector(".meaning-translation").value.trim(), language,
  })));
}

async function waitForExampleSuggestions(host) {
  await Promise.all([...host.querySelectorAll(exampleGroupSelector)].map(group => exampleControllers.get(group)?.wait()));
}

function exampleFormSignature(host) {
  return JSON.stringify([...host.querySelectorAll("input")].map(input => input.value));
}

function hideWordTranslationPopup() {
  activeRomajiToken = null;
  activePopupMode = null;
  activePopupPointer = null;
  wordTranslationPopup.hidden = true;
  wordTranslationPopup.classList.remove("is-below");
  wordTranslationPopup.textContent = "";
}

async function fetchBundledCompressedJson(compressed, version, options) {
  // Android's asset packager expands .gz files and strips the suffix.
  const plain = compressed.slice(0, -3);
  const variants = window.Capacitor?.isNativePlatform?.() ? [plain, compressed] : [compressed, plain];
  let failure;
  for (const file of variants) {
    try {
      const response = await fetch(`${file}?v=${version}`, options);
      if (!response.ok) throw new Error(`Dictionary request failed (${response.status}).`);
      if (file === plain) return await response.json();
      const bytes = await response.arrayBuffer();
      const header = new Uint8Array(bytes, 0, Math.min(2, bytes.byteLength));
      if (header[0] !== 0x1f || header[1] !== 0x8b) return await new Response(bytes).json();
      const json = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
      return await new Response(json).json();
    } catch (error) {
      failure = error;
    }
  }
  throw failure;
}

async function getRomajiLookup(language = "en") {
  const spanish = language === "es";
  if (!spanish && romajiLookup) return romajiLookup;
  const cached = spanish ? spanishRomajiLookupPromise : romajiLookupPromise;
  if (cached) return cached;
  const request = (async () => {
    try {
      const deckPath = spanish ? "decks/romaji-spanish-jmdict-2026-11-02" : "decks/romaji-english-jmdict-2026-11-02";
      const payload = await fetchBundledCompressedJson(`${deckPath}.json.gz`, 6, {cache: "no-cache"});
      if (payload.format !== 5) throw new Error("The lookup deck needs a refresh.");
      if (!spanish) romajiLookup = payload;
      return payload;
    } catch (error) {
      console.warn("Romaji word lookup is unavailable.", error);
      if (spanish) spanishRomajiLookupPromise = null;
      else romajiLookupPromise = null;
      return null;
    }
  })();
  if (spanish) spanishRomajiLookupPromise = request;
  else romajiLookupPromise = request;
  return request;
}

function positionWordTranslationPopup(x, y) {
  const below = activePopupMode === "editor";
  wordTranslationPopup.classList.toggle("is-below", below);
  wordTranslationPopup.style.maxHeight = "";
  const bounds = wordTranslationPopup.getBoundingClientRect();
  const viewport = window.visualViewport;
  const viewportBottom = viewport ? viewport.offsetTop + viewport.height : window.innerHeight;
  if (below && y + bounds.height + 16 > viewportBottom) {
    activeRomajiToken.scrollIntoView({block: "center", inline: "nearest", behavior: "instant"});
    y = activeRomajiToken.getBoundingClientRect().bottom;
  }
  const left = Math.max(bounds.width / 2 + 8, Math.min(window.innerWidth - bounds.width / 2 - 8, x));
  const top = below ? y + 8 : Math.max(bounds.height + 8, y - 10);
  if (below) {
    const bottom = viewport ? viewport.offsetTop + viewport.height : window.innerHeight;
    wordTranslationPopup.style.maxHeight = `${Math.max(0, bottom - top - 8)}px`;
  }
  wordTranslationPopup.style.left = `${left}px`;
  wordTranslationPopup.style.top = `${top}px`;
}

function renderWordTranslation(meanings) {
  wordTranslationPopup.replaceChildren(...meanings.map((meaning) => {
    const line = document.createElement("div");
    line.className = "word-translation-line";
    line.textContent = meaning;
    return line;
  }));
  wordTranslationPopup.hidden = false;
}

function romajiWordAtPoint(field, clientX) {
  const style = window.getComputedStyle(field);
  const canvas = document.createElement("canvas").getContext("2d");
  if (!canvas) return null;
  canvas.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  if (style.letterSpacing !== "normal") canvas.letterSpacing = style.letterSpacing;
  const x = clientX - field.getBoundingClientRect().left - field.clientLeft - parseFloat(style.paddingLeft) + field.scrollLeft;
  let index = 0;
  let previous = null;
  for (const word of field.value.matchAll(/[A-Za-z]+(?:['’][A-Za-z]+)*/g)) {
    const end = word.index + word[0].length;
    const left = canvas.measureText(field.value.slice(0, word.index)).width;
    if (x < left) return null;
    if (x < canvas.measureText(field.value.slice(0, end)).width) {
      const previousKey = previous && /^\s+$/.test(field.value.slice(previous.index + previous[0].length, word.index))
        ? previous[0] : "";
      const prefix = field.value.slice(0, word.index).match(/(?:[A-Za-z]+(?:['’][A-Za-z]+)*[·・･])+$/)?.[0] || "";
      const suffix = field.value.slice(end).match(/^(?:[·・･][A-Za-z]+(?:['’][A-Za-z]+)*)+/)?.[0] || "";
      const compound = prefix || suffix ? (prefix + word[0] + suffix).toLowerCase().replace(/’/g, "'").replace(/[·・･]/g, "") : "";
      return {word: word[0], index, previousKey, compound};
    }
    previous = word;
    index++;
  }
  return null;
}

function setupExampleWordLookup(field, group, isActive, getAnnotatedExample) {
  let press = null;
  function stop() {
    if (press) window.clearTimeout(press.timer);
    press = null;
  }
  function dismiss() {
    stop();
    if (activePopupMode === "editor" && activeRomajiToken === field) hideWordTranslationPopup();
  }
  async function show(gesture) {
    if (press !== gesture || gesture.shown || !isActive() || field.value !== gesture.value) return;
    gesture.shown = true;
    activeRomajiToken = field;
    activePopupMode = "editor";
    activePopupPointer = gesture;
    const {word, previousKey, index, compound} = gesture.targetWord;
    const annotated = normalizeWordMeanings(getAnnotatedExample()?.wordMeanings, gesture.value)?.[index]?.meaning;
    const language = document.documentElement.lang === "es" ? "es" : "en";
    let meanings = annotated ? [annotated] : [];
    if (!annotated) {
      const lookup = await getRomajiLookup(language);
      const key = compound && lookup?.lookup?.[compound] ? compound : word;
      meanings = findWordMeanings(key, lookup, previousKey);
    }
    if (activePopupPointer !== gesture || !isActive() || field.value !== gesture.value) return;
    renderWordTranslation(meanings.length ? meanings : ["No meaning found for this word."]);
    positionWordTranslationPopup(gesture.x, field.getBoundingClientRect().bottom);
  }
  field.addEventListener("pointerdown", event => {
    stop();
    if (!event.isPrimary || event.button !== 0 || field.disabled || !field.value.trim()) return;
    const targetWord = romajiWordAtPoint(field, event.clientX);
    if (!targetWord) return;
    const gesture = {targetWord, value: field.value, x: event.clientX, y: event.clientY,
      pointerId: event.pointerId, pointerType: event.pointerType, shown: false};
    press = gesture;
    gesture.timer = window.setTimeout(() => { void show(gesture); }, 425);
  });
  field.addEventListener("pointermove", event => {
    if (event.pointerId === press?.pointerId && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 10) stop();
  });
  for (const type of ["pointerup", "pointercancel", "pointerleave"]) {
    field.addEventListener(type, event => { if (event.pointerId === press?.pointerId) stop(); });
  }
  field.addEventListener("contextmenu", () => {
    if (press && press.pointerType !== "mouse") void show(press);
  });
  group.addEventListener("input", dismiss);
  field.addEventListener("keydown", event => {
    if (event.key === "Escape" && activePopupMode === "editor" && activeRomajiToken === field) {
      event.preventDefault();
      dismiss();
    }
  });
}

async function showWordTranslation(token, mode, x, y) {
  const key = token.textContent.trim().toLowerCase().replace(/[’]/g, "'");
  const previousToken = token.previousElementSibling;
  const separator = token.previousSibling;
  const previousKey = previousToken?.classList.contains("romaji-token") && separator?.nodeType === Node.TEXT_NODE
    && /^\s+$/.test(separator.textContent) ? previousToken.textContent : "";
  activeRomajiToken = token;
  activePopupMode = mode;
  activePopupPointer = { x, y };
  let meanings;
  if (token.dataset.contextMeaning) {
    meanings = [token.dataset.contextMeaning];
  } else {
    const language = document.documentElement.lang === "es" ? "es" : "en";
    const lookup = await getRomajiLookup(language);
    if (activeRomajiToken !== token) return;
    meanings = findWordMeanings(key, lookup, previousKey).slice(0, 1);
  }
  if (!meanings?.length) {
    wordPopupBlocksCardAdvance = false;
    hideWordTranslationPopup();
    return;
  }
  renderWordTranslation(meanings);
  if (mode === "hover") {
    const pointer = activePopupPointer || { x, y };
    positionWordTranslationPopup(pointer.x, pointer.y);
  }
  else {
    const rect = token.getBoundingClientRect();
    positionWordTranslationPopup(rect.left + rect.width / 2, rect.top - 2);
  }
}

function appendRomajiTokens(element, value, wordMeanings = null) {
  const text = String(value || "");
  const parts = text.split(/([A-Za-z]+(?:['’][A-Za-z]+)*)/g);
  const annotations = normalizeWordMeanings(wordMeanings, text);
  let wordIndex = 0;
  parts.forEach((part) => {
    if (/^[A-Za-z]+(?:['’][A-Za-z]+)*$/.test(part)) {
      const token = document.createElement("span");
      token.className = "romaji-token";
      token.textContent = part;
      if (annotations) token.dataset.contextMeaning = annotations[wordIndex].meaning;
      wordIndex += 1;
      element.append(token);
    } else if (part) element.append(document.createTextNode(part));
  });
}

function loadCards() {
  try {
    let stored = localStorage.getItem(STORAGE_KEY);
    if (stored === null) {
      stored = localStorage.getItem(LEGACY_STORAGE_KEY);
      if (stored !== null) {
        localStorage.setItem(STORAGE_KEY, stored);
        localStorage.removeItem(LEGACY_STORAGE_KEY);
      }
    }
    const saved = JSON.parse(stored || "[]");
    return Array.isArray(saved)
      ? saved.filter((card) => typeof card?.japanese === "string" && (typeof card?.english === "string" || Array.isArray(card?.meanings)))
        .map((card) => {
          const meanings = (Array.isArray(card.meanings) ? card.meanings : [card.english]).filter((meaning) => typeof meaning === "string").map((meaning) => meaning.trim()).filter(Boolean);
          const examples = meanings.map((_, index) => {
            const example = Array.isArray(card.examples) ? card.examples[index] || {} : {};
            const romaji = typeof example.romaji === "string" ? example.romaji.trim() : "";
            const wordMeanings = normalizeWordMeanings(example.wordMeanings, romaji);
            return {
              romaji,
              hiragana: typeof example.hiragana === "string" && example.hiragana.trim() ? example.hiragana.trim() : romajiToHiragana(romaji),
              english: typeof example.english === "string" ? example.english.trim() : "",
              ...(wordMeanings ? { wordMeanings } : {}),
            };
          });
          return { ...card, english: meanings[0] || "", meanings, examples, hiragana: typeof card.hiragana === "string" && card.hiragana ? card.hiragana : romajiToHiragana(card.japanese) };
        }).filter((card) => card.meanings.length > 0)
      : [];
  } catch {
    storageWarning = "Saved deck could not be read. Export a backup after restoring it.";
    return [];
  }
}

function deckWriteSignature(serialized) {
  let hash = 2166136261;
  for (let index = 0; index < serialized.length; index++) hash = Math.imul(hash ^ serialized.charCodeAt(index), 16777619);
  return `${serialized.length}:${hash >>> 0}`;
}

function recoverDeckWrite() {
  try {
    const pending = JSON.parse(localStorage.getItem(DECK_WRITE_KEY) || "null");
    const stored = pending && (localStorage.getItem(STORAGE_KEY) || "[]");
    if (pending && isValidDeckId(pending.deckId) && pending.signature === deckWriteSignature(stored)) return pending.deckId;
  } catch { /* use the saved identity */ }
  return null;
}

function clearDeckWrite() {
  try { localStorage.removeItem(DECK_WRITE_KEY); } catch { /* startup can still recover it */ }
}

function writeCurrentDeck(nextCards, deckId, { clear = false } = {}) {
  const serialized = JSON.stringify(nextCards);
  const previous = deckSync ? localStorage.getItem(DECK_WRITE_KEY) : null;
  const marked = deckSync && (previous || deckId !== activeDeckId);
  if (marked) localStorage.setItem(DECK_WRITE_KEY, JSON.stringify({ deckId, signature: deckWriteSignature(serialized) }));
  try {
    if (clear) localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, serialized);
    observedDeckStorage = clear ? null : serialized;
  } catch (error) {
    if (marked) {
      try {
        if (previous) localStorage.setItem(DECK_WRITE_KEY, previous);
        else clearDeckWrite();
      } catch { /* keep the original storage error */ }
    }
    throw error;
  }
  if (persistActiveDeckIdentity(deckId) && marked) clearDeckWrite();
}

function saveCards(nextCards, deckId = activeDeckId, { loaded = false, trackLoad = loaded, name } = {}) {
  if (resetInProgress) return false;
  const before = !loaded && deckId === activeDeckId ? cards : undefined;
  if (deckSync) {
    const identified = window.JapaneseCardsDeckSyncCore.identifyCards(before || [], nextCards);
    for (let index = 0; index < identified.length; index++) nextCards[index] = identified[index];
  }
  try {
    writeCurrentDeck(nextCards, deckId);
    storageWarning = "";
    void registerDeckFingerprint(nextCards, deckId);
    deckSync?.record({ deckId, cards: nextCards, name }, { before, loaded, trackLoad });
    return true;
  } catch {
    storageWarning = "Browser storage is unavailable. Export a backup before closing this page.";
    updateDeckCount();
    return false;
  }
}

function makeDeckId(prefix = "custom") {
  const uuid = window.crypto?.randomUUID?.() || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  return `${prefix}:${uuid}`;
}

function defaultDeckIdentityId(deckFile) {
  return `default:${String(deckFile)}`;
}

function isValidDeckId(value) {
  return typeof value === "string" && value.length > 0 && value.length <= 200 && !/[\u0000-\u001f\u007f]/.test(value);
}

function loadDeckIdentity() {
  try {
    const saved = JSON.parse(localStorage.getItem(DECK_IDENTITY_KEY) || "null");
    if (!saved || saved.version !== 1 || !saved.fingerprints || typeof saved.fingerprints !== "object" || Array.isArray(saved.fingerprints)) {
      return { version: 1, activeDeckId: null, fingerprints: {} };
    }
    const fingerprints = {};
    Object.entries(saved.fingerprints).forEach(([digest, deckId]) => {
      if (/^[a-f0-9]{64}$/.test(digest) && isValidDeckId(deckId)) fingerprints[digest] = deckId;
    });
    return { version: 1, activeDeckId: isValidDeckId(saved.activeDeckId) ? saved.activeDeckId : null, fingerprints };
  } catch {
    return { version: 1, activeDeckId: null, fingerprints: {} };
  }
}

function persistActiveDeckIdentity(deckId) {
  if (isValidDeckId(deckId)) activeDeckId = deckId;
  deckIdentity.activeDeckId = activeDeckId;
  try { localStorage.setItem(DECK_IDENTITY_KEY, JSON.stringify(deckIdentity)); return true; }
  catch { return false; }
}

function canonicalDeckContent(deckCards) {
  const norm = (value) => String(value ?? "").trim().normalize("NFC");
  return JSON.stringify((Array.isArray(deckCards) ? deckCards : []).map((card) => {
    const meanings = Array.isArray(card?.meanings) ? card.meanings : [card?.english];
    return [norm(card?.japanese), norm(card?.hiragana), meanings.map(norm), meanings.map((_, index) => {
      const example = card?.examples?.[index] || {};
      return [norm(example.romaji), norm(example.hiragana), norm(example.english)];
    })];
  }));
}

async function fingerprintDeck(deckCards) {
  try {
    const bytes = new TextEncoder().encode(canonicalDeckContent(deckCards));
    const digest = await window.crypto.subtle.digest("SHA-256", bytes);
    return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  } catch { return null; }
}

async function registerDeckFingerprint(deckCards, deckId) {
  const canonicalContent = canonicalDeckContent(deckCards);
  const registrationSequence = ++fingerprintRegistrationSequence;
  fingerprintRegistrationByContent[canonicalContent] = registrationSequence;
  let finishRegistration;
  const completion = new Promise((resolve) => { finishRegistration = resolve; });
  pendingFingerprintRegistrations.set(canonicalContent, { deckId, registrationSequence, completion });
  try {
    const digest = await fingerprintDeck(deckCards);
    if (resetInProgress || !digest || !isValidDeckId(deckId) || fingerprintRegistrationByContent[canonicalContent] !== registrationSequence) return;
    deckIdentity.fingerprints[digest] = deckId;
    try { localStorage.setItem(DECK_IDENTITY_KEY, JSON.stringify(deckIdentity)); } catch { /* the deck remains usable without identity persistence */ }
  } finally {
    if (pendingFingerprintRegistrations.get(canonicalContent)?.registrationSequence === registrationSequence) pendingFingerprintRegistrations.delete(canonicalContent);
    if (fingerprintRegistrationByContent[canonicalContent] === registrationSequence) delete fingerprintRegistrationByContent[canonicalContent];
    finishRegistration();
  }
}

async function resolveDeckId(deckCards, preferredId = null) {
  if (isValidDeckId(preferredId)) return preferredId;
  const canonicalContent = canonicalDeckContent(deckCards);
  while (pendingFingerprintRegistrations.has(canonicalContent)) {
    await pendingFingerprintRegistrations.get(canonicalContent).completion;
  }
  const digest = await fingerprintDeck(deckCards);
  return (digest && (deckIdentity.fingerprints[digest] || (deckSync && `legacy:${digest}`))) || makeDeckId("custom");
}

function activeSyncDeck() {
  let storageCurrent = true;
  try { storageCurrent = localStorage.getItem(STORAGE_KEY) === observedDeckStorage; } catch { /* use the open deck */ }
  return { deckId: activeDeckId, cards, storageCurrent, available: Boolean(cards.length || observedDeckStorage !== null) };
}

function canApplySyncedDeck() {
  if (resetInProgress || !screens.add.hidden || !screens.practice.hidden || window.JapaneseCardsTutorial?.active
    || !activeSyncDeck().storageCurrent) return false;
  const entry = screens.deck.hidden ? null : wordList.querySelector(".deck-entry-row");
  return !entry || (entry.dataset.saving !== "true" && ![...entry.querySelectorAll("input")].some(input => input.value));
}

function applySyncedDeck(deckId, nextCards) {
  if (deckId !== activeDeckId || !canApplySyncedDeck()) return false;
  try { writeCurrentDeck(nextCards, deckId); }
  catch { return false; }
  const headwords = new Map(cards.map(card => [card.syncId, card.japanese]));
  for (const card of nextCards) {
    const previous = headwords.get(card.syncId);
    if (previous !== undefined && previous !== card.japanese) migrateLearningKey(previous, card.japanese);
  }
  cards = nextCards;
  storageWarning = "";
  void registerDeckFingerprint(cards, deckId);
  if (!screens.deck.hidden) {
    const scrollTop = wordList.scrollTop;
    const search = wordList.querySelector(".deck-entry-japanese");
    const restoreFocus = document.activeElement === search;
    renderDeckList();
    wordList.scrollTop = scrollTop;
    if (restoreFocus) wordList.querySelector(".deck-entry-japanese")?.focus({ preventScroll: true });
  }
  updateDeckCount();
  return true;
}

function initializeDeckSync() {
  const toggle = document.querySelector("#deck-sync-toggle");
  const logout = document.querySelector("#deck-sync-logout");
  const status = document.querySelector("#deck-sync-status");
  const signIn = document.querySelector("#deck-sync-sign-in");
  const signInTesting = document.querySelector("#deck-sync-sign-in-testing");
  if (!toggle || !window.JapaneseCardsDeckSync) return;
  const syncConfig = document.querySelector('meta[name="japancards-sync-endpoint"]');
  const productionEndpoint = syncConfig?.dataset?.productionEndpoint;
  const production = !window.JapaneseCardsSyncEndpoint && Boolean(productionEndpoint)
    && (window.location.origin === "https://nihonnokaado.com" || window.Capacitor?.isNativePlatform?.());
  const endpoint = window.JapaneseCardsSyncEndpoint ?? (production ? productionEndpoint : syncConfig?.content);
  deckSync = window.JapaneseCardsDeckSync.create({
    endpoint,
    storageNamespace: production ? "production" : "",
    core: window.JapaneseCardsDeckSyncCore,
    active: activeSyncDeck,
    canApply: canApplySyncedDeck,
    canRestore: () => canApplySyncedDeck() && !pendingConfirmation && !driveDeckLoadInProgress
      && screens.defaultConfirm.hidden && screens.clear.hidden,
    apply: applySyncedDeck,
    restore: restoreSignedInDeck,
    changed: () => { if (!screens.defaults.hidden) void refreshDriveDecks(); },
    status: (state) => {
      toggle.checked = state.enabled;
      logout.disabled = !state.loggedIn;
      signIn.hidden = !state.signInUrl;
      signInTesting.hidden = !state.signInUrl || !state.signInTesting;
      if (state.signInUrl) signIn.href = state.signInUrl;
      else signIn.removeAttribute("href");
      const message = state.message;
      status.hidden = !message;
      if (status.dataset.message !== message) {
        status.dataset.message = message;
        status.textContent = message;
      }
    },
  });
  if (!deckSync) return;
  try { observedDeckStorage = localStorage.getItem(STORAGE_KEY); } catch { /* leave sync storage status to the client */ }
  cards = window.JapaneseCardsDeckSyncCore.identifyCards([], cards);
  toggle.disabled = false;
  toggle.onchange = () => { void deckSync.setEnabled(toggle.checked); };
  logout.onclick = () => deckSync.logout();
  signIn.onclick = event => {
    const browser = window.Capacitor?.Plugins?.DeckSyncBrowser;
    if (browser) event.preventDefault();
    void deckSync.continueSignIn(browser);
  };
  deckSync.start();
}

async function restoreSignedInDeck({ deck, name }, isCurrent) {
  const sync = deckSync;
  await sync.beforeSwitch();
  if (!isCurrent()) return false;
  const imported = window.JapaneseCardsDeckSyncCore.materialize(deck);
  const nextCards = await sync.stageLoad({ deckId: deck.deckId, cards: imported, name }, deck);
  if (!isCurrent()) return false;
  if (!saveCards(nextCards, deck.deckId, { loaded: true, trackLoad: false, name })) {
    throw new Error("Recent Drive deck could not be saved");
  }
  cards = nextCards;
  if (!screens.deck.hidden) {
    renderDeckList();
    wordList.scrollTop = 0;
  }
  updateDeckCount();
  return true;
}

async function prepareSyncDeckSwitch() {
  try { await deckSync.beforeSwitch(); return true; }
  catch {
    if (!deckSync.hasSession()) return true;
    window.alert("Your current deck could not be prepared for sync. Try again before switching decks.");
    return false;
  }
}

async function prepareSyncDeckLoad(deckId, importedCards, name, remote) {
  if (!await prepareSyncDeckSwitch()) return null;
  try {
    const identified = window.JapaneseCardsDeckSyncCore.identifyCards([], importedCards);
    return await deckSync.stageLoad({ deckId, cards: identified, name }, remote);
  } catch {
    if (!deckSync.hasSession()) return importedCards;
    window.alert("Your current deck could not be prepared for sync. Try again before switching decks.");
    return null;
  }
}

function loadLearningStore() {
  try {
    const saved = JSON.parse(localStorage.getItem(LEARNING_KEY) || "null");
    if (!saved || saved.version !== 2 || !saved.decks || typeof saved.decks !== "object" || Array.isArray(saved.decks)) return { version: 2, decks: Object.create(null) };
    const decks = Object.create(null);
    Object.entries(saved.decks).forEach(([deckId, directions]) => {
      if (!isValidDeckId(deckId) || !directions || typeof directions !== "object" || Array.isArray(directions)) return;
      const validatedDirections = Object.create(null);
      ["japanese", "english"].forEach((direction) => {
        const words = directions[direction];
        if (!words || typeof words !== "object" || Array.isArray(words)) return;
        const validated = Object.create(null);
        Object.entries(words).forEach(([rawKey, counts]) => {
          const key = normalizeDeckWord(rawKey);
          if (!key || !counts || typeof counts !== "object") return;
          const correct = Number.isSafeInteger(counts.correct) && counts.correct >= 0 ? Math.min(counts.correct, 1000000000) : 0;
          const incorrect = Number.isSafeInteger(counts.incorrect) && counts.incorrect >= 0 ? Math.min(counts.incorrect, 1000000000) : 0;
          const prior = Object.hasOwn(validated, key) ? validated[key] : { correct: 0, incorrect: 0 };
          validated[key] = { correct: Math.min(1000000000, prior.correct + correct), incorrect: Math.min(1000000000, prior.incorrect + incorrect) };
        });
        validatedDirections[direction] = validated;
      });
      decks[deckId] = validatedDirections;
    });
    return { version: 2, decks };
  } catch { return { version: 2, decks: Object.create(null) }; }
}

function saveLearningStore(store) {
  try { localStorage.setItem(LEARNING_KEY, JSON.stringify(store)); return true; } catch { return false; }
}

function learningForCard(card, deckId = activeDeckId, direction = "japanese") {
  const store = loadLearningStore();
  return store.decks[deckId]?.[direction]?.[normalizeDeckWord(card?.japanese)] || { correct: 0, incorrect: 0 };
}

function learningWeight(card, deckId = activeDeckId, direction = "japanese") {
  const record = learningForCard(card, deckId, direction);
  return 1 + Math.min(4, Math.max(0, record.incorrect - record.correct));
}

function learningWeightFromStore(card, store, deckId, direction) {
  const record = store.decks[deckId]?.[direction]?.[normalizeDeckWord(card?.japanese)] || { correct: 0, incorrect: 0 };
  return 1 + Math.min(4, Math.max(0, record.incorrect - record.correct));
}

function commitLearning(card, grade, deckId = sessionDeckId || activeDeckId, direction = sessionDirection) {
  const store = loadLearningStore();
  const words = Object.hasOwn(store.decks, deckId) ? store.decks[deckId] : (store.decks[deckId] = Object.create(null));
  const directionWords = Object.hasOwn(words, direction) ? words[direction] : (words[direction] = Object.create(null));
  const key = normalizeDeckWord(card?.japanese);
  const record = Object.hasOwn(directionWords, key) ? directionWords[key] : (directionWords[key] = { correct: 0, incorrect: 0 });
  const field = grade === "correct" ? "correct" : "incorrect";
  record[field] = Math.min(1000000000, record[field] + 1);
  saveLearningStore(store);
}

function migrateLearningKey(oldJapanese, newJapanese) {
  const oldKey = normalizeDeckWord(oldJapanese);
  const newKey = normalizeDeckWord(newJapanese);
  if (!oldKey || !newKey || oldKey === newKey) return;
  const store = loadLearningStore();
  const directions = store.decks[activeDeckId];
  if (!directions) return;
  ["japanese", "english"].forEach((direction) => {
    const words = directions[direction];
    if (!words || !Object.hasOwn(words, oldKey)) return;
    const existing = Object.hasOwn(words, newKey) ? words[newKey] : { correct: 0, incorrect: 0 };
    const migrated = words[oldKey];
    words[newKey] = { correct: Math.min(1000000000, existing.correct + migrated.correct), incorrect: Math.min(1000000000, existing.incorrect + migrated.incorrect) };
    delete words[oldKey];
  });
  saveLearningStore(store);
}

function contextualExampleKey(example) {
  const normalize = (value) => String(value || "").trim().toLowerCase();
  return JSON.stringify([normalize(example?.romaji), normalize(example?.hiragana), normalize(example?.english)]);
}

function savedDeckContentSignature(savedCards) {
  const normalize = (value) => String(value || "").trim();
  const content = JSON.stringify(savedCards.map((card) => [
    normalize(card.japanese),
    normalize(card.hiragana),
    card.meanings.map(normalize),
    card.examples.map((example) => [normalize(example.romaji), normalize(example.hiragana), normalize(example.english)]),
  ]));
  let hash = 2166136261;
  for (let index = 0; index < content.length; index += 1) {
    hash ^= content.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return `${savedCards.length}:${(hash >>> 0).toString(36)}`;
}

async function restoreContextMeaningsForSavedCards() {
  if (!cards.length || !cards.some((card) => card.examples.some((example) => !example.wordMeanings?.length))) return;
  const signature = savedDeckContentSignature(cards);
  if (localStorage.getItem(CONTEXT_ANNOTATION_MIGRATION_KEY) === signature) return;

  try {
    const response = await fetch("decks/english/most-common-2000.json", { cache: "no-cache" });
    if (!response.ok) throw new Error(`Context deck request failed (${response.status}).`);
    const source = await response.json();
    const defaultCards = prepareDefaultDeck(source, source.cards?.length || 0, (index) => `context-${index}`);
    const annotationsByExample = new Map();
    defaultCards.forEach((card) => card.examples.forEach((example) => {
      const key = contextualExampleKey(example);
      if (example.wordMeanings?.length && !annotationsByExample.has(key)) {
        annotationsByExample.set(key, example.wordMeanings);
      }
    }));

    if (resetInProgress) return;
    let changed = false;
    const updatedCards = cards.map((card) => {
      let cardChanged = false;
      const examples = card.examples.map((example) => {
        if (example.wordMeanings?.length) return example;
        const annotations = annotationsByExample.get(contextualExampleKey(example));
        if (!annotations?.length) return example;
        cardChanged = true;
        return { ...example, wordMeanings: annotations.map((annotation) => ({ ...annotation })) };
      });
      if (!cardChanged) return card;
      changed = true;
      return { ...card, examples };
    });

    if (changed) {
      if (!saveCards(updatedCards)) return;
      cards = updatedCards;
    }
    localStorage.setItem(CONTEXT_ANNOTATION_MIGRATION_KEY, signature);
  } catch (error) {
    console.warn("Could not restore contextual word meanings for the saved deck.", error);
  }
}

function showScreen(name, onShown = () => {}) {
  if (practiceMenuFade) {
    if (name === "home") return;
    practiceMenuFade.cancel();
    practiceMenuFade = null;
    screens.practice.inert = false;
  }
  if (name !== "practice") {
    if (practiceExitDialog.open) practiceExitDialog.close("cancel");
    cancelPracticeTimers();
    wordPopupBlocksCardAdvance = false;
    hideWordTranslationPopup();
  }
  const currentScreen = Object.values(screens).find(screen => !screen.hidden);
  const nextScreen = screens[name];
  rememberBrowserScreen(name);
  const update = () => {
    Object.entries(screens).forEach(([key, screen]) => { screen.hidden = key !== name; });
    if (name === "home") updateDeckCount();
    if (name === "add") {
      renderAddDeckMatches();
      void refreshAddEntrySuggestions?.();
    }
    onShown();
    deckSync?.pausedViewEnded();
  };
  if (currentScreen === nextScreen) { update(); return; }
  if (currentScreen === screens.practice && name === "home" && !window.JapaneseCardsTutorial?.active
      && !prefersReducedPracticeMotion() && typeof currentScreen.animate === "function") {
    currentScreen.inert = true;
    const fade = currentScreen.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 170, easing: "ease-in", fill: "forwards" });
    practiceMenuFade = fade;
    fade.onfinish = () => {
      if (practiceMenuFade !== fade) return;
      practiceMenuFade = null;
      update();
      currentScreen.inert = false;
      fade.cancel();
      nextScreen.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 220, easing: "ease-out" });
    };
    return;
  }
  if (!restoringBrowserScreen && typeof document.startViewTransition === "function" && !window.JapaneseCardsTutorial?.active) {
    const transition = document.startViewTransition(update);
    transition?.ready?.catch(() => {});
  } else update();
}

function returnFromDeckFeature() {
  showScreen(deckFeatureReturnScreen);
}

function rememberBrowserScreen(name) {
  const history = window.history;
  if (!history?.pushState || !history.replaceState || window.Capacitor?.isNativePlatform?.() || restoringBrowserScreen) return;
  if (window.JapaneseCardsTutorial?.active && name !== "practice") return;
  if (!browserScreens.length) {
    browserScreens.push({ name: "home" });
    history.replaceState({
      ...history.state, japaneseCardsScreen: { session: browserScreenSession, index: 0 }, japaneseCardsPractice: false,
    }, "");
  }
  if (browserScreens[browserScreenIndex].name === name) return;
  if (browserScreens[browserScreenIndex - 1]?.name === name) {
    browserScreenIndex -= 1;
    history.back();
    return;
  }
  const route = { name };
  if (name === "add") {
    route.card = editingCardIndex === null ? null : cards[editingCardIndex];
    route.deckId = activeDeckId;
  }
  if (name === "defaults" || name === "clear" || name === "export" || name === "defaultConfirm") {
    route.returnScreen = deckFeatureReturnScreen;
  }
  if (name === "defaultConfirm") {
    route.deck = pendingDefaultDeck;
    route.trigger = pendingDefaultDeckTrigger;
  }
  if (name === "practice") route.attempts = attemptGrades;
  browserScreenIndex += 1;
  browserScreens.splice(browserScreenIndex, browserScreens.length, route);
  history.pushState({
    ...history.state, japaneseCardsScreen: { session: browserScreenSession, index: browserScreenIndex },
    japaneseCardsPractice: name === "practice",
  }, "");
}

function restoreBrowserScreen(route) {
  const language = window.JapaneseCardsLanguageNavigation;
  closeDeckMenu();
  if (route.name === "language") {
    language?.chooseFromSettings();
    return;
  }
  if (language?.isSelectorVisible()) language.backFromSelector(true);
  if (!screens.add.hidden && route.name === formReturnScreen) {
    cancelCardForm();
    return;
  }
  if (!screens.defaultConfirm.hidden && route.name === "defaults") {
    cancelDefaultDeckLoad();
    return;
  }
  if (route.returnScreen) deckFeatureReturnScreen = route.returnScreen;
  if (route.name === "add") {
    if (!route.card) startAddingWord();
    else {
      const index = route.deckId === activeDeckId
        ? cards.findIndex((card) => card === route.card || (route.card.id && card.id === route.card.id))
        : -1;
      if (index >= 0) startEditingCard(index);
      else {
        route.name = "deck";
        showScreen("deck");
      }
    }
  } else if (route.name === "defaultConfirm" && route.deck) {
    requestDefaultDeckLoad(route.deck, route.trigger?.isConnected ? route.trigger : null);
  } else if (route.name === "practice" && (route.attempts !== attemptGrades || practicePhase !== "summary")) {
    if (cards.length) {
      startPractice();
      route.attempts = attemptGrades;
    } else {
      route.name = "home";
      window.history.replaceState({ ...window.history.state, japaneseCardsPractice: false }, "");
      showScreen("home");
    }
  } else {
    showScreen(route.name);
  }
}

window.addEventListener("popstate", (event) => {
  const state = event.state?.japaneseCardsScreen;
  if (state?.session !== browserScreenSession || state.index === browserScreenIndex) return;
  const route = browserScreens[state.index];
  if (!route) return;
  const blocked = resetInProgress || practiceMenuFade || pendingConfirmation || overwriteDialog.open
    || practiceExitDialog.open || !wordTranslationPopup.hidden
    || (!screens.defaultConfirm.hidden && defaultDeckLoadInProgress)
    || (!screens.export.hidden && exportInProgress)
    || (!screens.practice.hidden && practicePhase !== "summary")
    || window.JapaneseCardsTutorial?.active;
  if (blocked) {
    window.history.go(browserScreenIndex - state.index);
    window.JapaneseCardsHandleBack();
    return;
  }
  browserScreenIndex = state.index;
  restoringBrowserScreen = true;
  try {
    restoreBrowserScreen(route);
  } finally {
    restoringBrowserScreen = false;
  }
});

window.addEventListener("japanese-cards:language-opened", () => rememberBrowserScreen("language"));

function leavePractice() {
  const tutorial = window.JapaneseCardsTutorial;
  if (tutorial?.active) tutorial.exitPractice();
  else showScreen("home");
}

practiceExitDialog.addEventListener("close", () => {
  const resume = practiceAdvanceAfterExitDialog;
  practiceAdvanceAfterExitDialog = null;
  if (screens.practice.hidden) return;
  if (practiceExitDialog.returnValue === "end") leavePractice();
  else resume?.();
});

// Called by Android's system Back gesture. Return false only at the root so
// Android can apply its normal behavior; all in-app screens use their existing
// cancellation paths, including their loading and form guards.
window.JapaneseCardsHandleBack = function handleSystemBack() {
  if (resetInProgress || practiceMenuFade) return true;
  if (practiceExitDialog.open) { practiceExitDialog.close("cancel"); return true; }
  if (pendingConfirmation) {
    if (pendingConfirmation.open) pendingConfirmation.close("cancel");
    return true;
  }
  const tutorial = window.JapaneseCardsTutorial;
  if (tutorial?.active && screens.practice.hidden) { tutorial.skip(); return true; }
  if (overwriteDialog.open) { overwriteDialog.close("cancel"); return true; }
  const language = window.JapaneseCardsLanguageNavigation;
  if (language?.isSelectorVisible()) return language.backFromSelector();
  if (!wordTranslationPopup.hidden) {
    wordPopupBlocksCardAdvance = false;
    hideWordTranslationPopup();
    return true;
  }
  if (deckTools.classList.contains("is-open")) {
    closeDeckMenu();
    return true;
  }
  if (!screens.defaultConfirm.hidden) {
    cancelDefaultDeckLoad();
    return true;
  }
  if (!screens.add.hidden) {
    cancelCardForm();
    return true;
  }
  if (!screens.export.hidden && exportInProgress) return true;
  if (!screens.legal.hidden) { closeLegalDocument(); return true; }
  if (!screens.about.hidden) { openSettings(); return true; }
  if (!screens.defaults.hidden || !screens.clear.hidden || !screens.export.hidden) {
    returnFromDeckFeature();
    return true;
  }
  if (!screens.practice.hidden) {
    if (practicePhase === "summary") leavePractice();
    else {
      if (flashcardDrag) resetFlashcardDrag();
      practiceExitDialog.returnValue = "cancel";
      practiceExitDialog.showModal();
    }
    return true;
  }
  if (!screens.settings.hidden || !screens.export.hidden || !screens.deck.hidden || !screens.defaults.hidden || !screens.clear.hidden) {
    showScreen("home");
    return true;
  }
  return language?.backFromHome() || false;
};

function updateDeckCount() {
  const count = cards.length;
  deckCount.classList.remove("is-empty-prompt");
  deckCount.textContent = count === 1 ? "1 word in your deck" : `${count} Cards in your deck`;
  if (storageWarning) deckCount.textContent += ` · ${storageWarning}`;
}

function renderDeckList(highlightIndex = -1) {
  const count = cards.length;
  const trashIcon = document.querySelector("#trash-icon").content;
  deckListCount.textContent = count === 1 ? "1 word" : `${count} words`;
  wordList.replaceChildren();
  wordList.append(createDeckEntryRow());

  cards.forEach((card, index) => {
    const row = document.createElement("article");
    row.className = "word-row";
    row.dataset.cardIndex = index;
    if (index === highlightIndex) {
      row.classList.add("is-updated");
      row.addEventListener("animationend", () => row.classList.remove("is-updated"), { once: true });
    }

    const removeButton = document.createElement("button");
    removeButton.className = "remove-word-button";
    removeButton.type = "button";
    removeButton.append(trashIcon.cloneNode(true));
    removeButton.setAttribute("aria-label", `Remove ${card.japanese}`);
    removeButton.title = "Remove this word";
    removeButton.addEventListener("click", () => removeDeckCard(index));

    const editButton = document.createElement("button");
    editButton.className = "edit-word-button";
    editButton.type = "button";
    editButton.setAttribute("aria-label", `Edit ${card.japanese}`);
    editButton.addEventListener("click", () => startEditingCard(index));

    const details = document.createElement("div");
    details.className = "word-details";
    const japanese = document.createElement("div");
    japanese.className = "japanese-word-display";
    const romaji = document.createElement("strong");
    romaji.textContent = card.japanese;
    const hiragana = document.createElement("span");
    hiragana.className = "hiragana-subtext";
    hiragana.textContent = card.hiragana || romajiToHiragana(card.japanese);
    japanese.append(romaji, hiragana);
    const english = document.createElement("p");
    english.textContent = card.meanings.map((meaning) => meaning.replace(/\r\n|\r|\n/g, "    ")).join("  ·  ");
    details.append(japanese, english);
    row.append(details, editButton, removeButton);
    wordList.append(row);
  });
  const empty = document.createElement("p");
  empty.className = "empty-word-list deck-search-empty";
  empty.textContent = "No matching words in this deck.";
  const suggestions = document.createElement("section");
  suggestions.className = "spelling-suggestions deck-search-alternatives";
  suggestions.hidden = true;
  suggestions.setAttribute("aria-label", "Spelling suggestions");
  suggestions.setAttribute("aria-live", "polite");
  wordList.append(empty, suggestions);
  filterDeckList("");
}

function createDeckEntryRow() {
  const row = document.createElement("article");
  row.className = "word-row deck-entry-row";
  row.setAttribute("aria-label", "Add a deck entry");

  const spacer = document.createElement("span");
  spacer.className = "deck-entry-spacer";
  spacer.setAttribute("aria-hidden", "true");

  const details = document.createElement("div");
  details.className = "word-details deck-entry-fields";
  const addMeaningButton = document.createElement("button");
  addMeaningButton.className = "secondary-button deck-add-meaning";
  addMeaningButton.type = "button";
  addMeaningButton.textContent = "Add another meaning";
  addMeaningButton.addEventListener("click", () => {
    const next = createDeckMeaningInput();
    meanings.append(next);
    setupExampleFields(next, row);
    showDeckMeaningHints(row, next);
    next.querySelector(".meaning-translation").focus();
  });
  const addCardButton = document.createElement("button");
  addCardButton.className = "primary-button deck-add-card";
  addCardButton.type = "button";
  addCardButton.textContent = "Add card to deck";
  addCardButton.addEventListener("click", addDeckEntry);
  const actions = document.createElement("div");
  actions.className = "deck-entry-actions";
  const addMeaningAction = document.createElement("div");
  addMeaningAction.className = "deck-entry-action-group";
  const addMeaningHint = document.createElement("span");
  addMeaningHint.className = "deck-action-hint web-shortcut-hint";
  addMeaningHint.textContent = "Tab";
  addMeaningAction.append(addMeaningHint, addMeaningButton);
  const addCardAction = document.createElement("div");
  addCardAction.className = "deck-entry-action-group";
  const addCardHint = document.createElement("span");
  addCardHint.className = "deck-action-hint web-shortcut-hint";
  addCardHint.textContent = "Enter";
  addCardAction.append(addCardHint, addCardButton);
  actions.append(addMeaningAction, addCardAction);
  const japanese = document.createElement("input");
  japanese.type = "text";
  japanese.className = "deck-entry-japanese";
  japanese.placeholder = "Japanese (romaji)";
  japanese.setAttribute("aria-label", "New Japanese word in romaji");
  japanese.autocomplete = "off";

  const hiragana = document.createElement("input");
  hiragana.type = "text";
  hiragana.className = "deck-entry-hiragana";
  hiragana.placeholder = "Hiragana";
  hiragana.setAttribute("aria-label", "New word in hiragana");
  hiragana.autocomplete = "off";
  hiragana.dataset.manuallyEdited = "false";

  const meanings = document.createElement("div");
  meanings.className = "deck-entry-meanings";
  const firstMeaning = createDeckMeaningInput();
  meanings.append(firstMeaning);

  const meaningRow = document.createElement("div");
  meaningRow.className = "deck-entry-meaning-row";
  meaningRow.append(meanings);
  details.append(japanese, hiragana, meaningRow, actions);

  const buttonSpacer = document.createElement("span");
  buttonSpacer.className = "deck-entry-spacer";
  buttonSpacer.setAttribute("aria-hidden", "true");
  row.append(spacer, details, buttonSpacer);
  setupExampleFields(firstMeaning, row);
  setupEntrySuggestions(japanese, hiragana, wordList);
  return row;
}

function createDeckMeaningInput(value = "") {
  const group = document.createElement("div");
  group.className = "deck-entry-meaning-group";
  const input = document.createElement("input");
  input.type = "text";
  input.className = "deck-entry-meaning meaning-translation";
  input.placeholder = "English meaning";
  input.setAttribute("aria-label", "New English meaning");
  input.value = value;
  const control = document.createElement("div");
  control.className = "deck-entry-meaning-control";
  control.append(input);
  const exampleFields = document.createElement("div");
  exampleFields.className = "deck-entry-example-fields";
  exampleFields.append(
    createEntryExampleInput("romaji", "Example (romaji)"),
    createEntryExampleInput("hiragana", "Example (hiragana)"),
    createEntryExampleInput("english", "Example translation"),
  );
  group.append(control, exampleFields);
  return group;
}

function showDeckMeaningHints(row, activeGroup) {
  row.querySelectorAll(".deck-entry-meaning-group").forEach((group) => {
    const hints = group.querySelector(".deck-entry-hints");
    if (hints) hints.hidden = group !== activeGroup;
  });
}

function createEntryExampleInput(field, placeholder) {
  const input = document.createElement("input");
  input.type = "text";
  input.className = `deck-entry-example-${field}`;
  input.placeholder = placeholder;
  input.setAttribute("aria-label", `New ${placeholder.toLowerCase()}`);
  input.autocomplete = "off";
  if (field === "hiragana") input.dataset.manuallyEdited = "false";
  return input;
}

async function addDeckEntry() {
  const row = wordList.querySelector(".deck-entry-row");
  if (!row || row.dataset.saving === "true") return;
  row.dataset.saving = "true";
  try {
    await waitForExampleSuggestions(row);
    const signature = exampleFormSignature(row);
    const japanese = row.querySelector(".deck-entry-japanese").value.trim();
    const hiragana = compactHiragana(row.querySelector(".deck-entry-hiragana").value.trim() || romajiToHiragana(japanese));
    const groups = [...row.querySelectorAll(".deck-entry-meaning-group")];
    const meaningEntries = groups.map((group) => {
      const romaji = group.querySelector(".deck-entry-example-romaji").value.trim();
      const customHiragana = group.querySelector(".deck-entry-example-hiragana").value.trim();
      return {
        meaning: group.querySelector(".meaning-translation").value.trim(),
        example: {
          romaji,
          hiragana: compactHiragana(customHiragana || romajiToHiragana(romaji)),
          english: group.querySelector(".deck-entry-example-english").value.trim(),
        },
      };
    }).filter((entry) => entry.meaning);
    const meanings = meaningEntries.map((entry) => entry.meaning);
    let examples = meaningEntries.map((entry) => entry.example);
    if (!japanese || meanings.length === 0) return;

    const filledGroups = groups.filter(group => group.querySelector(".meaning-translation").value.trim());
    examples = await prepareExampleAnnotations(filledGroups, japanese, examples);
    if (!row.isConnected || signature !== exampleFormSignature(row)) return;

    const english = meanings[0];
    requestCardOverwrite(japanese, (existingIndex) => {
      if (!row.isConnected || signature !== exampleFormSignature(row)) return;
      const entry = { japanese, hiragana, english, meanings, examples };
      const nextCards = existingIndex < 0
        ? [{ id: crypto.randomUUID?.() || String(Date.now()), ...entry }, ...cards]
        : updateCardAt(cards, existingIndex, entry);
      if (!saveCards(nextCards)) {
        window.alert("The card could not be saved in this browser. Export a backup before closing this page.");
        return;
      }
      if (existingIndex >= 0) migrateLearningKey(cards[existingIndex]?.japanese, japanese);
      cards = nextCards;
      renderDeckList(existingIndex < 0 ? 0 : existingIndex);
      wordList.scrollTop = 0;
      wordList.querySelector(".deck-entry-japanese")?.focus({ preventScroll: true });
    });
  } finally { row.dataset.saving = "false"; }
}

function removeDeckCard(index) {
  const nextCards = removeCardAt(cards, index);
  if (!saveCards(nextCards)) {
    window.alert("The word could not be removed from browser storage.");
    return;
  }
  cards = nextCards;
  renderDeckList();
}

function closeDeckMenu() {
  if (window.JapaneseCardsTutorial?.keepsMenuOpen) return;
  deckTools.classList.remove("is-open");
  deckToolsButton.setAttribute("aria-expanded", "false");
}

function openDeckMenu() {
  deckTools.classList.add("is-open");
  deckToolsButton.setAttribute("aria-expanded", "true");
}

let exportInProgress = false;
let exportToastTimeout = null;

function openSettings() {
  closeDeckMenu();
  showScreen("settings");
}

function closeLegalDocument() {
  showScreen("about", () => {
    legalDocument.removeAttribute("src");
    legalDocumentTrigger?.focus();
    legalDocumentTrigger = null;
  });
}

async function resetUserSetup() {
  if (resetInProgress || !await confirmAction(resetSetupDialog, "reset")) return;
  const button = document.querySelector("#reset-setup-button");
  const app = document.querySelector(".app-shell");
  const previousInert = app.inert;
  resetInProgress = true;
  button.disabled = true;
  app.inert = true;
  try {
    if (window.caches) {
      const names = await window.caches.keys();
      await Promise.all(names.filter(name => /^japanese-cards(?:[.-]|$)/.test(name)).map(name => window.caches.delete(name)));
    }
    if (window.indexedDB) {
      await deckSync?.stop();
      const databases = window.indexedDB.databases ? await window.indexedDB.databases() : [];
      const names = new Set(["japanese-cards-settings", ...databases.map(database => database.name)
        .filter(name => /^japanese-cards(?:[.-]|$)/.test(name))]);
      if (deckSync) names.add("japanese-cards.deck-sync");
      await Promise.all([...names].map(name => new Promise((resolve, reject) => {
        const request = window.indexedDB.deleteDatabase(name);
        request.onsuccess = resolve;
        request.onerror = () => reject(request.error);
        request.onblocked = () => reject(new Error("App database is in use."));
      })));
    }
    await deckSync?.revokeForReset();
    // Keep the deck key untouched. Clear preferences last, immediately before reload, so older async work cannot restore them.
    for (const storage of [localStorage, sessionStorage]) {
      const keys = Array.from({ length: storage.length }, (_, index) => storage.key(index));
      keys.filter(key => key !== STORAGE_KEY && /^japanese-cards(?:[.-]|$)/.test(key)).forEach(key => storage.removeItem(key));
    }
    window.location.reload();
  } catch {
    resetInProgress = false;
    button.disabled = false;
    app.inert = previousInert;
    if (deckSync) initializeDeckSync();
    window.alert("Reset could not finish. Your current deck was kept. Please try again.");
  }
}

function exportDeck() {
  deckFeatureReturnScreen = screens.deck.hidden ? "home" : "deck";
  closeDeckMenu();
  window.clearTimeout(exportToastTimeout);
  document.querySelector("#export-toast").hidden = true;
  document.querySelector("#export-name").value = `my_japan_dict_${new Date().toISOString().slice(0, 10).replace(/-/g, "_")}`;
  document.querySelector("#export-status").textContent = "";
  document.querySelector("#cancel-export").textContent = "Cancel";
  showScreen("export");
  document.querySelector("#export-destination-info").hidden = !window.JapaneseCardsExport.isNative;
  document.querySelector("#export-destination").textContent = window.JapaneseCardsExport.destination();
  document.querySelector("#export-name").focus();
}

async function finishDeckExport(downloaded) {
  const toast = document.querySelector("#export-toast");
  document.querySelector("#export-toast-message").textContent = downloaded
    ? "" : "Deck saved to Downloads.";
  document.querySelector("#export-status").textContent = "";
  toast.hidden = false;
  exportToastTimeout = window.setTimeout(() => { toast.hidden = true; }, 5000);
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const pause = (milliseconds) => new Promise(resolve => window.setTimeout(resolve, milliseconds));
  try {
    screens.export.classList.add("is-export-success");
    await pause(reducedMotion ? 250 : 360);
    screens.export.classList.add("is-export-leaving");
    await pause(reducedMotion ? 0 : 200);
    returnFromDeckFeature();
    screens[deckFeatureReturnScreen].classList.add("is-export-returning");
    await pause(reducedMotion ? 0 : 240);
  } finally {
    screens.export.classList.remove("is-export-success");
    screens.export.classList.remove("is-export-leaving");
    screens[deckFeatureReturnScreen].classList.remove("is-export-returning");
  }
}

async function saveDeckExport(event) {
  event.preventDefault();
  if (exportInProgress) return;
  const name = document.querySelector("#export-name").value.trim();
  if (!name) { document.querySelector("#export-name").focus(); return; }
  exportInProgress = true;
  const controls = ["#confirm-export", "#export-name", "#cancel-export"];
  controls.forEach(selector => { document.querySelector(selector).disabled = true; });
  const status = document.querySelector("#export-status");
  status.textContent = "Saving deck…";
  try {
    const result = await window.JapaneseCardsExport.save(getSafeDeckFilename(name), createDeckJson(name));
    await finishDeckExport(Boolean(result?.downloaded));
  } catch (error) {
    status.textContent = error.message || "The deck could not be exported. Check available space and try again.";
  } finally {
    exportInProgress = false;
    controls.forEach(selector => { document.querySelector(selector).disabled = false; });
  }
}

function createDeckJson(deckName) {
  const portableCards = window.JapaneseCardsDeckSyncCore?.identifyCards([], cards) || cards;
  return serializeDeck(portableCards, deckName, new Date().toISOString(), activeDeckId);
}

function getSafeDeckFilename(deckName) {
  const safeName = deckName.replace(/[<>:"/\\|?*\u0000-\u001F]/g, "").replace(/\s+/g, "-") || "japanese-deck";
  return `${safeName}.json`;
}

async function confirmDeckReplacement(importedCount) {
  if (pendingConfirmation) return false;
  const count = cards.length;
  document.querySelector("#replace-deck-description").textContent = `This replaces ${count} ${count === 1 ? "card" : "cards"} in your current deck with ${importedCount} from the selected deck.`;
  return confirmAction(replaceDeckDialog, "replace");
}

async function importDeck(file) {
  if (!file) { returnFromDeckFeature(); return; }
  const importScreen = Object.values(screens).find(screen => !screen.hidden);
  let cancelled = false;
  try {
    const importedData = JSON.parse(await file.text());
    let importedCards = parseImportedDeck(importedData);
    if (importScreen?.hidden || resetInProgress) return;
    if (cards.length > 0 && !await confirmDeckReplacement(importedCards.length)) {
      cancelled = true;
      return;
    }
    const importedDeckId = await resolveDeckId(importedCards, !Array.isArray(importedData) ? importedData.deckId : null);
    const name = typeof importedData?.name === "string" ? importedData.name : file.name?.replace(/\.json$/i, "");
    if (deckSync) {
      importedCards = await prepareSyncDeckLoad(importedDeckId, importedCards, name);
      if (!importedCards) return;
    }
    if (!saveCards(importedCards, importedDeckId, { loaded: true, name })) {
      window.alert("The deck could not be saved in this browser. Export a backup before closing this page.");
      return;
    }
    cards = importedCards;
    renderDeckList();
    updateDeckCount();
    deckCount.textContent += ` · Imported ${cards.length} ${cards.length === 1 ? "card" : "cards"}.`;
  } catch (error) {
    window.alert(error instanceof Error ? error.message : "The deck could not be imported.");
  } finally {
    importFile.value = "";
    closeDeckMenu();
    if (!cancelled && !importScreen?.hidden && !resetInProgress) returnFromDeckFeature();
  }
}

function startPractice() {
  const tutorialSession = window.JapaneseCardsTutorial?.session;
  const sourceCards = tutorialSession?.cards || cards;
  if (sourceCards.length === 0) {
    document.querySelector("#deck-count").textContent = "Add your first word to start practicing or import a deck.";
    deckCount.classList.remove("is-empty-prompt");
    void deckCount.offsetWidth;
    deckCount.classList.add("is-empty-prompt");
    return;
  }
  const fromEnglish = originLanguage.value === "english";
  const allMeaningCount = sourceCards.reduce((total, card) => total + card.meanings.length, 0);
  const sessionSize = tutorialSession ? 5 : selectedSessionSize === "all" ? allMeaningCount : selectedSessionSize;
  if (!tutorialSession) deckSync?.recordUse();
  cancelPracticeTimers();
  sessionDeckId = activeDeckId;
  sessionDirection = fromEnglish ? "english" : "japanese";
  const learningSnapshot = loadLearningStore();
  const weightSnapshot = new Map(sourceCards.map((card) => [card, learningWeightFromStore(card, learningSnapshot, sessionDeckId, sessionDirection)]));
  const weightForCard = (card) => weightSnapshot.get(card) || 1;
  practiceTarget = sessionSize;
  practiceDeck = fromEnglish ? [] : createPracticeDeck(sourceCards, sessionSize, Math.random, weightForCard);
  englishPracticeRun = fromEnglish ? createMeaningPracticeRun(sourceCards, Math.random, weightForCard) : null;
  practiceIndex = 0;
  reviewIndex = null;
  shownPracticeIndices = new Set();
  shownPracticeCards = new Map();
  answerRevealed = false;
  practicePhase = "guessing";
  attemptGrades = Array.from({ length: practiceTarget }, () => null);
  showScreen("practice");
  window.JapaneseCardsTutorial?.onPracticeStart?.();
  renderPracticeCard();
}

function renderPracticeCard(entranceAnimation = "", focusCard = false) {
  wordPopupBlocksCardAdvance = false;
  hideWordTranslationPopup();
  const fromEnglish = sessionDirection === "english";
  const displayIndex = reviewIndex ?? practiceIndex;
  if (fromEnglish && !practiceDeck[displayIndex]) drawEnglishPracticeCard(displayIndex);
  const entry = practiceDeck[displayIndex];
  const card = fromEnglish ? entry.card : entry;
  const isReviewing = reviewIndex !== null;
  if (!isReviewing) {
    shownPracticeIndices.add(practiceIndex);
    shownPracticeCards.set(card.japanese, card);
  }
  if (fromEnglish) {
    promptWord.textContent = entry.meaning;
    backPromptWord.textContent = entry.meaning;
    renderJapaneseWord(answerWord, card);
    const exampleBlock = createPracticeExample(card.examples?.[entry.meaningIndex]);
    if (exampleBlock) answerWord.append(exampleBlock);
  } else {
    renderJapaneseWord(promptWord, card);
    renderJapaneseWord(backPromptWord, card);
    renderPracticeAnswer(answerWord, card, card.meanings.map((_, index) => index));
  }
  const showFullCard = isReviewing || practicePhase === "revealed";
  flashcardScrollAreas.forEach(area => { area.scrollTop = 0; });
  answerWord.classList.remove("is-appearing");
  if (isReviewing) answerWord.classList.add("is-appearing");
  flashcard.classList.add("is-render-reset");
  revealHint.hidden = isReviewing || showFullCard;
  flashcard.classList.toggle("is-flipped", showFullCard);
  flashcardFront.setAttribute("aria-hidden", String(showFullCard));
  flashcardBack.setAttribute("aria-hidden", String(!showFullCard));
  flashcard.setAttribute("aria-label", isReviewing ? "Reviewed card" : showFullCard ? "Answer revealed. Drag up if correct or down to review later." : "Reveal the answer");
  setGradeZonesEnabled(!isReviewing && practicePhase === "revealed");
  screens.practice.classList.remove("is-summary");
  practiceSummary.hidden = true;
  practiceContent.hidden = false;
  practiceCardStage.classList.remove("is-guiding-grade");
  swipeRevealHint.classList.add("is-hidden");
  swipeRevealHint.classList.remove("is-fading", "is-attention");
  window.clearTimeout(deniedSwipeFeedbackTimeout);
  flashcard.classList.remove("is-confirming-miss", "is-miss-exit", "is-correct-exit", "is-dragging", "is-drag-snap", "is-denied-jitter", "is-swipe-exit-left", "is-swipe-exit-right", "is-swipe-enter-from-left", "is-swipe-enter-from-right");
  clearFlashcardDragStyles();
  if (entranceAnimation) flashcard.classList.add(entranceAnimation);
  flashcard.disabled = practicePhase === "flipping" || practicePhase === "exiting";
  advancingPractice = flashcard.disabled;
  flashcard.setAttribute("aria-expanded", String(showFullCard));
  updateFlashcardLayout();
  renderSessionProgress();
  if (focusCard) flashcard.focus({ preventScroll: true });
  window.JapaneseCardsTutorial?.onPracticeCard?.(practiceIndex, isReviewing);
}

function renderJapaneseWord(container, card) {
  container.replaceChildren();
  const romaji = document.createElement("span");
  romaji.className = "romaji-word";
  const oneWord = /^[A-Za-z]+(?:['’][A-Za-z]+)*$/.test(card.japanese);
  const oneMeaning = Array.isArray(card.meanings) && card.meanings.length === 1 && card.meanings[0];
  const stem = /^(.*)suru$/i.exec(card.japanese)?.[1];
  const baseTip = stem && card.examples?.flatMap((example) => example.wordMeanings || [])
    .map((word) => word.meaning.match(/(?:Base compound|Verbo base): .+$/)?.[0])
    .find((tip) => tip?.split(": ")[1]?.split(" (")[0].replace(/\s/g, "") === stem);
  appendRomajiTokens(romaji, card.japanese,
    oneWord && oneMeaning ? [{ romaji: card.japanese, meaning: baseTip ? `${oneMeaning} ${baseTip}` : oneMeaning }] : null);
  const hiragana = document.createElement("span");
  hiragana.className = "hiragana-subtext";
  hiragana.textContent = card.hiragana || romajiToHiragana(card.japanese);
  container.append(romaji, hiragana);
}

function renderPracticeAnswer(container, card, meaningIndexes) {
  container.replaceChildren();
  meaningIndexes.forEach((meaningIndex) => {
    const meaning = document.createElement("div");
    meaning.className = "practice-meaning";
    const translation = document.createElement("span");
    translation.className = "practice-translation";
    translation.textContent = card.meanings[meaningIndex] || "";
    meaning.append(translation);
    const exampleBlock = createPracticeExample(card.examples?.[meaningIndex]);
    if (exampleBlock) meaning.append(exampleBlock);
    container.append(meaning);
  });
}

function createPracticeExample(example) {
  if (!example || !(example.romaji || example.hiragana || example.english)) return null;
  const exampleBlock = document.createElement("div");
  exampleBlock.className = "practice-example";
  const exampleRomaji = document.createElement("span");
  exampleRomaji.className = "practice-example-romaji";
  appendRomajiTokens(exampleRomaji, example.romaji || "", example.wordMeanings);
  const exampleHiragana = document.createElement("span");
  exampleHiragana.className = "practice-example-hiragana";
  exampleHiragana.textContent = example.hiragana || romajiToHiragana(example.romaji || "");
  const exampleTranslation = document.createElement("span");
  exampleTranslation.className = "practice-example-translation";
  exampleTranslation.textContent = example.english || "";
  exampleBlock.append(exampleRomaji, exampleHiragana, exampleTranslation);
  return exampleBlock;
}

function drawEnglishPracticeCard(index = practiceIndex) {
  practiceDeck[index] = englishPracticeRun.draw();
}

function meaningInputs() {
  return [...englishMeanings.querySelectorAll(".meaning-translation")];
}

function addMeaningInput(value = "", example = {}) {
  const group = document.createElement("div");
  group.className = "meaning-entry-group";
  const input = document.createElement("input");
  input.type = "text";
  input.name = "meanings";
  input.className = "meaning-translation";
  input.placeholder = "Another meaning";
  input.value = value;
  const exampleFields = document.createElement("div");
  exampleFields.className = "meaning-example-fields";
  const fields = [
    ["romaji", "Example (romaji)"],
    ["hiragana", "Example (hiragana)"],
    ["english", "Example translation"],
  ];
  fields.forEach(([field, placeholder]) => {
    const exampleInput = document.createElement("input");
    exampleInput.type = "text";
    exampleInput.className = `meaning-example-${field}`;
    exampleInput.placeholder = placeholder;
    exampleInput.setAttribute("aria-label", `${placeholder} for ${value || "meaning"}`);
    exampleInput.autocomplete = "off";
    exampleInput.value = example[field] || (field === "hiragana" ? romajiToHiragana(example.romaji || "") : "");
    if (field === "hiragana") exampleInput.dataset.manuallyEdited = example.hiragana ? "true" : "false";
    exampleFields.append(exampleInput);
  });
  group.append(input, exampleFields);
  englishMeanings.append(group);
  setupExampleFields(group, null, example);
  return input;
}

function resetMeaningInputs(values = [""], examples = []) {
  englishMeanings.replaceChildren();
  const first = addMeaningInput(values[0] || "", examples[0] || {});
  values.slice(1).forEach((value, index) => addMeaningInput(value, examples[index + 1] || {}));
  if (!first.id) first.id = "english-translation";
}

function renderSessionProgress() {
  const total = practiceTarget;
  const state = getSessionProgressState(total, practiceIndex, reviewIndex, shownPracticeIndices, answerRevealed);
  const shown = state.shownCount;
  const remaining = total - practiceIndex;
  const progressMarker = document.createElement("span");
  progressMarker.className = "progress-current-marker";
  progressMarker.textContent = answerRevealed ? "Grade" : "Guess";
  progressMarker.style.left = `${state.guessPosition}%`;
  progressMarker.setAttribute("aria-hidden", "true");

  progressPoints.replaceChildren();
  state.points.forEach((pointState) => {
    const { index } = pointState;
    const position = total === 1 ? 50 : (index / (total - 1)) * 100;
    const point = document.createElement("button");
    point.type = "button";
    point.className = "progress-point";
    point.style.left = `${position}%`;
    point.disabled = !pointState.isShown;
    point.setAttribute("aria-label", index === practiceIndex
      ? `Current card ${index + 1} of ${total}${answerRevealed ? ", answer revealed" : ", guess this card"}`
      : `Review card ${index + 1} of ${total}`);
    if (pointState.isDark) point.classList.add("is-reached");
    if (pointState.isReviewRange) point.classList.add("is-review-range");
    if (pointState.isCurrent) {
      point.classList.add("is-current");
      point.setAttribute("aria-current", "step");
      if (pointState.isGuessing) point.classList.add("is-guessing");
    }
    if (pointState.isReviewing) point.classList.add("is-reviewing");
    point.addEventListener("click", () => reviewPracticeCard(index));
    progressPoints.append(point);
  });
  progressPoints.append(progressMarker);
  progressFill.style.width = `${state.darkPosition}%`;
  progressReviewFill.style.left = `${state.reviewPosition}%`;
  progressReviewFill.style.width = `${state.reviewWidth}%`;
  progressTrack.setAttribute("aria-label", `Session progress, card ${shown} of ${total}. Click a shown dot to review it. The marker shows the current card.`);
  cardsRemaining.textContent = `${remaining} ${remaining === 1 ? "card" : "cards"} left`;
}

function revealAnswer() {
  if (reviewIndex !== null || practicePhase !== "guessing") return;
  window.clearTimeout(deniedSwipeFeedbackTimeout);
  answerRevealed = true;
  practicePhase = "flipping";
  const generation = ++flipGeneration;
  flashcard.classList.remove("is-render-reset");
  void flashcardInner.offsetWidth;
  flashcard.classList.add("is-flipped");
  flashcard.disabled = true;
  advancingPractice = true;
  updateFlashcardLayout();
  flashcard.classList.remove("is-denied-jitter");
  if (!swipeRevealHint.classList.contains("is-hidden")) {
    swipeRevealHint.classList.remove("is-attention");
    swipeRevealHint.classList.add("is-fading");
    window.setTimeout(() => {
      swipeRevealHint.classList.add("is-hidden");
      swipeRevealHint.classList.remove("is-fading");
    }, 1000);
  }
  if (prefersReducedPracticeMotion()) {
    finishFlip(generation);
  } else {
    window.clearTimeout(flipUnlockTimer);
    flipUnlockTimer = window.setTimeout(() => finishFlip(generation), 450);
  }
  renderSessionProgress();
}

function finishFlip(generation) {
  if (generation !== flipGeneration || practicePhase !== "flipping") return;
  window.clearTimeout(flipUnlockTimer);
  flipUnlockTimer = null;
  practicePhase = "revealed";
  revealHint.hidden = true;
  flashcard.disabled = false;
  advancingPractice = false;
  flashcardFront.setAttribute("aria-hidden", "true");
  flashcardBack.setAttribute("aria-hidden", "false");
  flashcard.setAttribute("aria-expanded", "true");
  flashcard.setAttribute("aria-label", "Answer revealed. Drag up if correct or down to review later.");
  const entry = practiceDeck[practiceIndex];
  practiceAnnouncement.textContent = sessionDirection === "english" ? entry?.card?.japanese : entry?.meanings?.join("; ");
  setGradeZonesEnabled(reviewIndex === null);
  renderSessionProgress();
  window.JapaneseCardsTutorial?.onPracticeReveal?.(practiceIndex);
}

flashcardInner.addEventListener("transitionend", (event) => {
  if (event.target === flashcardInner && event.propertyName === "transform" && practicePhase === "flipping") finishFlip(flipGeneration);
});

function cancelPracticeTimers() {
  flipGeneration += 1;
  practiceAdvanceGeneration += 1;
  window.clearTimeout(flipUnlockTimer);
  window.clearTimeout(practiceAdvanceTimer);
  flipUnlockTimer = null;
  practiceAdvanceTimer = null;
  practiceAdvanceAfterExitDialog = null;
  practiceFinale.hidden = true;
  practiceConfetti.replaceChildren();
  flashcardDrag = null;
  summaryTouch = null;
}

function schedulePracticeAdvance(callback, delay) {
  const generation = ++practiceAdvanceGeneration;
  practiceAdvanceTimer = window.setTimeout(() => {
    if (generation !== practiceAdvanceGeneration || screens.practice.hidden) return;
    practiceAdvanceTimer = null;
    if (practiceExitDialog.open) {
      practiceAdvanceAfterExitDialog = callback;
      return;
    }
    callback();
  }, delay);
}

function setGradeZonesEnabled(enabled) {
  correctDropZone.disabled = !enabled;
  laterDropZone.disabled = !enabled;
}

function prefersReducedPracticeMotion() {
  return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

function commitCurrentGrade(grade) {
  if (reviewIndex !== null || practicePhase !== "revealed" || attemptGrades[practiceIndex] !== null) return false;
  const entry = practiceDeck[practiceIndex];
  if (!entry) return false;
  wordPopupBlocksCardAdvance = false;
  hideWordTranslationPopup();
  const card = sessionDirection === "english" ? entry.card : entry;
  attemptGrades[practiceIndex] = grade;
  commitLearning(card, grade);
  return true;
}

function gradePracticeCard(grade, releaseY = 0, releaseSpeed = 0) {
  if (!commitCurrentGrade(grade)) return false;
  const correct = grade === "correct";
  const reducedMotion = prefersReducedPracticeMotion();
  practicePhase = "exiting";
  advancingPractice = true;
  flashcardDrag = null;
  flashcard.disabled = true;
  setGradeZonesEnabled(false);
  practiceCardStage.classList.remove("is-guiding-grade");
  correctDropZone.classList.remove("is-drop-approaching");
  laterDropZone.classList.remove("is-drop-approaching");
  flashcard.classList.remove("is-dragging", "is-drag-snap", "is-denied-jitter");
  flashcard.style.setProperty("--drag-y", `${releaseY}px`);
  const carry = reducedMotion ? 0 : Math.min(correct ? 180 : 110, releaseSpeed * (correct ? 114 : 66));
  flashcard.style.setProperty("--release-carry", `${Math.round(carry)}px`);
  navigator.vibrate?.(correct ? [170, 100, 55] : 65);
  if (correct) {
    flashcard.classList.add("is-correct-exit");
    schedulePracticeAdvance(finishPracticeAdvance, reducedMotion ? 330 : 390);
  } else {
    flashcard.classList.add("is-confirming-miss");
    schedulePracticeAdvance(() => {
      flashcard.classList.add("is-miss-exit");
      schedulePracticeAdvance(finishPracticeAdvance, reducedMotion ? 0 : 320);
    }, reducedMotion ? 150 : 510);
  }
  return true;
}

function reviewPracticeCard(index) {
  if (advancingPractice || !shownPracticeIndices.has(index)) return;
  reviewIndex = index === practiceIndex ? null : index;
  renderPracticeCard();
}

function advanceReview(entranceAnimation = "") {
  if (reviewIndex === null) return;
  reviewIndex = nextReviewIndex(reviewIndex, practiceIndex);
  renderPracticeCard(entranceAnimation);
}

function handleFlashcardAction() {
  if (flashcard.disabled || reviewIndex !== null) return;
  if (practicePhase === "guessing") {
    revealAnswer();
  } else if (practicePhase === "revealed") {
    flashcard.classList.remove("is-denied-jitter");
    practiceCardStage.classList.remove("is-guiding-grade");
    void flashcard.offsetWidth;
    flashcard.classList.add("is-denied-jitter");
    practiceCardStage.classList.add("is-guiding-grade");
  }
}

function finishPracticeAdvance(entranceAnimation = "is-swipe-enter-from-right") {
  if (window.JapaneseCardsTutorial?.beforePracticeAdvance?.(() => finishPracticeAdvance(entranceAnimation))) return;
  if (practiceIndex === practiceTarget - 1) {
    if (prefersReducedPracticeMotion()) {
      renderPracticeSummary();
    } else {
      practiceFinale.hidden = false;
      schedulePracticeAdvance(renderPracticeSummary, 760);
    }
    return;
  }
  practiceIndex += 1;
  reviewIndex = null;
  answerRevealed = false;
  practicePhase = "guessing";
  renderPracticeCard(entranceAnimation, true);
}

function pickPracticeFinishLabel() {
  const labels = [
    ["Let's go!", "🚄"], ["So good!", "✨"], ["Tasty!", "🍡"], ["Dance dance dance!", "🪩"],
    ["Nothing will stop me! 💪", ""], ["Look at me go!", "🪁"], ["On a roll!", "🍣"],
    ["That felt good!", "🌸"], ["Keep it rolling!", "🎲"], ["More, please!", "🍵"],
  ];
  return labels[Math.floor(Math.random() * labels.length)];
}

function playPracticeConfetti() {
  if (prefersReducedPracticeMotion() || !practiceConfetti.animate) return;
  const colors = ["#537253", "#95a445", "#d5981b", "#db6154", "#b56393", "#458f92"];
  const origins = [[17, 26], [82, 36], [51, 15], [20, 67], [80, 72], [39, 43], [83, 16], [15, 85], [59, 83]];
  origins.forEach(([left, top], burstIndex) => {
    const delay = burstIndex * 115;
    const burst = document.createElement("div");
    burst.className = "confetti-burst";
    burst.style.left = `${left}%`;
    burst.style.top = `${top}%`;
    burst.style.color = colors[burstIndex % colors.length];
    practiceConfetti.append(burst);

    const ring = document.createElement("span");
    ring.className = "confetti-ring";
    burst.append(ring);
    ring.animate([
      { transform: "scale(.2)", opacity: 0 },
      { offset: .16, opacity: .75 },
      { transform: "scale(3.2)", opacity: 0 },
    ], { delay, duration: 620, fill: "both", easing: "ease-out" });

    const rotation = Math.random() * Math.PI * 2;
    for (let index = 0; index < 16; index += 1) {
      const piece = document.createElement("span");
      piece.className = "confetti-piece";
      piece.style.backgroundColor = colors[(burstIndex + index) % colors.length];
      burst.append(piece);
      const angle = rotation + (index + Math.random() * .65) * Math.PI / 8;
      const distance = 7 + Math.random() * 16;
      const x = Math.cos(angle) * distance;
      const y = Math.sin(angle) * distance;
      const spin = (180 + Math.random() * 450) * (index % 2 === 0 ? 1 : -1);
      piece.animate([
        { transform: "translate(0, 0) rotate(0deg) scale(.3)", opacity: 0, easing: "cubic-bezier(.13,.62,.28,1)" },
        { offset: .12, opacity: 1 },
        { offset: .5, transform: `translate(${x}vmin, ${y}vmin) rotate(${spin / 2}deg)`, opacity: .95 },
        { transform: `translate(${x * 1.18}vmin, ${y * 1.18 + 10}vmin) rotate(${spin}deg) scale(.45)`, opacity: 0 },
      ], { delay, duration: 920 + Math.random() * 470, fill: "both" });
    }

    const lifetime = burst.animate([
      { opacity: 1 },
      { offset: .65, opacity: 1 },
      { opacity: 0 },
    ], { delay, duration: 1450 });
    lifetime.onfinish = () => burst.remove();
  });
}

function renderPracticeSummary() {
  cancelPracticeTimers();
  wordPopupBlocksCardAdvance = false;
  hideWordTranslationPopup();
  practicePhase = "summary";
  const correct = attemptGrades.filter((grade) => grade === "correct").length;
  summaryCorrect.textContent = `${correct} / ${practiceTarget} correct`;
  const [finishLabel, finishIcon] = pickPracticeFinishLabel();
  summaryBackButton.textContent = finishLabel;
  if (finishIcon) {
    const icon = document.createElement("span");
    icon.className = "summary-return-icon";
    icon.setAttribute("aria-hidden", "true");
    icon.textContent = finishIcon;
    summaryBackButton.append(icon);
  }
  summaryMissedList.replaceChildren();
  const missed = attemptGrades.flatMap((grade, index) => grade === "incorrect" ? [{ entry: practiceDeck[index], index }] : []);
  if (!missed.length) {
    const item = document.createElement("li");
    item.textContent = "No failed cards.";
    summaryMissedList.append(item);
  } else {
    missed.forEach(({ entry, index }) => {
      const card = sessionDirection === "english" ? entry.card : entry;
      const prompt = sessionDirection === "english" ? entry.meaning : card.japanese;
      const answer = sessionDirection === "english" ? `${card.japanese} (${card.hiragana})` : card.meanings.join(" · ");
      const item = document.createElement("li");
      item.dataset.attemptIndex = String(index);
      const toggle = document.createElement("button");
      toggle.type = "button";
      toggle.className = "summary-translation-toggle";
      toggle.setAttribute("aria-expanded", "false");
      const promptNode = document.createElement("strong");
      promptNode.textContent = prompt;
      const answerNode = document.createElement("span");
      answerNode.textContent = answer;
      answerNode.className = "summary-translation";
      answerNode.id = `summary-translation-${index}`;
      answerNode.setAttribute("aria-hidden", "true");
      toggle.setAttribute("aria-controls", answerNode.id);
      toggle.append(promptNode, answerNode);
      item.append(toggle);
      summaryMissedList.append(item);
    });
  }
  practiceContent.hidden = true;
  screens.practice.classList.add("is-summary");
  practiceSummary.hidden = false;
  summaryMissedList.scrollTop = 0;
  const perfect = practiceTarget > 0 && correct === practiceTarget && missed.length === 0;
  navigator.vibrate?.(perfect ? [210, 75, 135, 85, 360] : 180);
  if (perfect) playPracticeConfetti();
  window.JapaneseCardsTutorial?.onPracticeSummary?.();
}

function toggleSummaryTranslation(button) {
  const expanded = button.getAttribute("aria-expanded") !== "true";
  button.setAttribute("aria-expanded", String(expanded));
  button.querySelector(".summary-translation").setAttribute("aria-hidden", String(!expanded));
}

function startSummaryTouch(event) {
  const touch = event.touches[0];
  if (event.touches.length !== 1) {
    summaryTouch = null;
    return;
  }
  summaryTouch = {
    id: touch.identifier,
    x: touch.clientX,
    y: touch.clientY,
    lastRow: event.target.closest(".summary-translation-toggle"),
    swept: false,
    visited: new Set(),
  };
}

function moveSummaryTouch(event) {
  if (!summaryTouch || event.touches.length !== 1) return;
  const touch = event.touches[0];
  if (touch.identifier !== summaryTouch.id) return;
  if (Math.hypot(touch.clientX - summaryTouch.x, touch.clientY - summaryTouch.y) < 8 && !summaryTouch.swept) return;
  summaryTouch.swept = true;
  const row = document.elementFromPoint(touch.clientX, touch.clientY)?.closest(".summary-translation-toggle");
  for (const button of [summaryTouch.lastRow, row]) {
    if (!button || summaryTouch.visited.has(button)) continue;
    toggleSummaryTranslation(button);
    summaryTouch.visited.add(button);
  }
  summaryTouch.lastRow = row;
}

function endSummaryTouch(event) {
  if (summaryTouch?.swept && event.cancelable) event.preventDefault();
  summaryTouch = null;
}

function clearFlashcardDragStyles() {
  flashcard.style.removeProperty("--drag-x");
  flashcard.style.removeProperty("--drag-y");
  flashcard.style.removeProperty("--release-carry");
  flashcard.style.removeProperty("--drag-rotation");
  flashcard.style.removeProperty("--drag-opacity");
  flashcard.style.removeProperty("--flashcard-drag-bg");
  correctDropZone.classList.remove("is-drop-approaching");
  laterDropZone.classList.remove("is-drop-approaching");
}

function resetFlashcardDrag() {
  flashcardDrag = null;
  flashcard.classList.remove("is-dragging");
  flashcard.classList.add("is-drag-snap");
  clearFlashcardDragStyles();
  window.setTimeout(() => flashcard.classList.remove("is-drag-snap"), 200);
}

function currentFlashcardScrollArea() {
  return flashcardScrollAreas[flashcard.classList.contains("is-flipped") ? 1 : 0];
}

function updateFlashcardLayout() {
  const area = currentFlashcardScrollArea();
  if (!area) return;
  const contentHeight = area.firstElementChild.offsetHeight;
  flashcardFrame.style.setProperty("--card-copy-height", `${contentHeight}px`);
  const visibleHeight = area.clientHeight;
  const scrollLimit = area.scrollHeight - visibleHeight;
  // The answer's entrance transform can extend scrollHeight without overflowing the layout.
  flashcardScrollbar.hidden = visibleHeight === 0 || contentHeight - visibleHeight <= 1;
  if (flashcardScrollbar.hidden) return;
  flashcardScrollbar.max = String(scrollLimit);
  flashcardScrollbar.value = String(area.scrollTop);
  flashcardScrollbar.setAttribute("aria-controls", area.id);
  const thumbHeight = Math.min(visibleHeight, Math.max(28, visibleHeight ** 2 / area.scrollHeight));
  flashcardScrollbar.style.setProperty("--thumb-height", `${Math.round(thumbHeight)}px`);
}

function startFlashcardDrag(event) {
  if (!event.isPrimary || (event.pointerType === "mouse" && event.button !== 0) || advancingPractice) return;
  lastPointerType = event.pointerType;
  window.clearTimeout(deniedSwipeFeedbackTimeout);
  const rect = flashcard.getBoundingClientRect();
  flashcardDrag = {
    pointerId: event.pointerId,
    startTarget: event.target,
    startX: event.clientX,
    startY: event.clientY,
    verticalSamples: [{ y: event.clientY, time: event.timeStamp }],
    width: rect.width || 320,
    gradeThreshold: flashcardGradeThreshold(rect),
    axis: null,
    dragging: false,
  };
}

function moveFlashcardDrag(event) {
  if (!flashcardDrag || event.pointerId !== flashcardDrag.pointerId) return;
  const deltaX = event.clientX - flashcardDrag.startX;
  const deltaY = event.clientY - flashcardDrag.startY;
  if (!flashcardDrag.axis) {
    if (Math.max(Math.abs(deltaX), Math.abs(deltaY)) < 8) return;
    if (Math.abs(deltaX) >= Math.abs(deltaY)) flashcardDrag.axis = "horizontal";
    else if (reviewIndex === null && practicePhase === "revealed") flashcardDrag.axis = "vertical";
    else return;
    flashcardDrag.dragging = true;
    flashcard.setPointerCapture(event.pointerId);
    flashcard.classList.remove("is-swipe-enter-from-left", "is-swipe-enter-from-right", "is-drag-snap", "is-denied-jitter");
    practiceCardStage.classList.remove("is-guiding-grade");
    flashcard.classList.add("is-dragging");
  }
  const horizontalRatio = deltaX / flashcardDrag.width;
  if (flashcardDrag.axis === "horizontal") {
    flashcard.style.setProperty("--drag-x", `${deltaX}px`);
    flashcard.style.setProperty("--drag-rotation", `${Math.max(-9, Math.min(9, horizontalRatio * 16))}deg`);
  } else {
    const samples = flashcardDrag.verticalSamples;
    samples.push({ y: event.clientY, time: event.timeStamp });
    if (samples.length > 12) samples.shift();
    const ratio = Math.min(1, Math.abs(deltaY) / flashcardDrag.gradeThreshold);
    flashcard.style.setProperty("--drag-y", `${deltaY}px`);
    flashcard.style.setProperty("--drag-opacity", String(deltaY > 0 ? 1 - ratio * 0.32 : 1));
    const tint = deltaY < 0 ? "202, 228, 193" : "239, 191, 184";
    flashcard.style.setProperty("--flashcard-drag-bg", `rgba(${tint}, ${ratio * 0.54})`);
    correctDropZone.classList.toggle("is-drop-approaching", deltaY < 0 && ratio > 0.15);
    laterDropZone.classList.toggle("is-drop-approaching", deltaY > 0 && ratio > 0.15);
    return;
  }
  if (reviewIndex === null && practicePhase === "guessing" && deltaX < 0) {
    const redTint = Math.min(0.38, Math.abs(horizontalRatio) * 0.75);
    flashcard.style.setProperty("--flashcard-drag-bg", `rgba(194, 54, 47, ${redTint})`);
  } else {
    flashcard.style.removeProperty("--flashcard-drag-bg");
  }
}

function flashcardGradeThreshold(rect) {
  return Math.min(100, Math.max(64, rect.height * 0.22));
}

function transitionFlashcardSwipe(direction, updateCard) {
  if (advancingPractice) return false;
  advancingPractice = true;
  flashcard.disabled = true;
  setGradeZonesEnabled(false);
  flashcard.classList.remove("is-dragging", "is-drag-snap", "is-swipe-enter-from-left", "is-swipe-enter-from-right");
  clearFlashcardDragStyles();
  flashcard.classList.add(direction < 0 ? "is-swipe-exit-left" : "is-swipe-exit-right");
  schedulePracticeAdvance(updateCard, prefersReducedPracticeMotion() ? 0 : 190);
  return true;
}

function navigateWithFlashcardSwipe(direction) {
  if (direction < 0) {
    if (reviewIndex === null || reviewIndex >= practiceIndex) return false;
    return transitionFlashcardSwipe(direction, () => advanceReview("is-swipe-enter-from-right"));
  }

  const currentIndex = reviewIndex ?? practiceIndex;
  if (currentIndex <= 0) return false;
  return transitionFlashcardSwipe(direction, () => {
    reviewIndex = currentIndex - 1;
    renderPracticeCard("is-swipe-enter-from-left");
  });
}

function showSwipeDeniedFeedback() {
  const phase = practicePhase;
  if (phase === "guessing") {
    swipeRevealHint.classList.remove("is-hidden", "is-fading");
    swipeRevealHint.classList.add("is-attention");
  }
  resetFlashcardDrag();
  window.clearTimeout(deniedSwipeFeedbackTimeout);
  deniedSwipeFeedbackTimeout = window.setTimeout(() => {
    if (practicePhase !== phase || reviewIndex !== null || flashcard.disabled) return;
    flashcard.classList.remove("is-drag-snap");
    if (phase === "revealed") handleFlashcardAction();
    else flashcard.classList.add("is-denied-jitter");
  }, 185);
}

function flashcardReleaseSpeed(samples, event, direction) {
  const last = samples.at(-1);
  if (!last || event.timeStamp - last.time >= 90) return 0;
  const start = samples.find(sample => event.timeStamp - sample.time <= 90 && sample.time < last.time)
    ?? samples.at(-2);
  if (!start || !(start.time < event.timeStamp)) return 0;
  const elapsed = Math.max(16, event.timeStamp - start.time);
  return Math.max(0, direction * (event.clientY - start.y) / elapsed);
}

function endFlashcardDrag(event) {
  if (!flashcardDrag || event.pointerId !== flashcardDrag.pointerId) return;
  const { dragging, startX, startY, axis, startTarget, width, gradeThreshold, verticalSamples } = flashcardDrag;
  flashcardDrag = null;
  const startedOnRomajiToken = startTarget instanceof Element && startTarget.closest(".romaji-token");
  const deltaX = event.clientX - startX;
  const deltaY = event.clientY - startY;
  if (!dragging) {
    if (event.pointerType === "touch" && Math.max(Math.abs(deltaX), Math.abs(deltaY)) < 8) {
      handleFlashcardTap(event, startedOnRomajiToken);
    }
    return;
  }

  if (wordPopupBlocksCardAdvance && !startedOnRomajiToken) {
    wordPopupBlocksCardAdvance = false;
    suppressFlashcardClick = true;
    window.clearTimeout(suppressFlashcardClickTimeout);
    suppressFlashcardClickTimeout = window.setTimeout(() => { suppressFlashcardClick = false; }, 0);
    resetFlashcardDrag();
    return;
  }

  suppressFlashcardClick = true;
  window.clearTimeout(suppressFlashcardClickTimeout);
  suppressFlashcardClickTimeout = window.setTimeout(() => { suppressFlashcardClick = false; }, 0);

  const horizontalThreshold = Math.max(60, width * 0.18);
  if (axis === "vertical") {
    if (Math.abs(deltaY) >= gradeThreshold) {
      const direction = Math.sign(deltaY);
      const releaseSpeed = flashcardReleaseSpeed(verticalSamples, event, direction);
      if (gradePracticeCard(direction < 0 ? "correct" : "incorrect", deltaY, releaseSpeed)) return;
    }
    resetFlashcardDrag();
    return;
  }
  if (axis === "horizontal" && Math.abs(deltaX) >= horizontalThreshold) {
    if (deltaX < 0 && reviewIndex === null && (practicePhase === "guessing" || practicePhase === "revealed")) {
      showSwipeDeniedFeedback();
      return;
    }
    if (navigateWithFlashcardSwipe(deltaX < 0 ? -1 : 1)) return;
  }
  resetFlashcardDrag();
}

function cancelFlashcardDrag(event) {
  if (!flashcardDrag || event.pointerId !== flashcardDrag.pointerId) return;
  const startedOutsideRomajiToken = !(flashcardDrag.startTarget instanceof Element
    && flashcardDrag.startTarget.closest(".romaji-token"));
  if (flashcardDrag.dragging) {
    suppressFlashcardClick = true;
    window.clearTimeout(suppressFlashcardClickTimeout);
    suppressFlashcardClickTimeout = window.setTimeout(() => { suppressFlashcardClick = false; }, 0);
  }
  if (startedOutsideRomajiToken && wordTranslationPopup.hidden) wordPopupBlocksCardAdvance = false;
  resetFlashcardDrag();
}

function handleFlashcardClick(event) {
  // Touch taps run on pointerup so the next card responds even if a swipe suppresses the click.
  if (event.pointerType === "touch" || (!event.pointerType && lastPointerType === "touch" && event.detail > 0)) {
    event.stopPropagation();
    return;
  }
  if (suppressFlashcardClick) {
    suppressFlashcardClick = false;
    window.clearTimeout(suppressFlashcardClickTimeout);
    event.preventDefault();
    return;
  }
  const token = event.target instanceof Element ? event.target.closest(".romaji-token") : null;
  handleFlashcardTap(event, token);
}

function handleFlashcardTap(event, token) {
  if (wordPopupBlocksCardAdvance && !token) {
    wordPopupBlocksCardAdvance = false;
    hideWordTranslationPopup();
    event.preventDefault();
    event.stopPropagation();
    return;
  }
  if (token && (answerRevealed || reviewIndex !== null)) {
    event.preventDefault();
    event.stopPropagation();
    const mode = lastPointerType === "mouse" ? "hover" : "anchor";
    wordPopupBlocksCardAdvance = mode === "anchor";
    showWordTranslation(token, mode, event.clientX, event.clientY);
    return;
  }
  handleFlashcardAction();
}

function handlePracticeGradeAction(event) {
  const dismissOnly = gradePopupDismissTap || wordPopupBlocksCardAdvance || !wordTranslationPopup.hidden;
  gradePopupDismissTap = false;
  if (dismissOnly) {
    wordPopupBlocksCardAdvance = false;
    hideWordTranslationPopup();
    event.preventDefault();
    return;
  }
  gradePracticeCard(event.currentTarget === correctDropZone ? "correct" : "incorrect");
}

flashcard.addEventListener("pointerover", (event) => {
  if (event.pointerType !== "mouse" || (!answerRevealed && reviewIndex === null)) return;
  const token = event.target instanceof Element ? event.target.closest(".romaji-token") : null;
  if (token) showWordTranslation(token, "hover", event.clientX, event.clientY);
});

document.addEventListener("pointermove", (event) => {
  if (event.pointerType !== "mouse" || activePopupMode !== "hover" || !activeRomajiToken) return;
  const token = event.target instanceof Element ? event.target.closest(".romaji-token") : null;
  if (token && token !== activeRomajiToken && flashcard.contains(token)) {
    showWordTranslation(token, "hover", event.clientX, event.clientY);
    return;
  }
  const rect = activeRomajiToken.getBoundingClientRect();
  const margin = 8;
  const outside = event.clientX < rect.left - margin || event.clientX > rect.right + margin
    || event.clientY < rect.top - margin || event.clientY > rect.bottom + margin;
  if (outside) {
    hideWordTranslationPopup();
    return;
  }
  activePopupPointer = { x: event.clientX, y: event.clientY };
  if (!wordTranslationPopup.hidden) positionWordTranslationPopup(event.clientX, event.clientY);
});

document.addEventListener("pointerdown", (event) => {
  lastPointerType = event.pointerType;
  const token = event.target instanceof Element ? event.target.closest(".romaji-token") : null;
  const popup = event.target instanceof Element ? event.target.closest(".word-translation-popup") : null;
  if (activePopupMode === "editor" && !popup) hideWordTranslationPopup();
  if (event.pointerType !== "mouse" && !token && !popup) {
    if (!flashcard.contains(event.target)) wordPopupBlocksCardAdvance = false;
    hideWordTranslationPopup();
  }
});

document.addEventListener("click", (event) => {
  if (activePopupMode === "editor" && event.target === activeRomajiToken) return;
  const token = event.target instanceof Element ? event.target.closest(".romaji-token") : null;
  if (!token) {
    wordPopupBlocksCardAdvance = false;
    hideWordTranslationPopup();
  }
});

startButton.addEventListener("click", startPractice);
sessionOptions.forEach((button) => button.addEventListener("click", () => {
  selectedSessionSize = button.dataset.sessionSize === "all" ? "all" : Number(button.dataset.sessionSize);
  sessionOptions.forEach((option) => {
    const isSelected = option === button;
    option.classList.toggle("is-selected", isSelected);
    option.setAttribute("aria-pressed", String(isSelected));
  });
}));
function startAddingWord() {
  cardForm.reset();
  resetMeaningInputs();
  editingCardIndex = null;
  formReturnScreen = "home";
  hiraganaManuallyEdited = false;
  addFeedback.hidden = true;
  window.clearTimeout(addFeedbackTimeout);
  formTitle.textContent = "Add a new Card";
  formSubmitButton.textContent = "Add";
  cancelEditButton.hidden = true;
  backToLearningButton.hidden = false;
  enterHint.hidden = false;
  closeDeckMenu();
  showScreen("add");
  japaneseInput.focus();
}

async function openDefaultDecks() {
  if (!screens.deck.hidden) deckFeatureReturnScreen = "deck";
  closeDeckMenu();
  showScreen("defaults");
  void refreshDriveDecks();
  defaultDeckList.replaceChildren();
  defaultDecksCount.textContent = "";
  defaultDecksStatus.textContent = "Loading available decks…";
  try {
    const response = await fetch("decks/manifest.json", { cache: "no-cache" });
    if (!response.ok) throw new Error(`Deck catalog request failed (${response.status}).`);
    const catalog = await response.json();
    if (!Array.isArray(catalog.decks) || catalog.decks.length === 0) {
      throw new Error("No default decks are available yet.");
    }
    const spanish = sessionStorage.getItem("japanese-cards.current-language") === "es";
    const decks = spanish ? catalog.decks.map((deck) => ({
      ...deck,
      name: `Más comunes - ${deck.count.toLocaleString("es-ES")}${deck.spanishFile ? "" : " (en inglés)"}`,
      file: deck.spanishFile || deck.file,
    })) : catalog.decks;
    renderDefaultDecks(decks);
    defaultDecksStatus.textContent = "";
  } catch (error) {
    defaultDecksStatus.textContent = defaultDeckErrorMessage("decks/manifest.json", error);
    const retryButton = document.createElement("button");
    retryButton.className = "secondary-button default-deck-retry";
    retryButton.type = "button";
    retryButton.textContent = "Try again";
    retryButton.addEventListener("click", openDefaultDecks, { once: true });
    defaultDeckList.replaceChildren(retryButton);
    console.error("Unable to load default deck catalog:", error);
  } finally {
    const importButton = document.createElement("button");
    importButton.className = "default-deck-option own-deck-option";
    importButton.type = "button";
    importButton.textContent = "Import from device storage";
    importButton.addEventListener("click", () => importFile.click());
    defaultDeckList.append(importButton);
  }
}

async function refreshDriveDecks() {
  const request = ++driveDeckListRequest;
  const section = document.querySelector("#drive-decks");
  const list = document.querySelector("#drive-deck-options");
  const status = document.querySelector("#drive-decks-status");
  section.hidden = false;
  if (!deckSync?.needsDeckList()) {
    list.replaceChildren();
    status.textContent = "No synced decks. Set up Google Drive sync in Settings.";
    return;
  }
  status.textContent = "Loading Google Drive decks…";
  try {
    const result = await deckSync.listDecks();
    if (request !== driveDeckListRequest || !result) return;
    const dateFormat = new Intl.DateTimeFormat(document.documentElement.lang, { dateStyle: "medium", timeStyle: "short" });
    const options = result.decks.filter(deck => isValidDeckId(deck.deckId)).map(deck => {
      const option = document.createElement("button");
      option.className = "default-deck-option";
      option.type = "button";
      option.dataset.deckId = deck.deckId;
      const name = deck.name?.trim();
      const hasName = name && name.toLowerCase() !== "japancards deck";
      if (hasName) {
        const title = document.createElement("strong");
        title.textContent = name;
        option.append(title);
      }
      const count = document.createElement(hasName ? "span" : "strong");
      count.textContent = `${deck.cardCount} ${deck.cardCount === 1 ? "card" : "cards"}`;
      const updated = document.createElement("span");
      const timestamp = Date.parse(deck.updatedAt);
      if (Number.isFinite(timestamp)) {
        const time = document.createElement("time");
        time.dateTime = deck.updatedAt;
        time.textContent = dateFormat.format(timestamp);
        updated.append("Last updated ", time);
      } else {
        updated.textContent = "Last update unavailable";
      }
      option.append(count, updated);
      option.addEventListener("click", () => { void loadDriveDeck(deck.deckId); });
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "drive-deck-trash";
      remove.setAttribute("aria-label", "Move this deck to Google Drive Trash");
      remove.title = "Move this deck to Google Drive Trash";
      remove.append(document.querySelector("#trash-icon").content.cloneNode(true));
      remove.addEventListener("click", async () => {
        if (!await confirmAction(driveTrashDialog, "trash")) return;
        option.disabled = remove.disabled = true;
        try {
          await deckSync?.trashDeck(deck.deckId);
          await refreshDriveDecks();
        } catch (error) {
          if (error.status === 404) await refreshDriveDecks();
          else status.textContent = "The deck could not be moved to Trash. Try again.";
        } finally {
          option.disabled = remove.disabled = false;
        }
      });
      const row = document.createElement("div");
      row.className = "drive-deck-row";
      row.append(option, remove);
      return row;
    });
    list.replaceChildren(...options);
    status.textContent = options.length ? "" : "No decks in Google Drive yet.";
  } catch {
    if (request === driveDeckListRequest) status.textContent = "Google Drive decks could not be loaded.";
  }
}

async function loadDriveDeck(deckId) {
  if (driveDeckLoadInProgress) return;
  driveDeckLoadInProgress = true;
  const status = document.querySelector("#drive-decks-status");
  try {
    const result = await deckSync.getDeck(deckId);
    if (screens.defaults.hidden || resetInProgress || !result) return;
    const core = window.JapaneseCardsDeckSyncCore;
    if (!core.validate(result.deck) || result.deck.deckId !== deckId) throw new Error("Invalid Drive deck");
    let importedCards = core.materialize(result.deck);
    if (deckId !== activeDeckId && cards.length > 0 && !await confirmDeckReplacement(importedCards.length)) return;
    importedCards = await prepareSyncDeckLoad(deckId, importedCards, result.name, result.deck);
    if (!importedCards || screens.defaults.hidden || resetInProgress) return;
    if (!saveCards(importedCards, deckId, { loaded: true, name: result.name })) throw new Error("Drive deck storage failed");
    cards = importedCards;
    renderDeckList();
    returnFromDeckFeature();
  } catch {
    status.textContent = "The selected Google Drive deck could not be loaded.";
  } finally { driveDeckLoadInProgress = false; }
}

function renderDefaultDecks(decks) {
  defaultDecksCount.textContent = decks.length === 1 ? "1 available" : `${decks.length} available`;
  const options = document.createElement("div");
  options.id = "starter-deck-options";
  options.className = "starter-deck-options";
  options.setAttribute("role", "group");
  options.setAttribute("aria-label", "Starter decks");
  decks.forEach((deck) => {
    if (typeof deck.id !== "string" || typeof deck.name !== "string" || typeof deck.file !== "string" || !Number.isInteger(deck.count) || deck.count < 1) return;
    const button = document.createElement("button");
    button.className = "default-deck-option";
    button.type = "button";
    const name = document.createElement("strong");
    name.textContent = deck.name;
    const description = document.createElement("span");
    description.textContent = `${deck.count} ${deck.count === 1 ? "card" : "cards"}`;
    button.append(name, description);
    button.addEventListener("click", () => requestDefaultDeckLoad(deck, button));
    options.append(button);
  });
  defaultDeckList.replaceChildren(options);
}

function requestDefaultDeckLoad(deck, trigger) {
  pendingDefaultDeck = deck;
  pendingDefaultDeckTrigger = trigger;
  defaultDeckConfirmTitle.textContent = cards.length ? "Replace your deck?" : "Load this deck?";
  defaultDeckConfirmDescription.textContent = cards.length
    ? `“${deck.name}” contains ${deck.count} cards. It will replace your current deck of ${cards.length} ${cards.length === 1 ? "card" : "cards"}.`
    : `Load “${deck.name}” with ${deck.count} cards?`;
  defaultDeckConfirmWarning.textContent = cards.length
    ? "This cannot be undone. Export a backup first if you want to keep your current cards."
    : "The cards will be saved in this browser.";
  defaultDeckConfirmStatus.textContent = "";
  confirmDefaultDeckLoadButton.textContent = cards.length ? "Replace and load" : "Load deck";
  confirmDefaultDeckLoadButton.disabled = false;
  cancelDefaultDeckLoadButton.disabled = false;
  showScreen("defaultConfirm", () => cancelDefaultDeckLoadButton.focus());
}

function cancelDefaultDeckLoad() {
  if (defaultDeckLoadInProgress) return;
  const trigger = pendingDefaultDeckTrigger;
  pendingDefaultDeck = null;
  pendingDefaultDeckTrigger = null;
  showScreen("defaults", () => trigger?.focus());
}

async function loadDefaultDeck() {
  const deck = pendingDefaultDeck;
  if (!deck || defaultDeckLoadInProgress) return;
  defaultDeckLoadInProgress = true;
  defaultDeckConfirmStatus.textContent = `Loading “${deck.name}”…`;
  confirmDefaultDeckLoadButton.disabled = true;
  confirmDefaultDeckLoadButton.textContent = "Loading…";
  cancelDefaultDeckLoadButton.disabled = true;
  try {
    const response = await fetch(`decks/${deck.file.split("/").map(encodeURIComponent).join("/")}`);
    if (!response.ok) throw new Error(`Deck request failed (${response.status}).`);
    const source = await response.json();
    let importedCards = prepareDefaultDeck(source, deck.count);
    const defaultDeckId = defaultDeckIdentityId(deck.file);
    if (deckSync) {
      importedCards = await prepareSyncDeckLoad(defaultDeckId, importedCards, deck.name);
      if (!importedCards) throw new Error("The new deck could not be saved in this browser.");
    }
    if (!saveCards(importedCards, defaultDeckId, { loaded: true, name: deck.name })) throw new Error("The new deck could not be saved in this browser.");
    cards = importedCards;
    renderDeckList();
    pendingDefaultDeck = null;
    pendingDefaultDeckTrigger = null;
    returnFromDeckFeature();
  } catch (error) {
    defaultDeckConfirmStatus.textContent = `${defaultDeckErrorMessage(`decks/${deck.file}`, error)} Your current deck is unchanged; try again.`;
    confirmDefaultDeckLoadButton.disabled = false;
    confirmDefaultDeckLoadButton.textContent = cards.length ? "Replace and load" : "Load deck";
    cancelDefaultDeckLoadButton.disabled = false;
    console.error("Unable to load default deck:", error);
  } finally {
    defaultDeckLoadInProgress = false;
  }
}

function defaultDeckErrorMessage(resource, error) {
  if (window.location.protocol === "file:") {
    return "This page was opened directly from disk. Open Japanese Cards through a website or local web server to load its JSON decks.";
  }
  const url = new URL(resource, document.baseURI);
  const statusMatch = String(error?.message || "").match(/\((\d{3})\)/);
  if (statusMatch) return `The deck file at ${url.pathname} returned HTTP ${statusMatch[1]}.`;
  return `Could not load ${url.pathname}. Check the connection and try again.`;
}

function startEditingCard(index) {
  const card = cards[index];
  if (!card) return;
  editingDeckScrollTop = wordList.scrollTop;
  editingPageScrollTop = window.scrollY;
  editingCardIndex = index;
  formReturnScreen = "deck";
  hiraganaManuallyEdited = false;
  japaneseInput.value = card.japanese;
  hiraganaInput.value = card.hiragana || romajiToHiragana(card.japanese);
  resetMeaningInputs(card.meanings?.length ? card.meanings : [card.english], card.examples || []);
  formTitle.textContent = "Edit word";
  formSubmitButton.textContent = "Save changes";
  cancelEditButton.hidden = false;
  backToLearningButton.hidden = true;
  enterHint.hidden = true;
  showScreen("add", () => {
    if (editingCardIndex !== index) return;
    englishMeanings.querySelectorAll(".meaning-entry-group").forEach(group => {
      void exampleControllers.get(group)?.inspect();
    });
    japaneseInput.focus();
  });
}

function cancelCardForm() {
  const returnScreen = formReturnScreen;
  const editedIndex = editingCardIndex;
  editingCardIndex = null;
  showScreen(returnScreen, () => {
    if (returnScreen === "deck" && editedIndex !== null) focusDeckCard(editedIndex, false);
  });
}

function focusDeckCard(index, highlight = true) {
  renderDeckList(highlight ? index : -1);
  const row = wordList.children[index + 1];
  wordList.scrollTop = editingDeckScrollTop;
  lastDeckScrollTop = editingDeckScrollTop;
  window.scrollTo(0, editingPageScrollTop);
  row?.querySelector(".edit-word-button")?.focus({ preventScroll: true });
}

wordList.addEventListener("scroll", () => { lastDeckScrollTop = wordList.scrollTop; }, { passive: true });

function compactHiragana(value) {
  return String(value || "").replace(/\s+/g, "");
}

function showAddFeedback(japanese) {
  window.clearTimeout(addFeedbackTimeout);
  addFeedback.textContent = `Added “${japanese}” to your deck.`;
  addFeedback.hidden = false;
  addFeedback.classList.remove("is-visible");
  void addFeedback.offsetWidth;
  addFeedback.classList.add("is-visible");
  addFeedbackTimeout = window.setTimeout(() => {
    addFeedback.classList.remove("is-visible");
    addFeedback.hidden = true;
  }, 2600);
}

function confirmClearDeck() {
  deckFeatureReturnScreen = screens.deck.hidden ? "home" : "deck";
  document.querySelector("#clear-description").textContent = cards.length === 1
    ? "This will delete the 1 card saved in this browser."
    : `This will delete all ${cards.length} cards saved in this browser.`;
  closeDeckMenu();
  showScreen("clear");
}

async function clearDeck() {
  if (deckSync && !await prepareSyncDeckSwitch()) return;
  const id = makeDeckId("custom");
  try {
    writeCurrentDeck([], id, { clear: true });
  } catch {
    window.alert("The saved deck could not be deleted from this browser.");
    return;
  }
  cards = [];
  storageWarning = "";
  renderDeckList();
  returnFromDeckFeature();
}

addButton.addEventListener("click", () => {
  if (!window.JapaneseCardsTutorial?.active) deckSync?.recordUse();
  renderDeckList();
  showScreen("deck");
});
deckToolsButton.addEventListener("click", (event) => {
  if (event.detail === 0 || lastPointerType !== "mouse" || window.matchMedia("(hover: none)").matches) {
    if (deckTools.classList.contains("is-open")) closeDeckMenu();
    else openDeckMenu();
  }
});
deckTools.addEventListener("pointerenter", (event) => {
  if (event.pointerType === "mouse") openDeckMenu();
});
deckTools.addEventListener("pointerleave", (event) => {
  if (event.pointerType === "mouse") closeDeckMenu();
});
deckTools.addEventListener("focusin", () => {
  if (keyboardNavigation) openDeckMenu();
});
deckTools.addEventListener("focusout", (event) => {
  if (!deckTools.contains(event.relatedTarget)) closeDeckMenu();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Tab") keyboardNavigation = true;
});
document.addEventListener("pointerdown", (event) => {
  keyboardNavigation = false;
  if (!deckTools.contains(event.target)) closeDeckMenu();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !pendingConfirmation && deckTools.classList.contains("is-open")) {
    closeDeckMenu();
    keyboardNavigation = false;
    deckToolsButton.focus();
  }
});
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || event.repeat || pendingConfirmation) return;
  if (!screens.defaultConfirm.hidden) {
    cancelDefaultDeckLoad();
    return;
  }
  if (!screens.defaults.hidden || !screens.clear.hidden || (!screens.export.hidden && !exportInProgress)) {
    returnFromDeckFeature();
  }
});
document.querySelector("#export-action").addEventListener("click", exportDeck);
document.querySelector("#settings-button").addEventListener("click", openSettings);
document.querySelector("#reset-setup-button").addEventListener("click", resetUserSetup);
window.addEventListener("japanese-cards:show-settings", openSettings);
document.querySelectorAll("[data-go-settings]").forEach(button => button.addEventListener("click", openSettings));
document.querySelector("#about-button").addEventListener("click", () => showScreen("about"));
if (document.documentElement.classList.contains("native-app")) {
  document.querySelectorAll("[data-legal-document]").forEach(link => link.addEventListener("click", event => {
    event.preventDefault();
    legalDocumentTrigger = link;
    legalDocument.src = link.dataset.legalDocument;
    showScreen("legal", () => legalBackButton.focus());
  }));
  legalDocument.addEventListener("load", () => {
    legalDocument.contentDocument?.querySelector("main > nav")?.remove();
  });
  legalBackButton.addEventListener("click", closeLegalDocument);
}
document.querySelector("#export-form").addEventListener("submit", saveDeckExport);
document.querySelector("#cancel-export").addEventListener("click", () => { if (!exportInProgress) returnFromDeckFeature(); });
document.querySelector("#import-action").addEventListener("click", openDefaultDecks);
document.querySelector("#clear-action").addEventListener("click", confirmClearDeck);
document.querySelector("#confirm-clear").addEventListener("click", clearDeck);
document.querySelector("#default-decks-back-button").addEventListener("click", returnFromDeckFeature);
document.querySelector("#cancel-clear").addEventListener("click", returnFromDeckFeature);
cancelDefaultDeckLoadButton.addEventListener("click", cancelDefaultDeckLoad);
confirmDefaultDeckLoadButton.addEventListener("click", loadDefaultDeck);
importFile.addEventListener("change", () => importDeck(importFile.files?.[0]));
importFile.addEventListener("cancel", returnFromDeckFeature);
backToLearningButton.addEventListener("click", cancelCardForm);

wordList.addEventListener("input", (event) => {
  if (!(event.target instanceof HTMLInputElement)) return;
  if (event.target.matches(".deck-entry-example-hiragana")) {
    event.target.dataset.manuallyEdited = "true";
    return;
  }
  if (event.target.matches(".deck-entry-example-romaji")) {
    const hiragana = event.target.closest(".deck-entry-meaning-group")?.querySelector(".deck-entry-example-hiragana");
    if (hiragana && shouldAutoConvertHiragana(hiragana.dataset.manuallyEdited === "true", hiragana.value)) {
      hiragana.value = compactHiragana(romajiToHiragana(event.target.value.trim()));
      hiragana.dataset.manuallyEdited = "false";
    }
    return;
  }
  if (event.target.matches(".deck-entry-hiragana")) {
    event.target.dataset.manuallyEdited = "true";
    return;
  }
  if (!event.target.matches(".deck-entry-japanese")) return;
  const row = event.target.closest(".deck-entry-row");
  if (event.target.value.trim() === "") clearCardDependentFields(row);
  filterDeckList(event.target.value);
  const hiragana = row?.querySelector(".deck-entry-hiragana");
  if (hiragana && shouldAutoConvertHiragana(hiragana.dataset.manuallyEdited === "true", hiragana.value)) {
    hiragana.value = compactHiragana(romajiToHiragana(event.target.value.trim()));
    hiragana.dataset.manuallyEdited = "false";
  }
});

wordList.addEventListener("focusin", (event) => {
  if (!(event.target instanceof HTMLInputElement)) return;
  const row = event.target.closest(".deck-entry-row");
  const group = event.target.closest(".deck-entry-meaning-group");
  if (row && group) showDeckMeaningHints(row, group);
});

wordList.addEventListener("keydown", (event) => {
  if (!(event.target instanceof HTMLInputElement) && !event.target.matches(".example-previous-button, .example-next-button")) return;
  const row = event.target.closest(".deck-entry-row");
  if (!row) return;
  const isPreviousButton = event.target.matches(".example-previous-button");
  const isNextButton = event.target.matches(".example-next-button");
  const isJapaneseField = event.target.matches(".deck-entry-japanese");
  const isMeaningField = event.target.matches(".deck-entry-meaning");
  const isExampleRomajiField = event.target.matches(".deck-entry-example-romaji");
  const isExampleHiraganaField = event.target.matches(".deck-entry-example-hiragana");
  const isExampleEndField = event.target.matches(".deck-entry-example-english");
  if (!isJapaneseField && !isMeaningField && !isExampleRomajiField && !isExampleHiraganaField && !isExampleEndField && !isPreviousButton && !isNextButton) return;
  if (event.key === "Escape" && isJapaneseField) {
    event.preventDefault();
    event.target.value = "";
    clearCardDependentFields(row);
    filterDeckList("");
    return;
  }
  const meaningInputs = [...row.querySelectorAll(".deck-entry-meaning")];
  const meaningIndex = meaningInputs.indexOf(event.target.closest(".deck-entry-meaning-group")?.querySelector(".deck-entry-meaning"));
  const isLastGroup = meaningIndex === meaningInputs.length - 1;
  const group = event.target.closest(".deck-entry-meaning-group");
  const previousButton = group?.querySelector(".example-previous-button");
  const nextButton = group?.querySelector(".example-next-button");
  if (event.key === "Tab" && !event.shiftKey && isJapaneseField) {
    event.preventDefault();
    meaningInputs[0]?.focus();
  } else if (event.key === "Tab" && !event.shiftKey && isExampleRomajiField) {
    event.preventDefault();
    group?.querySelector(".deck-entry-example-english")?.focus();
  } else if (event.key === "Tab" && !event.shiftKey && isPreviousButton) {
    event.preventDefault();
    (nextButton && !nextButton.disabled ? nextButton : group?.querySelector(".deck-entry-example-english"))?.focus();
  } else if (event.key === "Tab" && !event.shiftKey && isNextButton) {
    event.preventDefault();
    group?.querySelector(".deck-entry-example-english")?.focus();
  } else if (event.key === "Tab" && !event.shiftKey && isExampleEndField && isLastGroup) {
    event.preventDefault();
    const nextGroup = createDeckMeaningInput();
    row.querySelector(".deck-entry-meanings").append(nextGroup);
    setupExampleFields(nextGroup, row);
    nextGroup.querySelector(".deck-entry-meaning").focus();
  } else if (event.key === "Enter" && isExampleRomajiField) {
    event.preventDefault();
    addDeckEntry();
  } else if (event.key === "Enter" && isExampleHiraganaField) {
    event.preventDefault();
    addDeckEntry();
  } else if (event.key === "Enter" && isExampleEndField && isLastGroup) {
    event.preventDefault();
    addDeckEntry();
  } else if (event.key === "Enter" && (isMeaningField || isExampleEndField)) {
    event.preventDefault();
    addDeckEntry();
  }
});

cardForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (cardForm.dataset.saving === "true") return;
  cardForm.dataset.saving = "true";
  try {
    await waitForExampleSuggestions(cardForm);
    const signature = exampleFormSignature(cardForm);
    const editingIndex = editingCardIndex;
    const japanese = japaneseInput.value.trim();
    const hiragana = compactHiragana(hiraganaInput.value.trim() || romajiToHiragana(japanese));
    const meaningEntries = [...englishMeanings.querySelectorAll(".meaning-entry-group")].map((group) => ({
      meaning: group.querySelector(".meaning-translation").value.trim(),
      example: {
        romaji: group.querySelector(".meaning-example-romaji").value.trim(),
        hiragana: compactHiragana(group.querySelector(".meaning-example-hiragana").value.trim() || romajiToHiragana(group.querySelector(".meaning-example-romaji").value.trim())),
        english: group.querySelector(".meaning-example-english").value.trim(),
      },
    })).filter((entry) => entry.meaning);
    const meanings = meaningEntries.map((entry) => entry.meaning);
    let examples = meaningEntries.map((entry, index) => {
      const previousCard = editingCardIndex !== null ? cards[editingCardIndex] : null;
      const previous = previousCard?.examples?.[index];
      const current = entry.example;
      const unchanged = previous?.romaji === current.romaji && previous?.hiragana === current.hiragana
        && previous?.english === current.english && previousCard?.japanese === japanese
        && previousCard?.hiragana === hiragana
        && (previousCard?.meanings?.[index] || (index === 0 ? previousCard?.english : "")) === entry.meaning;
      return unchanged && Array.isArray(previous.wordMeanings)
        ? { ...current, wordMeanings: previous.wordMeanings } : current;
    });
    if (!japanese || meanings.length === 0) return;
    const filledGroups = [...englishMeanings.querySelectorAll(".meaning-entry-group")]
      .filter(group => group.querySelector(".meaning-translation").value.trim());
    examples = await Promise.all(examples.map((example, index) => example.wordMeanings ? example
      : prepareExampleAnnotations([filledGroups[index]], japanese, [example]).then(items => items[0])));
    if (screens.add.hidden || signature !== exampleFormSignature(cardForm) || editingIndex !== editingCardIndex) return;
    const english = meanings[0];
    const isEditing = editingCardIndex !== null;
    const save = (existingIndex = -1) => {
      if (screens.add.hidden || signature !== exampleFormSignature(cardForm) || editingIndex !== editingCardIndex) return;
      const nextCards = !isEditing && existingIndex < 0
        ? [...cards, { id: crypto.randomUUID?.() || String(Date.now()), japanese, hiragana, english, meanings, examples }]
        : updateCardAt(cards, isEditing ? editingCardIndex : existingIndex, { japanese, hiragana, english, meanings, examples });
      if (!saveCards(nextCards)) {
        window.alert("The card could not be saved in this browser. Export a backup before closing this page.");
        return;
      }
      const priorJapanese = isEditing ? cards[editingCardIndex]?.japanese : (existingIndex >= 0 ? cards[existingIndex]?.japanese : "");
      if (priorJapanese) migrateLearningKey(priorJapanese, japanese);
      cards = nextCards;
      if (!isEditing) {
        cardForm.reset();
        resetMeaningInputs();
        hiraganaManuallyEdited = false;
        renderAddDeckMatches();
        showAddFeedback(japanese);
        japaneseInput.focus();
        return;
      }
      const returnScreen = formReturnScreen;
      const editedIndex = editingCardIndex;
      editingCardIndex = null;
      showScreen(returnScreen, () => {
        if (returnScreen === "deck") focusDeckCard(editedIndex);
      });
    };
    if (isEditing) save();
    else requestCardOverwrite(japanese, save);
  } finally { cardForm.dataset.saving = "false"; }
});

japaneseInput.addEventListener("input", () => {
  if (japaneseInput.value.trim() === "") clearCardDependentFields();
  renderAddDeckMatches();
});

cardForm.addEventListener("keydown", (event) => {
  if ((!(event.target instanceof HTMLInputElement) && !event.target.matches(".example-previous-button, .example-next-button")) || !event.target.closest("#english-meanings")) return;
  const group = event.target.closest(".meaning-entry-group");
  const isPreviousButton = event.target.matches(".example-previous-button");
  const isNextButton = event.target.matches(".example-next-button");
  const groups = [...englishMeanings.querySelectorAll(".meaning-entry-group")];
  const isLastGroup = groups.at(-1) === group;
  if ((isPreviousButton || isNextButton) && (event.key === "Enter" || event.key === " ")) return;
  if (event.key === "Tab" && !event.shiftKey && isNextButton) {
    event.preventDefault();
    group.querySelector(".meaning-example-english")?.focus();
  } else if (event.key === "Tab" && !event.shiftKey && isPreviousButton) {
    event.preventDefault();
    const nextButton = group.querySelector(".example-next-button");
    (nextButton && !nextButton.disabled ? nextButton : group.querySelector(".meaning-example-english"))?.focus();
  } else if (event.key === "Tab" && !event.shiftKey && event.target.matches(".meaning-example-romaji")) {
    event.preventDefault();
    group.querySelector(".meaning-example-english")?.focus();
    return;
  }
  if (event.key === "Tab" && !event.shiftKey && event.target.matches(".meaning-example-english") && isLastGroup) {
    event.preventDefault();
    addMeaningInput().focus();
    return;
  }
  if (event.key === "Enter") {
    event.preventDefault();
    cardForm.requestSubmit();
  }
});

document.querySelector("#card-form-add-meaning").addEventListener("click", () => {
  addMeaningInput().focus();
});

japaneseInput.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    event.preventDefault();
    japaneseInput.value = "";
    japaneseInput.dispatchEvent(new Event("input", {bubbles: true}));
    return;
  }
  if (!shouldSkipHiraganaOnTab(event.key, event.shiftKey)) return;
  event.preventDefault();
  meaningInputs()[0]?.focus();
});

englishMeanings.addEventListener("input", (event) => {
  if (!(event.target instanceof HTMLInputElement)) return;
  if (event.target.matches(".meaning-example-hiragana")) {
    event.target.dataset.manuallyEdited = "true";
    return;
  }
  if (!event.target.matches(".meaning-example-romaji")) return;
  const hiragana = event.target.closest(".meaning-entry-group")?.querySelector(".meaning-example-hiragana");
  if (hiragana && shouldAutoConvertHiragana(hiragana.dataset.manuallyEdited === "true", hiragana.value)) {
    hiragana.value = compactHiragana(romajiToHiragana(event.target.value.trim()));
    hiragana.dataset.manuallyEdited = "false";
  }
});

japaneseInput.addEventListener("input", () => {
  if (shouldAutoConvertHiragana(hiraganaManuallyEdited, hiraganaInput.value)) {
    hiraganaInput.value = compactHiragana(romajiToHiragana(japaneseInput.value.trim()));
    hiraganaManuallyEdited = false;
  }
});

hiraganaInput.addEventListener("input", () => { hiraganaManuallyEdited = true; });

// Registered after romaji-to-hiragana conversion so readiness sees the new reading.
wordList.addEventListener("input", () => refreshExampleFields(wordList));
cardForm.addEventListener("input", () => refreshExampleFields(cardForm));
englishMeanings.querySelectorAll(".meaning-entry-group").forEach(group => setupExampleFields(group));
refreshAddEntrySuggestions = setupEntrySuggestions(japaneseInput, hiraganaInput, cardForm);

flashcard.addEventListener("pointerdown", startFlashcardDrag);
flashcardScrollbar.addEventListener("input", () => {
  currentFlashcardScrollArea().scrollTop = Number(flashcardScrollbar.value);
});
if (typeof ResizeObserver === "function") {
  const overflowObserver = new ResizeObserver(updateFlashcardLayout);
  flashcardScrollAreas.forEach(area => {
    overflowObserver.observe(area);
    overflowObserver.observe(area.firstElementChild);
  });
}
document.addEventListener("pointermove", moveFlashcardDrag);
document.addEventListener("pointerup", endFlashcardDrag);
document.addEventListener("pointercancel", cancelFlashcardDrag);
flashcard.addEventListener("lostpointercapture", event => {
  if (event.target === flashcard) cancelFlashcardDrag(event);
});
flashcard.addEventListener("click", handleFlashcardClick);
for (const zone of [correctDropZone, laterDropZone]) {
  zone.addEventListener("pointerdown", () => {
    gradePopupDismissTap = wordPopupBlocksCardAdvance || !wordTranslationPopup.hidden;
  });
  zone.addEventListener("pointercancel", () => { gradePopupDismissTap = false; });
  zone.addEventListener("click", handlePracticeGradeAction);
}
summaryMissedList.addEventListener("click", event => {
  const button = event.target.closest(".summary-translation-toggle");
  if (button) toggleSummaryTranslation(button);
});
summaryMissedList.addEventListener("touchstart", startSummaryTouch, { passive: true });
summaryMissedList.addEventListener("touchmove", moveSummaryTouch, { passive: true });
summaryMissedList.addEventListener("touchend", endSummaryTouch);
summaryMissedList.addEventListener("touchcancel", () => { summaryTouch = null; });
summaryBackButton.addEventListener("click", () => showScreen("home"));

document.addEventListener("keydown", (event) => {
  if (screens.practice.hidden || practiceMenuFade) return;
  if (event.key === "Escape") {
    event.preventDefault();
    if (!event.repeat) window.JapaneseCardsHandleBack();
    return;
  }
  if (practiceExitDialog.open) return;
  const target = event.target;
  const interactive = target instanceof Element && target.closest("button, input, textarea, select, a, [contenteditable='true']");
  if ((event.key === "ArrowUp" || event.key === "ArrowDown") && practicePhase === "revealed"
      && reviewIndex === null && (!interactive || interactive === flashcard)) {
    event.preventDefault();
    if (event.repeat) return;
    if (wordPopupBlocksCardAdvance || !wordTranslationPopup.hidden) {
      wordPopupBlocksCardAdvance = false;
      hideWordTranslationPopup();
      return;
    }
    gradePracticeCard(event.key === "ArrowUp" ? "correct" : "incorrect");
    return;
  }
  if (event.code !== "Space" || interactive || event.repeat) return;
  event.preventDefault();
  handleFlashcardAction();
});

document.querySelectorAll("[data-go-home]").forEach((button) => button.addEventListener("click", () => showScreen("home")));
document.querySelector("#add-back-button").addEventListener("click", cancelCardForm);
cancelEditButton.addEventListener("click", cancelCardForm);

updateDeckCount();
initializeDeckSync();
void restoreContextMeaningsForSavedCards();
