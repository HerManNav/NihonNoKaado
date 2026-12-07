import DeckSyncCore from "../deck-sync-core.js";
import { DriveFiles } from "./google-drive.mjs";
import {
  DRIVE_SCOPE, HttpError, SOCKET_PROTOCOL, decryptCredentials, digest, encryptCredentials, forward,
  googleFetch, googleToken, isRandomKey, json, oauthConfig, randomKey, readJson, safe, serial, signSession,
  stub, verifySession,
} from "./protocol.mjs";

const LOGIN_LIFETIME = 10 * 60 * 1000;
const MAX_AUTH_BODY_BYTES = 4096;
const USERINFO = "https://openidconnect.googleapis.com/v1/userinfo";
const AUTH_KEY = "auth";
const DECK_LOAD_PREFIX = "deck-load:";
const DRIVE_PERMISSION_REQUIRED = "drive_permission_required";
const ACCOUNT_ROUTES = new Map([
  ["/sync", "POST"], ["/events", "GET"], ["/decks", "GET"], ["/deck", "GET"], ["/logout", "POST"],
]);

function isDeckId(value) {
  return typeof value === "string" && value.length > 0 && value.length <= 200;
}

function validLoadActor(value) {
  return typeof value === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(value) ? value : null;
}

function deckLoads(saved) {
  if (Array.isArray(saved)) return saved;
  return Number.isSafeInteger(saved) && saved > 0 ? [{ actor: null, loadedAt: saved }] : [];
}

