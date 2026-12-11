// Complete offline corpus; regenerate without network access or an AI service.
import {readFile, writeFile, mkdir, stat} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {parseArgs} from 'node:util';
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {annotateExample, romanizeSourceExample} from './tkg-context-meaning.mjs';
import {normalizeTopicParticleRomaji} from './topic-particle-romaji.mjs';
import core from '../deck-core.js';
import search from '../example-search.js';
import lookupApi from '../word-form-lookup.js';
import {buildConstructionIndex,buildBilingualConstructionSpellings} from './build-example-constructions.mjs';
import {buildAffixRoutes, buildSpanishAffixRoutes} from './build-example-affix-routes.mjs';
import {buildWordEntryIndex} from './build-word-entry-index.mjs';
import {buildSpanishCorpusParts} from './build-spanish-corpus-parts.mjs';
import {writeCorpusFile} from './write-corpus-file.mjs';

const root = new URL('../', import.meta.url);
const {values} = parseArgs({options: {
  'japanese-candidates': {type: 'string'},
  'english-candidates': {type: 'string'},
  'review-queue': {type: 'string'},
}});
const candidateOptions = ['japanese-candidates', 'english-candidates', 'review-queue'];
const refreshSpanish = candidateOptions.some(option => values[option] !== undefined);
if (refreshSpanish && candidateOptions.some(option => !values[option])) {
  throw new Error('Provide --japanese-candidates, --english-candidates, and --review-queue together.');
}
if (refreshSpanish) {
  for (const option of ['japanese-candidates', 'english-candidates']) {
    if (!(await stat(values[option])).isFile()) throw new Error(`--${option} must be a file.`);
  }
}
const read = async file => JSON.parse(await readFile(new URL(file, root), 'utf8'));
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const MAX_BYTES = 20_000_000;
const buckets = Array.from({length: 64}, () => []);
const aliasesById = new Map(), dedup = new Set(), reviewedSentences = new Map();
const correctedHeadwordGlosses = {
  '08955_ichigan:1': ['single-lens reflex (camera); SLR', 'single-lens camera (reflex or mirrorless)'],
  '28050_shinkeika:1': ['neurology department; neurology', 'department of psychiatry or neurology (depending on the hospital)'],
  '28194_hakuhyou:1': ['blank ballot; abstention vote', 'blank ballot; blank vote'],
};
const excludedMeaningAliases = {
  '03888_shin:3': new Set(['wick', 'marrow', 'staple (for stapler)', 'stuffing', 'pith']),
  '11047_suteeji:1': new Set(['level']),
  '06076_shoumikigen:1': new Set(['use-by date', 'expiry date', 'expiration date']),
  '27319_hekomasu:1': new Set(['to humiliate']),
  '28050_shinkeika:1': new Set(['neurology']),
  '28194_hakuhyou:1': new Set(['white ballot']),
  '28194_hakuhyou:2': new Set(['blank ballot']),
};
const coveredSenses = new Set(), linkedCandidates = new Map(), meaningAliasesById = new Map();
const counts = {sourceEntries: 0, sourceExamples: 0, records: 0, skippedReading: 0, excludedSourceExamples: 0,
  skippedSense: 0, skippedAnnotation: 0, replacedHeadwordExamples: 0, automaticAnnotations: 0, reviewedRecords: 0, linkedFallbackRecords: 0,
  correctedParticlePositions: 0, correctedHitPositions: 0, correctedClockPositions: 0,
  correctedVerbFormPositions: 0, correctedCopulaPositions: 0, correctedNiPositions: 0,
  correctedHitoPositions: 0, correctedResultStatePositions: 0, correctedCausalConnectorPositions: 0, correctedOwnerStemPositions: 0,
  correctedNandoPositions: 0, correctedAuxiliaryOkuPositions: 0, correctedAuxiliaryShimauPositions: 0,
  correctedPodcastPositions: 0, correctedObligationPositions: 0, correctedProhibitionPositions: 0,
  correctedPossibilityPositions: 0, correctedDirectionalPositions: 0, correctedQuantifierPositions: 0,
  correctedConcessivePositions: 0, correctedContinuingPositions: 0, correctedModalStatementPositions: 0,
  correctedReflexPositions: 0, correctedCarefulMannerPositions: 0, correctedQuantityBoundaryPositions: 0,
  correctedListYaPositions: 0};
const wordSet = new Set(), sentenceSet = new Set();
const editorialExamples = await read('scripts/corpus-example-editorial.json');
const {suruForms, resultStateForms, splitEndings, continuingFormLabels} = await read('scripts/corpus-verb-forms.json');
const replacedHeadwordExamples = new Set((await read('scripts/default-example-replacements.json'))
  .flatMap(row => row.oldSourceExampleId ? [row.oldSourceExampleId] : []));
const appliedEditorialExamples = new Set();
const languageNames = {eigo:'English', nihongo:'Japanese', chuugokugo:'Chinese', furansugo:'French',
  doitsugo:'German', supeingo:'Spanish', kankokugo:'Korean', roshiago:'Russian', itariago:'Italian', kantongo:'Cantonese'};
const quotationPredicate = /^(?:(?:omou|omotta|omotte|omoimasu|omoimashita|omowanai|omowanakatta)(?:iru|ita|imasu|imashita)?|iimashita|iu|iimasu|iwareta|iwareteiru)$/;
const indirectReportPredicate = /^(?:iwareru|iwareteita|tsutaerareteiru|tsutaerareta|kangaeta|kangaeteiru|kangaeteita|kangaerareteiru|handanshita|kimetsukeru|donatta|shitte)$/;
const reportTranslation = /\b(?:say|says|said|told|believe[ds]?|thought|consider(?:s|ed)?|understood|shouted|conclud(?:e|ed)|decid(?:e|ed)|learned|realiz(?:e|ed)|realise[ds]?|found out|word got out|according to)\b/i;
const contrast = /\b(?:but|although|though|however|yet)\b/i;
const causalTranslation = /\b(?:because|as a result|therefore|which is why|due to)\b|(?:^|[,;—])\s*since\b|[,;—]\s*so\b|\bso\b[^.!?]+\bthat\b/i;
const baseballClue = /\b(?:baseball|base hit|batter|fielder|first base|second base|third base|leadoff|pitcher|drove in)\b/i;
const motionVerbs = new Set(['00119_iku', '00254_kuru', '00508_kaeru']);
const purposeStems = {
  mi: ['00283_miru', 'stem of miru (see or watch)', /[見観]/, /\bto (?:see|watch|look at|view)\b/i],
  kai: ['00489_kau', 'stem of kau (buy)', /買/, /\bto (?:buy|purchase|pick up)\b/i],
  asobi: ['00550_asobu', 'stem of asobu (play or spend time together)', /遊/, /\bto (?:play|hang out|visit)\b/i],
  nomi: ['00322_nomu', 'stem of nomu (drink)', /飲/, /\bto (?:drink|have a drink)\b/i],
  tabe: ['00396_taberu', 'stem of taberu (eat)', /食/, /\bto (?:eat|have (?:a meal|lunch|dinner))\b/i],
};
const resultOfNaru = /^(?:naru|natta|natte|natteiru|natteita|narimasu|narimashita|naritai|naranai|naranakatta|narou|nareba|nattara)$/;
const formsOfSuru = /^(?:suru|shita|shite|shiteiru|shiteita|shiteimasu|shimasu|shimashita|shiyou|shinai|shinakatta)$/;
const easeForms = {
  yasuku: {adjective: '00464_yasui', ending: 'やすく', entryId: '18367_yasui'},
  nikuku: {adjective: '12744_nikui', ending: 'にくく', entryId: '02005_nikui'},
};
const auxiliaryShimauForms = {
  shimau: ['しまう', 'auxiliary shimau after a -te form (do something completely or end up doing it)'],
  shimatta: ['しまった', 'past of auxiliary shimau (something ended up happening or was done completely)'],
  shimaimasu: ['しまいます', 'polite form of auxiliary shimau (end up doing something or do it completely)'],
  shimaimashita: ['しまいました', 'polite past of auxiliary shimau (something ended up happening or was done completely)'],
  shimatte: ['しまって', 'te-form of auxiliary shimau (links the completed or unintended event to what follows)'],
  shimawanai: ['しまわない', 'negative of auxiliary shimau after a -te form'],
  shimawanakatta: ['しまわなかった', 'past negative of auxiliary shimau after a -te form'],
  shimai: ['しまい', 'continuative form of auxiliary shimau (links the completed or unintended event to what follows)'],
};

