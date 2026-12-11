const test = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {gunzipSync} = require('node:zlib');
const {createService} = require('../example-suggestions.js');
const {romajiToHiragana, normalizeWordMeanings} = require('../deck-core.js');
const {affixKey} = require('../example-search.js');

const read = file => JSON.parse(readFileSync(join(__dirname, '../decks', file), 'utf8'));
const manifest = read('example-suggestions.json');
const context = (japanese, meaning, options = {}) => ({
  japanese, hiragana: romajiToHiragana(japanese), meaning, language: 'en', ...options,
});
const makeService = (downloads = []) => createService({
  loadCorpus: () => manifest,
  loadPart: part => {
    downloads.push(part.file);
    return read(part.file);
  },
  normalizeWordMeanings,
});

test('English form suggestions correct the mistyped obligation without guessing its meaning', async () => {
  const service = makeService();
  const typo = context('-nareba arimasen', 'must');
  assert.equal(await service.suggest(typo), null);
  const [correction] = await service.alternatives(typo);
  assert.equal(correction.japanese, '-nakereba narimasen');
  assert.deepEqual(await service.alternatives({...typo, meaning: 'must not'}), []);
  assert.deepEqual(await service.alternatives({...typo, language: 'es'}), []);

  const input = context(correction.japanese, 'have to');
  const alternatives = await service.allSuggestions(input);
  assert.ok(alternatives.length > 1);
  for (const example of alternatives) {
    assert.match(example.romaji, /nakereba *narimasen/);
    assert.ok(normalizeWordMeanings(example.wordMeanings, example.romaji));
    assert.ok(example.wordMeanings.some(word => word.meaning.includes('must do')));
  }
  assert.equal(await service.suggest({...input, meaning: 'must not do'}), null);
  assert.equal(await service.suggest({...input, hiragana: 'ねこ'}), null);
  assert.equal(await service.suggest({...input, language: 'es'}), null);
  assert.ok(await service.suggest(context('〜なければなりません', 'obligation')));
});

test('grammar and lexical affixes match their occurrence, reading direction, and selected sense', async () => {
  const exact = [
    ['-nakute wa narimasen', 'have to', /nakute *wa *narimasen/],
    ['-nakute mo ii', 'no need to', /nakute *mo *ii/],
    ['-te wa ikemasen', 'must not do', /te *wa *ikemasen/],
    ['-de mo ii desu ka', 'permission', /de *mo *ii *desu *ka/],
    ['-naide kudasai', "please don't", /naide *kudasai/],
    ['-yasui', 'easy to', /yasui/],
    ['-naosu', 'redo', /nao(?:su|shi)/],
    ['go-', 'polite prefix', /\bgo *(?:kakunin|riyou|kyouryoku|chuumon)/],
    ['moto-', 'former', /\bmoto/],
    ['dai-', 'ordinal prefix', /dai *(?:ichi|ni|san|\d+)/],
    ['dai-', 'large', /dai *(?:kibo|seikou|hakken|kazoku|mondai|jiken)/],
    ['-kai', 'floor', /(?:kai|gai)\b/],
    ['-kai', 'times', /kai\b/],
    ['-biki', 'animal counter', /biki\b/],
    ['-pun', 'minutes', /pun\b/],
  ];
  for (const [japanese, meaning, pattern] of exact) {
    const downloads = [];
    const result = await makeService(downloads).suggest(context(japanese, meaning));
    assert.ok(result, japanese + ' ' + meaning);
    assert.match(result.romaji, pattern, japanese + ' ' + meaning);
    assert.ok(normalizeWordMeanings(result.wordMeanings, result.romaji), japanese);
    assert.ok(downloads.length <= 4, japanese);
  }
  const service = makeService();
  assert.equal(await service.suggest(context('go-', 'five')), null);
  assert.equal(await service.suggest(context('-ka', 'question particle')), null);
  assert.equal(await service.suggest(context('-nikui', 'ugly')), null);
  assert.equal(await service.suggest(context('-yasui', 'cheap')), null);
  for (const example of await service.allSuggestions(context('-ban', 'number')))
    assert.doesNotMatch(example.english, /go board|favou?rite/i);
  for (const example of await service.allSuggestions(context('-dai', 'vehicle counter')))
    assert.doesNotMatch(example.english, /truck bed|rear rack/i);
});

