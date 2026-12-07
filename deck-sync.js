((root) => {
  const DB_NAME = "japanese-cards.deck-sync";
  const PREFERENCES_KEY = "japanese-cards.deck-sync.v1";
  const POLL_INTERVAL = 25_000;
  const SIGN_IN_READY = "JapanCards uses Google Drive only for the folder and deck files it creates for sync. Select the Drive file permission on Google’s consent screen to enable sync.";

  function endpointUrl(value) {
    try {
      const url = new URL(value);
      const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
      if (url.protocol === "https:" || (loopback && url.protocol === "http:")) return url.origin;
    } catch { /* an unconfigured frontend can still use its local deck */ }
    return "";
  }

  function openJournal(name) {
    return new Promise((resolve, reject) => {
      const request = root.indexedDB.open(name, 1);
      request.onupgradeneeded = () => {
        const store = request.result.createObjectStore("decks", { keyPath: "deckId" });
        store.createIndex("pendingAccount", "pendingAccount");
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error("Sync storage is blocked"));
    });
  }

  function readJournal(db, query) {
    return new Promise((resolve, reject) => {
      const request = query(db.transaction("decks").objectStore("decks"));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  function updateJournal(db, id, update) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction("decks", "readwrite");
      const store = tx.objectStore("decks");
      const get = store.get(id);
      let updated;
      let failure;
      get.onsuccess = () => {
        try {
          updated = update(get.result);
          if (updated && updated !== get.result) store.put(updated);
        } catch (error) {
          failure = error;
          tx.abort();
        }
      };
      tx.oncomplete = () => resolve(updated);
      tx.onabort = () => reject(failure || tx.error);
    });
  }

  const sameCards = (left, right) => left === right
    || (left?.length === right?.length && JSON.stringify(left) === JSON.stringify(right));

  function timedSignal(parent, timeout) {
    const controller = new AbortController();
    const abort = () => controller.abort();
    const timer = root.setTimeout(abort, timeout);
    if (parent.aborted) abort();
    else parent.addEventListener("abort", abort, { once: true });
    return {
      signal: controller.signal,
      dispose() {
        root.clearTimeout(timer);
        parent.removeEventListener("abort", abort);
      },
    };
  }

  function create({ endpoint, storageNamespace = "", core, active, canApply, canRestore, apply, restore, status, changed }) {
    const url = endpointUrl(endpoint);
    if (!url || !core) return null;
    const { snapshot, identifyCards, recordChanges, merge, materialize, validate } = core;
    const storageSuffix = storageNamespace ? `.${storageNamespace}` : "";
    const preferencesKey = PREFERENCES_KEY + storageSuffix;
    const journalName = DB_NAME + storageSuffix;
    let preferences;
    try { preferences = JSON.parse(root.localStorage.getItem(preferencesKey)); } catch { /* start signed out */ }
    preferences = preferences || {};
    const actor = preferences.actor || root.crypto.randomUUID?.()
      || Array.from(root.crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, "0")).join("");
    let db;
    let storageError = false;
    let journal = Promise.resolve();
    let generation = 0;
    let stopped = false;
    let working = false;
    let needsRetry = false;
    let signInBusy = false;
    let revoking = false;
    let timer;
    let socket;
    let signInTimer;
    let interval;
    let message = "";
    const requested = new Set();
    const failedCaptures = new Set();
    const handlers = new AbortController();
    let connection = new AbortController();
    const live = () => preferences.enabled && preferences.session && !stopped;

    function publish() {
      if (stopped) return;
      status({
        enabled: Boolean(live()),
        loggedIn: Boolean(preferences.session),
        signInUrl: preferences.pending?.url || "",
        signInTesting: preferences.pending?.testing === true,
        message: storageError ? "Deck sync storage is unavailable." : message || (preferences.pending ? SIGN_IN_READY : ""),
      });
    }

    function savePreferences(next) {
      root.localStorage.setItem(preferencesKey, JSON.stringify({ ...next, actor }));
      preferences = next;
      publish();
    }

    function enqueue(task) {
      const run = journal.then(async () => {
        if (stopped) return;
        if (!db) db = await openJournal(journalName);
        if (stopped) { db.close(); db = null; return; }
        db.onversionchange = () => { db?.close(); db = null; };
        const result = await task(db);
        if (storageError) { storageError = false; publish(); }
        return result;
      });
      journal = run.catch(() => { storageError = true; publish(); });
      return run;
    }

    async function request(path, { body, token, parent = handlers.signal, timeout = 45_000, method = body === undefined ? "GET" : "POST" } = {}) {
      const headers = {};
      if (token) headers.Authorization = `Bearer ${token}`;
      if (body !== undefined) headers["Content-Type"] = "application/json";
      const { signal, dispose } = timedSignal(parent, timeout);
      try {
        const response = await root.fetch(url + path, {
          method, headers, body: body === undefined ? undefined : JSON.stringify(body),
          cache: "no-store", signal,
        });
        if (!response.ok) {
          const error = new Error(`Sync request failed (${response.status})`);
          error.status = response.status;
          throw error;
        }
        return response.status === 204 ? null : await response.json();
      } finally { dispose(); }
    }

    function claimDeck(record, current, account) {
      if (!record || !account || !record.owner || account === record.owner) return record;
      const { archived = {}, deck, name, owner } = record;
      const prior = Object.hasOwn(archived, account) ? archived[account] : undefined;
      const otherAccounts = { ...archived, [owner]: { deck, name } };
      delete otherAccounts[account];
      return {
        deckId: current.deckId,
        deck: merge(prior?.deck, snapshot(current.deckId, current.cards)),
        name: current.name || prior?.name,
        local: current.cards,
        owner: account,
        archived: otherAccounts,
        revision: record.revision + 1,
        pendingAccount: current.available === false ? undefined : account,
        stagedLoad: record.stagedLoad,
      };
    }

    function capture(current, { before, loaded = false, trackLoad = loaded } = {}) {
      const account = preferences.session?.accountId;
      const loadedAt = trackLoad && account && current.available !== false ? Date.now() : undefined;
      const update = enqueue(database => updateJournal(database, current.deckId, (saved) => {
        const record = claimDeck(saved, current, account);
        const stage = record?.stagedLoad;
        const useStage = stage && stage.account === account && sameCards(stage.local, current.cards);
        const prior = failedCaptures.has(current.deckId) ? record?.local : before;
        const oldCards = prior || record?.local || current.cards;
        let deck = record?.deck || snapshot(current.deckId, oldCards);
        if (useStage) deck = merge(deck, stage.deck);
        else if (loaded) deck = merge(deck, snapshot(current.deckId, current.cards));
        else if (!sameCards(record?.applying, current.cards) && !sameCards(oldCards, current.cards)) {
          deck = recordChanges(deck, oldCards, current.cards, actor);
        }
        const name = current.name || (useStage && stage.name) || record?.name;
        const latestLoad = loadedAt === undefined ? record?.loadedAt : Math.max(loadedAt, record?.loadedAt || 0);
        const modified = deck !== record?.deck || name !== record?.name || latestLoad !== record?.loadedAt
          || (account && record?.owner !== account);
        if (!modified && !useStage && !record?.applying && sameCards(record?.local, current.cards)) return record;
        return {
          ...record, deckId: current.deckId, deck, name, loadedAt: latestLoad, local: current.cards, applying: undefined,
          owner: account || record?.owner, stagedLoad: useStage || loaded ? undefined : stage,
          revision: (record?.revision || 0) + Number(modified),
          pendingAccount: modified && account && current.available !== false ? account : record?.pendingAccount,
        };
      }));
      return update.then(
        result => { failedCaptures.delete(current.deckId); return result; },
        error => { failedCaptures.add(current.deckId); throw error; },
      );
    }

    function captureActive() {
      const current = active();
      return current.storageCurrent === false ? journal : capture(current);
    }

    async function stageLoad(current, remote) {
      const account = preferences.session?.accountId;
      const shouldMerge = live();
      const record = await enqueue(database => updateJournal(database, current.deckId, (saved) => {
        const previous = claimDeck(saved, current, account);
        const deck = merge(previous?.deck, remote || snapshot(current.deckId, current.cards));
        const local = shouldMerge ? materialize(deck) : current.cards;
        return {
          ...previous, deckId: current.deckId,
          stagedLoad: { deck, local, account, name: current.name },
        };
      }));
      return record.stagedLoad.local;
    }

    async function applyLatest(epoch = generation) {
      if (!live() || epoch !== generation || !canApply()) return;
      return enqueue(async database => {
        if (!live() || epoch !== generation || !canApply()) return;
        const current = active();
        const record = await readJournal(database, store => store.get(current.deckId));
        if (!live() || epoch !== generation || !record || record.receivedAccount !== preferences.session.accountId) return;
        const bySyncId = new Map(current.cards.map(card => [card.syncId, card]));
        const cards = materialize(record.deck).map(card => {
          const previous = bySyncId.get(card.syncId);
          if (!previous) return card;
          const next = { ...previous, ...card, id: previous.id };
          return sameCards([next], [previous]) ? previous : next;
        });
        if (sameCards(current.cards, cards)) return;
        await updateJournal(database, current.deckId, saved => ({ ...saved, applying: cards }));
        const latest = active();
        if (epoch !== generation || !live() || !canApply()
          || latest.deckId !== current.deckId || latest.cards !== current.cards) return;
        if (apply(current.deckId, cards)) {
          await updateJournal(database, current.deckId, saved => ({ ...saved, local: cards, applying: undefined }));
        }
      });
    }

    function wake(deckId, delay = 250) {
      if (!live()) return;
      if (deckId === undefined) {
        const current = active();
        if (current.available !== false) deckId = current.deckId;
      }
      if (deckId) requested.add(deckId);
      if (working) return;
      root.clearTimeout(timer);
      timer = root.setTimeout(() => void exchange(), delay);
    }

    const deckPath = deckId => `/deck?deckId=${encodeURIComponent(deckId)}`;

    async function restoreSignInDeck(epoch, token) {
      if (!canRestore()) return false;
      const starting = active();
      const isCurrent = () => {
        const current = active();
        return live() && epoch === generation && canRestore()
          && current.deckId === starting.deckId && current.cards === starting.cards;
      };
      const options = { token, parent: connection.signal };
      const catalog = await request(`/decks?excludeLoadActor=${encodeURIComponent(actor)}`, options);
      if (!Array.isArray(catalog?.decks)) throw new Error("Invalid Drive deck list");
      if (!isCurrent()) return false;
      const modifiedAt = deck => Date.parse(deck.updatedAt) || 0;
      const loadedAt = deck => Number.isSafeInteger(deck.loadedAt) && deck.loadedAt > 0 ? deck.loadedAt : 0;
      const [recent] = catalog.decks.filter(deck => typeof deck?.deckId === "string" && deck.deckId)
        .sort((left, right) => loadedAt(right) - loadedAt(left) || modifiedAt(right) - modifiedAt(left));
      if (recent && recent.deckId !== starting.deckId) {
        const result = await request(deckPath(recent.deckId), options);
        if (!isCurrent()) return false;
        if (!validate(result?.deck) || result.deck.deckId !== recent.deckId) throw new Error("Invalid recent Drive deck");
        if (!await restore(result, isCurrent) || !live() || epoch !== generation) return false;
      }
      savePreferences({ ...preferences, restoreDeck: undefined });
      return true;
    }

    async function exchangeDeck(sent, token, account, parent) {
      if (sent.receivedAccount === account && sent.pendingAccount !== account) {
        try { return await request(deckPath(sent.deckId), { token, parent }); }
        catch (error) { if (error.status !== 404) throw error; }
      }
      return request("/sync", { token, parent, body: {
        deck: sent.deck, name: sent.name, loadedAt: sent.loadedAt, loadActor: sent.loadedAt === undefined ? undefined : actor,
      } });
    }

    async function exchange() {
      if (!live() || working || root.navigator.onLine === false) return;
      working = true;
      const { token, accountId } = preferences.session;
      const epoch = generation;
      try {
        if (preferences.restoreDeck && !await restoreSignInDeck(epoch, token)) return;
        await captureActive();
        const pending = await enqueue(database => readJournal(database, store => store.index("pendingAccount").getAllKeys(accountId)));
        const ids = new Set([...requested, ...(pending || [])]);
        let changedCatalog = false;
        for (const id of ids) {
          if (!live() || epoch !== generation) return;
          requested.delete(id);
          const sent = await enqueue(database => readJournal(database, store => store.get(id)));
          if (!sent?.deck || sent.owner !== accountId || !live() || epoch !== generation) continue;
          let result;
          try {
            result = await exchangeDeck(sent, token, accountId, connection.signal);
          } catch (error) {
            if (error.status !== 410) throw error;
            if (!live() || epoch !== generation) return;
            await enqueue(database => updateJournal(database, id, record => {
              if (epoch !== generation || record?.owner !== accountId) return record;
              return {
                ...record,
                pendingAccount: record.revision === sent.revision ? undefined : record.pendingAccount,
                receivedAccount: undefined,
              };
            }));
            continue;
          }
          if (!result || !validate(result.deck) || result.deck.deckId !== id) throw new Error("Invalid sync deck");
          if (!live() || epoch !== generation) return;
          await enqueue(database => updateJournal(database, id, record => {
            if (epoch !== generation || record?.owner !== accountId) return record;
            return {
              ...record,
              deck: merge(record.deck, result.deck),
              pendingAccount: record.revision === sent.revision && record.pendingAccount === accountId ? undefined : record.pendingAccount,
              receivedAccount: accountId,
            };
          }));
          if (sent.receivedAccount !== accountId || sent.pendingAccount === accountId) changedCatalog = true;
        }
        await applyLatest(epoch);
        if (epoch === generation) {
          needsRetry = false;
          message = "";
          publish();
          if (changedCatalog) changed();
        }
      } catch (error) {
        if (epoch !== generation || stopped) return;
        if (error.status === 401) expireSession();
        else {
          needsRetry = true;
          message = "Sync paused. Changes will retry when connected.";
          publish();
        }
      } finally {
        working = false;
        if (requested.size && (!preferences.restoreDeck || (!needsRetry && canRestore()))) {
          wake(null, epoch === generation ? 1_000 : 0);
        }
      }
    }

    function disconnect() {
      generation++;
      connection.abort();
      connection = new AbortController();
      requested.clear();
      root.clearTimeout(timer);
      root.clearTimeout(signInTimer);
      const closing = socket;
      socket = null;
      closing?.close();
    }

    function connect() {
      if (!live() || socket || root.navigator.onLine === false) return;
      const eventUrl = new URL(url + "/events");
      eventUrl.protocol = eventUrl.protocol === "https:" ? "wss:" : "ws:";
      try { socket = new root.WebSocket(eventUrl, ["japancards-sync", preferences.session.token]); }
      catch { return; }
      const connection = socket;
      connection.addEventListener("open", () => { if (socket === connection) wake(undefined, 0); });
      connection.addEventListener("message", (event) => {
        if (socket !== connection || !live()) return;
        try {
          const update = JSON.parse(event.data);
          if (update.type !== "deck-changed") return;
          if (update.deckId === active().deckId) wake(update.deckId, 0);
          changed();
        } catch { /* periodic sync also catches up */ }
      });
      connection.addEventListener("close", () => { if (socket === connection) socket = null; });
    }

    function expireSession() {
      disconnect();
      message = "Google Drive session expired. Turn sync on to sign in again.";
      savePreferences({ ...preferences, enabled: false, pending: undefined, session: undefined, restoreDeck: undefined });
      changed();
    }

    async function continueSignIn(browser) {
      const pending = preferences.pending;
      if (!pending) return;
      message = "Waiting for Google sign-in…";
      publish();
      if (!browser) return;
      try { await browser.open({ url: pending.url }); }
      catch {
        if (preferences.pending !== pending) return;
        message = "Google sign-in could not open. Check that a browser is installed, then try again.";
        publish();
      }
    }

    async function pollSignIn() {
      const pending = preferences.pending;
      if (!pending || signInBusy || stopped || !preferences.enabled) return;
      signInBusy = true;
      try {
        const result = await request("/auth/status", { body: { ticket: pending.ticket, secret: pending.secret } });
        if (preferences.pending !== pending || stopped) return;
        if (result.status === "complete" && typeof result.token === "string" && typeof result.accountId === "string") {
          message = "Connecting to Google Drive…";
          savePreferences({ ...preferences, pending: undefined, restoreDeck: true,
            session: { token: result.token, accountId: result.accountId } });
          changed();
          connect();
          wake(undefined, 0);
        } else if (result.status !== "pending" || Date.now() - pending.createdAt >= 600_000) {
          message = result.reason === "drive_permission_required"
            ? "Google Drive access is required. Turn sync on again and select the Drive file permission."
            : "Google sign-in did not finish. Turn sync on to try again.";
          savePreferences({ ...preferences, enabled: false, pending: undefined });
        } else if (typeof result.testing === "boolean" && pending.testing !== result.testing) {
          savePreferences({ ...preferences, pending: { ...pending, testing: result.testing } });
        }
      } catch {
        if (preferences.pending === pending) {
          if (Date.now() - pending.createdAt >= 600_000) {
            message = "Google sign-in did not finish. Turn sync on to try again.";
            savePreferences({ ...preferences, enabled: false, pending: undefined });
          }
        }
      } finally {
        signInBusy = false;
        publish();
        if (preferences.pending && preferences.enabled && !stopped) {
          signInTimer = root.setTimeout(() => void pollSignIn(), 1_500);
        }
      }
    }

    async function setEnabled(enabled) {
      disconnect();
      const epoch = generation;
      signInBusy = enabled && !preferences.session;
      try {
        message = enabled ? "Connecting to Google Drive…" : "";
        savePreferences({ ...preferences, enabled, pending: undefined });
        changed();
        if (!enabled) return;
        if (preferences.session) { connect(); wake(undefined, 0); return; }
        const options = { body: {}, parent: connection.signal, timeout: 8_000 };
        let start;
        try { start = await request("/auth/start", options); }
        catch (error) {
          if (options.parent.aborted || (error.status && error.status < 500)) throw error;
          start = await request("/auth/start", options);
        }
        if (epoch !== generation || stopped) return;
        const signInUrl = new URL(start?.url);
        if (signInUrl.origin !== "https://accounts.google.com" || signInUrl.pathname !== "/o/oauth2/v2/auth"
          || typeof start.ticket !== "string" || typeof start.secret !== "string") {
          throw new Error("Invalid Google sign-in response");
        }
        message = SIGN_IN_READY;
        savePreferences({ ...preferences, pending: {
          url: signInUrl.href, ticket: start.ticket, secret: start.secret,
          testing: start.testing === true, createdAt: Date.now(),
        } });
      } catch {
        if (epoch !== generation || stopped) return;
        message = "Could not prepare Google sign-in. Turn sync on to try again.";
        try { savePreferences({ ...preferences, enabled: false, pending: undefined }); }
        catch { storageError = true; }
      } finally {
        if (epoch === generation) {
          signInBusy = false;
          publish();
          void pollSignIn();
        }
      }
    }

    async function revokeSessions() {
      if (revoking || !preferences.revocations?.length || stopped) return;
      revoking = true;
      try {
        for (const token of [...preferences.revocations]) {
          try { await request("/logout", { token, method: "POST" }); }
          catch (error) { if (error.status !== 401) continue; }
          if (stopped) return;
          savePreferences({ ...preferences, revocations: preferences.revocations.filter(item => item !== token) });
        }
      } finally { revoking = false; }
    }

    function logout() {
      const token = preferences.session?.token;
      disconnect();
      message = "Logged out of Google Drive.";
      try {
        savePreferences({
          ...preferences, enabled: false, pending: undefined, session: undefined, restoreDeck: undefined,
          revocations: token ? [...(preferences.revocations || []), token] : preferences.revocations,
        });
      } catch { storageError = true; publish(); return; }
      changed();
      void revokeSessions();
    }

    function refresh() {
      if (stopped || root.document.visibilityState === "hidden") return;
      void revokeSessions();
      if (live()) { connect(); wake(undefined, 0); }
      else if (preferences.pending) { root.clearTimeout(signInTimer); void pollSignIn(); }
    }

    async function authenticated(path, method = "GET") {
      if (!live()) return null;
      const epoch = generation;
      try {
        const result = await request(path, { method, token: preferences.session.token, parent: connection.signal });
        return epoch === generation ? result : null;
      } catch (error) {
        if (epoch !== generation) return null;
        if (error.status === 401) { expireSession(); return null; }
        throw error;
      }
    }

    function start() {
      if (live()) message = "Connecting to Google Drive…";
      if (!preferences.actor) {
        try { savePreferences({ ...preferences, actor }); } catch { storageError = true; }
      }
      publish();
      void captureActive().then(refresh, refresh);
      root.addEventListener("online", refresh, { signal: handlers.signal });
      root.addEventListener("focus", refresh, { signal: handlers.signal });
      root.document.addEventListener("visibilitychange", refresh, { signal: handlers.signal });
      interval = root.setInterval(() => {
        if (socket?.readyState !== 1 || needsRetry || preferences.restoreDeck || preferences.revocations?.length) refresh();
        else void applyLatest().catch(() => {});
      }, POLL_INTERVAL);
    }

    return {
      start, setEnabled, continueSignIn, logout,
      hasSession: () => Boolean(preferences.session),
      needsDeckList: () => Boolean(live()),
      listDecks: () => authenticated("/decks"),
      getDeck: deckId => authenticated(deckPath(deckId)),
      trashDeck: deckId => authenticated(deckPath(deckId), "DELETE"),
      pausedViewEnded: () => {
        if (preferences.restoreDeck) wake(undefined, 0);
        else void applyLatest().catch(() => {});
      },
      record(current, options) {
        void capture(current, options).then(() => wake(current.deckId), () => {});
      },
      recordUse() {
        const current = active();
        if (preferences.session && current.available !== false && current.storageCurrent !== false) {
          void capture(current, { trackLoad: true }).then(() => wake(current.deckId), () => {});
        }
      },
      beforeSwitch: captureActive,
      stageLoad,
      async stop() {
        stopped = true;
        disconnect();
        handlers.abort();
        root.clearInterval(interval);
        await journal;
        db?.close();
        db = null;
      },
      async revokeForReset() {
        const tokens = [...(preferences.revocations || []), preferences.session?.token].filter(Boolean);
        if (root.navigator.onLine === false) return;
        const { signal, dispose } = timedSignal(new AbortController().signal, 3_000);
        try {
          await Promise.allSettled(tokens.map(token => root.fetch(url + "/logout", {
            method: "POST", headers: { Authorization: `Bearer ${token}` }, signal,
          })));
        } finally { dispose(); }
      },
    };
  }

  root.JapaneseCardsDeckSync = { create, endpointUrl };
})(globalThis);
