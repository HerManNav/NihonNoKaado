import { readFile, writeFile } from "node:fs/promises";
import { gunzipSync, gzipSync } from "node:zlib";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { generateInflections } from "./japanese-inflections.mjs";
import exampleSearch from "../example-search.js";

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const projectDirectory = path.resolve(scriptDirectory, "..");
const sourceFile = process.argv[2] || path.join(projectDirectory, "decks", "source-data", "jmdict-eng-3.6.2+20261102210542.json.tgz");
const outputFile = process.argv[3] || path.join(projectDirectory, "decks", "romaji-english-jmdict-2026-11-02.json.gz");
const glossLanguage = process.argv[4] || "eng";
if (!["eng", "spa"].includes(glossLanguage)) throw new Error("Expected JMdict language eng or spa.");
const supplementFile = process.argv[5];
if (supplementFile && glossLanguage !== "spa") throw new Error("Lookup additions are for Spanish only.");
const frequencyFile = path.join(projectDirectory, "decks", "source-data", "ja_full-OpenSubtitles2018.txt");
const learnerIndexFile = path.join(projectDirectory, "decks", "source-data", "tkg-entries-index-32c267cb.json");

const kanaToRomaji = {
  きゃ: "kya", きゅ: "kyu", きょ: "kyo", ぎゃ: "gya", ぎゅ: "gyu", ぎょ: "gyo",
  しゃ: "sha", しゅ: "shu", しょ: "sho", じゃ: "ja", じゅ: "ju", じょ: "jo",
  ちゃ: "cha", ちゅ: "chu", ちょ: "cho", にゃ: "nya", にゅ: "nyu", にょ: "nyo",
  ひゃ: "hya", ひゅ: "hyu", ひょ: "hyo", びゃ: "bya", びゅ: "byu", びょ: "byo",
  ぴゃ: "pya", ぴゅ: "pyu", ぴょ: "pyo", みゃ: "mya", みゅ: "myu", みょ: "myo",
  りゃ: "rya", りゅ: "ryu", りょ: "ryo",
  あ: "a", い: "i", う: "u", え: "e", お: "o",
  か: "ka", き: "ki", く: "ku", け: "ke", こ: "ko", が: "ga", ぎ: "gi", ぐ: "gu", げ: "ge", ご: "go",
  さ: "sa", し: "shi", す: "su", せ: "se", そ: "so", ざ: "za", じ: "ji", ず: "zu", ぜ: "ze", ぞ: "zo",
  た: "ta", ち: "chi", つ: "tsu", て: "te", と: "to", だ: "da", ぢ: "ji", づ: "zu", で: "de", ど: "do",
  な: "na", に: "ni", ぬ: "nu", ね: "ne", の: "no", は: "ha", ひ: "hi", ふ: "fu", へ: "he", ほ: "ho",
  ば: "ba", び: "bi", ぶ: "bu", べ: "be", ぼ: "bo", ぱ: "pa", ぴ: "pi", ぷ: "pu", ぺ: "pe", ぽ: "po",
  ま: "ma", み: "mi", む: "mu", め: "me", も: "mo", や: "ya", ゆ: "yu", よ: "yo",
  ら: "ra", り: "ri", る: "ru", れ: "re", ろ: "ro", わ: "wa", ゐ: "wi", ゑ: "we", を: "o", ん: "n",
  ゔ: "vu", ぁ: "a", ぃ: "i", ぅ: "u", ぇ: "e", ぉ: "o", ゃ: "ya", ゅ: "yu", ょ: "yo",
};

function normalizeKana(value) {
  return [...value].map((character) => {
    const code = character.codePointAt(0);
    return code >= 0x30a1 && code <= 0x30f6 ? String.fromCodePoint(code - 0x60) : character;
  }).join("");
}

function kanaToHepburn(value) {
  const kana = normalizeKana(value);
  let result = "";
  for (let index = 0; index < kana.length;) {
    const pair = kana.slice(index, index + 2);
    if (kanaToRomaji[pair]) {
      result += kanaToRomaji[pair];
      index += 2;
      continue;
    }
    const character = kana[index];
    if (character === "っ") {
      const upcoming = kanaToRomaji[pair[1]] || kanaToRomaji[kana.slice(index + 1, index + 3)] || "";
      result += upcoming.startsWith("ch") ? "t" : (upcoming[0] || "");
      index += 1;
      continue;
    }
    if (character === "ー") {
      const lastVowel = result.match(/[aeiou](?!.*[aeiou])/i)?.[0];
      result += lastVowel || "";
      index += 1;
      continue;
    }
    result += kanaToRomaji[character] || "";
    index += 1;
  }
  return result.toLowerCase();
}