test('all English affix routes point to intact English examples and have aligned annotations', () => {
  const references = new Map();
  for (const [key, routes] of Object.entries(manifest.affixRoutes)) {
    for (const route of routes) {
      assert.equal(affixKey(route.japanese), key);
      assert.ok(route.examples.length + (route.additional?.length || 0) <= 4);
      for (const [part, record, start, count] of route.examples) {
        const refs = references.get(part) || [];
        refs.push({record, start, count, label: route.japanese});
        references.set(part, refs);
      }
      for (const example of route.additional || []) {
        assert.ok(normalizeWordMeanings(example.wordMeanings, example.romaji), route.japanese);
      }
    }
  }
  for (const [part, refs] of references) {
    const {records} = read(manifest.parts[part].file);
    for (const {record, start, count, label} of refs) {
      const {example, language} = records[record];
      assert.equal(language, 'en', label);
      assert.ok(start >= 0 && count > 0 && start + count <= example.wordMeanings.length, label);
      assert.ok(normalizeWordMeanings(example.wordMeanings, example.romaji), label);
    }
  }
  assert.ok(Object.keys(manifest.affixRoutes).length >= 100);
});

test('all bundled English and Spanish grammar choices load the selected sense in romaji and kana', async () => {
  const parts = new Map();
  const loadPart = part => {
    if (!parts.has(part.file)) parts.set(part.file, read(part.file));
    return parts.get(part.file);
  };
  const service = createService({
    loadCorpus: () => manifest, loadPart,
    loadSpanishPart: part => JSON.parse(gunzipSync(readFileSync(join(__dirname, '../decks', part.file)))),
    normalizeWordMeanings, maxCachedParts: manifest.parts.length,
  });
  for (const [language, routes] of [['en', manifest.affixRoutes], ['es', manifest.spanishAffixRoutes]]) {
    for (const senses of Object.values(routes)) {
      for (const route of senses) {
        const {japanese, meaning} = route;
        const hiragana = romajiToHiragana(japanese.replace(/\bwa\b/g, 'は')).replaceAll(' ', '');
        const queries = [japanese, hiragana.replaceAll('-', '〜')];
        if (route.bare) queries.push(japanese.replaceAll(/[- ]/g, ''));
        if (japanese === '-te iru') queries.push('-te-iru', '〜て・いる');
        const expected = new Set([
          ...route.examples.map(([part, record]) => loadPart(manifest.parts[part]).records[record].example.romaji),
          ...(route.additional || []).map(example => example.romaji),
        ]);
        for (const query of queries) {
          const label = `${language} ${query} (${meaning})`;
          const options = await service.grammarOptions({japanese: query, language});
          assert.ok(options.some(item => item.meaning === meaning && !item.correction), label);
          const results = await service.allSuggestions({japanese: query, hiragana, meaning, language});
          assert.ok(results.length > 0, label);
          for (const result of results) {
            assert.ok(expected.has(result.romaji), `${label}: ${result.romaji}`);
            assert.ok(normalizeWordMeanings(result.wordMeanings, result.romaji), label);
          }
        }
      }
    }
  }
});

test('explicit grammar corrections are offered from the word alone in both languages', async () => {
  const service = makeService();
  for (const language of ['en', 'es']) {
    for (const query of ['-nareba arimasen', '−NAREBA ARIMASEN', '〜なればありません', 'narebaarimasen',
      '-nakereba arimasen', '-nareba narimasen']) {
      const options = await service.grammarOptions({japanese: query, language});
      assert.equal(options.length, 1, query);
      assert.equal(options[0].japanese, '-nakereba narimasen');
      assert.equal(options[0].correction, true);
    }
    for (const query of ['nareba arimasen-', 'go', 'yasui', '-unattested form']) {
      assert.deepEqual(await service.grammarOptions({japanese: query, language}), [], query);
    }
  }
});

