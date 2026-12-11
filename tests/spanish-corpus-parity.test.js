const test = require('node:test');
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {gunzipSync} = require('node:zlib');
const {createService} = require('../example-suggestions.js');
const {normalizeWordMeanings, romajiToHiragana} = require('../deck-core.js');
const {findWordMeanings} = require('../word-form-lookup.js');

const root = join(__dirname, '../decks');
const read = file => readFileSync(join(root, file));
const manifest = JSON.parse(read('example-suggestions.json'));
const loadPart = part => JSON.parse(read(part.file));
const loadSpanishPart = part => JSON.parse(gunzipSync(read(part.file)));

test('Spanish overlays verify their Japanese source and every localized annotation position', () => {
  let localized = 0;
  let covered = 0;
  let english = 0;
  let bytes = 0;
  assert.ok(manifest.spanish);
  for (const part of manifest.parts) {
    const {records} = loadPart(part);
    const original = records.filter(record => record.language === 'en');
    english += original.length;
    if (!part.spanish) continue;
    const compressed = read(part.spanish.file);
    bytes += compressed.length;
    assert.equal(compressed.length, part.spanish.bytes);
    assert.equal(createHash('sha256').update(compressed).digest('hex'), part.spanish.sha256);
    const overlay = loadSpanishPart(part.spanish);
    assert.equal(overlay.baseSha256, part.sha256);
    assert.equal(overlay.rows.length, part.spanish.rows);
    const indices = new Set();
    for (const [index, meaning, sentence, glosses, synonyms, agreement] of overlay.rows) {
      assert.equal(indices.has(index), false);
      indices.add(index);
      const source = records[index];
      assert.equal(source.language, 'en');
      assert.ok(meaning.trim() && sentence.trim());
      assert.ok(Array.isArray(synonyms));
      assert.equal(typeof agreement, 'boolean');
      assert.equal(glosses.length, source.example.wordMeanings.length);
      const translated = source.example.wordMeanings.map((word, i) => ({...word, meaning: glosses[i]}));
      assert.ok(normalizeWordMeanings(translated, source.example.romaji), source.sourceExampleId);
    }
    localized += indices.size;
    const reviewed = new Map(records.filter(row => row.language === 'es' && row.reviewed)
      .map(row => [JSON.stringify([row.japanese, row.example.romaji, row.example.hiragana]), row]));
    covered += records.filter((row, i) => {
      if (row.language !== 'en') return false;
      if (indices.has(i)) return true;
      const pair = reviewed.get(JSON.stringify([row.japanese, row.example.romaji, row.example.hiragana]));
      return pair && (!pair.sourceExampleId || pair.sourceExampleId === row.sourceExampleId);
    }).length;
  }
  assert.equal(bytes, manifest.spanish.compressedBytes);
  assert.equal(localized, manifest.spanish.records);
  assert.equal(manifest.spanish.missing, 0);
  assert.equal(covered, english);
});

test('the same service loads Spanish text on request and keeps English searches independent', async () => {
  let spanishLoads = 0;
  const service = createService({
    loadCorpus: () => manifest, loadPart,
    loadSpanishPart: part => { spanishLoads++; return loadSpanishPart(part); },
    normalizeWordMeanings,
  });
  const english = await service.allSuggestions({japanese: 'eigo', hiragana: 'えいご', meaning: 'English'});
  assert.equal(spanishLoads, 0);
  const spanish = await service.allSuggestions({japanese: 'eigo', hiragana: 'えいご', meaning: 'ingles', language: 'es'});
  assert.ok(spanishLoads > 0);
  assert.deepEqual(new Set(english.map(example => example.romaji)), new Set(spanish.map(example => example.romaji)));
  const speakEnglish = spanish.find(example => example.romaji === 'eigo de hanashite kudasai.');
  assert.equal(speakEnglish.english, 'Habla en inglés, por favor.');
  assert.equal(speakEnglish.wordMeanings.find(word => word.romaji === 'de').meaning, 'en (indica el idioma que se usa)');
  const later = await service.allSuggestions({japanese: 'kashiramoji', hiragana: romajiToHiragana('kashiramoji'),
    meaning: 'primera letra; letra inicial; inicial; mayúscula', language: 'es'});
  assert.ok(later.length, 'Spanish search finds localized examples outside the starter deck');
  assert.ok(later.some(example => example.romaji.includes('kashiramoji')));
});

test('reviewed Spanish suggestions keep the correct meaning for common homographs', async () => {
  const service = createService({loadCorpus: () => manifest, loadPart, loadSpanishPart, normalizeWordMeanings});
  for (const [japanese, meaning, romaji, sentence, term, gloss] of [
    ['aogu', 'abanicar', 'uchiwa de kao wo aogu.', 'Me abanico la cara con un abanico de papel.', 'uchiwa', 'abanico plano y rígido'],
    ['bane', 'resorte', 'bane ga nobiteshimatta.', 'El resorte se ha dado de sí.', 'bane', 'resorte, muelle'],
    ['booru', 'bol', 'booru de tamago wo mazeru.', 'Mezclar los huevos en un bol.', 'tamago', 'huevo'],
    ['kasaihouchiki', 'alarma de incendios', 'kasaihouchiki ga natta.', 'Sonó la alarma de incendios.',
      'natta', 'sonó (pasado de naru, sonar)'],
  ]) {
    const examples = await service.allSuggestions({japanese, hiragana: romajiToHiragana(japanese), meaning, language: 'es'});
    const example = examples.find(item => item.romaji === romaji);
    assert.ok(example, romaji);
    assert.equal(example.english, sentence);
    assert.equal(example.wordMeanings.find(word => word.romaji === term).meaning, gloss);
  }
});

test('starter and suggested examples distinguish train departures from firing', async () => {
  const service = createService({loadCorpus: () => manifest, loadPart, loadSpanishPart, normalizeWordMeanings});
  for (const [language, file, meaning, departure, firing] of [
    ['en', 'english/most-common-2000.json', 'platform', /^departure/, /fire/],
    ['es', 'spanish/most-common-2000-es.json', 'andén', /^salida/, /disparar/],
  ]) {
    const starter = JSON.parse(read(file)).cards;
    for (const name of ['ban', 'hoomu']) {
      const {wordMeanings} = starter.find(card => card.japanese === name).examples[0];
      const note = wordMeanings.find(word => word.romaji === 'hassha');
      assert.equal(note.entryId, '03694_hassha');
      assert.match(note.meaning, departure);
    }
    const firingNote = starter.find(card => card.japanese === 'hassha').examples[0]
      .wordMeanings.find(word => word.romaji === 'hassha');
    assert.equal(firingNote.entryId, '03695_hassha');
    assert.match(firingNote.meaning, firing);
    const platformExamples = await service.allSuggestions({japanese: 'hoomu', meaning, language});
    const sentence = platformExamples.find(example => example.romaji === '3 ban hoomu kara hassha shimasu.');
    assert.match(sentence?.wordMeanings.find(word => word.romaji === 'hassha').meaning, departure);
  }
});

test('tearai uses separate contextual notes for washing hands and washing clothes by hand', async () => {
  const service = createService({loadCorpus: () => manifest, loadPart, loadSpanishPart, normalizeWordMeanings});
  for (const [language, meaning, hands, clothes] of [
    ['en', 'handwashing', "washing one's hands", 'washing by hand'],
    ['es', 'lavado de manos', 'lavado de manos, lavarse las manos', 'lavado a mano'],
  ]) {
    const examples = await service.allSuggestions({japanese: 'tearai', hiragana: 'てあらい', meaning, language});
    const handwashing = examples.find(row => row.romaji === 'shokuji no mae ni tearai wo shimashou.');
    const laundry = examples.find(row => row.romaji === 'kono seetaa wa tearai shite kudasai.');
    assert.equal(handwashing?.wordMeanings.find(word => word.romaji === 'tearai').meaning, hands);
    assert.equal(laundry?.wordMeanings.find(word => word.romaji === 'tearai').meaning, clothes);
  }
});

test('shitaji uses the right Spanish notes for prior knowledge, paint and makeup', async () => {
  const service = createService({loadCorpus: () => manifest, loadPart, loadSpanishPart, normalizeWordMeanings});
  const examples = meaning => service.allSuggestions({japanese: 'shitaji', meaning, language: 'es'});
  const priorKnowledge = await examples('base, fundamentos, preparación previa');
  const primer = await examples('imprimación, prebase');
  for (const [rows, romaji, gloss] of [
    [priorKnowledge, 'eigo no shitaji ga aru.', 'base, conocimientos previos'],
    [primer, 'kabe ni shitaji wo nuru.', 'capa de base, imprimación'],
    [primer, 'keshou no shitaji wo shikkari nuru to shiagari ga chigau.', 'prebase de maquillaje'],
  ]) {
    const example = rows.find(row => row.romaji === romaji);
    assert.equal(example?.wordMeanings.find(word => word.romaji === 'shitaji').meaning, gloss);
  }
});

test('European Union examples keep the abbreviation sense in both languages', async () => {
  const service = createService({loadCorpus: () => manifest, loadPart, loadSpanishPart, normalizeWordMeanings});
  const starter = require('../decks/spanish/most-common-2000-es.json').cards.find(card => card.japanese === 'kamei');
  const original = starter.examples.find(example => example.romaji === 'atarashii kuni ga EU ni kamei shita.');
  assert.equal(original.wordMeanings.find(word => word.romaji === 'EU').meaning, 'Unión Europea (UE)');
  for (const [language, meaning, note] of [
    ['en', 'EU, European Union', 'European Union (EU)'],
    ['es', 'Unión Europea, UE', 'Unión Europea (UE)'],
  ]) {
    const examples = await service.allSuggestions({japanese: 'iiyuu', meaning, language});
    assert.ok(examples.length >= 3);
    for (const example of examples) {
      assert.deepEqual(example.wordMeanings.find(word => word.romaji === 'EU'),
        {romaji: 'EU', meaning: note, entryId: '08854_iiyuu', senseNumber: 1});
    }
  }
});

test('Spanish suggestions localize the noun sense of a batter, application and seal show', async () => {
  const service = createService({loadCorpus: () => manifest, loadPart, loadSpanishPart, normalizeWordMeanings});
  for (const [japanese, meaning, romaji, token, gloss, translation] of [
    ['dasha', 'bateador', 'daida no dasha ga guraundo ni mukatta.', 'dasha', 'bateador',
      'El bateador emergente salió al terreno de juego.'],
    ['moushikomi', 'solicitud, inscripción, petición', 'moushikomi houhou wo oshiete kudasai.', 'moushikomi',
      'solicitud, inscripción', 'Dígame, por favor, cómo puedo inscribirme.'],
    ['azarashi', 'foca', 'suizokukan de azarashi no shoo wo mita.', 'shoo', 'espectáculo, función',
      'Vi un espectáculo de focas en el acuario.'],
  ]) {
    const examples = await service.allSuggestions({japanese, meaning, language: 'es'});
    const example = examples.find(row => row.romaji === romaji);
    assert.equal(example?.english, translation);
    assert.equal(example.wordMeanings.find(word => word.romaji === token).meaning, gloss);
  }
});

test('corpus notes distinguish invitations, deferential requests and genuine negative questions', async () => {
  const service = createService({loadCorpus: () => manifest, loadPart, loadSpanishPart, normalizeWordMeanings});
  for (const [japanese, romaji, token, en, es, englishNote, spanishNote] of [
    ['aisusukeeto', 'aisusukeeto ni ikimasen ka.', 'ka', 'ice skating', 'patinaje sobre hielo',
      'question particle completing a polite invitation', 'partícula interrogativa que completa una invitación cortés'],
    ['moshimoshi', 'moshimoshi, michi wo oshiete itadakemasen ka.', 'ka',
      'excuse me (to get attention)', 'disculpe (para llamar la atención)',
      'question particle completing a polite request', 'partícula interrogativa que completa una petición cortés'],
    ['togaru', 'saikin chotto togatte imasen ka.', 'ka', 'to become tense; to be on edge', 'ponerse tenso, estar susceptible',
      'question marker', 'partícula interrogativa'],
  ]) {
    for (const [language, meaning, note] of [['en', en, englishNote], ['es', es, spanishNote]]) {
      const examples = await service.allSuggestions({japanese, meaning, language});
      const example = examples.find(row => row.romaji === romaji);
      assert.equal(example?.wordMeanings.find(word => word.romaji === token)?.meaning, note, `${language} ${romaji}`);
    }
  }
});

