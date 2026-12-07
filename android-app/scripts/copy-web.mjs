import { copyFile, mkdir, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const projectDirectory = path.resolve(scriptDirectory, "..");
const sourceDirectory = path.resolve(projectDirectory, "..");
const browserBundle = process.argv.includes("--browser");
const webDirectory = browserBundle ? path.join(sourceDirectory, "sync-server", "web-dist") : path.join(projectDirectory, "www");
const sharedFiles = ["index.html", "favicon-cards.png", "favicon-cards-light-v2.png", "favicon.js", "styles.css", "app.js", "export-storage.js", "deck-core.js", "deck-sync-core.js", "deck-sync.js", "word-form-lookup.js", "example-search.js", "example-suggestions.js", "language.js", "tutorial.js", "privacy.html", "terms.html", "site-info.css", "yuji-syuku.woff2", "yuji-syuku-OFL.txt"];

if (browserBundle) {
  const expectedParent = path.join(await realpath(sourceDirectory), "sync-server");
  const destination = await realpath(webDirectory).catch(error => {
    if (error.code !== "ENOENT") throw error;
    return null;
  });
  if (await realpath(path.dirname(webDirectory)) !== expectedParent
    || (destination && destination !== path.join(expectedParent, "web-dist"))) {
    throw new Error("Unexpected browser bundle directory.");
  }
  await rm(webDirectory, { recursive: true, force: true });
}
await mkdir(webDirectory, { recursive: true });
await Promise.all(sharedFiles.map((file) => copyFile(
  path.join(sourceDirectory, file),
  path.join(webDirectory, file),
)));
const wordmarkPath = "android-app/android/app/src/main/res/drawable-xxxhdpi/launch_wordmark.png";
const bundledWordmark = path.join(webDirectory, wordmarkPath);
await rm(path.join(webDirectory, "launch_wordmark.png"), { force: true });
await mkdir(path.dirname(bundledWordmark), { recursive: true });
await copyFile(path.join(sourceDirectory, wordmarkPath), bundledWordmark);
// Source archives are for maintenance only; ship the files the app can fetch.
const deckDirectory = path.join(sourceDirectory, "decks");
const catalog = JSON.parse(await readFile(path.join(deckDirectory, "manifest.json"), "utf8"));
const examples = JSON.parse(await readFile(path.join(deckDirectory, "example-suggestions.json"), "utf8"));
const runtimeDecks = ["manifest.json", "example-suggestions.json", ...(examples.parts || []).map(part => part.file), ...catalog.decks.flatMap((deck) => [deck.file, deck.spanishFile].filter(Boolean)),
  ...(await readdir(deckDirectory)).filter((file) => /^romaji-english-.*\.json(?:\.gz)?$/.test(file))];
const bundledDecks = path.join(webDirectory, "decks");
// Clear the generated copy so older builds cannot leave source archives behind.
if (!browserBundle && path.resolve(bundledDecks) !== path.resolve(projectDirectory, "www", "decks")) {
  throw new Error("Unexpected generated deck directory.");
}
await rm(bundledDecks, { recursive: true, force: true });
await mkdir(bundledDecks, { recursive: true });
await Promise.all(runtimeDecks.map(async (file) => {
  const from = path.resolve(deckDirectory, file), to = path.resolve(bundledDecks, file);
  if (!from.startsWith(deckDirectory + path.sep) || !to.startsWith(bundledDecks + path.sep)) throw new Error("Invalid catalog path.");
  await mkdir(path.dirname(to), {recursive:true});
  await copyFile(from, to);
}));

if (browserBundle) {
  // Cloudflare serves the policy at /privacy; the bundled Android app uses /privacy.html.
  const termsPath = path.join(webDirectory, "terms.html");
  const terms = await readFile(termsPath, "utf8");
  await writeFile(termsPath, terms.replaceAll('href="/privacy.html"', 'href="/privacy"'));
  await copyFile(path.join(sourceDirectory, "about.html"), path.join(webDirectory, "about.html"));
  const pwaDirectory = path.join(webDirectory, "android-pwa");
  const pwaFiles = ["index.html", "manifest.webmanifest", "sw.js", "icon-192.png", "icon-512.png", "icon-maskable-512.png"];
  await mkdir(pwaDirectory);
  await Promise.all(pwaFiles.map(file => copyFile(path.join(sourceDirectory, "android-pwa", file), path.join(pwaDirectory, file))));
}

console.log(`Copied ${sharedFiles.length} shared web app files and default decks into ${path.relative(sourceDirectory, webDirectory)}.`);