test('one-letter word entry and grammar choices use only the compact bilingual index', async () => {
  const index = read('word-entry-index.json');
  assert.equal(index.words.length, 2000);
  let loads = 0;
  const service = createService({
    loadEntryIndex: () => { loads++; return index; },
    loadCorpus: () => assert.fail('Typing must not load the sentence corpus'),
  });
  for (const language of ['en', 'es']) {
    const first = await service.entryOptions({japanese: 'e', language});
    assert.ok(first.length > 0 && first.length <= 4);
    assert.ok(first.every(item => affixKey(item.japanese).startsWith('e')));
    const [eigo] = await service.entryOptions({japanese: 'EIGO', language});
    assert.equal(eigo.japanese, 'eigo');
    assert.equal(eigo.meaning, language === 'es' ? 'inglés' : 'English');
    const options = await service.entryOptions({japanese: 'go', language});
    assert.ok(options.some(item => item.japanese === 'go-' && item.grammar && item.completion));
    const [correction] = await service.entryOptions({japanese: '-nareba arimasen', language});
    assert.equal(correction.japanese, '-nakereba narimasen');
    assert.equal(correction.correction, true);
    assert.ok((await service.entryOptions({japanese: '-n', language})).some(item => item.completion));
  }
  assert.equal(loads, 1);
});

test('standalone verb endings in both languages load the two authored examples from the index', async () => {
  const index = read('word-entry-index.json');
  const service = createService({
    loadEntryIndex: () => index,
    loadCorpus: () => manifest,
    loadPart: () => assert.fail('An authored ending should load its own examples from the manifest'),
    normalizeWordMeanings,
  });
  const forms = ['te', 'de'].flatMap(ending =>
    ['iru', 'ita', 'inai', 'inakatta', 'imasu', 'imashita', 'imasen', 'imasen deshita', 'aru', 'hoshii', 'ageru', 'kureru', 'morau', 'mo']
      .map(auxiliary => `-${ending} ${auxiliary}`));
  forms.push('-tari suru', '-ta bakari', '-da bakari');
  for (const japanese of forms) {
    const examplesByLanguage = [];
    for (const language of ['en', 'es']) {
      const choices = await service.entryOptions({japanese, language});
      const choice = choices.find(item => item.japanese === japanese && !item.correction);
      assert.ok(choice, `${language} ${japanese}`);
      const examples = await service.allSuggestions({...choice, language});
      assert.equal(examples.length, 2, `${language} ${japanese}`);
      for (const example of examples) {
        assert.ok(normalizeWordMeanings(example.wordMeanings, example.romaji), japanese);
        if (japanese.includes(' ima') || japanese.endsWith(' inakatta')) {
          assert.ok(example.romaji.endsWith(`${japanese.slice(1)}.`), japanese);
        }
      }
      examplesByLanguage.push(examples.map(({romaji, hiragana}) => [romaji, hiragana]).sort());
    }
    assert.deepEqual(examplesByLanguage[0], examplesByLanguage[1], japanese);
  }
});

test('polite invitations, inquiries, offers and requests stay distinct in both languages', async () => {
  const index = read('word-entry-index.json');
  const service = createService({
    loadEntryIndex: () => index,
    loadCorpus: () => manifest,
    loadPart: () => assert.fail('Authored polite examples should come from the manifest'),
    normalizeWordMeanings,
  });
  const forms = [
    ['-masen ka', ['-masen-ka', '〜ませんか'], [/invitation|invitación/i, /question|pregunta/i]],
    ['-mashou', ['-mashou', '〜ましょう'], [/together|juntos/i]],
    ['-mashou ka', ['-mashouka', '〜ましょうか'], [/offer|ofrecerse/i, /ask what|preguntar/i]],
    ...['te', 'de'].flatMap(form => ['kure', 'morae', 'itadake', 'kudasai'].map(ending => {
      const japanese = `-${form} ${ending}masen ka`;
      return [japanese, [japanese, japanese.replaceAll(' ', '')], [/ask|pedir/i]];
    })),
  ];
  for (const [japanese, queries, senses] of forms) {
    const examplesByLanguage = [];
    for (const language of ['en', 'es']) {
      let examplesBySense;
      for (const query of queries) {
        const options = (await service.entryOptions({japanese: query, language}))
          .filter(choice => choice.japanese === japanese && !choice.correction);
        assert.equal(options.length, senses.length, `${language} ${query}`);
        const examples = [];
        for (const sense of senses) {
          const chosen = options.find(option => sense.test(option.meaning));
          assert.ok(chosen, `${language} ${query} ${sense}`);
          const rows = await service.allSuggestions({...chosen, language});
          assert.equal(rows.length, 2, `${language} ${query} ${sense}`);
          for (const example of rows) {
            assert.ok(example.romaji.endsWith(`${japanese.slice(1)}.`), example.romaji);
            assert.ok(normalizeWordMeanings(example.wordMeanings, example.romaji), example.romaji);
          }
          examples.push(rows.map(row => [row.romaji, row.hiragana]).sort());
        }
        if (examplesBySense) assert.deepEqual(examples, examplesBySense);
        examplesBySense = examples;
      }
      assert.equal(new Set(examplesBySense.flat().map(([sentence]) => sentence)).size, senses.length * 2);
      examplesByLanguage.push(examplesBySense);
    }
    assert.deepEqual(examplesByLanguage[0], examplesByLanguage[1], japanese);
  }
});

