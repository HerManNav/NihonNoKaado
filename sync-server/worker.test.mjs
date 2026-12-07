import assert from "node:assert/strict";
import test from "node:test";
import DeckSyncCore from "../deck-sync-core.js";
import { DRIVE_SCOPE, randomKey } from "./protocol.mjs";
import worker, { DriveSyncAccount, DriveSyncLogin } from "./worker.mjs";

function namespace(make) {
  const objects = new Map();
  return {
    idFromName: (name) => name,
    get(name) {
      if (!objects.has(name)) objects.set(name, make());
      return objects.get(name);
    },
  };
}

function harness() {
  const origin = "https://sync.example.test";
  const files = new Map();
  const notices = [];
  const faults = {
    dropUploadResponse: false,
    expireAccessToken: false,
    revokeGoogleGrant: false,
    omitDriveScope: false,
    omitRefreshToken: false,
  };
  let uploads = 0;
  let refreshes = 0;
  let nextId = 0;
  let tokenExchanges = 0;

  async function google(input, options) {
    const request = new Request(input, options);
    const url = new URL(request.url);
    if (url.hostname === "oauth2.googleapis.com") {
      const body = new URLSearchParams(await request.text());
      if (body.get("grant_type") === "refresh_token") {
        refreshes += 1;
        if (faults.revokeGoogleGrant) return Response.json({ error: "invalid_grant" }, { status: 400 });
        faults.expireAccessToken = false;
        return Response.json({ access_token: body.get("refresh_token"), expires_in: 3600 });
      }
      assert.equal(body.get("code_verifier").length, 43);
      tokenExchanges += 1;
      const sub = body.get("code");
      return Response.json({
        access_token: sub,
        refresh_token: faults.omitRefreshToken ? undefined : sub,
        expires_in: 3600,
        scope: faults.omitDriveScope ? "openid" : DRIVE_SCOPE,
      });
    }

    const sub = request.headers.get("Authorization")?.slice("Bearer ".length);
    assert.ok(sub);
    if (url.hostname === "openidconnect.googleapis.com") return Response.json({ sub });
    if (faults.expireAccessToken) return Response.json({}, { status: 401 });
    assert.equal(url.hostname, "www.googleapis.com");
    if (url.pathname === "/drive/v3/files/generateIds") {
      return Response.json({ ids: [`test-file-${nextId++}`] });
    }

    const parts = /^\/(upload\/)?drive\/v3\/files(?:\/([^/]+))?$/.exec(url.pathname);
    assert.ok(parts, url.pathname);
    const [, upload, id] = parts;
    if (id && files.get(id)?.sub !== sub) return Response.json({}, { status: 404 });
    if (id && request.method === "GET") {
      const file = files.get(id);
      return Response.json(url.searchParams.get("alt") === "media" ? file.deck : file.metadata);
    }
    if (request.method === "GET") {
      const q = url.searchParams.get("q");
      assert.match(url.searchParams.get("fields"), /\bmodifiedTime\b/);
      const [, parent] = /'([^']+)' in parents/.exec(q);
      const properties = [...q.matchAll(/key='([^']+)' and value='([^']+)'/g)];
      const matches = [...files.values()].filter((file) => file.sub === sub
        && !file.metadata.trashed
        && file.metadata.parents.includes(parent)
        && properties.every(([, key, value]) => file.metadata.appProperties[key] === value));
      return Response.json({ files: matches.map((file) => file.metadata) });
    }
    let metadata;
    let deck;
    if (upload) {
      uploads += 1;
      const boundary = request.headers.get("Content-Type").split("boundary=")[1];
      const chunks = (await request.text()).split(`--${boundary}`);
      [metadata, deck] = [chunks[1], chunks[2]].map((chunk) => JSON.parse(chunk.slice(chunk.indexOf("\r\n\r\n") + 4)));
      metadata.modifiedTime = new Date(Date.UTC(2026, 10, 25, 14, uploads)).toISOString();
    } else {
      metadata = await request.json();
    }
    if (request.method === "POST") {
      if (files.has(metadata.id)) return Response.json({}, { status: 409 });
      files.set(metadata.id, { metadata, sub, deck });
    } else {
      const existing = files.get(id);
      metadata = { ...existing.metadata, ...metadata };
      files.set(id, { metadata, sub, deck: deck ?? existing.deck });
    }
    if (upload && faults.dropUploadResponse) {
      faults.dropUploadResponse = false;
      throw new Error("Response lost after Drive stores the file");
    }
    return Response.json(metadata);
  }

  const env = {
    GOOGLE_CLIENT_ID: "test-client",
    GOOGLE_CLIENT_SECRET: "test-client-secret",
    GOOGLE_REDIRECT_URI: origin + "/auth/callback",
    GOOGLE_OAUTH_TESTING: "true",
    SYNC_SESSION_SECRET: randomKey(),
    ALLOWED_ORIGINS: "https://app.example.test",
  };
  const makeContext = () => {
    const data = new Map();
    return {
      storage: {
        get: async (key) => structuredClone(data.get(key)),
        list: async ({ prefix }) => new Map([...data].filter(([key]) => key.startsWith(prefix))),
        put: async (key, value) => data.set(key, structuredClone(value)),
        delete: async (key) => data.delete(key),
        setAlarm: async () => {},
      },
      getWebSockets: () => [{ readyState: 1, send: (notice) => notices.push(JSON.parse(notice)), close() {} }],
    };
  };
  env.ACCOUNTS = namespace(() => new DriveSyncAccount(makeContext(), env, google));
  env.LOGINS = namespace(() => new DriveSyncLogin(makeContext(), env, google));

  async function api(path, { method = "GET", body, token } = {}) {
    const headers = token ? { Authorization: `Bearer ${token}` } : {};
    return worker.fetch(new Request(origin + path, { method, headers, body: body && JSON.stringify(body) }), env);
  }

  async function start() {
    return (await api("/auth/start", { method: "POST" })).json();
  }

  async function status({ ticket, secret }) {
    return api("/auth/status", { method: "POST", body: { ticket, secret } });
  }

  async function callback(state, sub, scope) {
    const params = new URLSearchParams({ state, code: sub });
    if (scope !== undefined) params.set("scope", scope);
    return api(`/auth/callback?${params}`);
  }

  async function login(sub) {
    const pending = await start();
    await callback(new URL(pending.url).searchParams.get("state"), sub);
    const result = await (await status(pending)).json();
    assert.equal(result.status, "complete");
    return result;
  }

  return { api, start, status, callback, login, files, faults, notices, counts: () => ({ uploads, refreshes, tokenExchanges }) };
}

