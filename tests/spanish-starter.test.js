const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { prepareDefaultDeck, serializeDeck, parseImportedDeck } = require("../deck-core.js");

const root = join(__dirname, "..");
const read = (file) => JSON.parse(readFileSync(join(root, "decks", file), "utf8"));

for (const count of [50, 100, 500, 1000, 2000]) test(`${count}-card Spanish starter preserves Japanese text and has complete translations`, () => {
  const english = read(`english/most-common-${count}.json`);
  const spanish = read(`spanish/most-common-${count}-es.json`);
  assert.equal(spanish.cards.length, count);
  for (let i = 0; i < count; i++) {
    const original = english.cards[i];
    const translated = spanish.cards[i];
    assert.equal(translated.japanese, original.japanese);
    assert.equal(translated.hiragana, original.hiragana);
    assert.ok(translated.english.trim());
    const example = translated.examples[0];
    assert.equal(example.romaji, original.examples[0].romaji);
    assert.equal(example.hiragana, original.examples[0].hiragana);
    assert.ok(example.english.trim());
    assert.equal(example.wordMeanings.length, original.examples[0].wordMeanings.length);
    example.wordMeanings.forEach((word, index) => {
      const englishWord = original.examples[0].wordMeanings[index];
      assert.equal(word.romaji, englishWord.romaji);
      assert.equal(word.entryId, englishWord.entryId);
      assert.equal(word.senseNumber, englishWord.senseNumber);
      assert.ok(word.meaning.trim());
      assert.doesNotMatch(word.meaning, /\b(polite|compound|marker|adjective|continuing)\b|-te form/);
    });
  }
  const cards = prepareDefaultDeck(spanish, count, (i) => String(i));
  const imported = parseImportedDeck(JSON.parse(serializeDeck(cards, "Spanish")), (i) => String(i));
  assert.equal(imported[0].meanings[0], "nominalizador");
  assert.equal(imported[0].examples[0].english, "Quiero el rojo.");
  assert.equal(imported[0].examples[0].wordMeanings[0].meaning, "rojo");
});

test("every Spanish deck is an exact prefix of the translated 2,000-card deck", () => {
  const entries = read("manifest.json").decks;
  assert.equal(entries[0].spanishFile, "spanish/most-common-50-es.json");
  assert.equal(entries[1].spanishFile, "spanish/most-common-100-es.json");
  const master = read("spanish/most-common-2000-es.json").cards;
  for (const entry of entries) {
    assert.equal(entry.spanishFile, `spanish/most-common-${entry.count}-es.json`);
    assert.deepEqual(read(entry.spanishFile).cards, master.slice(0, entry.count));
  }
});

test("reviewed homographs and sentences use their contextual Spanish meanings", () => {
  const cards = read("spanish/most-common-2000-es.json").cards;
  const card = (key) => cards.find((row) => row.japanese === key);
  assert.equal(card("toushu").english, "lanzador (béisbol)");
  assert.equal(card("eigo").english, "inglés");
  assert.equal(card("eigo").examples[0].english, "Estudiar inglés.");
  assert.equal(card("tsutaeru").examples[0].wordMeanings.find(word => word.romaji === "tsutae").entryId, "01220_tsutaeru");
  assert.equal(card("taiwa").examples[0].wordMeanings.find(word => word.romaji === "tsuzukeru").entryId, "01231_tsuzukeru");
  assert.match(card("shoubou").examples[0].wordMeanings.find(word => word.romaji === "kunren").meaning, /^simulacro/);
  assert.equal(card("seiki").examples[0].wordMeanings[0].meaning, "siglo XXI");
  const deadline = card("getsumatsu").examples[0];
  assert.equal(deadline.romaji, "getsumatsu made ni teishutsushite kudasai.");
  assert.match(deadline.wordMeanings[3].meaning, /^entregar \(forma en -te de teishutsu suru/);
  assert.equal(card("enshutsu").examples[0].english, "La obra estuvo muy bien puesta en escena.");
  assert.equal(card("ginkou").examples[0].english, "¿Hasta qué hora está abierto el banco?");
  assert.equal(card("sozai").examples[0].wordMeanings.find((w) => w.romaji === "karui").meaning, "ligero");
  assert.equal(card("fushi").examples[0].wordMeanings.find((w) => w.romaji === "fushi").meaning, "nudo del bambú");
  assert.equal(card("tsutome").examples[0].wordMeanings.find((w) => w.romaji === "tsutome").meaning, "deber, obligación");
  assert.equal(card("kunren").examples[0].wordMeanings.find((w) => w.romaji === "kunren").meaning, "simulacro, ejercicio de práctica");
  assert.equal(card("jushou").examples[0].wordMeanings[0].meaning, "Premio Nobel");
});