test('explanatory endings and possessive no have their own bilingual examples', async () => {
  const service = createService({
    loadEntryIndex: () => read('word-entry-index.json'),
    loadCorpus: () => manifest,
    loadPart: () => assert.fail('Authored explanatory examples should come from the manifest'),
    normalizeWordMeanings,
  });
  for (const prefix of ['n', 'no', 'na n', 'na no']) for (const ending of ['da', 'desu', 'desu ka']) {
    const form = `${prefix} ${ending}`;
    const japanese = `-${form}`;
    const looks = [];
    for (const language of ['en', 'es']) {
      let first;
      const inputs = [japanese, `〜${romajiToHiragana(form).replaceAll(' ', '')}`];
      if (form === 'n da') inputs.push('nda');
      for (const input of inputs) {
        const options = (await service.entryOptions({japanese: input, language}))
          .filter(choice => choice.japanese === japanese && !choice.correction);
        assert.equal(options.length, prefix === 'no' ? 2 : 1, `${language} ${input}`);
        const explanation = options.find(choice => /explanation|explicaci[oó]n/i.test(choice.meaning));
        assert.ok(explanation, `${language} ${input}`);
        const describe = async choice => (await service.allSuggestions({...choice, language})).map(row => {
          assert.ok(row.romaji.endsWith(`${form}.`), row.romaji);
          assert.ok(normalizeWordMeanings(row.wordMeanings, row.romaji), row.romaji);
          return [row.romaji, row.hiragana];
        }).sort();
        const explanations = await describe(explanation);
        assert.equal(explanations.length, 2);
        const possessed = options.find(choice => /belongs to|de qui[eé]n/i.test(choice.meaning));
        const ownership = possessed ? await describe(possessed) : [];
        assert.equal(ownership.length, prefix === 'no' ? 2 : 0);
        assert.equal(new Set([...explanations, ...ownership].map(([sentence]) => sentence)).size,
          explanations.length + ownership.length);
        const result = [explanations, ownership];
        if (first) assert.deepEqual(result, first);
        first = result;
      }
      looks.push(first);
    }
    assert.deepEqual(looks[0], looks[1], japanese);
  }
  for (const language of ['en', 'es']) {
    const ordinary = await service.entryOptions({japanese: 'nandesuka', language});
    assert.ok(!ordinary.some(choice => choice.japanese === '-na n desu ka' && choice.grammar));
  }
});

