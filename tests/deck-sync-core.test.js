const test = require("node:test");
const assert = require("node:assert/strict");
const { identifyCards, isSyncId, snapshot, recordChanges, merge, materialize, validate } = require("../deck-sync-core.js");

const deckId = "custom:shared-deck";

function card(id, japanese, hiragana, meaning, example) {
  return {
    id, japanese, hiragana, english: meaning, meanings: [meaning],
    examples: [example || { romaji: "", hiragana: "", english: "" }],
  };
}

test("seed identities match across installations and distinguish duplicate headwords", () => {
  const first = [card("random-a", "MIZU", "みず", "water"), card("random-b", "mizu", "みず", "flood water")];
  const second = first.map((item, index) => ({ ...item, id: `other-${index}` }));
  assert.deepEqual(snapshot(deckId, first), snapshot(deckId, second));
  const [one, two] = identifyCards(first);
  assert.notEqual(one.syncId, two.syncId);
  assert.equal(identifyCards([one, two], [two])[0].syncId, two.syncId);

  const unusuallyLongHeadword = card("long", "言".repeat(1_100), "げん", "speech");
  const unicodeHeadword = card("unicode", "言\u2028葉", "ことば", "words");
  const longState = snapshot(deckId, [unusuallyLongHeadword, unicodeHeadword]);
  assert.ok(validate(longState));
  assert.ok(isSyncId(materialize(longState)[0].id));
});

test("a portable card identity survives a rename, another device and reuse of the old headword", () => {
  const original = [card("runtime-id", "mizu", "みず", "water")];
  const seed = snapshot(deckId, original);
  const renamed = identifyCards(original, [{ ...original[0], japanese: "omizu" }]);
  const seedCardId = materialize(seed)[0].syncId;
  assert.equal(renamed[0].syncId, seedCardId);

  const portable = identifyCards([{ ...renamed[0], id: "regenerated-id" }]);
  assert.equal(portable[0].syncId, seedCardId);
  const reintroduced = identifyCards(renamed, [...renamed, card("new-id", "mizu", "みず", "water")]);
  assert.notEqual(reintroduced[1].syncId, seedCardId);

  const state = recordChanges(seed, original, reintroduced, "web-A");
  assert.deepEqual(materialize(state).map(({ japanese }) => japanese), ["omizu", "mizu"]);
  assert.ok(validate(state));
});

test("concurrent edits to separate fields merge and keep meaning/example pairs intact", () => {
  const base = identifyCards([card("one", "mizu", "みず", "water")]);
  const seed = snapshot(deckId, base);
  const english = "I'd like some water.";
  const example = {
    romaji: "omizu kudasai", hiragana: "おみずください", english,
    wordMeanings: [
      { romaji: "omizu", meaning: "water", entryId: "00001_mizu", senseNumber: 1 },
      { romaji: "kudasai", meaning: "please give me" },
    ],
  };
  const web = recordChanges(seed, base, [{ ...base[0], japanese: "omizu", hiragana: "おみず" }], "web-A");
  const android = recordChanges(seed, base, [{ ...base[0], english: "drinking water", meanings: ["drinking water"], examples: [example] }], "android-B");
  const merged = merge(web, android);
  assert.deepEqual(merged, merge(android, web));
  assert.deepEqual(merged, merge(merged, web));
  assert.deepEqual(materialize(merged), [{
    id: base[0].syncId, syncId: base[0].syncId, japanese: "omizu", hiragana: "おみず", english: "drinking water",
    meanings: ["drinking water"], examples: [example],
  }]);
  assert.ok(validate(JSON.parse(JSON.stringify(merged))));
  assert.ok(validate(JSON.parse(JSON.stringify(merged, (key, value) => (key === "wordMeanings"
    ? value.map(annotation => Object.fromEntries(Object.entries(annotation).reverse())) : value)))));
});

test("concurrent adds converge, preserve order around existing cards and deduplicate matching new headwords", () => {
  const base = [card("base", "mizu", "みず", "water")];
  const seed = snapshot(deckId, base);
  const first = recordChanges(seed, base, [card("start", "neko", "ねこ", "cat"), ...base], "device-A");
  const second = recordChanges(seed, base, [...base, card("end", "inu", "いぬ", "dog")], "device-B");
  const last = recordChanges(seed, base, [...base, card("also-end", "Inu", "いぬ", "hound")], "device-C");
  const merged = merge(merge(first, second), last);
  assert.deepEqual(merged, merge(last, merge(second, first)));
  assert.deepEqual(materialize(merged).map(({ english }) => english), ["cat", "water", "hound"]);
});

test("deletion wins over stale edits, and re-adding starts a fresh generation", () => {
  const original = card("original", "mizu", "みず", "water");
  const neighbor = card("neighbor", "neko", "ねこ", "cat");
  const base = [original, neighbor];
  const seed = snapshot(deckId, base);
  const deleted = recordChanges(seed, base, [neighbor], "device-A");
  const offlineCards = [original, { ...neighbor, hiragana: "ネコ" }];
  const offline = recordChanges(seed, base, offlineCards, "device-B");
  const withStaleEdit = recordChanges(offline, offlineCards, [{ ...original, hiragana: "ミズ" }, offlineCards[1]], "device-B");
  const merged = merge(deleted, withStaleEdit);
  assert.deepEqual(materialize(merged).map(({ japanese }) => japanese), ["neko"]);
  const syncId = materialize(seed)[0].syncId;
  assert.deepEqual(Object.keys(merged.records[syncId]), ["presence"]);

  const readded = recordChanges(deleted, [neighbor], [neighbor, card("re-added", "mizu", "みづ", "fresh water")], "device-A");
  const resurrected = merge(readded, withStaleEdit);
  assert.deepEqual(materialize(resurrected).map(({ hiragana }) => hiragana), ["ネコ", "みづ"]);
  assert.ok(validate(resurrected));
});

test("loading a saved copy seeds new cards without deleting or overwriting newer synchronized edits", () => {
  const base = [card("one", "mizu", "みず", "water"), card("two", "neko", "ねこ", "cat"), card("three", "inu", "いぬ", "dog")];
  const current = [{ ...base[0], hiragana: "ミズ" }, base[2]];
  const saved = [base[0], base[1], card("four", "hon", "ほん", "book")];
  const state = recordChanges(snapshot(deckId, base), base, current, "web-A");
  const merged = merge(state, snapshot(deckId, saved));
  const byWord = Object.fromEntries(materialize(merged).map((item) => [item.japanese, item]));
  assert.deepEqual(Object.keys(byWord).sort(), ["hon", "inu", "mizu"]);
  assert.equal(byWord.mizu.hiragana, "ミズ");
  assert.throws(() => merge(state, snapshot("unrelated", saved)), /different decks/);
});

test("sync state validation rejects malformed cards, invalid counters and mismatched meaning/example data", () => {
  const original = [card("one", "mizu", "みず", "water")];
  const state = snapshot(deckId, original);
  assert.ok(validate(state));
  assert.equal(recordChanges(state, original, original, "device-A"), state);
  assert.throws(() => recordChanges(state, original, original, undefined), /actor ID/);
  assert.equal(validate({ ...state, version: 2 }), false);

  const cardId = materialize(state)[0].syncId;
  const badContent = structuredClone(state);
  badContent.records[cardId].content[2] = [["water"]];
  assert.equal(validate(badContent), false);
  const badClock = structuredClone(state);
  badClock.records[cardId].japanese[0] = state.clock + 1;
  assert.equal(validate(badClock), false);
});
