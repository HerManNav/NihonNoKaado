const test = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {gunzipSync} = require('node:zlib');
const {createService} = require('../example-suggestions.js');
const {normalizeWordMeanings, romajiToHiragana} = require('../deck-core.js');

const read = file => JSON.parse(readFileSync(join(__dirname, '../decks', file), 'utf8'));
const loadSpanishPart = part => JSON.parse(gunzipSync(readFileSync(join(__dirname, '../decks', part.file))));
const manifest = read('example-suggestions.json');
const context = (japanese, meaning) => ({japanese, meaning, hiragana: romajiToHiragana(japanese), language: 'es'});
const service = createService({loadCorpus: () => manifest, loadPart: part => read(part.file), loadSpanishPart, normalizeWordMeanings});

test('every English affix example has the same Japanese source in Spanish', () => {
  const parts = new Map();
  const overlays = new Map();
  const getRow = (part, record) => {
    if (!parts.has(part)) parts.set(part, read(manifest.parts[part].file));
    return parts.get(part).records[record];
  };
  const identity = example => JSON.stringify([example.romaji, example.hiragana]);
  assert.deepEqual(Object.keys(manifest.spanishAffixRoutes), Object.keys(manifest.affixRoutes));
  for (const [key, routes] of Object.entries(manifest.spanishAffixRoutes)) {
    const english = manifest.affixRoutes[key];
    assert.deepEqual(routes.map(route => route.japanese), english.map(route => route.japanese));
    for (const [index, route] of routes.entries()) {
      const count = route.examples.length + (route.additional?.length || 0);
      assert.ok(count >= 1 && count <= 4, route.japanese);
      const localized = new Set((route.additional || []).map(identity));
      for (const [part, record, start, span, overlay] of route.examples) {
        const row = getRow(part, record);
        assert.equal(row.language, overlay ? 'en' : 'es');
        if (overlay) {
          if (!overlays.has(part)) overlays.set(part, new Map(loadSpanishPart(manifest.parts[part].spanish).rows
            .map(([index, , translation, glosses]) => [index, [translation, glosses]])));
          const [translation, glosses] = overlays.get(part).get(record);
          assert.ok(translation.trim());
          assert.equal(glosses.length, row.example.wordMeanings.length);
        }
        assert.ok(start >= 0 && span > 0 && start + span <= row.example.wordMeanings.length);
        localized.add(identity(row.example));
      }
      for (const example of route.additional || []) {
        assert.ok(normalizeWordMeanings(example.wordMeanings, example.romaji), route.japanese);
      }
      const source = english[index];
      const originals = new Set(source.examples.map(([part, record]) => identity(getRow(part, record).example))
        .concat((source.additional || []).map(identity)));
      assert.deepEqual(localized, originals, route.japanese);
    }
  }
});

test('Spanish spelling correction and save-time analysis preserve the obligation construction', async () => {
  const typo = context('-nareba arimasen', 'tener que');
  assert.equal(await service.suggest(typo), null);
  const [correction] = await service.alternatives(typo);
  assert.equal(correction.japanese, '-nakereba narimasen');
  assert.deepEqual(await service.alternatives({...typo, meaning: 'prohibición'}), []);

  const input = context('〜なければなりません', 'obligación');
  const example = await service.suggest(input);
  assert.match(example.romaji, /nakereba *narimasen/);
  assert.match(example.english, /tengo que/i);
  assert.ok(example.wordMeanings.some(word => word.meaning.includes('tengo que comprar')));
  const originals = await service.allSuggestions({...input, language: 'en', meaning: 'must'});
  const localized = await service.allSuggestions(input);
  assert.ok(localized.length > 1);
  assert.deepEqual(new Set(localized.map(example => example.romaji)), new Set(originals.map(example => example.romaji)));
  assert.ok(localized.some(example => example.english === 'Mañana tengo que levantarme a las seis de la mañana.'));
  const {wordMeanings, ...fields} = example;
  const analyzed = await service.analyze(fields, {japanese: input.japanese, meaning: input.meaning, language: input.language});
  assert.deepEqual(analyzed.wordMeanings, wordMeanings);
  assert.equal(await service.suggest({...input, hiragana: 'ねこ'}), null);
  assert.equal(await service.suggest({...input, meaning: 'must do'}), null);
});

test('reviewed Spanish grammar examples stay available while an overlay retries', async () => {
  let available = false;
  const service = createService({loadCorpus: () => manifest, loadPart: part => read(part.file), normalizeWordMeanings,
    loadSpanishPart: part => {
      if (!available) throw new Error('Temporary overlay failure');
      return loadSpanishPart(part);
    }});
  const input = context('-nakereba narimasen', 'tener que');
  const reviewed = await service.allSuggestions(input);
  assert.equal(reviewed.length, 1);
  assert.ok(reviewed[0].wordMeanings.some(word => word.meaning.includes('tengo que comprar')));
  available = true;
  const complete = await service.allSuggestions(input);
  assert.equal(complete.length, 4);
  assert.equal(complete[0].romaji, reviewed[0].romaji);
});

test('Spanish senses distinguish permission, prohibition, absence of obligation and homographic suffixes', async () => {
  const cases = [
    ['-te mo ii', 'permiso', /te *mo *ii/],
    ['-te wa ikenai', 'prohibición', /te *wa *ikenai/],
    ['-nakute mo ii', 'no hace falta', /nakute *mo *ii/],
    ['-yasui', 'facil de', /yasui/],
    ['-ka', 'profesión', /ka\b/],
    ['-ka', 'transformación', /ka\b/],
    ['-kai', 'piso', /(?:kai|gai)\b/],
    ['-kai', 'veces', /kai\b/],
    ['-piki', 'contador de animales', /piki\b/],
    ['go-', 'prefijo honorífico', /\bgo/],
  ];
  for (const [japanese, meaning, pattern] of cases) {
    const example = await service.suggest(context(japanese, meaning));
    assert.ok(example, japanese + ' ' + meaning);
    assert.match(example.romaji, pattern);
  }
  assert.equal(await service.suggest(context('-te mo ii', 'no se puede hacer')), null);
  assert.equal(await service.suggest(context('-te wa ikenai', 'se puede hacer')), null);
  assert.equal(await service.suggest(context('-nakute mo ii', 'tener que hacer')), null);
  assert.equal(await service.suggest(context('go-', 'cinco')), null);
});