test('oku endings distinguish preparation from leaving something in a state in both languages', async () => {
  const service = createService({
    loadEntryIndex: () => read('word-entry-index.json'),
    loadCorpus: () => manifest,
    loadPart: () => assert.fail('Authored oku examples should come from the manifest'),
    normalizeWordMeanings,
  });
  for (const ending of ['oku', 'oita', 'okimasu', 'okimashita', 'oite kudasai']) for (const form of ['te', 'de']) {
    const suffix = `${form} ${ending}`;
    const japanese = `-${suffix}`;
    const byLanguage = [];
    for (const language of ['en', 'es']) {
      let first;
      for (const input of [japanese, suffix.replaceAll(' ', ''), `〜${romajiToHiragana(suffix).replaceAll(' ', '')}`]) {
        const options = (await service.entryOptions({japanese: input, language}))
          .filter(choice => choice.japanese === japanese && !choice.correction);
        assert.equal(options.length, ending === 'oku' ? 2 : 1, `${language} ${input}`);
        if (ending === 'oku') {
          assert.ok(options.some(choice => /advance|de antemano/i.test(choice.meaning)));
          assert.ok(options.some(choice => /state|estado/i.test(choice.meaning)));
        }
        const groups = await Promise.all(options.map(async choice => {
          const rows = await service.allSuggestions({...choice, language});
          assert.equal(rows.length, 2, JSON.stringify(choice));
          return rows.map(row => {
            assert.ok(row.romaji.endsWith(`${suffix}.`), row.romaji);
            assert.ok(normalizeWordMeanings(row.wordMeanings, row.romaji), row.romaji);
            return [row.romaji, row.hiragana];
          }).sort();
        }));
        const grouped = groups.sort((a, b) => a[0][0].localeCompare(b[0][0]));
        if (first) assert.deepEqual(grouped, first);
        first = grouped;
      }
      byLanguage.push(first);
    }
    assert.deepEqual(byLanguage[0], byLanguage[1], japanese);
  }
});

test('reason, purpose and beneficiary suffixes have aligned examples without hiding ordinary words', async () => {
  const service = createService({
    loadEntryIndex: () => read('word-entry-index.json'),
    loadEntryLetter: file => read(file),
    loadCorpus: () => manifest,
    loadPart: () => assert.fail('Authored reason examples should come from the manifest'),
    normalizeWordMeanings,
  });
  const routes = ['node', 'na node', 'kara', 'da kara', 'masu node', 'masen node', 'desu node',
    'masu kara', 'masen kara', 'desu kara', 'tame ni', 'no tame ni'];
  const explicitOnly = ['na node', 'kara', 'da kara', 'masu kara', 'desu kara'];
  for (const suffix of routes) {
    const japanese = `-${suffix}`;
    const displayed = suffix.replace(/node$/, 'no de');
    let first;
    for (const language of ['en', 'es']) {
      const inputs = [japanese, `〜${romajiToHiragana(suffix).replaceAll(' ', '')}`];
      if (!explicitOnly.includes(suffix)) inputs.push(suffix.replaceAll(' ', ''));
      for (const input of inputs) {
        const options = (await service.entryOptions({japanese: input, language}))
          .filter(choice => choice.japanese === japanese && choice.grammar);
        const twoSenses = suffix.endsWith('tame ni');
        assert.equal(options.length, twoSenses ? 2 : 1, `${language} ${input}`);
        if (twoSenses) {
          assert.ok(options.some(choice => /cause|causa/i.test(choice.meaning)));
          assert.ok(options.some(choice => /purpose|finalidad/i.test(choice.meaning)));
        }
        const groups = await Promise.all(options.map(async choice => {
          const rows = await service.allSuggestions({...choice, language});
          assert.equal(rows.length, 2, JSON.stringify(choice));
          return rows.map(row => {
            assert.ok(row.romaji.includes(`${displayed},`), row.romaji);
            assert.ok(normalizeWordMeanings(row.wordMeanings, row.romaji), row.romaji);
            return [row.romaji, row.hiragana];
          }).sort();
        }));
        const signatures = groups.sort((a, b) => a[0][0].localeCompare(b[0][0]));
        if (first) assert.deepEqual(signatures, first);
        first = signatures;
      }
    }
  }
  for (const language of ['en', 'es']) {
    for (const [japanese, grammar, meaning] of [
      ['masukara', '-masu kara', language === 'en' ? /^mascara$/i : /^máscara de pestañas/],
      ['kara', '-kara', language === 'en' ? /^from / : /^desde /],
      ['nanode', '-na node', language === 'en' ? /therefore/i : /por lo tanto/i],
    ]) {
      const options = await service.entryOptions({japanese, language});
      assert.ok(options.some(choice => choice.japanese === japanese && meaning.test(choice.meaning)));
      assert.ok(!options.some(choice => choice.japanese === grammar && choice.grammar));
    }
  }
});

