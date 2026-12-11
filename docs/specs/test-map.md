# Test ownership and verification

All filenames below are under `tests/`. The suite uses Node's built-in runner, assertions, VM/fake DOM harnesses, filesystem fixtures, and real preserved data. No root npm install is needed.

Focused command: `node --test tests/<file>.test.js`. Full maintenance suite: `node --test tests/*.test.js` from project root. Some tests rebuild data in temporary directories or read large archives; use focused tests during local iteration. `node scripts/benchmark-example-search.mjs` reports cold/repeated timings, while regression tests use deterministic work counts. Android Gradle checks are in [platforms](platforms.md).

The optional browser suite `node --test tests/tutorial-browser.test.js` runs when Playwright is resolvable through a local install or `NODE_PATH`. Install Playwright's Chromium or set `JAPANESE_CARDS_BROWSER_CHANNEL=msedge` to use installed Edge. The harness serves local runtime assets on an ephemeral loopback port and uses fresh browser contexts.

Tutorial release-switch cases use unmodified shipped assets to verify the fifteen-tip ending and blocked learning entry points. Other tutorial cases enable the retained second part in intercepted test assets, preserving coverage for its eventual restoration.

For Drive sync, run `node --test sync-server/worker.test.mjs tests/deck-sync-core.test.js tests/deck-sync-two-instances.test.js`. The two-instance test also needs Playwright and Miniflare resolvable by Node. It serves the web and touch PWA on separate local origins, runs the actual Worker, and simulates Google. The test reports a skip when either optional dependency is missing. See the [release runbook](../../sync-server/README.md#verification-and-troubleshooting) for real Google and Android checks.

## Complete file map

| Subsystem | Test files | Evidence |
| --- | --- | --- |
| Core cards, conversion, search, sampling/progress | `deck-core.test.js` | Compatibility, pure helpers, exact ranges, meaning cycles |
| Google Drive sync | `deck-sync-core.test.js`, `deck-sync-two-instances.test.js`, [Worker tests](../../sync-server/worker.test.mjs) | Merge convergence, account boundaries, two-origin web and touch PWA propagation, practice deferral, catalog metadata, trash confirmation, and stale upload protection |
| Deck UI and search | `deck-inline-entry.test.js`, `deck-search.test.js`, `deck-menu-hover.test.js` | Input/keyboard wiring, source indices, hover hit areas |
| Form reset/edit return | `card-form-reset.test.js`, `edit-return-position.test.js` | Dependent fields, edit/cancel state and scroll |
| Practice and history | `practice-swipe.test.js` | Gestures/timing, grades/review, identity/fingerprint races, summary |
| Language and general UI | `language-selection.test.js`, `ui-configuration.test.js` | Persistence, migration, settings, loading, static config |
| Tutorial parts and setup reset (optional Playwright) | `tutorial-browser.test.js` | 15/10 counters and Maybe later, direct i launch, Space actions/repeat/release, hover/emphasis/position, beginner examples/annotations, both language/session directions, real grading/history, one-time reminders, result retention, replay/skip, reset/cache safety |
| Export and popup | `export-storage.test.js`, `word-popup-interactions.test.js` | Adapter, URL cleanup, Back, contextual fallback, saved migrations, real lookup, PWA paths |
| Search and performance | `example-search.test.js`, `example-search-edge.test.js`, `example-search-performance.test.js` | Meaning parsing, normalized keys, ranking, distance reference matrix, shared normalization/cache work |
| Service/controller workflow | `example-suggestions.test.js`, `example-next.test.js`, `example-workflow.test.js` | Async guards, cache/retry/isolation, cycling, real form/corpus/analysis/export integration |
| Continuous constructions and corrections | `continuous-example-search.test.js`, `spelling-suggestions.test.js` | Joined/spaced forms, invalid routes, real corrections, six-part budget |
| Lookup | `word-form-lookup.test.js`, `word-form-lookup-edge.test.js`, `word-form-lookup-negative.test.js` | Direct/ranked senses, grammar/POS guards, negatives and result cap |
| Morphology and learner tips | `japanese-inflections-edge.test.js`, `continuous-forms.test.js`, `passive-copula.test.js`, `tense-forms.test.js`, `suru-expressions.test.js`, `learner-grammar-tips.test.js` | Valid/invalid forms, compounds, tense and annotation explanations |
| Defaults and Spanish | `default-dictionaries.test.js`, `all-default-decks-behavior.test.js`, `spanish-starter.test.js` | Shipped counts/data behavior, translated prefixes and reviewed cases |
| Annotation integrity | `default-example-annotations.test.js`, `default-example-provenance.test.js`, `contextual-example-meanings.test.js`, `context-editorial-regressions.test.js` | Token alignment, source/sense references, selected editorial expectations |
| Build reproduction and corpus | `lookup-build.test.js`, `context-generation.test.js`, `example-corpus.test.js` | Rebuilt lookup hash, annotation check, corpus parts/hashes/counts/size/source validity |
| Independent references | `independent-translation-reference.test.js`, `independent-ranking.test.js` | Finite source-linked translation/form and independent TKG commonness checks |
| Android | `android-web-bundle.test.js`, `android-launch-theme.test.js`, `LaunchArtworkTest.java` | Copy fixture, script order, runtime exclusions, theme config, on-device splash artwork geometry and crop |

## Known limits

- Fake DOM and static source checks cannot establish rendered layout, actual focus/accessibility behavior, real touch gestures, or every browser event sequence.
- Corpus integrity/reproducibility establishes consistent output, not universal linguistic accuracy. Most expanded-corpus annotations are automatic; full Spanish output lacks independent proofreading.
- Optional browser end-to-end coverage includes tutorials and Drive sync. Native Downloads permissions, real Google OAuth, and the full PWA offline scenario require separate checks.
- Some behavior is documented from implementation alone (for example PWA network exception versus HTTP error fallback and native file collision handling). Do not label these paths tested merely because adjacent configuration tests exist.

For a behavior change, run the owning tests and relevant boundary tests. For documentation-only work, verify links, source symbols, test inventory, and diff whitespace. Report actual commands/results; do not infer success from test names.
