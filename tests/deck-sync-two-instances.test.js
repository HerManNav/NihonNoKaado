const test = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");

// Optional real browser and local Cloudflare runtime. Google is the only service stubbed.
let chromium;
let Miniflare;
try { ({ chromium } = require("playwright")); } catch { /* Optional, like the tutorial browser tests. */ }
try { ({ Miniflare } = require("miniflare")); } catch { /* Optional Worker test runtime. */ }

const root = path.resolve(__dirname, "..");
const deckKey = "japanese-cards.deck.v1";
const deckId = "custom:two-instance-test";
const driveModifiedTime = "2026-11-25T14:30:00.000Z";
const googleRedirect = "https://sync.example.test/auth/callback";
const drivePermissionMessage = "JapanCards uses Google Drive only for the folder and deck files it creates for sync. Select the Drive file permission on Google’s consent screen to enable sync.";
const seed = [
  { japanese: "neko", hiragana: "ねこ", english: "cat" },
  { japanese: "inu", hiragana: "いぬ", english: "dog" },
];

async function serveApp(t) {
  const contentTypes = {
    ".html": "text/html",
    ".js": "text/javascript",
    ".css": "text/css",
    ".json": "application/json",
    ".webmanifest": "application/manifest+json",
  };
  const server = http.createServer((request, response) => {
    const { pathname } = new URL(request.url, "http://localhost");
    const file = path.resolve(root, `.${pathname.endsWith("/") ? pathname + "index.html" : pathname}`);
    if (!file.startsWith(root + path.sep)) {
      response.writeHead(403).end();
      return;
    }
    const stream = fs.createReadStream(file);
    stream.on("error", () => response.writeHead(404).end());
    stream.on("open", () => {
      response.setHeader("Content-Type", contentTypes[path.extname(file)] || "application/octet-stream");
      stream.pipe(response);
    });
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  t.after(() => new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections();
  }));
  return `http://127.0.0.1:${server.address().port}`;
}