function correctAutomaticNi(example, sourceExample, positions) {
  const words = example.wordMeanings;
  for (const [i, word] of words.entries()) {
    if (word.romaji !== 'ni' || word.entryId !== '00314_ni'
        || !['destination', 'location of existence marker'].includes(word.meaning)) continue;
    const previous = words[i - 1], next = words[i + 1];
    if (!previous || !next) continue;
    const before = example.romaji.slice(positions[i - 1].index + positions[i - 1][0].length, positions[i].index);
    const after = example.romaji.slice(positions[i].index + positions[i][0].length, positions[i + 1].index);
    if (!/^\s+$/.test(before) || !/^\s+$/.test(after)) continue;
    let meaning, senseNumber;
    const purpose = Object.hasOwn(purposeStems, previous.romaji) ? purposeStems[previous.romaji] : null;
    if (purpose && motionVerbs.has(next.entryId) && purpose[2].test(sourceExample.japanese)
        && purpose[3].test(example.english)) {
      const [entryId, stemMeaning] = purpose;
      previous.meaning = stemMeaning;
      if (previous.entryId !== entryId && !(entryId === '00283_miru' && previous.entryId === '22793_miru')) {
        previous.entryId = entryId;
        delete previous.senseNumber;
      }
      [senseNumber, meaning] = [5, 'marks the purpose of the movement'];
    } else if (previous.entryId === '01164_koto'
        && indexById.get(words[i - 2]?.entryId)?.pos_tags?.some(tag => tag.startsWith('verb-'))
        && /^\s+$/.test(example.romaji.slice(positions[i - 2].index + positions[i - 2][0].length, positions[i - 1].index))
        && (formsOfSuru.test(next.romaji) || (next.entryId === '01970_naru' && resultOfNaru.test(next.romaji)))) {
      previous.senseNumber = 2;
      previous.meaning = 'nominalizer (turns the preceding action into a noun phrase)';
      meaning = formsOfSuru.test(next.romaji)
        ? 'part of koto ni suru (decide to do something or make it a rule)'
        : 'part of koto ni naru (it is decided or it comes about)';
    } else if (next.entryId === '01970_naru' && resultOfNaru.test(next.romaji)) {
      meaning = 'marks what something becomes or the resulting state';
    } else if (previous.romaji.length > 4 && previous.romaji.endsWith('teki') && sourceExample.japanese.includes('的')) {
      meaning = 'makes the -teki adjective act as an adverb';
    } else if (/^(?:ii|yoi|yokunai|yokatta)$/.test(next.romaji)
        && /\b(?:good|bad|beneficial|helpful|unhealthy|healthy|better|worse) for\b/i.test(example.english)) {
      meaning = 'marks who or what is helped or affected';
    } else if (word.senseNumber === 1 && next.romaji === 'wa' && next.entryId === '00079_ha') {
      meaning = 'combines ni with wa to set the topic or contrast';
    }
    if (meaning) {
      word.meaning = meaning;
      if (senseNumber) word.senseNumber = senseNumber;
      else delete word.senseNumber;
      counts.correctedNiPositions++;
    }
  }
}

function correctAutomaticParticles(example, sourceExample, positions) {
  const words = example.wordMeanings;
  const splitCausalConnector = /\bno de\b/.test(example.romaji)
    && causalTranslation.test(example.english)
    && [...example.romaji.matchAll(/\bno de\b/g)].length === 1
    && /⟦の→の：09472_no⟧(?:で|⟦で→で：00502_de⟧)/.test(sourceExample.japanese);
  for (const [i, word] of words.entries()) {
    const previous = words[i - 1];
    const next = words[i + 1];
    const after = example.romaji.slice(positions[i].index + positions[i][0].length);
    if (splitCausalConnector && word.romaji === 'no' && word.entryId === '09472_no' && word.senseNumber === 2
        && next?.romaji === 'de' && /^\s+de\b/.test(after) && !/^\s+de\s+(?:wa|mo)\b/.test(after)) {
      Object.assign(word, {entryId: '09501_node', senseNumber: 1, meaning: 'first part of no de, a connector that gives the reason'});
      Object.assign(next, {entryId: '09501_node', senseNumber: 1, meaning: 'part of no de (because, since)'});
      counts.correctedCausalConnectorPositions += 2;
      continue;
    }
    if (word.romaji === 'node' && word.entryId === '09472_no'
        && sourceExample.japanese.includes('⟦ので→の：09472_no⟧') && /^\s*,/.test(after)) {
      Object.assign(word, {entryId: '09501_node', senseNumber: 1, meaning: 'because, since (connects the reason to the following action)'});
      counts.correctedCausalConnectorPositions++;
      continue;
    }
    let correction;
    if (word.entryId === '00051_ga' && word.romaji === 'ga' && [1, 2].includes(word.senseNumber)
        && /^\s*,/.test(after) && contrast.test(example.english)
        && (/(?:masu|masen|mashita|datta|desu|deshita|nakatta|katta|teita)$/.test(previous?.romaji || '')
            || /^(?:to |past |negative |progressive |is$|was$)/i.test(previous?.meaning || ''))) {
      correction = [3, 'but, although (connects contrasting clauses)'];
    }
    if (word.entryId === '00512_to' && word.romaji === 'to' && word.senseNumber !== 3) {
      const reports = reportTranslation.test(example.english);
      if (quotationPredicate.test(next?.romaji || '')
          || (next?.romaji === 'itta' && /^past of iu\b/i.test(next.meaning))
          || (reports && indirectReportPredicate.test(next?.romaji || ''))) {
        correction = [3, 'marks reported speech, thought, or a quoted expression'];
      } else if ([1, 2].includes(word.senseNumber) && previous && next) {
        const head = indexById.get(previous.entryId);
        const tags = head?.pos_tags || [];
        const before = example.romaji.slice(positions[i - 1].index + positions[i - 1][0].length, positions[i].index);
        if (/^\s+$/.test(before) && head && previous.romaji === search.romanizeReading(head.reading)) {
          if ((tags.includes('onomatopoeia') || (tags.includes('adverb') && /^([a-z]+)\1$/.test(previous.romaji)))
              && (sourceExample.japanese.includes(`：${head.id}⟧⟦と→と：00512_to⟧`)
                || sourceExample.japanese.includes(`${head.reading}⟦と→と：00512_to⟧`))) {
            correction = [undefined, 'marks a sound or manner word used adverbially'];
          } else if (!reports && head.id !== '00515_iu'
              && tags.some(tag => tag.startsWith('verb-') && tag !== 'verb-suru')
              && /^\s*,/.test(after) && sourceExample.japanese.includes('⟦と→と：00512_to⟧、')) {
            correction = [4, 'if or when (links a situation to its result or to what happened next)'];
          }
        }
      }
    }
    if (word.entryId === '09472_no' && word.romaji === 'no' && word.senseNumber !== 3 && /^\s*\?/.test(after)
        && /^(?:to |past |progressive |negative |plain )/i.test(previous?.meaning || '')) {
      correction = [3, 'marks an informal question asking for an explanation or confirmation'];
    }
    if (!correction && word.entryId === '09472_no' && word.romaji === 'no'
        && word.senseNumber === 1 && word.meaning === 'possessive marker') {
      const meaning = previous?.entryId === '00504_kara' && previous.meaning === 'from'
        ? 'links the noun to a source or starting point'
        : "links a modifier to the following noun (often 'of')";
      correction = [1, meaning];
    }
    if (correction) {
      [word.senseNumber, word.meaning] = correction;
      counts.correctedParticlePositions++;
    }
  }
}

const zaruStems = {
  sezaru: ['00392_suru', 'classical negative form of suru (to do), used in -zaru wo enai'],
  iwazaru: ['00515_iu', 'classical negative form of iu (to say), used in -zaru wo enai'],
  torazaru: ['00565_toru', 'classical negative form of toru (to take), used in -zaru wo enai'],
  okurasezaru: ['02480_okuraseru', 'classical negative form of okuraseru (to delay), used in -zaru wo enai'],
  minaosazaru: ['04579_minaosu', 'classical negative form of minaosu (reconsider), used in -zaru wo enai'],
  okonawazaru: ['01238_okonau', 'classical negative form of okonau (carry out), used in -zaru wo enai'],
};

