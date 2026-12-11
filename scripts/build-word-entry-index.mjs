import {readFile, writeFile, mkdir} from 'node:fs/promises';
import {gunzipSync} from 'node:zlib';
import search from '../example-search.js';

const root = new URL('../', import.meta.url);
const read = async file => JSON.parse(await readFile(new URL(file, root), 'utf8'));

export async function buildWordEntryIndex(manifest) {
  const [english, spanish] = await Promise.all([
    read('decks/english/most-common-2000.json'), read('decks/spanish/most-common-2000-es.json'),
  ]);
  if (english.cards.length !== spanish.cards.length) throw new Error('Starter decks have different coverage.');
  const words = english.cards.map((card, i) => {
    const localized = spanish.cards[i];
    if (card.japanese !== localized.japanese || card.hiragana !== localized.hiragana || !localized.english?.trim()) {
      throw new Error(`Missing localized word choice for ${card.japanese}`);
    }
    return [card.japanese, card.hiragana, card.english, localized.english];
  });
  const choices = routes => Object.fromEntries(Object.entries(routes).map(([key, senses]) => [key, senses.map(sense => ({
    japanese: sense.japanese, meaning: sense.meaning, aliases: sense.aliases,
    ...(sense.bare && {bare: true}), ...(sense.corrections && {corrections: sense.corrections}),
  }))]));
  const extra = await buildExtendedChoices(manifest, words);
  const index = {format: 1, words, ...extra, affixRoutes: choices(manifest.affixRoutes), spanishAffixRoutes: choices(manifest.spanishAffixRoutes)};
  const content = JSON.stringify(index) + '\n';
  await writeFile(new URL('decks/word-entry-index.json', root), content);
  return Buffer.byteLength(content);
}

async function buildExtendedChoices(manifest, starterWords) {
  const starterByKey = new Map();
  for (const word of starterWords) {
    const key = search.wordKey(word[0]);
    if (!starterByKey.has(key)) starterByKey.set(key, []);
    starterByKey.get(key).push(word);
  }
  const candidates = new Map();
  for (const part of manifest.parts) {
    if (!part.spanish) continue;
    const overlay = JSON.parse(gunzipSync(await readFile(new URL(`decks/${part.spanish.file}`, root))));
    const {records} = await read(`decks/${part.file}`);
    for (const [index, meaning, , , , agreement] of overlay.rows) {
      const row = records[index];
      const key = search.wordKey(row.japanese);
      if (!/^[a-z][a-z']*$/.test(key)) continue;
      const score = (agreement ? 1 : 0) + (row.quality || 0);
      const identity = JSON.stringify([row.japanese, row.hiragana, row.entryId, row.senseNumber ?? row.meaning]);
      if (!candidates.has(key)) candidates.set(key, new Map());
      const senses = candidates.get(key);
      if (!senses.has(identity) || score > senses.get(identity).score) {
        senses.set(identity, {key, score, word: [row.japanese, row.hiragana, row.meaning, meaning]});
      }
    }
  }
  const groups = new Map();
  const starterSenseKeys = [];
  const singleLetterSenses = {};
  for (const [key, senses] of candidates) {
    const starter = starterByKey.get(key) || [];
    const selected = [];
    for (const candidate of [...senses.values()].sort((a, b) => b.score - a.score)) {
      if (starter.length + selected.length >= 4) break;
      const [japanese, hiragana, en, es] = candidate.word;
      if ([...starter, ...selected.map(item => item.word)].some(word =>
        word[0] === japanese && word[1] === hiragana && (word[2] === en || word[3] === es))) continue;
      selected.push(candidate);
    }
    if (!selected.length) continue;
    if (starter.length && key.length === 1) {
      singleLetterSenses[key] = selected.map(item => item.word);
      continue;
    }
    const letter = key[0];
    if (!groups.has(letter)) groups.set(letter, {primary: [], senses: {}});
    const group = groups.get(letter);
    if (!starter.length) group.primary.push(selected.shift());
    if (selected.length) {
      group.senses[key] = selected.map(item => item.word);
      if (starter.length) starterSenseKeys.push(key);
    }
  }
  const extra = {};
  await mkdir(new URL('decks/word-entry-extra/', root), {recursive: true});
  for (const [letter, group] of [...groups].sort(([a], [b]) => a.localeCompare(b))) {
    const words = group.primary.sort((a, b) => b.score - a.score || a.key.localeCompare(b.key)).map(entry => entry.word);
    const file = `word-entry-extra/${letter}.json`;
    await writeFile(new URL(`decks/${file}`, root), JSON.stringify({format: 1, words, senses: group.senses}) + '\n');
    extra[letter] = file;
  }
  return {extra, starterSenseKeys: starterSenseKeys.sort(), singleLetterSenses};
}
