(() => {
  const gate = document.querySelector("#language-gate");
  const app = document.querySelector(".app-shell");
  const languageOptions = gate.querySelector(".language-options");
  const languageSelectorBack = document.querySelector("#language-selector-back");
  const loading = gate.querySelector(".language-loading");
  const loadingLabel = gate.querySelector("[data-loading-label]");
  const loadingFootnote = gate.querySelector("[data-loading-footnote]");
  const loadingPercent = gate.querySelector("[data-loading-percent]");
  const loadingTrack = gate.querySelector("[role='progressbar']");
  const loadingFill = gate.querySelector(".loading-fill");
  const nativeAlert = window.alert.bind(window);
  const nativePrompt = window.prompt.bind(window);
  let translationObserver = null;
  let transitionInProgress = false;
  let selectorOpeningTimer = null;
  let gateCanReturnToApp = false;
  let hasEnteredApp = false;

  const translations = new Map(Object.entries({
    "Did you mean…?": "¿Querías decir…?",
    "Grammar meanings": "Significados gramaticales",
    "Word suggestions": "Sugerencias de palabras",
    "No meaning found for this word.": "No se encontró el significado de esta palabra.",
    "Spelling suggestions": "Sugerencias de escritura",
    "Fill in Japanese (romaji), hiragana, and the meaning above first.": "Primero rellena japonés (romaji), hiragana y el significado de arriba.",
    "Next example": "Siguiente ejemplo",
    "Previous example": "Ejemplo anterior",
    "No more matching examples.": "No hay más ejemplos coincidentes.",
    "No matching bundled example. You can enter your own.": "No hay un ejemplo incluido para este significado. Puedes escribir el tuyo.",
    "Examples could not be loaded. Enter your own, or focus here to retry.": "No se pudieron cargar los ejemplos. Escribe el tuyo o vuelve a este campo para reintentar.",
    "Settings": "Ajustes",
    "Google Drive sync": "Sincronización con Google Drive",
    "Sync decks": "Sincronizar mazos",
    "Log out": "Cerrar sesión",
    "Continue with Google": "Continuar con Google",
    "JapanCards uses Google Drive only for the folder and deck files it creates for sync. Select the Drive file permission on Google’s consent screen to enable sync.": "JapanCards solo usa Google Drive para la carpeta y los archivos de mazos que crea para sincronizar. En la pantalla de consentimiento de Google, marca el permiso de archivos de Drive para activar la sincronización.",
    "Google Drive access is required. Turn sync on again and select the Drive file permission.": "Se requiere acceso a Google Drive. Vuelve a activar la sincronización y selecciona el permiso de archivos de Drive.",
    "Google may show a verification warning during testing. Use an approved test account.": "Google puede mostrar un aviso de verificación durante las pruebas. Usa una cuenta de prueba autorizada.",
    "Deck sync is unavailable.": "La sincronización de mazos no está disponible.",
    "Deck sync storage is unavailable.": "El almacenamiento de sincronización no está disponible.",
    "Connecting to Google Drive…": "Conectando con Google Drive…",
    "Waiting for Google sign-in…": "Esperando el inicio de sesión de Google…",
    "Google sign-in did not finish. Turn sync on to try again.": "El inicio de sesión de Google no se completó. Activa la sincronización para volver a intentarlo.",
    "Could not prepare Google sign-in. Turn sync on to try again.": "No se pudo preparar el inicio de sesión de Google. Activa la sincronización para volver a intentarlo.",
    "Google sign-in could not open. Check that a browser is installed, then try again.": "No se pudo abrir el inicio de sesión de Google. Comprueba que tienes un navegador instalado y vuelve a intentarlo.",
    "Google Drive session expired. Turn sync on to sign in again.": "La sesión de Google Drive ha caducado. Activa la sincronización para iniciar sesión de nuevo.",
    "Sync paused. Changes will retry when connected.": "Sincronización en pausa. Los cambios se enviarán cuando haya conexión.",
    "Logged out of Google Drive.": "Se ha cerrado la sesión de Google Drive.",
    "Google Drive decks": "Mazos de Google Drive",
    "Last updated": "Última actualización",
    "Last update unavailable": "Fecha de actualización no disponible",
    "No synced decks. Set up Google Drive sync in Settings.": "No hay mazos sincronizados. Configura la sincronización con Google Drive en Ajustes.",
    "Move this deck to Google Drive Trash": "Mover este mazo a la papelera de Google Drive",
    "Move this deck to Google Drive Trash?": "¿Mover este mazo a la papelera de Google Drive?",
    "Any copy already loaded on a device will stay there.": "Las copias ya cargadas en los dispositivos se conservarán.",
    "Move to Trash": "Mover a la papelera",
    "The deck could not be moved to Trash. Try again.": "No se pudo mover el mazo a la papelera. Inténtalo de nuevo.",
    "Loading Google Drive decks…": "Cargando los mazos de Google Drive…",
    "No decks in Google Drive yet.": "Aún no hay mazos en Google Drive.",
    "Google Drive decks could not be loaded.": "No se pudieron cargar los mazos de Google Drive.",
    "The selected Google Drive deck could not be loaded.": "No se pudo cargar el mazo seleccionado de Google Drive.",
    "Your current deck could not be prepared for sync. Try again before switching decks.": "No se pudo preparar el mazo actual para sincronizarlo. Vuelve a intentarlo antes de cambiar de mazo.",
    "Learning session tutorial": "Tutorial de una sesión de aprendizaje",
    "Starter decks": "Mazos preparados",
    "Reset setup": "Restablecer ajustes",
    "Reset setup?": "¿Restablecer los ajustes?",
    "This clears settings, learning history, and cached app data. Your current deck will be kept. The app will restart.": "Se borrarán los ajustes, el historial de aprendizaje y los datos en caché. Se conservará tu mazo actual. La aplicación se reiniciará.",
    "Reset and restart": "Restablecer y reiniciar",
    "Reset could not finish. Your current deck was kept. Please try again.": "No se pudo completar el restablecimiento. Se conservó tu mazo actual. Inténtalo de nuevo.",
    "Session complete": "Sesión completada",
    "Failed cards": "Tarjetas falladas",
    "No failed cards.": "No hay tarjetas falladas.",
    "I got it!": "¡Acerté!",
    "Remind me later": "Recordármelo más tarde",
    "Back to main": "Volver al inicio",
    "Let's go!": "¡Vamos!",
    "So good!": "¡Qué bien!",
    "Tasty!": "¡Qué rico!",
    "Dance dance dance!": "¡Baila, baila, baila!",
    "Nothing will stop me! 💪": "¡Nada me detendrá! 💪",
    "Look at me go!": "¡Mírame avanzar!",
    "On a roll!": "¡Estoy en racha!",
    "That felt good!": "¡Qué gusto!",
    "Keep it rolling!": "¡A seguir!",
    "More, please!": "¡Más, por favor!",
    "End this session?": "¿Terminar esta sesión?",
    "You'll return to the main menu.": "Volverás al menú principal.",
    "Keep studying": "Seguir estudiando",
    "End session": "Terminar sesión",
    "Reveal the answer": "Mostrar la respuesta",
    "Reviewed card": "Tarjeta repasada",
    "Language": "Idioma",
    "Back to settings": "Volver a ajustes",
    "About": "Acerca de",
    "About JapanCards": "Acerca de JapanCards",
    "Study Japanese vocabulary with flashcards. Start with a default deck, or create or import your own.": "Estudia vocabulario japonés con tarjetas. Empieza con un mazo predeterminado o crea o importa el tuyo.",
    "Optional Google Drive sync lets you study with the same deck across multiple devices.": "Con la sincronización opcional de Google Drive puedes estudiar con el mismo mazo en varios dispositivos.",
    "Legal": "Información legal",
    "Legal document": "Documento legal",
    "Privacy Policy": "Política de privacidad",
    "Terms of Service": "Condiciones del servicio",
    "Sources and licenses": "Fuentes y licencias",
    "Deck name": "Nombre del mazo",
    "Destination directory": "Carpeta de destino",
    "Downloads folder (internal storage / Download)": "Carpeta Descargas (almacenamiento interno / Download)",
    "Your browser’s default download location. Check your browser’s download settings for the exact folder.": "La ubicación de descargas predeterminada del navegador. Consulta sus ajustes de descargas para conocer la carpeta exacta.",
    "The deck could not be exported. Check available space and try again.": "No se pudo exportar el mazo. Comprueba el espacio disponible e inténtalo de nuevo.",
    "Export failed. Check available space and try again.": "La exportación ha fallado. Comprueba el espacio disponible e inténtalo de nuevo.",
    "Allow storage access to save the deck in Downloads.": "Permite el acceso al almacenamiento para guardar el mazo en Descargas.",
    "Save deck": "Guardar mazo",
    "Saving deck…": "Guardando mazo…",
    "Deck saved.": "Mazo guardado.",
    "Done": "Listo",
    "Successfully exported": "Exportado correctamente",
    "Deck saved to Downloads.": "Mazo guardado en Descargas.",
    "Download started. Check your browser downloads.": "Descarga iniciada. Consulta las descargas del navegador.",
    "Show me": "Quiero ver primero",
    "Japanese first": "Japonés primero",
    "English first": "Traducción primero",
    "Cards per session": "Tarjetas por sesión",
    "Cards per practice session": "Tarjetas por sesión de práctica",
    "Whole deck": "Todo el mazo",
    "Start session": "Empezar sesión",
    "Romaji meanings use ": "Los significados en romaji usan ",
    "Some Spanish meanings draw on the ": "Algunos significados en español se basan en el ",
    "Korean Basic Dictionary": "Diccionario básico del coreano",
    " from the National Institute of Korean Language (": " del Instituto Nacional de la Lengua Coreana (",
    " by James William Breen and EDRDG. The lookup uses ": " de James William Breen y EDRDG. La búsqueda usa ",
    " to help rank results. Both sources are licensed under ": " para ordenar los resultados. Ambas fuentes están bajo la licencia ",
    "Browse default decks": "Explorar mazos predeterminados",
    "Deck tools": "Herramientas del mazo",
    "Clear deck": "Vaciar mazo",
    "Import deck": "Importar mazo",
    "Import from device storage": "Importar desde el dispositivo",
    "Export deck": "Exportar mazo",
    "View deck (0)": "Ver mazo (0)",
    "Practice": "Práctica",
    "Scroll card content": "Desplazar el contenido de la tarjeta",
    "Language": "Idioma",
    "Back": "Volver",
    "Tap the card to discover its meaning before moving on.": "Toca la tarjeta para descubrir su significado antes de continuar.",
    "Tap to reveal translation": "Toca para ver la traducción",
    "Session progress. Click a shown dot to review that card.": "Progreso de la sesión. Pulsa un punto visible para repasar esa tarjeta.",
    "Current deck": "Mazo actual",
    "No matching words in this deck.": "No hay palabras coincidentes en este mazo.",
    "Overwrite existing card?": "¿Sobrescribir la tarjeta existente?",
    "This word already exists in your deck. Replace its meanings and examples with this card?": "Esta palabra ya existe en tu mazo. ¿Quieres reemplazar sus significados y ejemplos con esta tarjeta?",
    "Overwrite": "Sobrescribir",
    "Add words to the current deck": "Añadir palabras al mazo actual",
    "Add another meaning": "Añadir otro significado",
    "Add card to deck": "Añadir tarjeta al mazo",
    "Tab": "Tab",
    "Enter": "Intro",
    "Default decks": "Mazos predeterminados",
    "Choose a starter deck. Loading one will replace the current one.": "Elige un mazo inicial. Al cargarlo, se reemplazará el actual.",
    "Default deck meanings and examples come from the ": "Los significados y ejemplos de los mazos predeterminados proceden del ",
    "). The decks follow ": "). Los mazos siguen ",
    "Noos’s Japanese frequency list": "la lista de frecuencias del japonés de Noos",
    ", based on Leipzig Corpora Collection news counts (": ", basada en los recuentos de noticias de Leipzig Corpora Collection (",
    ".": ".",
    "DEFAULT DECK": "MAZO PREDETERMINADO",
    "Replace your deck?": "¿Reemplazar tu mazo?",
    "Cancel": "Cancelar",
    "Replace and load": "Reemplazar y cargar",
    "Add a new Card": "Añadir una tarjeta",
    "Japanese (romaji)": "Japonés (romaji)",
    "e.g. ohayou": "p. ej., ohayou",
    "Hiragana": "Hiragana",
    "English meaning(s)": "Significado(s)",
    "e.g. good morning": "p. ej., buenos días",
    "Example (romaji)": "Ejemplo (romaji)",
    "Example (hiragana)": "Ejemplo (hiragana)",
    "Example translation": "Traducción del ejemplo",
    "Press Tab after an example translation to add another meaning": "Pulsa Tab después de la traducción de un ejemplo para añadir otro significado",
    "Press Enter to add": "Pulsa Intro para añadir",
    "Add": "Añadir",
    "Back to learning": "Volver al aprendizaje",
    "Clear your deck?": "¿Vaciar tu mazo?",
    "This cannot be undone.": "Esta acción no se puede deshacer.",
    "Delete all cards": "Eliminar todas las tarjetas",
    "Browse default decks": "Explorar mazos predeterminados",
    "Remove this word": "Eliminar esta palabra",
    "Edit": "Editar",
    "Add a deck entry": "Añadir una entrada al mazo",
    "New Japanese word in romaji": "Nueva palabra japonesa en romaji",
    "New word in hiragana": "Nueva palabra en hiragana",
    "English meaning": "Significado",
    "New English meaning": "Nuevo significado",
    "Press Tab for another meaning": "Pulsa Tab para añadir otro significado",
    "Press Enter to add card": "Pulsa Intro para añadir la tarjeta",
    "Press ": "Pulsa ",
    " for another meaning": " para añadir otro significado",
    " to add card": " para añadir la tarjeta",
    "Another meaning": "Otro significado",
    "New Example (romaji)": "Nuevo ejemplo (romaji)",
    "New Example (hiragana)": "Nuevo ejemplo (hiragana)",
    "New Example translation": "Nueva traducción del ejemplo",
    "Try again": "Intentar de nuevo",
    "Loading available decks…": "Cargando mazos disponibles…",
    "No default decks are available yet.": "Todavía no hay mazos predeterminados disponibles.",
    "1 available": "1 disponible",
    "Replace your deck?": "¿Reemplazar tu mazo?",
    "Load this deck?": "¿Cargar este mazo?",
    "Load deck": "Cargar mazo",
    "Loading…": "Cargando…",
    "This page was opened directly from disk. Open Japanese Cards through a website or local web server to load its JSON decks.": "Esta página se abrió directamente desde el disco. Abre Japanese Cards desde un sitio web o un servidor local para cargar sus mazos JSON.",
    "Your current deck is unchanged; try again.": "Tu mazo actual no ha cambiado. Inténtalo de nuevo.",
    "The cards will be saved in this browser.": "Las tarjetas se guardarán en este navegador.",
    "This cannot be undone. Export a backup first if you want to keep your current cards.": "Esta acción no se puede deshacer. Exporta una copia de seguridad si quieres conservar tus tarjetas actuales.",
    "Edit word": "Editar palabra",
    "Save changes": "Guardar cambios",
    "Back to learning": "Volver al aprendizaje",
    "The saved deck could not be deleted from this browser.": "No se pudo eliminar el mazo guardado en este navegador.",
    "Saved deck could not be read. Export a backup after restoring it.": "No se pudo leer el mazo guardado. Restáuralo y exporta una copia de seguridad.",
    "Browser storage is unavailable. Export a backup before closing this page.": "El almacenamiento del navegador no está disponible. Exporta una copia de seguridad antes de cerrar esta página.",
    "The card could not be saved in this browser. Export a backup before closing this page.": "No se pudo guardar la tarjeta en este navegador. Exporta una copia de seguridad antes de cerrar esta página.",
    "The word could not be removed from browser storage.": "No se pudo eliminar la palabra del almacenamiento del navegador.",
    "Name this deck:": "Ponle un nombre a este mazo:",
    "Japanese deck": "Mazo de japonés",
    "Replace deck": "Reemplazar mazo",
    "Export a backup first if you want to keep your current cards.": "Exporta primero una copia de seguridad si quieres conservar tus tarjetas actuales.",
    "The deck could not be saved in this browser. Export a backup before closing this page.": "No se pudo guardar el mazo en este navegador. Exporta una copia de seguridad antes de cerrar esta página.",
    "The deck could not be imported.": "No se pudo importar el mazo.",
    "Add your first word to start practicing or import a deck.": "Añade tu primera palabra para empezar a practicar o importa un mazo.",
    "Guess": "Adivina",
    "Next": "Siguiente",
    "Grade": "Evalúa",
    "Current card ": "Tarjeta actual ",
    ", answer revealed": ", respuesta revelada",
    ", guess this card": ", intenta adivinar esta tarjeta",
    "Review card ": "Repasar tarjeta ",
    "Session progress, card ": "Progreso de la sesión, tarjeta ",
    " of ": " de ",
    ". Click a shown dot to review it. The marker shows the current card.": ". Pulsa un punto visible para repasarlo. El indicador muestra la tarjeta actual.",
    "Loading available decks…": "Cargando mazos disponibles…",
    "The deck file at ": "El archivo de mazo en ",
    " returned HTTP ": " devolvió el estado HTTP ",
    "Could not load ": "No se pudo cargar ",
    ". Check the connection and try again.": ". Comprueba la conexión e inténtalo de nuevo.",
    "The new deck could not be saved in this browser.": "No se pudo guardar el nuevo mazo en este navegador.",
    "Added “": "Se añadió «",
    "” to your deck.": "» a tu mazo.",
    "This will delete the 1 card saved in this browser.": "Se eliminará la única tarjeta guardada en este navegador.",
    "This will delete all ": "Se eliminarán las ",
    " cards saved in this browser.": " tarjetas guardadas en este navegador."
  }).map(([source, target]) => [source.trim(), target.trim()]));

  const exactPatterns = [
    [/^(\d+) Cards in your deck$/, (_, n) => `${n} tarjetas en tu mazo`],
    [/^View deck \((\d+)\)$/, (_, n) => `Ver mazo (${n})`],
    [/^1 word in your deck$/, () => "1 palabra en tu mazo"],
    [/^(\d+) words?$/, (_, n) => `${n} ${n === "1" ? "palabra" : "palabras"}`],
    [/^(\d+) cards?$/, (_, n) => `${n} ${n === "1" ? "tarjeta" : "tarjetas"}`],
    [/^(\d+) \/ (\d+) correct$/, (_, a, b) => `${a} de ${b} correctas`],
    [/^(\d+) (card|cards) left$/, (_, n) => `${n} ${n === "1" ? "tarjeta" : "tarjetas"} restantes`],
    [/^Remove (.+)$/, (_, word) => `Eliminar ${word}`],
    [/^Edit (.+)$/, (_, word) => `Editar ${word}`],
    [/^New (.+)$/, (_, label) => `Nuevo ${label.toLowerCase()}`],
    [/^(\d+) available$/, (_, n) => `${n} ${n === "1" ? "disponible" : "disponibles"}`],
    [/^Most common Japanese — ([\d,]+) words$/, (_, n) => `Palabras japonesas más frecuentes — ${n}`],
    [/^“(.+)” contains (\d+) cards?\. It will replace your current deck of (\d+) (card|cards)\.$/, (_, name, count, total) => `«${name}» contiene ${count} tarjetas. Reemplazará tu mazo actual de ${total} ${total === "1" ? "tarjeta" : "tarjetas"}.`],
    [/^Load “(.+)” with (\d+) cards?\?$/, (_, name, count) => `¿Cargar «${name}» con ${count} tarjetas?`],
    [/^Loading “(.+)”…$/, (_, name) => `Cargando «${name}»…`],
    [/^Added “(.+)” to your deck\.$/, (_, name) => `Se añadió «${name}» a tu mazo.`],
    [/^This will delete all (\d+) cards saved in this browser\.$/, (_, n) => `Se eliminarán las ${n} tarjetas guardadas en este navegador.`],
    [/^This replaces (\d+) cards? in your current deck with (\d+) from the selected deck\.$/, (_, current, imported) => `Se reemplazarán ${current} ${current === "1" ? "tarjeta" : "tarjetas"} de tu mazo actual por ${imported} del mazo seleccionado.`],
    [/^The deck file at (.+) returned HTTP (\d+)\.$/, (_, path, status) => `El archivo de mazo en ${path} devolvió el estado HTTP ${status}.`],
    [/^Could not load (.+)\. Check the connection and try again\.$/, (_, path) => `No se pudo cargar ${path}. Comprueba la conexión e inténtalo de nuevo.`],
    [/^Session progress, card (\d+) of (\d+)\. Click a shown dot to review it\. The marker shows the current card\.$/, (_, shown, total) => `Progreso de la sesión, tarjeta ${shown} de ${total}. Pulsa un punto visible para repasarlo. El indicador muestra la tarjeta actual.`],
    [/^Current card (\d+) of (\d+), answer revealed$/, (_, shown, total) => `Tarjeta actual ${shown} de ${total}, respuesta revelada`],
    [/^Current card (\d+) of (\d+), guess this card$/, (_, shown, total) => `Tarjeta actual ${shown} de ${total}, intenta adivinar esta tarjeta`],
    [/^Review card (\d+) of (\d+)$/, (_, shown, total) => `Repasar tarjeta ${shown} de ${total}`],
    [/^(.+) · Imported (\d+) (card|cards)\.$/, (_, prefix, count) => `${prefix} · Importadas ${count} ${count === "1" ? "tarjeta" : "tarjetas"}.`],
    [/^(.+) Your current deck is unchanged; try again\.$/, (_, message) => `${translateText(message)} Tu mazo actual no ha cambiado. Inténtalo de nuevo.`]
  ];

  const attributeTranslations = new Map(Object.entries({
    "Browse default decks": "Explorar mazos predeterminados",
    "Deck tools": "Herramientas del mazo",
    "Cards per practice session": "Tarjetas por sesión de práctica",
    "Practice": "Práctica",
    "Reveal the answer": "Mostrar la respuesta",
    "Answer revealed. Drag up if correct or down to review later.": "Respuesta revelada. Arrastra hacia arriba si acertaste o hacia abajo para repasarla más tarde.",
    "Reviewed card": "Tarjeta repasada",
    "Choose language": "Elegir idioma",
    "Session progress, card ": "Progreso de la sesión, tarjeta ",
    "Click a shown dot to review that card.": "Pulsa un punto visible para repasar esa tarjeta.",
    "Remove this word": "Eliminar esta palabra",
    "Add a deck entry": "Añadir una entrada al mazo",
    "Japanese (romaji)": "Japonés (romaji)",
    "New Japanese word in romaji": "Nueva palabra japonesa en romaji",
    "Hiragana": "Hiragana",
    "New word in hiragana": "Nueva palabra en hiragana",
    "English meaning": "Significado",
    "New English meaning": "Nuevo significado",
    "Example in romaji": "Ejemplo en romaji",
    "Example in hiragana": "Ejemplo en hiragana",
    "Example translation": "Traducción del ejemplo"
  }));

  function translateText(value) {
    const trimmed = value.trim();
    if (!trimmed) return value;
    let translated = translations.get(trimmed);
    if (translated === undefined) {
      const match = exactPatterns.find(([pattern]) => pattern.test(trimmed));
      if (match) translated = trimmed.replace(match[0], match[1]);
    }
    if (translated === undefined) return value;
    const leading = value.match(/^\s*/)?.[0] || "";
    const trailing = value.match(/\s*$/)?.[0] || "";
    return `${leading}${translated}${trailing}`;
  }

  function translateTree(root) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    nodes.forEach((node) => {
      const translated = translateText(node.nodeValue);
      if (translated !== node.nodeValue) node.nodeValue = translated;
    });
    if (root.nodeType === Node.ELEMENT_NODE) {
      ["aria-label", "title", "placeholder"].forEach((attribute) => {
        if (!root.hasAttribute(attribute)) return;
        const value = root.getAttribute(attribute);
        const translated = attributeTranslations.get(value) || translateText(value);
        if (translated !== value) root.setAttribute(attribute, translated);
      });
      root.querySelectorAll("[aria-label], [title], [placeholder]").forEach((element) => {
        ["aria-label", "title", "placeholder"].forEach((attribute) => {
          if (!element.hasAttribute(attribute)) return;
          const value = element.getAttribute(attribute);
          const translated = attributeTranslations.get(value) || translateText(value);
          if (translated !== value) element.setAttribute(attribute, translated);
        });
      });
    }
  }

  function applySpanish() {
    document.documentElement.lang = "es";
    document.title = "Japanese Cards — Aprende japonés";
    translateTree(document.body);
    window.alert = (message) => nativeAlert(translateText(String(message)));
    window.prompt = (message, value) => nativePrompt(translateText(String(message)), value);
    translationObserver?.disconnect();
    translationObserver = new MutationObserver((mutations) => {
      mutations.forEach((mutation) => {
        if (mutation.type === "childList") mutation.addedNodes.forEach((node) => {
          if (node.nodeType === Node.TEXT_NODE) node.nodeValue = translateText(node.nodeValue);
          else if (node.nodeType === Node.ELEMENT_NODE) translateTree(node);
        });
        else if (mutation.type === "attributes") translateTree(mutation.target);
      });
    });
    translationObserver.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["aria-label", "title", "placeholder"] });
  }

  function startSelection(language) {
    if (transitionInProgress) return;
    gate.classList.remove("is-initial-entry");
    const currentLanguage = localStorage.getItem("japanese-cards.current-language")
      || sessionStorage.getItem("japanese-cards.current-language");
    if (hasEnteredApp && gateCanReturnToApp && currentLanguage === language) {
      returnToAppFromLanguageSelector();
      return;
    }
    if (currentLanguage && currentLanguage !== language) {
      sessionStorage.setItem("japanese-cards.pending-language", language);
      window.location.reload();
      return;
    }
    transitionInProgress = true;
    localStorage.setItem("japanese-cards.current-language", language);
    sessionStorage.setItem("japanese-cards.current-language", language);
    if (language === "es") applySpanish();
    else document.documentElement.lang = "en";
    languageOptions.hidden = true;
    loading.hidden = false;
    loadingLabel.textContent = language === "es" ? "Preparando todo" : "Getting things ready";
    loadingFootnote.textContent = language === "es" ? "Preparando tu espacio de estudio" : "Preparing your study space";
    const start = performance.now();
    const duration = 1500;
    const stages = [
      [0, 0], [165, 10], [337.5, 23], [540, 24], [750, 42],
      [892.5, 46], [1125, 66], [1297.5, 67], [1500, 80]
    ];
    const tick = (now) => {
      const elapsed = Math.min(duration, now - start);
      const stageIndex = stages.findIndex(([time]) => time >= elapsed);
      const nextStage = stages[Math.max(1, stageIndex)];
      const previousStage = stages[Math.max(0, stageIndex - 1)];
      const fraction = nextStage[0] === previousStage[0] ? 1 : (elapsed - previousStage[0]) / (nextStage[0] - previousStage[0]);
      const eased = fraction * fraction * (3 - 2 * fraction);
      const percent = Math.round(previousStage[1] + (nextStage[1] - previousStage[1]) * eased);
      loadingFill.style.width = `${percent}%`;
      loadingPercent.textContent = `${percent}%`;
      loadingTrack.setAttribute("aria-valuenow", String(percent));
      if (elapsed < duration) requestAnimationFrame(tick);
      else window.setTimeout(() => {
        gate.classList.add("is-leaving");
        window.setTimeout(() => {
          gate.hidden = true;
          app.hidden = false;
          app.classList.add("is-entering-app");
          window.setTimeout(() => app.classList.remove("is-entering-app"), 500);
          hasEnteredApp = true;
          gateCanReturnToApp = false;
          sessionStorage.removeItem("japanese-cards.return-to-settings");
          transitionInProgress = false;
        }, 280);
      }, 80);
    };
    requestAnimationFrame(tick);
  }

  document.querySelectorAll("[data-language]").forEach((button) => button.addEventListener("click", () => startSelection(button.dataset.language)));
  function showLanguageSelector(canReturnToApp) {
    if (transitionInProgress) return;
    gateCanReturnToApp = canReturnToApp;
    languageSelectorBack.hidden = !canReturnToApp;
    transitionInProgress = true;
    languageOptions.hidden = false;
    loading.hidden = true;
    loadingFill.style.width = "0%";
    loadingPercent.textContent = "0%";
    loadingTrack.setAttribute("aria-valuenow", "0");
    gate.hidden = false;
    gate.classList.remove("is-initial-entry");
    gate.classList.remove("is-leaving");
    gate.classList.add("is-returning");
    app.classList.add("is-leaving-app");
    selectorOpeningTimer = window.setTimeout(() => {
      app.hidden = true;
      app.classList.remove("is-leaving-app");
      gate.classList.remove("is-returning");
      selectorOpeningTimer = null;
      transitionInProgress = false;
    }, 240);
    if (canReturnToApp) window.dispatchEvent(new Event("japanese-cards:language-opened"));
  }

  function returnToAppFromLanguageSelector(fromHistory = false) {
    if (transitionInProgress && fromHistory !== true) return true;
    if (!gateCanReturnToApp) return transitionInProgress;
    if (selectorOpeningTimer !== null) {
      window.clearTimeout(selectorOpeningTimer);
      selectorOpeningTimer = null;
      transitionInProgress = false;
    }
    gateCanReturnToApp = false;
    gate.hidden = true;
    gate.classList.remove("is-leaving", "is-returning");
    app.hidden = false;
    app.classList.remove("is-leaving-app");
    if (sessionStorage.getItem("japanese-cards.return-to-settings") === "true") {
      sessionStorage.removeItem("japanese-cards.return-to-settings");
      window.dispatchEvent(new Event("japanese-cards:show-settings"));
    }
    return true;
  }

  window.JapaneseCardsLanguageNavigation = {
    isSelectorVisible: () => !gate.hidden,
    backFromSelector: returnToAppFromLanguageSelector,
    backFromHome() {
      if (transitionInProgress) return true;
      return false;
    },
    chooseFromSettings() {
      sessionStorage.setItem("japanese-cards.return-to-settings", "true");
      showLanguageSelector(true);
    },
  };
  document.querySelector("#language-back-button").addEventListener("click", () => {
    sessionStorage.setItem("japanese-cards.return-to-settings", "true");
    showLanguageSelector(true);
  });
  languageSelectorBack.addEventListener("click", returnToAppFromLanguageSelector);

  const pendingLanguage = sessionStorage.getItem("japanese-cards.pending-language");
  if (pendingLanguage === "en" || pendingLanguage === "es") {
    sessionStorage.removeItem("japanese-cards.pending-language");
    localStorage.setItem("japanese-cards.current-language", pendingLanguage);
    sessionStorage.setItem("japanese-cards.current-language", pendingLanguage);
    startSelection(pendingLanguage);
  } else {
    const savedLanguage = localStorage.getItem("japanese-cards.current-language")
      || sessionStorage.getItem("japanese-cards.current-language");
    if (savedLanguage === "en" || savedLanguage === "es") {
      localStorage.setItem("japanese-cards.current-language", savedLanguage);
      sessionStorage.setItem("japanese-cards.current-language", savedLanguage);
      if (savedLanguage === "es") applySpanish();
      gate.hidden = true;
      app.hidden = false;
      hasEnteredApp = true;
    }
  }
})();