test('conditional and ease suffixes complete the same Japanese examples in both languages', async () => {
  const service = createService({
    loadEntryIndex: () => read('word-entry-index.json'),
    loadEntryLetter: file => read(file),
    loadCorpus: () => manifest,
    loadPart: () => assert.fail('Authored conditional examples should come from the manifest'),
    normalizeWordMeanings,
  });
  const suffixes = ['to', 'da to', 'nai to', 'ba', 'eba', 'reba', 'kereba', 'nakereba',
    'nara', 'no nara', 'n nara', 'nara ba', 'de areba', 'dattara', 'nakattara', 'dara',
    'yasuku naru', 'yasuku suru', 'nikuku naru', 'nikuku suru'];
  for (const suffix of suffixes) {
    const japanese = `-${suffix}`;
    let first;
    for (const language of ['en', 'es']) {
      for (const input of [japanese, `〜${romajiToHiragana(suffix).replaceAll(' ', '')}`]) {
        const options = (await service.entryOptions({japanese: input, language}))
          .filter(choice => choice.japanese === japanese && choice.grammar);
        assert.equal(options.length, suffix === 'to' ? 2 : 1, `${language} ${input}`);
        const groups = await Promise.all(options.map(async choice => {
          const rows = await service.allSuggestions({...choice, language});
          assert.equal(rows.length, 2, JSON.stringify(choice));
          return rows.map(row => {
            assert.match(row.romaji, new RegExp(`${suffix}[,.]`));
            assert.ok(normalizeWordMeanings(row.wordMeanings, row.romaji), row.romaji);
            return [row.romaji, row.hiragana];
          }).sort();
        }));
        const signatures = groups.sort((a, b) => a[0][0].localeCompare(b[0][0]));
        if (first) assert.deepEqual(signatures, first);
        first = signatures;
      }
    }
  }
  for (const language of ['en', 'es']) {
    for (const japanese of ['to', 'nara']) {
      const options = await service.entryOptions({japanese, language});
      assert.ok(options.some(choice => choice.japanese === japanese && !choice.grammar));
      assert.ok(!options.some(choice => choice.japanese === `-${japanese}` && choice.grammar));
    }
  }
});

test('all eigo examples have the same Japanese sentences in Spanish and English with the correct language particle', async () => {
  const service = makeService();
  const english = await service.allSuggestions(context('eigo', 'English'));
  const spanish = await service.allSuggestions(context('eigo', 'inglés', {language: 'es'}));
  assert.equal(english.length, 5);
  assert.deepEqual(new Set(english.map(example => example.romaji)), new Set(spanish.map(example => example.romaji)));
  assert.equal(english.find(example => example.romaji.startsWith('eigo de')).wordMeanings[1].meaning, 'in (marks the language used)');
  assert.equal(spanish.find(example => example.romaji.startsWith('eigo de')).english, 'Habla en inglés, por favor.');
  assert.equal(spanish.find(example => example.romaji.startsWith('eigo de')).wordMeanings[1].senseNumber, 2);
});

test('nominalizer examples distinguish ability, choice, consequence, and an existing arrangement', async () => {
  const service = createService({
    loadEntryIndex: () => read('word-entry-index.json'), loadEntryLetter: file => read(file),
    loadCorpus: () => manifest, loadPart: () => assert.fail('Authored examples should come from the manifest'),
    normalizeWordMeanings,
  });
  const cases = [
    ['no ka', /embedded question/, /pregunta directa o indirecta/],
    ['no darou', /make a guess/, /hacer una suposición/],
    ['koto', /turn a verb clause into a noun phrase/, /oración verbal en un grupo nominal/],
    ['koto ga dekiru', /be able to/, /poder hacer algo/],
    ['koto ni suru', /decide to do/, /decidir hacer algo/],
    ['koto ni naru', /happen as a result/, /algo va a ocurrir/],
    ['koto ni natteiru', /existing rule or arrangement/, /norma o un acuerdo ya establecido/],
  ];
  for (const [suffix, en, es] of cases) {
    let japaneseSentences;
    for (const [language, meaning] of [['en', en], ['es', es]]) {
      const input = language === 'en' ? `-${suffix}` : `〜${romajiToHiragana(suffix).replaceAll(' ', '')}`;
      const choices = await service.entryOptions({japanese: input, language});
      const choice = choices.find(item => item.grammar && item.japanese === `-${suffix}`);
      assert.match(choice?.meaning, meaning, input);
      const examples = await service.allSuggestions({...choice, language});
      assert.equal(examples.length, 2, input);
      const readings = examples.map(example => [example.romaji, example.hiragana]).sort();
      if (japaneseSentences) assert.deepEqual(readings, japaneseSentences, input);
      japaneseSentences = readings;
    }
  }
  for (const language of ['en', 'es']) {
    const choices = await service.entryOptions({japanese: 'koto', language});
    assert.ok(choices.some(item => item.japanese === 'koto' && !item.grammar));
    assert.ok(!choices.some(item => item.japanese === '-koto' && item.grammar));
  }
});

