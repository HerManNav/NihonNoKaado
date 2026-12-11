import {readFile} from 'node:fs/promises';
import search from '../example-search.js';
import {readSpanishCorpusPart} from './build-spanish-corpus-parts.mjs';

const starterExamples = JSON.parse(await readFile(new URL('english-affix-examples.json', import.meta.url), 'utf8'));

const stem = "[a-z][a-z']*";
const obligation = /\b(?:must(?!\s+not)|(?:have|has|had|need|needs|needed|got) to|required to)\b/i;
const prohibition = /\b(?:must(?:n't| not)|should(?:n't| not)|can(?:not|'t)|may not|not allowed|don't|do not)\b/i;
const permission = /\b(?:may I|can (?:I|we|you)|is it (?:okay|all right)|(?:it's|it is) (?:okay|fine|all right)|may (?:use|take|go)|allowed to)\b/i;
const noObligation = /\b(?:(?:don't|doesn't|do not|does not) (?:have|need) to|no need to|not necessary)\b/i;
const unavoidable = /\b(?:no (?:choice|option) but to|could not help but|cannot help but|can't help but)\b/i;
const ruledOut = /\b(?:no way|can['’]t|cannot|couldn['’]t|would never|impossible)\b/i;
const qualified = /\b(?:not|doesn['’]t|don['’]t|isn['’]t|aren['’]t|can['’]t|cannot|didn['’]t|wouldn['’]t|never)\b/i;
const forced = /\b(?:forced to|had to|have to|no choice but to|forc(?:e|es|ed|ing)(?:\s+\w+){1,6}\s+to)\b/i;
const MAX_EXAMPLES = 4;
const authoredOnly = {bare: true, authoredOnly: true};

function rule(japanese, meaning, aliases, source, english, options = {}) {
  return {
    japanese, meaning, aliases, english, ...options,
    surface: new RegExp(`(?<![a-z'’])(?:${source})(?![a-z'’])`, 'i'),
  };
}

// Each rule needs a Japanese span and independent evidence in its English
// translation. Bound lexical affixes with homophones use attested compounds
// rather than unrestricted startsWith/endsWith matches.
const rules = [
  ...['narimasen', 'naranai', 'ikemasen', 'ikenai'].flatMap(end => [
    rule(`-nakereba ${end}`, 'must do', ['must', 'have to', 'need to', 'obligation'],
      `${stem} *nakereba *${end}`, obligation, {bare: true, rejectEnglish: noObligation,
        ...(end === 'narimasen' && {corrections: ['-nareba arimasen', '-nakereba arimasen', '-nareba narimasen']})}),
    rule(`-nakute wa ${end}`, 'must do', ['must', 'have to', 'need to', 'obligation'],
      `${stem} *nakute *(?:wa|ha) *${end}`, obligation, {bare: true, rejectEnglish: noObligation}),
    ...(['ikemasen', 'ikenai'].includes(end) ? [rule(`-nai to ${end}`, 'must do', ['must', 'have to', 'need to', 'obligation'],
      `${stem} *nai *to *${end}`, obligation, {bare: true, rejectEnglish: noObligation})] : []),
  ]),
  rule('-nakya', 'have to do', ['must', 'have to', 'need to'], `${stem}nakya(?: *(?:ikenai|naranai))?`, obligation, {rejectEnglish: noObligation}),
  rule('-nakucha', 'have to do', ['must', 'have to', 'need to'], `${stem}nakucha(?: *(?:ikenai|naranai))?`, obligation, {rejectEnglish: noObligation}),
  ...['enai', 'enakatta'].map(end => rule(`-zaru wo ${end}`,
    end === 'enai' ? 'have no choice but to do something' : 'had no choice but to do something',
    end === 'enai' ? ['have no choice but to', 'cannot avoid doing'] : ['had no choice but to', 'could not avoid doing'],
    `${stem}zaru *wo *${end}`, unavoidable, {bare: true})),
  ...[
    ['-to wa kagiranai', 'say that a claim is not necessarily true', ['not necessarily','not always','no guarantee'],
      'to *wa *kagiranai', /\b(?:not necessarily|not always|isn['’]t always|doesn['’]t guarantee|not all|doesn['’]t necessarily)\b/i, /\(to wa kagiranai\)$/],
    ['-hazu ga nai', 'rule out a claim based on what one knows', ['there is no way','it cannot be true','impossible'],
      'hazu *ga *nai', ruledOut, /\(hazu ga nai or hazu wa nai\)$/],
    ['-hazu wa nai', 'rule out a claim based on what one knows', ['there is no way','it cannot be true','impossible'],
      'hazu *wa *nai', ruledOut, /\(hazu ga nai or hazu wa nai\)$/],
    ['-wake ga nai', 'say there is no way a claim can be true', ['no way','impossible','cannot happen'],
      'wake *ga *nai', ruledOut, /\(wake ga nai\)$/],
    ['-wake nai', 'say informally there is no way a claim can be true', ['no way','impossible','cannot happen'],
      'wake *nai', ruledOut, /\(wake (?:ga nai|nai, informal wake ga nai)\)$/],
    ['-wake de wa nai', 'deny an inference or qualify a statement', ['it does not mean that','it is not that','not necessarily'],
      'wake *de *(?:wa|ha) *nai', qualified, /\(wake de wa nai\)$/],
    ['-wake de wa arimasen', 'politely deny an inference or qualify a statement', ['it does not mean that','it is not that','polite denial'],
      'wake *de *(?:wa|ha) *arimasen', qualified, /\(polite wake de wa arimasen\)$/],
    ['-wake ja nai', 'deny an inference or qualify a statement in casual speech', ['it does not mean that','it is not that','casual denial'],
      'wake *ja *nai', qualified, /\(informal wake ja nai\)$/],
    ['-yoginaku sareta', 'was forced by circumstances to do something', ['was forced to','had no choice but to'],
      'yoginaku *sareta', forced, /\(past form of yoginaku sareru\)$/],
    ['-yoginaku sareteiru', 'is being forced by circumstances to do something', ['is being forced to','are being forced to'],
      'yoginaku *sarete *iru', forced, /\(continuing form of yoginaku sareru\)$/],
    ['-zaru wo enaku natta', 'circumstances left no choice but to do something', ['had no choice but to','was forced to'],
      `${stem}zaru *wo *enaku *natta`, forced, /\(enaku natta, circumstances made it necessary\)$/],
  ].map(([japanese, meaning, aliases, reading, english, endingNote]) =>
    rule(japanese, meaning, aliases, reading, english, {bare: true, endingNote,
      ...(japanese === '-wake de wa nai' && {corrections: ['-wakedehanai']})})),
  rule('-wake ga arimasen', 'say politely there is no way a claim can be true',
    ['no way', 'impossible', 'polite rejection of a possibility'], 'wake *ga *arimasen', ruledOut, authoredOnly),
  rule('-yoginaku sareru', 'be forced by circumstances to do something',
    ['be forced to', 'have no choice but to'], 'yoginaku *sareru', forced, authoredOnly),
  rule('-wake ni wa ikanai', 'cannot do something under the circumstances', ['cannot do it', 'cannot reasonably do', 'circumstances prevent it'],
    `${stem} *wake *ni *wa *ikanai`, null, authoredOnly),
  rule('-nai wake ni wa ikanai', 'cannot get out of doing something', ['have to do', 'cannot skip it', 'obligation'],
    `${stem}nai *wake *ni *wa *ikanai`, null, authoredOnly),
  ...['shirenai', 'shiremasen'].map(end => rule(`-ka mo ${end}`,
    end === 'shirenai' ? 'say that something might be true or happen' : 'say that something might be true or happen (polite)',
    ['might', 'perhaps', 'maybe', 'possibility'], `${stem} *ka *mo *${end}`, null, authoredOnly)),
  ...[
    ["dare mo","negative","no one with a negative verb",["nobody","not anyone"]],
    ["dare mo","universal","everyone without exception",["everybody","all people"]],
    ["dare ni mo","negative","to no one with a negative verb",["to nobody","not to anyone"]],
    ["dare to mo","negative","with no one with a negative verb",["with nobody","not with anyone"]],
    ["dare demo","choice","any person is possible",["anyone","anybody","whoever"]],
    ["dare to demo","choice","with anyone (free choice)",["with anyone","whoever"]],
    ["nani mo","negative","nothing with a negative verb",["not anything","not a thing"]],
    ["doko mo","universal","every place without exception",["everywhere","all places"]],
    ["doko mo","negative","no place with a negative verb",["nowhere","not anywhere"]],
    ["doko ni mo","negative","nowhere as a location or destination",["nowhere","not anywhere","no place"]],
    ["doko he mo","negative","to nowhere with a negative verb",["not go anywhere","nowhere"]],
    ["doko demo","choice","any place is possible",["anywhere","wherever","any place"]],
    ["itsu demo","choice","any time is possible",["anytime","whenever","at any time"]],
    ["itsu made mo","duration","go on indefinitely",["forever","indefinitely","for as long as"]],
    ["dochira mo","universal","both of two options",["both","both of them"]],
    ["dochira mo","negative","neither of two options with a negative verb",["neither","not either"]],
    ["dore mo","universal","all of several options",["all of them","every one"]],
    ["dore mo","negative","none of several options with a negative verb",["none of them","not any of them"]],
    ["dore demo","choice","any one of several options",["any of them","whichever"]],
    ["hitori mo","negative","not even one person",["not a single person","no one"]],
    ["hitotsu mo","negative","not even one thing",["not a single one","none"]],
    ["ichido mo","negative","not even once",["never once","not one time"]],
  ].map(([form, sense, meaning, aliases]) => rule(`-${form}`, meaning, aliases,
    form.replaceAll(' ', ' *'), null, {...authoredOnly, bare: false, exampleKey: `-${form} (${sense})`})),
  ...['te', 'de'].flatMap(form => [
    ['kuru', 'iku', ''], ['kita', 'itta', ' (past)'],
    ['kimasu', 'ikimasu', ' (polite)'], ['kimashita', 'ikimashita', ' (polite past)'],
  ].flatMap(([come, go, register]) => [
    [come, 'approach', 'move toward the viewpoint while doing something', ['come this way', 'bring', 'movement toward']],
    [come, 'development', 'show a change or activity developing up to a reference point', ['grow gradually', 'develop up to now', 'start to']],
    [come, 'return', 'do something and then come back', ['go and come back', 'do it and return']],
    [go, 'departure', 'move away from the viewpoint while doing something', ['go away', 'take along', 'movement away']],
    [go, 'continuation', 'continue or develop from a reference point onward', ['continue doing', 'develop onward', 'from now on']],
  ].map(([end, sense, meaning, aliases]) => rule(`-${form} ${end}`, meaning + register, aliases,
    `${stem} *${form} *${end}`, null, {...authoredOnly, bare: form === 'te', exampleKey: `-${form} ${end} (${sense})`})))),
  rule('-nakute mo ii', 'do not have to do', ['no need to', "don't have to", "don't need to"],
    `${stem}nakute *mo *ii(?: *desu)?`, noObligation, {bare: true}),
  rule('-nakute mo', 'even if someone does not do something', ['even without doing it', 'even if not'], `${stem}nakute *mo`, null, authoredOnly),
  ...['te', 'de'].flatMap(form => [
    ['kamawanai', 'say that doing something is acceptable', ['it is fine to', "I don't mind"]],
    ['kamaimasen', 'say politely that doing something is acceptable', ['it is fine to', 'permission, polite']],
    ['daijoubu', 'reassure someone that an action is okay', ['it is okay to', 'reassurance']],
    ['daijoubu desu', 'reassure someone politely that an action is okay', ['it is okay to', 'reassurance, polite']],
  ].map(([end, meaning, aliases]) => rule(`-${form} mo ${end}`, meaning, aliases,
    `${stem} *${form} *mo *${end.replaceAll(' ', ' *')}`, null, {...authoredOnly, bare: form === 'te'}))),
  ...['ta', 'da'].map(form => rule(`-${form} to shite mo`, 'even supposing that something happened', ['even if it happened', 'even assuming it happened'],
    `${stem}${form} *to *shite *mo`, null, {...authoredOnly, exampleKey: `-${form} to shite mo (event)`})),
  rule('-da to shite mo', 'even supposing that a situation is true', ['even if that is true', 'even assuming it is so'],
    `${stem} *da *to *shite *mo`, null, {...authoredOnly, exampleKey: '-da to shite mo (situation)'}),
  rule('-to itte mo', 'qualify what was just said', ['though I say', 'when I say', 'although I call it'],
    `${stem} *to *itte *mo`, null, authoredOnly),
  rule('-to wa ie', 'introduce a qualification or contrast', ['that said', 'even so', 'nevertheless'],
    'to *wa *ie', null, authoredOnly),
  rule('-ni mo kakawarazu', 'say what happened despite a circumstance', ['despite', 'in spite of'],
    `${stem} *ni *mo *kakawarazu`, null, authoredOnly),
  rule('-ni kakawarazu', 'say that a condition makes no difference', ['regardless of', 'irrespective of'],
    `${stem} *ni *kakawarazu`, null, authoredOnly),
  rule('-mono no', 'acknowledge a fact before contrasting it', ['although', 'though', 'even though'],
    `${stem} *mono *no`, null, {...authoredOnly, bare: false}),
  rule('-masen ka', 'make an invitation (polite)', ['would you like to', "why don't we", 'invitation'],
    `${stem}masen *ka`, null, {...authoredOnly, exampleKey: '-masen ka (invitation)'}),
  rule('-masen ka', 'ask a question with a polite negative verb', ['negative question', 'is there', "can't you"],
    `${stem}masen *ka`, null, {...authoredOnly, exampleKey: '-masen ka (question)'}),
  rule('-mashou', 'suggest doing something together', ["let's", 'let us', 'suggestion'],
    `${stem}mashou`, null, authoredOnly),
  rule('-mashou ka', 'offer to do something for someone', ['shall I', 'offer to help'],
    `${stem}mashou *ka`, null, {...authoredOnly, exampleKey: '-mashou ka (offer)'}),
  rule('-mashou ka', 'ask what to do together', ['shall we', 'ask for a joint suggestion'],
    `${stem}mashou *ka`, null, {...authoredOnly, exampleKey: '-mashou ka (suggestion)'}),
  ...['n', 'no', 'na n', 'na no'].flatMap(form => {
    const surface = `${stem} *${form.replaceAll(' ', ' *')}`;
    const options = {...authoredOnly, bare: form === 'n'};
    return [
      rule(`-${form} da`, 'give an explanation or context (plain)', ['the thing is', 'here is why', 'explanation'],
        `${surface} *da`, null, options),
      rule(`-${form} desu`, 'give an explanation or context (polite)', ['the thing is', 'here is why', 'polite explanation'],
        `${surface} *desu`, null, options),
      rule(`-${form} desu ka`, 'ask about the explanation or situation (polite)', ['ask for an explanation', 'ask about the situation'],
        `${surface} *desu *ka`, null, options),
    ];
  }),
  rule('-no da', 'say who something belongs to (plain)', ['belongs to', 'is mine', 'possession'],
    `${stem} *no *da`, null, {...authoredOnly, bare: false, exampleKey: '-no da (possessive)'}),
  rule('-no desu', 'say who something belongs to (polite)', ['belongs to', 'is mine', 'polite possession'],
    `${stem} *no *desu`, null, {...authoredOnly, bare: false, exampleKey: '-no desu (possessive)'}),
  rule('-no desu ka', 'ask who something belongs to (polite)', ['is this yours', 'whose is it', 'ask about possession'],
    `${stem} *no *desu *ka`, null, {...authoredOnly, bare: false, exampleKey: '-no desu ka (possessive)'}),
  rule('-no ka', 'frame a direct or embedded question (plain)', ['ask a question', 'wonder whether', 'embedded question'],
    `${stem} *no *ka`, null, {...authoredOnly, bare: false}),
  rule('-no darou', 'wonder about something or make a guess (plain)', ['I wonder', 'could it be', 'guess'],
    `${stem} *no *darou`, null, authoredOnly),
  rule('-koto', 'turn a verb clause into a noun phrase', ['nominalizer', 'verb clause as a noun'],
    `${stem} *koto`, null, {...authoredOnly, bare: false}),
  rule('-koto ga dekiru', 'be able to do something or have the option to do it', ['can do', 'be able to', 'ability'],
    `${stem} *koto *ga *dekiru`, null, authoredOnly),
  rule('-koto ni suru', 'decide to do something or make it a rule', ['decide to', 'make it a rule'],
    `${stem} *koto *ni *suru`, null, authoredOnly),
  rule('-koto ni naru', 'turn out that something will happen as a result', ['the result will be', 'end up doing', 'it follows that'],
    `${stem} *koto *ni *naru`, null, authoredOnly),
  rule('-koto ni natteiru', 'have an existing rule or arrangement', ['be scheduled to', 'be supposed to', 'existing rule'],
    `${stem} *koto *ni *natte *iru`, null, authoredOnly),
  rule('-you ni', 'act so that a result is possible or prevented', ['so that', 'in order to', 'to prevent'],
    `${stem} *you *ni`, null, {...authoredOnly, exampleKey: '-you ni (purpose)'}),
  rule('-you ni', 'do something like an example or in the way described', ['like', 'as shown', 'in the same way'],
    `${stem} *you *ni`, null, {...authoredOnly, exampleKey: '-you ni (manner)'}),
  rule('-you na', 'describe a noun with a comparison', ['like', 'similar to', 'resembling'],
    `${stem} *you *na`, null, authoredOnly),
  ...['da', 'desu'].flatMap(end => {
    const form = end === 'da' ? 'plain' : 'polite';
    return [
      rule(`-you ${end}`, `infer what seems to be true (${form})`, ['it seems', 'it appears', 'apparently'],
        `${stem} *you *${end}`, null, {...authoredOnly, exampleKey: `-you ${end} (inference)`}),
      rule(`-you ${end}`, `say that something resembles something else (${form})`, ['it is like', 'resembles', 'comparison'],
        `${stem} *you *${end}`, null, {...authoredOnly, exampleKey: `-you ${end} (comparison)`}),
    ];
  }),
  rule('-you ni naru', 'come to do something or become able to do it', ['start doing', 'become able to', 'change in ability'],
    `${stem} *you *ni *naru`, null, authoredOnly),
  rule('-you ni natta', 'began doing something or became able to do it', ['started doing', 'became able to', 'past change'],
    `${stem} *you *ni *natta`, null, authoredOnly),
  rule('-you ni suru', 'try to do something or make sure it happens', ['try to', 'make sure to', 'make an effort'],
    `${stem} *you *ni *suru`, null, authoredOnly),
  rule('-you ni shiteiru', 'make an ongoing effort or make a point of doing something', ['make a point of', 'keep trying to', 'habitual effort'],
    `${stem} *you *ni *shite *iru`, null, authoredOnly),
  rule('-you ni iu', 'tell someone to do something', ['tell someone to', 'give an instruction'],
    `${stem} *you *ni *iu`, null, authoredOnly),
  rule('-you ni iwareta', 'was told to do something', ['was asked to', 'someone told me to', 'received an instruction'],
    `${stem} *you *ni *iwareta`, null, authoredOnly),
  rule('-node', 'because, since (gives a reason)', ['reason', 'explanation of the cause'],
    `${stem} *no *de`, null, authoredOnly),
  rule('-na node', 'because something is (after a noun or na-adjective)', ['reason after a noun', 'reason after a na-adjective'],
    `${stem} *na *no *de`, null, {...authoredOnly, bare: false}),
  rule('-kara', 'because (gives a reason directly)', ['because', 'reason', 'justification'],
    `${stem} *kara`, null, {...authoredOnly, bare: false}),
  rule('-da kara', 'because something is (plain, after a noun or na-adjective)', ['because it is', 'reason after a noun'],
    `${stem} *da *kara`, null, {...authoredOnly, bare: false}),
  rule('-na', 'link a na-adjective to the noun it describes', ['modify a noun', 'na-adjective', 'adjectival linker'],
    `${stem} *na`, null, {...authoredOnly, bare: false, exampleKey: '-na (modifier)'}),
  rule('-na', 'tell someone firmly not to do something', ['do not', 'prohibition', "don't"],
    `${stem} *na`, null, {...authoredOnly, bare: false, exampleKey: '-na (prohibition)'}),
  rule('-na', 'express a personal feeling or wish at the end of a sentence', ['I wish', 'what a', 'reflection'],
    `${stem} *na`, null, {...authoredOnly, bare: false, exampleKey: '-na (reflection)'}),
  rule('-shi', 'give another reason or add another quality', ['on top of that', 'and also', 'list reasons'],
    `${stem} *shi`, null, {...authoredOnly, bare: false, exampleKey: '-shi (listing)'}),
  rule('-shi', 'use the stem of suru to connect actions in writing', ['suru stem', 'connect actions', 'continuative stem'],
    `${stem} *shi`, null, {...authoredOnly, bare: false, exampleKey: '-shi (suru stem)'}),
  ...['masu', 'masen', 'desu'].flatMap(end => [
    rule(`-${end} node`, 'give a reason in polite speech (node)', ['because', 'since', 'polite reason'],
      `${stem} *${end} *no *de`, null, authoredOnly),
    rule(`-${end} kara`, 'give a reason directly in polite speech (kara)', ['because', 'reason', 'polite explanation'],
      `${stem} *${end} *kara`, null, {...authoredOnly, bare: end === 'masen'}),
  ]),
  rule('-tame ni', 'in order to do something (purpose)', ['in order to', 'so as to', 'purpose'],
    `${stem} *tame *ni`, null, {...authoredOnly, exampleKey: '-tame ni (purpose)'}),
  rule('-tame ni', 'because something happened (cause)', ['because', 'since', 'cause'],
    `${stem} *tame *ni`, null, {...authoredOnly, exampleKey: '-tame ni (cause)'}),
  rule('-no tame ni', 'for someone or something (benefit or purpose)', ['for the sake of', 'for someone', 'beneficiary'],
    `${stem} *no *tame *ni`, null, {...authoredOnly, exampleKey: '-no tame ni (benefit)'}),
  rule('-no tame ni', 'due to something (cause after a noun)', ['due to', 'because of', 'cause after a noun'],
    `${stem} *no *tame *ni`, null, {...authoredOnly, exampleKey: '-no tame ni (cause)'}),
  ...['te', 'de'].flatMap(form => {
    const surface = `${stem}${form} *`;
    const contracted = form === 'te' ? 'cha' : 'ja';
    return [
      ...['shimau', 'shimatta'].flatMap(end => {
        const past = end === 'shimatta';
        return [
          rule(`-${form} ${end}`, past ? 'finished doing something completely' : 'finish doing something completely',
            ['finish', 'finish doing', 'do completely', 'do all of it'], `${surface}${end}`, null,
            {...authoredOnly, exampleKey: `-${form} ${end} (completion)`}),
          rule(`-${form} ${end}`, past ? 'ended up doing something unintended or regrettable'
            : 'end up doing something unintended or regrettable', ['end up doing', 'by mistake', 'do unintentionally', 'unintended result'],
            `${surface}${end}`, null, {...authoredOnly, exampleKey: `-${form} ${end} (result)`}),
        ];
      }),
      rule(`-${form} shimaimasu`, 'finish or end up doing something (polite)', ['polite', 'finish', 'end up'],
        `${surface}shimaimasu`, null, authoredOnly),
      rule(`-${form} shimaimashita`, 'finished or ended up doing something (polite past)', ['polite past', 'finished', 'ended up'],
        `${surface}shimaimashita`, null, authoredOnly),
      rule(`-${form} shimatte`, 'link a completed or unintended event to what follows', ['after finishing', 'ended up', 'connect events'],
        `${surface}shimatte`, null, authoredOnly),
      ...[
        ['u', 'finish or end up doing something (spoken contraction)', 'finish'],
        ['tta', 'finished or ended up doing something (spoken past)', 'finished'],
        ['tte', 'link a completed or unintended event (spoken contraction)', 'connect events'],
        ['imasu', 'finish or end up doing something (spoken, polite)', 'polite'],
        ['imashita', 'finished or ended up doing something (spoken, polite past)', 'polite past'],
      ].map(([end, meaning, alias]) => rule(`-${contracted}${end}`, meaning, [alias, 'spoken contraction'],
        `${stem}${contracted}${end}`, null, {...authoredOnly, bare: end !== 'u'})),
    ];
  }),
  ...['te', 'de'].flatMap(form => [
    ...['ikenai', 'ikemasen'].map(end => rule(`-${form} wa ${end}`, 'must not do', ['not allowed to', "don't", 'should not'],
      `${stem}${form} *(?:wa|ha) *${end}`, prohibition, {bare: true, exclude: /nakute/i})),
    ...['', ' desu', ' desu ka'].map(end => rule(`-${form} mo ii${end}`, 'may do',
      ['allowed to', 'okay to', 'permission', 'may I', 'can I'],
      `${stem}${form} *mo *ii${end ? end.replaceAll(' ', ' *') : '(?: *desu)?(?: *ka)?'}`,
      permission, {bare: true, exclude: /nakute/i})),
    rule(`-${form} kudasai`, 'please do', ['please', 'request'],
      `${stem}${form} *kudasai`, /\bplease\b/i, {bare: true, exclude: /naide/i, rejectEnglish: /\bplease (?:do not|don't|never)\b/i}),
    rule(`-${form} kuremasen ka`, 'ask someone to do a favor', ['could you help me', 'request a favor'],
      `${stem}${form} *kuremasen *ka`, null, authoredOnly),
    rule(`-${form} moraemasen ka`, 'ask if someone can do something for you', ['could you do this for me', 'ask to receive help'],
      `${stem}${form} *moraemasen *ka`, null, authoredOnly),
    rule(`-${form} itadakemasen ka`, 'ask for a favor (deferential)', ['would you be able to', 'deferential request'],
      `${stem}${form} *itadakemasen *ka`, null, authoredOnly),
    rule(`-${form} kudasaimasen ka`, 'ask someone to do something (very politely)', ['would you please', 'very polite request'],
      `${stem}${form} *kudasaimasen *ka`, null, authoredOnly),
    rule(`-${form} kara`, 'after doing', ['after', 'once done'],
      `${stem}${form} *kara`, /\b(?:after|once)\b/i, {bare: true}),
    rule(`-${form} miru`, 'try doing', ['try to', 'give it a try'],
      `${stem}${form} *mi(?:ru|ta|te|masu|mashita|you)`, /\b(?:try|tried|trying|see what)\b/i),
    rule(`-${form} oku`, 'do in advance', ['do beforehand', 'prepare in advance'],
      `${stem}${form} *oku`, null, {...authoredOnly, exampleKey: `-${form} oku (preparation)`}),
    rule(`-${form} oku`, 'leave something in that state', ['keep it that way', 'leave it as it is'],
      `${stem}${form} *oku`, null, {...authoredOnly, exampleKey: `-${form} oku (state)`}),
    rule(`-${form} oita`, 'did in advance (plain past)', ['did beforehand', 'prepared in advance'],
      `${stem}${form} *oita`, null, authoredOnly),
    rule(`-${form} okimasu`, 'do in advance or leave in that state (polite)', ['will prepare', 'will leave it that way'],
      `${stem}${form} *okimasu`, null, authoredOnly),
    rule(`-${form} okimashita`, 'did in advance or left in that state (polite past)', ['prepared beforehand', 'left it that way'],
      `${stem}${form} *okimashita`, null, authoredOnly),
    rule(`-${form} oite kudasai`, 'please do in advance or leave in that state', ['please prepare', 'please leave it that way'],
      `${stem}${form} *oite *kudasai`, null, authoredOnly),
    rule(`-${form} iru`, 'be doing or be in a continuing state', ['ongoing action', 'continuing state', 'habit'],
      `${stem}${form} *i(?:ru|masu)`, null, authoredOnly),
    rule(`-${form} ita`, 'was doing or was in a continuing state', ['past ongoing action', 'past continuing state'],
      `${stem}${form} *i(?:ta|mashita)`, null, authoredOnly),
    rule(`-${form} inai`, 'be not doing or have not done yet', ['not doing', 'not yet', 'negative continuing form'],
      `${stem}${form} *i(?:nai|masen)`, null, authoredOnly),
    rule(`-${form} inakatta`, 'was not doing or had not done yet', ['past negative continuing form', 'had not happened yet'],
      `${stem}${form} *inakatta`, null, authoredOnly),
    rule(`-${form} imasu`, 'be doing or be in a continuing state (polite)', ['ongoing action', 'continuing state', 'habit'],
      `${stem}${form} *imasu`, null, authoredOnly),
    rule(`-${form} imashita`, 'was doing or was in a continuing state (polite)', ['past ongoing action', 'past continuing state'],
      `${stem}${form} *imashita`, null, authoredOnly),
    rule(`-${form} imasen`, 'be not doing or have not done yet (polite)', ['not doing', 'not yet', 'negative continuing form'],
      `${stem}${form} *imasen`, null, authoredOnly),
    rule(`-${form} imasen deshita`, 'was not doing or had not done yet (polite)', ['past negative continuing form', 'had not happened yet'],
      `${stem}${form} *imasen *deshita`, null, authoredOnly),
    rule(`-${form} aru`, 'be left in a prepared state', ['result of a deliberate action', 'have prepared'],
      `${stem}${form} *a(?:ru|rimasu)`, null, {...authoredOnly, bare: form === 'te'}),
    rule(`-${form} hoshii`, 'want someone to do something', ['want you to', 'would like someone to'],
      `${stem}${form} *hoshii`, null, authoredOnly),
    rule(`-${form} ageru`, 'do something for someone', ['do a favor', 'do for another person'],
      `${stem}${form} *age(?:ru|ta|te|masu|mashita)`, null, authoredOnly),
    rule(`-${form} kureru`, 'someone does something for me', ['do for me', 'do for us', 'receive a favor'],
      `${stem}${form} *kure(?:ru|ta|te|masu|mashita)`, null, authoredOnly),
    rule(`-${form} morau`, 'get someone to do something for me', ['have someone do', 'receive help'],
      `${stem}${form} *mor(?:au|atta|atte|aimasu|aimashita)`, null, authoredOnly),
    rule(`-${form} mo`, 'even if you do', ['even when', 'concession'],
      `${stem}${form} *mo`, null, {...authoredOnly, bare: form === 'te'}),
  ]),
  rule('-tari suru', 'do things such as', ['examples of activities', 'list representative actions'],
    `(?:${stem}(?:tari|dari)\\b[^.?!]*?)?${stem}(?:tari|dari) *suru`, null, authoredOnly),
  ...['ta', 'da'].map(form => rule(`-${form} bakari`, 'have just done', ['just did', 'recently completed'],
    `${stem}${form} *bakari`, null, authoredOnly)),
  rule('-naide kudasai', 'please do not', ["please don't", 'negative request'],
    `${stem}naide *kudasai`, /\bplease (?:do not|don't|never)\b/i, {bare: true}),
  rule('-naide', 'without doing', ['without'],
    `${stem}naide(?= +(?!kudasai\\b)[a-z])`, /\bwithout \w+ing\b/i),
  rule('-nai you ni', 'so as not to', ['so that you do not', 'avoid doing'],
    `${stem} *nai *you *ni`, /\b(?:so as not to|so (?:that )?\w+ (?:don't|doesn't|won't)|avoid|be careful not to)\b/i, {bare: true}),
  rule('-tara', 'if', ['conditional', 'if and when'],
    `${stem}(?:tara|dara)`, /\bif\b/i),
  rule('-tara', 'when', ['after', 'once'],
    `${stem}(?:tara|dara)`, /\b(?:when|once|after)\b/i),
  rule('-to', 'if or when (a regular consequence)', ['if', 'when', 'automatic result'],
    `${stem} *to`, null, {...authoredOnly, bare: false, exampleKey: '-to (result)'}),
  rule('-to', 'when something happened next or was discovered', ['when', 'on doing', 'next event'],
    `${stem} *to`, null, {...authoredOnly, bare: false, exampleKey: '-to (sequence)'}),
  rule('-da to', 'if something is that way (noun or na-adjective)', ['if it is', 'when it is'],
    `${stem} *da *to`, null, {...authoredOnly, bare: false}),
  rule('-nai to', 'if something does not happen (expected result)', ['if not', 'otherwise', 'negative condition'],
    `${stem}nai *to`, null, authoredOnly),
  rule('-ba', 'if (conditional verb form)', ['if', 'in the event that', 'conditional'],
    `${stem}ba`, null, {...authoredOnly, bare: false}),
  rule('-eba', 'if a godan verb action happens', ['if', 'godan conditional'],
    `${stem}eba`, null, {...authoredOnly, bare: false}),
  rule('-reba', 'if an ichidan verb action happens', ['if', 'ichidan conditional'],
    `${stem}reba`, null, {...authoredOnly, bare: false}),
  rule('-kereba', 'if something is that way (i-adjective)', ['if it is', 'i-adjective conditional'],
    `${stem}kereba`, null, authoredOnly),
  rule('-nakereba', 'if something does not happen (negative ba-form)', ['if not', 'unless'],
    `(?:${stem})?nakereba`, null, authoredOnly),
  rule('-nara', 'if that is the case or topic', ['if so', 'as for', 'assuming that'],
    `${stem} *nara`, null, {...authoredOnly, bare: false}),
  ...['no', 'n'].map(form => rule(`-${form} nara`, 'if that is the situation (based on a stated circumstance)',
    ['if that is the case', 'given that'], `${stem} *${form} *nara`, null, authoredOnly)),
  rule('-nara ba', 'if that is the case (with ba)', ['assuming that', 'if so'],
    `${stem} *nara *ba`, null, {...authoredOnly, bare: false}),
  rule('-de areba', 'if something is that way (formal condition)', ['provided that', 'if it is'],
    `${stem} *de *areba`, null, authoredOnly),
  rule('-dattara', 'if or when something is that way (noun or na-adjective)', ['if it is', 'in that case'],
    `${stem} *datta *ra`, null, {...authoredOnly, bare: false}),
  rule('-nakattara', 'if something does not happen (negative tara-form)', ['if not', 'unless'],
    `${stem}nakattara`, null, authoredOnly),
  rule('-dara', 'if or when something happens (voiced tara ending)', ['if', 'when', 'after', 'once'],
    `${stem}dara`, null, {...authoredOnly, bare: false}),
  rule('-ta koto ga aru', 'have done before', ['have had the experience', 'past experience', 'have ever'],
    `${stem}(?:ta|da) *koto *ga *a(?:ru|rimasu|tta|rimashita)`, /\b(?:have|has|'ve|ever|before|once)\b/i, {bare: true}),
  rule('-ta koto ga arimasu', 'have done before', ['past experience', 'have ever'],
    `${stem}(?:ta|da) *koto *ga *arimasu`, /\b(?:have|has|'ve|ever|before|once)\b/i, {bare: true}),
  ...['nai', 'arimasen'].map(end => rule(`-ta koto ga ${end}`, 'have never done', ['never done', 'no prior experience'],
    `${stem}(?:ta|da) *koto *ga *${end}`, /\b(?:never|have not|haven't|has not|hasn't)\b/i, {bare: true})),
  rule('-ta hou ga ii', 'had better do', ['should do', 'it is better to'],
    `${stem}(?:ta|da) *hou *ga *ii(?: *desu)?`, /\b(?:had better|should|better to|recommend)\b/i, {bare: true, exclude: /nakatta/i}),
  rule('-nai hou ga ii', 'had better not do', ['should not do', "shouldn't", 'it is better not to'],
    `${stem}nai *hou *ga *ii(?: *desu)?`, /\b(?:should not|shouldn't|better not|avoid)\b/i, {bare: true}),
  rule('-nagara', 'while doing', ['do at the same time as'],
    `${stem} *nagara`, /\bwhile\b/i, {exclude: /^(?:zannen|mukashi|itsumo|umare|iyaiya|koto) *nagara/i,
      exampleKey: '-nagara (simultaneous)'}),
  rule('-nagara', 'show a contrast or concession (although)', ['although', 'even though', 'despite'],
    `${stem} *nagara`, null, {...authoredOnly, bare: false, exampleKey: '-nagara (concession)'}),
  rule('-nagara mo', 'emphasize that something happens despite a circumstance', ['even though', 'despite this', 'nevertheless'],
    `${stem} *nagara *mo`, null, authoredOnly),
  ...['ta', 'da'].flatMap(end => [
    rule(`-${end} sue`, 'reach a decision or result after a long process', ['after much deliberation', 'in the end'],
      `${stem}${end} *sue`, null, authoredOnly),
    rule(`-${end} kekka`, 'introduce the result of an action or process', ['as a result', 'the outcome'],
      `${stem}${end} *kekka`, null, authoredOnly),
  ]),
  rule('-tsutsu', 'while doing', ['do at the same time as'],
    `${stem}tsutsu`, /\bwhile\b/i, {exclude: /^hitotsutsu/i}),
  rule('-yasui', 'easy to do', ['easy to', 'ease of doing'],
    `${stem}yasu(?:i|katta|ku|kunai)`, /\b(?:easy|easier|simple) to\b|\beasy-to-/i),
  rule('-nikui', 'hard to do', ['difficult to', 'hard to'],
    `${stem}niku(?:i|katta|ku|kunai)`, /\b(?:hard|difficult|tough) to\b/i, {exclude: /^miniku/i}),
  rule('-yasuku naru', 'become easier to do or more likely to happen', ['become easier', 'more likely'],
    `${stem} *yasuku *naru`, null, authoredOnly),
  rule('-yasuku suru', 'make it easier to do something', ['make easier', 'facilitate'],
    `${stem} *yasuku *suru`, null, authoredOnly),
  rule('-nikuku naru', 'become harder to do or less likely to happen', ['become harder', 'less likely'],
    `${stem} *nikuku *naru`, null, authoredOnly),
  rule('-nikuku suru', 'make it harder or less likely for something to happen', ['make harder', 'make less likely'],
    `${stem} *nikuku *suru`, null, authoredOnly),
  rule('-sugiru', 'too much', ['do too much', 'too', 'excessively'],
    `${stem}sugi(?:ru|ta|te|masu|mashita|nai)`, /\b(?:too|excessive(?:ly)?|overdid|overate|overwork)\b/i),
  rule('-tai', 'want to do', ['want to', 'would like to', 'desire'],
    `${stem}tai`, /\b(?:want|wants|would like) to\b/i,
    {exclude: /^(?:keitai|joutai|hantai|kitai|itai|tsumetai|nemutai|[a-z]*mitai)$/i}),
  rule('-takatta', 'wanted to do', ['wanted to', 'would have liked to'],
    `${stem}takatta`, /\b(?:wanted|wished) to\b|\bwould have liked to\b/i),
  rule('-kata', 'way of doing', ['how to', 'way to', 'method'],
    '(?:yarikata|tsukaikata|yomikata|kakikata|tabekata|tsukurikata|hanashikata|kangaekata|ikikata|erabikata|oboe kata)',
    /\b(?:how to|way of|way to|method)\b/i),
  rule('-hajimeru', 'start doing', ['begin to', 'started to', 'begin doing'],
    `${stem}hajime(?:ru|ta|te|masu|mashita)`, /\b(?:start|starts|started|starting|begin|began|begun)\b/i),
  rule('-tsuzukeru', 'keep doing', ['continue doing', 'continue to'],
    `${stem}tsuzuke(?:ru|ta|te|masu|mashita)`, /\b(?:continue|continues|continued|keep|keeps|kept)\b/i),
  rule('-owaru', 'finish doing', ['be done doing', 'finish'],
    `${stem}owa(?:ru|tta|tte|rimasu|rimashita)`, /\b(?:finish|finished|done)\b/i),
  rule('-naosu', 'redo', ['do again', 'do over', 'repeat from scratch'],
    `${stem}nao(?:su|shita|shite|shimasu)`, /\b(?:again|redo|rewrite|reread|rerecord|one more time|over again)\b/i),
  rule('-dasu', 'start doing suddenly', ['burst into', 'start doing', 'begin suddenly'],
    '(?:nakida|waraida|hashirida|abareda|furida|hanashida)(?:su|shita|shite|shimasu)',
    /\b(?:suddenly|started|began|burst)\b/i),
  rule('o-', 'polite prefix', ['honorific prefix', 'polite', 'honorific'],
    'o *(?:cha|kane|mizu|yu|sake|mise|kyaku(?:san|sama)?|namae|shigoto|genki|negaishimasu|matase|medetou|isogashii|tegami)'),
  rule('go-', 'polite prefix', ['honorific prefix', 'polite', 'honorific'],
    'go *(?:kyouryoku|renraku|riyou|shoukai|setsumei|kakunin|annai|chuumon|kazoku|shinpai|kibou|iken|shitsumon|chuui|yoyaku|goran)'),
  rule('sai-', 'again', ['re-', 'repeat', 'repetition'],
    'sai *(?:kai|shuppatsu|riyou|kakunin|kentou|hakkou|toujou|kaihatsu|sei|seisan|nyuukoku|koushin|soushin)',
    /\b(?:again|reus|resum|reiss|recheck|reconsider|reenter|redevelop|reopen|restart|reproduc|reprint|replay|resend|renew)/i),
  rule('mi-', 'not yet', ['un-', '未', 'unfinished'],
    'mi *(?:kansei|kakunin|keiken|teishutsu|touroku|kaiketsu|seinen|shiyou|shori|kettei)',
    /\b(?:yet|unconfirmed|incomplete|unfinished|unused|unresolved|unregistered|underage|minor|inexperienced|pending)\b/i),
  rule('mu-', 'without', ['no', 'lack of', '-less'],
    'mu *(?:ryou|kankei|shou|jouken|seigen|ishiki|shoku|jin|kigen|keikaku|kuchi|hyoujou)',
    /\b(?:free|unrelated|unlimited|without|unconditional|unconscious|unemployed|uninhabited|unplanned|expressionless|silent|no)\b/i),
  rule('fu-', 'not', ['un-', 'in-', 'dis-'],
    'fu *(?:ben|shizen|kanou|antei|shiketsu|shinsetsu|kouhei|kenkou|joubu|tekisetsu|meiyo|juubun|kakujitsu|seikaku)',
    /\b(?:not|inconvenient|unnatural|impossible|unstable|unkind|unfair|unhealthy|unsuitable|inappropriate|insufficient|uncertain|inaccurate|unclean|inadequate)\b/i),
  rule('hi-', 'non-', ['not', 'non', 'un-'],
    'hi *(?:koukai|seiki|gouriteki|joukin|koushiki|genjitsuteki|kagakuteki)',
    /\b(?:private|closed|non|unofficial|irrational|unrealistic|unscientific|part-time|temporary|not)\b/i),
  rule('moto-', 'former', ['ex-', 'previous'],
    'moto *(?:ouja|shachou|shushou|daitouryou|senshu|buka|kare|kanojo|otto|tsuma|douryou|koushi|kyoushi)',
    /\b(?:former|ex-|previous)\b/i),
  rule('shin-', 'new', ['newly', 'newly established'],
    'shin *(?:seihin|sha|gakki|nyuusei|seido|koujou|shouhin|sakka|jin|bangumi|chouson)',
    /\b(?:new|newly|freshman|newcomer)\b/i),
  rule('dai-', 'great', ['major', 'large', 'big'],
    'dai *(?:seikou|mondai|jiken|kibo|kazoku|toshi|hakken|ninki|bousou)',
    /\b(?:great|major|large|big|huge|massive)\b/i),
  rule('oo-', 'large', ['big', 'heavy', 'major'],
    'oo *(?:gata|doori|goe|yuki|ame|guchi|gane|sawagi|kaze)',
    /\b(?:large|big|heavy|main|loud|shout|commotion|storm)\b/i),
  rule('ko-', 'small', ['little', 'compact'],
    'ko *(?:gata|ishi|bune|inu|neko|guchi)',
    /\b(?:small|little|compact|kitten|puppy|pebbles?)\b/i),
  rule('zen-', 'all', ['whole', 'entire', 'every'],
    "zen *(?:koku|sekai|'?in|men|chikyuu|shakai|koutei)",
    /\b(?:all|every|whole|entire|nationwide|worldwide)\b/i),
  rule('dai-', 'ordinal prefix', ['ordinal marker', 'first', 'second', 'third', 'numbered'],
    'dai *(?:ichi|ni|san|yon|go|[1-9]\\d*) *(?:shihanki|kai|kan|bu|shou|ban|dan|iji|dai)',
    /\b(?:first|second|third|fourth|fifth|\d+(?:st|nd|rd|th))\b/i),
  rule('hatsu-', 'first', ['first ever', 'first time', 'initial'],
    'hatsu *(?:koukai|toujou|yuushou|shutten|shuppan|houmon|ensou)',
    /\b(?:first|first ever|debut)\b/i),
  rule('-teki', 'adjectival suffix', ['-al', '-ic', '-ive', 'like', 'relating to'],
    '(?:keizai|kagaku|rekishi|shakai|kokusai|seiji|kyakkan|shukan|ippan|genjitsu|gouri|bunka|kankyou|seishin|gijutsu|kihon|kojin|jissen|koutei) *teki(?: *(?:na|ni))?'),
  rule('-ka', 'professional suffix', ['expert', 'specialist', 'practitioner'],
    '(?:ongakuka|seijika|senmonka|kenchikuka|mangaka|shashinka|geijutsuka|kigyouka)',
    /\b(?:writer|musician|politician|expert|specialist|architect|artist|photographer|entrepreneur)\b/i),
  rule('-ka', 'change into a state', ['-ization', '-ification', 'become', 'make into'],
    '(?:dejitaru|kokusai|minshu|heiwa|kouritsu|jidou|jitsuyou|shikaku|youshiki|fukuzatsu|tanjun|kourei|shoushi) *ka',
    /\b(?:digitiz|digitaliz|internationaliz|democratiz|automati|implement|simplif|aging|ageing|more complex|declining birth)/i),
  rule('-sha', 'person associated with', ['person who', 'person suffix'],
    '(?:renrakusha|hatsugensha|roudousha|gakusha|chosha|dokusha|hakensha|sankasha|hogosha|riyousha|kibousha|sekininsha|higaisha|kagaisha)',
    /\b(?:speaker|worker|scholar|author|reader|participant|guardian|user|applicant|responsible|victim|offender|person|people)\b/i),
  rule('-sha', 'company suffix', ['company', 'firm', 'publisher'],
    '(?:[a-z]|kabu shiki|kabushiki|shuppan|shinbun|seisaku|seizou) *sha',
    /\b(?:company|companies|publisher|newspaper|firm)\b/i),
  rule('-jin', 'person from a place', ['nationality suffix', 'nationality', 'resident of'],
    '(?:nihon|amerika|chuugoku|kankoku|furansu|igirisu|doitsu|kanada|roshia|tai|indo|burajiru) *jin',
    /\b(?:Japanese|American|Chinese|Korean|French|British|German|Canadian|Russian|Thai|Indian|Brazilian)\b/i),
  rule('-go', 'language suffix', ['language', 'names a language'],
    '(?:nihon|chuugoku|kankoku|furansu|doitsu|roshia|supein|porutogaru|ei) *go',
    /\b(?:Japanese|Chinese|Korean|French|German|Russian|Spanish|Portuguese|English)\b/i),
  rule('-tachi', 'group plural suffix', ['plural marker', 'and others', 'plural'],
    '(?:watashi|boku|ore|anata|kimi|kanojo|kare|kodomo|gakusei|sensei|tomodachi|musume|gakushuusha) *tachi',
    /\b(?:we|us|our|they|them|their|children|students|teachers|friends|daughters|learners)\b/i),
  rule('-chuu', 'in the middle of', ['currently', 'in progress', 'during'],
    '(?:benkyou|shigoto|kaigi|kouji|junbi|unten|eigyou|renshuu|ryokou|shuugyou|shuuri|boshuu) *chuu',
    /\b(?:during|currently|in progress|ongoing|under (?:construction|repair)|while|in the middle|open|preparing|working|driving)\b/i),
  rule('-san', 'polite title', ['Mr.', 'Ms.', 'honorific suffix'],
    '(?:tanaka|yamada|satou|suzuki|takahashi|yamamoto|saitou|watanabe|kobayashi|itou) *san'),
  rule('-sama', 'respectful title', ['honorific suffix', 'very polite title'],
    '(?:okyaku|o kyaku|mina|kami) *sama',
    /\b(?:customer|customers|valued|everyone|god|guests)\b/i),
];

const number = '(?:i(?:chi|k|s|p)|ni|sa(?:n|m)|yo(?:n|m)|go|ro(?:ku|k|p)|nana|shi(?:chi)?|ha(?:chi|k|s|p)|ku|kyuu?|juu?(?:k|p|s)?|nan|hyaku|sen|man|[0-9])';
const counterVariants = {'-hon': ['bon', 'pon'], '-hiki': ['biki', 'piki'], '-fun': ['pun']};
for (const [japanese, endings, meaning, aliases, evidence, rejectEnglish] of [
  ['-nin', 'nin', 'counter for people', ['people counter'], /\b(?:people|person|students|members|employees|children|friends|guests|staff)\b/i],
  ['-ko', 'ko', 'counter for small objects', ['object counter', 'counter for small items'], /\b(?:eggs?|balls?|apples?|candies|boxes|pieces?|items?|oranges?|stones?)\b/i],
  ['-mai', 'mai', 'counter for flat objects', ['flat object counter', 'counter for sheets'], /\b(?:sheets?|tickets?|photos?|pieces?|plates?|slices?|cards?|stamps?)\b/i],
  ['-hon', 'hon|bon|pon', 'counter for long objects', ['long object counter', 'counter for bottles'], /\b(?:bottles?|pens?|pencils?|trees?|flowers?|rods?|umbrellas?|cigarettes?|sticks?)\b/i],
  ['-hiki', 'hiki|biki|piki', 'counter for small animals', ['animal counter', 'counter for animals'], /\b(?:cats?|dogs?|fish|animals?|insects?|rabbits?|mice|bugs?)\b/i],
  ['-satsu', 'satsu', 'counter for books', ['book counter', 'counter for volumes'], /\b(?:books?|volumes?|magazines?|notebooks?)\b/i],
  ['-kai', 'kai', 'counter for occurrences', ['times', 'frequency counter'], /\b(?:times?|once|twice|thrice)\b/i],
  ['-kai', 'kai|gai', 'floor number', ['floor', 'floor counter', 'storey'], /\b(?:(?:ground|first|second|third|fourth|fifth|\d+(?:st|nd|rd|th)) floor|floor [0-9])\b/i],
  ['-gai', 'gai', 'floor number', ['floor', 'floor counter', 'storey'], /\bfloor\b/i],
  ['-sai', 'sai', 'years old', ['age counter', 'counter for age'], /\b(?:years? old|age[ds]?|birthday|turned)\b/i],
  ['-ji', 'ji', "o'clock", ['hour of the day', 'clock time'], /\b(?:o'clock|[ap]\.?m\.?|noon|midnight|[0-9]:[0-9]{2})\b/i],
  ['-fun', 'fun|pun', 'counter for minutes', ['minutes', 'minute counter'], /\b(?:minutes?|mins?)\b/i],
  ['-nenkan', 'nenkan', 'duration in years', ['for years', 'years'], /\b(?:for .*years?|years? (?:of|long))\b/i],
  ['-byou', 'byou', 'counter for seconds', ['seconds', 'second counter'], /\bseconds?\b/i],
  ['-nen', 'nen', 'year', ['calendar year', 'counter for years'], /\b(?:years?|(?:18|19|20)[0-9]{2})\b/i],
  ['-gatsu', 'gatsu', 'calendar month', ['month', 'month of the year'], /\b(?:january|february|march|april|may|june|july|august|september|october|november|december)\b/i],
  ['-shuukan', 'shuukan', 'duration in weeks', ['weeks', 'counter for weeks'], /\bweeks?\b/i],
  ['-kagetsu', 'kagetsu', 'duration in months', ['months', 'counter for months'], /\bmonths?\b/i],
  ['-gou', 'gou', 'issue or serial number', ['issue number', 'number suffix'], /\b(?:issue|number|no\.)/i],
  ['-ban', 'ban', 'position or identifying number', ['number', 'position', 'ordinal number'], /\b(?:platform|number|first|second|third|place)\b/i, /\b(?:go board|favou?rite)\b/i],
  ['-chaku', 'chaku', 'counter for garments', ['clothing counter', 'garments'], /\b(?:suits?|outfits?|coats?|dresses?)\b/i],
  ['-ryou', 'ryou', 'counter for railroad cars', ['train car counter', 'train cars'], /\b(?:train cars?|carriages?|cars? long|train has)\b/i],
  ['-dai', 'dai', 'counter for vehicles or machines', ['vehicle counter', 'machine counter'], /\b(?:cars?|trucks?|vehicles?|machines?|televisions?|computers?|bicycles?)\b/i, /\b(?:truck bed|loading platform|(?:rear|bicycle|bike) rack)\b/i],
  ['-ten', 'ten', 'counter for points', ['points', 'score', 'point counter'], /\b(?:points?|score|scored|grade)\b/i],
  ['-kan', 'kan', 'volume number', ['volume', 'book volume', 'volume counter'], /\bvolumes?\b/i],
]) {
  rules.push(rule(japanese, meaning, aliases, `(?:${number})+ *(?:${endings})`, evidence, {rejectEnglish}));
  for (const ending of counterVariants[japanese] || []) {
    rules.push(rule(`-${ending}`, meaning, aliases, `(?:${number})+ *${ending}`, evidence, {rejectEnglish}));
  }
}

export async function buildAffixRoutes(manifest, loadPart) {
  const candidates = new Map(rules.map(item => [item, new Map()]));
  const automaticRules = rules.filter(item => !item.authoredOnly);
  for (const [partIndex, part] of manifest.parts.entries()) {
    const {records} = await loadPart(part);
    for (const [recordIndex, row] of records.entries()) {
      if (row.language !== 'en') continue;
      const {romaji, english} = row.example;
      for (const item of automaticRules) {
        const match = item.surface.exec(romaji);
        if (!match || item.exclude?.test(match[0]) || item.rejectEnglish?.test(english)
          || item.english && !item.english.test(english)) continue;
        const start = search.tokens(romaji.slice(0, match.index)).length;
        const count = search.tokens(match[0]).length;
        if (!count || start + count > row.example.wordMeanings?.length) continue;
        if (item.endingNote && !row.example.wordMeanings.slice(start, start + count)
          .some(word => item.endingNote.test(word.meaning))) continue;
        if (item.japanese === '-hon' && /\b(?:Japan|Japanese)\b/i.test(row.example.wordMeanings[start].meaning)) continue;
        // Keep the most direct and readable source sentence for each surface.
        // A small number of routes bounds downloads for very common patterns.
        const rows = candidates.get(item);
        const surface = item.endingNote ? search.sentenceKey(romaji) : search.wordKey(match[0]);
        const score = search.naturalness(row.example) + (row.reviewed ? 2 : 0)
          - (romaji.match(/[.?!](?=\s+\w)/g)?.length || 0) * 2;
        if ((rows.get(surface)?.score ?? -Infinity) < score)
          rows.set(surface, {surface, score, ref: [partIndex, recordIndex, start, count]});
      }
    }
  }
  const routes = Object.create(null);
  for (const [item, rows] of candidates) {
    const {japanese, meaning, aliases, bare, corrections, endingNote, exampleKey = japanese} = item;
    const additional = (starterExamples[exampleKey] || []).map(([romaji, hiragana, english, meanings]) => {
      const words = search.tokens(romaji);
      if (!item.surface.test(romaji) || item.english && !item.english.test(english)
        || words.length !== meanings.length || meanings.some(gloss => !gloss?.trim()) || !hiragana)
        throw new Error(`Invalid authored example for ${japanese}: ${romaji}`);
      return {romaji, hiragana, english, wordMeanings: words.map((word, i) => ({romaji: word, meaning: meanings[i]}))};
    });
    if (!rows.size && !additional.length) continue;
    const examples = [...rows.values()].sort((a, b) => b.score - a.score || a.surface.localeCompare(b.surface))
      .slice(0, MAX_EXAMPLES - additional.length).map(({ref}) => ref);
    (routes[search.affixKey(japanese)] ||= []).push({japanese, meaning, aliases, examples, ...(bare && {bare}),
      ...(endingNote && {preserveWordMeanings: true}),
      ...(corrections && {corrections}), ...(additional.length && {additional})});
  }
  return routes;
}

export async function buildSpanishAffixRoutes(manifest, loadPart) {
  const {meanings, examples} = JSON.parse(await readFile(new URL('spanish-affix-examples.json', import.meta.url), 'utf8'));
  const wanted = new Set(Object.values(manifest.affixRoutes).flat()
    .flatMap(route => route.examples.map(([part, record]) => `${part}:${record}`)));
  const english = new Map(), spanish = new Map();
  const sentence = example => JSON.stringify([example.romaji, example.hiragana]);
  for (const [partIndex, part] of manifest.parts.entries()) {
    const payload = await loadPart(part);
    const {records} = payload;
    const localized = await readSpanishCorpusPart(part, payload);
    for (const [recordIndex, row] of records.entries()) {
      const id = `${partIndex}:${recordIndex}`;
      if (row.language === 'es') spanish.set(sentence(row.example), [partIndex, recordIndex]);
      else if (wanted.has(id)) english.set(id, {example: row.example, hasOverlay: localized.records[recordIndex].language === 'es'});
    }
  }
  const used = new Set();
  const routes = Object.fromEntries(Object.entries(manifest.affixRoutes).map(([key, group]) => [key, group.map(route => {
    const [meaning, ...aliases] = meanings[route.meaning] || [];
    if (!meaning) throw new Error(`Missing Spanish meaning for ${route.japanese} (${route.meaning})`);
    const sources = route.examples.map(([part, record, ...span]) => ({
      ...english.get(`${part}:${record}`), ref: [part, record, ...span],
    }));
    sources.push(...(route.additional || []).map(example => ({example})));
    const refs = [], additional = [], seen = new Set();
    for (const {example, ref, hasOverlay} of sources) {
      const identity = sentence(example);
      if (seen.has(identity)) continue;
      const existing = spanish.get(identity);
      const localized = examples[example.romaji];
      if (localized) {
        const [translation, ...glosses] = localized;
        const words = search.tokens(example.romaji);
        if (!translation?.trim() || glosses.length !== words.length || glosses.some(gloss => !gloss?.trim()))
          throw new Error(`Misaligned Spanish example: ${example.romaji}`);
        used.add(example.romaji);
        additional.push({romaji: example.romaji, hiragana: example.hiragana, english: translation,
          wordMeanings: words.map((romaji, index) => ({romaji, meaning: glosses[index]}))});
      } else if (route.preserveWordMeanings && hasOverlay && ref) {
        refs.push([...ref, true]);
      } else if (existing && ref) {
        refs.push([...existing, ...ref.slice(2)]);
      } else if (hasOverlay && ref) {
        refs.push([...ref, true]);
      } else {
        if (manifest.spanish?.missing === 0)
          throw new Error(`Missing Spanish translation for ${route.japanese}: ${example.romaji}`);
        continue;
      }
      seen.add(identity);
    }
    if (!refs.length && !additional.length)
      throw new Error(`Missing localized example for ${route.japanese} (${route.meaning})`);
    const {japanese, bare, corrections, preserveWordMeanings} = route;
    return {japanese, meaning, aliases, examples: refs, ...(bare && {bare}),
      ...(preserveWordMeanings && {preserveWordMeanings}),
      ...(corrections && {corrections}), ...(additional.length && {additional})};
  })]));
  for (const romaji of Object.keys(examples)) {
    if (!used.has(romaji)) throw new Error(`Spanish source example no longer has a grammar route: ${romaji}`);
  }
  return routes;
}