function correctFixedModalForms(example, sourceExample, positions) {
  const source = sourceExample.japanese;
  if (!/ざる|いけ|しれ|\{知\|し\}れ/.test(source)) return;
  const written = source.replace(/⟦([^→⟧]*)(?:→[^⟧]*)?⟧/g, '$1');
  const words = example.wordMeanings;
  const possibilities = [...written.matchAll(/かも(?:し|\{知\|し\})れ(?:ない|ません)/g)];
  const splitPossibility = [...example.romaji.matchAll(/\bka\s+mo\s+(shirenai|shiremasen)\b/g)];
  if (possibilities.length === 1 && splitPossibility.length === 1) {
    const start = positions.findIndex(token => token.index === splitPossibility[0].index);
    if (start >= 0) {
      for (const word of words.slice(start, start + 3)) {
        word.meaning = splitPossibility[0][1] === 'shiremasen'
          ? 'part of ka mo shiremasen (might be or might happen, polite)'
          : 'part of ka mo shirenai (might be or might happen)';
        word.entryId = '00164_kamoshirenai';
        word.senseNumber = 1;
        counts.correctedPossibilityPositions++;
      }
    }
  }
  if (/ざるを(?:\{得\|え\}|得|え)な/.test(written)) {
    const obligationEndings = {
      enai: 'have no choice but to do (completes -zaru wo enai)',
      enakatta: 'had no choice but to do (past of -zaru wo enai)',
      enaku: 'had no choice but to do (enaku natta, circumstances made it necessary)',
    };
    for (const phrase of example.romaji.matchAll(/\b([a-z]+zaru)\s+wo\s+(enai|enakatta|enaku(?=\s+natta\b))\b/g)) {
      const start = positions.findIndex(token => token.index === phrase.index);
      const [verb, particle, ending] = words.slice(start, start + 3);
      if (start < 0 || ending?.entryId !== '02014_eru') continue;
      particle.meaning = 'part of -zaru wo enai (have no choice but to do)';
      ending.meaning = obligationEndings[ending.romaji];
      delete ending.senseNumber;
      counts.correctedObligationPositions += 2;
      const form = Object.hasOwn(zaruStems, verb.romaji) ? zaruStems[verb.romaji] : null;
      if (form && verb.entryId === form[0]) {
        verb.meaning = form[1];
        delete verb.senseNumber;
        counts.correctedObligationPositions++;
      }
      const quotation = words[start - 1];
      if (verb.romaji === 'iwazaru' && quotation?.entryId === '00512_to' && written.includes('と{言|い}わざる')) {
        quotation.meaning = 'quotation marker (introduces what is said)';
        quotation.senseNumber = 3;
        counts.correctedObligationPositions++;
      }
    }
  }
  const prohibitions = [...written.matchAll(/(?<!なく)[てで]はいけ(?:ない|ません)/g)];
  const displayed = [...example.romaji.matchAll(/\b([a-z]+)\s+wa\s+(ikenai|ikemasen)\b/g)]
    .filter(match => /[td]e$/.test(match[1]) && !/nakute$/.test(match[1])
      && !/\bnaku\s+$/.test(example.romaji.slice(0, match.index)));
  if (prohibitions.length !== 1 || displayed.length !== 1
      || !/\b(?:must(?:n['’]t| not)|should(?:n['’]t| not)|not allowed|don['’]t|do not|can['’]t|cannot)\b/i.test(example.english)) return;
  const start = positions.findIndex(token => token.index === displayed[0].index);
  if (start < 0) return;
  const [form, particle, ending] = words.slice(start, start + 3);
  const teForm = /^-te form of |^connective ending -te/.test(form.meaning)
    || indexById.get(form.entryId)?.pos_tags?.some(tag => tag.startsWith('verb-'));
  if (!teForm || ending?.romaji !== displayed[0][2]) return;
  particle.meaning = 'part of -te/-de wa ikenai (prohibition)';
  ending.entryId = '02335_ikenai';
  ending.meaning = ending.romaji === 'ikemasen'
    ? 'must not do (polite, after a verb’s -te form and wa)'
    : 'must not do (after a verb’s -te form and wa)';
  delete ending.senseNumber;
  counts.correctedProhibitionPositions += 2;
}

function correctAutomaticForms(example, sourceExample, positions) {
  const words = example.wordMeanings;
  const auxiliaryOku = [...sourceExample.japanese.matchAll(/(?:[てで]→[^⟧]*⟧|[てで])おく(?=[⟦、。！？])/g)];
  const written = sourceExample.japanese.includes('しま')
    ? sourceExample.japanese.replace(/⟦([^→⟧]*)(?:→[^⟧]*)?⟧/g, '$1') : '';
  for (const [i, word] of words.entries()) {
    const previous = words[i - 1];
    const next = words[i + 1];
    const before = i > 0 ? example.romaji.slice(positions[i - 1].index + positions[i - 1][0].length, positions[i].index) : '';
    const after = example.romaji.slice(positions[i].index + positions[i][0].length);
    const ease = Object.hasOwn(easeForms, word.romaji) ? easeForms[word.romaji] : null;
    if (ease && word.entryId === ease.adjective && /^\s+$/.test(before)
        && indexById.get(previous?.entryId)?.pos_tags?.some(tag => tag.startsWith('verb-'))
        && (sourceExample.japanese.includes(`：${previous.entryId}⟧${ease.ending}`)
          || sourceExample.japanese.includes(`：${previous.entryId}⟧⟦${ease.ending}→`))) {
      const difficult = word.romaji === 'nikuku';
      const tendency = !difficult && /\b(?:tends? to|likely|prone to)\b/i.test(example.english);
      const meaning = difficult ? 'adverbial form of the verb suffix -nikui (hard to do or unlikely to happen)'
        : 'adverbial form of the verb suffix -yasui (easy to do or likely to happen)';
      Object.assign(word, {entryId: ease.entryId, senseNumber: tendency ? 2 : 1, meaning});
      counts.correctedVerbFormPositions++;
      continue;
    }
    if (word.romaji === 'oku' && auxiliaryOku.length === 1 && /^-te form of /.test(previous?.meaning || '')
        && /^\s+$/.test(before) && words.filter(token => token.romaji === 'oku').length === 1) {
      Object.assign(word, {entryId: '01092_oku', senseNumber: 2,
        meaning: 'do beforehand or leave in that state (auxiliary oku after the -te form)'});
      counts.correctedAuxiliaryOkuPositions++;
      const writtenNext = sourceExample.japanese.slice(auxiliaryOku[0].index + auxiliaryOku[0][0].length);
      if (next?.romaji === 'to' && next.entryId === '00512_to' && next.senseNumber !== 3
          && /^\s+to\b/.test(after) && writtenNext.startsWith('⟦と→と：00512_to⟧')) {
        Object.assign(next, {senseNumber: 4, meaning: 'if or when (marks a consequence of the preceding action)'});
        counts.correctedAuxiliaryOkuPositions++;
      }
      continue;
    }
    const shimau = Object.hasOwn(auxiliaryShimauForms, word.romaji) ? auxiliaryShimauForms[word.romaji] : null;
    if (shimau && word.entryId !== '03102_teshimau' && /^\s+$/.test(before)
        && (written.includes(`て${shimau[0]}`) || written.includes(`で${shimau[0]}`))
        && (/^(?:-?te-form of |-te form of |connective ending -te)/.test(previous?.meaning || '')
          || (/[td]e$/.test(previous?.romaji || '')
            && indexById.get(previous?.entryId)?.pos_tags?.some(tag => tag.startsWith('verb-') && tag !== 'verb-suru')))) {
      Object.assign(word, {entryId: '03102_teshimau', meaning: shimau[1]});
      delete word.senseNumber;
      counts.correctedAuxiliaryShimauPositions++;
      continue;
    }
    if (word.romaji === 'da' && word.meaning.startsWith('dui (one of the trigrams')
        && !sourceExample.japanese.includes('兌') && previous && /^\s+$/.test(before)) {
      Object.assign(word, {entryId: '09496_da', senseNumber: 1, meaning: 'plain copula (is, am, are)'});
      counts.correctedCopulaPositions++;
      continue;
    }
    if (word.romaji === 'datta' && word.meaning === 'is' && ['09496_da', '09485_desu'].includes(word.entryId)) {
      Object.assign(word, {entryId: '09496_da', senseNumber: 1, meaning: 'past plain copula (was, were)'});
      counts.correctedCopulaPositions++;
      continue;
    }
    if (word.entryId === '00903_tsuzuku' && (
      (word.romaji === 'tsuzuke' && /^(?:imperative of tsuzuku)/.test(word.meaning)
        && (/^\s+(?:te|ta|tai|tara|teori|teshimau|teikou|nagara|rareru|rarete|rareta|masu|nakereba)\b/.test(after)
          || (previous?.entryId === '00422_wo' && /^\s*,/.test(after))))
      || (word.romaji === 'tsuzukeru' && previous?.entryId === '00422_wo' && /^\s+$/.test(before))
    )) {
      const meaning = word.romaji === 'tsuzuke' ? 'stem of tsuzukeru (to continue)' : 'to continue (transitive tsuzukeru)';
      Object.assign(word, {entryId: '01231_tsuzukeru', senseNumber: 1, meaning});
      counts.correctedVerbFormPositions++;
    }
    const takesSplitEnding = (word.entryId === '01231_tsuzukeru' && word.romaji === 'tsuzuke')
      || (word.meaning.startsWith('stem of ') && indexById.get(word.entryId)?.pos_tags?.includes('verb-ichidan'))
      || (word.entryId === '00392_suru' && (word.romaji === 'sare' || word.romaji === 'shi'));
    if (takesSplitEnding && next && /^\s+[a-z]/i.test(after) && Object.hasOwn(splitEndings, next.romaji)) {
      next.meaning = splitEndings[next.romaji][0];
      delete next.entryId;
      delete next.senseNumber;
      counts.correctedVerbFormPositions++;
    }
    const form = Object.hasOwn(suruForms, word.romaji) ? suruForms[word.romaji] : null;
    if (form && word.entryId === '00392_suru'
        && /^(?:to (?:do|make|perform|cost|wear)|(?:negative )?passive of suru \((?:do|make)\))$/.test(word.meaning)) {
      const compound = previous && /^\s+$/.test(before)
        && indexById.get(previous.entryId)?.pos_tags?.includes('verb-suru');
      word.meaning = compound ? `${form[0]}; combined with ${previous.romaji}` : form[0];
      counts.correctedVerbFormPositions++;
      continue;
    }
    if (word.entryId === '00515_iu' && word.meaning === 'to say') {
      if (word.romaji === 'iwareta') word.meaning = 'past of iwareru (passive or honorific form of iu, to say or tell)';
      else if (word.romaji === 'iwareteiru') word.meaning = 'continuing form of iwareru (iwarete + iru; passive or honorific of iu, to say or tell)';
      else continue;
      counts.correctedVerbFormPositions++;
    }
    if (word.entryId === '00458_shiru' && word.meaning === 'to know') {
      if (word.romaji === 'shirareta') word.meaning = 'known (past of shirareru, usually the passive of shiru)';
      else if (word.romaji === 'shirareteiru') word.meaning = 'is known (shirarete + iru, continuing passive of shiru)';
      else continue;
      counts.correctedVerbFormPositions++;
    }
  }
}