function fakeGoogle() {
  const files = new Map();
  const oauthCodes = new Map();
  const accessTokens = new Map();
  const refreshTokens = new Map();
  const calls = [];

  function authorize(account, consentRequested) {
    const code = randomUUID();
    oauthCodes.set(code, { account, consentRequested });
    return code;
  }

  function googleToken(account) {
    const access_token = randomUUID();
    accessTokens.set(access_token, account);
    return { access_token, expires_in: 3600, scope: "openid https://www.googleapis.com/auth/drive.file" };
  }

  function response(body, status = 200) {
    return Response.json(body, { status });
  }

  function matchingFiles(account, query) {
    return [...files.values()].filter(file => {
      if (file.account !== account || file.metadata.trashed) return false;
      const property = /appProperties has\s*\{\s*key\s*=\s*'([^']+)'\s+and\s+value\s*=\s*'([^']*)'\s*\}/g;
      for (const [, key, value] of query.matchAll(property)) {
        if (file.metadata.appProperties?.[key] !== value) return false;
      }
      for (const [, value] of query.matchAll(/'([^']+)'\s+in parents/g)) {
        if (!file.metadata.parents?.includes(value)) return false;
      }
      for (const [, key, value] of query.matchAll(/\b(name|mimeType)\s*=\s*'([^']+)'/g)) {
        if (file.metadata[key] !== value) return false;
      }
      return true;
    }).map(file => file.metadata);
  }

  async function upload(request) {
    const contentType = request.headers.get("content-type") || "";
    const body = await request.text();
    const boundary = /boundary="?([^";]+)"?/i.exec(contentType)?.[1];
    if (!boundary) return { metadata: {}, content: JSON.parse(body) };
    const parts = body.split(`--${boundary}`).filter(part => part.includes("\r\n\r\n"));
    const [metadata, content] = parts.map(part => JSON.parse(part.slice(part.indexOf("\r\n\r\n") + 4)));
    return { metadata, content };
  }

  async function fetch(request) {
    const url = new URL(request.url);
    calls.push(`${request.method} ${url.host}${url.pathname}`);
    if (url.origin === "https://oauth2.googleapis.com" && url.pathname === "/token") {
      const form = new URLSearchParams(await request.text());
      if (form.get("grant_type") === "refresh_token") {
        const account = refreshTokens.get(form.get("refresh_token"));
        return account ? response(googleToken(account)) : response({ error: "invalid_grant" }, 400);
      }
      const code = form.get("code");
      const authorization = oauthCodes.get(code);
      if (!authorization || !form.get("code_verifier")) return response({ error: "invalid_grant" }, 400);
      oauthCodes.delete(code);
      const { account, consentRequested } = authorization;
      if (!consentRequested && [...refreshTokens.values()].includes(account)) return response(googleToken(account));
      const refresh_token = randomUUID();
      refreshTokens.set(refresh_token, account);
      return response({ ...googleToken(account), refresh_token });
    }
    const token = request.headers.get("authorization")?.replace(/^Bearer /, "");
    const account = accessTokens.get(token);
    if (!account) return response({ error: "unauthenticated" }, 401);
    if (url.origin === "https://openidconnect.googleapis.com" && url.pathname === "/v1/userinfo") {
      return response({ sub: account });
    }
    if (url.origin !== "https://www.googleapis.com") {
      return response({ error: `Unexpected upstream host ${url.host}` }, 501);
    }
    if (url.pathname === "/drive/v3/files/generateIds") {
      const count = Number(url.searchParams.get("count") || "1");
      return response({ ids: Array.from({ length: count }, () => randomUUID()) });
    }
    if (url.pathname === "/drive/v3/files" && request.method === "GET") {
      return response({ files: matchingFiles(account, url.searchParams.get("q") || "") });
    }
    const match = /^\/(upload\/)?drive\/v3\/files(?:\/([^/]+))?$/.exec(url.pathname);
    if (!match) return response({ error: `Unexpected upstream path ${url.pathname}` }, 501);
    const [, isUpload, requestedId] = match;
    const file = requestedId && files.get(requestedId);
    if (requestedId && (!file || file.account !== account)) return response({ error: "not_found" }, 404);
    if (request.method === "GET") {
      return response(url.searchParams.get("alt") === "media" ? file.content : file.metadata);
    }
    const { metadata, content } = isUpload ? await upload(request) : { metadata: await request.json() };
    if (request.method === "POST") {
      const id = metadata.id || randomUUID();
      if (files.has(id)) return response({ error: "file_exists" }, 409);
      const created = { id, ...metadata, modifiedTime: driveModifiedTime };
      files.set(id, { account, content, metadata: created });
      return response(created);
    }
    if (request.method === "PATCH") {
      Object.assign(file.metadata, metadata);
      if (content !== undefined) file.content = content;
      return response(file.metadata);
    }
    return response({ error: `Unexpected upstream method ${request.method}` }, 501);
  }

  return { authorize, fetch, files, calls };
}

