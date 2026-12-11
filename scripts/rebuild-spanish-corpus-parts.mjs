import {readFile, writeFile} from 'node:fs/promises';
import {buildSpanishCorpusParts} from './build-spanish-corpus-parts.mjs';
import {buildBilingualConstructionSpellings} from './build-example-constructions.mjs';
import {buildSpanishAffixRoutes} from './build-example-affix-routes.mjs';
import {buildWordEntryIndex} from './build-word-entry-index.mjs';
import {writeCorpusFile} from './write-corpus-file.mjs';

const root = new URL('../decks/', import.meta.url);
const manifestUrl = new URL('example-suggestions.json', root);
const reportUrl = new URL('source-data/example-suggestions-build-report.json', root);
const manifest = JSON.parse(await readFile(manifestUrl, 'utf8'));
const report = JSON.parse(await readFile(reportUrl, 'utf8'));
for (const part of manifest.parts) delete part.spanish;
const spanish = await buildSpanishCorpusParts(manifest);
if (!spanish) throw new Error('Spanish localization cache is missing.');
manifest.spanish = spanish;
const loadPart = async part => JSON.parse(await readFile(new URL(part.file, root), 'utf8'));
manifest.constructionSpellings = await buildBilingualConstructionSpellings(manifest, loadPart);
manifest.spanishAffixRoutes = await buildSpanishAffixRoutes(manifest, loadPart);
const wordEntryIndexBytes = await buildWordEntryIndex(manifest);
const content = JSON.stringify(manifest) + '\n';
if (Buffer.byteLength(content) > manifest.maxPartBytes) throw new Error('Example index exceeds its byte limit.');
await writeCorpusFile(manifestUrl, content);
Object.assign(report, {spanish, wordEntryIndexBytes, indexBytes: Buffer.byteLength(content),
  constructionSpellings: manifest.constructionSpellings.length,
  constructionSpellingBytes: Buffer.byteLength(JSON.stringify(manifest.constructionSpellings)),
  spanishAffixKeys: Object.keys(manifest.spanishAffixRoutes).length,
  spanishAffixRouteBytes: Buffer.byteLength(JSON.stringify(manifest.spanishAffixRoutes))});
await writeFile(reportUrl, JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(spanish, null, 2));