function authPage(success, reason) {
  let title = success ? "Google sign-in complete" : "Google sign-in did not complete";
  let message = success
    ? "Return to JapanCards to sync your deck. Other synced decks are available under View deck → Deck tools → Import deck."
    : "Return to JapanCards to try again.";
  if (reason === DRIVE_PERMISSION_REQUIRED) {
    title = "Google Drive access required";
    message = "Return to JapanCards, turn sync on again, and select the Drive file permission on Google's consent screen.";
  }
  return new Response(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title><h1>${title}</h1><p>${message}</p>`, {
    headers: {
      "Cache-Control": "no-store",
      "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
      "Content-Type": "text/html; charset=utf-8",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

async function route(request, env, url) {
  const { pathname, searchParams, search } = url;
  if (pathname === "/auth/start" && request.method === "POST") {
    const ticket = randomKey();
    return stub(env.LOGINS, ticket).fetch(new Request("https://sync.internal/start", {
      method: "POST",
      body: JSON.stringify({ ticket }),
    }));
  }
  if (pathname === "/auth/status" && request.method === "POST") {
    const body = await readJson(request, MAX_AUTH_BODY_BYTES);
    if (!isRandomKey(body?.ticket) || !isRandomKey(body?.secret)) throw new HttpError(400, "invalid_login");
    return stub(env.LOGINS, body.ticket).fetch(new Request("https://sync.internal/status", {
      method: "POST",
      body: JSON.stringify({ secret: body.secret }),
    }));
  }
  if (pathname === "/auth/callback" && request.method === "GET") {
    const parts = searchParams.get("state")?.split(".");
    if (parts?.length !== 2 || !parts.every(isRandomKey)) return authPage(false);
    return stub(env.LOGINS, parts[0]).fetch(forward(request, `/callback${search}`));
  }
  if (ACCOUNT_ROUTES.get(pathname) !== request.method && !(pathname === "/deck" && request.method === "DELETE")) {
    throw new HttpError(404, "not_found");
  }
  const headers = new Headers();
  let token = request.headers.get("Authorization")?.match(/^Bearer (\S+)$/i)?.[1];
  if (pathname === "/events") {
    const protocols = request.headers.get("Sec-WebSocket-Protocol")?.split(",").map((protocol) => protocol.trim());
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket" || protocols?.[0] !== SOCKET_PROTOCOL) {
      throw new HttpError(400, "invalid_subscription");
    }
    token = protocols[1];
    headers.set("Sec-WebSocket-Protocol", SOCKET_PROTOCOL);
    for (const header of ["Upgrade", "Sec-WebSocket-Key", "Sec-WebSocket-Version", "Sec-WebSocket-Extensions"]) {
      const value = request.headers.get(header);
      if (value) headers.set(header, value);
    }
  }
  const { accountId, sessionKey } = await verifySession(env, token);
  headers.set("X-Sync-Session", sessionKey);
  return stub(env.ACCOUNTS, accountId).fetch(forward(request, pathname + search, headers));
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/auth/callback" && request.method === "GET") {
      const response = await safe(() => route(request, env, url));
      return response.ok || response.status === 303 ? response : authPage(false);
    }
    const origin = request.headers.get("Origin");
    const allowed = (env.ALLOWED_ORIGINS ?? "").split(",").map((item) => item.trim());
    if (origin && origin !== url.origin && !allowed.includes(origin)) return json({ error: "origin_denied" }, 403);
    const response = request.method === "OPTIONS"
      ? new Response(null, { status: 204 })
      : await safe(() => route(request, env, url));
    if (!origin || response.status === 101) return response;
    const headers = new Headers(response.headers);
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Vary", "Origin");
    if (request.method === "OPTIONS") {
      headers.set("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
      headers.set("Access-Control-Allow-Headers", "Authorization, Content-Type");
      headers.set("Access-Control-Max-Age", "600");
    }
    return new Response(response.body, { status: response.status, headers });
  },
};

export class DriveSyncLogin {
  constructor(ctx, env, upstream = globalThis.fetch) {
    this.storage = ctx.storage;
    this.env = env;
    this.upstream = upstream;
    this.pending = Promise.resolve();
  }

  fetch(request) {
    return safe(() => serial(this, async () => {
      const url = new URL(request.url);
      switch (url.pathname) {
        case "/start": return this.start(await readJson(request, MAX_AUTH_BODY_BYTES));
        case "/status": return this.status(await readJson(request, MAX_AUTH_BODY_BYTES));
        case "/callback": return this.callback(url.searchParams);
        default: throw new HttpError(404, "not_found");
      }
    }));
  }

  alarm() {
    return serial(this, () => this.storage.deleteAll());
  }

  async start({ ticket }) {
    const secret = randomKey();
    const expiresAt = Date.now() + LOGIN_LIFETIME;
    const login = {
      state: `${ticket}.${randomKey()}`,
      verifier: randomKey(),
      proof: await digest(secret),
      sessionId: randomKey(),
      expiresAt,
      status: "pending",
    };
    const url = await this.authorizationUrl(login);
    await this.storage.setAlarm(expiresAt);
    await this.storage.put("login", login);
    return json({ ticket, secret, url: url.href, testing: this.env.GOOGLE_OAUTH_TESTING === "true" });
  }

  async authorizationUrl({ state, verifier }, subject) {
    const config = oauthConfig(this.env);
    const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    url.search = new URLSearchParams({
      client_id: config.client_id,
      redirect_uri: config.redirect_uri,
      response_type: "code",
      scope: `openid ${DRIVE_SCOPE}`,
      access_type: "offline",
      prompt: subject ? "consent" : "select_account",
      state,
      code_challenge_method: "S256",
      code_challenge: await digest(verifier),
    });
    if (subject) url.searchParams.set("login_hint", subject);
    return url;
  }

  async requestConsent(login, accountId, subject) {
    const [ticket] = login.state.split(".");
    const retry = {
      ...login,
      state: `${ticket}.${randomKey()}`,
      verifier: randomKey(),
      expectedAccountId: accountId,
    };
    const url = await this.authorizationUrl(retry, subject);
    await this.storage.put("login", retry);
    return new Response(null, {
      status: 303,
      headers: { Location: url.href, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
    });
  }

  async callback(params) {
    const login = await this.storage.get("login");
    if (!login || login.expiresAt <= Date.now() || login.state !== params.get("state")) return authPage(false);
    if (login.status !== "pending") return authPage(login.status !== "denied", login.reason);
    const code = params.get("code");
    try {
      if (!code || params.has("error")) throw new HttpError(401, "sign_in_required");
      const callbackScopes = params.get("scope");
      if (callbackScopes !== null && !callbackScopes.split(/\s+/).includes(DRIVE_SCOPE)) {
        throw new HttpError(403, DRIVE_PERMISSION_REQUIRED);
      }
      const token = await googleToken(this.upstream, {
        ...oauthConfig(this.env), grant_type: "authorization_code", code, code_verifier: login.verifier,
      });
      if (token.scope !== undefined && (typeof token.scope !== "string" || !token.scope.split(/\s+/).includes(DRIVE_SCOPE))) {
        throw new HttpError(403, DRIVE_PERMISSION_REQUIRED);
      }
      const response = await googleFetch(this.upstream, USERINFO, {
        headers: { Authorization: `Bearer ${token.access_token}` },
      });
      const identity = await response.json();
      if (!response.ok || typeof identity?.sub !== "string" || !identity.sub) throw new HttpError(401, "sign_in_required");
      const accountId = await digest(`google:${identity.sub}`);
      if (login.expectedAccountId && login.expectedAccountId !== accountId) throw new HttpError(401, "sign_in_required");
      let credentials = null;
      if (typeof token.refresh_token === "string" && token.refresh_token) {
        credentials = await encryptCredentials(this.env, {
          refreshToken: token.refresh_token,
          accessToken: token.access_token,
          expiresAt: Date.now() + token.expires_in * 1000,
        });
      } else {
        const grant = await stub(this.env.ACCOUNTS, accountId).fetch(new Request("https://sync.internal/check-grant"));
        if (grant.status === 401 && !login.expectedAccountId) return await this.requestConsent(login, accountId, identity.sub);
        if (!grant.ok) throw new HttpError(grant.status, "sign_in_required");
      }
      await this.storage.put("login", { ...login, status: "ready", verifier: null, credentials, accountId });
      return authPage(true);
    } catch (error) {
      const reason = error instanceof HttpError && error.code === DRIVE_PERMISSION_REQUIRED ? error.code : undefined;
      await this.storage.put("login", { ...login, verifier: null, status: "denied", reason });
      return authPage(false, reason);
    }
  }

  async status({ secret }) {
    const login = await this.storage.get("login");
    if (!login || login.expiresAt <= Date.now()) return json({ status: "denied" });
    if (login.proof !== await digest(secret)) throw new HttpError(401, "invalid_login");
    if (login.status === "pending") return json({ status: "pending", testing: this.env.GOOGLE_OAUTH_TESTING === "true" });
    if (login.status !== "ready" && login.status !== "complete") return json({ status: login.status, reason: login.reason });
    if (login.status === "ready") {
      const sessionKey = await digest(login.sessionId);
      const response = await stub(this.env.ACCOUNTS, login.accountId).fetch(new Request("https://sync.internal/register", {
        method: "POST",
        body: JSON.stringify({ sessionKey, credentials: login.credentials }),
      }));
      if (response.status === 401) {
        await this.storage.put("login", { ...login, status: "denied", credentials: null });
        return json({ status: "denied" });
      }
      if (!response.ok) return response;
      await this.storage.put("login", { ...login, status: "complete", credentials: null });
    }
    const token = await signSession(this.env, login.accountId, login.sessionId);
    return json({ status: "complete", token, accountId: login.accountId });
  }
}

export class DriveSyncAccount {
  constructor(ctx, env, upstream = globalThis.fetch) {
    this.ctx = ctx;
    this.storage = ctx.storage;
    this.env = env;
    this.upstream = upstream;
    this.pending = Promise.resolve();
  }

  fetch(request) {
    return safe(() => serial(this, async () => {
      const url = new URL(request.url);
      const auth = await this.storage.get(AUTH_KEY);
      if (url.pathname === "/register") return this.register(auth, await readJson(request, MAX_AUTH_BODY_BYTES));
      if (url.pathname === "/check-grant") {
        if (!auth) throw new HttpError(401, "sign_in_required");
        return this.withDrive(auth, () => new Response(null, { status: 204 }), { forceRefresh: true });
      }
      const sessionKey = request.headers.get("X-Sync-Session");
      if (!auth?.sessions.includes(sessionKey)) throw new HttpError(401, "sign_in_required");
      switch (url.pathname) {
        case "/logout": return this.logout(auth, sessionKey);
        case "/events": return this.subscribe(sessionKey);
        case "/decks": return this.withDrive(auth, async (drive) => {
          const decks = await drive.listDecks();
          const loads = await this.storage.list({ prefix: DECK_LOAD_PREFIX });
          const exclude = validLoadActor(url.searchParams.get("excludeLoadActor"));
          return json({ decks: decks.map(deck => {
            const loadedAt = deckLoads(loads.get(DECK_LOAD_PREFIX + deck.deckId))
              .find(load => exclude === null || load.actor !== exclude)?.loadedAt;
            return loadedAt === undefined ? deck : { ...deck, loadedAt };
          }) });
        });
        case "/deck": {
          const deckId = url.searchParams.get("deckId");
          if (!isDeckId(deckId)) throw new HttpError(400, "invalid_deck");
          if (request.method === "DELETE") {
            return this.withDrive(auth, async (drive) => {
              await drive.trashDeck(deckId, (id) => this.notify(id));
              return json({ ok: true });
            });
          }
          return this.withDrive(auth, async (drive) => json(await drive.getDeck(deckId)));
        }
        case "/sync": {
          const body = await readJson(request);
          if (!isDeckId(body?.deck?.deckId) || !DeckSyncCore.validate(body.deck)) throw new HttpError(400, "invalid_deck");
          return this.withDrive(auth, async (drive) => {
            const result = await drive.sync(body.deck, body.name, (deckId) => this.notify(deckId));
            if (Number.isSafeInteger(body.loadedAt) && body.loadedAt > 0) {
              const key = DECK_LOAD_PREFIX + result.deck.deckId;
              const prior = deckLoads(await this.storage.get(key));
              const latest = { actor: validLoadActor(body.loadActor), loadedAt: Math.min(body.loadedAt, Date.now()) };
              if (!prior.some(load => load.actor === latest.actor && load.loadedAt >= latest.loadedAt)) {
                // Two distinct sources suffice to find the newest load after excluding one installation.
                const next = [latest, ...prior.filter(load => load.actor !== latest.actor)]
                  .sort((left, right) => right.loadedAt - left.loadedAt).slice(0, 2);
                if (next.includes(latest)) await this.storage.put(key, next);
              }
            }
            return json(result);
          });
        }
        default: throw new HttpError(404, "not_found");
      }
    }));
  }

  async register(auth, { sessionKey, credentials }) {
    if (auth?.sessions.includes(sessionKey)) return json({ ok: true });
    if ((auth?.sessions.length ?? 0) >= 1000) throw new HttpError(429, "too_many_sessions");
    credentials ??= auth?.credentials;
    if (!credentials) throw new HttpError(401, "sign_in_required");
    await this.storage.put(AUTH_KEY, { sessions: [...(auth?.sessions ?? []), sessionKey], credentials });
    return json({ ok: true });
  }

  async logout(auth, sessionKey) {
    const sessions = auth.sessions.filter((key) => key !== sessionKey);
    if (sessions.length) await this.storage.put(AUTH_KEY, { ...auth, sessions });
    else await this.storage.delete(AUTH_KEY);
    this.closeSubscriptions(sessionKey);
    return json({ ok: true });
  }

  async withDrive(auth, work, { forceRefresh = false } = {}) {
    const credentials = await decryptCredentials(this.env, auth.credentials);
    const fresh = credentials.expiresAt > Date.now() + 30_000;
    if (fresh && !forceRefresh) {
      try {
        return await work(new DriveFiles(this.storage, this.upstream, credentials.accessToken));
      } catch (error) {
        if (error.code !== "drive_token_expired") throw error;
      }
    }
    try {
      const { client_id, client_secret } = oauthConfig(this.env);
      const token = await googleToken(this.upstream, {
        client_id, client_secret, grant_type: "refresh_token", refresh_token: credentials.refreshToken,
      });
      const replacement = await encryptCredentials(this.env, {
        refreshToken: token.refresh_token ?? credentials.refreshToken,
        accessToken: token.access_token,
        expiresAt: Date.now() + token.expires_in * 1000,
      });
      await this.storage.put(AUTH_KEY, { ...auth, credentials: replacement });
      return await work(new DriveFiles(this.storage, this.upstream, token.access_token));
    } catch (error) {
      if (error.code !== "sign_in_required" && error.code !== "drive_token_expired") throw error;
      await this.storage.delete(AUTH_KEY);
      this.closeSubscriptions();
      throw new HttpError(401, "sign_in_required");
    }
  }

  subscribe(sessionKey) {
    const sockets = new WebSocketPair();
    this.ctx.acceptWebSocket(sockets[1], [sessionKey]);
    return new Response(null, {
      status: 101, webSocket: sockets[0], headers: { "Sec-WebSocket-Protocol": SOCKET_PROTOCOL },
    });
  }

  notify(deckId) {
    const message = JSON.stringify({ type: "deck-changed", deckId });
    for (const socket of this.ctx.getWebSockets()) {
      try {
        if (socket.readyState === 1) socket.send(message);
      } catch {
        // A disconnected observer catches up on its next sync.
      }
    }
  }

  closeSubscriptions(sessionKey) {
    for (const socket of this.ctx.getWebSockets(sessionKey)) {
      try {
        socket.close(4001, "Sign in required");
      } catch {
        // A closing observer can no longer subscribe or make requests.
      }
    }
  }

  webSocketMessage(socket) {
    socket.close(1008, "Subscription is read-only");
  }

  webSocketClose(socket, code, reason) {
    if (socket.readyState !== 3) socket.close(code, reason);
  }
}