test('you construction suggestions keep purpose and manner examples separate in both languages', async () => {
  const service = createService({
    loadEntryIndex: () => read('word-entry-index.json'), loadEntryLetter: file => read(file),
    loadCorpus: () => manifest, loadPart: () => assert.fail('Authored examples should come from the manifest'),
    normalizeWordMeanings,
  });
  for (const [language, input, purpose, manner] of [
    ['en', '-you ni', /result is possible/, /like an example/],
    ['es', '〜ように', /evitar un resultado/, /como en el ejemplo/],
  ]) {
    const choices = (await service.entryOptions({japanese: input, language})).filter(item => item.japanese === '-you ni');
    assert.equal(choices.length, 2);
    for (const [sense, expected] of [[purpose, /^wasurenai/], [manner, /^tori no/]]) {
      const choice = choices.find(item => sense.test(item.meaning));
      assert.ok(choice, sense);
      const examples = await service.allSuggestions({...choice, language});
      assert.equal(examples.length, 2);
      assert.ok(examples.some(example => expected.test(example.romaji)));
    }
  }
});

test('shimau endings distinguish completion and unintended results including in spoken forms', async () => {
  const service = createService({
    loadEntryIndex: () => read('word-entry-index.json'), loadEntryLetter: file => read(file),
    loadCorpus: () => manifest, loadPart: () => assert.fail('Authored examples should come from the manifest'),
    normalizeWordMeanings,
  });
  for (const [language, input, completion, result] of [
    ['en', '-te shimatta', /finished doing/, /unintended/],
    ['es', '〜てしまった', /terminó de hacer/, /involuntario/],
  ]) {
    const choices = (await service.entryOptions({japanese: input, language})).filter(item => item.japanese === '-te shimatta');
    assert.equal(choices.length, 2);
    for (const [meaning, romaji] of [[completion, /souji wo shite/], [result, /meeru wo keshite/]]) {
      const choice = choices.find(item => meaning.test(item.meaning));
      assert.ok(choice, meaning);
      const examples = await service.allSuggestions({...choice, language});
      assert.equal(examples.length, meaning === completion ? 2 : 3);
      assert.ok(examples.some(example => romaji.test(example.romaji)));
    }
    const contraction = (await service.entryOptions({japanese: '〜じゃった', language})).find(item => item.japanese === '-jatta');
    assert.ok(contraction);
    const examples = await service.allSuggestions({...contraction, language});
    assert.ok(examples.some(example => example.romaji.endsWith('nonjatta.')));
  }
});

