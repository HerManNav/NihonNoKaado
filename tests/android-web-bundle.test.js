const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const vm = require('node:vm');
const {execFileSync} = require('node:child_process');
const {gzipSync} = require('node:zlib');
const root = path.resolve(__dirname,'..');
const shared = ['index.html','favicon-cards.png','favicon-cards-light-v2.png','favicon.js','styles.css','app.js','export-storage.js','deck-core.js','word-form-lookup.js',
  'deck-sync-core.js','deck-sync.js','example-search.js','example-suggestions.js','language.js','tutorial.js',
  'privacy.html','terms.html','site-info.css','yuji-syuku.woff2','yuji-syuku-OFL.txt'];

test('Android copy includes runtime examples and lookups, and removes obsolete maintenance copies',()=> {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(),'japan-cards-bundle-test-'));
  assert.ok(path.resolve(directory).startsWith(path.resolve(os.tmpdir())+path.sep));
  const write = (file,value) => {const to=path.join(directory,file);fs.mkdirSync(path.dirname(to),{recursive:true});fs.writeFileSync(to,value);};
  try {
    for (const file of shared) write(file,fs.readFileSync(path.join(root,file)));
    write('android-app/scripts/copy-web.mjs',fs.readFileSync(path.join(root,'android-app/scripts/copy-web.mjs')));
    const wordmarkPath = 'android-app/android/app/src/main/res/drawable-xxxhdpi/launch_wordmark.png';
    const wordmark = fs.readFileSync(path.join(root, wordmarkPath));
    write(wordmarkPath, wordmark);
    const fixtures = {
      'manifest.json':JSON.stringify({decks:[{file:'english/starter.json',spanishFile:'spanish/starter.json'}]}),
      'example-suggestions.json':JSON.stringify({format:2,parts:[{file:'example-suggestions/part-000.json',
        spanish:{file:'example-suggestions-es/part-000.json.gz'}}],constructionSpellings:[{japanese:'matteite',meaning:'to wait',language:'en'}]}),
      'example-suggestions/part-000.json':JSON.stringify({format:2,records:[]}),
      'example-suggestions-es/part-000.json.gz':Buffer.from([31,139,8,0]),
      'word-entry-index.json':JSON.stringify({format:1,words:[],extra:{k:'word-entry-extra/k.json'}}),
      'word-entry-extra/k.json':JSON.stringify({format:1,words:[]}),
      'english/starter.json':'{"cards":[]}', 'spanish/starter.json':'{"cards":[]}',
      'romaji-english-test.json.gz':Buffer.from([31,139,8,0]),
      'romaji-spanish-test.json.gz':Buffer.from([31,139,8,0]),
    };
    for (const [file,bytes] of Object.entries(fixtures)) write(`decks/${file}`,bytes);
    write('decks/source-data/maintenance.json','not an app asset');
    write('decks/unused.json','obsolete');
    write('android-app/www/decks/source-data/old-source.json','stale source');
    write('android-app/www/decks/example-suggestions/part-999.json','stale part');
    write('android-app/www/dictionaries/romaji-english-stale.json','obsolete duplicate lookup');
    write('android-app/www/dictionary-core.js','obsolete dictionary script');
    write('android-app/www/launch_wordmark.png','stale wordmark path');
    execFileSync(process.execPath,[path.join(directory,'android-app/scripts/copy-web.mjs')],{encoding:'utf8'});
    for (const file of shared) assert.deepEqual(fs.readFileSync(path.join(directory,'android-app/www',file)),fs.readFileSync(path.join(root,file)));
    assert.deepEqual(fs.readFileSync(path.join(directory, 'android-app/www', wordmarkPath)), wordmark);
    assert.equal(fs.existsSync(path.join(directory, 'android-app/www/launch_wordmark.png')), false);
    assert.equal(fs.existsSync(path.join(directory, 'android-app/www/dictionaries')), false);
    assert.equal(fs.existsSync(path.join(directory, 'android-app/www/dictionary-core.js')), false);
    assert.ok(fs.readFileSync(path.join(directory, 'android-app/www/index.html'), 'utf8')
      .includes(`<h1 id="app-title"><img src="${wordmarkPath}" alt="NihonNoKaado"`));
    for (const file of Object.keys(fixtures)) assert.deepEqual(fs.readFileSync(path.join(directory,'android-app/www/decks',file)),fs.readFileSync(path.join(directory,'decks',file)));
    for (const file of ['source-data','unused.json','example-suggestions/part-999.json']) assert.equal(fs.existsSync(path.join(directory,'android-app/www/decks',file)),false,file);
    const pwa = ['index.html','manifest.webmanifest','sw.js','icon-192.png','icon-512.png','icon-maskable-512.png'];
    for (const file of pwa) write(`android-pwa/${file}`,fs.readFileSync(path.join(root,'android-pwa',file)));
    write('about.html',fs.readFileSync(path.join(root,'about.html')));
    write('sync-server/web-dist/retired.js','stale web asset');
    execFileSync(process.execPath,[path.join(directory,'android-app/scripts/copy-web.mjs'),'--browser'],{encoding:'utf8'});
    const browserBundle = path.join(directory,'sync-server/web-dist');
    for (const file of shared.filter(name => name !== 'terms.html')) {
      assert.deepEqual(fs.readFileSync(path.join(browserBundle, file)), fs.readFileSync(path.join(root, file)));
    }
    const webTerms = fs.readFileSync(path.join(browserBundle, 'terms.html'), 'utf8');
    assert.match(webTerms, /href="\/privacy"/);
    assert.doesNotMatch(webTerms, /href="\/privacy\.html"/);
    for (const file of pwa) assert.deepEqual(fs.readFileSync(path.join(browserBundle,'android-pwa',file)),fs.readFileSync(path.join(root,'android-pwa',file)));
    assert.deepEqual(fs.readFileSync(path.join(browserBundle,'about.html')),fs.readFileSync(path.join(root,'about.html')));
    assert.equal(fs.existsSync(path.join(browserBundle,'retired.js')),false);
    assert.deepEqual(fs.readFileSync(path.join(browserBundle, wordmarkPath)), wordmark);
  } finally {
    fs.rmSync(directory,{recursive:true,force:true});
  }
  assert.equal(fs.existsSync(directory),false);
});