test('Spanish suggestions distinguish physical signs, spotlights and the musical sense of groove', async () => {
  const service = createService({loadCorpus: () => manifest, loadPart, loadSpanishPart, normalizeWordMeanings});
  for (const [japanese, sense, romaji, word, gloss, sentence] of [
    ['eigyouchuu', 'abierto al público, en servicio', '" eigyouchuu" no kanban ga deteiru.', 'kanban',
      'letrero, cartel', 'Está puesto el cartel de «Abierto».'],
    ['supotto', 'foco, reflector', 'supotto wo ateru.', 'supotto', 'foco, reflector', 'Iluminar con un foco.'],
    ['guruubu', 'groove, sensación rítmica (música)', 'beesu to doramu ga umidasu guruubu ga kokochiyoi.', 'guruubu',
      'groove, sensación rítmica (música)', 'Da gusto escuchar el ritmo que crean el bajo y la batería.'],
  ]) {
    const examples = await service.allSuggestions({japanese, meaning: sense, language: 'es'});
    const example = examples.find(row => row.romaji === romaji);
    assert.equal(example?.english, sentence);
    assert.equal(example.wordMeanings.find(item => item.romaji === word).meaning, gloss);
  }
});

test('the objection question splits the topic particle and the negative verb in both languages', async () => {
  const service = createService({loadCorpus: () => manifest, loadPart, loadSpanishPart, normalizeWordMeanings});
  for (const [language, meaning, note] of [
    ['en', 'to voice an objection; to raise a protest; to object', /^is there anyone/],
    ['es', 'presentar una objeción, protestar', /^¿hay alguien/],
  ]) {
    const examples = await service.allSuggestions({japanese: 'igiwotonaeru', meaning, language});
    const row = examples.find(example => example.romaji === 'igiwotonaeru hito wa imasen ka.');
    assert.ok(row, language);
    assert.equal(row.hiragana, 'いぎをとなえるひとはいませんか。');
    assert.deepEqual(row.wordMeanings.map(word => word.romaji), ['igiwotonaeru', 'hito', 'wa', 'imasen', 'ka']);
    assert.equal(row.wordMeanings[2].entryId, '00079_ha');
    assert.equal(row.wordMeanings[3].entryId, '00495_iru');
    assert.equal(row.wordMeanings[3].senseNumber, 1);
    assert.match(row.wordMeanings[3].meaning, note);
    assert.ok(!examples.some(example => example.romaji.includes('haimasen')));
  }
});

test('Spanish suggestions localize theatre, instruments and the football net by sense', async () => {
  const service = createService({loadCorpus: () => manifest, loadPart, loadSpanishPart, normalizeWordMeanings});
  for (const [japanese, sense, romaji, token, note, sentence] of [
    ['geki', 'obra de teatro, drama', 'gakkou no bunkasai de geki wo enjita.', 'geki',
      'obra de teatro', 'Representamos una obra en el festival escolar.'],
    ['hiku', 'tocar (un instrumento de cuerda o teclado)', 'piano wo hiku.', 'hiku',
      'tocar (un instrumento)', 'Tocar el piano.'],
    ['biora', 'viola (instrumento musical)', 'biora wo hiku.', 'hiku',
      'tocar (un instrumento)', 'Tocar la viola.'],
    ['biora', 'viola (instrumento musical)', 'kanojo wa biora wo naratteiru.', 'biora',
      'viola (instrumento musical)', 'Está aprendiendo a tocar la viola.'],
    ['biora', 'viola (instrumento musical)', 'biora wa baiorin yori ookii.', 'biora',
      'viola (instrumento musical)', 'La viola es más grande que el violín.'],
    ['gooru', 'gol, portería o arco (deportes)', 'kiipaa no migi wo neratte gooru ni kerikondara, migotoni haitta.', 'gooru',
      'portería, arco', 'Apunté a la derecha del portero y el balón entró limpiamente en la portería.'],
  ]) {
    const examples = await service.allSuggestions({japanese, meaning: sense, language: 'es'});
    const row = examples.find(example => example.romaji === romaji);
    assert.equal(row?.english, sentence);
    assert.equal(row.wordMeanings.find(word => word.romaji === token)?.meaning, note);
  }
});

test('corpus notes distinguish auxiliary oku, the numeric unit, and the split word podcast', () => {
  const expected = new Map([
    ['11097_kankonsousai_ex1', [
      ['oku', '01092_oku', 2, /auxiliary oku/, /auxiliar oku/],
      ['to', '00512_to', 4, /^if or when/, /^si o cuando/],
    ]],
    ['17935_oku_ex1', [['oku', '17935_oku', 1, /one hundred million/, /cien millones/i]]],
    ['07927_kikinagasu_ex7', [
      ['poddo', undefined, undefined, /first part of .*podcast/, /primera parte de .*pódcast/],
      ['kyasuto', undefined, undefined, /second part of .*podcast/, /segunda parte de .*pódcast/],
    ]],
  ]);
  for (const part of manifest.parts) {
    const records = loadPart(part).records;
    const selected = records.flatMap((row, i) => row.language === 'en' && expected.has(row.sourceExampleId) ? [[row, i]] : []);
    if (!selected.length) continue;
    const overlays = new Map(loadSpanishPart(part.spanish).rows.map(row => [row[0], row]));
    for (const [row, i] of selected) {
      const localized = overlays.get(i)?.[3] ?? records.find(candidate =>
        candidate.language === 'es' && candidate.reviewed && candidate.japanese === row.japanese
        && candidate.example.hiragana === row.example.hiragana
        && candidate.example.romaji === row.example.romaji)?.example.wordMeanings.map(word => word.meaning);
      for (const [romaji, entryId, senseNumber, english, spanish] of expected.get(row.sourceExampleId) || []) {
        const index = row.example.wordMeanings.findIndex(word => word.romaji === romaji);
        const note = row.example.wordMeanings[index];
        assert.ok(note, romaji);
        assert.deepEqual([note.entryId, note.senseNumber], [entryId, senseNumber]);
        assert.match(note.meaning, english);
        assert.match(localized?.[index] ?? '', spanish);
      }
      expected.delete(row.sourceExampleId);
    }
    if (!expected.size) break;
  }
  assert.equal(expected.size, 0);
});

test('example translations and word notes preserve sold-out, speaker and protective equipment senses', () => {
  const expected = new Map([
    ['03012_urikireru_ex1', ['ta', undefined, /plain past ending/, /terminación del pasado/, 'Se agotaron las entradas.']],
    ['18339_shikousei_ex3', ['supiikaa', '04420_supiikaa', /^speaker$/, /^altavoz/, 'Un altavoz muy direccional emite sonido en una sola dirección.']],
    ['04420_supiikaa_ex3', ['supiikaa', '04420_supiikaa', /^speaker$/, /^ponente/]],
    ['29980_guraindaa_ex3', ['tsukeru', '00562_tsukeru', /protective equipment/, /equipo de protección/]],
    ['14422_toorinukeru_ex3', ['tsukeru', '00680_tsuku', /potential of tsuku/, /forma potencial de tsuku/]],
  ]);
  for (const part of manifest.parts) {
    const records = loadPart(part).records;
    const overlays = new Map(loadSpanishPart(part.spanish).rows.map(row => [row[0], row]));
    for (const [index, row] of records.entries()) {
      if (row.language !== 'en' || !expected.has(row.sourceExampleId)) continue;
      const [token, entryId, english, spanish, sentence] = expected.get(row.sourceExampleId);
      const j = row.example.wordMeanings.findIndex(word => word.romaji === token);
      const note = row.example.wordMeanings[j];
      assert.equal(note?.entryId, entryId, row.sourceExampleId);
      assert.match(note?.meaning ?? '', english, row.sourceExampleId);
      assert.match(overlays.get(index)?.[3]?.[j] ?? '', spanish, row.sourceExampleId);
      if (sentence) assert.equal(overlays.get(index)?.[2], sentence, row.sourceExampleId);
      expected.delete(row.sourceExampleId);
    }
    if (!expected.size) break;
  }
  assert.equal(expected.size, 0);
});

test('conditional to stays distinct from accompaniment, reported speech and manner', () => {
  const examples = new Map([
    ['11184_ichimen_ex5', [[3, 4, /^if or when/, /^si o cuando/]]],
    ['21406_koritsukan_ex3', [[4, 4, /^if or when/, /^si o cuando/], [6, 2, /^with/, /^con/i]]],
    ['12175_useru_ex5', [[8, 3, /reported speech/, /marca lo dicho, lo pensado o lo citado/]]],
    ['05842_kibikibi_ex1', [[1, undefined, /manner word/, /imita un sonido o describe una manera/]]],
  ]);
  for (const part of manifest.parts) {
    const rows = loadPart(part).records;
    const localized = new Map(loadSpanishPart(part.spanish).rows.map(row => [row[0], row]));
    for (const [index, row] of rows.entries()) {
      if (row.language !== 'en' || !examples.has(row.sourceExampleId)) continue;
      for (const [i, sense, english, spanish] of examples.get(row.sourceExampleId)) {
        const word = row.example.wordMeanings[i];
        assert.equal(word.romaji, 'to', row.sourceExampleId);
        assert.equal(word.senseNumber, sense, row.sourceExampleId);
        assert.match(word.meaning, english, row.sourceExampleId);
        assert.match(localized.get(index)?.[3]?.[i] ?? '', spanish, row.sourceExampleId);
      }
      examples.delete(row.sourceExampleId);
    }
    if (!examples.size) break;
  }
  assert.equal(examples.size, 0);
});

test('yasuku and nikuku distinguish verbal ease or difficulty from price and dislike', () => {
  const examples = new Map([
    ['27162_shinjitai_ex3', [6, 'yasuku', '18367_yasui', /verb suffix -yasui/, /sufijo verbal -yasui/]],
    ['23772_inyoufu_ex4', [11, 'nikuku', '02005_nikui', /verb suffix -nikui/, /sufijo verbal -nikui/]],
    ['16064_kataochi_ex1', [4, 'yasuku', '00464_yasui', /cheap/, /barato/i]],
  ]);
  for (const part of manifest.parts) {
    const records = loadPart(part).records;
    const wanted = records.flatMap((row, i) => row.language === 'en' && examples.has(row.sourceExampleId) ? [[row, i]] : []);
    if (!wanted.length) continue;
    const overlays = new Map(loadSpanishPart(part.spanish).rows.map(row => [row[0], row]));
    for (const [row, i] of wanted) {
      const [j, romaji, entryId, english, spanish] = examples.get(row.sourceExampleId);
      const word = row.example.wordMeanings[j];
      assert.equal(word.romaji, romaji);
      assert.equal(word.entryId, entryId);
      assert.match(word.meaning, english);
      assert.match(overlays.get(i)?.[3]?.[j] ?? '', spanish);
      examples.delete(row.sourceExampleId);
    }
    if (!examples.size) break;
  }
  assert.equal(examples.size, 0);
});

test('a complete stage or phase gloss selects the same Japanese sense in both languages', async () => {
  const service = createService({loadCorpus: () => manifest, loadPart, loadSpanishPart, normalizeWordMeanings});
  const results = new Map();
  for (const [language, progression, performance, level, phaseNote] of [
    ['en', 'stage, phase, level', 'stage, platform for performances', 'level', 'is at a stage'],
    ['es', 'etapa, fase, nivel', 'escenario, plataforma para actuaciones', 'nivel', 'está en una fase'],
  ]) {
    const examples = meaning => service.allSuggestions({japanese: 'suteeji', meaning, language});
    const phases = await examples(progression);
    const platforms = await examples(performance);
    assert.ok(phases.some(row => row.romaji === 'tsugi no suteeji ni susumu.'));
    assert.ok(platforms.some(row => row.romaji === 'suteeji ni tatsu.'));
    assert.ok(phases.find(row => row.romaji === 'byouki wa mada shoki suteejida.')
      ?.wordMeanings.find(word => word.romaji === 'suteejida')?.meaning.startsWith(phaseNote));
    for (const [rows, sense] of [[phases, 2], [platforms, 1]]) {
      assert.equal(rows.length, 3);
      assert.ok(rows.every(row => row.wordMeanings.some(word =>
        /^suteeji(?:da)?$/.test(word.romaji) && word.entryId === '11047_suteeji' && word.senseNumber === sense)));
    }
    assert.deepEqual((await examples(level)).map(row => row.romaji).sort(), phases.map(row => row.romaji).sort());
    const combined = await examples(`${progression}; ${performance}`);
    assert.ok(combined.some(row => row.romaji === 'tsugi no suteeji ni susumu.'));
    assert.ok(combined.some(row => row.romaji === 'suteeji ni tatsu.'));
    results.set(language, [phases, platforms].map(rows => rows.map(row => row.romaji).sort()));
  }
  assert.deepEqual(results.get('en'), results.get('es'));
});

