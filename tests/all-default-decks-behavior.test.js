const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { prepareDefaultDeck, serializeDeck, parseImportedDeck } = require('../deck-core.js');

const specs = [
  ...[50, 100].map(size => ({ size, checks: [
    ['ame ga futte iru.', 'futte', /furu.*futte \+ iru/i],
    ['toshokan de benkyou shimasu.', 'shimasu', /compound verb: benkyou \+ shimasu.*polite/i],
    ['akai no ga hoshii.', 'no', /nominalizer/i],
  ] })),
  ...[500, 1000, 2000].map(size => ({ size, checks: [
    ['toshokan de benkyou shimasu.', 'shimasu', /compound verb: benkyou \+ shimasu.*polite/i],
    ['chiba ken ni sundeimasu.', 'sundeimasu', /^live, reside.*continuing state with sunde \+ imasu.*sumu/i],
    ['ame ga futte iru.', 'futte', /furu.*futte \+ iru/i],
    ['tsuki ga kirei da.', 'kirei', /beautiful.*na-adjective.*plain copula/i],
  ] })),
];

for (const { size, checks } of specs) {
  test(`${size}-word default deck preserves its contextual meanings through import and export`, () => {
    const source = JSON.parse(fs.readFileSync(path.join(__dirname, `../decks/english/most-common-${size}.json`), 'utf8'));
    const imported = prepareDefaultDeck(source, size, index => String(index));
    const roundTrip = parseImportedDeck(JSON.parse(serializeDeck(imported, 'test')), index => String(index));
    for (const [sentence, token, expected] of checks) {
      const example = roundTrip.flatMap(card => card.examples).find(row => row.romaji === sentence);
      assert(example, `${size}: missing ${sentence}`);
      const word = example.wordMeanings.find(row => row.romaji === token);
      assert(word, `${size}: missing ${token}`);
      assert.match(word.meaning, expected, `${size}: ${sentence}`);
    }
  });
}
