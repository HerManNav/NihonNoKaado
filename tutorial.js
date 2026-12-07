(() => {
  "use strict";

  // Temporary release switch. Set true to restore the learning tutorial and its Home entry point.
  const LEARNING_TUTORIAL_ENABLED = false;
  const SEEN_KEY = "japanese-cards.tutorial-seen.v1";
  const app = document.querySelector(".app-shell");
  const select = selector => document.querySelector(selector);
  const entry = selector => select(`.deck-entry-row ${selector}`);
  const spanish = () => document.documentElement.lang === "es";
  const text = (english, translated) => spanish() ? translated : english;
  let active = false;
  let index = 0;
  let skipped = false;
  let originalEntry = null;
  let demoEntry = null;
  let inertElements = [];
  let frame = 0;
  let startedThisPage = false;
  let target = null;
  let samples = null;
  let passive = false;
  let practiceStarted = false;
  let practiceHistory = [];
  let reviewCursor = null;
  let heldAdvance = null;
  let restTipShown = false;
  let lookupShown = false;
  const feedbackSeen = new Set();
  const feedbackByStep = new Map();
  let sizeSnapshot = null;
  let part = 1;
  let introEnding = false;
  let spaceHandled = false;

  const steps = [
    { title: ["NihonNoKaado", "NihonNoKaado"],
      body: ["Welcome! Learn Japanese with ready-made decks, or create your own.", "¡Bienvenido! Aprende japonés con mazos preparados o crea los tuyos."] },
    { target: "#deck-count", placement: "below-count", title: ["Your current deck", "Tu mazo actual"],
      body: ["The number of cards in your current deck.", "El número de tarjetas de tu mazo actual."] },
    { target: "#add-button", action: "click", emphasis: ["Click +", "Pulsa +"], title: ["Open your deck", "Abre tu mazo"],
      body: ["Click + to view your deck and add words.", "Pulsa + para ver tu mazo y añadir palabras."] },
    { target: ".deck-entry-japanese", focus: true, title: ["Start with romaji", "Empieza con romaji"],
      body: ["Try mizu (water). Use Tab to move between fields; hiragana fills automatically.", "Prueba mizu (agua). Usa Tab para cambiar de campo; el hiragana se completa solo."] },
    { target: ".deck-entry-hiragana", title: ["Hiragana fills itself", "El hiragana se completa solo"],
      body: ["mizu becomes みず. You can edit the reading.", "mizu se convierte en みず. Puedes editar la lectura."] },
    { target: ".deck-entry-meaning", focus: true, action: "tab", emphasis: ["Tab", "Tab"], title: ["Add the meaning", "Añade el significado"],
      body: ["We've entered water. Press Tab to get a suggested sentence.", "Hemos escrito agua. Pulsa Tab para obtener una frase sugerida."] },
    { target: ".deck-entry-example-fields", focusExample: true, title: ["An example, ready to edit", "Un ejemplo que puedes editar"],
      body: ["Focus Example (romaji) to suggest all three fields. You can always edit them.", "Enfoca Ejemplo (romaji) para completar los tres campos. Siempre puedes editarlos."] },
    { target: ".example-navigation", title: ["Browse examples", "Explora los ejemplos"],
      body: ["Use the arrows to browse examples.", "Usa las flechas para ver otros ejemplos."] },
    { target: "#deck-tools-button", action: "click", emphasis: ["Click the deck tools button", "Pulsa el botón de herramientas del mazo"], title: ["Deck tools", "Herramientas del mazo"],
      body: ["Click the deck tools button to clear, export, or import decks.", "Pulsa el botón de herramientas del mazo para vaciar, exportar o importar mazos."] },
    { target: "#clear-action", menu: true, title: ["Clear a deck", "Vacía un mazo"],
      body: ["Delete all cards after confirmation. Export first to keep a backup.", "Elimina todas las tarjetas tras confirmar. Exporta antes para guardar una copia."] },
    { target: "#export-action", menu: true, title: ["Export a deck", "Exporta un mazo"],
      body: ["Save your deck as a JSON file to back it up or share it.", "Guarda tu mazo en un archivo JSON para conservarlo o compartirlo."] },
    { target: "#import-action", menu: true, action: "click", emphasis: ["Click Import deck", "Pulsa Importar mazo"], title: ["Import a deck", "Importa un mazo"],
      body: ["Click Import deck to choose a ready-made deck or your own file.", "Pulsa Importar mazo para elegir un mazo preparado o tu propio archivo."] },
    { target: "#starter-deck-options", fallback: "#default-decks-title", title: ["Most common words", "Palabras más comunes"],
      body: ["Ready-made decks with meanings and examples. Choose a size; loading replaces your current deck after confirmation.", "Mazos preparados con significados y ejemplos. Elige un tamaño; al cargar se confirma el reemplazo de tu mazo."] },
    { target: ".own-deck-option", fallback: "#default-decks-title", title: ["Import from device storage", "Importar desde el dispositivo"],
      body: ["Import a compatible JSON file. It replaces your current deck, so back up first.", "Importa un archivo JSON compatible. Reemplaza tu mazo actual; guarda antes una copia."] },
    { title: ["Try a learning session?", "¿Probamos una sesión?"],
      body: ["Explore a five-card learning example, or finish the tutorial here.", "Prueba un ejemplo de aprendizaje de cinco tarjetas o termina el tutorial aquí."] },
    { target: "#practice-direction-controls", chooseDirection: true, title: ["Choose what appears first", "Elige qué aparece primero"],
      body: ["Show Japanese first, or start with the translation.", "Muestra primero el japonés o empieza por la traducción."] },
    { target: "#session-setup-controls", action: "start", title: ["Try five cards", "Prueba cinco tarjetas"],
      body: ["We've added five common words alongside mizu. They'll stay in your deck. This session is set to 5; click Start session.", "Hemos añadido cinco palabras comunes junto a mizu. Se quedarán en tu mazo. Esta sesión será de 5; pulsa Empezar sesión."] },
    { target: "#flashcard", action: "reveal", title: ["Reveal the answer", "Muestra la respuesta"],
      body: ["Guess the meaning, then click the card to reveal it.", "Adivina el significado y pulsa la tarjeta para verlo."] },
    { target: "#flashcard", action: "grade", title: ["How did you do?", "¿Cómo te fue?"],
      body: ["Drag the card up if you got it right, or down to see it again later.", "Arrastra la tarjeta hacia arriba si acertaste o hacia abajo para volver a verla más tarde."] },
    { target: "#flashcard", title: ["Finish the session", "Completa la sesión"],
      body: ["Keep revealing and grading until you've finished all five cards.", "Sigue mostrando y evaluando las tarjetas hasta completar las cinco."] },
    { target: "#answer-word .practice-example", lookup: true, placement: "card-top-right", title: ["Explore the example", "Explora el ejemplo"],
      body: ["Hover over a word to see its translation. On touch screens, tap it.", "Pasa el cursor sobre una palabra para ver su traducción. En pantallas táctiles, tócala."] },
    { feedback: true, title: ["Practice adapts to you", "La práctica se adapta a ti"], body: ["", ""] },
    { feedback: true, title: ["Practice adapts to you", "La práctica se adapta a ti"], body: ["", ""] },
    { target: "#summary-failed-cards", placement: "above-summary", title: ["Your results", "Tus resultados"],
      body: ["Failed cards appear here so you know what to practise next.", "Aquí aparecen las tarjetas falladas para que sepas qué repasar."] },
    { centered: true, title: ["Keep learning!", "¡Sigue aprendiendo!"],
      body: ["⚙ Replay this tutorial in Settings → Tutorial. Your example cards are saved. Use the button below your results to return Home.", "⚙ Repite este tutorial en Ajustes → Tutorial. Tus tarjetas de ejemplo están guardadas. Usa el botón debajo de los resultados para volver al inicio."] },
  ];

  const overlay = document.createElement("div");
  overlay.id = "tutorial-overlay";
  overlay.hidden = true;
  overlay.innerHTML = `
    <div class="tutorial-shade" aria-hidden="true"></div>
    <div class="tutorial-shade" aria-hidden="true"></div>
    <div class="tutorial-shade" aria-hidden="true"></div>
    <div class="tutorial-shade" aria-hidden="true"></div>
    <div class="tutorial-spotlight" aria-hidden="true"></div>
    <section class="tutorial-tooltip" role="dialog" aria-labelledby="tutorial-title" aria-describedby="tutorial-message" tabindex="-1">
      <div class="tutorial-tip-content">
        <h2 id="tutorial-title"></h2>
        <p id="tutorial-message"></p>
        <button id="tutorial-later" class="tutorial-nav-button tutorial-later-button" type="button" hidden></button>
        <button id="tutorial-tab-key" class="tutorial-nav-button tutorial-tab-key" type="button" hidden>Tab</button>
        <button id="tutorial-skip" class="text-button" type="button"></button>
      </div>
      <div class="tutorial-footer">
        <span id="tutorial-counter" aria-live="polite" aria-atomic="true"></span>
        <div class="tutorial-navigation">
          <button id="tutorial-prev" class="tutorial-nav-button tutorial-prev-button" type="button"></button>
          <div class="tutorial-next-control">
            <button id="tutorial-next" class="primary-button tutorial-nav-button" type="button" aria-describedby="tutorial-space-hint"></button>
            <small id="tutorial-space-hint"></small>
          </div>
        </div>
      </div>
    </section>`;
  document.body.append(overlay);
  const sessionControls = document.createElement("div");
  sessionControls.className = "tutorial-session-controls";
  sessionControls.hidden = true;
  const sessionSkip = document.createElement("button");
  sessionSkip.className = "text-button";
  sessionSkip.type = "button";
  sessionControls.append(sessionSkip);
  document.body.append(sessionControls);
  const tooltip = overlay.querySelector(".tutorial-tooltip");
  const tipContent = tooltip.querySelector(".tutorial-tip-content");
  const shades = [...overlay.querySelectorAll(".tutorial-shade")];
  const spotlight = overlay.querySelector(".tutorial-spotlight");
  const nextButton = select("#tutorial-next");
  const prevButton = select("#tutorial-prev");
  const tabKey = select("#tutorial-tab-key");
  const laterButton = select("#tutorial-later");
  const skipButton = select("#tutorial-skip");
  const step = () => !LEARNING_TUTORIAL_ENABLED && index === 14 ? {
    centered: true,
    title: ["You're ready!", "¡Ya está todo listo!"],
    body: ["⚙ Replay anytime in Settings → Tutorial.", "⚙ Repite la guía en Ajustes → Tutorial."],
  } : steps[index];
  const progress = () => part === 1 ? [Math.min(index + 1, 15), 15] : [index - 14, 10];
  const resolveTarget = () => {
    const value = step();
    if (skipped || !value.target) return null;
    if (reviewCursor !== null) return select(practicePhase === "summary" ? "#summary-failed-cards" : "#flashcard");
    return (value.target.startsWith(".") && index < 8 ? entry(value.target) : select(value.target))
      || (value.fallback ? select(value.fallback) : null);
  };

  function restoreInert() {
    inertElements.forEach(([element, previous]) => { element.inert = previous; });
    inertElements = [];
  }

  function isolateTarget() {
    restoreInert();
    const visit = element => {
      if (element === target) return;
      if (target && element.contains(target)) [...element.children].forEach(visit);
      else {
        inertElements.push([element, element.inert]);
        element.inert = true;
      }
    };
    visit(app);
  }

  function box(element, x, y, width, height) {
    Object.assign(element.style, { left: `${x}px`, top: `${y}px`, width: `${Math.max(0, width)}px`, height: `${Math.max(0, height)}px` });
  }

  function position() {
    frame = 0;
    if (!active || passive) return;
    const resolved = resolveTarget();
    if (resolved !== target) {
      target = resolved;
      isolateTarget();
      if (index !== 20 && index !== 23) target?.scrollIntoView({ block: "center", behavior: "instant" });
    }
    const viewport = window.visualViewport;
    const left = viewport?.offsetLeft || 0;
    const top = viewport?.offsetTop || 0;
    const width = viewport?.width || window.innerWidth;
    const height = viewport?.height || window.innerHeight;
    const right = left + width;
    const bottom = top + height;
    tooltip.style.width = `${Math.min(300, width - 24)}px`;
    let maxTooltipHeight = height - 24;
    // Measure overflowing content without lifting the current height limit and retriggering layout.
    const contentOverflow = tipContent.scrollHeight - tipContent.clientHeight;
    let tooltipHeight = Math.min(maxTooltipHeight, tooltip.scrollHeight + tooltip.offsetHeight - tooltip.clientHeight + contentOverflow);
    const preferredPlacement = !skipped && (reviewCursor === null || index === 23) ? step().placement : null;
    if (preferredPlacement === "card-top-right" || preferredPlacement === "above-summary") {
      document.documentElement.style.setProperty("--tutorial-tip-height", `${tooltipHeight}px`);
    }
    let raw = target?.getBoundingClientRect();
    if (raw && target.id === "starter-deck-options" && (raw.bottom > bottom - 12 || raw.top < top + 12
      || Math.max(raw.top - top - 24, bottom - raw.bottom - 24) < tooltipHeight)) {
      window.scrollBy({ top: raw.top - top - 12, behavior: "instant" });
      raw = target.getBoundingClientRect();
    }
    // Keep the example group visible when a narrow window or keyboard reduces the available space.
    if (raw && target.closest("#word-list") && (raw.bottom > bottom - 12 || raw.top < top + 12
      || Math.max(raw.top - top - 24, bottom - raw.bottom - 24) < Math.min(180, tooltipHeight))) {
      window.scrollBy({ top: raw.top - top - 12, behavior: "instant" });
      raw = target.getBoundingClientRect();
    }
    const form = target?.closest(".deck-entry-row");
    if (form) {
      const bounds = form.getBoundingClientRect();
      if (bounds.height + tooltipHeight + 36 <= height && bounds.top - top - 24 < tooltipHeight
        && bottom - bounds.bottom - 24 < tooltipHeight && bounds.left - left < tooltip.offsetWidth + 24
        && right - bounds.right < tooltip.offsetWidth + 24) {
        // Tutorial-only bottom space lets the tip sit below the form instead of covering the next fields.
        window.scrollBy({ top: Math.ceil(bounds.bottom + tooltipHeight + 24 - bottom) + 1, behavior: "instant" });
        raw = target.getBoundingClientRect();
      }
    }
    const rect = raw && raw.width && raw.height && raw.bottom > top && raw.top < bottom && raw.right > left && raw.left < right ? {
      left: Math.max(left, raw.left - 6), right: Math.min(right, raw.right + 6),
      top: Math.max(top, raw.top - 6), bottom: Math.min(bottom, raw.bottom + 6),
    } : null;
    spotlight.hidden = !rect;
    if (rect) {
      box(spotlight, rect.left, rect.top, rect.right - rect.left, rect.bottom - rect.top);
      box(shades[0], 0, 0, window.innerWidth, rect.top);
      box(shades[1], 0, rect.top, rect.left, rect.bottom - rect.top);
      box(shades[2], rect.right, rect.top, window.innerWidth - rect.right, rect.bottom - rect.top);
      box(shades[3], 0, rect.bottom, window.innerWidth, Math.max(window.innerHeight, bottom) - rect.bottom);
    } else {
      box(shades[0], 0, 0, window.innerWidth, Math.max(window.innerHeight, bottom));
      shades.slice(1).forEach(shade => box(shade, 0, 0, 0, 0));
    }
    let y = top + (height - tooltipHeight) / 2;
    let x = left + (width - tooltip.offsetWidth) / 2;
    if (rect && preferredPlacement === "below-count") {
      x = Math.max(left + 12, Math.min(right - tooltip.offsetWidth - 12, raw.left + (raw.width - tooltip.offsetWidth) / 2));
      y = raw.bottom + 8;
    } else if (rect && preferredPlacement === "card-top-right") {
      const card = select("#flashcard").getBoundingClientRect();
      x = Math.max(left + 12, Math.min(right - tooltip.offsetWidth - 12, card.right - tooltip.offsetWidth));
      y = card.top - tooltipHeight - 12;
    } else if (rect && preferredPlacement === "above-summary") {
      const title = select("#practice-summary-title").getBoundingClientRect();
      x = Math.max(left + 12, Math.min(right - tooltip.offsetWidth - 12, title.left + (title.width - tooltip.offsetWidth) / 2));
      y = title.top - tooltipHeight - 12;
    } else if (rect) {
      const contexts = [];
      const row = target.closest(".deck-entry-row");
      if (row) {
        contexts.push(row.getBoundingClientRect());
        const group = target.closest(".deck-entry-meaning-group");
        if (group) contexts.push(group.getBoundingClientRect());
      }
      if (target.id === "deck-count") contexts.push(target.closest(".home-content").getBoundingClientRect());
      const tools = target.closest("#deck-tools");
      if (tools?.classList.contains("is-open")) {
        const menu = select("#deck-action-menu").getBoundingClientRect();
        const button = select("#deck-tools-button").getBoundingClientRect();
        contexts.push({ left: Math.min(menu.left, button.left), right: Math.max(menu.right, button.right),
          top: menu.top, bottom: button.bottom });
      }
      if (step().lookup) {
        const popup = select("#word-translation-popup");
        const clearance = popup.hidden ? 48 : Math.max(48, popup.getBoundingClientRect().height + 12);
        contexts.push({ ...rect, top: rect.top - clearance, bottom: rect.bottom + clearance });
      }
      contexts.push(rect);
      // Prefer free space around the entire form/menu, so nearby labels and related controls stay readable too.
      let placement = null;
      for (const context of contexts) {
        const alignedX = Math.max(left + 12, Math.min(right - tooltip.offsetWidth - 12, context.left));
        const alignedY = Math.max(top + 12, Math.min(bottom - tooltipHeight - 12, rect.top));
        if (context.right + 12 + tooltip.offsetWidth <= right - 12) placement = [context.right + 12, alignedY];
        else if (context.left - 12 - tooltip.offsetWidth >= left + 12) placement = [context.left - 12 - tooltip.offsetWidth, alignedY];
        else if (context.top - 12 - tooltipHeight >= top + 12) placement = [alignedX, context.top - tooltipHeight - 12];
        else if (context.bottom + 12 + tooltipHeight <= bottom - 12) placement = [alignedX, context.bottom + 12];
        if (placement) break;
      }
      if (placement) [x, y] = placement;
      else {
        const above = rect.top - top - 24;
        const below = bottom - rect.bottom - 24;
        const useAbove = above >= tooltipHeight || above > below;
        maxTooltipHeight = Math.min(maxTooltipHeight, Math.max(80, useAbove ? above : below));
        tooltipHeight = Math.min(tooltipHeight, maxTooltipHeight);
        y = useAbove ? rect.top - tooltipHeight - 12 : rect.bottom + 12;
        x = Math.max(left + 12, Math.min(right - tooltip.offsetWidth - 12, rect.left));
      }
    }
    tooltip.style.maxHeight = `${maxTooltipHeight}px`;
    tooltip.style.left = `${x}px`;
    tooltip.style.top = `${Math.max(top + 12, Math.min(bottom - tooltipHeight - 12, y))}px`;
  }

  function schedulePosition() {
    if (active && !passive && !frame) frame = requestAnimationFrame(position);
  }

  function saveTutorialWords() {
    if (samples) return true;
    const words = [
      ["mizu", "みず", "water", "agua", "mizu, kudasai.", "みず、ください。", "Water, please.", "Agua, por favor.",
        [["mizu", "water", "agua"], ["kudasai", "please", "por favor"]]],
      ["konnichiwa", "こんにちは", "hello", "hola", "konnichiwa, Yuki.", "こんにちは、ゆき。", "Hello, Yuki.", "Hola, Yuki.",
        [["konnichiwa", "hello", "hola"], ["Yuki", "Yuki (name)", "Yuki (nombre)"]]],
      ["konbanwa", "こんばんは", "good evening", "buenas noches", "konbanwa, sensei.", "こんばんは、せんせい。", "Good evening, teacher.", "Buenas noches, profe.",
        [["konbanwa", "good evening", "buenas noches"], ["sensei", "teacher", "profe"]]],
      ["sumimasen", "すみません", "excuse me", "disculpe", "sumimasen, toire?", "すみません、トイレ？", "Excuse me, the toilet?", "Disculpe, ¿el baño?",
        [["sumimasen", "excuse me", "disculpe"], ["toire", "toilet", "baño"]]],
      ["arigatou gozaimasu", "ありがとうございます", "thank you", "muchas gracias", "arigatou gozaimasu!", "ありがとうございます！", "Thank you very much!", "¡Muchas gracias!",
        [["arigatou", "thank you", "gracias"], ["gozaimasu", "polite expression", "expresión de cortesía"]]],
      ["nani", "なに", "what", "qué", "kore wa nani?", "これはなに？", "What is this?", "¿Qué es esto?",
        [["kore", "this", "esto"], ["wa", "topic particle", "partícula de tema"], ["nani", "what", "qué"]]],
    ];
    const prepared = words.map(([japanese, hiragana, en, es, romaji, kana, exampleEn, exampleEs, annotations]) => {
      const meaning = text(en, es);
      const example = { romaji: romaji || `${japanese}.`, hiragana: kana || `${hiragana}。`, english: text(exampleEn, exampleEs) || `${meaning}.`,
        wordMeanings: (annotations || [[japanese, en, es]]).map(([word, english, translated]) => ({ romaji: word, meaning: text(english, translated) })) };
      return { id: makeDeckId("tutorial-card"), japanese, hiragana, english: meaning, meanings: [meaning], examples: [example] };
    });
    const existing = new Map(cards.map(card => [normalizeDeckWord(card.japanese), card]));
    const added = prepared.filter(card => !existing.has(normalizeDeckWord(card.japanese)));
    if (added.length && !saveCards([...cards, ...added])) {
      window.alert(text("The tutorial cards could not be saved. Please try again.", "No se pudieron guardar las tarjetas del tutorial. Inténtalo de nuevo."));
      return false;
    }
    cards = [...cards, ...added];
    // Practise the six demonstration words, even when a retained homograph has different meanings or no example.
    samples = prepared.map(card => ({ ...card, id: existing.get(normalizeDeckWord(card.japanese))?.id || card.id }));
    updateDeckCount();
    return true;
  }

  function beginLearning() {
    if (!LEARNING_TUTORIAL_ENABLED) return;
    if (!saveTutorialWords()) return;
    part = 2;
    introEnding = false;
    index = 15;
    render();
  }

  function declineLearning() {
    if (!active || skipped || index !== 14) return;
    introEnding = true;
    index = 24;
    render();
  }

  function setMessage(message) {
    const element = select("#tutorial-message");
    const emphasized = !skipped && !introEnding ? step().emphasis?.[spanish() ? 1 : 0] : null;
    const at = emphasized ? message.indexOf(emphasized) : -1;
    element.replaceChildren();
    if (at < 0) { element.textContent = message; return; }
    const strong = document.createElement("strong");
    strong.textContent = emphasized;
    element.append(document.createTextNode(message.slice(0, at)), strong, document.createTextNode(message.slice(at + emphasized.length)));
  }

  function lockSessionSize() {
    if (sizeSnapshot) return;
    const buttons = [...document.querySelectorAll(".session-option")];
    sizeSnapshot = { selected: selectedSessionSize, disabled: buttons.map(button => [button, button.disabled]) };
    selectedSessionSize = 5;
    buttons.forEach(button => {
      const chosen = button.dataset.sessionSize === "5";
      button.classList.toggle("is-selected", chosen);
      button.setAttribute("aria-pressed", String(chosen));
      button.disabled = true;
    });
  }

  function showPracticeTip(value) {
    if (!active || skipped) return;
    passive = false;
    sessionControls.hidden = true;
    overlay.hidden = false;
    reviewCursor = null;
    index = value;
    practiceHistory.push(value);
    render();
  }

  function continueSession() {
    hideWordTranslationPopup();
    passive = true;
    overlay.hidden = true;
    restoreInert();
    document.documentElement.classList.remove("tutorial-lookup");
    sessionSkip.textContent = text("Skip tutorial", "Omitir tutorial");
    sessionControls.hidden = false;
    select("#flashcard").focus({ preventScroll: true });
    const resume = heldAdvance;
    heldAdvance = null;
    if (resume) resume();
  }

  function onPracticeStart() {
    if (!active || skipped || index !== 16) return;
    practiceStarted = true;
    practiceHistory = [];
    feedbackSeen.clear();
    feedbackByStep.clear();
    restTipShown = false;
    lookupShown = false;
    heldAdvance = null;
  }

  function onPracticeCard(position, reviewing) {
    if (!active || skipped || !practiceStarted || reviewing) return;
    if (position === 0 && !practiceHistory.length) showPracticeTip(17);
    else if (position === 1 && !restTipShown) {
      restTipShown = true;
      showPracticeTip(19);
    }
  }

  function onPracticeReveal(position) {
    if (!active || skipped || !practiceStarted) return;
    if (position === 0) showPracticeTip(18);
    else if (position === 1 && !lookupShown) {
      lookupShown = true;
      showPracticeTip(20);
    }
  }

  function beforePracticeAdvance(resume) {
    if (!active || skipped || !practiceStarted || practiceIndex === 0) return false;
    if (heldAdvance) return true;
    const grade = attemptGrades[practiceIndex];
    if (!grade || feedbackSeen.has(grade)) return false;
    feedbackSeen.add(grade);
    heldAdvance = resume;
    const feedbackStep = feedbackSeen.size === 1 ? 21 : 22;
    feedbackByStep.set(feedbackStep, grade);
    showPracticeTip(feedbackStep);
    return true;
  }

  function prepareDemo() {
    const current = select(".deck-entry-row");
    demoEntry = createDeckEntryRow();
    current.replaceWith(demoEntry);
    const japanese = entry(".deck-entry-japanese");
    japanese.value = "mizu";
    japanese.readOnly = true;
    japanese.dispatchEvent(new Event("input", { bubbles: true }));
    entry(".deck-entry-hiragana").readOnly = true;
  }

  function render() {
    restoreInert();
    document.documentElement.classList.toggle("tutorial-decks", !skipped && index === 12);
    document.documentElement.classList.toggle("tutorial-readonly", !skipped && [9, 10, 12].includes(index));
    document.documentElement.classList.toggle("tutorial-count", !skipped && index === 1);
    document.documentElement.classList.toggle("tutorial-lookup", !skipped && reviewCursor === null && index === 20);
    document.documentElement.classList.toggle("tutorial-results", !skipped && index === 23);
    if (!skipped) {
      const screen = introEnding || index < 3 || (index >= 14 && index <= 16) ? "home" : index < 12 ? "deck" : index < 14 ? "defaults" : "practice";
      if (screen === "deck") {
        if (!select(".deck-entry-row")) renderDeckList();
        if (!demoEntry) prepareDemo();
        else if (!demoEntry.isConnected) {
          select(".deck-entry-row").replaceWith(demoEntry);
          filterDeckList(entry(".deck-entry-japanese").value);
        }
      }
      showScreen(screen);
    }
    if (index === 16 && !skipped) lockSessionSize();
    if (index === 5 && !skipped) {
      const meaning = entry(".deck-entry-meaning");
      meaning.value = text("water", "agua");
      meaning.readOnly = true;
      meaning.dispatchEvent(new Event("input", { bubbles: true }));
    }
    if (step().menu && !skipped) openDeckMenu();
    else closeDeckMenu();
    target = resolveTarget();
    isolateTarget();
    if (index === 20 || index === 23) window.scrollTo({ top: 0, behavior: "instant" });
    else target?.scrollIntoView({ block: "center", behavior: "instant" });
    const title = select("#tutorial-title");
    title.classList.toggle("brand-wordmark", !skipped && index === 0);
    title.textContent = skipped ? text("Tutorial skipped", "Tutorial omitido") : text(...step().title);
    setMessage(skipped
      ? text("⚙ Replay anytime in Settings → Tutorial.", "⚙ Repite la guía en Ajustes → Tutorial.")
      : introEnding ? text("⚙ Replay the tutorial in Settings → Tutorial. Try a learning session anytime with the i button on Home.", "⚙ Repite el tutorial en Ajustes → Tutorial. Prueba una sesión cuando quieras con el botón i de Inicio.")
      : step().feedback ? feedbackByStep.get(index) === "incorrect"
        ? text("This card will appear more often in future sessions.", "Esta tarjeta aparecerá más a menudo en futuras sesiones.")
        : text("Correct! This helps the card appear less often in future sessions.", "¡Correcto! Esto ayuda a que la tarjeta aparezca menos en futuras sesiones.")
      : text(...step().body));
    const [current, total] = progress();
    select("#tutorial-counter").textContent = `${current}/${total}`;
    select("#tutorial-counter").setAttribute("aria-label", text(`Tip ${current} of ${total}`, `Consejo ${current} de ${total}`));
    nextButton.hidden = false;
    nextButton.disabled = !skipped && reviewCursor === null && Boolean(step().action);
    nextButton.textContent = skipped ? text("Got it", "Entendido") : index === steps.length - 1 || (!LEARNING_TUTORIAL_ENABLED && index === 14) ? text("Finish", "Terminar")
      : index === 14 ? text("Start learning", "Empezar") : text("Next", "Siguiente");
    select("#tutorial-space-hint").textContent = text("Press Spacebar", "Pulsa Espacio");
    laterButton.hidden = !LEARNING_TUTORIAL_ENABLED || skipped || index !== 14;
    laterButton.textContent = text("Maybe later", "Quizá después");
    prevButton.hidden = skipped;
    prevButton.disabled = index === 0 || (part === 2 && index === 15) || (practiceStarted && index >= 17 && (reviewCursor ?? practiceHistory.length - 1) === 0);
    prevButton.textContent = text("Prev", "Anterior");
    tabKey.hidden = skipped || step().action !== "tab";
    tabKey.setAttribute("aria-label", text("Press Tab", "Pulsar Tab"));
    tooltip.classList.toggle("is-welcome", !skipped && (index === 0 || Boolean(step().centered)));
    skipButton.hidden = skipped;
    skipButton.textContent = text("Skip tutorial", "Omitir tutorial");
    tooltip.classList.remove("is-appearing");
    void tooltip.offsetWidth;
    tooltip.classList.add("is-appearing");
    tooltip.scrollTop = 0;
    tipContent.scrollTop = 0;
    position();
    const focus = !skipped && step().focus ? target
      : !skipped && step().focusExample ? entry(".deck-entry-example-romaji")
      : !nextButton.disabled ? nextButton : target;
    (focus || tooltip).focus({ preventScroll: true });
    schedulePosition();
  }

  function next() {
    if (!active) return;
    if (skipped || index === steps.length - 1 || (!LEARNING_TUTORIAL_ENABLED && index === 14)) { finish(); return; }
    if (reviewCursor !== null) {
      reviewCursor += 1;
      index = practiceHistory[reviewCursor];
      if (reviewCursor === practiceHistory.length - 1) reviewCursor = null;
      render();
      return;
    }
    if (index === 14) { beginLearning(); return; }
    if (index === 23) { showPracticeTip(24); return; }
    if (index >= 19 && index <= 22) { continueSession(); return; }
    index += 1;
    render();
  }

  function previous() {
    if (!active || skipped || index === 0) return;
    if (introEnding) { introEnding = false; index = 14; render(); return; }
    if (part === 2 && index === 15) return;
    if (practiceStarted && index >= 17) {
      const current = reviewCursor ?? practiceHistory.length - 1;
      if (current <= 0) return;
      reviewCursor = current - 1;
      index = practiceHistory[reviewCursor];
      render();
      return;
    }
    index -= 1;
    render();
  }

  function advanceWithSpace() {
    if (skipped || reviewCursor !== null || !step().action) { next(); return; }
    if (step().action === "click") target?.click();
    else if (step().action === "tab") next();
    else if (step().action === "start") select("#start-button").click();
    else if (step().action === "grade") {
      gradePracticeCard("correct");
    } else if (step().action === "reveal") {
      wordPopupBlocksCardAdvance = false;
      hideWordTranslationPopup();
      handleFlashcardAction();
    }
  }

  function skip() {
    if (!active || skipped) return;
    passive = false;
    sessionControls.hidden = true;
    overlay.hidden = false;
    hideWordTranslationPopup();
    skipped = true;
    closeDeckMenu();
    render();
  }

  function finish(exitPractice = false) {
    const keepResults = !exitPractice && !skipped && part === 2 && practiceStarted && practicePhase === "summary";
    active = false;
    passive = false;
    sessionControls.hidden = true;
    heldAdvance = null;
    document.documentElement.classList.remove("tutorial-active");
    document.documentElement.classList.remove("tutorial-decks", "tutorial-readonly", "tutorial-count", "tutorial-lookup", "tutorial-results");
    document.documentElement.style.removeProperty("--tutorial-tip-height");
    overlay.hidden = true;
    restoreInert();
    closeDeckMenu();
    if (demoEntry?.isConnected) {
      if (originalEntry) demoEntry.replaceWith(originalEntry);
      else demoEntry.remove();
      filterDeckList(originalEntry?.querySelector(".deck-entry-japanese")?.value || "");
    }
    demoEntry = null;
    originalEntry = null;
    if (sizeSnapshot) {
      selectedSessionSize = sizeSnapshot.selected;
      sizeSnapshot.disabled.forEach(([button, disabled]) => {
        button.disabled = disabled;
        const chosen = button.dataset.sessionSize === String(selectedSessionSize);
        button.classList.toggle("is-selected", chosen);
        button.setAttribute("aria-pressed", String(chosen));
      });
      sizeSnapshot = null;
    }
    if (keepResults) select("#summary-back-button").focus({ preventScroll: true });
    else showScreen("home", () => select("#settings-button").focus({ preventScroll: true }));
  }

  function start(learningOnly = false) {
    if (learningOnly === true && !LEARNING_TUTORIAL_ENABLED) return;
    if (active || app.hidden) return;
    startedThisPage = true;
    try { localStorage.setItem(SEEN_KEY, "true"); } catch { /* Continue without persistent storage. */ }
    originalEntry = select(".deck-entry-row");
    part = learningOnly === true ? 2 : 1;
    index = part === 2 ? 15 : 0;
    introEnding = false;
    skipped = false;
    samples = null;
    practiceStarted = false;
    practiceHistory = [];
    reviewCursor = null;
    passive = false;
    active = true;
    document.documentElement.classList.add("tutorial-active");
    closeDeckMenu();
    showScreen("home");
    overlay.hidden = false;
    if (part === 2 && !saveTutorialWords()) { finish(); return; }
    render();
  }

  function autoStart() {
    if (startedThisPage || app.hidden) return;
    try { if (localStorage.getItem(SEEN_KEY) === "true") return; } catch { /* Show once in this page session. */ }
    start();
  }

  nextButton.addEventListener("click", next);
  prevButton.addEventListener("click", previous);
  tabKey.addEventListener("click", () => { if (step().action === "tab") next(); });
  skipButton.addEventListener("click", skip);
  sessionSkip.addEventListener("click", skip);
  laterButton.addEventListener("click", declineLearning);
  select("#tutorial-button").addEventListener("click", () => start());
  select("#learning-demo-button").hidden = !LEARNING_TUTORIAL_ENABLED;
  select("#learning-demo-button").addEventListener("click", () => start(true));
  window.JapaneseCardsTutorial = {
    get active() { return active; },
    get keepsMenuOpen() { return active && !skipped && Boolean(step().menu); },
    get session() { return active && !skipped && index === 16 && samples ? { cards: samples } : null; },
    onPracticeStart, onPracticeCard, onPracticeReveal, beforePracticeAdvance,
    onPracticeSummary() { if (active && !skipped && practiceStarted) showPracticeTip(23); },
    start, startLearning: () => start(true), skip, exitPractice: () => finish(true),
  };

  // Keep only the explained controls interactive. Inert also removes background controls from keyboard and assistive navigation.
  document.addEventListener("pointerdown", event => {
    if (!active || passive || practiceExitDialog.open || tooltip.contains(event.target) || sessionControls.contains(event.target)) return;
    if (reviewCursor !== null || (!skipped && index >= 17 && !step().action && !step().lookup)) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }, true);

  document.addEventListener("click", event => {
    if (!active || practiceExitDialog.open || tooltip.contains(event.target) || sessionControls.contains(event.target)) return;
    if (passive) {
      if (event.target.closest("[data-go-home]")) { event.preventDefault(); event.stopImmediatePropagation(); skip(); }
      return;
    }
    const allowed = target?.contains(event.target);
    const interactive = !skipped && reviewCursor === null && (Boolean(step().action) || step().chooseDirection || step().lookup || index === 6 || index === 7);
    if (step().lookup && select("#word-translation-popup").contains(event.target)) return;
    if (step().action === "start" && !event.target.closest("#start-button")) { event.preventDefault(); event.stopImmediatePropagation(); return; }
    if (!allowed || !interactive) { event.preventDefault(); event.stopImmediatePropagation(); return; }
    if (step().action === "click") {
      const clickedStep = index;
      // A browser may flush microtasks between capture and target listeners. Wait for the native action first.
      window.setTimeout(() => { if (active && !skipped && index === clickedStep) next(); }, 0);
    }
  }, true);

  document.addEventListener("keydown", event => {
    if (!active || practiceExitDialog.open) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!event.repeat) window.JapaneseCardsHandleBack();
      return;
    }
    if (passive) return;
    if (event.code === "Space" || event.key === " " || event.key === "Spacebar") {
      event.preventDefault();
      event.stopImmediatePropagation();
      spaceHandled = true;
      if (!event.repeat) advanceWithSpace();
      return;
    }
    if (event.key === "Enter" && !event.target.closest("button, select")) {
      event.preventDefault(); event.stopImmediatePropagation(); return;
    }
    if (event.key !== "Tab") return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (!event.shiftKey && !skipped && ((index === 3 && event.target === target) || (index === 5 && event.target === target))) {
      next(); return;
    }
    const controls = [
      ...(target ? [target, ...target.querySelectorAll("input, button, select, [tabindex]")] : []),
      prevButton, tabKey, laterButton, nextButton, skipButton,
    ].filter(element => !element.hidden && !element.disabled && !element.inert && element.tabIndex >= 0 && element.getClientRects().length);
    const current = controls.indexOf(document.activeElement);
    const offset = event.shiftKey ? -1 : 1;
    controls[(current + offset + controls.length) % controls.length]?.focus({ preventScroll: true });
  }, true);

  document.addEventListener("keyup", event => {
    if (spaceHandled && (event.code === "Space" || event.key === " " || event.key === "Spacebar")) {
      spaceHandled = false;
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }, true);
  window.addEventListener("blur", () => { spaceHandled = false; });

  document.addEventListener("focusin", event => {
    if (!active || passive || practiceExitDialog.open || tooltip.contains(event.target) || target?.contains(event.target) || sessionControls.contains(event.target)) return;
    (nextButton.disabled ? tooltip : nextButton).focus({ preventScroll: true });
  }, true);
  window.addEventListener("resize", schedulePosition);
  window.addEventListener("scroll", schedulePosition, true);
  window.visualViewport?.addEventListener("resize", schedulePosition);
  window.visualViewport?.addEventListener("scroll", schedulePosition);
  new MutationObserver(schedulePosition).observe(select("#default-deck-list"), { childList: true });
  new MutationObserver(schedulePosition).observe(select("#word-translation-popup"), { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden"] });
  new MutationObserver(schedulePosition).observe(select("#word-list"), { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden"] });
  if (typeof ResizeObserver === "function") {
    const layoutObserver = new ResizeObserver(schedulePosition);
    layoutObserver.observe(select("#word-list"));
    layoutObserver.observe(tooltip);
    layoutObserver.observe(select("#word-translation-popup"));
    // The results can shift when practice padding settles without changing the tooltip's size.
    layoutObserver.observe(select("#practice-screen"));
  }
  new MutationObserver(autoStart).observe(app, { attributes: true, attributeFilter: ["hidden"] });
  autoStart();
})();