test('nando annotates the temperature in degrees and nando mo as repetition', async () => {
  const service = createService({loadCorpus: () => manifest, loadPart, loadSpanishPart, normalizeWordMeanings});
  for (const [language, temperature, stage, degrees, repeated] of [
    ['en', 'air temperature', 'stage, phase, level', /^how many degrees/, /^many times/],
    ['es', 'temperatura del aire', 'etapa, fase, nivel', /^cuántos grados/, /^muchas veces/],
  ]) {
    const temperatures = await service.allSuggestions({japanese: 'kion', meaning: temperature, language});
    const today = temperatures.find(row => row.romaji === 'kyou no kion wa nando desuka.');
    const temperatureNote = today?.wordMeanings.find(word => word.romaji === 'nando');
    assert.equal(temperatureNote?.entryId, '09845_do');
    assert.match(temperatureNote.meaning, degrees);
    const stages = await service.allSuggestions({japanese: 'suteeji', meaning: stage, language});
    const attempts = stages.find(row => row.romaji.includes('nando mo chousenshita'));
    const attemptsNote = attempts?.wordMeanings.find(word => word.romaji === 'nando');
    assert.equal(attemptsNote?.entryId, '17592_nando');
    assert.match(attemptsNote.meaning, repeated);
  }
});

test('the mitai of trying an action has its own note and keeps the comparison sense available', async () => {
  const service = createService({loadCorpus: () => manifest, loadPart, loadSpanishPart, normalizeWordMeanings});
  for (const [language, writing, similarity, tryNote, comparisonNote] of [
    ['en', 'literary work', 'like, similar to, -ish', /^would like to try/, /^like, resembling/],
    ['es', 'obra literaria', 'como, similar a, parecido', /^quisiera probar/, /^como, parecido/],
  ]) {
    const books = await service.allSuggestions({japanese: 'bungakusakuhin', meaning: writing, language});
    const tryReading = books.find(row => row.romaji === 'nihon no bungakusakuhin wo yonde mitai.');
    const desire = tryReading?.wordMeanings.find(word => word.romaji === 'mitai');
    assert.equal(desire?.entryId, '00283_miru');
    assert.equal(desire.senseNumber, 3);
    assert.match(desire.meaning, tryNote);
    const comparisons = await service.allSuggestions({japanese: 'mitai', meaning: similarity, language});
    const likeAChild = comparisons.find(row => row.romaji === 'kodomo mitai da.');
    const note = likeAChild?.wordMeanings.find(word => word.romaji === 'mitai');
    assert.equal(note?.entryId, '10755_mitai');
    assert.match(note.meaning, comparisonNote);
  }
});

test('Spanish word choices and examples retain the right sense for a formal dance, a protractor and soft water', async () => {
  const service = createService({
    loadCorpus: () => manifest, loadPart, loadSpanishPart, normalizeWordMeanings,
    loadEntryIndex: () => JSON.parse(read('word-entry-index.json')),
    loadEntryLetter: file => JSON.parse(read(file)),
  });
  for (const [japanese, meaning, sentence] of [
    ['butoukai', 'baile de gala', 'Cenicienta conoció al príncipe en el baile.'],
    ['bundoki', 'transportador de ángulos', 'Medir un ángulo con un transportador.'],
    ['nansui', 'agua blanda', 'La mayor parte del agua de Japón es agua blanda.'],
  ]) {
    const options = await service.entryOptions({japanese, language: 'es'});
    const word = options.find(item => item.japanese === japanese && item.meaning.includes(meaning));
    assert.ok(word, japanese);
    const examples = await service.allSuggestions({...word, language: 'es'});
    assert.ok(examples.some(example => example.english === sentence), japanese);
  }
});

test('dismissal and a colloquial offer of a drink retain their Japanese senses in both languages', async () => {
  const service = createService({loadCorpus: () => manifest, loadPart, loadSpanishPart, normalizeWordMeanings});
  for (const [language, dismissal, dismissed, drinking, drinker] of [
    ['en', 'to dismiss', /^was dismissed from the post/, 'a drinker', /^you like to drink/],
    ['es', 'destituir', /^fue destituido/, 'aficionado a la bebida', /^te gusta beber/],
  ]) {
    const dismissals = await service.allSuggestions({japanese: 'kaininsuru', hiragana: 'かいにんする', meaning: dismissal, language});
    const dismissalExample = dismissals.find(example => example.romaji.startsWith('seiseki fushin wo riyuu ni'));
    const dismissalNote = dismissalExample?.wordMeanings.find(word => word.romaji === 'kaininsareta');
    assert.match(dismissalNote?.meaning, dismissed);
    assert.equal(dismissalNote.entryId, '25499_kaininsuru');

    const drinks = await service.allSuggestions({japanese: 'hidarikiki', hiragana: 'ひだりきき', meaning: drinking, language});
    const drinkExample = drinks.find(example => example.romaji.startsWith('hidarikikidarou?'));
    const drinkNote = drinkExample?.wordMeanings[0];
    assert.match(drinkNote?.meaning, drinker);
    assert.equal(drinkNote.senseNumber, 2);
  }
});

test('the Nobel Prize stays one token in the shared example and both starter decks', async () => {
  const service = createService({loadCorpus: () => manifest, loadPart, loadSpanishPart, normalizeWordMeanings});
  for (const [language, file, meaning, prize] of [
    ['en', 'english/most-common-2000.json', 'receiving an award', 'Nobel Prize'],
    ['es', 'spanish/most-common-2000-es.json', 'recepción de un premio', 'Premio Nobel'],
  ]) {
    const starter = JSON.parse(read(file)).cards.find(card => card.japanese === 'jushou').examples[0];
    const rows = await service.allSuggestions({japanese: 'jushou', hiragana: 'じゅしょう', meaning, language});
    const example = rows.find(row => row.romaji === 'nooberushou wo jushou shita.');
    assert.ok(example, language);
    assert.equal(example.english, starter.english);
    for (const row of [starter, example]) {
      assert.deepEqual(row.wordMeanings.map(word => word.romaji), ['nooberushou', 'wo', 'jushou', 'shita']);
      assert.equal(row.wordMeanings[0].meaning, prize);
      assert.equal(row.wordMeanings[0].entryId, '31186_nooberushou');
      assert.equal(row.wordMeanings[0].senseNumber, 1);
    }
  }
  const decorations = await service.allSuggestions({japanese: 'jushou', hiragana: 'じゅしょう',
    meaning: 'recepción de una condecoración', language: 'es'});
  assert.ok(decorations.some(row => row.english.includes('concesión de una condecoración')));
  assert.ok(decorations.every(row => !row.romaji.startsWith('nooberushou')));
});

test('Spanish suggestions repair repeated machine text and preserve baseball and everyday senses', async () => {
  const service = createService({
    loadCorpus: () => manifest, loadPart, loadSpanishPart, normalizeWordMeanings,
    loadEntryIndex: () => JSON.parse(read('word-entry-index.json')),
    loadEntryLetter: file => JSON.parse(read(file)),
  });
  const examples = (japanese, meaning) => service.allSuggestions({japanese, meaning, language: 'es'});
  const walks = await examples('shutsurui', 'embasarse');
  const walk = walks.find(example => example.romaji === 'foabooru de shutsurui shita.');
  assert.equal(walk.english, 'Se embasó gracias a una base por bolas.');
  assert.equal(walk.wordMeanings.find(word => word.romaji === 'foabooru').meaning, 'base por bolas (béisbol)');

  const pitches = await examples('pitchaa', 'lanzador (béisbol)');
  const pitch = pitches.find(example => example.romaji === 'pitchaa ga booru wo nageta.');
  assert.equal(pitch.english, 'El lanzador lanzó la pelota.');
  assert.equal(pitch.wordMeanings.find(word => word.romaji === 'booru').meaning, 'pelota de béisbol');
  const drinks = await examples('pitchaa', 'jarra (para bebidas)');
  const order = drinks.find(example => example.romaji === 'biiru wo pitchaa de chuumonshita.');
  assert.equal(order.english, 'Pedimos cerveza por jarras.');
  assert.equal(order.wordMeanings.find(word => word.romaji === 'pitchaa').meaning, 'jarra para bebidas');

  const used = await examples('ofuru', 'objeto usado que se pasa a otra persona');
  const bike = used.find(example => example.romaji === 'kono jitensha wa ani no ofuruda.');
  assert.equal(bike.english, 'Esta bicicleta era de mi hermano mayor, que me la pasó.');
  const options = await service.entryOptions({japanese: 'urotsuku', language: 'es'});
  assert.ok(options.some(item => item.meaning === 'rondar, merodear, deambular sin rumbo'));
});

test('the birthday example explains each use of ni at its own position in both languages', async () => {
  const service = createService({loadCorpus: () => manifest, loadPart, loadSpanishPart, normalizeWordMeanings});
  for (const [language, meaning, time, giver] of [
    ['en', 'indirect object marker', /marks the time/, /person the gift was received from/],
    ['es', 'de (indica de quién se recibe algo)', /marca el momento/, /quién dio el regalo/],
  ]) {
    const examples = await service.allSuggestions({japanese: 'ni', hiragana: 'に', meaning, language});
    const example = examples.find(item => item.romaji.startsWith('tanjoubi ni tomodachi ni purezento'));
    assert.ok(example, language);
    const particles = example.wordMeanings.filter(word => word.romaji === 'ni');
    assert.equal(particles.length, 2);
    assert.match(particles[0].meaning, time);
    assert.match(particles[1].meaning, giver);
  }
});

test('clock times and quoted English articles keep their source meaning in both languages', async () => {
  const service = createService({loadCorpus: () => manifest, loadPart, loadSpanishPart, normalizeWordMeanings});
  for (const [language, bath, ten, cross, indefinite, article] of [
    ['en', 'bathing facility', "ten o'clock", 'cross', 'indefinite', 'an (an English indefinite article)'],
    ['es', 'instalaciones de baño', 'las diez', 'cruz', 'indefinido', 'an (artículo indefinido en inglés)'],
  ]) {
    const baths = await service.allSuggestions({japanese: 'yokujou', meaning: bath, language});
    const evening = baths.find(example => example.romaji === 'hoteru no yokujou wa yoru juuji made riyoudekiru.');
    assert.ok(evening, language);
    assert.equal(evening.wordMeanings.find(word => word.romaji === 'juuji').meaning, ten);
    assert.match(evening.english, language === 'en' ? /10 PM/ : /diez de la noche/);

    const crosses = await service.allSuggestions({japanese: 'juuji', meaning: cross, language});
    const symbol = crosses.find(example => example.romaji === 'akai juuji no maaku ga mieta.');
    assert.ok(symbol, language);
    assert.equal(symbol.wordMeanings.find(word => word.romaji === 'juuji').meaning, cross);

    const articles = await service.allSuggestions({japanese: 'futei', meaning: indefinite, language});
    const example = articles.find(item => item.romaji.startsWith('eigo no futeikanshi wa'));
    assert.ok(example, language);
    assert.equal(example.wordMeanings.find(word => word.romaji === 'an').meaning, article);
    assert.match(example.english, /(?:'|«)an(?:'|»)/);
  }
});

test('a financial fine keeps the monetary sense in the suggested word and its annotation', async () => {
  const service = createService({
    loadCorpus: () => manifest, loadPart, loadSpanishPart, normalizeWordMeanings,
    loadEntryIndex: () => JSON.parse(read('word-entry-index.json')),
    loadEntryLetter: file => JSON.parse(read(file)),
  });
  const [entry] = await service.entryOptions({japanese: 'bakkin', language: 'es'});
  assert.equal(entry?.japanese, 'bakkin');
  assert.equal(entry.meaning, 'multa, sanción económica');
  const examples = await service.allSuggestions({...entry, language: 'es'});
  const example = examples.find(item => item.romaji === 'bakkin wo harau.');
  assert.ok(example);
  assert.equal(example.wordMeanings.find(word => word.romaji === 'bakkin').meaning, 'multa');
});

test('starter noun cards and corpus suggestions use the pinned noun examples', async () => {
  const service = createService({loadCorpus: () => manifest, loadPart, loadSpanishPart, normalizeWordMeanings});
  for (const [language, file] of [['en', 'english/most-common-2000.json'], ['es', 'spanish/most-common-2000-es.json']]) {
    const {cards} = JSON.parse(read(file));
    for (const [word, sense, unsuitable] of [
      ['kumi', language === 'en' ? 'group' : 'grupo', 'chiimu wo kunde shiai ni deru.'],
      ['atari', language === 'en' ? 'hit' : 'golpe', 'ya ga mato ni atatta.'],
    ]) {
      const card = cards.find(card => card.japanese === word);
      const [starter] = card.examples;
      assert.ok(starter.wordMeanings.some(annotation => annotation.romaji === word));
      const suggestions = await service.allSuggestions({japanese: word, hiragana: card.hiragana, meaning: sense, language});
      assert.ok(suggestions.some(example => example.romaji === starter.romaji), `${language}: ${word}`);
      assert.ok(suggestions.every(example => example.romaji !== unsuitable), `${language}: ${word}`);
    }
  }
});