function deck(word) {
  return DeckSyncCore.snapshot("shared-deck-id", [{ id: word, japanese: word, hiragana: word, english: word }]);
}

test("OAuth requires the original state and private polling proof", async () => {
  const sync = harness();
  const pending = await sync.start();
  const auth = new URL(pending.url);
  assert.equal(pending.testing, true);
  assert.equal(auth.searchParams.get("code_challenge_method"), "S256");
  assert.equal(auth.searchParams.get("access_type"), "offline");
  assert.equal(auth.searchParams.get("prompt"), "select_account");
  assert.equal(auth.href.includes(pending.secret), false);
  const state = auth.searchParams.get("state");
  const badProof = { ...pending, secret: randomKey() };

  assert.equal((await sync.status(badProof)).status, 401);
  assert.match(await (await sync.callback(`${pending.ticket}.${randomKey()}`, "owner")).text(), /did not complete/);
  assert.equal(sync.counts().tokenExchanges, 0);
  assert.deepEqual(await (await sync.status(pending)).json(), { status: "pending", testing: true });
  const successPage = await (await sync.callback(state, "owner")).text();
  assert.match(successPage, /sign-in complete/);
  assert.match(successPage, /Return to JapanCards to sync your deck/);
  assert.equal((await sync.status(badProof)).status, 401);
  const result = await (await sync.status(pending)).json();
  assert.equal(result.status, "complete");
  assert.deepEqual(await (await sync.status(pending)).json(), result);
  assert.equal(sync.counts().tokenExchanges, 1);
});

test("Google identity without Drive permission leaves sync off and explains how to retry", async () => {
  const sync = harness();
  const pending = await sync.start();
  const state = new URL(pending.url).searchParams.get("state");
  assert.match(await (await sync.callback(state, "owner", "openid")).text(), /Google Drive access required/);
  assert.deepEqual(await (await sync.status(pending)).json(), { status: "denied", reason: "drive_permission_required" });
  assert.equal(sync.counts().tokenExchanges, 0);

  const next = await sync.start();
  const nextState = new URL(next.url).searchParams.get("state");
  sync.faults.omitDriveScope = true;
  assert.match(await (await sync.callback(nextState, "owner", `openid ${DRIVE_SCOPE}`)).text(), /Google Drive access required/);
  assert.deepEqual(await (await sync.status(next)).json(), { status: "denied", reason: "drive_permission_required" });
  assert.equal(sync.counts().tokenExchanges, 1);
});

