// Build every Spanish starter deck as an exact prefix of the master translation.
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { explainSuruComponents } from "./suru-tip-components.mjs";
import { applyLearnerGrammarTips } from "./learner-grammar-tips.mjs";
import { normalizeTopicParticleRomaji } from "./topic-particle-romaji.mjs";
const suruComponents = JSON.parse(readFileSync(new URL("./suru-components.json", import.meta.url), "utf8"));
const root = new URL("../decks/", import.meta.url);
const read = (name) => JSON.parse(readFileSync(new URL(name, root), "utf8"));
const source = read("english/most-common-2000.json");
const draft = read("source-data/spanish-deck-draft.json");
const reviewed = read("source-data/spanish-reviewed-100.json");
const editorial = JSON.parse(readFileSync(new URL("./default-spanish-editorial.json", import.meta.url), "utf8"));
const edits = new Map(editorial.map(edit => [edit.rank, edit]));
if (edits.size !== editorial.length || editorial.some(edit => !Number.isInteger(edit.rank) || edit.rank < 101 || edit.rank > 2000))
  throw new Error("Invalid Spanish editorial rank.");
if (source.cards.length !== 2000 || draft.cards.length !== 2000) throw new Error("Expected 2,000 cards.");
const wordCorrections = {
  "fushi|fushi": "nudo (del bambú)",
  "sozai|karui": "ligero",
};

function cleanGloss(value) {
  const gloss = value.trim().replace(/[,;]\s*$/, "");
  const parts = gloss.split(/\s*[,;]\s*(?![^()]*\))/);
  const unique = new Map();
  for (const part of parts) {
    const key = part.toLocaleLowerCase("es");
    if (!unique.has(key)) unique.set(key, part);
  }
  return parts.length === unique.size ? gloss : [...unique.values()].join(", ");
}

draft.cards.splice(0, 100, ...reviewed.cards);
for (const [index, card] of draft.cards.entries()) {
  const original = source.cards[index];
  const edit = edits.get(index + 1);
  if (card.japanese !== original.japanese || card.hiragana !== original.hiragana) throw new Error(`Changed Japanese at ${index}.`);
  if (edit && (edit.japanese !== card.japanese || edit.exampleHiragana !== card.examples[0].hiragana))
    throw new Error(`Stale Spanish edit at card ${index + 1}: ${card.japanese}`);
  if (index >= 100) card.english = edit?.gloss || cleanGloss(card.english);
  if (!card.english.trim()) throw new Error(`Missing meaning at ${index}.`);
  for (const [j, example] of card.examples.entries()) {
    const before = original.examples[j];
    normalizeTopicParticleRomaji(example);
    // Match the source by spelling, since its learner pass may have split tokens.
    const unsplit = {wordMeanings: example.wordMeanings.map(word=>({meaning:
      before.wordMeanings.find(w=>w.romaji===word.romaji)?.meaning ||
      before.wordMeanings.find(w=>w.meaning.includes('Base compound:') && word.romaji.startsWith(w.romaji))?.meaning || ''}))};
    explainSuruComponents(example, suruComponents, "es", unsplit);
    applyLearnerGrammarTips(example, "es", suruComponents, before.wordMeanings);
    if (index >= 100) {
      if (/^To [a-z]/.test(before.english)) example.english = example.english.replace(/^para /i, "");
      example.english = example.english.replace(/^\p{Ll}/u, first => first.toLocaleUpperCase("es"));
    }
    if (edit?.translation) example.english = edit.translation;
    if (example.romaji !== before.romaji || example.hiragana !== before.hiragana) throw new Error(`Changed example at ${index}.`);
    if (!example.english.trim() || example.wordMeanings.length !== before.wordMeanings.length) throw new Error(`Missing translation at ${index}.`);
    for (const [k, word] of example.wordMeanings.entries()) {
      const correction = wordCorrections[`${card.japanese}|${word.romaji}`];
      if (correction) word.meaning = correction;
      if (!word.meaning.trim() || word.romaji !== before.wordMeanings[k].romaji) throw new Error(`Changed token at ${index}.`);
      if (index < 100) continue;
      const sourceWord = before.wordMeanings[k];
      for (const field of ["entryId", "senseNumber"]) {
        if (sourceWord[field] === undefined) delete word[field];
        else word[field] = sourceWord[field];
      }
      word.meaning = word.meaning.replace(/\b(c|C)opula\b/g, "$1ópula")
        .replace(/(\bde [a-z']+ \()a (?=\p{L}+(?:ar|er|ir)(?:\b|se\b))/giu, "$1")
        .replace(/\bpresente formal\b/g, "forma no pasada de cortesía");
      if (word.romaji === "kono" && /^(?:esto|esto\.)$/i.test(word.meaning)) word.meaning = "este; esta";
      if (word.romaji === "sono" && /^que$/i.test(word.meaning)) word.meaning = "ese; esa";
      if (word.romaji === "ano" && /^que$/i.test(word.meaning)) word.meaning = "aquel; aquella";
      if (/^like\b/.test(sourceWord.meaning) && /^como\b/i.test(word.meaning))
        word.meaning = word.meaning.replace(/^como\b/i, "gustar");
      const annotated = edit?.annotations?.[k];
      if (annotated) {
        if (annotated[0] !== word.romaji || !annotated[1]?.trim())
          throw new Error(`Stale Spanish annotation at card ${index + 1}, token ${k}.`);
        word.meaning = annotated[1];
      }
    }
    if (index >= 100) explainSuruComponents(example, suruComponents, "es", before);
    if (edit?.annotations && Object.keys(edit.annotations).some(k => !example.wordMeanings[k]))
      throw new Error(`Unknown Spanish annotation position at card ${index + 1}.`);
  }
}
for (const count of [50, 100, 500, 1000, 2000]) {
  const deck = { ...draft, name: `Más comunes - ${count.toLocaleString("es-ES")}`,
    source: `${source.source} Spanish: OPUS-MT-tc-big-en-es candidates with grammar templates and editorial corrections; see SOURCES.md.`,
    cards: draft.cards.slice(0, count) };
  writeFileSync(new URL(`spanish/most-common-${count}-es.json`, root), `${JSON.stringify(deck, null, 2)}\n`);
}
const sourceHash = createHash("sha256").update(JSON.stringify(source.cards)).digest("hex");
writeFileSync(new URL("source-data/spanish-build-report.json", root), `${JSON.stringify({sourceHash, cards: 2000,
  examples: draft.cards.reduce((n,c) => n+c.examples.length,0),
  annotations: draft.cards.reduce((n,c) => n+c.examples.reduce((n,e)=>n+e.wordMeanings.length,0),0),
  sizes: [50,100,500,1000,2000],
  editorialCards: editorial.length,
  review: "First 100 manually translated. Cards 101–2,000 use machine-assisted drafts with grammar templates and source-based editorial corrections tracked by card."}, null, 2)}\n`);