function correctRepeatedFrequency(example, positions) {
  for (const phrase of example.romaji.matchAll(/\bnando\s+(mo|de\s+mo|demo)\b/gi)) {
    const start = positions.findIndex(token => token.index === phrase.index);
    const nando = example.wordMeanings[start];
    if (nando?.entryId !== '17592_nando') continue;
    const ending = phrase[1].toLowerCase();
    const particle = example.wordMeanings[start + 1];
    if (ending === 'mo') {
      nando.meaning = 'many times (in nando mo)';
      particle.meaning = 'emphasizes repetition in nando mo';
      counts.correctedNandoPositions += 2;
      continue;
    }
    nando.meaning = 'any number of times (in nando de mo)';
    particle.meaning = ending === 'demo'
      ? 'allows any number of repetitions in nando demo'
      : 'part of de mo, allowing any number of repetitions in nando de mo';
    if (ending !== 'demo') {
      example.wordMeanings[start + 2].meaning = 'part of de mo, allowing any number of repetitions in nando de mo';
    }
    counts.correctedNandoPositions += ending === 'demo' ? 2 : 3;
  }
}

const quantifierMo = {
  dare: ['だれ|誰', 'no one (with a negative predicate)', /\b(?:nobody|no one|anyone|anybody)\b/i,
    'everyone (universal quantifier)', /\b(?:everyone|everybody|we all|they all|all of us|all the people)\b/i,
    'anyone (free choice)', /\b(?:anyone|anybody|everyone|everybody|whoever)\b/i],
  nani: ['なに|何', 'nothing (with a negative predicate)', /\b(?:nothing|anything|not a thing|no (?:idea|effect|difference))\b/i],
  doko: ['どこ|何処', 'nowhere (with a negative predicate)', /\b(?:nowhere|anywhere|any place|no place|not (?:to |in |at )?a single place)\b/i,
    'everywhere (all places)', /\b(?:everywhere|all over|all (?:the )?places)\b/i,
    'anywhere (free choice)', /\b(?:anywhere|everywhere|wherever|any place|all over)\b/i],
  dochira: ['どちら|何方', 'neither (with a negative predicate)', /\b(?:neither|either one|not (?:like|want) either|none of the two)\b/i,
    'both (applies to the two options)', /\bboth\b/i, 'either one (free choice)', /\beither\b/i],
  dore: ['どれ|何れ', 'none of them (with a negative predicate)', /\b(?:none|not one|not any of)\b/i,
    'all of them (every one)', /\b(?:all|every one|each)\b/i, 'any one (free choice)', /\b(?:any one|any of them|whichever)\b/i],
  hitori: ['一人|ひとり|[1１]人', 'not even one person (with a negative predicate)', /\b(?:not (?:even )?(?:a single|one)|no one|nobody)\b/i],
  hitotsu: ['一つ|ひとつ|[1１]つ', 'not even one (with a negative predicate)', /\b(?:not (?:even )?one|not a single|without (?:missing|leaving) (?:even )?one|every last)\b/i],
  ichido: ['一度|いちど|[1１]度', 'not even once (with a negative predicate)', /\b(?:never|not (?:even )?once|without [^.]*a single)\b/i],
  ichimai: ['一枚|いちまい|[1１]枚', 'not even one (with a negative predicate)', /\b(?:not (?:even )?one|not a single|without [^.]*a single)\b/i],
  ichinichi: ['一日|いちにち|[1１]日', 'not even one day (with a negative predicate)', /\b(?:not (?:even )?one day|not a single day|without [^.]*a (?:single )?day)\b/i],
  isshuukan: ['一週間|いっしゅうかん|[1１]週間', 'not even one week (with a negative predicate)', /\b(?:not (?:even )?(?:one|a) week|without [^.]*a (?:single )?week|less than a week)\b/i],
  itsu: ['いつ|何時', null, null, null, null, 'anytime (free choice)', /\b(?:anytime|whenever|any time)\b/i],
};
const quantifierMoReading = new RegExp(
  `(?<![a-z'’])(${Object.keys(quantifierMo).join('|')})(?: *(ni|he|to|kara|made))? *(de *)?mo(?![a-z'’])`, 'gi');
const quantifierParticles = {ni: 'に', he: 'へ', to: 'と', kara: 'から', made: 'まで'};