test("another installation reuses the same account's verified Drive grant without showing consent again", async () => {
  const sync = harness();
  const existing = await sync.login("owner");
  sync.faults.omitRefreshToken = true;
  const returning = await sync.login("owner");
  assert.equal(returning.accountId, existing.accountId);
  assert.notEqual(returning.token, existing.token);
  assert.equal(sync.counts().refreshes, 1);
  assert.equal((await sync.api("/decks", { token: existing.token })).status, 200);
  assert.equal((await sync.api("/decks", { token: returning.token })).status, 200);
  assert.equal((await sync.api("/check-grant", { token: existing.token })).status, 404);
  const identityOnly = await sync.start();
  const state = new URL(identityOnly.url).searchParams.get("state");
  assert.match(await (await sync.callback(state, "owner", "openid")).text(), /Google Drive access required/);
  assert.deepEqual(await (await sync.status(identityOnly)).json(), { status: "denied", reason: "drive_permission_required" });
  assert.equal(sync.counts().refreshes, 1, "A sign-in without Drive scope cannot reuse the grant");
});

test("an account without a retained refresh grant gets one consent retry in the same sign-in", async () => {
  const sync = harness();
  const existing = await sync.login("owner");
  await sync.login("other");
  await sync.api("/logout", { method: "POST", token: existing.token });
  sync.faults.omitRefreshToken = true;
  const pending = await sync.start();
  const firstUrl = new URL(pending.url);
  const response = await sync.callback(firstUrl.searchParams.get("state"), "owner");
  assert.equal(response.status, 303);
  assert.equal(response.headers.get("Referrer-Policy"), "no-referrer");
  const retryUrl = new URL(response.headers.get("Location"));
  assert.equal(retryUrl.origin, "https://accounts.google.com");
  assert.equal(retryUrl.searchParams.get("prompt"), "consent");
  assert.equal(retryUrl.searchParams.get("login_hint"), "owner");
  assert.notEqual(retryUrl.searchParams.get("code_challenge"), firstUrl.searchParams.get("code_challenge"));
  const retryState = retryUrl.searchParams.get("state");
  assert.notEqual(retryState, firstUrl.searchParams.get("state"));
  assert.equal(retryState.split(".")[0], pending.ticket);
  assert.equal(sync.counts().refreshes, 0, "The other account's stored grant is never used");
  assert.match(await (await sync.callback(firstUrl.searchParams.get("state"), "owner")).text(), /did not complete/);
  assert.deepEqual(await (await sync.status(pending)).json(), { status: "pending", testing: true });
  sync.faults.omitRefreshToken = false;
  assert.match(await (await sync.callback(retryState, "owner")).text(), /sign-in complete/);
  const restored = await (await sync.status(pending)).json();
  assert.equal(restored.status, "complete");
  assert.equal(restored.accountId, existing.accountId);
  assert.equal((await sync.api("/decks", { token: restored.token })).status, 200);
});

test("a revoked grant requests consent and the retry stays bound to the selected account", async () => {
  const sync = harness();
  await sync.login("owner");
  sync.faults.omitRefreshToken = true;
  sync.faults.revokeGoogleGrant = true;
  const pending = await sync.start();
  const response = await sync.callback(new URL(pending.url).searchParams.get("state"), "owner");
  assert.equal(response.status, 303);
  const state = new URL(response.headers.get("Location")).searchParams.get("state");
  assert.equal(sync.counts().refreshes, 1);
  sync.faults.omitRefreshToken = false;
  assert.match(await (await sync.callback(state, "other")).text(), /sign-in did not complete/);
  assert.deepEqual(await (await sync.status(pending)).json(), { status: "denied" });
});

