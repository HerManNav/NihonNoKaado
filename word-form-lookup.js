(function exposeWordFormLookup(root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.JapaneseWordFormLookup = api;
})(globalThis, function createWordFormLookup() {
  const keySetCache = new WeakMap();
  const COPULA_FORMS = new Map([
    ["da", "plain copula form"],
    ["desu", "polite copula form"],
    ["datta", "past copula form"],
    ["deshita", "polite past copula form"],
    ["janai", "negative copula form"],
    ["janakatta", "past negative copula form"],
    ["dewanai", "negative copula form"],
    ["dewanakatta", "past negative copula form"],
    ["de", "connective copula form"],
    ["darou", "volitional copula form"],
    ["deshou", "polite volitional copula form"],
  ]);
  const PLURAL_SUFFIXES = new Map([
    ["tachi", "plural/group suffix"],
    ["ra", "informal plural suffix"],
    ["gata", "honorific plural suffix"],
  ]);
  // The short particle と shares its reading with many unrelated words. Its
  // common conjunction, accompaniment, and quotation senses are present in
  // JMdict's full gloss list but can disappear behind those homographs when
  // the four-line popup uses only each entry's first gloss.
  const PARTICLE_SENSE_HINTS = new Map([
    ["to", ["and", "with", "used for quoting (thoughts, speech, etc.)"]],
  ]);
  const SPANISH_PARTICLE_SENSE_HINTS = new Map([
    ["ha", ["partícula que marca el tema del enunciado"]],
    ["wa", ["partícula que marca el tema del enunciado"]],
    ["to", ["y", "con", "partícula usada para citar (habla, pensamientos, etc.)"]],
    ["de", ["indica lugar de la acción", "indica el medio"]],
    ["ne", ["(al final de la oración) indica énfasis", "acuerdo", "confirmación"]],
  ]);
  const SPANISH_FORM_LABELS = {
    "te-form": "forma en -te", "past form": "forma de pasado", "negative form": "forma negativa",
    "past negative form": "forma negativa de pasado", "negative te-form": "forma negativa en -te",
    "polite form": "forma cortés", "polite past form": "forma cortés de pasado",
    "polite negative form": "forma cortés negativa", "polite past negative form": "forma cortés negativa de pasado",
    "verb stem": "raíz verbal", "potential form": "forma potencial", "past potential form": "forma potencial de pasado",
    "passive form": "forma pasiva", "past passive form": "forma pasiva de pasado", "causative form": "forma causativa",
    "causative te-form": "forma causativa en -te", "passive te-form": "forma pasiva en -te", "potential te-form": "forma potencial en -te",
    "past causative form": "forma causativa de pasado", "negative causative form": "forma causativa negativa",
    "colloquial potential form": "forma potencial coloquial", "negative connective form": "forma de enlace negativa",
    "negative potential form": "forma potencial negativa", "negative passive form": "forma pasiva negativa",
    "desiderative form": "forma desiderativa", "past desiderative form": "forma desiderativa de pasado",
    "conditional -ba form": "forma condicional en -ba", "conditional -tara form": "forma condicional en -tara",
    "volitional form": "forma volitiva", "imperative form": "imperativo", "te-iru form": "forma en -te iru",
    "past te-iru form": "forma en -te iru en pasado", "polite te-iru form": "forma cortés en -te iru",
    "plural/group suffix": "sufijo de plural o grupo", "informal plural suffix": "sufijo de plural informal",
    "honorific plural suffix": "sufijo de plural honorífico", "dictionary form": "forma de diccionario",
    "suru verb (dictionary form)": "verbo con suru en forma de diccionario", "adjective te-form": "forma adjetiva en -te",
    "adverbial adjective form": "forma adverbial del adjetivo", "attributive na-adjective form": "forma atributiva del adjetivo en -na",
    "conditional adjective form": "forma condicional del adjetivo", "connective na-adjective form": "forma de enlace del adjetivo en -na",
    "negative adjective form": "forma negativa del adjetivo", "negative na-adjective form": "forma negativa del adjetivo en -na",
    "past adjective form": "forma de pasado del adjetivo", "past na-adjective form": "forma de pasado del adjetivo en -na",
    "past negative adjective form": "forma negativa de pasado del adjetivo",
    "past negative na-adjective form": "forma negativa de pasado del adjetivo en -na",
    "polite na-adjective form": "forma cortés del adjetivo en -na", "polite past na-adjective form": "forma cortés de pasado del adjetivo en -na",
    "plain copula form": "forma simple de la cópula", "past copula form": "forma de pasado de la cópula",
    "polite copula form": "forma cortés de la cópula", "polite past copula form": "forma cortés de pasado de la cópula",
    "negative copula form": "forma negativa de la cópula", "past negative copula form": "forma negativa de pasado de la cópula",
    "connective copula form": "forma de enlace de la cópula", "conditional copula form": "forma condicional de la cópula",
    "volitional copula form": "forma de conjetura de la cópula",
    "polite volitional copula form": "forma cortés de conjetura de la cópula",
  };
  const ENGLISH_COPULA_LABELS = {
    "volitional copula form": "conjectural copula form",
    "polite volitional copula form": "polite conjectural copula form",
  };
  const NO_POTENTIAL = new Set(["aru", "wakaru", "amegafuru", "kudasaru"]);
  const CONTINUOUS_ENDINGS = [
    ['imasendeshita','polite past negative'], ['inakattara','past-negative conditional'],
    ['inakereba','negative conditional'], ['imashita','polite past'],
    ['inakatta','past negative'], ['imasen','polite negative'], ['inakute','negative te-form'],
    ['inasai','instruction'], ['imasu','polite'], ['itara','conditional -tara'],
    ['ireba','conditional -ba'], ['iyou','volitional'], ['inai','negative'],
    ['iru','non-past'], ['ita','past'], ['ite','connective te-form'], ['iro','imperative'],
  ];

  function parseContinuousForm(value, previousKey = "") {
    const compact = normalizedKey(value).replace(/[\s-]+/g, '');
    const request = compact.endsWith('kudasai');
    const core = request ? compact.slice(0, -7) : compact;
    for (const [ending,label] of CONTINUOUS_ENDINGS) {
      let teForm = '';
      if (core === ending && previousKey) teForm = normalizedKey(previousKey).replace(/[\s-]+/g, '');
      else if (core.endsWith(ending)) teForm = core.slice(0, -ending.length);
      if (!/^.+(?:te|de)$/.test(teForm)) continue;
      if (request && ending !== 'ite') continue;
      return {teForm,ending,label,core:teForm + ending,request};
    }
    return null;
  }

  // Callers must validate the verb te-form before generating auxiliary forms.
  function continuousForms(teForm) {
    return CONTINUOUS_ENDINGS.map(([ending]) => teForm + ending);
  }

  function describeContinuousForm(form, lemma, meaning, language = "en") {
    if (language === "es") {
      const labels = {
        "polite past negative": "cortés, negativa y en pasado", "past-negative conditional": "condicional negativo en pasado",
        "negative conditional": "condicional negativa", "polite past": "cortés en pasado", "past negative": "negativa en pasado",
        "polite negative": "cortés negativa", "negative te-form": "negativa en -te", "instruction": "de instrucción",
        "polite": "cortés", "conditional -tara": "condicional en -tara", "conditional -ba": "condicional en -ba",
        "volitional": "volitiva", "negative": "negativa", "non-past": "no pasada", "past": "en pasado",
        "connective te-form": "de enlace en -te", "imperative": "imperativa",
      };
      const detail = form.request ? ". Con kudasai, expresa una petición cortés"
        : form.ending === "ite" ? ". Ite es la forma en -te de iru y enlaza con lo que sigue" : "";
      return `forma ${labels[form.label]} de la construcción -te iru de ${lemma} — ${meaning} (${form.teForm} + ${form.ending}: acción o estado continuado${detail})`;
    }
    let detail = `${form.label} form of iru`;
    if (form.ending === "ite") detail = form.request
      ? "ite is the te-form of iru; kudasai makes this a polite request"
      : "ite is the te-form of iru; connects clauses or combines with kudasai in a request";
    return `${form.label} continuing form of ${lemma} — ${meaning} (${form.teForm} + ${form.ending}: te-form + iru, ongoing action or continuing state; ${detail})`;
  }

  function isUnsupportedForm(label, lemma, tag, gloss) {
    if (/potential/.test(label)) {
      if (tag === "v5r-i" || NO_POTENTIAL.has(lemma)) return true;
      if (lemma === "iru" && tag === "v5r" && /\b(?:need(?:ed)?|necesitar)\b/i.test(gloss)) return true;
    }
    // ござる takes ござい- before ます, never the regular ござり- stem.
    return lemma === "gozaru" && /^polite/.test(label);
  }

  function normalizedKey(value) {
    return String(value || "").trim().toLowerCase().replace(/’/g, "'").replace(/([a-z])[·・･](?=[a-z])/g, "$1");
  }

  function numericScore(value) {
    const number = Number(value);
    return Number.isFinite(number) ? number : 0;
  }

  function keySets(data) {
    if (!data || typeof data !== "object") return { nouns: new Set(), pronouns: new Set() };
    let cached = keySetCache.get(data);
    if (!cached) {
      cached = {
        nouns: new Set(data.nounKeys || []),
        pronouns: new Set(data.pronounKeys || []),
      };
      keySetCache.set(data, cached);
    }
    return cached;
  }

  function bestHead(key, data) {
    const heads = data.heads?.[key];
    if (Array.isArray(heads) && heads.length) {
      return heads.reduce((best, row) => numericScore(row[1]) > numericScore(best[1]) ? row : best);
    }
    const first = data.lookup?.[key]?.[0];
    return first ? [first, 0] : null;
  }

  function addCandidate(candidates, text, score, priority = 0, verbTeForm) {
    if (typeof text === "string" && text.trim()) {
      candidates.push({ text: text.trim(), score: numericScore(score), priority, verbTeForm });
    }
  }

  function addInflection(candidates, label, lemma, gloss, language, {score, priority, detail = ""}) {
    const name = language === "es" ? SPANISH_FORM_LABELS[label] || "forma flexionada" : ENGLISH_COPULA_LABELS[label] || label;
    const preposition = language === "es" ? "de" : "of";
    const verbTeForm = /^(?:(?:passive|potential|causative) )?te-form$/.test(label) ? {lemma, gloss, detail} : undefined;
    addCandidate(candidates, `${name} ${preposition} ${lemma} — ${gloss}${detail}`, score, priority, verbTeForm);
  }

  function suruComponentTip(noun, data, verbGloss) {
    const row = (data.lemmas?.[noun] || []).find(([tag, gloss]) => tag === "vs" && (verbGloss === undefined || verbGloss === gloss));
    if (!row) return "";
    if (data.language === "es") return ` Verbo base: ${noun} (${row[3] || row[1]}) + suru (hacer).`;
    return ` Base compound: ${noun} (${row[1]}) + suru (to do).`;
  }

  function addDirectMeanings(candidates, key, data) {
    const heads = data.heads?.[key];
    if (Array.isArray(heads) && heads.length) {
      // The adjective いい is the standalone reading most learners expect.
      const good = key === "ii" ? data.lemmas?.ii?.find(([tag]) => tag === "adj-ix")?.[1] : undefined;
      for (const [gloss, score] of heads) addCandidate(candidates, gloss, score, gloss === good ? 1 : 0);
    } else {
      for (const gloss of (data.lookup?.[key] || []).slice(0, 4)) addCandidate(candidates, gloss, 0);
    }
  }

  function addParticleSenseHints(candidates, key, data) {
    const spanish = data.language === "es";
    const hints = (spanish ? SPANISH_PARTICLE_SENSE_HINTS : PARTICLE_SENSE_HINTS).get(key);
    if (!hints) return;
    const sourceGlosses = data.lookup?.[spanish && key === "wa" ? "ha" : key] || [];
    for (const hint of hints) {
      if (sourceGlosses.includes(hint)) addCandidate(candidates, hint, 0, 1);
    }
  }

  function addIrregularForms(candidates, key, data) {
    for (const [label, lemma, gloss, score] of data.irregularForms?.[key] || []) {
      if (isUnsupportedForm(label, lemma, "", gloss) && lemma !== "gozaru") continue;
      const preferred = key === "shita" && lemma === "suru" && /past/.test(label) ? 1 : 0;
      addInflection(candidates, label, lemma, gloss, data.language, {score, priority: preferred});
    }
  }

  function addRuleForms(candidates, key, data) {
    for (const [formSuffix, lemmaSuffix, posTag, label] of data.formRules || []) {
      if (!key.endsWith(formSuffix)) continue;
      const prefix = formSuffix ? key.slice(0, -formSuffix.length) : key;
      const lemma = prefix + lemmaSuffix;
      if (!lemma || lemma === key) continue;
      for (const [tag, gloss, score] of data.lemmas?.[lemma] || []) {
        if (tag !== posTag) continue;
        if (isUnsupportedForm(label, lemma, tag, gloss)) continue;
        const shownLemma = tag === "vs" ? `${lemma} suru` : lemma;
        const spanish = data.language === "es";
        const continuous = /te-iru/.test(label)
          ? spanish ? " (forma en -te + iru: acción o estado continuado)" : " (te-form + iru: ongoing action or continuing state)" : "";
        const passive = tag === "vs" && /passive/.test(label)
          ? spanish ? ` (verbo compuesto: ${lemma} + suru, en voz pasiva)` : ` (compound verb: ${lemma} + suru; passive voice)` : "";
        const components = tag === "vs" ? suruComponentTip(lemma, data, gloss)
          : lemma.endsWith("suru") ? suruComponentTip(lemma.slice(0, -4), data) : "";
        addInflection(candidates, label, shownLemma, gloss, data.language, {score, detail: continuous + passive + components});
      }
    }
  }

  function addNounCopula(candidates, key, previousKey, data, nouns) {
    for (const [suffix, label] of COPULA_FORMS) {
      let noun = "";
      if (key === suffix && previousKey && nouns.has(previousKey)) noun = previousKey;
      else if (key.endsWith(suffix) && key.length > suffix.length) {
        const attachedNoun = key.slice(0, -suffix.length);
        if (nouns.has(attachedNoun)) noun = attachedNoun;
      }
      if (!noun) continue;
      const head = bestHead(noun, data);
      // With a separate preceding noun, the card supplies the missing context.
      // Without it, a matching noun suffix must not outrank a real verb form
      // (e.g. shinda is usually the past of shinu, not shin + da).
      if (head) addInflection(candidates, label, noun, head[0], data.language,
        {score: numericScore(head[1]) - 1, priority: previousKey === noun ? 1 : -1});
    }
  }

  function addPronounPlural(candidates, key, previousKey, data) {
    for (const [suffix, label] of PLURAL_SUFFIXES) {
      let noun = "";
      const allowsBase = (base) => {
        const head = data.groupHeads?.[base];
        return !!head && (suffix !== "gata" || head[2] === "person");
      };
      if (key === suffix && previousKey && allowsBase(previousKey)) noun = previousKey;
      else if (key.endsWith(suffix) && key.length > suffix.length) {
        const base = key.slice(0, -suffix.length);
        if (allowsBase(base)) noun = base;
      }
      if (!noun) continue;
      const head = data.groupHeads[noun];
      if (head) addInflection(candidates, label, noun, head[0], data.language,
        {score: numericScore(head[1]) - 1, priority: previousKey === noun ? 1 : -1});
    }
  }

  function addSpacedSuru(candidates, key, previousKey, data) {
    if (!previousKey) return;
    const verbalNouns = (data.lemmas?.[previousKey] || []).filter(([tag]) => tag === "vs");
    if (!verbalNouns.length) return;
    const suruForms = [
      ...(data.irregularForms?.[key] || []).filter(([, lemma]) => lemma === "suru")
        .map(([label, , , score]) => [label, score]),
    ];
    for (const [formSuffix, lemmaSuffix, posTag, label] of data.formRules || []) {
      if (posTag !== "vs-i" || !formSuffix || !key.endsWith(formSuffix)) continue;
      if (key.slice(0, -formSuffix.length) + lemmaSuffix === "suru") suruForms.push([label, 0]);
    }
    for (const [label, formScore] of suruForms) {
      for (const [, gloss, nounScore] of verbalNouns) {
        const score = Math.max(numericScore(formScore), numericScore(nounScore));
        addInflection(candidates, label, `${previousKey} suru`, gloss, data.language,
          {score, priority: 2, detail: suruComponentTip(previousKey, data, gloss)});
      }
    }
  }

  function addAttachedSuru(candidates, key, data) {
    for (const [suffix, form] of [["shimasendeshita", "polite past negative form"], ["shinakatta", "past negative form"],
      ["shimashita", "polite past form"], ["shimasen", "polite negative form"], ["shimasu", "polite form"],
      ["shinai", "negative form"], ["shita", "past form"], ["suru", "dictionary form"]]) {
      if (!key.endsWith(suffix) || key.length === suffix.length) continue;
      const noun = key.slice(0, -suffix.length);
      for (const [tag, gloss, score] of data.lemmas?.[noun] || []) {
        if (tag !== "vs") continue;
        const compound = data.language === "es" ? "verbo compuesto" : "compound verb";
        const detail = ` (${compound}: ${noun} + ${suffix})${suruComponentTip(noun, data, gloss)}`;
        addInflection(candidates, form, `${noun} suru`, gloss, data.language, {score, priority: 1, detail});
      }
    }
  }

  function findContinuingMeanings(form, data) {
    if (!form || !data) return [];
    // Only a validated verb te-form can take this auxiliary.
    return findCandidates(form.teForm, data).flatMap(({verbTeForm}) => {
      if (!verbTeForm) return [];
      const {lemma, gloss, detail} = verbTeForm;
      return [{meaning: describeContinuousForm(form, lemma, gloss + detail, data.language), gloss}];
    });
  }

  function findCandidates(key, data, previousKey = "") {
    const word = normalizedKey(key);
    if (!word || !data || typeof data !== "object") return [];
    const previous = normalizedKey(previousKey);
    const candidates = [];
    const { nouns } = keySets(data);
    addDirectMeanings(candidates, word, data);
    if (word === "arigatougozaimashita") {
      const thanks = data.language === "es" ? "muchas gracias (gozaimashita es la forma cortés de pasado de gozaimasu)"
        : "thank you (gozaimashita is the polite past of gozaimasu)";
      addCandidate(candidates, thanks, 0, 1);
    }
    addParticleSenseHints(candidates, word, data);
    addIrregularForms(candidates, word, data);
    addRuleForms(candidates, word, data);
    addNounCopula(candidates, word, previous, data, nouns);
    addPronounPlural(candidates, word, previous, data);
    addSpacedSuru(candidates, word, previous, data);
    addAttachedSuru(candidates, word, data);
    for (const {meaning} of findContinuingMeanings(parseContinuousForm(word, previous), data)) {
      addCandidate(candidates, meaning, 0, previous ? 2 : 1);
    }

    candidates.sort((a, b) => b.priority - a.priority || b.score - a.score);
    const seen = new Set();
    const result = [];
    for (const candidate of candidates) {
      if (seen.has(candidate.text)) continue;
      seen.add(candidate.text);
      result.push(candidate);
      if (result.length === 4) break;
    }
    return result;
  }

  function findWordMeanings(key, data, previousKey) {
    return findCandidates(key, data, previousKey).map(candidate => candidate.text);
  }

  return { findWordMeanings, findContinuingMeanings, parseContinuousForm, describeContinuousForm, continuousForms };
});
