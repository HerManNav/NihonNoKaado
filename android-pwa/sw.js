const CACHE_NAME = "japanese-cards-pwa-v150";
const APP_FILES = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./icon-192.png",
  "./icon-512.png",
  "./icon-maskable-512.png",
  "../index.html",
  "../favicon-cards.png",
  "../favicon-cards-light-v2.png",
  "../favicon.js",
  "../styles.css",
  "../android-app/android/app/src/main/res/drawable-xxxhdpi/launch_wordmark.png",
  "../yuji-syuku.woff2",
  "../app.js",
  "../export-storage.js",
  "../deck-core.js",
  "../deck-sync-core.js",
  "../deck-sync.js",
  "../word-form-lookup.js",
  "../example-suggestions.js",
  "../example-search.js",
  "../language.js",
  "../tutorial.js",
  "../decks/manifest.json",
  "../decks/word-entry-index.json",
  "../decks/example-suggestions.json",
  "../decks/english/most-common-50.json",
  "../decks/spanish/most-common-50-es.json",
  "../decks/english/most-common-100.json",
  "../decks/spanish/most-common-100-es.json",
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_FILES)));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(
      keys.filter((key) => key.startsWith("japanese-cards-pwa-") && key !== CACHE_NAME)
        .map((key) => caches.delete(key)),
    )),
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET" || event.request.cache === "no-store"
    || event.request.headers.has("Authorization") || new URL(event.request.url).origin !== self.location.origin) return;

  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    try {
      const response = await fetch(event.request);
      if (response.ok) cache.put(event.request, response.clone());
      return response;
    } catch {
      const cached = await cache.match(event.request);
      if (cached) return cached;
      if (event.request.mode === "navigate") return cache.match("./index.html");
      return Response.error();
    }
  })());
});