async function readJmdict(filePath) {
  if (!filePath.endsWith(".tgz")) return JSON.parse(await readFile(filePath, "utf8"));

  const archive = gunzipSync(await readFile(filePath));
  for (let offset = 0; offset + 512 <= archive.length;) {
    const name = archive.toString("utf8", offset, offset + 100).replace(/\0.*$/, "");
    if (!name) break;
    const sizeField = archive.toString("utf8", offset + 124, offset + 136).replace(/\0.*$/, "").trim();
    const size = Number.parseInt(sizeField || "0", 8);
    const dataOffset = offset + 512;
    if (name.endsWith(".json")) return JSON.parse(archive.toString("utf8", dataOffset, dataOffset + size));
    offset = dataOffset + Math.ceil(size / 512) * 512;
  }
  throw new Error(`No JSON deck found in ${filePath}`);
}

function frequencyRank(tags) {
  const values = new Set(tags || []);
  const nf = [...values].map((tag) => /^nf(\d{2})$/.exec(tag)?.[1]).filter(Boolean).map(Number);
  const categoryRank = values.has("news1") ? 0 : values.has("ichi1") ? 1 : values.has("spec1") ? 2 : values.has("gai1") ? 3 : 4;
  return [categoryRank, nf.length ? Math.min(...nf) : 99];
}

function wordRank(word, reading, pos) {
  const readingTags = reading.tags || [];
  const commonReading = reading.common ? 1000 : 0;
  const commonKanji = (word.kanji || []).some((kanji) => kanji.common
    && (reading.appliesToKanji || []).some((form) => form === "*" || form === kanji.text)) ? 200 : 0;
  const allTags = [...readingTags, ...(word.kanji || []).flatMap((kanji) => kanji.tags || [])];
  const [categoryRank, nfRank] = frequencyRank(allTags);
  const grammar = pos.has("vs-i") || pos.has("vs-s") ? 60000 : pos.has("prt") ? 50000 : pos.has("pn") ? 30000 : pos.has("vk") ? 20000
    : pos.has("cop") || pos.has("aux-v") ? 10000 : 0;
  const spellings = (word.kanji || []).map((form) => form.text)
    .filter((form) => (reading.appliesToKanji || []).some((allowed) => allowed === "*" || allowed === form));
  if (!spellings.length) spellings.push(reading.text);
  // The TKG basic/core tiers identify ordinary learner vocabulary by both
  // spelling and reading. This resolves frequent romaji homographs that
  // JMdict entry flags and unsensed surface counts cannot distinguish.
  const learnerBonus = Math.max(0, ...spellings.map((form) =>
    learnerTierBonus.get(`${normalizeKana(reading.text)}\0${form}`) || 0));
  const corpusCount = Math.max(0, ...spellings.map((form) => {
    const exact = frequencyCounts.get(form) || 0;
    const stem = form.replace(/[ぁ-ゖ]+$/u, "");
    return Math.max(exact, stem !== form ? frequencyCounts.get(stem) || 0 : 0);
  }));
  const corpusWeight = Math.min(2500, Math.round(Math.log1p(corpusCount) * 200));
  return learnerBonus + grammar + commonReading + commonKanji + corpusWeight + (4 - categoryRank) * 20 + (99 - nfRank);
}