test('marked na and shi offer distinct grammatical functions without hiding ordinary readings', async () => {
  const service = createService({
    loadEntryIndex: () => read('word-entry-index.json'), loadEntryLetter: file => read(file),
    loadCorpus: () => manifest, loadPart: () => assert.fail('Authored examples should come from the manifest'),
    normalizeWordMeanings,
  });
  for (const [language, input, modifier, prohibition, stem] of [
    ['en', '-na', /link a na-adjective/, /firmly not to/, /stem of suru/],
    ['es', '〜な', /enlazar un adjetivo/, /ordenar con firmeza/, /raíz de suru/],
  ]) {
    const choices = (await service.entryOptions({japanese: input, language})).filter(item => item.japanese === '-na');
    assert.equal(choices.length, 3);
    for (const [meaning, romaji] of [[modifier, /shizuka na heya/], [prohibition, /sawaru na/]]) {
      const choice = choices.find(item => meaning.test(item.meaning));
      assert.ok(choice, meaning);
      const examples = await service.allSuggestions({...choice, language});
      assert.equal(examples.length, 2);
      assert.ok(examples.some(example => romaji.test(example.romaji)));
    }
    const shi = (await service.entryOptions({japanese: '〜し', language})).filter(item => item.japanese === '-shi');
    assert.equal(shi.length, 2);
    const choice = shi.find(item => stem.test(item.meaning));
    assert.ok(choice, stem);
    assert.ok((await service.allSuggestions({...choice, language})).some(example => example.romaji.includes('sanka shi,')));
    for (const japanese of ['na', 'shi']) {
      const ordinary = await service.entryOptions({japanese, language});
      assert.ok(ordinary.some(item => item.japanese === japanese && !item.grammar));
      assert.ok(!ordinary.some(item => item.japanese === `-${japanese}` && item.grammar));
    }
  }
});

test('modal routes support kana and romaji and keep each sentence’s word notes in both languages', async () => {
  let downloaded = 0;
  const service = createService({
    loadEntryIndex: () => read('word-entry-index.json'), loadEntryLetter: file => read(file),
    loadCorpus: () => manifest,
    loadPart: part => { downloaded++; return read(part.file); },
    loadSpanishPart: part => JSON.parse(gunzipSync(readFileSync(join(__dirname, '../decks', part.file)))),
    normalizeWordMeanings,
  });
  const cases = [
    ['-to wa kagiranai', '〜とはかぎらない', /not necessarily true/, /no es necesariamente así/],
    ['-hazu ga nai', '〜はずがない', /expectation based on what one knows/, /expectativa basada en lo que se sabe/],
    ['-hazu wa nai', '〜はずはない', /sets the expectation as the topic/, /marca como tema la expectativa/],
    ['-wake ga nai', '〜わけがない', /possibility under discussion/, /posibilidad de la que se habla/],
    ['-wake nai', '〜わけない', /there is no way that/, /es imposible|no hay manera/],
    ['-wake ga arimasen', '〜わけがありません', /polite negative form/, /forma negativa cortés/],
    ['-wake de wa nai', '〜わけではない', /conclusion being denied|does not mean/, /conclusión que se niega|no quiere decir/],
    ['-wake de wa arimasen', '〜わけではありません', /polite wake de wa arimasen/, /wake de wa arimasen/],
    ['-wake ja nai', '〜わけじゃない', /informal wake ja nai/, /registro coloquial/],
    ['-yoginaku sareru', '〜よぎなくされる', /passive with yoginaku/, /pasiva con yoginaku/],
    ['-yoginaku sareta', '〜よぎなくされた', /past form of yoginaku/, /pasado de yoginaku/],
    ['-yoginaku sareteiru', '〜よぎなくされている', /continuing form of yoginaku/, /forma continuada de yoginaku/],
    ['-zaru wo enaku natta', '〜ざるをえなくなった', /circumstances made it necessary/, /las circunstancias obligaron/],
  ];
  for (const [japanese, kana, en, es] of cases) {
    const before = downloaded;
    const enChoice = (await service.entryOptions({japanese, language: 'en'})).find(choice => choice.japanese === japanese);
    const esChoice = (await service.entryOptions({japanese: kana, language: 'es'})).find(choice => choice.japanese === japanese);
    assert.ok(enChoice?.grammar && esChoice?.grammar, japanese);
    assert.equal(downloaded, before, japanese);
    const english = await service.allSuggestions({...enChoice, language: 'en'});
    const spanish = await service.allSuggestions({...esChoice, language: 'es'});
    assert.ok(english.length && english.length <= 4, japanese);
    const readings = examples => examples.map(example => [example.romaji, example.hiragana]).sort();
    assert.deepEqual(readings(english), readings(spanish), japanese);
    assert.ok(english.every(example => example.wordMeanings.some(word => en.test(word.meaning))), japanese);
    assert.ok(spanish.every(example => example.wordMeanings.some(word => es.test(word.meaning))), japanese);
  }
});