async function browserInstance(t, browser, { origin, endpoint, google, mobile = false, cards = [], localDeckId = deckId }) {
  const context = await browser.newContext({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1100, height: 850 },
    isMobile: mobile,
    hasTouch: mobile,
    reducedMotion: "reduce",
  });
  context.setDefaultTimeout(10_000);
  t.after(() => context.close());
  const authorizationAttempts = [];
  const authResponses = [];
  const notifications = [];
  const syncSessions = new Set();
  const errors = [];
  let googleAccount = "shared-test-account";
  let grantDrive = true;
  let authorizationReady = Promise.resolve();
  context.on("response", response => {
    const url = new URL(response.url());
    if (url.origin === endpoint && url.pathname.startsWith("/auth/")) {
      authResponses.push(`${url.pathname} ${response.status()}`);
    }
  });
  await context.route("https://accounts.google.com/o/oauth2/v2/auth?**", async route => {
    const url = new URL(route.request().url());
    authorizationAttempts.push(url);
    assert.equal(url.searchParams.get("redirect_uri"), googleRedirect);
    await authorizationReady;
    const callback = new URL("/auth/callback", endpoint);
    callback.searchParams.set("state", url.searchParams.get("state"));
    callback.searchParams.set("code", google.authorize(googleAccount, url.searchParams.get("prompt") === "consent"));
    callback.searchParams.set("scope", grantDrive ? url.searchParams.get("scope") : "openid");
    return route.fulfill({ status: 302, headers: { location: callback.href } });
  });
  await context.addInitScript(({ origin, endpoint, deckKey, deckId, cards }) => {
    if (location.origin !== origin) return;
    // Keep rapid test navigation from overlapping native screen animations.
    Object.defineProperty(document, "startViewTransition", { value: undefined });
    window.JapaneseCardsSyncEndpoint = endpoint;
    if (localStorage.getItem("test-seeded")) return;
    localStorage.setItem("test-seeded", "true");
    localStorage.setItem("japanese-cards.current-language", "en");
    localStorage.setItem("japanese-cards.tutorial-seen.v1", "true");
    if (cards.length) {
      localStorage.setItem(deckKey, JSON.stringify(cards));
      localStorage.setItem("japanese-cards.deck-identity.v1", JSON.stringify({ version: 1, activeDeckId: deckId, fingerprints: {} }));
    }
  }, { origin, endpoint, deckKey, deckId: localDeckId, cards });
  const page = await context.newPage();
  page.on("pageerror", error => errors.push(error.message));
  page.on("request", request => {
    if (new URL(request.url()).origin !== endpoint || new URL(request.url()).pathname !== "/sync") return;
    const bearer = request.headers().authorization;
    if (bearer) syncSessions.add(bearer);
  });
  page.on("websocket", socket => {
    if (new URL(socket.url()).pathname !== "/events") return;
    socket.on("framereceived", ({ payload }) => {
      try {
        const event = JSON.parse(payload);
        if (event.type === "deck-changed") notifications.push(event.deckId);
      } catch {
        // The socket may send a heartbeat that isn't a deck change.
      }
    });
  });
  await page.goto(origin + (mobile ? "/android-pwa/" : "/"), { waitUntil: "domcontentloaded" });
  const app = mobile ? await page.locator("iframe").elementHandle().then(handle => handle.contentFrame()) : page;
  await app.locator("#settings-button").waitFor();
  t.after(() => assert.deepEqual(errors, [], "No uncaught errors in the app"));
  return {
    app, page, authorizationAttempts, authResponses, notifications, syncSessions, google,
    authorizeAs(account) { googleAccount = account; },
    setDriveConsent(allowed) { grantDrive = allowed; },
    holdAuthorization() {
      let release;
      authorizationReady = new Promise(resolve => { release = resolve; });
      return release;
    },
  };
}

async function settings(instance) {
  await instance.app.locator("#settings-button").click();
  return instance.app.locator("#deck-sync-toggle");
}

async function waitForSignIn(instance) {
  try {
    await instance.app.waitForFunction(() => {
      const logout = document.querySelector("#deck-sync-logout");
      return logout && !logout.hidden && !logout.disabled;
    }, null, { timeout: 15_000 });
  } catch (error) {
    const status = await instance.app.locator("#deck-sync-status").textContent();
    const calls = instance.google.calls.join(", ");
    throw new Error(`${status} Google redirects: ${instance.authorizationAttempts.length}. Worker: ${instance.authResponses.join(", ")}. Google requests: ${calls}`, { cause: error });
  }
  await instance.page.bringToFront();
}

async function waitForCloudDeck(google, expectedId, account = "shared-test-account") {
  const deadline = Date.now() + 12_000;
  while (Date.now() < deadline) {
    const file = [...google.files.values()].find(file => file.account === account && file.content?.deckId === expectedId);
    if (file) return file;
    await delay(50);
  }
  assert.fail(`Expected Google Drive file for ${expectedId} in ${account}`);
}

async function openDeck(instance) {
  await instance.app.locator("#settings-screen [data-go-home]").click();
  await instance.app.locator("#add-button").click();
}

async function waitForCard(instance, headword, meaning) {
  await instance.app.waitForFunction(({ deckKey, headword, meaning }) => {
    const cards = JSON.parse(localStorage.getItem(deckKey) || "[]");
    const card = cards.find(card => card.japanese === headword);
    return meaning === null ? !card : card?.english === meaning;
  }, { deckKey, headword, meaning }, { timeout: 12_000 });
}