test("a consent attempt without an offline grant ends the login instead of prompting again", async () => {
  const sync = harness();
  sync.faults.omitRefreshToken = true;
  const pending = await sync.start();
  const response = await sync.callback(new URL(pending.url).searchParams.get("state"), "owner");
  assert.equal(response.status, 303);
  const state = new URL(response.headers.get("Location")).searchParams.get("state");
  const retry = await sync.callback(state, "owner");
  assert.equal(retry.headers.has("Location"), false);
  assert.match(await retry.text(), /sign-in did not complete/);
  assert.deepEqual(await (await sync.status(pending)).json(), { status: "denied" });
});

test("sign-in cannot reuse a grant removed before the new installation claims its session", async () => {
  const sync = harness();
  const existing = await sync.login("owner");
  sync.faults.omitRefreshToken = true;
  const pending = await sync.start();
  const response = await sync.callback(new URL(pending.url).searchParams.get("state"), "owner");
  assert.match(await response.text(), /sign-in complete/);
  await sync.api("/logout", { method: "POST", token: existing.token });
  assert.deepEqual(await (await sync.status(pending)).json(), { status: "denied" });
});

test("Drive paths are account isolated and logout revokes only the calling installation", async () => {
  const sync = harness();
  const [first, second, unrelated] = await Promise.all([sync.login("owner"), sync.login("owner"), sync.login("other")]);
  assert.equal(first.accountId, second.accountId);
  assert.notEqual(first.accountId, unrelated.accountId);

  const source = deck("neko");
  const upload = await sync.api("/sync", { method: "POST", token: first.token, body: { deck: source, name: "Cats" } });
  assert.equal(upload.status, 200);
  const { decks } = await (await sync.api("/decks", { token: second.token })).json();
  assert.deepEqual(decks, [{ deckId: source.deckId, name: "Cats", cardCount: 1, updatedAt: "2026-11-25T14:01:00.000Z" }]);
  assert.deepEqual(await (await sync.api("/decks", { token: unrelated.token })).json(), { decks: [] });
  const path = `/deck?deckId=${encodeURIComponent(source.deckId)}`;
  assert.equal((await sync.api(path, { token: unrelated.token })).status, 404);
  assert.equal((await sync.api("/logout", { method: "POST", token: first.token })).status, 200);
  assert.equal((await sync.api(path, { token: first.token })).status, 401);
  assert.equal((await sync.api(path, { token: second.token })).status, 200);
});

test("the Drive catalog remembers the latest deck use from another installation without rewriting deck contents", async () => {
  const sync = harness();
  const [first, second, unrelated] = await Promise.all([sync.login("owner"), sync.login("owner"), sync.login("other")]);
  const source = deck("neko");
  const upload = (token, loadedAt, loadActor) => sync.api("/sync", { method: "POST", token, body: { deck: source, loadedAt, loadActor } });
  const latest = Date.now() - 1_000;
  assert.equal((await upload(first.token, latest)).status, 200);
  const initialUploads = sync.counts().uploads;
  assert.equal((await upload(second.token, latest + 100, "second-device")).status, 200);
  assert.equal((await upload(first.token, latest + 200, "first-device")).status, 200);
  assert.equal((await upload(first.token, latest + 50, "first-device")).status, 200);
  assert.equal((await upload(first.token, latest + 25, "third-device")).status, 200);
  assert.equal((await upload(first.token)).status, 200);
  assert.equal(sync.counts().uploads, initialUploads);
  const { decks } = await (await sync.api("/decks", { token: second.token })).json();
  assert.equal(decks[0].loadedAt, latest + 200, "Out-of-order retries and ordinary syncs preserve the latest load");
  const otherDecks = await (await sync.api("/decks?excludeLoadActor=first-device", { token: first.token })).json();
  assert.equal(otherDecks.decks[0].loadedAt, latest + 100);
  const fromFirst = await (await sync.api("/decks?excludeLoadActor=second-device", { token: second.token })).json();
  assert.equal(fromFirst.decks[0].loadedAt, latest + 200);
  assert.deepEqual(await (await sync.api("/decks", { token: unrelated.token })).json(), { decks: [] });
});

