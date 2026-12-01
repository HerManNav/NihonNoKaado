export const MAX_BODY_BYTES = 16 * 1024 * 1024;
export const SOCKET_PROTOCOL = "japancards-sync";
export const GOOGLE_TOKEN = "https://oauth2.googleapis.com/token";
export const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export class HttpError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

export function json(value, status = 200) {
  return Response.json(value, {
    status,
    headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
  });
}

export async function safe(handler) {
  try {
    return await handler();
  } catch (error) {
    if (error instanceof HttpError) {
      return json({ error: error.code }, error.status);
    }
    return json({ error: "service_unavailable" }, 503);
  }
}

export function base64(bytes) {
  return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

function fromBase64(value) {
  return Uint8Array.from(atob(value.replaceAll("-", "+").replaceAll("_", "/")), (character) => character.charCodeAt(0));
}

export function randomKey() {
  return base64(crypto.getRandomValues(new Uint8Array(32)));
}

export function isRandomKey(value) {
  return typeof value === "string" && /^[A-Za-z0-9_-]{43}$/.test(value);
}

export async function digest(value) {
  return base64(new Uint8Array(await crypto.subtle.digest("SHA-256", textEncoder.encode(value))));
}

async function derivedKey(env, purpose, algorithm, usages) {
  const secret = env.SYNC_SESSION_SECRET;
  if (typeof secret !== "string" || secret.length < 32) {
    throw new HttpError(503, "sync_not_configured");
  }
  const bytes = await crypto.subtle.digest("SHA-256", textEncoder.encode(`${purpose}\0${secret}`));
  return crypto.subtle.importKey("raw", bytes, algorithm, false, usages);
}

export async function signSession(env, accountId, sessionId) {
  const value = `${accountId}.${sessionId}`;
  const key = await derivedKey(env, "session", { name: "HMAC", hash: "SHA-256" }, ["sign"]);
  const signature = await crypto.subtle.sign("HMAC", key, textEncoder.encode(value));
  return `${value}.${base64(new Uint8Array(signature))}`;
}

export async function verifySession(env, token) {
  const parts = typeof token === "string" ? token.split(".") : [];
  if (parts.length !== 3 || !parts.every(isRandomKey)) {
    throw new HttpError(401, "sign_in_required");
  }
  const [accountId, sessionId, signature] = parts;
  const key = await derivedKey(env, "session", { name: "HMAC", hash: "SHA-256" }, ["verify"]);
  const valid = await crypto.subtle.verify("HMAC", key, fromBase64(signature), textEncoder.encode(`${accountId}.${sessionId}`));
  if (!valid) {
    throw new HttpError(401, "sign_in_required");
  }
  return { accountId, sessionKey: await digest(sessionId) };
}

export async function encryptCredentials(env, value) {
  const key = await derivedKey(env, "google", "AES-GCM", ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, textEncoder.encode(JSON.stringify(value)));
  return { iv: base64(iv), ciphertext: base64(new Uint8Array(ciphertext)) };
}

export async function decryptCredentials(env, value) {
  const key = await derivedKey(env, "google", "AES-GCM", ["decrypt"]);
  const plaintext = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromBase64(value.iv) }, key, fromBase64(value.ciphertext));
  return JSON.parse(textDecoder.decode(plaintext));
}

export async function readJson(message, limit = MAX_BODY_BYTES) {
  if (Number(message.headers.get("Content-Length")) > limit) {
    throw new HttpError(413, "deck_too_large");
  }
  if (!message.body) {
    throw new HttpError(400, "invalid_json");
  }
  const reader = message.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let length = 0;
  let result = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > limit) {
        await reader.cancel();
        throw new HttpError(413, "deck_too_large");
      }
      result += decoder.decode(value, { stream: true });
    }
    return JSON.parse(result + decoder.decode());
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(400, "invalid_json");
  } finally {
    reader.releaseLock();
  }
}

export async function googleFetch(upstream, url, init = {}) {
  try {
    const response = await upstream(url, { ...init, redirect: "manual", signal: AbortSignal.timeout(15000) });
    if (response.status < 300 || response.status >= 400) return response;
  } catch {
    // Upstream redirects and transport failures both leave the request unconfirmed.
  }
  throw new HttpError(503, "google_unavailable");
}

export function oauthConfig(env) {
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET || !env.GOOGLE_REDIRECT_URI) {
    throw new HttpError(503, "sync_not_configured");
  }
  if (typeof env.SYNC_SESSION_SECRET !== "string" || env.SYNC_SESSION_SECRET.length < 32) {
    throw new HttpError(503, "sync_not_configured");
  }
  return {
    client_id: env.GOOGLE_CLIENT_ID,
    client_secret: env.GOOGLE_CLIENT_SECRET,
    redirect_uri: env.GOOGLE_REDIRECT_URI,
  };
}

export async function googleToken(upstream, params) {
  const response = await googleFetch(upstream, GOOGLE_TOKEN, { method: "POST", body: new URLSearchParams(params) });
  const result = await response.json().catch(() => null);
  if (result?.error === "invalid_grant" || result?.error === "admin_policy_enforced") {
    throw new HttpError(401, "sign_in_required");
  }
  if (!response.ok || typeof result?.access_token !== "string" || !Number.isFinite(result.expires_in)) {
    throw new HttpError(503, "google_unavailable");
  }
  return result;
}

export function serial(instance, work) {
  const next = instance.pending.then(work);
  instance.pending = next.catch(() => {});
  return next;
}

export function stub(namespace, name) {
  return namespace.get(namespace.idFromName(name));
}

export function forward(request, path, headers) {
  return new Request(new URL(path, "https://sync.internal"), { method: request.method, headers, body: request.body, duplex: "half" });
}