function row(instance, headword) {
  return instance.app.locator(".word-row[data-card-index]").filter({
    has: instance.app.locator(".japanese-word-display").getByText(headword, { exact: true }),
  });
}

async function editMeaning(instance, headword, newMeaning) {
  await row(instance, headword).locator(".edit-word-button").press("Enter");
  await instance.app.locator("#english-meanings .meaning-translation").first().fill(newMeaning);
  await instance.app.locator("#card-form button[type=submit]").click();
  await waitForCard(instance, headword, newMeaning);
}

async function addCard(instance, headword, meaning) {
  await instance.app.locator(".deck-entry-japanese").fill(headword);
  await instance.app.locator(".deck-entry-meaning").first().fill(meaning);
  await instance.app.locator(".deck-add-card").click();
  await waitForCard(instance, headword, meaning);
}

async function backToHome(instance) {
  await instance.app.locator("#deck-screen [data-go-home]").click();
}

async function openMobileImport(instance) {
  const toolButton = instance.app.locator("#deck-tools-button");
  if (await toolButton.getAttribute("aria-expanded") !== "true") await toolButton.tap();
  await instance.app.locator("#import-action").tap();
  await instance.app.locator("#default-decks-screen").waitFor();
}

async function loadDriveDeck(instance, id) {
  await openMobileImport(instance);
  const [defaultHeadingSize, driveHeadingSize] = await instance.app.evaluate(() =>
    ["#default-decks-title", "#drive-decks-title"].map(selector => getComputedStyle(document.querySelector(selector)).fontSize));
  assert.equal(driveHeadingSize, defaultHeadingSize, "The Import headings share the same font size");
  const option = instance.app.locator(`#drive-deck-options button[data-deck-id="${id}"]`);
  await option.getByText("2 cards", { exact: true }).waitFor();
  assert.match(await option.innerText(), /Last updated/);
  assert.doesNotMatch(await option.innerText(), /JapanCards deck/i);
  assert.equal(await option.locator("time").getAttribute("datetime"), driveModifiedTime);
  await option.click();
}

async function importDifferentDeck(instance) {
  await instance.app.locator("#import-file").setInputFiles({
    name: "another-deck.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({
      format: "japanese-cards-deck",
      version: 3,
      name: "Another deck",
      deckId: "custom:unrelated-deck",
      cards: [{ japanese: "sora", hiragana: "そら", english: "sky" }],
    })),
  });
  await instance.app.getByRole("dialog", { name: "Replace your deck?" }).getByRole("button", { name: "Replace deck" }).click();
  await waitForCard(instance, "sora", "sky");
}

async function waitForJournalCard(instance, headword) {
  await instance.app.waitForFunction(({ deckId, headword }) => new Promise(resolve => {
    const request = indexedDB.open("japanese-cards.deck-sync");
    request.onerror = () => resolve(false);
    request.onsuccess = () => {
      const database = request.result;
      const transaction = database.transaction("decks");
      const read = transaction.objectStore("decks").get(deckId);
      read.onsuccess = () => {
        const deck = read.result?.deck;
        const cards = deck && window.JapaneseCardsDeckSyncCore.materialize(deck);
        resolve(Boolean(cards?.some(card => card.japanese === headword)));
      };
      transaction.oncomplete = () => database.close();
    };
  }), { deckId, headword }, { timeout: 12_000 });
}