test("Drive trash is account scoped, repeatable, and blocks stale sync until restored", async () => {
  const sync = harness();
  const owner = await sync.login("owner");
  const observer = await sync.login("owner");
  const unrelated = await sync.login("other");
  const source = deck("neko");
  const path = `/deck?deckId=${encodeURIComponent(source.deckId)}`;
  const upload = (token, deck) => sync.api("/sync", { method: "POST", token, body: { deck } });
  const trash = (token) => sync.api(path, { method: "DELETE", token });
  assert.equal((await upload(owner.token, source)).status, 200);
  assert.equal((await upload(unrelated.token, source)).status, 200);
  assert.equal((await trash()).status, 401);
  assert.equal((await trash(owner.token)).status, 200);
  assert.equal((await trash(owner.token)).status, 200);
  assert.deepEqual(sync.notices.at(-1), { type: "deck-changed", deckId: source.deckId });
  assert.deepEqual(await (await sync.api("/decks", { token: observer.token })).json(), { decks: [] });
  assert.equal((await sync.api(path, { token: observer.token })).status, 410);
  assert.equal((await upload(observer.token, deck("inu"))).status, 410);
  assert.equal((await sync.api(path, { token: unrelated.token })).status, 200);
  assert.equal(sync.counts().uploads, 2);

  const removed = [...sync.files.values()].find((file) => file.sub === "owner" && file.metadata.trashed);
  assert.ok(removed);
  removed.metadata.trashed = false;
  assert.equal((await sync.api(path, { token: observer.token })).status, 200);
  assert.equal((await upload(observer.token, deck("inu"))).status, 200);
});

test("a lost Drive write response retries with one stored file and notifies observers", async () => {
  const sync = harness();
  const { token } = await sync.login("owner");
  const source = deck("neko");
  const request = { method: "POST", token, body: { deck: source } };
  sync.faults.dropUploadResponse = true;
  assert.equal((await sync.api("/sync", request)).status, 503);
  assert.equal(sync.notices.length, 0);
  assert.equal((await sync.api("/sync", request)).status, 200);
  assert.equal(sync.counts().uploads, 1);
  assert.equal(sync.files.size, 2);
  assert.deepEqual(sync.notices, [{ type: "deck-changed", deckId: source.deckId }]);
  assert.equal((await sync.api("/sync", request)).status, 200);
  assert.equal(sync.notices.length, 1);
});

test("overlapping writes both survive the account's Drive read, merge, and write queue", async () => {
  const sync = harness();
  const [first, second] = await Promise.all([sync.login("owner"), sync.login("owner")]);
  const base = deck("neko");
  const cards = DeckSyncCore.materialize(base);
  const add = (word, actor) => DeckSyncCore.recordChanges(base, cards, [
    ...cards, { id: word, japanese: word, hiragana: word, english: word },
  ], actor);
  const upload = (token, state) => sync.api("/sync", { method: "POST", token, body: { deck: state } });
  assert.equal((await upload(first.token, base)).status, 200);
  const results = await Promise.all([upload(first.token, add("inu", "first")), upload(second.token, add("kasa", "second"))]);
  assert.deepEqual(results.map((result) => result.status), [200, 200]);
  const result = await sync.api(`/deck?deckId=${encodeURIComponent(base.deckId)}`, { token: first.token });
  const { deck: merged } = await result.json();
  assert.deepEqual(DeckSyncCore.materialize(merged).map((card) => card.japanese).sort(), ["inu", "kasa", "neko"]);
});

test("invalid content in a Drive file stops sync before any overwrite", async () => {
  const sync = harness();
  const { token } = await sync.login("owner");
  const source = deck("neko");
  const request = { method: "POST", token, body: { deck: source } };
  assert.equal((await sync.api("/sync", request)).status, 200);
  const damagedFile = [...sync.files.values()].find((file) => file.metadata.mimeType === "application/json");
  damagedFile.deck = { version: 1, deckId: source.deckId, records: { invalid: true } };
  const response = await sync.api("/sync", request);
  assert.equal(response.status, 409);
  assert.deepEqual(await response.json(), { error: "drive_deck_invalid" });
  assert.equal(sync.counts().uploads, 1);
});

test("an expired Google access token refreshes and a revoked grant invalidates sessions", async () => {
  const sync = harness();
  const { token } = await sync.login("owner");
  sync.faults.expireAccessToken = true;
  assert.equal((await sync.api("/decks", { token })).status, 200);
  assert.equal(sync.counts().refreshes, 1);
  sync.faults.expireAccessToken = true;
  sync.faults.revokeGoogleGrant = true;
  assert.equal((await sync.api("/decks", { token })).status, 401);
  assert.equal((await sync.api("/decks", { token })).status, 401);
  assert.equal(sync.counts().refreshes, 2);
});
