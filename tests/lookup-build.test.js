const test = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { readFileSync, mkdtempSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { gunzipSync } = require("node:zlib");
const { findWordMeanings } = require("../word-form-lookup.js");

const root = path.join(__dirname, "..");
const source = path.join(root, "decks/source-data/jmdict-eng-3.6.2+20261102210542.json.tgz");
const frequency = path.join(root, "decks/source-data/ja_full-OpenSubtitles2018.txt");
const learnerIndex = path.join(root, "decks/source-data/tkg-entries-index-32c267cb.json");
const published = path.join(root, "decks/romaji-english-jmdict-2026-11-02.json.gz");
const builder = path.join(root, "scripts/build-romaji-lookup.mjs");
const sha256 = (data) => createHash("sha256").update(data).digest("hex");
const readLookup = file => JSON.parse(gunzipSync(readFileSync(file)));

test("preserved sources reproduce the published lookup without changing either source", { timeout: 30_000 }, () => {
  const sourceBefore = sha256(readFileSync(source));
  const frequencyBefore = sha256(readFileSync(frequency));
  const learnerIndexBefore = sha256(readFileSync(learnerIndex));
  const tempDirectory = mkdtempSync(path.join(tmpdir(), "japan-cards-lookup-"));
  const rebuilt = path.join(tempDirectory, "romaji-english.json.gz");
  try {
    execFileSync(process.execPath, [builder, source, rebuilt], { cwd: root, encoding: "utf8" });
    assert.equal(sha256(gunzipSync(readFileSync(rebuilt))), sha256(gunzipSync(readFileSync(published))));
    assert.equal(sha256(readFileSync(source)), sourceBefore);
    assert.equal(sha256(readFileSync(frequency)), frequencyBefore);
    assert.equal(sha256(readFileSync(learnerIndex)), learnerIndexBefore);
  } finally {
    rmSync(tempDirectory, { recursive: true, force: true });
  }
});

test("paired learner lookup keeps the colloquial yaba and separate food-label senses", () => {
  const english = readLookup(published);
  const spanish = readLookup(path.join(root, "decks", "romaji-spanish-jmdict-2026-11-02.json.gz"));
  const editorial = require("../scripts/english-lookup-editorial.json");
  for (const [reading, {gloss}] of Object.entries(editorial)) {
    assert.equal(findWordMeanings(reading, english)[0], gloss, reading);
  }
  assert.ok(findWordMeanings("yaba", english).some(meaning => /archery range/.test(meaning)));
  assert.match(findWordMeanings("yaba", spanish)[0], /exclamación coloquial/);
  assert.deepEqual(findWordMeanings("shoumikigen", english), ["best-before date"]);
  assert.ok(findWordMeanings("shoumikigen", spanish).every(meaning => !/caducidad/.test(meaning)));
  assert.match(findWordMeanings("shouhikigen", english)[0], /^use-by date$/);
  assert.match(findWordMeanings("shouhikigen", spanish)[0], /^fecha de caducidad/);
  assert.match(findWordMeanings("fukiareta", spanish)[0], /^forma de pasado de fukiareru — soplar con violencia/);
});

test("standalone statutory speed limit lookup is equivalent in English and Spanish", () => {
  const english = readLookup(published);
  const spanish = readLookup(path.join(root, "decks", "romaji-spanish-jmdict-2026-11-02.json.gz"));
  assert.deepEqual(findWordMeanings("houteisokudo", english),
    ["statutory speed limit (the default when no speed limit is posted)"]);
  assert.deepEqual(findWordMeanings("houteisokudo", spanish),
    ["límite de velocidad fijado por ley (se aplica si no hay un límite señalizado)"]);
});

test("paired learner lookup distinguishes careless actions from deliberate ones", () => {
  const english = readLookup(published);
  const spanish = readLookup(path.join(root, "decks", "romaji-spanish-jmdict-2026-11-02.json.gz"));
  assert.match(findWordMeanings("ukkari", spanish)[0], /^por descuido/);
  assert.ok(findWordMeanings("ukkari", spanish).every(meaning => !meaning.includes('olvidar algo completamente')));
  assert.match(findWordMeanings("tsuiukkari", english)[0], /^inadvertently/);
  assert.match(findWordMeanings("tsuiukkari", spanish)[0], /^sin querer/);
  assert.match(findWordMeanings("muishikini", english)[0], /^without realizing it/);
  assert.match(findWordMeanings("muishikini", spanish)[0], /^sin darse cuenta/);
  assert.match(findWordMeanings("koini", spanish)[0], /^a propósito/);
  assert.match(findWordMeanings("yuruida", spanish)[0], /^forma de pasado de yurugu/);
  assert.match(findWordMeanings("kinkokei", english)[0], /former Japanese penalty/);
  assert.match(findWordMeanings("kinkokei", spanish)[0], /denominación histórica japonesa/);
});

test("Spanish additions preserve native readings and fill gaps from reviewed sources", { timeout: 30_000 }, () => {
  const spanishSource = path.join(root, "decks/source-data/jmdict-spa-3.6.2+20261102210542.json.tgz");
  const supplement = path.join(root, "decks/source-data/spanish-lookup-wordnet-1.4.json.gz");
  const spanishPublished = path.join(root, "decks/romaji-spanish-jmdict-2026-11-02.json.gz");
  const temporary = mkdtempSync(path.join(tmpdir(), "japan-cards-spanish-lookup-"));
  try {
    const nativePath = path.join(temporary, "native.json.gz");
    const expandedPath = path.join(temporary, "expanded.json.gz");
    execFileSync(process.execPath, [builder, spanishSource, nativePath, "spa"], { cwd: root });
    execFileSync(process.execPath, [builder, spanishSource, expandedPath, "spa", supplement], { cwd: root });
    assert.equal(sha256(gunzipSync(readFileSync(expandedPath))), sha256(gunzipSync(readFileSync(spanishPublished))));
    const native = readLookup(nativePath);
    const expanded = readLookup(expandedPath);
    const english = readLookup(published);
    const added = Object.keys(expanded.lookup).filter(key => !native.lookup[key]);
    assert.equal(added.length, expanded.lookupAdditions.readings);
    assert.ok(added.length > 4_000);
    assert.ok(added.every(key => Object.hasOwn(english.lookup, key)));
    const editorial = require("../scripts/spanish-lookup-editorial.json");
    const reviewed = new Set(Object.values(editorial).flat().flatMap(entry => [entry.gloss, entry.suruGloss]));
    const retainNative = (before, after, gloss) => after.filter(item =>
      !reviewed.has(gloss(item)) || before.some(nativeItem => gloss(nativeItem) === gloss(item)));
    for (const key of Object.keys(native.lookup)) {
      if (key === "tanyou") continue;
      const {gloss: correction, preferred, replaceJmdictGloss} = editorial[key] || {};
      if (replaceJmdictGloss) {
        const replace = gloss => gloss === replaceJmdictGloss.text ? correction : replaceJmdictGloss.substitutions?.[gloss] ?? gloss;
        const kept = gloss => !replaceJmdictGloss.discard?.includes(gloss);
        const remaining = (values, gloss) => preferred ? values.filter(value => gloss(value) !== correction) : values;
        if (preferred) {
          assert.equal(expanded.lookup[key][0], correction, key);
          assert.equal(expanded.heads[key][0][0], correction, key);
        }
        assert.deepEqual(remaining(expanded.lookup[key], gloss => gloss),
          remaining(native.lookup[key].filter(kept).map(replace), gloss => gloss), key);
        assert.deepEqual(remaining(expanded.heads[key], ([gloss]) => gloss),
          remaining(native.heads[key].filter(([gloss]) => kept(gloss)).map(([gloss, score]) => [replace(gloss), score]), ([gloss]) => gloss), key);
        const nativeLemmas = remaining((native.lemmas[key] || []).filter(([, gloss]) => kept(gloss))
          .map(([tag, gloss, score]) => [tag, replace(gloss), score]), ([, gloss]) => gloss);
        assert.deepEqual(retainNative(nativeLemmas, remaining(expanded.lemmas[key] || [], ([, gloss]) => gloss),
          ([, gloss]) => gloss), nativeLemmas, key);
        continue;
      }
      assert.deepEqual(retainNative(native.lookup[key], expanded.lookup[key], gloss => gloss), native.lookup[key], key);
      assert.deepEqual(retainNative(native.heads[key], expanded.heads[key], ([gloss]) => gloss), native.heads[key], key);
      assert.deepEqual(retainNative(native.lemmas[key] || [], expanded.lemmas[key] || [], ([, gloss]) => gloss), native.lemmas[key] || [], key);
    }
    assert.deepEqual(expanded.lookup["tan'you"], ["hoja simple"]);
    assert.deepEqual(expanded.lookup.tanyou, ["poliuria"]);
    assert.deepEqual(expanded.lookup.asazuke, ["verduras encurtidas brevemente"]);
    assert.deepEqual(expanded.lookup.miso, ["miso, pasta fermentada de soja", "treinta", "último día del mes"]);
    assert.equal(findWordMeanings("akamiso", expanded)[0], "miso rojo");
    assert.equal(findWordMeanings("udon", expanded)[0], "udon, fideos japoneses gruesos de trigo");
    assert.equal(findWordMeanings("demeritto", expanded)[0], "desventaja, inconveniente");
    assert.equal(findWordMeanings("nanbaapureeto", expanded)[0], "matrícula, placa de matrícula");
    assert.equal(findWordMeanings("hisaisha", expanded)[0], "persona damnificada, víctima de un desastre");
    assert.equal(findWordMeanings("attomaaku", expanded)[0], "arroba");
    assert.equal(findWordMeanings("koukuugaisha", expanded)[0], "aerolínea, compañía aérea");
    assert.equal(findWordMeanings("midashigo", expanded)[0], "lema, palabra que encabeza una entrada de diccionario");
    assert.equal(findWordMeanings("nepaarugo", expanded)[0], "nepalés (lengua)");
    assert.equal(findWordMeanings("gozenchuu", expanded)[0], "por la mañana, durante la mañana");
    assert.equal(findWordMeanings("taisetsunisuru", expanded)[0], "valorar, apreciar, cuidar con esmero");
    assert.match(findWordMeanings("kodawatta", expanded)[0], /^forma de pasado de kodawaru — dar mucha importancia/);
    assert.equal(findWordMeanings("nitsuite", expanded)[0], "sobre, acerca de, con respecto a");
    assert.equal(findWordMeanings("hougaii", expanded)[0], "es mejor, conviene, deberías (para dar un consejo)");
    assert.match(findWordMeanings("irasshaimashita", expanded)[0], /^forma cortés de pasado de irassharu — estar, venir, ir/);
    assert.match(findWordMeanings("hashirimawatta", expanded)[0], /^forma de pasado de hashirimawaru — correr de un lado a otro/);
    assert.match(findWordMeanings("hagareta", expanded)[0], /^forma de pasado de hagareru — despegarse/);
    assert.match(findWordMeanings("yurayurashita", expanded)[0], /^forma de pasado de yurayura suru — balancearse/);
    assert.match(findWordMeanings("ganbatte", expanded)[0], /^¡Ánimo!/);
    assert.match(findWordMeanings("urikireta", expanded)[0], /pasado de urikireru — agotarse/);
    assert.equal(findWordMeanings("hatsubai", expanded)[0], "salida a la venta, lanzamiento");
    assert.match(findWordMeanings("supiikaa", expanded)[0], /altavoz.*ponente/);
    assert.ok(expanded.lookup.koshou.includes("pimienta"));
    assert.ok(expanded.lookup.toukou.includes("rendición"));
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
});

test("custom lookup preserves romaji reading boundaries and covers the 2,000 starter headwords in both languages", () => {
  for (const [language, asset, cards, terms] of [
    ["en", "romaji-english-jmdict-2026-11-02.json.gz", "english/most-common-2000.json",
      [/^finance$/i, /entry.*form/i, /^cause$/i, /low-rank/i, /^fan$/i, /^café$/i, /performance/i]],
    ["es", "romaji-spanish-jmdict-2026-11-02.json.gz", "spanish/most-common-2000-es.json",
      [/^finanzas$/i, /rellenado de un formulario/i, /^causa$/i, /bajo rango/i, /aficionado/i, /cafetería/i, /actuación/i]],
  ]) {
    const lookup = readLookup(path.join(root, "decks", asset));
    const { cards: starter } = require(path.join(root, "decks", cards));
    const keys = ["kin’yuu", "kinyuu", "gen'in", "genin", "fan", "kafe", "pafoomansu"];
    for (const [index, word] of keys.entries())
      assert.match(findWordMeanings(word, lookup)[0], terms[index], `${language}: ${word}`);
    const [filled] = findWordMeanings("kinyuusuru", lookup);
    assert.match(filled, language === "es" ? /^forma de diccionario de kinyuu suru\b/ : /^dictionary form of kinyuu suru\b/);
    assert.equal(starter.length, 2_000);
    const missing = starter.filter(card => !findWordMeanings(card.japanese, lookup).length);
    assert.deepEqual(missing.map(card => card.japanese), [], language);
  }
});

test("Spanish lookup gives reviewed Japanese forms a localized label and keeps the noun and verb glosses distinct", () => {
  const data = readLookup(path.join(root, "decks", "romaji-spanish-jmdict-2026-11-02.json.gz"));
  const editorial = require("../scripts/spanish-lookup-editorial.json");
  for (const [reading, review] of Object.entries(editorial)) {
    for (const {gloss, inflection, suruGloss} of Array.isArray(review) ? review : [review]) {
      if (inflection) assert.ok(data.lemmas[reading].some(([tag, value]) => tag === inflection && value === gloss), reading);
      if (!suruGloss) continue;
      const past = findWordMeanings(`${reading}shita`, data)
        .find(meaning => meaning.includes(`forma de pasado de ${reading} suru — ${suruGloss}`));
      assert.ok(past, `${reading} ${suruGloss}`);
      assert.ok(past.includes(`Verbo base: ${reading} (${gloss}) + suru (hacer).`), reading);
    }
  }
  for (const [word, meaning] of [
    ["ii", /^bueno/], ["matte", /^forma en -te de matsu — esperar/],
    ["nomimashita", /^forma cortés de pasado de nomu — beber/], ["kite", /^forma en -te de kuru — venir/],
    ["datta", /^forma de pasado de la cópula de da — ser, estar/], ["deshou", /^forma cortés de conjetura de la cópula/],
    ["senseitachi", /^sufijo de plural o grupo de sensei — profesor/], ["ofuruda", /^forma simple de la cópula de ofuru — objeto usado/],
    ["kinyuusareta", /^forma pasiva de pasado de kinyuu suru.*voz pasiva/],
    ["kaininsareta", /^forma pasiva de pasado de kainin suru — destituir/],
  ]) assert.match(findWordMeanings(word, data)[0], meaning, word);
  assert.ok(findWordMeanings("kaininsareta", data).some(meaning => /— embarazo/.test(meaning)));
  assert.match(findWordMeanings("kuchinishita", data)[0], /^forma de pasado de kuchinisuru — decir, mencionar/);
  assert.ok(findWordMeanings("kuchinishiteiru", data).some(note => /-te iru de kuchinisuru/.test(note)));
  assert.deepEqual(findWordMeanings("kuchinisurushita", data), []);
});

test("reviewed learner homographs keep separate senses and attach verbs to their own entries", () => {
  const spanish = readLookup(path.join(root, "decks", "romaji-spanish-jmdict-2026-11-02.json.gz"));
  const editorial = require("../scripts/spanish-lookup-editorial.json");
  for (const [reading, review] of Object.entries(editorial)) {
    if (!Array.isArray(review)) continue;
    for (const {gloss} of review) assert.ok(findWordMeanings(reading, spanish).includes(gloss), `${reading}: ${gloss}`);
  }
  const past = findWordMeanings("seirenshita", spanish);
  assert.ok(past.some(note => note.includes("refinar, purificar metales")));
  assert.ok(past.some(note => note.includes("fundir y extraer metal del mineral")));
  assert.ok(past.every(note => !note.includes("incorruptible")));
});

test("cross-dictionary additions preserve source evidence and accurate Spanish lookup terms", () => {
  const data = readLookup(path.join(root, "decks", "romaji-spanish-jmdict-2026-11-02.json.gz"));
  const additions = readLookup(path.join(root, "decks", "source-data", "spanish-lookup-wordnet-1.4.json.gz"));
  const senses = additions.words.flatMap(word => word.sense)
    .filter(sense => sense.evidence && !Array.isArray(sense.evidence) && !sense.evidence.wikipedia);
  assert.ok(senses.length > 1_900);
  let directCount = 0;
  for (const {evidence, appliesToKanji, gloss} of senses) {
    assert.ok(evidence.english && evidence.spellings.length);
    if (evidence.directWikdictSpelling) {
      directCount++;
      assert.ok(evidence.editorial && Object.keys(evidence.matches).length);
      assert.deepEqual(evidence.spellings, [evidence.directWikdictSpelling]);
      assert.deepEqual(appliesToKanji, evidence.spellings);
      for (const sources of Object.values(evidence.matches)) {
        const europeanSources = ["de", "nl", "fr"].filter(key => sources[key]);
        assert.ok((sources.ja && sources["es-ja"]) ||
          ((sources.ja || sources["es-ja"]) && europeanSources.length >= 2), evidence.english);
        for (const key of ["ja", "es-ja"]) {
          if (sources[key]) assert.deepEqual(sources[key], evidence.spellings);
        }
      }
      continue;
    }
    if (!Object.keys(evidence.matches).length) {
      assert.ok(evidence.editorial && evidence.terminologySources?.length >= 2, evidence.english);
    }
    for (const sources of Object.values(evidence.matches)) {
      assert.ok(sources.en && (sources.ja || sources["es-ja"] || Object.keys(sources).length >= 3), evidence.english);
    }
    if (!evidence.editorial) assert.ok(gloss.every(({text}) => Object.hasOwn(evidence.matches, text)), evidence.english);
  }
  const reviewed = require("../scripts/spanish-lookup-wikdict-reviewed.json");
  assert.equal(directCount, reviewed.filter(([, , , , aliases]) => !aliases.length).length);
  for (const [word, term] of [
    ["bundoki", "transportador de ángulos"], ["butoukai", "baile formal, baile de gala"],
    ["shinkeikagaku", "neuroquímica"], ["undouryou", "cantidad de movimiento, momento lineal"],
    ["komikku", "cómic, historieta, volumen de manga"], ["kagiana", "ojo de la cerradura"],
    ["nansui", "agua blanda"], ["chiseigaku", "geopolítica"],
  ]) assert.equal(findWordMeanings(word, data)[0], term, word);
  assert.ok(findWordMeanings("chuubu", data).includes("tubo"));
  assert.ok(findWordMeanings("chuubu", data).includes("medio"));
  assert.ok(findWordMeanings("shinkeikagaku", data).includes("neurociencia"));
  assert.match(findWordMeanings("oogesaniiimashita", data)[0], /forma cortés de pasado.*exagerar/);
});

test("Wikipedia-linked Spanish nouns use exact article titles and a corroborating bilingual gloss", () => {
  const data = readLookup(path.join(root, "decks", "romaji-spanish-jmdict-2026-11-02.json.gz"));
  const additions = readLookup(path.join(root, "decks", "source-data", "spanish-lookup-wordnet-1.4.json.gz"));
  const senses = additions.words.flatMap(word => word.sense).filter(sense => sense.evidence?.wikipedia);
  const normalizeTitle = title => title.normalize("NFKC").toLowerCase().replace(/[-_]/g, " ").trim().replace(/\s+/g, " ");
  assert.ok(senses.length > 1_600);
  let europeanEvidence = 0;
  for (const {evidence, appliesToKanji, partOfSpeech, gloss} of senses) {
    const article = evidence.wikipedia;
    assert.ok(article.pageId > 0);
    assert.deepEqual(evidence.spellings, appliesToKanji);
    assert.ok(partOfSpeech.includes("n") && partOfSpeech.every(tag => ["n", "adj-no"].includes(tag)));
    assert.equal(normalizeTitle(evidence.english), normalizeTitle(article.english));
    const sources = evidence.matches[article.spanish];
    if (!sources.en && !sources.ja && !sources["es-ja"]) {
      europeanEvidence++;
      const languages = Object.keys(sources);
      assert.ok(languages.every(key => ["de", "fr", "nl"].includes(key)));
      const jmdictTitles = Object.entries(article.otherJmdictTitles || {});
      assert.ok(languages.length >= 2 || jmdictTitles.length > 0);
      for (const [language, title] of jmdictTitles) assert.deepEqual(sources[language], [title]);
    }
    for (const key of ["ja", "es-ja"]) {
      if (sources[key]) assert.deepEqual(sources[key], appliesToKanji);
    }
    if (!evidence.editorial) assert.equal(gloss[0].text, article.spanish);
  }
  assert.ok(europeanEvidence >= 330);
  for (const [word, term] of [
    ["hyouhakuzai", "blanqueador, agente blanqueante"],
    ["hogokansatsu", "libertad vigilada, supervisión en libertad"],
    ["horeizai", "acumulador de frío, bolsa refrigerante"],
    ["shokumotsurensa", "cadena alimentaria, cadena trófica"],
    ["shokuensui", "solución salina, agua con sal"],
    ["mizunomiba", "fuente de agua potable, bebedero"],
  ]) assert.equal(findWordMeanings(word, data)[0], term, word);
});

test("reviewed Japanese WordNet senses carry the approved glossary and the aligned English synonyms", () => {
  const data = readLookup(path.join(root, "decks", "romaji-spanish-jmdict-2026-11-02.json.gz"));
  const additions = readLookup(path.join(root, "decks", "source-data", "spanish-lookup-wordnet-1.4.json.gz"));
  const reviews = require("../scripts/spanish-wordnet-reviewed.json");
  const approved = new Map(reviews.map(row => [`${row.entryId}:${row.synset}`, row]));
  const seen = new Set();
  for (const word of additions.words) {
    for (const sense of word.sense.filter(item => item.reviewedGloss)) {
      const [, synset, english] = sense.evidence;
      const key = `${word.id}:${synset}`;
      const review = approved.get(key);
      assert.ok(review, key);
      assert.ok(english.length >= 2 && english.includes(review.english), key);
      assert.deepEqual(sense.gloss, [{lang: "spa", text: review.spanish}]);
      seen.add(key);
    }
  }
  assert.equal(seen.size, approved.size);
  for (const [word, term] of [
    ["yuubinuke", "buzón de correo"],
    ["kitaichi", "valor esperado, esperanza matemática"],
  ]) assert.equal(findWordMeanings(word, data)[0], term, word);
  assert.deepEqual(findWordMeanings("omoiagari", data), [
    "raíz verbal de omoiagaru — engreírse, creerse superior", "engreimiento, arrogancia",
  ]);
  assert.deepEqual(findWordMeanings("omoiagatta", data), [
    "forma de pasado de omoiagaru — engreírse, creerse superior",
  ]);
});

test("the direct lookup in each language covers all 2,000 starter headwords", () => {
  for (const [language, name] of [['english', 'most-common-2000.json'], ['spanish', 'most-common-2000-es.json']]) {
    const data = readLookup(path.join(root, "decks", `romaji-${language}-jmdict-2026-11-02.json.gz`));
    const deck = require(path.join(root, "decks", language, name));
    assert.equal(deck.cards.length, 2000);
    for (const card of deck.cards) {
      assert.ok(data.lookup[card.japanese]?.length, `${language}: ${card.japanese}`);
    }
  }
});

test("Spanish lookup repairs broken native hiku glosses and recognizes the musical and sports senses", () => {
  const spanish = readLookup(path.join(root, "decks", "romaji-spanish-jmdict-2026-11-02.json.gz"));
  for (const gloss of ["dibujar, trazar (una línea o un plano)", "aducir como prueba", "tirar (un cable)", "tocar (un instrumento)"]) {
    assert.ok(spanish.lookup.hiku.includes(gloss), gloss);
  }
  for (const fragment of ["dibujar (plan", "línea", "etc)", "levantar (como evidencia)(13) poner (un cable)"]) {
    assert.ok(!spanish.lookup.hiku.includes(fragment), fragment);
  }
  assert.equal(spanish.lookup.biora[0], "viola (instrumento musical)");
  assert.equal(spanish.lookup.gooru[0], "gol, portería o arco (deportes), meta u objetivo");
});

test("the direct lookup of zeiritsu describes the rate of a tax in both languages", () => {
  const english = readLookup(published);
  const spanish = readLookup(path.join(root, "decks", "romaji-spanish-jmdict-2026-11-02.json.gz"));
  assert.deepEqual(english.lookup.zeiritsu, ["tax rate"]);
  assert.deepEqual(spanish.lookup.zeiritsu, ["tipo impositivo, tasa de un impuesto"]);
});

test("Spanish lookup gives the English language priority and retains distinct abbreviation and baseball readings", () => {
  const data = readLookup(path.join(root, "decks", "romaji-spanish-jmdict-2026-11-02.json.gz"));
  assert.equal(data.lookup.eigo[0], "inglés (idioma)");
  assert.ok(data.lookup.eigo.includes("perspicaz"));
  assert.deepEqual(data.lookup.iiyuu, ["Unión Europea (UE)"]);
  assert.deepEqual(data.lookup.eu, ["emborracharse"]);
  assert.deepEqual(data.lookup.daseki, ["turno al bate, cajón de bateo"]);
  assert.deepEqual(data.lookup.shigusa, ["gesto, manera de actuar, ademán"]);
});

test("reviewed English WordNet senses retain the pinned Japanese reading and WikDict evidence", () => {
  const data = readLookup(path.join(root, "decks", "romaji-spanish-jmdict-2026-11-02.json.gz"));
  const additions = readLookup(path.join(root, "decks", "source-data", "spanish-lookup-wordnet-1.4.json.gz"));
  const reviews = require("../scripts/spanish-wordnet-english-reviewed.json");
  const approved = new Map(reviews.map(row => [JSON.stringify([row[0], row[1], row[3]]), row]));
  const seen = new Set();
  for (const word of additions.words) {
    for (const sense of word.sense.filter(item => item.englishWordnetReview)) {
      assert.equal(word.kana.length, 1);
      const {english, spellings, wikdictSpanish, wikdictEnglish} = sense.englishWordnetReview;
      const key = JSON.stringify([word.id, word.kana[0].text, english]);
      const review = approved.get(key);
      assert.ok(review, key);
      assert.equal(seen.has(key), false);
      assert.deepEqual(spellings, review[2]);
      if (review[7] !== undefined) assert.equal(sense.evidence[0], review[7]);
      assert.equal(sense.evidence[1], review[4]);
      assert.equal(wikdictSpanish, review[5]);
      assert.ok(wikdictEnglish.length);
      assert.deepEqual(sense.gloss, [{lang: "spa", text: review[6]}]);
      seen.add(key);
    }
  }
  assert.equal(seen.size, approved.size);
  for (const [word, term] of [
    ["asewokaku", "sudar"],
    ["shingouki", "semáforo, señal luminosa de tráfico"],
    ["touzayokin", "cuenta corriente"],
  ]) assert.equal(findWordMeanings(word, data)[0], term, word);
});

test("reviewed KRDICT senses reach Spanish lookup with their source alignment", () => {
  const data = readLookup(path.join(root, "decks", "romaji-spanish-jmdict-2026-11-02.json.gz"));
  const additions = readLookup(path.join(root, "decks", "source-data", "spanish-lookup-wordnet-1.4.json.gz"));
  const approved = require("../scripts/spanish-lookup-krdict-reviewed.json");
  const {romanizeReading} = require("../example-search.js");
  const compiled = additions.words.flatMap(word => word.sense.filter(sense => sense.krdictReview).map(sense => {
    const {entry, sense: number, jmdictSense, japanese, english, spanish} = sense.krdictReview;
    const kana = word.kana[0].text;
    const gloss = sense.gloss[0].text;
    assert.ok(findWordMeanings(romanizeReading(kana), data).includes(gloss), kana);
    return [word.id, jmdictSense, kana, japanese, english, entry, number, spanish, gloss];
  }));
  assert.deepEqual(compiled, approved);
  assert.equal(data.lookupAdditions.sources.krdict.license, "https://creativecommons.org/licenses/by-sa/2.0/kr/");
});

test("reviewed Spanish Wiktionary senses preserve their exact JMdict and source evidence", () => {
  const data = readLookup(path.join(root, "decks", "romaji-spanish-jmdict-2026-11-02.json.gz"));
  const additions = readLookup(path.join(root, "decks", "source-data", "spanish-lookup-wordnet-1.4.json.gz"));
  const approved = require("../scripts/spanish-lookup-jawiktionary-reviewed.json");
  const {romanizeReading} = require("../example-search.js");
  const compiled = additions.words.flatMap(word => word.sense.filter(sense => sense.wiktionaryReview).map(sense => {
    const {senseIndex, spelling, english, ...wiktionary} = sense.wiktionaryReview;
    const kana = word.kana[0].text;
    const spanish = sense.gloss[0].text;
    assert.ok(findWordMeanings(romanizeReading(kana), data).includes(spanish), kana);
    return {id: word.id, kana, spelling, senseIndex, english, spanish, wiktionary};
  }));
  assert.deepEqual(compiled, approved.entries);
  assert.deepEqual(data.lookupAdditions.sources.jawiktionary, approved.source);
});

test("reviewed example glosses fill direct Spanish lookup gaps", () => {
  const spanish = readLookup(path.join(root, "decks", "romaji-spanish-jmdict-2026-11-02.json.gz"));
  for (const [key, gloss] of [
    ["nanode", /por lo tanto/], ["penraito", /linterna.*bolígrafo/],
    ["aisusukeeto", /patinaje sobre hielo/], ["jakusha", /persona vulnerable/],
    ["kekkai", /rotura de un dique/], ["mukaezake", /resaca/],
  ]) assert.match(spanish.lookup[key]?.[0], gloss, key);
  assert.ok(findWordMeanings("kekkaishita", spanish).some(form => /romperse o ceder/.test(form)));
});

test("reviewed JMdict reading variants keep their linked Spanish evidence and reach word lookup", () => {
  const data = readLookup(path.join(root, "decks", "romaji-spanish-jmdict-2026-11-02.json.gz"));
  const additions = readLookup(path.join(root, "decks", "source-data", "spanish-lookup-wordnet-1.4.json.gz"));
  const reviews = require("../scripts/spanish-lookup-reading-variants.json");
  const {romanizeReading} = require("../example-search.js");
  const keyFor = (id, reading) => JSON.stringify([String(id), reading]);
  const approved = new Map(reviews.flatMap(row => row.readings.map(reading => [keyFor(row.entry, reading), row])));
  for (const word of additions.words) {
    for (const sense of word.sense.filter(item => item.readingVariantReview)) {
      assert.equal(word.kana.length, 1);
      const reading = word.kana[0].text;
      const key = keyFor(word.id, reading);
      const review = approved.get(key);
      assert.ok(review, key);
      assert.deepEqual(sense.readingVariantReview, {
        entryId: String(review.donor),
        kana: review.donorKana,
        anchor: review.anchor,
        method: review.method,
        english: review.english,
        sourceSpanish: review.sourceSpanish,
      });
      assert.deepEqual(sense.gloss, [{lang: "spa", text: review.spanish}]);
      assert.ok(findWordMeanings(romanizeReading(reading), data).includes(review.spanish), key);
      approved.delete(key);
    }
  }
  assert.equal(approved.size, 0);
  for (const [reading, gloss] of [
    ["ansaafon", /contestador automático/],
    ["raifujaketto", /chaleco salvavidas/],
  ]) assert.match(data.lookup[reading]?.[0], gloss, reading);
});

test("reviewed JMdict homographs retain their distinct meanings and coexist with inflections", () => {
  const data = readLookup(path.join(root, "decks", "romaji-spanish-jmdict-2026-11-02.json.gz"));
  const additions = readLookup(path.join(root, "decks", "source-data", "spanish-lookup-wordnet-1.4.json.gz"));
  const approved = require("../scripts/spanish-lookup-jmdict-reviewed.json");
  const {romanizeReading} = require("../example-search.js");
  const compiled = [];
  for (const word of additions.words) {
    const senses = word.sense.filter(sense => sense.jmdictGlossReview);
    if (!senses.length) continue;
    assert.equal(word.kana.length, 1);
    const kana = word.kana[0].text;
    const reading = romanizeReading(kana).replace(/[・·]/g, "");
    compiled.push({
      entry: word.id,
      kana,
      senses: senses.map(sense => {
        const {senseIndex, english} = sense.jmdictGlossReview;
        const spanish = sense.gloss[0].text;
        assert.ok(data.lookup[reading]?.includes(spanish), `${kana}: ${spanish}`);
        return [senseIndex, english, spanish];
      }),
    });
  }
  assert.deepEqual(compiled, approved);
  for (const [reading, glosses] of [
    ["shibuku", [/salpicar/, /shibui.*agrio/]],
    ["tobe", [/último puesto/, /tobu.*volar/]],
    ["takari", [/extorsión/, /takaru/]],
    ["gomakashi", [/engaño/, /gomakasu/]],
  ]) {
    const found = findWordMeanings(reading, data);
    for (const gloss of glosses) assert.ok(found.some(meaning => gloss.test(meaning)), reading);
  }
});