test('bundled dictionary loader reads packaged JSON on Android and gzip in browsers', async () => {
  const script = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  const loader = script.match(/^async function fetchBundledCompressedJson\([\s\S]*?^\}/m)[0];
  const part = 'decks/example-suggestions-es/part-000.json';
  const payload = {format: 1, translations: [['Habla en inglés.', ['en']]]};
  const json = JSON.stringify(payload);
  for (const {native, missingFirst, expected, body} of [
    {native: true, missingFirst: false, expected: [part], body: json},
    {native: false, missingFirst: false, expected: [`${part}.gz`], body: gzipSync(json)},
    {native: false, missingFirst: true, expected: [`${part}.gz`, part], body: json},
  ]) {
    const calls = [];
    const load = vm.runInNewContext(`(${loader})`, {
      window: native ? {Capacitor: {isNativePlatform: () => true}} : {},
      Blob, Response, DecompressionStream,
      fetch: async (url) => {
        calls.push(url);
        return missingFirst && calls.length === 1 ? new Response(null, {status: 404}) : new Response(body);
      },
    });
    assert.deepEqual(await load(`${part}.gz`, 'revision'), payload);
    assert.deepEqual(calls, expected.map(file => `${file}?v=revision`));
  }
});

test('browser tabs select the beveled favicon only when light mode matches', () => {
  const script = fs.readFileSync(path.join(root, 'favicon.js'), 'utf8');
  for (const [page, prefix] of [['index.html', ''], ['android-pwa/index.html', '../']]) {
    const html = fs.readFileSync(path.join(root, page), 'utf8');
    const original = `${prefix}favicon-cards.png`;
    const beveled = `${prefix}favicon-cards-light-v2.png`;
    assert.ok(html.includes(`href="${original}" data-light-href="${beveled}"`));
    assert.ok(html.includes(`src="${prefix}favicon.js"`));

    for (const matches of [false, true]) {
      let href = original;
      let onChange;
      const icon = {
        dataset: { lightHref: beveled },
        getAttribute() { return href; },
        setAttribute(name, value) { assert.equal(name, 'href'); href = value; },
      };
      vm.runInNewContext(script, {
        document: { querySelector: () => icon },
        window: {
          matchMedia(query) {
            assert.equal(query, '(prefers-color-scheme: light)');
            return {
              matches,
              addEventListener(event, listener) { assert.equal(event, 'change'); onChange = listener; },
            };
          },
        },
      });
      assert.equal(href, matches ? beveled : original);
      onChange({ matches: !matches });
      assert.equal(href, matches ? original : beveled);
    }
  }
});

test('browser script order exposes form parsing, corrections and example navigation without CommonJS',async()=> {
  const html = fs.readFileSync(path.join(root,'index.html'),'utf8');
  const order = [...html.matchAll(/<script\b[^>]*src="([^"]+)"[^>]*>/g)].map(match=>match[1]);
  const context = vm.createContext({});
  for (const file of order.filter(file=>['deck-core.js','deck-sync-core.js','deck-sync.js','word-form-lookup.js','example-search.js','example-suggestions.js'].includes(file))) {
    vm.runInContext(fs.readFileSync(path.join(root,file),'utf8'),context,{filename:file});
  }
  assert.equal(context.JapaneseExampleSearch.parseContinuousForm('matte ite').teForm,'matte');
  assert.equal(typeof context.JapaneseCardsDeckSyncCore.merge, 'function');
  assert.equal(typeof context.JapaneseCardsDeckSync.create, 'function');
  const row = {japanese:'matsu',hiragana:'まつ',meaning:'to wait',language:'en',example:{romaji:'chotto matte.',hiragana:'ちょっとまって。',english:'Wait a moment.'}};
  const service = context.JapaneseExampleSuggestions.createService({loadCorpus:()=>({format:1,records:[row]}),
    loadLookup:()=>null,findWordMeanings:()=>[],normalizeWordMeanings:()=>null});
  assert.equal((await service.suggest({japanese:'matsu',hiragana:'まつ',meaning:'wait'})).english,'Wait a moment.');
  assert.equal(typeof service.allSuggestions,'function');
  assert.equal(typeof service.alternatives,'function');
});