test('expanded examples distinguish contrast, quotation and question-final particles in both languages', async () => {
  const service = createService({loadCorpus: () => manifest, loadPart, loadSpanishPart, normalizeWordMeanings});
  for (const [japanese, start, token, english, spanish, meaningEn, meaningEs] of [
    ['ippikiookami', 'shokuba de wa ippikiookami', 'ga', /contrasting clauses/, /oraciones que contrastan/, 'lone wolf', 'lobo solitario'],
    ['kyuuyou', 'isha ni kyuuyou', 'to', /reported speech/, /lo dicho/, 'rest', 'descanso'],
    ['yaru', 'kyou wa nani wo yaru no?', 'no', /informal question/, /pregunta informal/, 'to do', 'hacer'],
  ]) {
    for (const [language, meaning, expected] of [['en', meaningEn, english], ['es', meaningEs, spanish]]) {
      const examples = await service.allSuggestions({japanese, meaning, language, hiragana: romajiToHiragana(japanese)});
      const example = examples.find(item => item.romaji.startsWith(start));
      assert.ok(example, `${language} ${start}`);
      const particles = example.wordMeanings.filter(word => word.romaji === token);
      assert.match(particles[0].meaning, expected);
      if (token === 'ga') assert.equal(particles[1].meaning, language === 'en' ? 'subject marker' : 'marcador de sujeto');
    }
  }
});

test('extended word choices find uncommon headwords without reading sentence parts', async () => {
  let letters = 0;
  const service = createService({
    loadEntryIndex: () => JSON.parse(read('word-entry-index.json')),
    loadEntryLetter: file => { letters++; return JSON.parse(read(file)); },
    loadCorpus: () => assert.fail('The word choices should not open the sentence corpus'),
  });
  for (const language of ['en', 'es']) {
    const adjacent = {l: 'k', q: 'w', v: 'b', x: 'z'};
    for (const japanese of 'abcdefghijklmnopqrstuvwxyz') {
      const options = await service.entryOptions({japanese, language});
      assert.ok(options.some(option => option.japanese.startsWith(adjacent[japanese] || japanese)), `${language}: ${japanese}`);
      if (adjacent[japanese]) assert.ok(options.every(option => option.correction));
    }
    assert.ok((await service.entryOptions({japanese: 'ch', language})).some(option => option.japanese.startsWith('ch')));
  }
  assert.equal(letters, 0);
  for (const language of ['en', 'es']) {
    const options = await service.entryOptions({japanese: 'my', language});
    assert.ok(options.some(option => option.japanese === 'myaku' && option.meaning === (language === 'en' ? 'pulse' : 'pulso')));
  }
  assert.equal(letters, 1, 'Both languages reuse the same shard for an uncommon two-letter prefix');
  for (const language of ['en', 'es']) {
    const options = await service.entryOptions({japanese: 'az', language});
    assert.ok(options.some(option => option.japanese === 'azukaru'), language);
  }
  for (const language of ['en', 'es']) {
    const [option] = await service.entryOptions({japanese: 'kashiramoji', language});
    assert.equal(option?.japanese, 'kashiramoji');
    assert.ok(option.meaning.length > 0);
  }
  assert.equal(letters, 3);
});

test('exact word choices expose separate bilingual senses from one shard', async () => {
  const letters = [];
  const service = createService({
    loadEntryIndex: () => JSON.parse(read('word-entry-index.json')),
    loadEntryLetter: file => { letters.push(file); return JSON.parse(read(file)); },
    loadCorpus: () => assert.fail('Typing should use the word index'),
  });
  for (const [language, labels] of [
    ['en', [/diagonal line/, /slash/, /traffic lane/]],
    ['es', [/línea oblicua/, /barra inclinada/, /carril/]],
  ]) {
    const options = (await service.entryOptions({japanese: 'shasen', language}))
      .filter(option => option.japanese === 'shasen');
    assert.equal(options.length, labels.length, language);
    for (const label of labels) assert.ok(options.some(option => label.test(option.meaning)), String(label));
  }
  assert.deepEqual(letters, ['word-entry-extra/s.json']);
});

test('bilingual word choices distinguish hospital departments and meanings of hakuhyou', async () => {
  const service = createService({
    loadEntryIndex: () => JSON.parse(read('word-entry-index.json')),
    loadEntryLetter: file => JSON.parse(read(file)),
    loadCorpus: () => assert.fail('Typing should use the word index'),
  });
  for (const [language, department, blank, affirmative] of [
    ['en', /psychiatry or neurology/, /blank ballot/, /vote in favor/],
    ['es', /psiquiatría o neurología/, /voto en blanco/, /voto a favor/],
  ]) {
    const [hospital] = await service.entryOptions({japanese: 'shinkeika', language});
    assert.match(hospital.meaning, department);
    const ballots = (await service.entryOptions({japanese: 'hakuhyou', language}))
      .filter(option => option.japanese === 'hakuhyou');
    assert.equal(ballots.length, 2, language);
    assert.ok(ballots.some(({meaning}) => blank.test(meaning) && !affirmative.test(meaning)));
    assert.ok(ballots.some(({meaning}) => affirmative.test(meaning) && !blank.test(meaning)));
  }
});

test('word choices give the typed spelling priority when a romaji alias is shared', async () => {
  const service = createService({
    loadEntryIndex: () => JSON.parse(read('word-entry-index.json')),
    loadEntryLetter: file => JSON.parse(read(file)),
    loadCorpus: () => assert.fail('Typing should use the word index'),
  });
  for (const language of ['en', 'es']) {
    for (const japanese of ["kin'yuu", "kinyuu"]) {
      const [choice] = await service.entryOptions({japanese, language});
      assert.equal(choice.japanese, japanese);
    }
  }
});

test('bilingual suggestions teach the established verb nareru', async () => {
  const service = createService({
    loadEntryIndex: () => JSON.parse(read('word-entry-index.json')),
    loadEntryLetter: file => JSON.parse(read(file)),
    loadCorpus: () => assert.fail('Typing should use the word index'),
  });
  for (const [language, familiar] of [['en', /get used|accustomed/], ['es', /acostumbrarse/]]) {
    const doubtful = await service.entryOptions({japanese: 'narainareru', language});
    assert.ok(doubtful.every(option => option.japanese !== 'narainareru'), language);
    const choices = await service.entryOptions({japanese: 'nareru', language});
    assert.ok(choices.some(option => option.japanese === 'nareru' && familiar.test(option.meaning)), language);
  }
});

test('camera suggestions distinguish ichigan from ichiganrefu in both languages', async () => {
  const service = createService({
    loadEntryIndex: () => JSON.parse(read('word-entry-index.json')),
    loadEntryLetter: file => JSON.parse(read(file)),
    loadCorpus: () => manifest,
    loadPart,
    loadSpanishPart,
    normalizeWordMeanings,
  });
  for (const [language, camera, mirrorless, reflex] of [
    ['en', /single-lens camera/i, /mirrorless interchangeable-lens/i, /SLR camera/i],
    ['es', /cámara de un solo objetivo/i, /sin espejo de objetivos intercambiables/i, /cámara réflex/i],
  ]) {
    const choices = await service.entryOptions({japanese: 'ichigan', language});
    const entry = choices.find(option => option.japanese === 'ichigan' && camera.test(option.meaning));
    assert.ok(entry, language);
    const examples = await service.allSuggestions({...entry, language});
    const compact = examples.find(example => example.romaji.startsWith('miraaresu ichigan'));
    assert.match(compact?.english, mirrorless);
    assert.ok(examples.some(example => example.romaji.startsWith('ichiganrefu') && reflex.test(example.english)));
  }
});