function correctQuantifierMo(example, sourceExample, positions) {
  const matches = [...example.romaji.matchAll(quantifierMoReading)];
  if (!matches.length) return;
  const written = sourceExample.japanese.replace(/⟦([^→⟧]*)(?:→[^⟧]*)?⟧/g, '$1')
    .replace(/\{([^|{}]+)\|[^{}]+\}/g, '$1');
  for (const match of matches) {
    const phrase = match[0];
    const [, base, particle, de] = match.map(value => value?.toLowerCase());
    const [japanese, negative, negativeEnglish, universal, universalEnglish, any, anyEnglish] = quantifierMo[base];
    const spelling = new RegExp(`(?:${japanese})${quantifierParticles[particle] || ''}${de ? 'で' : ''}も`, 'g');
    if ([...written.matchAll(spelling)].length !== 1) continue;
    const start = positions.findIndex(token => token.index === match.index);
    if (start < 0) continue;
    const end = match.index + phrase.length;
    const following = example.romaji.slice(end).split(/[.,!?;:"']/)[0];
    const hasNegative = /\b(?:[a-z]+)?(?:nai|nakatta|nakute|nakereba|naide|masen(?:deshita)?|zuni|zu)(?=\s|$)/i.test(following);
    let meaning;
    if (particle === 'made' && base === 'itsu' && /\b(?:forever|indefinitely|for as long as|no matter how long)\b/i.test(example.english))
      meaning = 'forever or indefinitely (itsu made mo)';
    else if (particle === 'made' && base === 'doko' && /\b(?:as far as|no matter how far|endlessly|wherever)\b/i.test(example.english))
      meaning = 'as far as it goes (doko made mo)';
    else if (hasNegative && (!de || (base === 'doko' && !particle)) && negativeEnglish?.test(example.english)) meaning = negative;
    else if (de && anyEnglish?.test(example.english)) meaning = any;
    else if (!de && universalEnglish?.test(example.english)) meaning = universal;
    if (!meaning) continue;
    for (let i = start; i < positions.length && positions[i].index < end; i++) {
      const word = example.wordMeanings[i];
      word.meaning = meaning;
      delete word.entryId;
      delete word.senseNumber;
      counts.correctedQuantifierPositions++;
    }
  }
}

const modalStatementForms = [
  [/に(?:過|す)ぎ(?:ない|ません)/g, /\bni\s+sugi(?:nai|masen)\b/g, {
    ni: 'introduces what the claim is limited to (ni suginai)',
    suginai: 'is merely, is nothing more than (ni suginai)',
    sugimasen: 'is merely, is nothing more than (polite ni sugimasen)',
  }, /\b(?:nothing (?:but|more than)|no more than|merely|just|only|simply)\b/i],
  [/とは(?:限|かぎ)らない/g, /\bto\s+wa\s+kagiranai\b/g, {
    to: 'introduces the claim being qualified (to wa kagiranai)',
    wa: 'sets the preceding claim as the topic (to wa kagiranai)',
    kagiranai: 'is not necessarily true (to wa kagiranai)',
  }],
  [/(?:はず|筈)[がは]ない/g, /\bhazu\s+(?:ga|wa)\s+nai\b/g, {
    hazu: 'expectation based on what one knows (hazu ga nai, no way)',
    ga: 'marks the expectation being ruled out (hazu ga nai)',
    wa: 'sets the expectation as the topic (hazu wa nai)',
    nai: 'cannot be true or happen (hazu ga nai or hazu wa nai)',
  }],
  [/(?:わけ|訳)(?:が)?ない/g, /\bwake(?:\s+ga\s+|\s*)nai\b/g, {
    wake: 'the possibility under discussion (wake ga nai, no way)',
    ga: 'marks the possibility being ruled out (wake ga nai)',
    nai: 'there is no way that the preceding claim is true (wake ga nai)',
    wakenai: 'there is no way that (wake nai, informal wake ga nai)',
  }, /\b(?:no way|can['’]t|cannot|couldn['’]t|would never|impossible)\b/i],
  [/(?:わけ|訳)(?:では(?:ない|ありません)|じゃない)/g, /\b(?:wake\s*(?:de\s+wa\s+(?:nai|arimasen)|ja\s*nai)|wakedehanai)\b/g, {
    wake: 'the conclusion being denied or qualified (wake de wa nai)',
    de: 'copula in the negative expression wake de wa nai',
    wa: 'contrasts the conclusion with what is being asserted (wake de wa nai)',
    nai: 'it is not that, it does not mean that (wake de wa nai)',
    arimasen: 'it does not mean that (polite wake de wa arimasen)',
    janai: 'it is not that (informal wake ja nai)',
    ja: 'informal contraction of de wa (wake ja nai)',
    wakedehanai: 'it does not mean that (wake de wa nai)',
  }],
  [/(?:余儀|よぎ)なくされ/g, /\byoginaku\s+sare(?:teiru|ta)?\b/g, {
    yoginaku: 'without any other option (yoginaku sareru, be forced to)',
    sare: 'being forced to (continuative form of yoginaku sareru)',
    sareta: 'was or were forced to (past form of yoginaku sareru)',
    sareteiru: 'is or are being forced to (continuing form of yoginaku sareru)',
  }],
];

function correctModalStatementForms(example, sourceExample, positions) {
  const source = sourceExample.japanese;
  if (!/限|かぎら|わけ|訳|はず|筈|余儀|よぎなく|過ぎ|すぎ/.test(source)) return;
  const written = source.replace(/⟦([^→⟧]*)(?:→[^⟧]*)?⟧/g, '$1')
    .replace(/\{([^|{}]+)\|[^{}]+\}/g, '$1');
  for (const [spelling, reading, meanings, englishClue] of modalStatementForms) {
    const [match, second] = example.romaji.matchAll(reading);
    if (!match || second || [...written.matchAll(spelling)].length !== 1
        || (englishClue && !englishClue.test(example.english))) continue;
    const start = positions.findIndex(token => token.index === match.index);
    if (start < 0) continue;
    const end = match.index + match[0].length;
    for (let i = start; i < positions.length && positions[i].index < end; i++) {
      const word = example.wordMeanings[i];
      const meaning = meanings[word.romaji];
      if (!meaning) continue;
      word.meaning = meaning;
      delete word.entryId;
      delete word.senseNumber;
      counts.correctedModalStatementPositions++;
    }
  }
}

function correctSplitOmowazu(example, sourceExample, positions) {
  const [match, second] = example.romaji.matchAll(/\bomowa\s+zu\b/g);
  if (!match || second) return;
  const written = sourceExample.japanese.replace(/⟦([^→⟧]*)(?:→[^⟧]*)?⟧/g, '$1')
    .replace(/\{([^|{}]+)\|[^{}]+\}/g, '$1');
  if ([...written.matchAll(/(?:思|おも)わず/g)].length !== 1) return;
  const start = positions.findIndex(token => token.index === match.index);
  if (start < 0) return;
  const [verb, ending] = example.wordMeanings.slice(start, start + 2);
  verb.meaning = 'negative stem of omou (think), in omowazu (without thinking or in spite of oneself)';
  ending.meaning = 'classical negative ending -zu, completing omowazu (without thinking or in spite of oneself)';
  delete ending.entryId;
  delete ending.senseNumber;
  counts.correctedReflexPositions += 2;
}

const carefulMannerPredicates = new Set([
  '00827_arau', '00856_kangaeru', '00426_yomu', '00283_miru', '00483_kiku', '03926_shiboru',
]);

const quantityBoundaryNotes = {
  ijou: ['01308_ijou', '以上', 'at least (includes the stated amount)'],
  ika: ['01294_ika', '以下', 'at most (includes the stated amount)'],
  miman: ['00280_miman', '未満', 'less than (excludes the stated amount)'],
};

const writtenQuantityBoundary = /[0-9０-９一二三四五六七八九十百千万億兆](?:パーセント|キロ(?:メートル)?|メートル|時間|か月|箇月|ヶ月|人|名|歳|才|年|分|秒|日|月|円|件|個|冊|本|回|台|階|度|点|%|％)?(以上|以下|未満)/g;

function correctQuantityBoundaries(example, sourceExample) {
  if (!/以上|以下|未満/.test(sourceExample.japanese)) return;
  const written = sourceExample.japanese.replace(/⟦([^→⟧]*)(?:→[^⟧]*)?⟧/g, '$1')
    .replace(/\{([^|{}]+)\|[^{}]+\}/g, '$1');
  const boundaries = [...written.matchAll(writtenQuantityBoundary)].map(match => match[1]);
  if (!boundaries.length) return;
  const words = example.wordMeanings;
  for (const word of words) {
    const note = quantityBoundaryNotes[word.romaji];
    if (!Array.isArray(note)) continue;
    const [entryId, spelling, meaning] = note;
    if (word.entryId !== entryId || word.senseNumber !== 1
        || boundaries.filter(boundary => boundary === spelling).length !== 1
        || words.filter(other => other.romaji === word.romaji).length !== 1) continue;
    word.meaning = meaning;
    counts.correctedQuantityBoundaryPositions++;
  }
}

function correctListYa(example, sourceExample) {
  const words = example.wordMeanings;
  if (!words.some(word => word.romaji === 'ya' && word.entryId === '03096_ya')
      || !/\b(?:and|or|such as|including|like)\b/i.test(example.english)) return;
  const pairs = new Set();
  for (const [, before, after] of sourceExample.japanese.matchAll(
    /⟦[^⟦⟧]*：([0-9]+_[^⟧]+)⟧や(?=⟦[^⟦⟧]*：([0-9]+_[^⟧]+)⟧)/g
  )) {
    if (before !== '00945_ima' && indexById.get(before)?.pos_tags?.includes('noun')
        && indexById.get(after)?.pos_tags?.includes('noun')) {
      pairs.add(`${before}\0${after}`);
    }
  }
  for (const [i, word] of words.entries()) {
    if (word.romaji !== 'ya' || word.entryId !== '03096_ya'
        || !pairs.has(`${words[i - 1]?.entryId}\0${words[i + 1]?.entryId}`)) continue;
    [word.entryId, word.senseNumber, word.meaning] = [
      '10080_ya', 1, 'and, or (links items in a non-exhaustive list)',
    ];
    counts.correctedListYaPositions++;
  }
}

function correctLanguageAnnotations(example, sourceExample, reviewed) {
  const sourceExampleId = sourceExample.id;
  if (!reviewed) {
    correctQuantityBoundaries(example, sourceExample);
    correctListYa(example, sourceExample);
    const positions = [...example.romaji.matchAll(/[a-z]+(?:['’][a-z]+)*/gi)];
    if (positions.length === example.wordMeanings.length) {
      correctAutomaticParticles(example, sourceExample, positions);
      correctAutomaticNi(example, sourceExample, positions);
      correctAutomaticForms(example, sourceExample, positions);
      correctFixedModalForms(example, sourceExample, positions);
      correctModalStatementForms(example, sourceExample, positions);
      correctSplitOmowazu(example, sourceExample, positions);
      correctRepeatedFrequency(example, positions);
      correctQuantifierMo(example, sourceExample, positions);
    }
  }
  const words = example.wordMeanings;
  const translation = example.english.toLowerCase();
  words.forEach((word, i) => {
    if (!reviewed && word.romaji === 'yoku' && word.entryId === '00601_yoku'
        && /\b(?:carefully|thoroughly)\b/.test(translation)
        && words.filter(token => token.romaji === 'yoku').length === 1
        && /(?:よく|\{良\|よ\}く)/.test(sourceExample.japanese)) {
      const predicate = words[i + 1];
      const ending = words[i + 2];
      const splitThink = predicate?.romaji === 'kangae' && ending?.romaji === 'te'
        && /⟦\{考\|かんが\}え→[^⟧]+⟧て/.test(sourceExample.japanese);
      if (splitThink || carefulMannerPredicates.has(predicate?.entryId)) {
        [word.senseNumber, word.meaning] = [2, 'carefully or thoroughly (manner, yoku)'];
        counts.correctedCarefulMannerPositions++;
      }
      if (splitThink) {
        [predicate.entryId, predicate.senseNumber, predicate.meaning] = [
          '00856_kangaeru', 1, 'stem of kangaeru (think), before the separate -te ending',
        ];
        ending.meaning = 'the -te ending of kangaeru, linking it to the following expression';
        delete ending.entryId;
        delete ending.senseNumber;
        counts.correctedVerbFormPositions += 2;
      }
    }
    if (!reviewed && word.romaji === 'kyasuto' && word.entryId === '10872_kyasuto'
        && words[i - 1]?.romaji === 'poddo' && sourceExample.japanese.includes('ポッド⟦キャスト→キャスト：10872_kyasuto⟧')) {
      words[i - 1].meaning = 'first part of poddo kyasuto (podcast)';
      word.meaning = 'second part of poddo kyasuto (podcast)';
      delete word.entryId;
      delete word.senseNumber;
      counts.correctedPodcastPositions += 2;
    }
    if (!reviewed && word.entryId === '00476_hito' && word.romaji === 'hito' && word.meaning === 'other people'
        && /\b(?:people|person)\b/.test(translation)
        && !/\b(?:other people|others|someone|somebody|strangers?)\b/.test(translation)
        && words.filter(token => token.romaji === 'hito').length === 1) {
      [word.senseNumber, word.meaning] = [1, 'person, people'];
      counts.correctedHitoPositions++;
    }
    const language = languageNames[words[i - 1]?.romaji.toLowerCase()];
    if (word.entryId === '00502_de' && language && new RegExp(`\\bin ${language.toLowerCase()}\\b`).test(translation)) {
      const scope = words[i + 1]?.romaji === 'wa';
      if (!scope || !/^(?:na|ari|aru)/.test(words[i + 2]?.romaji || '')) {
        word.meaning = scope ? 'in (sets the language as the context)' : 'in (marks the language used)';
        word.senseNumber = scope ? 5 : 2;
      }
    }
    if (word.entryId === '00467_hanasu' && word.romaji === 'hanasemasu') word.meaning = 'can speak (polite potential of hanasu)';
    if (word.entryId === '00467_hanasu' && word.romaji === 'hanasareteiru') word.meaning = 'is spoken (passive te-iru form of hanasu)';
    if (!reviewed && word.meaning === 'ongoing action (after -te form)') {
      word.meaning = 'auxiliary after a -te or -de form (continuing action, state, or habit)';
      counts.correctedContinuingPositions++;
    }
    const formLabel = !reviewed && word.meaning.match(/^((?:negative )?(?:past )?progressive) of /)?.[1];
    if (formLabel) {
      word.meaning = continuingFormLabels[formLabel] + word.meaning.slice(formLabel.length);
      counts.correctedContinuingPositions++;
    }
    if (!reviewed && word.entryId === '11161_hitto' && word.romaji === 'hitto') {
      const baseball = baseballClue.test(translation);
      const search = /\bkensaku\b/.test(example.romaji) && /\bsearch(?:ed|ing)?\b/.test(translation);
      const success = /\b(?:became a (?:\w+ )?hit|was a (?:\w+ )?hit|hit product|hit chart)\b/.test(translation);
      if (baseball || search || success) {
        [word.senseNumber, word.meaning] = baseball ? [2, 'hit (baseball)'] : search ? [2, 'search result'] : [1, 'popular hit (a success)'];
        counts.correctedHitPositions++;
      }
    }
  });
  const correction = editorialExamples[sourceExampleId];
  if (!correction) return;
  if (example.romaji !== correction.romaji) throw new Error(`Editorial sentence changed: ${sourceExampleId}`);
  if (correction.translation) {
    if (example.english !== correction.translation[0]) throw new Error(`Editorial translation changed: ${sourceExampleId}`);
    example.english = correction.translation[1];
  }
  for (const [index, romaji, meaning, reference] of correction.annotations) {
    const word = words[index];
    if (word?.romaji !== romaji) throw new Error(`Editorial token changed: ${sourceExampleId} #${index + 1}`);
    word.meaning = meaning;
    if (reference !== undefined) {
      delete word.entryId;
      delete word.senseNumber;
      if (reference) [word.entryId, word.senseNumber] = reference;
    }
  }
  appliedEditorialExamples.add(sourceExampleId);
}

function add(row) {
  if (!core.normalizeWordMeanings(row.example.wordMeanings, row.example.romaji)) { counts.skippedAnnotation++; return; }
  const correction = correctedHeadwordGlosses[`${row.entryId}:${row.senseNumber}`];
  if (row.language === 'en' && correction) {
    const [original, approved] = correction;
    if (row.meaning !== original) throw new Error(`English headword gloss changed: ${row.entryId}:${row.senseNumber}`);
    row.meaning = approved;
  }
  const key = JSON.stringify([row.language, row.entryId, row.meaning, row.example.romaji, row.example.english]);
  if (dedup.has(key)) return;
  dedup.add(key);
  const bucket = createHash('sha256').update(search.wordKey(row.japanese)).digest()[0] % buckets.length;
  buckets[bucket].push(row);
  wordSet.add(search.wordKey(row.japanese));
  sentenceSet.add(JSON.stringify([row.language, row.example.romaji, row.example.english]));
  counts.records++;
  if (row.entryId && row.senseNumber) coveredSenses.add(`${row.entryId}:${row.senseNumber}`);
}
const englishEdits = new Map((await read('scripts/default-english-editorial.json')).map(edit => [edit.japanese, edit]));
for (const language of ['english', 'spanish']) {
  const deck = await read(`decks/${language}/most-common-2000${language === 'spanish' ? '-es' : ''}.json`);
  for (const card of deck.cards) card.examples.forEach((example, i) => {
    const meaning = (card.meanings || [card.english])[i], lang = language === 'spanish' ? 'es' : 'en';
    if (lang === 'en') {
      const sourceEnglish = englishEdits.get(card.japanese)?.translation?.[0] || example.english;
      reviewedSentences.set(JSON.stringify([search.wordKey(example.hiragana), sourceEnglish]), example);
    }
    add({japanese: card.japanese, hiragana: card.hiragana, meaning, language: lang, example, reviewed: true});
    counts.reviewedRecords++;
  });
}
const sourceManifest = await read('decks/source-data/tkg-suggestion-entries-32c267cb-manifest.json');
const entriesById = new Map();
for (const archive of sourceManifest.archives) {
  const bytes = await readFile(new URL(`decks/source-data/${archive.file}`, root));
  if (bytes.length !== archive.bytes || sha256(bytes) !== archive.sha256) throw new Error(`Invalid archive: ${archive.file}`);
  const payload = JSON.parse(gunzipSync(bytes));
  if (payload.sourceCommit !== sourceManifest.sourceCommit || payload.entries.length !== archive.entries) throw new Error('Invalid source metadata.');
  for (const record of payload.entries) {
    if (sha256(record.content) !== record.sha256) throw new Error(`Invalid entry hash: ${record.id}`);
    entriesById.set(record.id, JSON.parse(record.content));
  }
}
if (entriesById.size !== sourceManifest.entries) throw new Error('Incomplete source collection.');
const sourceIndexBytes = await readFile(new URL(`decks/source-data/${sourceManifest.indexFile}`, root));
if (sha256(sourceIndexBytes) !== sourceManifest.indexSha256) throw new Error('Source index mismatch.');
const index = JSON.parse(sourceIndexBytes);
const indexById = new Map(index.entries.map(row => [row.id, row]));
const lookup = JSON.parse(gunzipSync(await readFile(new URL('decks/romaji-english-jmdict-2026-11-02.json.gz', root))));

// Japanese spelling AND reading must agree before synonyms can be shared.
const cleanHead = value => String(value).replace(/\{([^{}|]+)\|[^{}]+\}/g, '$1').replace(/⟦(.*?)⟧/gs, (_, inner) => inner.split('→')[0]);
const lexicon = new Map();
{
  const tar = gunzipSync(await readFile(new URL('decks/source-data/jmdict-eng-3.6.2+20261102210542.json.tgz', root)));
  for (let offset = 0; offset + 512 <= tar.length;) {
    const name = tar.toString('utf8', offset, offset + 100).replace(/\0.*$/, '');
    if (!name) break;
    const size = parseInt(tar.toString('utf8', offset + 124, offset + 136).trim(), 8);
    if (name.endsWith('.json')) {
      const dictionary = JSON.parse(tar.toString('utf8', offset + 512, offset + 512 + size));
      for (const word of dictionary.words) for (const reading of word.kana) {
        const spellings = word.kanji.length ? word.kanji.map(item => item.text) : [reading.text];
        for (const spelling of spellings) {
          if (reading.appliesToKanji?.length && !reading.appliesToKanji.includes('*') && !reading.appliesToKanji.includes(spelling)) continue;
          const senses = word.sense.filter(sense =>
            (sense.appliesToKana.includes('*') || sense.appliesToKana.includes(reading.text)) &&
            (sense.appliesToKanji.includes('*') || sense.appliesToKanji.includes(spelling)))
            .map(sense => sense.gloss.filter(gloss => gloss.lang === 'eng').map(gloss => gloss.text));
          const key = `${search.wordKey(reading.text)}\0${spelling}`;
          if (!lexicon.has(key)) lexicon.set(key, []);
          lexicon.get(key).push(...senses);
        }
      }
      break;
    }
    offset += 512 + Math.ceil(size / 512) * 512;
  }
}
let processed = 0;
for (const sourceEntry of entriesById.values()) {
  counts.sourceEntries++;
  const japanese = search.romanizeReading(sourceEntry.reading);
  if (!/^[a-z' -]+$/i.test(japanese)) { counts.skippedReading += sourceEntry.examples.length; continue; }
  const readingAliases = new Set([japanese, sourceEntry.id.slice(6), sourceEntry.reading]);
  const pronouncedParticle = {'00079_ha': 'wa', '02473_he': 'e', '00422_wo': 'o'}[sourceEntry.id];
  if (pronouncedParticle) readingAliases.add(pronouncedParticle);
  for (const form of sourceEntry.conjugation?.forms || []) for (const polarity of ['affirmative', 'negative']) {
    const reading = romanizeSourceExample(form[polarity] || '').hiragana;
    if (/^[\u3040-\u30ff\s]+$/.test(reading)) readingAliases.add(search.romanizeReading(reading));
  }
  aliasesById.set(sourceEntry.id, [...readingAliases]);
  const jmdictSenses = lexicon.get(`${search.wordKey(sourceEntry.reading)}\0${cleanHead(sourceEntry.headword)}`) || [];
  const meaningAliases = new Map();
  for (const definition of sourceEntry.definitions || []) {
    const matched = jmdictSenses.map(glosses => ({glosses, score: search.senseScore(definition.gloss, glosses.join('; '))}))
      .filter(item => item.score >= 2.25).sort((a, b) => b.score - a.score);
    if (matched.length && (matched.length === 1 || matched[0].score > matched[1].score)) {
      const excluded = excludedMeaningAliases[`${sourceEntry.id}:${definition.sense_number}`];
      const glosses = excluded ? matched[0].glosses.filter(gloss => !excluded.has(gloss)) : matched[0].glosses;
      meaningAliases.set(definition.sense_number, glosses);
    }
  }
  meaningAliasesById.set(sourceEntry.id, meaningAliases);
  for (const archivedExample of sourceEntry.examples || []) {
    counts.sourceExamples++;
    const spelling = editorialExamples[archivedExample.id];
    let sourceExample = archivedExample;
    let reading = romanizeSourceExample(archivedExample.japanese);
    if (spelling?.sourceJapanese) {
      const [original, japanese] = spelling.sourceJapanese;
      if (original !== archivedExample.japanese || typeof japanese !== 'string' || japanese === original)
        throw new Error(`Invalid editorial Japanese source: ${archivedExample.id}`);
      const corrected = romanizeSourceExample(japanese);
      if (!spelling.translation && (corrected.romaji !== reading.romaji || corrected.hiragana !== reading.hiragana))
        throw new Error(`Editorial Japanese changed the reading without a translation correction: ${archivedExample.id}`);
      reading = corrected;
      sourceExample = {...archivedExample, japanese};
    }
    const example = {...reading, english: sourceExample.english};
    if (spelling?.exclude) {
      if (example.romaji !== spelling.romaji || example.english !== spelling.english)
        throw new Error(`Excluded source example changed: ${sourceExample.id}`);
      appliedEditorialExamples.add(sourceExample.id);
      counts.excludedSourceExamples++;
      continue;
    }
    if (spelling?.sourceRomaji) {
      const spaced = spelling.spacedRomaji ?? spelling.romaji;
      if (example.romaji !== spelling.sourceRomaji || spaced.replace(/\s/g, '') !== example.romaji.replace(/\s/g, ''))
        throw new Error(`Invalid editorial word spacing: ${sourceExample.id}`);
      example.romaji = spaced;
    }
    if (!example.english?.trim() || !/^[a-z\d\s'".,!?;:()%\-–—]+$/i.test(example.romaji) || !/[.?!]$/.test(example.romaji)) {
      counts.skippedReading++; continue;
    }
    const reviewed = reviewedSentences.get(JSON.stringify([search.wordKey(example.hiragana), example.english]));
    const result = reviewed ? {wordMeanings: reviewed.wordMeanings, review: []}
      : annotateExample({example, sourceEntry, sourceExample, entriesById, indexById, jmdict: lookup, resultStateForms});
    if (reviewed) Object.assign(example, reviewed);
    else {
      counts.correctedClockPositions += result.clockPositions;
      counts.correctedResultStatePositions += result.resultStatePositions;
      counts.correctedOwnerStemPositions += result.ownerStemPositions;
      counts.correctedDirectionalPositions += result.directionalPositions;
      counts.correctedConcessivePositions += result.concessivePositions;
      example.wordMeanings = result.wordMeanings.map((word, i) => {
        if (word.meaning !== 'Meaning needs review') return word;
        const choices = lookupApi.findWordMeanings(word.romaji, lookup, result.wordMeanings[i - 1]?.romaji || '');
        choices.sort((a, b) => search.overlap(b, example.english) - search.overlap(a, example.english));
        return {...word, meaning: choices[0] || 'Unresolved word; check the context of this example.'};
      });
      normalizeTopicParticleRomaji(example);
      if (result.review.length) counts.automaticAnnotations++;
    }
    let senseNumbers = sourceExample.sense_numbers || [];
    if (spelling?.senseNumbers) {
      const [original, corrected] = spelling.senseNumbers;
      if (JSON.stringify(senseNumbers) !== JSON.stringify(original) || !corrected.length
          || corrected.some(number => !sourceEntry.definitions.some(def => def.sense_number === number))) {
        throw new Error(`Invalid editorial sense correction: ${sourceExample.id}`);
      }
      senseNumbers = corrected;
    }
    const available = senseNumbers.map(number => sourceEntry.definitions.find(def => def.sense_number === number)).filter(Boolean);
    let definition = available.length === 1 ? available[0] : null;
    if (!definition) {
      const ownerIndex = example.wordMeanings.findIndex(word => word.entryId === sourceEntry.id);
      const owner = example.wordMeanings[ownerIndex];
      if (owner && !result.review.some(item => item.index === ownerIndex)) definition = available.find(def => def.sense_number === owner.senseNumber);
    }
    if (!definition) { counts.skippedSense++; continue; }
    // Keep default-deck objects separate from this corpus pass.
    example.wordMeanings = example.wordMeanings.map(word => ({...word}));
    correctLanguageAnnotations(example, sourceExample, reviewed);
    if (example.wordMeanings.some(word => /Unresolved word/.test(word.meaning))) { counts.skippedAnnotation++; continue; }
    // A word can have a clear, linked occurrence even if its own examples could
    // not be converted. Keep two useful sentences per sense as a fallback.
    const uncertainIndexes = new Set(result.review.map(item => item.index));
    for (const [i, word] of example.wordMeanings.entries()) {
      if (!word.entryId || !word.senseNumber || word.entryId === sourceEntry.id || uncertainIndexes.has(i)) continue;
      const target = entriesById.get(word.entryId);
      const targetSense = target?.definitions.find(def => def.sense_number === word.senseNumber);
      if (!targetSense || !/^[a-z' -]+$/i.test(search.romanizeReading(target.reading))) continue;
      const key = `${word.entryId}:${word.senseNumber}`;
      const candidates = linkedCandidates.get(key) || [];
      if (candidates.some(candidate => candidate.example.romaji === example.romaji)) continue;
      candidates.push({target, definition: targetSense, example, sourceOwnerId: sourceEntry.id, sourceExampleId: sourceExample.id,
        quality: search.naturalness(example) + (search.wordKey(word.romaji) === search.wordKey(target.reading) ? 1 : 0)});
      candidates.sort((a, b) => b.quality - a.quality);
      linkedCandidates.set(key, candidates.slice(0, 2));
    }
    if (replacedHeadwordExamples.has(sourceExample.id)) {
      counts.replacedHeadwordExamples++;
      continue;
    }
    const tier = indexById.get(sourceEntry.id)?.vocabulary_tier;
    const row = {japanese, hiragana: sourceEntry.reading, entryId: sourceEntry.id, senseNumber: definition.sense_number,
      meaning: definition.gloss, ...(meaningAliases.has(definition.sense_number) ? {meaningAliases: meaningAliases.get(definition.sense_number)} : {}),
      language: 'en', example, sourceExampleId: sourceExample.id,
      quality: (tier === 'basic' ? 0.3 : tier === 'core' ? 0.15 : 0) - Math.min(0.4, result.review.length * 0.03),
      annotationMethod: reviewed ? 'reviewed' : result.review.length ? 'contextual-automatic' : 'source-context'};
    add(row);
    const spanish = editorialExamples[sourceExample.id]?.spanish;
    if (spanish) {
      const [meaning, english, glosses] = spanish;
      if (glosses.length !== example.wordMeanings.length) throw new Error(`Incomplete Spanish annotations: ${sourceExample.id}`);
      const wordMeanings = example.wordMeanings.map((word, i) => ({...word, meaning: glosses[i]}));
      const {meaningAliases: _, ...shared} = row;
      add({...shared, meaning, language: 'es', reviewed: true, annotationMethod: 'reviewed', example: {...example, english, wordMeanings}});
    }
  }
  if (++processed % 2000 === 0) console.log(`Prepared ${processed}/${entriesById.size} entries; ${counts.records} example records.`);
}
if (Object.keys(editorialExamples).some(id => !appliedEditorialExamples.has(id))) throw new Error('Unmatched corpus editorial example.');
for (const [key, candidates] of linkedCandidates) {
  if (coveredSenses.has(key)) continue;
  for (const candidate of candidates) {
    const {target, definition, example, sourceOwnerId, sourceExampleId} = candidate;
    const meaningAliases = meaningAliasesById.get(target.id)?.get(definition.sense_number);
    add({japanese: search.romanizeReading(target.reading), hiragana: target.reading, entryId: target.id, senseNumber: definition.sense_number,
      meaning: definition.gloss, ...(meaningAliases ? {meaningAliases} : {}), language: 'en', example,
      sourceOwnerId, sourceExampleId, annotationMethod: 'linked-source-context', quality: -0.1});
    counts.linkedFallbackRecords++;
  }
}
await mkdir(new URL('decks/example-suggestions/', root), {recursive: true});
const parts = [], searchIndex = Object.create(null);
for (const bucket of buckets) {
  let chunk = [], bytes = 0;
  async function flush() {
    if (!chunk.length) return;
    const aliases = Object.fromEntries([...new Set(chunk.map(row => row.entryId).filter(Boolean))].map(id => [id, aliasesById.get(id) || []]));
    const content = JSON.stringify({format: 2, aliases, records: chunk}) + '\n';
    if (Buffer.byteLength(content) > MAX_BYTES) {
      if (chunk.length === 1) throw new Error('One record exceeds 20 MB.');
      const saved = chunk, half = Math.ceil(chunk.length / 2);
      chunk = saved.slice(0, half); await flush(); chunk = saved.slice(half); await flush(); chunk = []; return;
    }
    const file = `example-suggestions/part-${String(parts.length).padStart(3, '0')}.json`, number = parts.length;
    await writeCorpusFile(new URL(`decks/${file}`, root), content);
    parts.push({file, records: chunk.length, bytes: Buffer.byteLength(content), sha256: sha256(content)});
    for (const row of chunk) for (const key of new Set([row.japanese, row.hiragana, ...(aliasesById.get(row.entryId) || [])].flatMap(search.wordKeys))) {
      if (!searchIndex[key]) searchIndex[key] = [];
      if (!searchIndex[key].includes(number)) searchIndex[key].push(number);
    }
    chunk = []; bytes = 0;
  }
  for (const row of bucket) {
    const size = Buffer.byteLength(JSON.stringify(row)) + 1;
    if (bytes + size > 18_000_000) await flush();
    chunk.push(row); bytes += size;
  }
  await flush();
}
const manifest = {format: 2, source: 'TKG Japanese-English Learner’s Dictionary (CC0), pinned revision 32c267cb; JMdict synonym senses (CC BY-SA 4.0)',
  sourceCommit: sourceManifest.sourceCommit, maxPartBytes: MAX_BYTES, words: wordSet.size, records: counts.records,
  uniqueSentences: sentenceSet.size, searchKeys: Object.keys(searchIndex).length, parts, index: searchIndex};
if (refreshSpanish) {
  const assembler = fileURLToPath(new URL('./assemble-spanish-corpus.py', import.meta.url));
  const result = spawnSync('python', ['-X', 'utf8', assembler, '--manifest-stdin', '--archive-review-queue',
    ...candidateOptions.flatMap(option => [`--${option}`, values[option]])],
    {input: JSON.stringify({parts}), stdio: ['pipe', 'inherit', 'inherit']});
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`Spanish corpus assembly failed (${result.status ?? result.signal}).`);
}
manifest.constructions = await buildConstructionIndex(manifest, part => read(`decks/${part.file}`));
manifest.affixRoutes = await buildAffixRoutes(manifest, part => read(`decks/${part.file}`));
const spanish = await buildSpanishCorpusParts(manifest);
if (spanish) manifest.spanish = spanish;
manifest.spanishAffixRoutes = await buildSpanishAffixRoutes(manifest, part => read(`decks/${part.file}`));
manifest.constructionSpellings = await buildBilingualConstructionSpellings(manifest, part => read(`decks/${part.file}`));
const wordEntryIndexBytes = await buildWordEntryIndex(manifest);
const content = JSON.stringify(manifest) + '\n';
if (Buffer.byteLength(content) > MAX_BYTES) throw new Error('Example index exceeds 20 MB.');
await writeCorpusFile(new URL('decks/example-suggestions.json', root), content);
const report = {sourceCommit: sourceManifest.sourceCommit, ...counts, words: wordSet.size, uniqueSentences: sentenceSet.size,
  wordEntryIndexBytes,
  ...(spanish && {spanish}),
  searchKeys: manifest.searchKeys, parts: parts.length, totalPartBytes: parts.reduce((sum, part) => sum + part.bytes, 0),
  largestPartBytes: Math.max(...parts.map(part => part.bytes)), indexBytes: Buffer.byteLength(content),
  constructionKeys:Object.keys(manifest.constructions).length,
  constructionIndexBytes:Buffer.byteLength(JSON.stringify(manifest.constructions)),
  constructionSpellings:manifest.constructionSpellings.length,
  constructionSpellingBytes:Buffer.byteLength(JSON.stringify(manifest.constructionSpellings)),
  affixKeys:Object.keys(manifest.affixRoutes).length, affixRouteBytes:Buffer.byteLength(JSON.stringify(manifest.affixRoutes)),
  spanishAffixKeys:Object.keys(manifest.spanishAffixRoutes).length, spanishAffixRouteBytes:Buffer.byteLength(JSON.stringify(manifest.spanishAffixRoutes))};
await writeFile(new URL('decks/source-data/example-suggestions-build-report.json', root), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report, null, 2));