test("desktop and mobile PWA sync through two app origins and a local Worker", {
  skip: !chromium || !Miniflare ? "Install Playwright and Miniflare to run the browser sync check" : false,
  timeout: 90_000,
}, async t => {
  const [desktopOrigin, mobileOrigin] = await Promise.all([serveApp(t), serveApp(t)]);
  const google = fakeGoogle();
  const mf = new Miniflare({
    cf: false,
    compatibilityDate: "2026-03-26",
    modules: true,
    modulesRoot: root,
    scriptPath: path.join(root, "sync-server", "worker.mjs"),
    durableObjects: {
      ACCOUNTS: { className: "DriveSyncAccount", useSQLite: true },
      LOGINS: { className: "DriveSyncLogin", useSQLite: true },
    },
    bindings: {
      ALLOWED_ORIGINS: `${desktopOrigin},${mobileOrigin}`,
      GOOGLE_CLIENT_ID: "test-client",
      GOOGLE_CLIENT_SECRET: "test-client-secret",
      GOOGLE_REDIRECT_URI: googleRedirect,
      GOOGLE_OAUTH_TESTING: "true",
      SYNC_SESSION_SECRET: "local-only-session-signing-secret-for-tests",
    },
    outboundService: google.fetch,
  });
  t.after(() => mf.dispose());
  const endpoint = (await mf.ready).origin;
  const browser = await chromium.launch({ channel: process.env.JAPANESE_CARDS_BROWSER_CHANNEL || undefined });
  t.after(() => browser.close());
  const desktop = await browserInstance(t, browser, { origin: desktopOrigin, endpoint, google, cards: seed });
  const mobile = await browserInstance(t, browser, { origin: mobileOrigin, endpoint, google, mobile: true });

  const desktopToggle = await settings(desktop);
  const desktopStatus = desktop.app.locator("#deck-sync-status");
  const desktopLogout = desktop.app.locator("#deck-sync-logout");
  const switchTrack = desktop.app.locator(".settings-sync-switch");
  assert.equal(await desktopToggle.isChecked(), false, "A signed-out installation starts off");
  assert.equal(await desktopStatus.isHidden(), true, "The default off state needs no status line");
  await desktopLogout.hover();
  assert.equal(await desktopLogout.evaluate(button => getComputedStyle(button).cursor), "default");
  assert.equal(desktop.authResponses.length, 0, "Hovering over logout does not send an auth request");
  assert.ok((await switchTrack.boundingBox()).width >= 44, "The switch has a visible track");
  assert.equal(await switchTrack.evaluate(track => getComputedStyle(track, "::before").content), '""', "The track renders a thumb");
  await desktop.page.route(`${endpoint}/auth/start`, route => route.fulfill({
    status: 403,
    headers: { "Access-Control-Allow-Origin": desktopOrigin },
  }), { times: 1 });
  await desktopToggle.click();
  await desktop.app.getByText("Could not prepare Google sign-in. Turn sync on to try again.", { exact: true }).waitFor();
  assert.deepEqual(desktop.page.context().pages(), [desktop.page], "Failed preparation creates no browser tab");
  assert.equal(await desktop.app.locator("#deck-sync-sign-in").isHidden(), true);

  await desktop.page.route(`${endpoint}/auth/start`, route => route.fulfill({
    status: 503,
    headers: { "Access-Control-Allow-Origin": desktopOrigin },
  }), { times: 1 });
  const releaseAuthorization = desktop.holdAuthorization();
  try {
    await desktopToggle.click();
    const continueLink = desktop.app.getByRole("link", { name: "Continue with Google" });
    await continueLink.waitFor();
    await desktop.app.getByText(drivePermissionMessage, { exact: true }).waitFor();
    assert.deepEqual(desktop.page.context().pages(), [desktop.page], "Preparing a valid link creates no browser tab");
    assert.ok(desktop.authResponses.includes("/auth/start 503"), "A temporary server error is retried");
    assert.equal(await desktop.app.locator("#deck-sync-sign-in-testing").isVisible(), true);
    assert.equal(await desktopToggle.isChecked(), false, "The switch stays off while Google authorization is pending");
    await desktop.app.evaluate(() => {
      const key = "japanese-cards.deck-sync.v1";
      const preferences = JSON.parse(localStorage.getItem(key));
      delete preferences.pending.testing;
      localStorage.setItem(key, JSON.stringify(preferences));
    });
    await desktop.page.reload();
    await desktop.page.bringToFront();
    await settings(desktop);
    assert.equal(await desktopToggle.isChecked(), false, "Returning to the app while signed out keeps the switch off");
    await desktop.app.locator("#deck-sync-sign-in-testing").waitFor();
    await continueLink.click();
  } finally { releaseAuthorization(); }
  await waitForSignIn(desktop);
  assert.equal(await desktopToggle.isChecked(), true, "Successful sign-in turns on the switch");
  const syncedFile = await waitForCloudDeck(google, deckId);
  await desktopStatus.waitFor({ state: "hidden" });
  const mobileToggle = await settings(mobile);
  const mobileContinue = mobile.app.getByRole("link", { name: "Continue with Google" });
  mobile.setDriveConsent(false);
  await mobileToggle.tap();
  await mobile.app.getByText(drivePermissionMessage, { exact: true }).waitFor();
  await mobileContinue.tap();
  await mobile.app.getByText("Google Drive access is required. Turn sync on again and select the Drive file permission.", { exact: true }).waitFor();
  assert.equal(await mobileToggle.isChecked(), false, "Identity-only consent leaves Drive sync off");
  await mobile.page.bringToFront();
  mobile.setDriveConsent(true);
  await mobileToggle.tap();
  await mobileContinue.tap();
  await waitForSignIn(mobile);
  await waitForCard(mobile, "neko", "cat");
  assert.equal(await mobile.app.locator("#settings-screen").isVisible(), true, "Sign-in restores the deck in place");
  assert.equal(mobile.authorizationAttempts.at(-1).searchParams.get("prompt"), "select_account");
  assert.equal(mobile.authResponses.includes("/auth/callback 303"), false, "A second installation reuses the retained grant without a consent retry");
  await openDeck(desktop);
  await desktop.app.locator("#import-action").dispatchEvent("click");
  await desktop.app.getByRole("button", { name: "Move this deck to Google Drive Trash", exact: true }).click();
  const desktopTrashDialog = desktop.app.getByRole("dialog", { name: "Move this deck to Google Drive Trash?" });
  const desktopCancel = desktopTrashDialog.getByRole("button", { name: "Cancel", exact: true });
  assert.equal(await desktopCancel.evaluate(button => button === document.activeElement), true, "Cancel receives initial focus");
  await desktopCancel.press("Escape");
  await desktopTrashDialog.waitFor({ state: "hidden" });
  await desktop.app.locator(`#drive-deck-options button[data-deck-id="${deckId}"]`).waitFor();
  await desktop.app.locator("#default-decks-back-button").click();
  await openDeck(mobile);

  await loadDriveDeck(mobile, deckId);
  await waitForCard(mobile, "neko", "cat");
  await backToHome(mobile);
  await mobile.app.locator("#start-button").click();
  await mobile.app.locator("#practice-screen").waitFor();
  await addCard(desktop, "kasa", "umbrella");
  await waitForJournalCard(mobile, "kasa");
  await waitForCard(mobile, "kasa", null);
  await mobile.app.locator("#flashcard").press("Escape");
  await mobile.app.getByRole("dialog", { name: "End this session?" }).getByRole("button", { name: "End session" }).click();
  await waitForCard(mobile, "kasa", "umbrella");
  await mobile.app.locator("#add-button").click();
  await editMeaning(mobile, "kasa", "parasol");
  await waitForCard(desktop, "kasa", "parasol");
  await row(desktop, "kasa").locator(".remove-word-button").click();
  await waitForCard(mobile, "kasa", null);
  assert.ok(mobile.notifications.includes(deckId), "Desktop changes notify the mobile observer");
  assert.ok(desktop.notifications.includes(deckId), "Mobile changes notify the desktop observer");

  await addCard(desktop, "mizu", "water");
  await waitForCard(mobile, "mizu", "water");
  await backToHome(mobile);
  await (await settings(mobile)).uncheck();
  assert.equal(await mobile.app.locator("#deck-sync-status").isHidden(), true, "Turning sync off clears the status line");
  await openDeck(mobile);
  await editMeaning(mobile, "mizu", "drinking water");
  await Promise.all([
    editMeaning(mobile, "neko", "kitten"),
    editMeaning(desktop, "inu", "puppy"),
  ]);
  await row(desktop, "mizu").locator(".remove-word-button").click();
  await waitForCard(desktop, "mizu", null);
  await waitForCard(mobile, "inu", "dog");
  await waitForCard(desktop, "neko", "cat");
  await mobile.app.goto(`${mobileOrigin}/index.html`);
  const pausedToggle = await settings(mobile);
  assert.equal(await pausedToggle.isChecked(), false, "The switch stays off across a reload");
  await waitForSignIn(mobile);
  await pausedToggle.check();
  await waitForCard(mobile, "inu", "puppy");
  await waitForCard(desktop, "neko", "kitten");
  await waitForCard(mobile, "mizu", null);

  await backToHome(desktop);
  await importDifferentDeck(desktop);
  const moreRecentlyModified = await waitForCloudDeck(google, "custom:unrelated-deck");
  await waitForCard(mobile, "sora", null);
  await waitForCard(mobile, "neko", "kitten");
  await waitForCard(desktop, "neko", null);
  assert.equal(desktop.authorizationAttempts.length, 1, "Desktop prompted for Google authorization once");
  assert.equal(mobile.authorizationAttempts.length, 2, "Resuming sync reused the PWA authorization");
  const folders = [...google.files.values()].filter(file => file.metadata.mimeType === "application/vnd.google-apps.folder");
  assert.equal(folders.length, 1, "One folder serves both installations");
  assert.equal(folders[0].metadata.name, "JapanCards");
  assert.deepEqual(folders[0].metadata.parents, ["root"]);
  assert.deepEqual(syncedFile.metadata.parents, [folders[0].metadata.id]);
  assert.equal(google.files.size, 3, "The fresh PWA did not create an empty Drive deck");

  if (!await desktop.app.locator("#deck-screen").isVisible()) await desktop.app.locator("#add-button").click();
  await desktop.app.locator("#deck-tools-button").press("Enter");
  await desktop.app.locator("#import-action").click();
  const syncedOption = desktop.app.locator(`#drive-deck-options button[data-deck-id="${deckId}"]`);
  const replaceDialog = desktop.app.getByRole("dialog", { name: "Replace your deck?" });
  const cancelReplacement = replaceDialog.getByRole("button", { name: "Cancel" });
  await syncedOption.click();
  await cancelReplacement.press("Escape");
  await replaceDialog.waitFor({ state: "hidden" });
  assert.equal(await syncedOption.isVisible(), true, "Escape keeps the Drive import list open");
  await waitForCard(desktop, "sora", "sky");
  await syncedOption.click();
  const recentLoad = desktop.page.waitForResponse(response => {
    if (new URL(response.url()).pathname !== "/sync" || !response.ok()) return false;
    const body = response.request().postDataJSON();
    return body?.deck?.deckId === deckId && Number.isSafeInteger(body.loadedAt);
  });
  await replaceDialog.getByRole("button", { name: "Replace deck" }).click();
  await waitForCard(desktop, "neko", "kitten");
  await recentLoad;

  moreRecentlyModified.metadata.modifiedTime = "2026-11-26T14:30:00.000Z";
  const returning = await browserInstance(t, browser, {
    origin: mobileOrigin, endpoint, google, mobile: true, localDeckId: "custom:local-before-sign-in",
    cards: [{ japanese: "umi", hiragana: "うみ", english: "sea" }],
  });
  const allowSignIn = returning.holdAuthorization();
  try {
    await (await settings(returning)).tap();
    await returning.app.getByRole("link", { name: "Continue with Google" }).tap();
    await openDeck(returning);
    await row(returning, "umi").locator(".edit-word-button").press("Enter");
    await returning.app.locator("#cancel-edit-button").waitFor();
  } finally { allowSignIn(); }
  await waitForSignIn(returning);
  await waitForCard(returning, "umi", "sea");
  await returning.app.locator("#cancel-edit-button").tap();
  await waitForCard(returning, "neko", "kitten");
  await waitForCard(returning, "sora", null);
  await waitForCloudDeck(google, "custom:local-before-sign-in");

  await openMobileImport(returning);
  await returning.app.locator('#drive-deck-options button[data-deck-id="custom:unrelated-deck"]').tap();
  const ownLoad = returning.page.waitForResponse(response => {
    if (new URL(response.url()).pathname !== "/sync" || !response.ok()) return false;
    const body = response.request().postDataJSON();
    return body?.deck?.deckId === "custom:unrelated-deck" && Boolean(body.loadActor) && Number.isSafeInteger(body.loadedAt);
  });
  await returning.app.getByRole("dialog", { name: "Replace your deck?" }).getByRole("button", { name: "Replace deck" }).tap();
  await waitForCard(returning, "sora", "sky");
  await ownLoad;
  await backToHome(returning);
  const returningToggle = await settings(returning);
  await returning.app.locator("#deck-sync-logout").click();
  await returningToggle.tap();
  await returning.app.getByRole("link", { name: "Continue with Google" }).tap();
  await waitForSignIn(returning);
  await waitForCard(returning, "neko", "kitten");
  await waitForCard(returning, "sora", null);

  const toggle = mobile.app.locator("#deck-sync-toggle");
  await mobile.app.locator("#deck-sync-logout").click();
  await mobile.app.waitForFunction(() => {
    const logout = document.querySelector("#deck-sync-logout");
    return logout.hidden || logout.disabled;
  });
  assert.equal(await toggle.isChecked(), false, "Logout turns sync off");
  assert.ok(mobile.syncSessions.size > 0, "The mobile Worker credential was observed during sync");
  for (const authorization of mobile.syncSessions) {
    const response = await fetch(`${endpoint}/decks`, { headers: { authorization } });
    assert.equal(response.status, 401, "Logout invalidates the device session on the Worker");
  }
  mobile.authorizeAs("another-test-account");
  await toggle.tap();
  await mobile.app.getByRole("link", { name: "Continue with Google" }).tap();
  await waitForSignIn(mobile);
  assert.equal(mobile.authorizationAttempts.length, 3, "Enabling after logout requires Google authorization");
  await waitForCloudDeck(google, deckId, "another-test-account");
  await openDeck(mobile);
  await openMobileImport(mobile);
  await mobile.app.locator(`#drive-deck-options button[data-deck-id="${deckId}"]`).waitFor();
  assert.equal(await mobile.app.locator('#drive-deck-options button[data-deck-id="custom:unrelated-deck"]').count(), 0,
    "Switching Google accounts does not reveal the earlier account's other deck");

  const driveOption = mobile.app.locator(`#drive-deck-options button[data-deck-id="${deckId}"]`);
  const trashButton = mobile.app.getByRole("button", { name: "Move this deck to Google Drive Trash" });
  const mobileTrashDialog = mobile.app.getByRole("dialog", { name: "Move this deck to Google Drive Trash?" });
  await trashButton.tap();
  await mobileTrashDialog.getByRole("button", { name: "Cancel", exact: true }).tap();
  await mobileTrashDialog.waitFor({ state: "hidden" });
  assert.equal(await driveOption.isVisible(), true, "Cancel keeps the Drive deck listed");
  await trashButton.tap();
  await mobileTrashDialog.waitFor();
  assert.equal(await mobile.app.evaluate(() => window.JapaneseCardsHandleBack()), true, "Android Back dismisses the confirmation");
  await mobileTrashDialog.waitFor({ state: "hidden" });
  assert.equal(await driveOption.isVisible(), true, "Android Back keeps the Drive deck listed");
  await trashButton.tap();
  await mobileTrashDialog.getByRole("button", { name: "Move to Trash", exact: true }).tap();
  await driveOption.waitFor({ state: "detached" });
  await mobile.app.getByText("No decks in Google Drive yet.", { exact: true }).waitFor();
  const removedDeck = [...google.files.values()].find(file => file.account === "another-test-account" && file.content?.deckId === deckId);
  assert.equal(removedDeck.metadata.trashed, true);
  await mobile.app.locator("#default-decks-back-button").tap();
  await waitForCard(mobile, "neko", "kitten");
  const deniedUpload = mobile.page.waitForResponse(response => new URL(response.url()).pathname === "/sync" && response.status() === 410);
  await editMeaning(mobile, "neko", "kitten on this device only");
  await deniedUpload;
  assert.equal([...google.files.values()].filter(file => file.account === "another-test-account" && file.content?.deckId === deckId).length, 1);
  await backToHome(mobile);
  await (await settings(mobile)).uncheck();
  await openDeck(mobile);
  await mobile.app.locator("#import-action").dispatchEvent("click");
  await mobile.app.getByText("No synced decks. Set up Google Drive sync in Settings.", { exact: true }).waitFor();
});