const learnerIndex = JSON.parse(await readFile(learnerIndexFile, "utf8"));
const learnerTierBonus = new Map();
for (const entry of learnerIndex.entries || []) {
  const bonus = entry.vocabulary_tier === "basic" ? 30000
    : entry.vocabulary_tier === "core" ? 6000 : 0;
  if (!bonus || !entry.reading || !entry.headword) continue;
  const key = `${normalizeKana(entry.reading)}\0${entry.headword}`;
  learnerTierBonus.set(key, Math.max(bonus, learnerTierBonus.get(key) || 0));
}
const frequencyCounts = new Map((await readFile(frequencyFile, "utf8")).trim().split(/\r?\n/).map((line) => {
  const split = line.lastIndexOf(" ");
  return [line.slice(0, split), Number(line.slice(split + 1)) || 0];
}));
const source = await readJmdict(sourceFile);
const supplement = supplementFile ? JSON.parse(gunzipSync(await readFile(supplementFile))) : null;
if (supplement && (supplement.format !== 1 || !Array.isArray(supplement.words) || !supplement.sources)) {
  throw new Error("Invalid Spanish lookup additions.");
}
const nativeWords = source.words || [];
const pinnedEnglish = glossLanguage === "eng" && source.dictDate === "2026-11-02";
const editorialFile = supplement ? "spanish-lookup-editorial.json" : pinnedEnglish ? "english-lookup-editorial.json" : "";
const editorial = editorialFile ? JSON.parse(await readFile(new URL(editorialFile, import.meta.url), "utf8")) : {};
const nativeGlossEdits = pinnedEnglish ? {
  houteisokudo: {gloss: "statutory speed limit (the default when no speed limit is posted)", replaceJmdictGloss: {
    entryId: "2839237",
    text: "default legal speed limit (in Japan, 60 km/h for cars on ordinary roads, 100 km/h on highways)",
    discard: ["national speed limit"],
  }},
  zeiritsu: {gloss: "tax rate", replaceJmdictGloss: {entryId: "1382210", text: "tariff"}},
  shoumikigen: {gloss: "best-before date", replaceJmdictGloss: {entryId: "1351980", text: "best-before date (on food)",
    discard: ["use-by date", "expiry date", "expiration date"]}},
} : editorial;
for (const [romaji, {gloss, replaceJmdictGloss}] of Object.entries(nativeGlossEdits)) {
  if (!replaceJmdictGloss) continue;
  const {entryId, text, discard = [], substitutions = {}} = replaceJmdictGloss;
  const word = nativeWords.find(candidate => candidate.id === entryId);
  const edits = Object.entries(substitutions);
  const replacements = new Map([[text, gloss], ...edits]);
  const originals = new Set([...replacements.keys(), ...discard]);
  const originalGlosses = word?.sense.flatMap(sense => sense.gloss)
    .filter(candidate => candidate.lang === glossLanguage && originals.has(candidate.text));
  if ([...replacements.values()].some(replacement => !replacement?.trim())
      || !word?.kana.length || word.kana.some(reading => exampleSearch.romanizeReading(reading.text) !== romaji)
      || originals.size !== discard.length + edits.length + 1 || originalGlosses.length !== originals.size
      || new Set(originalGlosses.map(candidate => candidate.text)).size !== originals.size)
    throw new Error(`Invalid native ${glossLanguage} gloss replacement: ${romaji} (${entryId}).`);
  for (const sense of word.sense) sense.gloss = sense.gloss.filter(candidate =>
    candidate.lang !== glossLanguage || !discard.includes(candidate.text));
  for (const candidate of originalGlosses) candidate.text = replacements.get(candidate.text) ?? candidate.text;
}
const sourceWords = supplement ? [...nativeWords, ...supplement.words] : nativeWords;
const nativeKeys = supplement ? new Set() : null;
const nativeLegacyKeys = new Set();
const legacyReadings = new Map();
const readingKey = /^[a-z]+(?:'[a-z]+)*$/;
const candidates = Object.create(null);
const headCandidates = Object.create(null);
const lemmaCandidates = Object.create(null);
const groupHeads = Object.create(null);
const nounKeys = new Set();
const pronounKeys = new Set();
// -tachi, -ra, and -gata refer to groups of animate beings. JMdict has no
// animacy tag, so admit only head glosses that clearly name people or animals.
const personGloss = glossLanguage === "spa" ? /^(?:yo|tú|usted(?:es)?|él|ella(?:s)?|ellos|nosotr[oa]s|persona|gente|humano|niñ[oa]|bebé|adult[oa]|hombre|mujer|madre|padre|herman[oa]|hij[oa]|amig[oa]|estudiante|maestr[oa]|profesor|profesora|doctor|médic[oa]|enfermer[oa]|trabajador|empleado|cliente|invitado|compañero|vecino|abuel[oa]|tí[oa]|prim[oa]|espos[oa]|policía|soldado|presidente|rey|reina)(?!\p{L})/iu
  : /^(?:I|you|he|she|we|they|person|people|human|child|children|baby|adult|man|woman|men|women|boy|girl|mother|father|parent|brother|sister|son|daughter|friend|student|teacher|instructor|doctor|nurse|worker|employee|customer|guest|colleague|neighbor|neighbour|grandmother|grandfather|uncle|aunt|cousin|husband|wife|police officer|soldier|president|king|queen|prince|princess|gentleman|lady)(?:\b|$)/i;
const animalGloss = glossLanguage === "spa" ? /^(?:animal|gat[oa]|perr[oa]|ave|pájaro|mascota|caballo|vaca|cerdo|oveja|cabra|conejo|ratón|rata|león|tigre|oso|lobo|zorro|ciervo|mono|pez|insecto)(?!\p{L})/iu
  : /^(?:animal|cat|dog|bird|pet|horse|cow|pig|sheep|goat|rabbit|mouse|rat|lion|tiger|bear|wolf|fox|deer|monkey|fish|insect)(?:\b|$)/i;
const inflectableTags = new Set([
  "v1", "v1-s", "v5u", "v5u-s", "v5k", "v5k-s", "v5g", "v5s", "v5t", "v5n", "v5b", "v5m", "v5r", "v5r-i", "v5aru",
  "vs-i", "vs-s", "vs", "vk", "adj-i", "adj-ix", "adj-na", "cop",
]);
for (const [wordIndex, word] of sourceWords.entries()) {
  const supplemental = wordIndex >= nativeWords.length;
  for (const reading of word.kana || []) {
    const legacy = kanaToHepburn(reading.text);
    const spelling = exampleSearch.romanizeReading(reading.text);
    const romaji = readingKey.test(spelling) ? spelling : legacy;
    if (!readingKey.test(romaji)) continue;
    if (supplemental && nativeKeys.has(romaji)) continue;
    const kanji = reading.appliesToKanji?.includes("*") ? word.kanji?.map(form => form.text) : reading.appliesToKanji;
    const senses = (word.sense || []).filter(sense =>
      (!sense.appliesToKana?.length || sense.appliesToKana.includes("*") || sense.appliesToKana.includes(reading.text))
      && (!sense.appliesToKanji?.length || sense.appliesToKanji.includes("*")
        || kanji?.some(spelling => sense.appliesToKanji.includes(spelling))));
    const glosses = senses.flatMap(sense => sense.gloss || [])
      .filter(gloss => gloss.lang === glossLanguage && gloss.text?.trim())
      .map(gloss => gloss.text.trim());
    if (!glosses.length) continue;
    const posTags = new Set(senses.flatMap(sense => sense.partOfSpeech || []));
    const rank = wordRank(word, reading, posTags);
    const isParticle = posTags.has("prt");
    const aliases = new Set([romaji]);
    const normalizedReading = normalizeKana(reading.text);
    if (isParticle && normalizedReading === "は") aliases.add("wa");
    if (isParticle && normalizedReading === "へ") aliases.add("e");
    if (isParticle && normalizedReading === "を") aliases.add("wo");
    if (legacy !== romaji && readingKey.test(legacy)) {
      if (!legacyReadings.has(legacy)) legacyReadings.set(legacy, new Set());
      legacyReadings.get(legacy).add(romaji);
      if (!supplemental) nativeLegacyKeys.add(legacy);
    }
    if (supplemental) {
      for (const alias of aliases) if (nativeKeys.has(alias)) aliases.delete(alias);
    } else if (nativeKeys) {
      for (const alias of aliases) nativeKeys.add(alias);
    }
    if (posTags.has("n")) nounKeys.add(romaji);
    if (posTags.has("pn")) pronounKeys.add(romaji);
    if (posTags.has("n") || posTags.has("pn")) {
      const gloss = glosses[0];
      const kind = personGloss.test(gloss) ? "person" : animalGloss.test(gloss) ? "animal" : "";
      if (kind && (!groupHeads[romaji] || rank > groupHeads[romaji][1])) {
        groupHeads[romaji] = [gloss, rank, kind];
      }
    }
    for (const tag of posTags) {
      if (inflectableTags.has(tag)) (lemmaCandidates[romaji] ||= []).push([tag, glosses[0], rank]);
    }
    for (const alias of aliases) {
      const score = rank + (alias !== romaji && isParticle ? 60000 : 0);
      (headCandidates[alias] ||= []).push({ text: glosses[0], score, id: Number(word.id) || 0 });
    }
    for (const [senseIndex, sense] of senses.entries()) {
      for (const gloss of sense.gloss || []) {
        if (gloss.lang !== glossLanguage || !gloss.text.trim()) continue;
        for (const alias of aliases) {
          const entry = candidates[alias] ||= [];
          const score = rank + (alias !== romaji && isParticle ? 60000 : 0);
          entry.push({ text: gloss.text.trim(), score, senseIndex, id: Number(word.id) || 0 });
        }
      }
    }
  }
}

let reviewedReadings = 0;
let preferredMeanings = 0;
if (editorialFile) {
  const entries = new Map(learnerIndex.entries.map(entry => [entry.id, entry]));
  const editorialVerbClasses = {v1: "verb-ichidan", v5k: "verb-godan", v5g: "verb-godan", v5s: "verb-godan", v5m: "verb-godan", v5b: "verb-godan",
    v5r: "verb-godan", v5t: "verb-godan", v5u: "verb-godan", v5aru: "verb-godan", vk: "verb-irregular",
    "adj-i": "adjective-i", "adj-ix": "adjective-i", "adj-na": "adjective-na", cop: "auxiliary"};
  for (const [romaji, review] of Object.entries(editorial)) {
    const present = Boolean(candidates[romaji]);
    const reviews = Array.isArray(review) ? review : [review];
    if (!reviews.length || new Set(reviews.map(row => row.source)).size !== reviews.length)
      throw new Error(`Duplicate or empty reviewed ${glossLanguage} entries: ${romaji}.`);
    for (const {source: entryId, gloss, preferred, inflection, suruGloss} of reviews) {
      const entry = entries.get(entryId);
      if (!entry || exampleSearch.romanizeReading(entry.reading) !== romaji || !readingKey.test(romaji) || !gloss?.trim())
        throw new Error(`Invalid reviewed ${glossLanguage} reading: ${romaji} (${entryId}).`);
      if (inflection && !entry.pos_tags?.includes(editorialVerbClasses[inflection]))
        throw new Error(`Invalid reviewed ${glossLanguage} inflection: ${romaji} (${entryId}, ${inflection}).`);
      if (suruGloss && (!entry.pos_tags?.includes("verb-suru") || !suruGloss.trim()))
        throw new Error(`Invalid reviewed ${glossLanguage} suru verb: ${romaji} (${entryId}).`);
      if (present && !preferred) continue;

      const sourceRank = wordRank({kanji: [{text: entry.headword}]},
        {text: entry.reading, appliesToKanji: ["*"], common: entry.vocabulary_tier === "basic"},
        new Set(inflection ? [inflection] : []));
      const nativeScore = present ? Math.max(...headCandidates[romaji].map(head => head.score)) : 0;
      const score = present ? Math.max(sourceRank, nativeScore) + 1 : sourceRank;
      const alreadyFirst = present && headCandidates[romaji].some(head => head.score === nativeScore && head.text === gloss);
      if (!alreadyFirst) {
        (candidates[romaji] ||= []).push({text: gloss, score, senseIndex: 0, id: 0});
        (headCandidates[romaji] ||= []).push({text: gloss, score, id: 0});
      }
      const noun = entry.pos_tags?.includes("noun");
      const pronoun = entry.pos_tags?.includes("pronoun");
      if (noun) nounKeys.add(romaji);
      if (pronoun) pronounKeys.add(romaji);
      if (noun || pronoun) {
        const kind = personGloss.test(gloss) ? "person" : animalGloss.test(gloss) ? "animal" : "";
        if (kind && (!groupHeads[romaji] || score > groupHeads[romaji][1])) groupHeads[romaji] = [gloss, score, kind];
      }
      if (inflection) (lemmaCandidates[romaji] ||= []).push([inflection, gloss, score]);
      if (entry.pos_tags?.includes("verb-suru")) {
        const completeExpression = entry.pos_tags.includes("expression") && romaji.endsWith("suru");
        const lemma = completeExpression ? ["vs-i", suruGloss || gloss, score]
          : suruGloss ? ["vs", suruGloss, score, gloss] : ["vs", gloss, score];
        (lemmaCandidates[romaji] ||= []).push(lemma);
      }
      if (present && !alreadyFirst) preferredMeanings++;
    }
    if (!present && candidates[romaji]) reviewedReadings++;
  }
}

// Keep earlier spellings available wherever a real reading does not already
// own that spelling. For example, きにゅう owns kinyuu and きんゆう owns kin'yuu.
for (const [legacy, readings] of legacyReadings) {
  if (candidates[legacy]) continue;
  for (const romaji of readings) {
    (candidates[legacy] ||= []).push(...candidates[romaji]);
    (headCandidates[legacy] ||= []).push(...headCandidates[romaji]);
    if (lemmaCandidates[romaji]) (lemmaCandidates[legacy] ||= []).push(...lemmaCandidates[romaji]);
    if (nounKeys.has(romaji)) nounKeys.add(legacy);
    if (pronounKeys.has(romaji)) pronounKeys.add(legacy);
    const group = groupHeads[romaji];
    if (group && (!groupHeads[legacy] || group[1] > groupHeads[legacy][1])) groupHeads[legacy] = group;
  }
}

const lookup = Object.create(null);
for (const [romaji, entries] of Object.entries(candidates)) {
  entries.sort((left, right) => right.score - left.score || left.senseIndex - right.senseIndex || right.id - left.id);
  lookup[romaji] = [...new Set(entries.map((entry) => entry.text))];
}
const heads = Object.create(null);
for (const [romaji, entries] of Object.entries(headCandidates)) {
  entries.sort((left, right) => right.score - left.score || right.id - left.id);
  const seen = new Set();
  heads[romaji] = entries.filter((entry) => {
    if (seen.has(entry.text)) return false;
    seen.add(entry.text);
    return true;
  }).map((entry) => [entry.text, entry.score]);
}
const lemmas = Object.create(null);
for (const [romaji, entries] of Object.entries(lemmaCandidates)) {
  entries.sort((left, right) => right[2] - left[2]);
  const seen = new Set();
  lemmas[romaji] = entries.filter((entry) => {
    const key = `${entry[0]}\0${entry[1]}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

const templates = [
  ["v1", "ru"], ["v1-s", "ru"], ["v5u", "u"], ["v5u-s", "u"], ["v5k", "ku"], ["v5k-s", "ku"],
  ["v5g", "gu"], ["v5s", "su"], ["v5t", "tsu"], ["v5n", "nu"], ["v5b", "bu"], ["v5m", "mu"],
  ["v5r", "ru"], ["v5r-i", "ru"], ["v5aru", "ru"], ["vs-i", "suru"], ["vs-s", "suru"], ["vs", ""], ["vk", "kuru"],
  ["adj-i", "i"], ["adj-ix", "i"], ["adj-na", ""],
];
const formRules = [];
const ruleKeys = new Set();
for (const [tag, lemmaSuffix] of templates) {
  for (const form of generateInflections(`zzzz${lemmaSuffix}`, [tag])) {
    if (!form.romaji.startsWith("zzzz")) continue;
    const formSuffix = form.romaji.slice(4);
    const key = `${formSuffix}\0${lemmaSuffix}\0${tag}\0${form.label}`;
    if (ruleKeys.has(key)) continue;
    ruleKeys.add(key);
    formRules.push([formSuffix, lemmaSuffix, tag, form.label]);
  }
}
formRules.sort((left, right) => right[0].length - left[0].length);

const irregularForms = Object.create(null);
for (const lemma of ["ii", "aru", "gozaru", "da", "desu"]) {
  for (const [tag, gloss, score] of lemmas[lemma] || []) {
    for (const form of generateInflections(lemma, [tag])) {
      (irregularForms[form.romaji] ||= []).push([form.label, lemma, gloss, score + 100]);
    }
  }
}

const payload = JSON.stringify({
  source: "JMdict (EDRDG), distributed as jmdict-simplified 3.6.2",
  ...(glossLanguage === "spa" && { language: "es" }),
  ...(supplement && { lookupAdditions: {
    readings: Object.keys(lookup).filter(key => !nativeKeys.has(key) && !nativeLegacyKeys.has(key)).length,
    reviewedReadings,
    preferredMeanings,
    sources: supplement.sources,
  } }),
  frequencySource: "FrequencyWords Japanese OpenSubtitles 2018",
  learnerTierSource: "TKG Japanese-English Learner's Deck basic/core tiers (commit 32c267cbfa7756a2e3542657772759d92d4e2420)",
  dictDate: source.dictDate,
  format: 5,
  lookup,
  heads,
  lemmas,
  formRules,
  irregularForms,
  groupHeads,
  nounKeys: [...nounKeys],
  pronounKeys: [...pronounKeys],
});
const compressed = gzipSync(payload, { level: 9 });
await writeFile(outputFile, compressed);
const meaningCount = Object.values(lookup).reduce((total, meanings) => total + meanings.length, 0);
console.log(`Wrote ${Object.keys(lookup).length.toLocaleString()} romaji keys, ${meaningCount.toLocaleString()} distinct glosses, ${Object.keys(lemmas).length.toLocaleString()} inflectable lemmas, and ${formRules.length} form rules; ${Buffer.byteLength(payload).toLocaleString()} bytes JSON, ${compressed.byteLength.toLocaleString()} bytes gzip.`);
