import {readFile, mkdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {gunzipSync, gzipSync} from 'node:zlib';
import {writeCorpusFile} from './write-corpus-file.mjs';

const root = new URL('../decks/', import.meta.url);
const sha256 = value => createHash('sha256').update(value).digest('hex');

function identity(row) {
  const example = row.example;
  const words = example.wordMeanings.map(word => [word.romaji, word.meaning, word.entryId ?? null, word.senseNumber ?? null]);
  return sha256(JSON.stringify([row.japanese, row.meaning, example.romaji, example.hiragana, example.english, words, row.meaningAliases || []]));
}

export async function buildSpanishCorpusParts(manifest) {
  let localized;
  try {
    localized = JSON.parse(gunzipSync(await readFile(new URL('source-data/spanish-corpus-localized.json.gz', root))));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  if (localized.format !== 1 || !localized.records) throw new Error('Invalid Spanish localization cache.');
  await mkdir(new URL('example-suggestions-es/', root), {recursive: true});
  const counts = {records: 0, reviewed: 0, agreement: 0, missing: 0, compressedBytes: 0, uncompressedBytes: 0};
  for (const [partIndex, part] of manifest.parts.entries()) {
    const {records} = JSON.parse(await readFile(new URL(part.file, root), 'utf8'));
    const paired = new Map();
    records.forEach((row, i) => {
      if (row.language === 'es' && row.reviewed) {
        const {romaji, hiragana} = row.example;
        paired.set(JSON.stringify([row.japanese, romaji, hiragana]), i);
      }
    });
    const overlay = [];
    records.forEach((row, index) => {
      if (row.language !== 'en') return;
      const {romaji, hiragana, wordMeanings} = row.example;
      const pair = paired.get(JSON.stringify([row.japanese, romaji, hiragana]));
      const reviewed = records[pair];
      if (reviewed && (!reviewed.sourceExampleId || reviewed.sourceExampleId === row.sourceExampleId)) {
        counts.reviewed++;
        return;
      }
      const translation = localized.records[identity(row)];
      if (!translation) { counts.missing++; return; }
      const [meaning, sentence, glosses, aliases, agreement] = translation;
      if (!meaning?.trim() || !sentence?.trim() || !Array.isArray(glosses) || glosses.length !== wordMeanings.length
          || glosses.some(gloss => !gloss?.trim()) || !Array.isArray(aliases)) throw new Error(`Invalid localization: ${row.sourceExampleId || row.japanese}`);
      overlay.push([index, meaning, sentence, glosses, aliases, agreement]);
      counts.records++;
      if (agreement) counts.agreement++;
    });
    if (!overlay.length) continue;
    const payload = JSON.stringify({format: 1, baseSha256: part.sha256, rows: overlay});
    const bytes = gzipSync(payload, {level: 9});
    const file = `example-suggestions-es/part-${String(partIndex).padStart(3, '0')}.json.gz`;
    await writeCorpusFile(new URL(file, root), bytes);
    part.spanish = {file, rows: overlay.length, bytes: bytes.length, sha256: sha256(bytes)};
    counts.compressedBytes += bytes.length;
    counts.uncompressedBytes += Buffer.byteLength(payload);
  }
  return counts;
}

export async function readSpanishCorpusPart(part, payload) {
  if (!part.spanish) return payload;
  const {rows} = JSON.parse(gunzipSync(await readFile(new URL(part.spanish.file, root))));
  const records = payload.records.slice();
  for (const [index, meaning, , , meaningAliases] of rows) {
    records[index] = {...records[index], language: 'es', meaning, meaningAliases};
  }
  return {...payload, records};
}
