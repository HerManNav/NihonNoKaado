const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const zlib = require('node:zlib');
const deck = require('../decks/english/most-common-2000.json');
const { findWordMeanings } = require('../word-form-lookup.js');
const examples = deck.cards.flatMap(card => card.examples);

test('joined te-iru forms identify the verb form and the auxiliary', () => {
  let count = 0;
  for (const example of examples) for (const word of example.wordMeanings) {
    const form = /^(.+(?:te|de))(imasendeshita|imashita|inakatta|imasen|imasu|inai|ita|iru)$/i.exec(word.romaji);
    if (!form) continue;
    count++;
    assert.ok(word.meaning.includes(`${form[1]} + ${form[2]}`) || /(?:-te form|te-form).*iru/i.test(word.meaning),
      `${word.romaji}: ${example.romaji}`);
  }
  assert(count >= 150);
});

test('living, past, negative and passive examples retain their sentence meaning', () => {
  for (const [english, token, expected] of [
    ['I live in Chiba Prefecture.', 'sundeimasu', /^live, reside.*continuing state.*sunde \+ imasu.*sumu/i],
    ['I lived in Japan for three years.', 'sundeimashita', /^lived.*past state.*sunde \+ imashita.*sumu/i],
    ["I haven't seen them since graduation.", 'atteinai', /^have not met or seen.*negative.*au.*atte \+ inai/i],
    ["It's sold nationwide.", 'sareteiru', /being sold.*passive.*hanbai suru/i],
    ['I live in California.', 'sundeiru', /live.*sunde \+ iru.*sumu/i],
    ["I was up until 12 o'clock.", 'okiteimashita', /^was awake.*past state.*okite \+ imashita/i],
    ['Until what time is this store open?', 'aiteimasu', /^is open.*resulting state.*aite \+ imasu/i],
    ['I exercise every morning.', 'shiteimasu', /^exercise habitually.*undou wo/i],
  ]) {
    const example = examples.find(item => item.english === english);
    assert(example, english);
    const word = example.wordMeanings.find(item => item.romaji === token);
    assert(word, `${english}: ${token}`);
    assert.match(word.meaning, expected);
  }
});

test('spaced te-form and iru show the same contextual expression', () => {
  const example = examples.find(item => item.english === "It's raining.");
  const te = example.wordMeanings.find(item => item.romaji === 'futte');
  const iru = example.wordMeanings.find(item => item.romaji === 'iru');
  assert.equal(te.meaning, iru.meaning);
  assert.match(te.meaning, /furu.*-te form \+ iru/i);
});

test('polite continuing forms conjugate iru in both starter decks', () => {
  const spanish = require('../decks/spanish/most-common-2000-es.json');
  for (const [cards, pattern] of [
    [deck.cards, /Formation: sunde \(-te form\) \+ i- \(stem of iru\) \+ -mashita/],
    [spanish.cards, /Formación: sunde \(forma en -te\) \+ i- \(raíz de iru\) \+ -mashita/],
  ]) {
    const example = cards.flatMap(card => card.examples)
      .find(row => row.romaji.includes('sundeimashita'));
    assert.match(example?.wordMeanings.find(word => word.romaji === 'sundeimashita')?.meaning ?? '', pattern);
  }
});

test('general lookup explains the te-iru construction without inventing a different lemma', () => {
  const data = JSON.parse(zlib.gunzipSync(fs.readFileSync(require.resolve('../decks/romaji-english-jmdict-2026-11-02.json.gz'))));
  assert(findWordMeanings('sundeimasu', data).some(value => /sumu.*live.*te-form \+ iru/i.test(value)));
  for (const [word, label] of [['sundeinai', 'negative'], ['sundeimasen', 'polite negative'],
    ['sundeinakatta', 'past negative'], ['sundeimashita', 'polite past'], ['sundeimasendeshita', 'polite past negative']]) {
    assert(findWordMeanings(word, data).some(value => value.includes(label) && /sumu.*live.*te-form \+ iru/i.test(value)), word);
  }
});