test('the arms idiom distinguishes folding your arms from walking arm in arm', async () => {
  const service = createService({loadCorpus: () => manifest, loadPart, loadSpanishPart, normalizeWordMeanings});
  for (const [language, fold, link, translatedFold, translatedLink] of [
    ['en', "fold one's arms", 'link arms', /fold one's arms/i, /link arms/i],
    ['es', 'cruzar los brazos', 'ir del brazo', /cruzar los brazos/i, /ir del brazo/i],
  ]) {
    const japanese = 'udewokumu';
    const examples = meaning => service.allSuggestions({japanese, meaning, language});
    const crossed = (await examples(fold)).find(example => example.romaji === 'udewokunde kangaeru.');
    const linked = (await examples(link)).find(example => example.romaji === 'futari wa udewokunde aruita.');
    assert.ok(crossed, `${language}: folded arms`);
    assert.ok(linked, `${language}: linked arms`);
    assert.match(crossed.wordMeanings.find(word => word.romaji === 'udewokunde').meaning, translatedFold);
    assert.match(linked.wordMeanings.find(word => word.romaji === 'udewokunde').meaning, translatedLink);
  }
});

test('the Spanish JMdict lookup returns imported Spanish senses for custom text', () => {
  const data = JSON.parse(gunzipSync(read('romaji-spanish-jmdict-2026-11-02.json.gz')));
  assert.match(findWordMeanings('eigo', data)[0], /ingl[eé]s/i);
  assert.match(findWordMeanings('neko', data)[0], /gat[oa]/i);
  assert.equal(findWordMeanings('oudanhodoukyou', data)[0], 'puente peatonal');
  assert.match(findWordMeanings('nietatta', data)[0], /nietatsu — hervir/);
  assert.equal(findWordMeanings('wa', data)[0], 'partícula que marca el tema del enunciado');
  assert.equal(findWordMeanings('to', data)[0], 'y');
  assert.match(findWordMeanings('arigatougozaimashita', data)[0], /^muchas gracias/);
  assert.match(findWordMeanings('tabeteiru', data)[0], /acción o estado continuado/);
  assert.match(findWordMeanings('sankashita', data)[0], /Verbo base: sanka .* \+ suru \(hacer\)/);
});

test('reviewed food, health, and household senses reach Spanish word choices and examples', async () => {
  const service = createService({
    loadCorpus: () => manifest, loadPart, loadSpanishPart, normalizeWordMeanings,
    loadEntryIndex: () => JSON.parse(read('word-entry-index.json')),
    loadEntryLetter: file => JSON.parse(read(file)),
  });
  for (const [japanese, meaning, romaji, expected] of [
    ['genmai', 'arroz integral', 'genmai wo taberu.', 'Comer arroz integral.'],
    ['jinmashin', 'urticaria', 'jinmashin ga deta.', 'Me salió urticaria.'],
    ['atsuryokunabe', 'olla a presión', 'atsuryokunabe de ryouri suru.', 'Cocinar con una olla a presión.'],
  ]) {
    const [option] = await service.entryOptions({japanese, language: 'es'});
    assert.equal(option?.meaning.toLowerCase(), meaning, japanese);
    const examples = await service.allSuggestions({japanese, meaning, language: 'es'});
    const example = examples.find(item => item.romaji === romaji);
    assert.equal(example?.english, expected, japanese);
    assert.equal(example.wordMeanings.find(word => word.romaji === japanese)?.meaning.toLowerCase(), meaning);
  }
});

test('animal counting and percentage discounts preserve the respective meanings of biki', () => {
  const expected = new Map([
    ['00939_hiki_ex2', ['00939_hiki', /counting animals/, /contador|contar animales/]],
    ['28470_biki_ex3', ['28470_biki', /off/, /descuento/]],
  ]);
  for (const part of manifest.parts) {
    const {records} = loadPart(part);
    for (const [index, row] of records.entries()) {
      if (row.language !== 'en' || !expected.has(row.sourceExampleId)) continue;
      const [entryId, english, spanish] = expected.get(row.sourceExampleId);
      const position = row.example.wordMeanings.findIndex(token => token.romaji === 'biki');
      const localized = loadSpanishPart(part.spanish).rows.find(([i]) => i === index);
      assert.equal(row.example.wordMeanings[position]?.entryId, entryId);
      assert.match(row.example.wordMeanings[position].meaning, english);
      assert.match(localized?.[3][position], spanish);
      expected.delete(row.sourceExampleId);
    }
    if (!expected.size) break;
  }
  assert.equal(expected.size, 0);
});

test('corpus grammar notes identify copulas, passive forms, and split verb endings in both languages', () => {
  const targets = new Map([
    ['14498_konpeitou_ex3', [['da', /plain copula/, /cópula de registro llano/, '09496_da']]],
    ['02562_odoroki_ex2', [['datta', /past plain copula/, /pasado.*cópula/, '09496_da']]],
    ['12320_micchaku_ex3', [
      ['tsuzuke', /stem of tsuzukeru/, /raíz de tsuzukeru/, '01231_tsuzukeru'],
      ['te', /connective ending/, /terminación de enlace/, undefined],
    ]],
    ['16956_kanbyou_ex3', [['ta', /plain past ending/, /terminación de pasado/, undefined]]],
    ['06262_iyokuteki_ex4', [['sareta', /past of sareru.*hyouka/, /pasado de sareru.*hyouka/, '00392_suru']]],
    ['32541_shussegashira_ex2', [['iwareteiru', /continuing form of iwareru/, /forma continuada de iwareru/, '00515_iu']]],
    ['30716_ijinkan_ex1', [
      ['mi', /stem of miru/, /raíz de miru/, '00283_miru'],
      ['ni', /purpose of the movement/, /propósito del desplazamiento/, '00314_ni'],
    ]],
    ['02328_yosu_ex9', [['ni', /koto ni suru/, /koto ni suru.*decidir hacer algo/, '00314_ni']]],
    ['04842_chingin_ex3', [['ni', /resulting state/, /estado resultante/, '00314_ni']]],
    ['30812_honkon_ex2', [['ni', /adjective act as an adverb/, /expresión adverbial/, '00314_ni']]],
    ['12513_binetsu_ex2', [['ni', /^destination$/, /destino/, '00314_ni']]],
    ['30598_atamagayawarakai_ex1', [['hito', /^person, people$/, /persona, gente/, '00476_hito']]],
    ['32301_omoiagaru_ex2', [
      ['kurai', /small degree of success/, /escaso grado de éxito/, undefined],
      ['omoiagatte', /get conceited/, /engreírse, creerse superior/, '32301_omoiagaru'],
    ]],
    ['32301_omoiagaru_ex3', [
      ['ninatta', /^became/, /llegó a ser/, '01970_naru'],
      ['kikanaku', /negative connective form/, /forma negativa de enlace/, '00483_kiku'],
    ]],
    ['27227_omoiagari_ex1', [
      ['omoiagarida', /plain copula form.*conceit/, /cópula.*engreimiento/, undefined],
    ]],
    ['31606_kyougou_ex3', [
      ['ninatta', /entered the resulting state.*naru/, /pasó al estado indicado.*naru/, '01970_naru'],
    ]],
    ['15764_kihi_ex2', [
      ['ninatteiru', /is in the resulting state.*naru/, /está en el estado resultante.*naru/, '01970_naru'],
    ]],
    ['09718_chuukai_ex3', [
      ['ninatta', /past of ninau/, /pasado de ninau/, '12787_ninau'],
    ]],
    ['28918_akamiso_ex3', [
      ['no', /connector that gives the reason/, /nexo que introduce la causa/, '09501_node'],
      ['de', /part of no de/, /parte de no de/, '09501_node'],
    ]],
    ['04746_rizumu_ex3', [
      ['node', /because, since/, /porque, como/, '09501_node'],
    ]],
    ['04657_nichibotsu_ex3', [
      ['de', /rising or coming out/, /salida del sol/, '17596_hinode'],
    ]],
    ['03825_aruiha_ex10', [
      ['de', /connective form of the copula/, /forma de enlace de la cópula/, '09496_da'],
    ]],
    ['01936_kireru_ex2', [
      ['kire', /stem of kireru.*run out/, /raíz de kireru.*agotarse/, '01936_kireru'],
      ['ta', /plain past ending/, /terminación de pasado/, undefined],
    ]],
    ['05874_oshiireru_ex1', [
      ['oshiire', /stem of oshiireru.*push into/, /raíz de oshiireru.*meter a la fuerza/, '05874_oshiireru'],
    ]],
    ['06760_oshiiru_ex1', [
      ['oshiitta', /past of oshiiru.*break in/, /pasado de oshiiru/, '06760_oshiiru'],
    ]],
  ]);
  for (const part of manifest.parts) {
    const records = loadPart(part).records;
    for (const [index, row] of records.entries()) {
      if (row.language !== 'en' || !targets.has(row.sourceExampleId)) continue;
      const localized = loadSpanishPart(part.spanish).rows.find(([position]) => position === index);
      for (const [romaji, english, spanish, entryId] of targets.get(row.sourceExampleId)) {
        const position = row.example.wordMeanings.findIndex(word => word.romaji === romaji);
        const word = row.example.wordMeanings[position];
        assert.equal(word?.entryId, entryId, row.sourceExampleId);
        assert.match(word.meaning, english, row.sourceExampleId);
        assert.match(localized?.[3][position], spanish, row.sourceExampleId);
      }
      targets.delete(row.sourceExampleId);
    }
    if (!targets.size) break;
  }
  assert.equal(targets.size, 0);
});

test('written da, koto, no, and you retain the same contextual sense in both languages', () => {
  for (const [file, gloss] of [
    ['english/most-common-2000.json', /you da \(it seems/],
    ['spanish/most-common-2000-es.json', /you da \(parece que/],
  ]) {
    const starter = JSON.parse(read(file)).cards.find(card => card.japanese === 'you');
    const word = starter.examples[0].wordMeanings.find(item => item.romaji === 'you');
    assert.equal(word.entryId, '26593_youda');
    assert.match(word.meaning, gloss);
  }
  const targets = new Map([
    ['11310_ryouritsu_ex2', [7, 'da', '09496_da', 1, /plain copula/, /cópula de registro llano/,
      'Compaginar los estudios con las actividades del club cuesta.']],
    ['15460_shitanonamae_ex3', [8, 'koto', '01164_koto', 2, /nominalizer/, /nominalizador/]],
    ['20714_warikiru_ex3', [2, 'koto', '01164_koto', 1, /matter.*abstract/, /asunto.*abstracto/]],
    ['11804_koto_ex2', [0, 'koto', '11804_koto', 1, /ancient capital/, /capital/]],
    ['02152_koto_ex1', [0, 'koto', '02152_koto', 1, /^koto$/, /koto/]],
    ['17005_gochou_ex3', [13, 'no', '09472_no', 3, /embedded question/, /pregunta directa o indirecta/]],
    ['30182_riekiwoeru_ex4', [3, 'no', '09472_no', 3, /guess or uncertainty/, /suposición o una duda/]],
    ['07359_todoroku_ex5', [1, 'no', '09472_no', 1, /links a modifier/, /modificador/]],
    ['00389_sukima_ex3', [7, 'you', '10081_youni', 1, /intended outcome/, /resultado que se busca/,
      'Tapé con cinta la rendija de la ventana para que no entraran insectos.']],
    ['00254_kuru_ex10', [9, 'you', '28408_youninaru', 2, /become able/, /llegar a poder/]],
    ['00389_sukima_ex6', [7, 'you', '10987_younisuru', 1, /make an effort/, /procurar hacer algo/]],
    ['32433_chikarashigoto_ex3', [10, 'you', '01114_you', 3, /asked or told/, /pide u ordena/]],
    ['02184_oni_ex7', [2, 'youna', '30292_youna', 1, /comparison/, /comparación/,
      'Ese profesor es un ogro de lo estricto que es.']],
  ]);
  for (const part of manifest.parts) {
    const {records} = loadPart(part);
    const found = records.flatMap((row, i) => row.language === 'en' && targets.has(row.sourceExampleId) ? [[row, i]] : []);
    if (!found.length) continue;
    const overlay = new Map(loadSpanishPart(part.spanish).rows.map(row => [row[0], row]));
    for (const [{sourceExampleId, example}, i] of found) {
      const target = targets.get(sourceExampleId);
      if (!target) continue;
      const [position, romaji, entryId, senseNumber, english, spanish, sentence] = target;
      const word = example.wordMeanings[position];
      assert.deepEqual([word?.romaji, word?.entryId, word?.senseNumber], [romaji, entryId, senseNumber], sourceExampleId);
      assert.match(word.meaning, english, sourceExampleId);
      assert.match(overlay.get(i)?.[3][position], spanish, sourceExampleId);
      if (sentence) assert.equal(overlay.get(i)?.[2], sentence, sourceExampleId);
      targets.delete(sourceExampleId);
    }
    if (!targets.size) break;
  }
  assert.deepEqual([...targets.keys()], []);
});

test('auxiliary shimau stays distinct from the exclamation and the verb for putting something away', () => {
  const targets = new Map([
    ['10271_shimatta_ex3', [
      [0, '10271_shimatta', /^oh no!$/i, /no|vaya|ay/i],
      [4, '03102_teshimau', /past of auxiliary shimau/, /pasado del auxiliar shimau/],
    ]],
    ['00907_wareru_ex4', [[8, '03102_teshimau', /polite past of auxiliary shimau/, /pasado de cortesía del auxiliar shimau/]]],
    ['05012_tansu_ex1', [[4, '03064_shimau', /put away|store/, /guardar|guardó|puso/i]]],
  ]);
  for (const part of manifest.parts) {
    const records = loadPart(part).records;
    const found = records.flatMap((row, i) => row.language === 'en' && targets.has(row.sourceExampleId) ? [[row, i]] : []);
    if (!found.length) continue;
    const localized = new Map(loadSpanishPart(part.spanish).rows.map(row => [row[0], row]));
    for (const [row, i] of found) {
      const expected = targets.get(row.sourceExampleId);
      if (!expected) continue;
      for (const [position, id, en, es] of expected) {
        const note = row.example.wordMeanings[position];
        assert.equal(note?.entryId, id, row.sourceExampleId);
        assert.match(note.meaning, en, row.sourceExampleId);
        assert.match(localized.get(i)?.[3][position], es, row.sourceExampleId);
      }
      if (row.sourceExampleId === '05012_tansu_ex1') {
        assert.equal(localized.get(i)?.[2], 'Guardé la ropa en la cómoda.');
      }
      targets.delete(row.sourceExampleId);
    }
    if (!targets.size) break;
  }
  assert.deepEqual([...targets.keys()], []);
});

test('written na, shi, and ta distinguish endings from similarly pronounced nouns', () => {
  const targets = new Map([
    ['12585_hikitateru_ex3', [1, '09497_na', /attributive form of copula/, /forma atributiva de la cópula/]],
    ['17116_zessei_ex3', [2, '03496_na', /^name$/, /nombre/]],
    ['27292_booisukauto_ex4', [9, '00392_suru', /continuative stem of suru/, /raíz verbal de suru/]],
    ['27316_tsuujou_ex5', [4, '00392_suru', /continuative stem of suru/, /raíz verbal de suru/]],
    ['13248_shi_ex1', [0, '13248_shi', /^death$/, /muerte/]],
    ['01974_nobiru_ex9', [5, undefined, /plain past ending -ta/, /terminación de pasado llano -ta/]],
    ['03380_ta_ex1', [0, '03380_ta', /rice field/, /arrozal|campo de arroz/]],
    ['32115_fushinnin_ex3', [15, '00392_suru', /continuative stem of suru/, /raíz verbal de suru/,
      'Si la asamblea municipal aprueba una moción de censura, el alcalde debe dimitir o disolver la asamblea.']],
  ]);
  for (const part of manifest.parts) {
    const {records} = loadPart(part);
    const found = records.flatMap((row, i) => row.language === 'en' && targets.has(row.sourceExampleId) ? [[row, i]] : []);
    if (!found.length) continue;
    const localized = new Map(loadSpanishPart(part.spanish).rows.map(row => [row[0], row]));
    for (const [row, i] of found) {
      const expected = targets.get(row.sourceExampleId);
      if (!expected) continue;
      const [position, id, en, es, spanishSentence] = expected;
      const note = row.example.wordMeanings[position];
      assert.equal(note?.entryId, id, row.sourceExampleId);
      assert.match(note.meaning, en, row.sourceExampleId);
      const overlay = localized.get(i);
      const native = records.find(candidate => candidate.language === 'es' && candidate.reviewed
        && candidate.japanese === row.japanese && candidate.example.romaji === row.example.romaji
        && candidate.example.hiragana === row.example.hiragana);
      assert.match(overlay?.[3][position] ?? native?.example.wordMeanings[position]?.meaning, es, row.sourceExampleId);
      if (spanishSentence) assert.equal(overlay?.[2] ?? native?.example.english, spanishSentence, row.sourceExampleId);
      targets.delete(row.sourceExampleId);
    }
    if (!targets.size) break;
  }
  assert.deepEqual([...targets.keys()], []);
});

test('bilingual modal choices distinguish necessity, restrictions, and possibility', async () => {
  const service = createService({
    loadEntryIndex: () => JSON.parse(read('word-entry-index.json')),
    loadEntryLetter: file => JSON.parse(read(file)),
    loadCorpus: () => manifest, loadPart, loadSpanishPart, normalizeWordMeanings,
  });
  const forms = [
    ['-zaru wo enai', '〜ざるをえない', /have no choice/, /no tener más remedio/, /zaru wo enai\b/],
    ['-zaru wo enakatta', '-zaru wo enakatta', /had no choice/, /no haber tenido más remedio/, /zaru wo enakatta\b/],
    ['-wake ni wa ikanai', '〜わけにはいかない', /circumstances/, /circunstancias/, /(?:iku|hanasu) wake ni wa ikanai/],
    ['-nai wake ni wa ikanai', '〜ないわけにはいかない', /cannot get out/, /eludir la obligación/, /nai wake ni wa ikanai/],
    ['-ka mo shirenai', '〜かもしれない', /might be true/, /podría ser cierto/, /ka mo shirenai\b/],
    ['-ka mo shiremasen', '〜かもしれません', /polite/, /registro cortés/, /ka mo shiremasen\b/],
  ];
  for (const [japanese, kana, english, spanish, occurrence] of forms) {
    const readings = new Map();
    for (const [language, input, meaning] of [['en', japanese, english], ['es', kana, spanish]]) {
      const options = await service.entryOptions({japanese: input, language});
      const choice = options.find(item => item.grammar && item.japanese === japanese);
      assert.ok(choice, input);
      assert.match(choice.meaning, meaning, input);
      const examples = await service.allSuggestions({...choice, language});
      assert.ok(examples.length >= 2, input);
      assert.ok(examples.every(example => occurrence.test(example.romaji)), input);
      readings.set(language, examples.map(example => example.romaji).sort());
    }
    assert.deepEqual(readings.get('es'), readings.get('en'), japanese);
  }
});

test('corpus modal notes explain the whole construction and keep independent verbs', () => {
  const targets = new Map([
    ['14291_tenka_ex5', [9, /have no choice but/, /no tener más remedio/]],
    ['12575_kyuukyo_ex3', [10, /had no choice but/, /no quedaba más remedio/]],
    ['13959_somukeru_ex2', [7, /must not do/, /no se debe hacer/]],
    ['00164_kamoshirenai_ex3', [5, /might be or might happen/, /puede que sea o que ocurra/]],
    ['10085_nyuudougumo_ex2', [3, /past of kuru/, /pasado de kuru/]],
    ['19046_kometogi_ex3', [11, /need not do/, /no hace falta hacerlo/]],
  ]);
  for (const part of manifest.parts) {
    const {records} = loadPart(part);
    if (!records.some(row => row.language === 'en' && targets.has(row.sourceExampleId))) continue;
    const localized = new Map(loadSpanishPart(part.spanish).rows.map(row => [row[0], row]));
    for (const [i, row] of records.entries()) {
      const id = row.sourceExampleId;
      if (row.language !== 'en' || !targets.has(id)) continue;
      const [position, en, es] = targets.get(id);
      assert.match(row.example.wordMeanings[position].meaning, en, id);
      assert.match(localized.get(i)?.[3][position], es, id);
      targets.delete(id);
    }
    if (!targets.size) break;
  }
  assert.deepEqual([...targets.keys()], []);
});

test('directional examples keep motion, change, and returning distinct in both languages', async () => {
  const service = createService({
    loadEntryIndex: () => JSON.parse(read('word-entry-index.json')),
    loadCorpus: () => manifest,
    loadPart: () => assert.fail('Authored directional examples should come from the manifest'),
    normalizeWordMeanings,
  });
  const forms = [
    ['-te kita', '〜てきた', [/move toward/, /developing up to/, /come back/],
      [/acercarse/, /desarrolla hasta/, /luego volver/], [/hashitte kita/, /fuete kita/, /katte kita/]],
    ['-de kimashita', '〜できました', [/move toward/, /developing up to/, /come back/],
      [/acercarse/, /desarrolla hasta/, /luego volver/], [/tonde kimashita/, /itande kimashita/, /asonde kimashita/]],
    ['-de iku', '〜でいく', [/move away/, /onward/],
      [/alejarse/, /a partir de un momento/], [/tonde iku/, /manande iku/]],
  ];
  for (const [japanese, kana, en, es, examples] of forms) {
    const readings = [];
    for (const [language, input, patterns] of [['en', japanese, en], ['es', kana, es]]) {
      const options = (await service.entryOptions({japanese: input, language}))
        .filter(item => item.grammar && item.japanese === japanese);
      assert.equal(options.length, patterns.length, input);
      const localized = [];
      for (const [i, pattern] of patterns.entries()) {
        const choice = options.find(item => pattern.test(item.meaning));
        assert.ok(choice, input);
        const matches = await service.allSuggestions({...choice, language});
        assert.equal(matches.length, 2, input);
        assert.ok(matches.some(example => examples[i].test(example.romaji)), input);
        localized.push(matches.map(example => example.romaji).sort());
      }
      readings.push(localized);
    }
    assert.deepEqual(readings[0], readings[1], japanese);
  }
});

test('written directional auxiliaries preserve the homographs for north and wearing', () => {
  const targets = new Map([
    ['00644_kita_ex2', [[0, '00644_kita', /^north$/, /norte/i]]],
    ['23416_karenna_ex4', [[3, '00541_kiru', /wear/, /llevar|vestir|puesto/],
      [14, '00254_kuru', /past of auxiliary kuru/, /pasado del auxiliar kuru/]]],
    ['27182_kuchizute_ex4', [[6, '00254_kuru', /past of auxiliary kuru/, /pasado del auxiliar kuru/]]],
    ['24163_suisai_ex2', [[5, '00254_kuru', /came back after going/, /volvió después de haber ido/]]],
  ]);
  for (const part of manifest.parts) {
    const {records} = loadPart(part);
    if (!records.some(row => row.language === 'en' && targets.has(row.sourceExampleId))) continue;
    const localized = new Map(loadSpanishPart(part.spanish).rows.map(row => [row[0], row]));
    for (const [i, row] of records.entries()) {
      if (row.language !== 'en' || !targets.has(row.sourceExampleId)) continue;
      const id = row.sourceExampleId;
      for (const [position, entry, english, spanish] of targets.get(id)) {
        assert.equal(row.example.wordMeanings[position].entryId, entry, id);
        assert.match(row.example.wordMeanings[position].meaning, english, id);
        assert.match(localized.get(i)?.[3][position], spanish, id);
      }
      targets.delete(id);
    }
    if (!targets.size) break;
  }
  assert.deepEqual([...targets.keys()], []);
});

test('quantifier choices separate universal, negative, and free-choice meanings', async () => {
  const service = createService({
    loadEntryIndex: () => JSON.parse(read('word-entry-index.json')),
    loadEntryLetter: file => JSON.parse(read(file)),
    loadCorpus: () => manifest,
    loadPart: () => assert.fail('Authored quantifier examples should come from the manifest'),
    normalizeWordMeanings,
  });
  const forms = [
    ['-dare mo', '〜だれも', [/no one/, /everyone/], [/nadie/, /todo el mundo/], [/inai\.|konakatta\./, /dare mo ga/]],
    ['-doko mo', '〜どこも', [/every place/, /no place/], [/todos los lugares/, /ningún lugar/],
      [/kondeiru\.|nigiwau\./, /aiteinai\.|aiteinakatta\./]],
    ['-dare demo', '〜だれでも', [/any person/], [/cualquier persona/], [/dare demo (?:sanka|tsukaeru)/]],
    ['-ichido mo', '〜いちども', [/not even once/], [/ni una sola vez/], [/ichido mo/]],
  ];
  for (const [japanese, kana, en, es, readings] of forms) {
    const paired = [];
    for (const [language, input, labels] of [['en', japanese, en], ['es', kana, es]]) {
      const options = (await service.entryOptions({japanese: input, language}))
        .filter(item => item.grammar && item.japanese === japanese);
      assert.equal(options.length, labels.length, input);
      const localized = [];
      for (const [i, label] of labels.entries()) {
        const choice = options.find(item => label.test(item.meaning));
        assert.ok(choice, input);
        const examples = await service.allSuggestions({...choice, language});
        assert.equal(examples.length, 2, input);
        assert.ok(examples.every(example => readings[i].test(example.romaji)), input);
        localized.push(examples.map(example => example.romaji).sort());
      }
      paired.push(localized);
    }
    assert.deepEqual(paired[0], paired[1], japanese);
  }
});

test('concessive and permission choices match the same Japanese examples in both languages', async () => {
  const service = createService({
    loadEntryIndex: () => JSON.parse(read('word-entry-index.json')),
    loadEntryLetter: file => JSON.parse(read(file)),
    loadCorpus: () => manifest,
    loadPart: () => assert.fail('Authored grammar examples should come from the manifest'),
    normalizeWordMeanings,
  });
  const forms = [
    ['-da to shite mo', '〜だとしても', /something happened/, /algo sucediera/, /(?:yonda|sunda) to shite mo/],
    ['-da to shite mo', '〜だとしても', /situation is true/, /situación sea cierta/, /(?:yuumei|hontou) da to shite mo/],
    ['-nakute mo', '〜なくても', /even if/, /aunque/, /konakute mo,/],
    ['-de mo kamaimasen', '〜でもかまいません', /acceptable/, /se acepta/, /(?:nonde|yonde) mo kamaimasen/],
    ['-to wa ie', '〜とはいえ', /qualification/, /matiz/, /to wa ie,/],
  ];
  for (const [japanese, kana, en, es, matchingRomaji] of forms) {
    const paired = [];
    for (const [language, input, label] of [['en', japanese, en], ['es', kana, es]]) {
      const options = await service.entryOptions({japanese: input, language});
      const choice = options.find(item => item.grammar && item.japanese === japanese && label.test(item.meaning));
      assert.ok(choice, `${language}: ${input} ${label}`);
      const examples = await service.allSuggestions({...choice, language});
      assert.equal(examples.length, 2, input);
      assert.ok(examples.every(example => matchingRomaji.test(example.romaji)), input);
      paired.push(examples.map(example => example.romaji).sort());
    }
    assert.deepEqual(paired[0], paired[1], japanese);
  }
});

test('corpus notes on mo distinguish repeated concession, permission, and absence of obligation', () => {
  const targets = new Map([
    ['04260_haku_ex3', [[1, /marks a concession/, /introduce una concesión/], [3, /marks a concession/, /introduce una concesión/]]],
    ['00807_sageru_ex10', [[4, /permission/, /permiso/]]],
    ['19046_kometogi_ex3', [[10, /no obligation/, /ausencia de obligación/]]],
    ['11013_charenji_ex3', [[2, /marks a concession/, /introduce una concesión/], [5, /any number of repetitions/, /cuantas veces/]]],
  ]);
  for (const part of manifest.parts) {
    const {records} = loadPart(part);
    if (!records.some(row => row.language === 'en' && targets.has(row.sourceExampleId))) continue;
    const localized = new Map(loadSpanishPart(part.spanish).rows.map(row => [row[0], row]));
    for (const [i, row] of records.entries()) {
      const id = row.sourceExampleId;
      if (row.language !== 'en' || !targets.has(id)) continue;
      for (const [position, en, es] of targets.get(id)) {
        assert.match(row.example.wordMeanings[position].meaning, en, id);
        assert.match(localized.get(i)?.[3][position], es, id);
      }
      targets.delete(id);
    }
    if (!targets.size) break;
  }
  assert.deepEqual([...targets.keys()], []);
});

test('reviewed concessions preserve verb boundaries, idioms, and the Spanish sentence meaning', () => {
  const targets = new Map([
    ['32353_temo_ex3', [/hito wa iru\.$/, /habrá quien lo compre/, [
      [8, 'wa', /contrast/, /contraste/, '00079_ha'],
      [9, 'iru', /animate existence/, /existencia de seres animados/, '00495_iru'],
    ]]],
    ['30214_sonwosuru_ex4', [/son wo shite mo/, /a corto plazo pierdas dinero/, [
      [4, 'wo', /object/, /objeto directo/, '00422_wo'],
      [5, 'shite', /incur a loss/, /sufrir una pérdida/, '00392_suru'],
    ]]],
    ['32784_gacha_ex3', [/gacha wo mawashite mo/, /nunca me sale el personaje/, [
      [3, 'mawashite', /make a draw/, /hacer una tirada/, '01158_mawasu'],
      [7, 'ga', /character that never comes up/, /personaje que nunca sale/, '00051_ga'],
    ]]],
    ['00807_sageru_ex10', [/sagete mo ii/, /retirar los platos/, [
      [3, 'sagete', /clear away/, /retirar/, '00807_sageru'],
    ]]],
  ]);
  for (const part of manifest.parts) {
    const {records} = loadPart(part);
    if (!records.some(row => row.language === 'en' && targets.has(row.sourceExampleId))) continue;
    const localized = new Map(loadSpanishPart(part.spanish).rows.map(row => [row[0], row]));
    for (const [i, row] of records.entries()) {
      const id = row.sourceExampleId;
      if (row.language !== 'en' || !targets.has(id)) continue;
      const [reading, sentence, notes] = targets.get(id);
      assert.match(row.example.romaji, reading, id);
      assert.match(localized.get(i)?.[2], sentence, id);
      for (const [position, romaji, en, es, entryId] of notes) {
        const note = row.example.wordMeanings[position];
        assert.deepEqual([note.romaji, note.entryId], [romaji, entryId], id);
        assert.match(note.meaning, en, id);
        assert.match(localized.get(i)?.[3][position], es, id);
      }
      targets.delete(id);
    }
    if (!targets.size) break;
  }
  assert.deepEqual([...targets.keys()], []);
});

test('reviewed Spanish form notes keep the inflection and the exact Japanese lemma sense', () => {
  const targets = new Map([
    ['22733_ippanjin_ex1', [3, 'hairenai', 'negative potential of hairu (enter)', 'forma potencial negativa de hairu (entrar)']],
    ['12824_kouryaku_ex6', [3, 'tsukaeba', 'conditional ば of tsukau (use)', 'condicional en -ba de tsukau (usar, utilizar)']],
    ['24601_natane_ex3', [3, 'furuku', 'adverbial of furui (old)', 'forma adverbial de furui (viejo, antiguo)']],
    ['07511_tekkiri_ex3', [1, 'shitteiru', 'knows (continuing state of shiru, come to know)', 'sabe (estado continuado de shiru, enterarse de algo)']],
    ['03712_hin_ex3', [5, 'ookute', 'て form of ooi (many)', 'forma en -te de ooi (numeroso, abundante)']],
  ]);
  for (const part of manifest.parts) {
    const {records} = loadPart(part);
    if (!records.some(row => row.language === 'en' && targets.has(row.sourceExampleId))) continue;
    const localized = new Map(loadSpanishPart(part.spanish).rows.map(row => [row[0], row]));
    for (const [i, row] of records.entries()) {
      const id = row.sourceExampleId;
      if (row.language !== 'en' || !targets.has(id)) continue;
      const [position, romaji, english, spanish] = targets.get(id);
      const note = row.example.wordMeanings[position];
      assert.deepEqual([note.romaji, note.meaning], [romaji, english], id);
      assert.equal(localized.get(i)?.[3][position], spanish, id);
      targets.delete(id);
    }
    if (!targets.size) break;
  }
  assert.deepEqual([...targets.keys()], []);
});

test('continuing forms keep their contextual meanings and distinguish kite and lexical iru', () => {
  const targets = new Map([
    ['08465_ageashitori_ex2', [4, '00392_suru', /keep finding fault/, /buscar pegas/, /buscarle pegas/]],
    ['25727_ichibubun_ex2', [4, '00791_kowareru', /past resulting state/, /estado resultante en pasado/, /pared estaba rota/]],
    ['09355_tsumannai_ex4', [2, '00495_iru', /be alone/, /estar solo/, /estando solo/]],
    ['32481_zairaishu_ex3', [12, '00254_kuru', /auxiliary kuru before iru/, /auxiliar kuru antes de iru/, /cada vez hay menos agricultores/]],
    ['00550_asobu_ex7', [3, '00495_iru', /continuing action, state, or habit/, /acción, estado o hábito/, /niños jugando/]],
  ]);
  for (const part of manifest.parts) {
    const {records} = loadPart(part);
    if (!records.some(row => row.language === 'en' && targets.has(row.sourceExampleId))) continue;
    const localized = new Map(loadSpanishPart(part.spanish).rows.map(row => [row[0], row]));
    for (const [i, row] of records.entries()) {
      const id = row.sourceExampleId;
      if (row.language !== 'en' || !targets.has(id)) continue;
      const [position, entryId, english, spanish, sentence] = targets.get(id);
      const note = row.example.wordMeanings[position];
      assert.equal(note.entryId, entryId, id);
      assert.match(note.meaning, english, id);
      assert.match(localized.get(i)?.[3][position], spanish, id);
      assert.match(localized.get(i)?.[2], sentence, id);
      targets.delete(id);
    }
    if (!targets.size) break;
  }
  assert.deepEqual([...targets.keys()], []);
});

test('corpus mo annotations use polarity, particles, and the complete quantifier', () => {
  const targets = new Map([
    ['01933_kizuku_ex2', [1, /^no one/, /^nadie/]],
    ['04631_dekuwasu_ex10', [6, /^everyone/, /^todo el mundo/]],
    ['05023_kentaikan_ex2', [6, /^nothing/, /^nada/]],
    ['02237_neko_ex4', [10, /^anyone/, /^cualquiera/]],
    ['00602_mou_ex10', [8, /^nowhere/, /^en ninguna parte/]],
    ['07587_renkyuu_ex3', [3, /^everywhere/, /^en todas partes/]],
    ['01312_ichido_ex5', [1, /^not even once/, /^ni una sola vez/]],
    ['03826_itsudemo_ex5', [3, /^always$/, /siempre/]],
  ]);
  for (const part of manifest.parts) {
    const {records} = loadPart(part);
    if (!records.some(row => row.language === 'en' && targets.has(row.sourceExampleId))) continue;
    const localized = new Map(loadSpanishPart(part.spanish).rows.map(row => [row[0], row]));
    for (const [i, row] of records.entries()) {
      const id = row.sourceExampleId;
      if (row.language !== 'en' || !targets.has(id)) continue;
      const [position, en, es] = targets.get(id);
      assert.match(row.example.wordMeanings[position].meaning, en, id);
      assert.match(localized.get(i)?.[3][position], es, id);
      targets.delete(id);
    }
    if (!targets.size) break;
  }
  assert.deepEqual([...targets.keys()], []);
});

test('borrowed starter examples keep Spanish notes for the ringing phone, rain, and exhaustion', () => {
  const targets = new Map([
    ['01143_naru_ex1', ['denwa', [2, 3]]],
    ['00839_furu_ex1', ['ame', [2]]],
    ['05851_seishinteki_ex1', ['seishin', [2]]],
  ]);
  const starter = JSON.parse(read('spanish/most-common-2000-es.json')).cards;
  for (const part of manifest.parts) {
    const {records} = loadPart(part);
    if (!records.some(row => row.language === 'en' && targets.has(row.sourceExampleId))) continue;
    const localized = new Map(loadSpanishPart(part.spanish).rows.map(row => [row[0], row]));
    for (const [i, row] of records.entries()) {
      const id = row.sourceExampleId;
      if (row.language !== 'en' || !targets.has(id)) continue;
      const [headword, positions] = targets.get(id);
      const original = starter.find(card => card.japanese === headword).examples[0];
      assert.equal(row.example.romaji, original.romaji, id);
      assert.equal(localized.get(i)?.[2], original.english, id);
      for (const position of positions) {
        const note = row.example.wordMeanings[position];
        assert.equal(note.romaji, original.wordMeanings[position].romaji, id);
        assert.equal(localized.get(i)?.[3][position], original.wordMeanings[position].meaning, id);
        if (note.romaji === 'iru') assert.equal(note.entryId, undefined, id);
      }
      targets.delete(id);
    }
    if (!targets.size) break;
  }
  assert.deepEqual([...targets.keys()], []);
});

test('reviewed sentences preserve the English-language reference and the source sense of karai', () => {
  const targets = new Map([
    ['11286_baajon_ex3', [/English version of this song has come out/, /ha salido una versión en inglés/]],
    ['32503_bakarika_ex1', [/can speak .* English .* Chinese/, /No solo sabe hablar inglés, sino también chino/]],
    ['00638_karai_ex8', [/pickles are a little salty/, /Estos encurtidos están un poco salados/]],
    ['00674_suzushii_ex1', [/cool today/, /Hoy hace fresco/]],
  ]);
  for (const part of manifest.parts) {
    const {records} = loadPart(part);
    if (!records.some(row => row.language === 'en' && targets.has(row.sourceExampleId))) continue;
    const localized = new Map(loadSpanishPart(part.spanish).rows.map(row => [row[0], row]));
    for (const [i, row] of records.entries()) {
      const id = row.sourceExampleId;
      if (row.language !== 'en' || !targets.has(id)) continue;
      const [english, spanish] = targets.get(id);
      assert.match(row.example.english, english, id);
      assert.match(localized.get(i)?.[2], spanish, id);
      targets.delete(id);
    }
    if (!targets.size) break;
  }
  assert.deepEqual([...targets.keys()], []);
});

test('idiom sentences and word notes preserve the meaning of the complete expression', () => {
  const targets = new Map([
    ['11065_doronuma_ex3', [/arrozales se volvieron un lodazal/, 5, 'doronuma', /\bbog\b/, /ciénaga|lodazal/]],
    ['11065_doronuma_ex4', [/negociaciones quedaron empantanadas/, 2, 'doronuma', /figurative quagmire/, /atolladero/]],
    ['01263_oru_ex5', [/Me tomé muchas molestias/, 6, 'otta', /went to great trouble/, /me tomé muchas molestias/]],
    ['24544_karen_ex4', [/me dio lástima/, 0, 'karenna', /pitiable/, /inspira compasión/, '24544_karen', 2]],
    ['30826_katanonigaoriru_ex1', [/me he quitado un peso de encima/, 3, 'katanonigaorita', /felt a burden lift/, /me quité un peso de encima/]],
    ['01266_oreru_ex4', [/a punto de desanimarme/, 2, 'ore', /stem of oreru/, /raíz de oreru/, '01266_oreru', 3]],
    ['07449_hanadewarau_ex2', [/Se burló diciendo que era imposible/, 3, 'wakenai', /there is no way/, /no hay manera/, null]],
    ['15730_kuramu_ex4', [/La codicia lo cegó/, 9, 'someta', /got involved in/, /se involucró/]],
  ]);
  for (const part of manifest.parts) {
    const {records} = loadPart(part);
    if (!records.some(row => row.language === 'en' && targets.has(row.sourceExampleId))) continue;
    const localized = new Map(loadSpanishPart(part.spanish).rows.map(row => [row[0], row]));
    for (const [i, row] of records.entries()) {
      const id = row.sourceExampleId;
      if (row.language !== 'en' || !targets.has(id)) continue;
      const [sentence, position, romaji, english, spanish, entry, sense] = targets.get(id);
      const note = row.example.wordMeanings[position];
      assert.equal(note.romaji, romaji, id);
      assert.match(note.meaning, english, id);
      assert.match(localized.get(i)?.[2], sentence, id);
      assert.match(localized.get(i)?.[3][position], spanish, id);
      if (entry !== undefined) assert.equal(note.entryId, entry ?? undefined, id);
      if (sense) assert.equal(note.senseNumber, sense, id);
      targets.delete(id);
    }
    if (!targets.size) break;
  }
  assert.deepEqual([...targets.keys()], []);
});

test('modal constructions explain uncertainty, impossibility, denial and necessity', () => {
  const targets = new Map([
    ['13128_yanagi_ex3', [10, 'kagiranai', /not necessarily true/, /no es necesariamente así/, /locha bajo el mismo sauce/]],
    ['23957_nikagitte_ex7', [8, 'hazu', /expectation based on what one knows/, /expectativa basada en lo que se sabe/, /jamás haría/]],
    ['18579_gotoki_ex5', [4, 'wake', /possibility under discussion/, /posibilidad de la que se habla/, /imposible que pierda contra/]],
    ['06849_demeritto_ex4', [6, 'nai', /it is not that/, /no es que/, /No está exento de inconvenientes/]],
    ['06076_shoumikigen_ex5', [6, 'wakedehanai', /does not mean/, /no quiere decir/, /fecha de consumo preferente/]],
    ['13891_kinshuku_ex3', [11, 'sareteiru', /being forced/, /estar viéndose obligado/, /presupuestos más ajustados/]],
    ['14710_kurofune_ex3', [14, 'enaku', /circumstances made it necessary/, /las circunstancias obligaron/, /obligó al shogunato/]],
  ]);
  for (const part of manifest.parts) {
    const {records} = loadPart(part);
    if (!records.some(row => row.language === 'en' && targets.has(row.sourceExampleId))) continue;
    const localized = new Map(loadSpanishPart(part.spanish).rows.map(row => [row[0], row]));
    for (const [i, row] of records.entries()) {
      const id = row.sourceExampleId;
      if (row.language !== 'en' || !targets.has(id)) continue;
      const [position, romaji, english, spanish, sentence] = targets.get(id);
      const note = row.example.wordMeanings[position];
      assert.equal(note.romaji, romaji, id);
      assert.match(note.meaning, english, id);
      assert.match(localized.get(i)?.[3][position], spanish, id);
      assert.match(localized.get(i)?.[2], sentence, id);
      if (id === '06076_shoumikigen_ex5') {
        assert.ok(row.meaningAliases.every(alias => !/use-by|expir/.test(alias)), id);
        assert.ok(localized.get(i)?.[4].every(alias => !/caducidad/.test(alias)), id);
      }
      targets.delete(id);
    }
    if (!targets.size) break;
  }
  assert.deepEqual([...targets.keys()], []);
});

test('split omowazu gives the reflexive expression and its negative ending in both languages', () => {
  let examples = 0;
  for (const part of manifest.parts) {
    const {records} = loadPart(part);
    if (!records.some(row => row.language === 'en' && /\bomowa\s+zu\b/.test(row.example.romaji))) continue;
    const localized = new Map(loadSpanishPart(part.spanish).rows.map(row => [row[0], row]));
    for (const [i, row] of records.entries()) {
      if (row.language !== 'en' || !/\bomowa\s+zu\b/.test(row.example.romaji)) continue;
      const {wordMeanings} = row.example;
      const stem = wordMeanings.findIndex((word, position) => word.romaji === 'omowa' && wordMeanings[position + 1]?.romaji === 'zu');
      const end = stem + 1;
      assert.ok(stem >= 0, row.sourceExampleId);
      assert.match(wordMeanings[stem].meaning, /negative stem of omou/);
      assert.match(wordMeanings[end].meaning, /classical negative ending -zu/);
      assert.equal(wordMeanings[end].entryId, undefined);
      assert.match(localized.get(i)?.[3][stem], /raíz negativa de omou/);
      assert.match(localized.get(i)?.[3][end], /terminación negativa clásica -zu/);
      examples++;
    }
  }
  assert.ok(examples >= 21);
});

test('reviewed sentences distinguish reported facts, observed appearances, and honorifics', () => {
  const sentences = new Map([
    ['23632_niman_ex4', [/reportedly sold at least twenty thousand/, /Según se dice.*al menos veinte mil/]],
    ['03201_shimai_ex5', [/^Apparently/, /^Dicen que/]],
  ]);
  const notes = new Map([
    ['13378_hibana_ex3', [9, 'mieta', '01165_mieru', 1, /could see/, /se veían las chispas/]],
    ['21755_nantoiuka_ex3', [14, 'mieta', '01165_mieru', 2, /looked anxious/, /parecía inquieto/]],
    ['02639_nakunaru_ex4', [2, 'nakunarareta', '02639_nakunaru', 1, /honorific past/, /pasado honorífico/]],
  ]);
  for (const part of manifest.parts) {
    const {records} = loadPart(part);
    if (!records.some(row => row.language === 'en'
      && (sentences.has(row.sourceExampleId) || notes.has(row.sourceExampleId)))) continue;
    const localized = new Map(loadSpanishPart(part.spanish).rows.map(row => [row[0], row]));
    for (const [index, row] of records.entries()) {
      if (row.language !== 'en') continue;
      const id = row.sourceExampleId;
      if (sentences.has(id)) {
        const [english, spanish] = sentences.get(id);
        assert.match(row.example.english, english, id);
        assert.match(localized.get(index)?.[2], spanish, id);
        sentences.delete(id);
      }
      if (notes.has(id)) {
        const [position, romaji, entryId, senseNumber, english, spanish] = notes.get(id);
        const note = row.example.wordMeanings[position];
        assert.equal(note.romaji, romaji, id);
        assert.equal(note.entryId, entryId, id);
        assert.equal(note.senseNumber, senseNumber, id);
        assert.match(note.meaning, english, id);
        assert.match(localized.get(index)?.[3][position], spanish, id);
        notes.delete(id);
      }
    }
    if (!sentences.size && !notes.size) break;
  }
  assert.deepEqual([...sentences.keys(), ...notes.keys()], []);
});

test('Spanish examples preserve incorrect use, manner, frequency, and restriction', () => {
  const targets = new Map([
    ['23855_shiyouhou_ex3', [6, 'omowanu', /unexpected/, /inesperado/, /se usa de forma incorrecta/]],
    ['00856_kangaeru_ex4', [3, 'yoku', /carefully or thoroughly/, /con cuidado/, /reflexiona bien/, 2]],
    ['13589_sokai_ex3', [10, 'yoku', /often/, /a menudo/, /solía contarme/, 1]],
    ['24900_keikaten_ex1', [4, 'suginai', /nothing more than/, /no es más que/, /etapa del recorrido/]],
    ['30271_dokoroka_ex4', [1, 'dokoroka', /let alone kanji/, /mucho menos kanji/, /ni hiragana, mucho menos kanji/, 2]],
  ]);
  for (const part of manifest.parts) {
    const {records} = loadPart(part);
    if (!records.some(row => row.language === 'en' && targets.has(row.sourceExampleId))) continue;
    const localized = new Map(loadSpanishPart(part.spanish).rows.map(row => [row[0], row]));
    for (const [index, row] of records.entries()) {
      const id = row.sourceExampleId;
      if (row.language !== 'en' || !targets.has(id)) continue;
      const [position, romaji, english, spanish, sentence, sense] = targets.get(id);
      const note = row.example.wordMeanings[position];
      const local = localized.get(index);
      assert.equal(note.romaji, romaji, id);
      assert.match(note.meaning, english, id);
      assert.match(local?.[3][position], spanish, id);
      assert.match(local?.[2], sentence, id);
      if (sense) assert.equal(note.senseNumber, sense, id);
      if (id === '00856_kangaeru_ex4') {
        const [stem, ending] = row.example.wordMeanings.slice(position + 1, position + 3);
        assert.equal(stem.entryId, '00856_kangaeru', id);
        assert.equal(ending.entryId, undefined, id);
        assert.match(local[3][position + 2], /terminación -te de kangaeru/, id);
      }
      targets.delete(id);
    }
    if (!targets.size) break;
  }
  assert.deepEqual([...targets.keys()], []);
});

test('quantity notes preserve inclusion and exclusion at the boundary in both languages', () => {
  const targets = new Map([
    ['21460_noboru_ex6', ['ijou', 1, /at least/, /al menos/, /one hundred or more/, /cien personas o más/]],
    ['01294_ika_ex3', ['ika', 1, /at most/, /como máximo/, /yen or less/, /mil yenes o menos/]],
    ['00280_miman_ex2', ['miman', 1, /excludes the stated amount/, /excluye la cantidad indicada/]],
    ['01308_ijou_ex2', ['ijou', 2, /that's all/, /eso es todo|fin|eso sería todo/i]],
  ]);
  for (const part of manifest.parts) {
    const {records} = loadPart(part);
    if (!records.some(row => row.language === 'en' && targets.has(row.sourceExampleId))) continue;
    const localized = new Map(loadSpanishPart(part.spanish).rows.map(row => [row[0], row]));
    for (const [index, row] of records.entries()) {
      const id = row.sourceExampleId;
      if (row.language !== 'en' || !targets.has(id)) continue;
      const [romaji, sense, english, spanish, englishSentence, spanishSentence] = targets.get(id);
      const position = row.example.wordMeanings.findIndex(word => word.romaji === romaji);
      const note = row.example.wordMeanings[position];
      assert.equal(note?.senseNumber, sense, id);
      assert.match(note.meaning, english, id);
      assert.match(localized.get(index)?.[3][position], spanish, id);
      if (englishSentence) assert.match(row.example.english, englishSentence, id);
      if (spanishSentence) assert.match(localized.get(index)?.[2], spanishSentence, id);
      targets.delete(id);
    }
    if (!targets.size) break;
  }
  assert.deepEqual([...targets.keys()], []);
});

test('all pencil-lead examples use the sense of shin for a graphite lead', () => {
  const targets = new Set([1, 12, 13, 14, 15].map(number => `03888_shin_ex${number}`));
  for (const part of manifest.parts) {
    const {records} = loadPart(part);
    if (!records.some(row => row.language === 'en' && targets.has(row.sourceExampleId))) continue;
    const localized = new Map(loadSpanishPart(part.spanish).rows.map(row => [row[0], row]));
    for (const [index, row] of records.entries()) {
      const id = row.sourceExampleId;
      if (row.language !== 'en' || !targets.has(id)) continue;
      const position = row.example.wordMeanings.findIndex(word => word.romaji === 'shin');
      const overlay = localized.get(index);
      assert.equal(row.example.wordMeanings[position]?.senseNumber, 3, id);
      assert.match(overlay?.[1], /mina/, id);
      assert.match(overlay?.[2], /mina/, id);
      assert.match(overlay?.[3][position], /mina/, id);
      assert.ok(row.meaningAliases.every(alias => /lead/.test(alias)), id);
      assert.ok(overlay[4].every(alias => /mina/.test(alias)), id);
      if (id === '03888_shin_ex14') {
        assert.match(row.example.english, /0\.5 mm pencil lead/, id);
        assert.match(overlay[2], /0,5 mm/, id);
      }
      targets.delete(id);
    }
    if (!targets.size) break;
  }
  assert.deepEqual([...targets], []);
});

test('corpus ya distinguishes open lists from shop suffixes in both languages', () => {
  const targets = new Map([
    ['28931_unshuumikan_ex3', ['10080_ya', /non-exhaustive list/, /lista abierta/]],
    ['27445_aoringo_ex3', ['10080_ya', /non-exhaustive list/, /lista abierta/]],
    ['00553_pan_ex3', ['03096_ya', /shop/, /tienda|negocio/]],
  ]);
  for (const part of manifest.parts) {
    const {records} = loadPart(part);
    if (!records.some(row => row.language === 'en' && targets.has(row.sourceExampleId))) continue;
    const localized = new Map(loadSpanishPart(part.spanish).rows.map(row => [row[0], row]));
    for (const [index, row] of records.entries()) {
      const id = row.sourceExampleId;
      if (row.language !== 'en' || !targets.has(id)) continue;
      const [entryId, english, spanish] = targets.get(id);
      const position = row.example.wordMeanings.findIndex(note => note.romaji === 'ya');
      assert.equal(row.example.wordMeanings[position]?.entryId, entryId, id);
      assert.match(row.example.wordMeanings[position]?.meaning, english, id);
      assert.match(localized.get(index)?.[3][position], spanish, id);
      targets.delete(id);
    }
    if (!targets.size) break;
  }
  assert.deepEqual([...targets.keys()], []);
});

test('reviewed examples keep Spanish vocabulary and route eri by the collar sense', () => {
  const targets = new Map([
    ['04898_haishin_ex3', ['haishin', 2, /transmisión en directo/, /Ver una transmisión en directo/]],
    ['08587_karaburi_ex1', ['karaburi', 1, /swing fallido/, /tres strikes/]],
    ['14928_otsumami_ex1', ['otsumami', 1, /aperitivo|picar/, /Pedí edamame/]],
    ['06487_eri_ex6', ['eri', 1, /cuello del yukata/, /cuello de la prenda/]],
  ]);
  for (const part of manifest.parts) {
    const {records} = loadPart(part);
    if (!records.some(row => row.language === 'en' && targets.has(row.sourceExampleId))) continue;
    const localized = new Map(loadSpanishPart(part.spanish).rows.map(row => [row[0], row]));
    for (const [index, row] of records.entries()) {
      const id = row.sourceExampleId;
      if (row.language !== 'en' || !targets.has(id)) continue;
      const [romaji, sense, word, sentence] = targets.get(id);
      const position = row.example.wordMeanings.findIndex(note => note.romaji === romaji);
      const overlay = localized.get(index);
      assert.equal(row.example.wordMeanings[position]?.senseNumber, sense, id);
      assert.match(overlay?.[3][position], word, id);
      assert.match(overlay?.[2], sentence, id);
      if (id === '06487_eri_ex6') {
        assert.equal(row.senseNumber, 1, id);
        assert.match(row.meaning, /collar/, id);
      }
      targets.delete(id);
    }
    if (!targets.size) break;
  }
  assert.deepEqual([...targets.keys()], []);
});
