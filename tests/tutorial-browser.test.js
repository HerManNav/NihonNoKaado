const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");

// Optional browser proof: install Playwright and its Chromium, or select an installed browser with
// JAPANESE_CARDS_BROWSER_CHANNEL=msedge. Ordinary Node tests need no browser dependency.
let chromium;
try { ({ chromium } = require("playwright")); } catch { /* Report browser tests as skipped when unavailable. */ }
const root = path.resolve(__dirname, "..");
const savedCard = { japanese: "neko", hiragana: "ねこ", english: "cat", meanings: ["cat"] };
const deckKey = "japanese-cards.deck.v1";
const seenKey = "japanese-cards.tutorial-seen.v1";
let server;
let browser;
let origin;

test.before(async () => {
  if (!chromium) return;
  server = http.createServer((request, response) => {
    const pathname = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
    const file = path.resolve(root, `.${pathname === "/" ? "/index.html" : pathname}`);
    if (!file.startsWith(root + path.sep)) { response.writeHead(403).end(); return; }
    const type = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json" }[path.extname(file)];
    fs.stat(file, (error, stat) => {
      if (error || !stat.isFile()) { response.writeHead(404).end(); return; }
      response.writeHead(200, { "Content-Type": type || "application/octet-stream" });
      fs.createReadStream(file).pipe(response);
    });
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({ headless: true, channel: process.env.JAPANESE_CARDS_BROWSER_CHANNEL || undefined });
});
test.after(async () => {
  await browser?.close();
  if (server) await new Promise(resolve => server.close(resolve));
});

async function session(t, { language, seen = false, saved = false, mobile = false, failCatalog = false, reducedMotion = "reduce", learningTutorial = true } = {}) {
  const context = await browser.newContext({ viewport: mobile ? { width: 390, height: 844 } : { width: 1100, height: 800 },
    isMobile: mobile, hasTouch: mobile, reducedMotion });
  t.after(() => context.close());
  // Keep the dormant second part covered without enabling it in shipped assets.
  if (learningTutorial) await context.route("**/tutorial.js", async route => {
    const response = await route.fetch();
    const source = await response.text();
    assert.match(source, /const LEARNING_TUTORIAL_ENABLED = false;/);
    await route.fulfill({ response, body: source.replace("const LEARNING_TUTORIAL_ENABLED = false;", "const LEARNING_TUTORIAL_ENABLED = true;") });
  });
  // Seed only the initial navigation. Reload must exercise the application's own persisted marker.
  await context.addInitScript(({ language, seen, saved, savedCard, origin }) => {
    if (location.origin !== origin || sessionStorage.getItem("browser-test-seeded")) return;
    sessionStorage.setItem("browser-test-seeded", "true");
    if (language) localStorage.setItem("japanese-cards.current-language", language);
    if (seen) localStorage.setItem("japanese-cards.tutorial-seen.v1", "true");
    if (saved) localStorage.setItem("japanese-cards.deck.v1", JSON.stringify([saved === true ? savedCard : saved]));
  }, { language, seen, saved, savedCard, origin });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  if (failCatalog) await page.route("**/decks/manifest.json", route => route.fulfill({ status: 503, body: "Unavailable" }));
  await page.goto(origin);
  t.after(() => assert.deepEqual(errors, [], "No uncaught browser errors"));
  return page;
}

async function tip(page, number, { introEnd = false } = {}) {
  const counter = introEnd ? "15/15" : number <= 15 ? `${number}/15` : `${number - 15}/10`;
  await page.waitForFunction(counter => document.querySelector("#tutorial-counter")?.textContent === counter, counter);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  // Scroll clamping and resized catalog groups can settle over more than one browser frame.
  await page.waitForFunction(number => {
    const tip = document.querySelector(".tutorial-tooltip").getBoundingClientRect();
    const spot = document.querySelector(".tutorial-spotlight");
    const hole = spot.getBoundingClientRect();
    const footer = document.querySelector(".tutorial-footer").getBoundingClientRect();
    const overlap = !spot.hidden && tip.left < hole.right && tip.right > hole.left && tip.top < hole.bottom && tip.bottom > hole.top;
    if (number === 2) {
      const gap = tip.top - document.querySelector("#deck-count").getBoundingClientRect().bottom;
      if (gap < 6 || gap > 12) return false;
    }
    if (number === 24 && document.documentElement.classList.contains("tutorial-results")
        && document.querySelector("#practice-summary-title").getBoundingClientRect().top - tip.bottom < 8) return false;
    return !overlap && footer.top >= tip.top && footer.bottom <= tip.bottom && tip.top >= 0 && tip.bottom <= innerHeight + 1;
  }, number, { timeout: 3000 });
  const geometry = await page.evaluate(() => {
    const tooltip = document.querySelector(".tutorial-tooltip");
    const rect = tooltip.getBoundingClientRect();
    const spot = document.querySelector(".tutorial-spotlight");
    const hole = spot.getBoundingClientRect();
    const counter = document.querySelector("#tutorial-counter").getBoundingClientRect();
    const next = document.querySelector("#tutorial-next");
    const button = next.getBoundingClientRect();
    const prev = document.querySelector("#tutorial-prev");
    const previous = prev.getBoundingClientRect();
    const hint = document.querySelector("#tutorial-space-hint").getBoundingClientRect();
    const card = document.querySelector("#flashcard").getBoundingClientRect();
    const summaryTitle = document.querySelector("#practice-summary-title").getBoundingClientRect();
    const count = document.querySelector("#deck-count").getBoundingClientRect();
    return { width: innerWidth, height: innerHeight, left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom,
      overlap: !spot.hidden && rect.left < hole.right && rect.right > hole.left && rect.top < hole.bottom && rect.bottom > hole.top,
      footerOrder: next.hidden || counter.left < button.left,
      footerVisible: counter.top >= rect.top && counter.bottom <= rect.bottom && (next.hidden || button.bottom <= rect.bottom),
      blur: getComputedStyle(document.querySelector(".tutorial-shade")).backdropFilter,
      tint: getComputedStyle(document.querySelector(".tutorial-shade")).backgroundColor,
      flatButtons: [button, previous].filter(bounds => bounds.width).every(bounds => bounds.width >= bounds.height * 2.5 && bounds.height <= 32),
      welcomeCentered: getComputedStyle(document.querySelector("#tutorial-title")).textAlign === "center"
        && getComputedStyle(document.querySelector("#tutorial-message")).textAlign === "center",
      hintBelowNext: hint.top >= button.bottom && hint.bottom <= rect.bottom,
      countGap: rect.top - count.bottom,
      aboveCard: rect.bottom <= card.top - 8 && Math.abs(rect.right - card.right) <= 20,
      summaryGap: summaryTitle.top - rect.bottom,
      lookupLayout: document.documentElement.classList.contains("tutorial-lookup"),
      resultsLayout: document.documentElement.classList.contains("tutorial-results"),
      menuCovered: [...document.querySelectorAll("#deck-action-menu button")].some(element => {
        const option = element.getBoundingClientRect();
        return rect.left < option.right && rect.right > option.left && rect.top < option.bottom && rect.bottom > option.top;
      }) };
  });
  assert.ok(geometry.left >= 0 && geometry.right <= geometry.width + 1, `Tip ${number} fits horizontally`);
  assert.ok(geometry.top >= 0 && geometry.bottom <= geometry.height + 1, `Tip ${number} fits vertically`);
  assert.equal(geometry.overlap, false, `Tip ${number} leaves target visible`);
  assert.equal(geometry.footerOrder, true, "Counter left; Next right");
  assert.equal(geometry.footerVisible, true, `Tip ${number} keeps its footer visible`);
  assert.ok(geometry.right - geometry.left <= 300, "Compact tooltip width");
  assert.equal(geometry.blur, "blur(0.6px)", "Light background blur");
  assert.match(geometry.tint, /0\.349|0\.35/, "Darker backdrop without more blur");
  assert.equal(geometry.flatButtons, true, "Prev and Next have elongated, flat proportions");
  assert.equal(geometry.hintBelowNext, true, "The Spacebar hint sits just below Next");
  assert.equal(await page.locator("#tutorial-next").isVisible(), true, "Next stays visible on action tips");
  if ([3, 6, 9, 12].includes(number)) {
    assert.equal(await page.locator("#tutorial-message strong").count(), 1, `Tip ${number} emphasizes its action`);
    assert.ok(await page.locator("#tutorial-message strong").textContent());
  }
  if (number === 2) assert.ok(geometry.countGap >= 6 && geometry.countGap <= 12, "Deck-count tip sits just below its text");
  if (number === 21 && geometry.lookupLayout) assert.equal(geometry.aboveCard, true, "Lookup tip stays above the whole card, aligned right");
  if (number === 24 && geometry.resultsLayout) assert.ok(geometry.summaryGap >= 8, `Results tip stays above Session complete (gap ${geometry.summaryGap}px)`);
  if (number === 1 || number === 25) assert.equal(geometry.welcomeCentered, true);
  else assert.equal(geometry.welcomeCentered, false, "Only welcome and final messages are centered");
  if (number >= 10 && number <= 12) assert.equal(geometry.menuCovered, false, "All deck menu labels remain uncovered");
}

test("saved cards have inset text, open the editor, and show a centered trash button at the right", { skip: !chromium }, async t => {
  for (const mobile of [false, true]) {
    const page = await session(t, { language: "en", seen: true, saved: true, mobile });
    const activate = locator => mobile ? locator.tap() : locator.click();
    await activate(page.locator("#add-button"));
    const row = page.locator(".word-row[data-card-index]").first();
    const edit = row.getByRole("button", { name: "Edit neko" });
    const remove = row.getByRole("button", { name: "Remove neko" });
    const cancel = page.locator("#cancel-edit-button");
    const word = page.locator("#japanese-word");
    assert.equal(await edit.textContent(), "");
    const spacing = await row.evaluate(card => {
      const left = card.getBoundingClientRect().left;
      const expected = 1.25 * 96 / 2.54 + parseFloat(getComputedStyle(card).borderInlineStartWidth);
      return {
        inset: [".word-details strong", ".hiragana-subtext", ".word-details p"].every(selector =>
          Math.abs(card.querySelector(selector).getBoundingClientRect().left - left - expected) < 1),
        inlinePadding: parseFloat(getComputedStyle(document.querySelector(".deck-entry-row")).paddingInlineStart),
      };
    });
    assert.deepEqual(spacing, { inset: true, inlinePadding: 12 });
    const trash = await remove.evaluate(button => {
      const bounds = button.getBoundingClientRect();
      const row = button.closest(".word-row");
      const details = row.querySelector(".word-details").getBoundingClientRect();
      const card = row.getBoundingClientRect();
      const path = button.querySelector("svg path");
      const icon = path.getBBox();
      const center = new DOMPoint(icon.x + icon.width / 2, icon.y + icon.height / 2)
        .matrixTransform(path.getScreenCTM());
      return {
        right: bounds.left >= details.right && card.right - bounds.right < 16,
        centeredInCard: Math.abs(bounds.top + bounds.height / 2 - (card.top + card.height / 2)) <= 1,
        centeredInButton: Math.abs(center.x - (bounds.left + bounds.width / 2)) <= 1
          && Math.abs(center.y - (bounds.top + bounds.height / 2)) <= 1,
      };
    });
    assert.deepEqual(trash, { right: true, centeredInCard: true, centeredInButton: true });
    await activate(row);
    await word.waitFor();
    assert.equal(await word.inputValue(), "neko");
    await activate(cancel);
    await edit.waitFor();
    assert.equal(await edit.evaluate(node => document.activeElement === node), true);
    await edit.press("Enter");
    await word.waitFor();
    assert.equal(await word.inputValue(), "neko");
    await activate(cancel);
    await activate(remove);
    await row.waitFor({ state: "detached" });
    assert.equal(await page.locator("#add-screen").isHidden(), true);
  }
});

async function next(page, number) {
  await page.locator("#tutorial-next").click();
  await tip(page, number);
}

async function previous(page, number) {
  await page.locator("#tutorial-prev").click();
  await tip(page, number);
}

async function starterDeckSpotlight(page) {
  await page.locator("#starter-deck-options").waitFor();
  await tip(page, 13);
  const group = await page.evaluate(() => {
    const list = document.querySelector("#starter-deck-options");
    const bounds = list.getBoundingClientRect();
    const hole = document.querySelector(".tutorial-spotlight").getBoundingClientRect();
    return {
      count: list.querySelectorAll(".default-deck-option").length,
      includesAll: bounds.left >= hole.left && bounds.right <= hole.right && bounds.top >= hole.top && bounds.bottom <= hole.bottom,
      inert: list.closest("[inert]") !== null,
      scrollable: list.scrollHeight > list.clientHeight,
    };
  });
  assert.equal(group.count, 5);
  assert.equal(group.includesAll, true, "The spotlight contains the entire starter-deck group");
  assert.equal(group.inert, false);
  await page.locator("#starter-deck-options .default-deck-option").last().evaluate(element => element.scrollIntoView({ block: "nearest" }));
  await tip(page, 13);
  assert.equal(await page.locator("#starter-deck-options .default-deck-option").last().evaluate(element => {
    const bounds = element.getBoundingClientRect();
    const hole = document.querySelector(".tutorial-spotlight").getBoundingClientRect();
    return bounds.top >= hole.top && bounds.bottom <= hole.bottom;
  }), true, "The 2,000-card option stays inside the spotlight after scrolling");
  await page.locator("#starter-deck-options .default-deck-option").last().evaluate(element => element.click());
  assert.equal(await page.locator("#default-deck-confirm-screen").isVisible(), false, "The tour never loads a deck");
  return group;
}

async function manualEntry(page, { touch = false } = {}) {
  await tip(page, 1);
  await next(page, 2);
  await next(page, 3);
  assert.equal(await page.locator("#tutorial-next").isDisabled(), true);
  await page.locator("#add-button").click();
  await tip(page, 4);
  assert.equal(await page.locator(".deck-entry-japanese").inputValue(), "mizu");
  assert.equal(await page.locator(".deck-entry-hiragana").inputValue(), "みず");
  assert.equal(await page.evaluate(() => {
    const form = document.querySelector(".deck-entry-row").getBoundingClientRect();
    const tip = document.querySelector(".tutorial-tooltip").getBoundingClientRect();
    return tip.right <= form.left || tip.left >= form.right || tip.bottom <= form.top || tip.top >= form.bottom;
  }), true, "The romaji tip leaves the other entry fields uncovered");
  await page.keyboard.press("Tab");
  await tip(page, 5);
  await next(page, 6);
  assert.equal(await page.locator("#tutorial-next").isDisabled(), true);
  assert.match(await page.locator("#tutorial-message").textContent(), /(?:Press|Pulsa) Tab/);
  if (touch) { await page.locator("#tutorial-tab-key").click(); await tip(page, 7); }
  else { await page.keyboard.press("Tab"); await tip(page, 7); }
  assert.equal(await page.locator(".deck-entry-example-romaji").evaluate(element => element === document.activeElement), true);
  await page.waitForFunction(() => document.querySelector(".deck-entry-example-romaji").value.length > 0, null, { timeout: 30000 });
  for (const suffix of ["romaji", "hiragana", "english"]) {
    assert.ok(await page.locator(`.deck-entry-example-${suffix}`).inputValue(), `Suggested ${suffix}`);
  }
  if (touch) {
    for (const viewport of [{ width: 320, height: 568 }, { width: 390, height: 440 }, { width: 390, height: 844 }]) {
      await page.setViewportSize(viewport);
      await tip(page, 7);
      assert.equal(await page.locator(".deck-entry-example-fields").evaluate(element => {
        const rect = element.getBoundingClientRect();
        return rect.top >= 0 && rect.bottom <= innerHeight;
      }), true, "All three example fields remain visible after resizing");
    }
  }
  // Editing and Enter must not accidentally save the demonstration card.
  await page.locator(".deck-entry-example-english").fill("My editable example");
  await page.keyboard.press("Enter");
  assert.equal(await page.locator("#tutorial-counter").textContent(), "7/15");
  await next(page, 8);
  await page.waitForFunction(() => !document.querySelector(".deck-entry-row .example-next-button").disabled);
  await page.locator(".deck-entry-row .example-next-button").click();
  await next(page, 9);
}

async function deckTools(page) {
  await page.locator("#deck-tools-button").click();
  await tip(page, 10);
  await next(page, 11);
  assert.equal(await page.locator("#deck-tools").evaluate(element => element.classList.contains("is-open")), true);
  await next(page, 12);
  assert.equal(await page.locator("#tutorial-next").isDisabled(), true);
  await page.locator("#import-action").click();
  await tip(page, 13);
  await page.locator(".own-deck-option").waitFor();
  if (await page.locator("#starter-deck-options").count()) await starterDeckSpotlight(page);
  await next(page, 14);
  await next(page, 15);
  assert.equal(await page.locator("#home-screen").isVisible(), true);
  assert.doesNotMatch(await page.locator("#tutorial-message").textContent(), /Settings|Ajustes/);
}

async function gradeCard(page, grade) {
  const card = page.locator("#flashcard");
  await card.scrollIntoViewIfNeeded();
  const bounds = await card.boundingBox();
  const x = bounds.x + 24;
  const y = bounds.y + bounds.height / 2;
  const distance = grade === "correct" ? -115 : 115;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + distance, { steps: 10 });
  await page.mouse.up();
}

async function touchTrail(cdp, points, beforeRelease) {
  for (const [index, point] of points.entries()) {
    await cdp.send("Input.dispatchTouchEvent", { type: index === 0 ? "touchStart" : "touchMove", touchPoints: [point] });
  }
  try {
    await beforeRelease?.();
  } finally {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  }
}

test("a forward swipe on a revealed card plays the same feedback as a tap", { skip: !chromium }, async t => {
  for (const mobile of [false, true]) {
    const page = await session(t, { language: "en", seen: true, saved: true, mobile, reducedMotion: "no-preference" });
    const activate = (locator, options) => mobile ? locator.tap(options) : locator.click(options);
    const card = page.locator("#flashcard");
    const feedback = () => page.evaluate(() => ({
      card: getComputedStyle(flashcard).animationName,
      zones: [...document.querySelectorAll(".practice-drop-zone")].map(zone => {
        const style = getComputedStyle(zone, "::before");
        return [style.animationName, style.animationIterationCount];
      }),
    }));
    await activate(page.locator("#start-button"));
    const cardPress = { position: { x: 24, y: 30 } };
    await activate(card, cardPress);
    await page.waitForFunction(() => practicePhase === "revealed");
    await activate(card, cardPress);
    const tap = await feedback();
    assert.deepEqual(tap, { card: "denied-jitter", zones: [["drop-zone-guide", "2"], ["drop-zone-guide", "2"]] });

    await card.evaluate(node => Promise.all(node.getAnimations().map(animation => animation.finished)));
    const bounds = await card.boundingBox();
    const x = Math.round(bounds.x + bounds.width * .75);
    const y = Math.round(bounds.y + 30);
    if (mobile) {
      const cdp = await page.context().newCDPSession(page);
      await touchTrail(cdp, [0, 40, 85, 130].map(distance => ({ x: x - distance, y })));
    } else {
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x - 130, y, { steps: 4 });
      await page.mouse.up();
    }
    await page.waitForFunction(() => flashcard.classList.contains("is-denied-jitter")
      && !flashcard.classList.contains("is-drag-snap"));
    assert.deepEqual(await feedback(), tap);
    assert.equal(await page.evaluate(() => practiceIndex === 0 && practicePhase === "revealed" && attemptGrades[0] === null), true);
    assert.equal(await page.locator("#swipe-reveal-hint").isVisible(), false);
  }
});

test("touch grades both directions and sweeps hidden translations in the results", { skip: !chromium }, async t => {
  const page = await session(t, { language: "en", seen: true, saved: true, mobile: true, reducedMotion: "no-preference" });
  page.setDefaultTimeout(6000);
  const cdp = await page.context().newCDPSession(page);
  const card = page.locator("#flashcard");
  assert.equal(await page.locator("#correctly-guessed-button").textContent().then(text => text.trim()), "I got it!");
  assert.equal(await page.locator("#remember-later-button").textContent().then(text => text.trim()), "Remind me later");
  await page.evaluate(() => {
    window.practiceVibrations = [];
    navigator.vibrate = pattern => window.practiceVibrations.push(pattern);
  });
  await page.locator("#start-button").tap();
  await card.waitFor({ state: "visible" });
  assert.equal(await page.locator("#practice-screen .screen-header").count(), 0);
  assert.equal(await page.locator("#progress-label").count(), 0);
  for (const [index, grade] of ["correct", "incorrect", "incorrect", "incorrect", "correct"].entries()) {
    await card.evaluate(node => Promise.all(node.getAnimations().map(animation => animation.finished)));
    const tapBounds = await card.boundingBox();
    const tapPoint = { x: Math.round(tapBounds.x + 24), y: Math.round(tapBounds.y + 24) };
    await page.waitForFunction(({ x, y }) => document.elementFromPoint(x, y)?.closest("#flashcard"), tapPoint);
    await touchTrail(cdp, [tapPoint]);
    await page.waitForFunction(() => practicePhase === "revealed");
    if (index === 0) {
      await touchTrail(cdp, [tapPoint]);
      assert.equal(await card.evaluate(node => node.classList.contains("is-denied-jitter")), true);
      assert.equal(await page.evaluate(() => attemptGrades[0]), null);
      const pulses = await page.locator(".practice-drop-zone").evaluateAll(zones => zones.map(zone => {
        const style = getComputedStyle(zone, "::before");
        return [style.animationName, style.animationIterationCount];
      }));
      assert.deepEqual(pulses, [["drop-zone-guide", "2"], ["drop-zone-guide", "2"]]);
    }
    const bounds = await card.boundingBox();
    const x = Math.round(bounds.x + 24);
    const y = Math.round(bounds.y + bounds.height / 2);
    if (index === 0) {
      const stage = await page.locator("#practice-card-stage").boundingBox();
      assert.ok(Math.abs(bounds.height - 844 * .42) < 2, "A short card stays at its standard height");
      assert.ok(Math.abs(y - (stage.y + stage.height / 2)) < 2, "The card is centered above the progress rail");
    }
    const rail = index === 1 ? await page.locator(".progress-line").boundingBox() : null;
    const releaseY = rail ? Math.round(rail.y + rail.height / 2) : y + (grade === "correct" ? -120 : 120);
    let releaseOpacity;
    await touchTrail(cdp, [0, 1 / 3, 2 / 3, 1].map(distance => ({ x, y: Math.round(y + (releaseY - y) * distance) })),
      rail ? async () => {
        await page.waitForFunction(({ x, y }) => document.elementFromPoint(x, y)?.closest("#flashcard"), { x, y: releaseY });
        releaseOpacity = await card.evaluate(node => getComputedStyle(node).opacity);
      } : undefined);
    await page.waitForFunction(index => attemptGrades[index] !== null, index);
    assert.equal(await page.evaluate(index => attemptGrades[index], index), grade);
    const animation = grade === "correct" ? "is-correct-exit" : "is-confirming-miss";
    assert.equal(await card.evaluate((node, animation) => node.classList.contains(animation), animation), true);
    if (index === 0) {
      const { duration, transforms, carry } = await card.evaluate(node => {
        const effect = node.getAnimations()[0].effect;
        return {
          duration: effect.getTiming().duration,
          transforms: effect.getKeyframes().map(frame => frame.transform),
          carry: parseFloat(node.style.getPropertyValue("--release-carry")),
        };
      });
      assert.equal(duration, 390);
      assert.match(transforms[1], /rotateY\(1\.12turn\)|rotateY\(403\.2deg\)/);
      assert.match(transforms.at(-1), /rotateY\(2turn\)|rotateY\(720deg\)/);
      assert.match(transforms.at(-1), /scaleY\(1\.55\)/);
      assert.equal(transforms.some(transform => /\bscale\(/.test(transform)), false);
      assert.ok(carry >= 0 && carry <= 180);
      const exitOffset = await page.evaluate(transform => new DOMMatrix(transform).m42, transforms.at(-1));
      assert.equal(exitOffset, releaseY - y - 84 - carry);
    } else if (index === 1) {
      const offset = node => new DOMMatrix(getComputedStyle(node).transform).m42;
      const carry = await card.evaluate(node => parseFloat(node.style.getPropertyValue("--release-carry")));
      assert.ok(carry >= 0 && carry <= 110);
      assert.ok(Number(releaseOpacity) < 1);
      assert.equal(await card.evaluate(node => getComputedStyle(node).opacity), releaseOpacity);
      await page.waitForFunction(() => flashcard.classList.contains("is-miss-exit"));
      await page.waitForFunction(() => new DOMMatrix(getComputedStyle(flashcard).transform).m41 < -10);
      assert.equal(await card.evaluate(offset), releaseY - y + carry);
      assert.equal(await card.evaluate(node => getComputedStyle(node).opacity), releaseOpacity);
      const { duration, finalTransform, clockwise } = await card.evaluate(node => {
        const transition = node.getAnimations().find(animation => animation.transitionProperty === "transform");
        const current = new DOMMatrix(getComputedStyle(node).transform);
        return {
          duration: transition.effect.getTiming().duration,
          finalTransform: transition.effect.getKeyframes().at(-1).transform,
          clockwise: current.b > 0,
        };
      });
      assert.equal(duration, 320);
      assert.match(finalTransform, /rotate\(20deg\)/);
      assert.equal(clockwise, true);
    }
    if (index < 4) await page.waitForFunction(index => practiceIndex === index + 1, index);
  }
  await page.locator("#practice-finale").waitFor({ state: "visible" });
  assert.equal(await page.locator("#practice-summary").isVisible(), false);
  await page.locator("#practice-summary").waitFor({ state: "visible" });
  assert.deepEqual(await page.evaluate(() => window.practiceVibrations), [[170, 100, 55], 65, 65, 65, [170, 100, 55], 180]);
  assert.notEqual(await page.locator("#summary-back-button").textContent(), "Back to main");

  const list = page.locator("#summary-missed-list");
  const rows = list.locator(".summary-translation-toggle");
  assert.equal(await list.evaluate(node => node.scrollHeight > node.clientHeight), false);
  assert.deepEqual(await rows.evaluateAll(nodes => nodes.map(node => node.getAttribute("aria-expanded"))), ["false", "false", "false"]);
  const points = await rows.evaluateAll(nodes => nodes.map(node => {
    const rect = node.getBoundingClientRect();
    return { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2) };
  }));
  await touchTrail(cdp, points);
  assert.deepEqual(await rows.evaluateAll(nodes => nodes.map(node => node.getAttribute("aria-expanded"))), ["true", "true", "true"]);
  await rows.first().tap();
  assert.equal(await rows.first().getAttribute("aria-expanded"), "false");
  await page.setViewportSize({ width: 390, height: 390 });
  await page.waitForFunction(() => {
    const list = document.querySelector("#summary-missed-list");
    return list.scrollHeight > list.clientHeight;
  });
  const listBounds = await list.boundingBox();
  await touchTrail(cdp, [10, 32, 54, 74].map(offset => ({
    x: Math.round(listBounds.x + listBounds.width / 2),
    y: Math.round(listBounds.y + listBounds.height - offset),
  })));
  await page.waitForFunction(() => document.querySelector("#summary-missed-list").scrollTop > 0);

  await page.evaluate(() => {
    window.menuFades = [];
    for (const screen of [screens.practice, screens.home]) {
      const animate = screen.animate.bind(screen);
      screen.animate = (frames, options) => {
        window.menuFades.push([screen.id, frames.map(frame => frame.opacity), screens.practice.hidden]);
        return animate(frames, options);
      };
    }
  });
  await page.locator("#summary-back-button").click();
  await page.locator("#home-screen").waitFor({ state: "visible" });
  await page.waitForFunction(() => !history.state?.japaneseCardsPractice);
  assert.deepEqual(await page.evaluate(() => window.menuFades), [
    ["practice-screen", [1, 0], false],
    ["home-screen", [0, 1], true],
  ]);
});

for (const pwa of [false, true]) {
  test(`${pwa ? "PWA" : "web app"} Back and Forward traverse visited screens`, { skip: !chromium }, async t => {
    const page = await session(t, { language: "en", seen: true, saved: true, mobile: pwa });
    page.setDefaultTimeout(6000);
    if (pwa) await page.goto(`${origin}/android-pwa/index.html`);
    const app = pwa ? page.frameLocator("iframe") : page;
    const back = () => pwa ? page.evaluate(() => history.back()) : page.goBack();
    const forward = () => pwa ? page.evaluate(() => history.forward()) : page.goForward();

    await app.locator("#settings-button").click();
    await app.locator("#about-button").click();
    await app.locator("#about-screen").waitFor();
    await back();
    await app.locator("#settings-screen").waitFor();
    await forward();
    await app.locator("#about-screen").waitFor();
    await back();

    await app.locator("#language-back-button").click();
    await app.locator("#language-gate").waitFor();
    await back();
    await app.locator("#language-gate").waitFor({ state: "hidden" });
    await app.locator("#settings-screen").waitFor();
    await forward();
    await app.locator("#language-gate").waitFor();
    await back();
    await app.locator("#settings-screen").waitFor();
    await back();
    await app.locator("#home-screen").waitFor();

    await app.locator("#add-button").click();
    await app.locator("#deck-screen").waitFor();
    await back();
    await app.locator("#home-screen").waitFor();
    await forward();
    await app.locator("#deck-screen").waitFor();

    const deckTools = app.locator("#deck-tools-button");
    if (await deckTools.getAttribute("aria-expanded") === "false") await deckTools.press("Enter");
    await app.locator("#import-action").click();
    await app.locator("#default-deck-list button").first().click();
    await app.locator("#default-deck-confirm-screen").waitFor();
    const description = await app.locator("#default-deck-confirm-description").textContent();
    await back();
    await app.locator("#default-decks-screen").waitFor();
    await forward();
    await app.locator("#default-deck-confirm-screen").waitFor();
    assert.equal(await app.locator("#default-deck-confirm-description").textContent(), description);
  });
}

test("browser Back and Escape ask before ending a practice session", { skip: !chromium }, async t => {
  const page = await session(t, { language: "en", seen: true, saved: true });
  const card = page.locator("#flashcard");
  const prompt = page.getByRole("dialog", { name: "End this session?" });
  const keep = prompt.getByRole("button", { name: "Keep studying" });
  await page.locator("#start-button").click();
  await card.click();
  await page.locator("#correctly-guessed-button").click();
  await page.waitForFunction(() => practiceIndex === 1 && practicePhase === "guessing");
  await card.click();
  await page.waitForFunction(() => practicePhase === "revealed");

  await page.goBack();
  await prompt.waitFor({ state: "visible" });
  assert.equal(await keep.evaluate(element => element === document.activeElement), true);
  await keep.click();
  await prompt.waitFor({ state: "hidden" });
  await page.waitForFunction(() => history.state?.japaneseCardsPractice);
  assert.equal(await page.evaluate(() => !screens.practice.hidden && practicePhase === "revealed" && practiceIndex === 1), true);
  assert.equal(await page.evaluate(() => attemptGrades[0]), "correct");

  await page.evaluate(() => {
    gradePracticeCard("incorrect");
    window.JapaneseCardsHandleBack();
  });
  await prompt.waitFor({ state: "visible" });
  await page.waitForFunction(() => practiceAdvanceAfterExitDialog !== null);
  assert.equal(await page.evaluate(() => practiceIndex), 1);
  await page.keyboard.press("Escape");
  await prompt.waitFor({ state: "hidden" });
  await page.waitForFunction(() => practiceIndex === 2 && practicePhase === "guessing");

  await page.keyboard.press("Escape");
  await prompt.getByRole("button", { name: "End session" }).click();
  await page.locator("#home-screen").waitFor({ state: "visible" });
  await page.waitForFunction(() => !history.state?.japaneseCardsPractice);
});

test("the mobile PWA also confirms a browser Back from practice", { skip: !chromium }, async t => {
  const page = await session(t, { language: "es", seen: true, saved: true, mobile: true });
  await page.goto(`${origin}/android-pwa/index.html`);
  const app = page.frameLocator("iframe");
  await app.locator("#start-button").tap();
  await app.locator("#flashcard").waitFor({ state: "visible" });
  await page.evaluate(() => history.back());
  const prompt = app.getByRole("dialog", { name: "¿Terminar esta sesión?" });
  await prompt.getByRole("button", { name: "Terminar sesión" }).tap();
  await app.locator("#home-screen").waitFor({ state: "visible" });
});

test("the practice exit dialog takes focus over the guided tutorial", { skip: !chromium }, async t => {
  const page = await session(t, { language: "en", seen: true, saved: true });
  await page.evaluate(() => window.JapaneseCardsTutorial.startLearning());
  await tip(page, 16);
  await next(page, 17);
  await page.locator("#start-button").click();
  await tip(page, 18);

  const prompt = page.getByRole("dialog", { name: "End this session?" });
  await page.keyboard.press("Escape");
  await prompt.waitFor({ state: "visible" });
  assert.equal(await prompt.getByRole("button", { name: "Keep studying" }).evaluate(element => element === document.activeElement), true);
  await page.keyboard.press("Space");
  await prompt.waitFor({ state: "hidden" });
  await tip(page, 18);
  assert.equal(await page.evaluate(() => practicePhase), "guessing");

  await page.keyboard.press("Escape");
  await prompt.getByRole("button", { name: "End session" }).click();
  await page.locator("#home-screen").waitFor({ state: "visible" });
  assert.equal(await page.evaluate(() => window.JapaneseCardsTutorial.active), false);
});

for (const mobile of [false, true]) test(`${mobile ? "touch" : "desktop"} review by progress dot and right swipe hides the scrollbar on a fitting answer`, { skip: !chromium }, async t => {
  const saved = {
    ...savedCard,
    meanings: ["First meaning", "Second meaning"],
    examples: Array.from({ length: 2 }, () => ({ romaji: "neko wa genki desu", hiragana: "ねこはげんきです", english: "The cat is doing well." })),
  };
  const page = await session(t, { language: "en", seen: true, saved, mobile, reducedMotion: "no-preference" });
  const card = page.locator("#flashcard");
  const activate = locator => mobile ? locator.tap() : locator.click();
  await activate(page.locator("#start-button"));
  await card.press("Space");
  await page.waitForFunction(() => practicePhase === "revealed");
  await activate(page.locator("#correctly-guessed-button"));
  await page.waitForFunction(() => practiceIndex === 1 && practicePhase === "guessing");
  await page.evaluate(() => {
    const scrollbar = document.querySelector("#flashcard-scrollbar");
    window.reviewScrollbarVisibility = [];
    new MutationObserver(() => {
      if (reviewIndex !== null) window.reviewScrollbarVisibility.push(!scrollbar.hidden);
    }).observe(scrollbar, { attributes: true, attributeFilter: ["hidden"] });
  });

  const dots = page.locator(".progress-point");
  async function checkReview() {
    await page.waitForFunction(() => reviewIndex === 0);
    await page.locator("#answer-word").evaluate(async answer => {
      await Promise.all(answer.getAnimations().map(animation => animation.finished));
    });
    assert.equal(await page.locator("#flashcard-scrollbar").isVisible(), false);
    assert.equal(await page.evaluate(() => window.reviewScrollbarVisibility.includes(true)), false, "No scrollbar during review entry");
  }
  await activate(dots.nth(0));
  await checkReview();
  await activate(dots.nth(1));
  await page.waitForFunction(() => reviewIndex === null);
  const bounds = await card.boundingBox();
  const y = Math.round(bounds.y + bounds.height / 2);
  const x = Math.round(bounds.x + bounds.width / 3);
  if (mobile) {
    const cdp = await page.context().newCDPSession(page);
    await touchTrail(cdp, [0, 40, 85, 120].map(distance => ({ x: x + distance, y })));
  } else {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 120, y, { steps: 4 });
    await page.mouse.up();
  }
  await checkReview();
});

test("desktop miss drag carries its release opacity into a clockwise left exit", { skip: !chromium }, async t => {
  const page = await session(t, { language: "en", seen: true, saved: true, reducedMotion: "no-preference" });
  const card = page.locator("#flashcard");
  await page.locator("#start-button").click();
  await card.press("Space");
  await page.waitForFunction(() => practicePhase === "revealed");
  await card.evaluate(node => node.addEventListener("pointerup", () => {
    window.missReleaseOpacity = getComputedStyle(node).opacity;
  }, { capture: true, once: true }));
  const bounds = await card.boundingBox();
  const x = Math.round(bounds.x + bounds.width / 2);
  const y = Math.round(bounds.y + bounds.height / 2);
  const cdp = await page.context().newCDPSession(page);
  const start = Date.now() / 1000 - 0.06;
  await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1, timestamp: start });
  for (const [index, distance] of [40, 85, 130].entries()) {
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y: y + distance, buttons: 1, timestamp: start + (index + 1) * 0.02 });
  }
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y: y + 130, button: "left", clickCount: 1, timestamp: start + 0.08 });
  await page.waitForFunction(() => attemptGrades[0] === "incorrect");
  const release = await card.evaluate(node => ({
    opacity: getComputedStyle(node).opacity,
    draggedOpacity: window.missReleaseOpacity,
    carry: parseFloat(node.style.getPropertyValue("--release-carry")),
  }));
  assert.ok(release.carry > 42 && release.carry <= 110);
  assert.ok(Number(release.draggedOpacity) < 1);
  assert.equal(release.opacity, release.draggedOpacity);
  await page.waitForFunction(() => {
    const transform = new DOMMatrix(getComputedStyle(flashcard).transform);
    return flashcard.classList.contains("is-miss-exit") && transform.e < -10 && transform.b > 0;
  });
  const exit = await card.evaluate(node => {
    const transition = node.getAnimations().find(animation => animation.transitionProperty === "transform");
    return { duration: transition.effect.getTiming().duration, end: transition.effect.getKeyframes().at(-1).transform,
      opacity: getComputedStyle(node).opacity };
  });
  assert.equal(exit.duration, 320);
  assert.match(exit.end, /rotate\(20deg\)/);
  assert.equal(exit.opacity, release.draggedOpacity);
});

test("the progress rail is pinned and overflowing cards scroll only through the vertical scrollbar", { skip: !chromium }, async t => {
  const saved = {
    ...savedCard,
    meanings: Array.from({ length: 2 }, (_, index) => `Meaning ${index + 1} of this card`),
    examples: Array.from({ length: 2 }, () => ({ romaji: "neko wa genki desu", hiragana: "ねこはげんきです", english: "The cat is doing well." })),
  };
  const page = await session(t, { language: "en", seen: true, saved, mobile: true });
  page.setDefaultTimeout(6000);
  await page.setViewportSize({ width: 390, height: 510 });
  const cdp = await page.context().newCDPSession(page);
  const card = page.locator("#flashcard");
  const scrollbar = page.locator("#flashcard-scrollbar");
  const progress = page.locator(".progress-line");
  await page.locator("#start-button").tap();
  await card.waitFor({ state: "visible" });
  const lineBefore = await progress.boundingBox();
  assert.ok(Math.abs(510 - lineBefore.y - 1 - 76) < 3, "The progress rail is about 2 cm above the bottom");
  assert.equal(await scrollbar.isVisible(), false, "The short prompt fits");
  await card.tap({ position: { x: 9, y: 30 } });
  const scroller = page.locator("#flashcard-back-scroll");
  await scrollbar.waitFor({ state: "visible" });

  const cardBounds = await card.boundingBox();
  assert.deepEqual(await page.locator("#flashcard-back").boundingBox(), cardBounds, "The visible face fits its frame");
  const upper = await page.locator("#correctly-guessed-button").boundingBox();
  const lower = await page.locator("#remember-later-button").boundingBox();
  assert.ok(upper.y >= 0 && upper.y + upper.height < cardBounds.y);
  assert.ok(cardBounds.y + cardBounds.height < lower.y && lower.y + lower.height < lineBefore.y);
  assert.deepEqual(await progress.boundingBox(), lineBefore);

  const content = await scroller.boundingBox();
  const x = Math.round(content.x + content.width / 2);
  const y = Math.round(content.y + content.height - 8);
  await touchTrail(cdp, [0, 18, 38].map(distance => ({ x, y: y - distance })));
  await page.mouse.move(x, y);
  await page.mouse.wheel(0, 100);
  assert.equal(await scroller.evaluate(node => node.scrollTop), 0);
  assert.equal(await page.evaluate(() => attemptGrades[0]), null);

  await scrollbar.waitFor({ state: "visible" });
  const bar = await scrollbar.boundingBox();
  const barX = Math.round(bar.x + bar.width / 2);
  const barY = Math.round(bar.y + 12);
  await touchTrail(cdp, [0, 40, 80].map(distance => ({ x: barX, y: barY + distance })));
  await page.waitForFunction(() => document.querySelector("#flashcard-back-scroll").scrollTop > 0);
  await scrollbar.press("End");
  assert.ok(await scroller.evaluate(node => Math.abs(node.scrollHeight - node.clientHeight - node.scrollTop) <= 1));
  assert.equal(await page.evaluate(() => attemptGrades[0]), null);
  assert.deepEqual(await progress.boundingBox(), lineBefore);

  const gradeY = Math.round(cardBounds.y + cardBounds.height / 2);
  await touchTrail(cdp, [0, 40, 80, 120].map(distance => ({ x, y: gradeY - distance })));
  await page.waitForFunction(() => attemptGrades[0] === "correct" && practiceIndex === 1);
  assert.equal(await scroller.evaluate(node => node.scrollTop), 0);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForFunction(() => innerHeight === 844 && Math.abs(flashcard.offsetHeight - 844 * .42) < 2);
  const promptHeight = (await card.boundingBox()).height;
  await card.press("Space");
  await page.waitForFunction(() => practicePhase === "revealed");
  await page.waitForFunction(height => flashcard.offsetHeight > height, promptHeight);
  await scrollbar.waitFor({ state: "hidden" });
  assert.ok(await scroller.evaluate(node => node.scrollHeight <= node.clientHeight + 1), "The longer answer fits when space is available");
  assert.ok((await card.boundingBox()).height > promptHeight, "Only the longer answer needs the extra height");
  const largerLine = await progress.boundingBox();
  assert.ok(Math.abs(844 - largerLine.y - 1 - 76) < 3);
});

async function learningSession(page, { touch = false, grades = ["correct", "incorrect", "correct", "incorrect", "correct"], finish = true, direction = "japanese", stopAtFirstFeedback = false, stopAtRest = false, reviewFirstCard = false, onResults } = {}) {
  if (await page.locator("#tutorial-counter").textContent() === "15/15") await next(page, 16);
  else await tip(page, 16);
  assert.equal(await page.locator("#practice-direction-controls label").isVisible(), true);
  await page.locator("#origin-language").selectOption(direction);
  await next(page, 17);
  const saved = await page.evaluate(key => JSON.parse(localStorage.getItem(key)), deckKey);
  for (const word of ["mizu", "konnichiwa", "konbanwa", "sumimasen", "arigatou gozaimasu", "nani"]) {
    assert.equal(saved.filter(card => card.japanese === word).length, 1, `Keep one ${word} card`);
  }
  assert.equal(await page.evaluate(() => selectedSessionSize), 5);
  assert.equal(await page.locator(".session-option:disabled").count(), 4);
  await page.locator("#start-button").click();
  await tip(page, 18);
  assert.equal(await page.evaluate(() => practiceTarget), 5);
  assert.equal(await page.evaluate(() => sessionDirection), direction);
  await page.locator("#flashcard").click({ position: { x: 16, y: 20 } });
  await tip(page, 19);
  if (reviewFirstCard) {
    await previous(page, 18);
    await gradeCard(page, "incorrect");
    await page.locator("#flashcard").click({ position: { x: 16, y: 20 } });
    assert.equal(await page.evaluate(() => attemptGrades.filter(Boolean).length), 0, "Reviewing old instructions cannot grade by drag or click");
    assert.equal(await page.evaluate(() => practicePhase), "revealed");
    await next(page, 19);
  }
  await gradeCard(page, grades[0]);
  await tip(page, 20);
  assert.equal(await page.evaluate(() => attemptGrades.filter(Boolean).length), 1, "The first grade has no frequency tip");
  await page.locator("#tutorial-next").click();
  await page.locator("#tutorial-overlay").waitFor({ state: "hidden" });
  if (stopAtRest) return saved;
  await page.locator("#flashcard").click({ position: { x: 16, y: 20 } });
  await tip(page, 21);
  const word = page.locator("#answer-word .practice-example .romaji-token").first();
  if (touch) await word.tap();
  else await word.hover();
  await page.locator("#word-translation-popup").waitFor({ state: "visible" });
  assert.ok(await page.locator("#word-translation-popup").textContent());
  await page.waitForFunction(() => {
    const popup = document.querySelector("#word-translation-popup").getBoundingClientRect();
    const tip = document.querySelector(".tutorial-tooltip").getBoundingClientRect();
    return popup.right <= tip.left || popup.left >= tip.right || popup.bottom <= tip.top || popup.top >= tip.bottom;
  }, null, { timeout: 3000 });
  await page.locator("#tutorial-next").click();
  const seen = new Set();
  for (let position = 1; position < 5; position += 1) {
    if (position > 1) {
      await page.waitForFunction(position => practiceIndex === position && practicePhase === "guessing", position);
      assert.equal(await page.locator("#tutorial-overlay").isVisible(), false, "Repeated grades do not show another tip");
      await page.locator("#flashcard").click({ position: { x: 16, y: 20 } });
      await page.waitForFunction(() => practicePhase === "revealed");
    }
    await gradeCard(page, grades[position]);
    assert.equal(await page.evaluate(position => attemptGrades[position], position), grades[position], `Grade attempt ${position + 1}`);
    if (!seen.has(grades[position])) {
      seen.add(grades[position]);
      await tip(page, seen.size === 1 ? 22 : 23);
      assert.match(await page.locator("#tutorial-message").textContent(), grades[position] === "incorrect" ? /more often|más a menudo/ : /less often|menos/);
      assert.equal(await page.evaluate(() => attemptGrades.filter(Boolean).length), position + 1);
      if (stopAtFirstFeedback) return saved;
      await page.locator("#tutorial-next").click();
    }
  }
  await tip(page, 24);
  assert.equal(await page.locator("#summary-failed-cards").isVisible(), true);
  assert.equal(await page.evaluate(() => attemptGrades.filter(Boolean).length), 5);
  assert.equal(await page.locator("#summary-missed-list li[data-attempt-index]").count(), grades.filter(grade => grade === "incorrect").length);
  await onResults?.();
  await next(page, 25);
  if (finish) {
    await page.locator("#tutorial-next").click();
    assert.equal(await page.locator("#tutorial-overlay").isVisible(), false);
    assert.equal(await page.locator("#practice-summary").isVisible(), true, "Stay on results until the user leaves");
    assert.equal(await page.locator(".app-shell [inert]").count(), 0);
    assert.equal(await page.locator(".session-option:disabled").count(), 0);
    await page.locator("#summary-back-button").click();
    await page.locator("#home-screen").waitFor({ state: "visible" });
  }
  return saved;
}

for (const language of ["en", "es"]) test(`shipped ${language} tutorial ends at 15/15 with learning entry points disabled`, { skip: !chromium }, async t => {
  const page = await session(t, { language, saved: language === "en", mobile: language === "es", learningTutorial: false });
  const deckBefore = await page.evaluate(key => localStorage.getItem(key), deckKey);
  assert.equal(await page.locator("#learning-demo-button").isVisible(), false);
  await tip(page, 1);
  for (let number = 2; number <= 14; number += 1) {
    await page.keyboard.press("Space");
    await tip(page, number);
  }
  await page.keyboard.press("Space");
  assert.equal(await page.locator("#tutorial-counter").textContent(), "15/15");
  assert.equal(await page.locator("#home-screen").isVisible(), true);
  assert.equal(await page.locator("#tutorial-next").textContent(), language === "en" ? "Finish" : "Terminar");
  assert.equal(await page.locator("#tutorial-later").isVisible(), false);
  assert.match(await page.locator("#tutorial-message").textContent(), language === "en" ? /Settings → Tutorial/ : /Ajustes → Tutorial/);
  assert.equal(await page.locator("#tutorial-title").evaluate(element => getComputedStyle(element).textAlign), "center");
  await previous(page, 14);
  await page.locator("#tutorial-next").click();
  await page.keyboard.press("Space");
  assert.equal(await page.locator("#tutorial-overlay").isVisible(), false);
  assert.equal(await page.locator("#home-screen").isVisible(), true);
  await page.evaluate(() => {
    JapaneseCardsTutorial.startLearning();
    JapaneseCardsTutorial.start(true);
    document.querySelector("#learning-demo-button").click();
  });
  assert.equal(await page.evaluate(() => JapaneseCardsTutorial.active), false);
  assert.equal(await page.evaluate(key => localStorage.getItem(key), deckKey), deckBefore, "No samples added or existing cards changed");
  await page.locator("#settings-button").click();
  await page.locator("#tutorial-button").click();
  await tip(page, 1);
  await page.locator("#tutorial-skip").click();
  await page.locator("#tutorial-next").click();
  await page.reload();
  await page.locator("#home-screen").waitFor({ state: "visible" });
  assert.equal(await page.locator("#tutorial-overlay").isVisible(), false, "Completion still suppresses automatic replay");
  assert.equal(await page.locator("#learning-demo-button").isVisible(), false);
});

test("first launch completes the full tutorial session and retains six sample words", { skip: !chromium }, async t => {
  const page = await session(t);
  assert.equal(await page.locator("#tutorial-overlay").isVisible(), false);
  await page.locator('[data-language="en"]').click();
  await manualEntry(page);
  assert.equal(await page.locator(".deck-entry-meaning").inputValue(), "water");
  await deckTools(page);
  await learningSession(page, { reviewFirstCard: true });
  assert.equal((await page.evaluate(key => JSON.parse(localStorage.getItem(key)), deckKey)).length, 6);
  assert.equal(await page.evaluate(() => Object.values(loadLearningStore().decks).reduce((sum, directions) => sum
    + Object.values(directions).reduce((total, words) => total + Object.values(words).reduce((count, item) => count + item.correct + item.incorrect, 0), 0), 0)), 5);
  assert.equal(await page.evaluate(key => localStorage.getItem(key), seenKey), "true");
  await page.reload();
  assert.equal(await page.locator("#language-gate").isVisible(), false);
  assert.equal(await page.locator("#tutorial-overlay").isVisible(), false);
});

test("Spanish touch workflow keeps tooltips in view and preserves saved cards", { skip: !chromium }, async t => {
  const page = await session(t, { language: "es", mobile: true, saved: true });
  const before = await page.evaluate(key => localStorage.getItem(key), deckKey);
  await manualEntry(page, { touch: true });
  assert.equal(await page.locator(".deck-entry-meaning").inputValue(), "agua");
  assert.match(await page.locator("#tutorial-message").textContent(), /Pulsa/);
  await deckTools(page);
  await learningSession(page, {
    touch: true,
    direction: "english",
    grades: ["incorrect", "correct", "incorrect", "correct", "incorrect"],
    async onResults() {
      const screen = page.locator("#practice-screen");
      // Reproduce a late padding change while the tutorial still highlights the results.
      await screen.evaluate(element => { element.style.paddingTop = "16px"; });
      try {
        await tip(page, 24);
        await page.waitForFunction(() => {
          const results = document.querySelector("#summary-failed-cards").getBoundingClientRect();
          const outline = document.querySelector(".tutorial-spotlight").getBoundingClientRect();
          return Math.abs(outline.top - (results.top - 6)) < 1;
        }, null, { timeout: 3000 });
      } finally {
        await screen.evaluate(element => { element.style.removeProperty("padding-top"); });
      }
    },
  });
  const saved = await page.evaluate(key => JSON.parse(localStorage.getItem(key)), deckKey);
  assert.equal(saved.length, 7);
  assert.equal(saved[0].japanese, JSON.parse(before)[0].japanese);
  assert.equal(saved[0].english, JSON.parse(before)[0].english);
});

test("skip explains replay; Settings replay restores an existing draft after exit", { skip: !chromium }, async t => {
  const page = await session(t, { language: "en" });
  await tip(page, 1);
  await page.locator("#tutorial-skip").click();
  assert.match(await page.locator("#tutorial-message").textContent(), /⚙.*Settings.*Tutorial/);
  await page.locator("#tutorial-next").click();
  await page.reload();
  assert.equal(await page.locator("#tutorial-overlay").isVisible(), false);
  await page.locator("#add-button").click();
  await page.locator(".deck-entry-japanese").fill("sora");
  await page.locator(".deck-entry-meaning").fill("sky");
  await page.evaluate(() => showScreen("settings"));
  assert.equal(await page.locator("#tutorial-button + #about-button").count(), 1);
  await page.locator("#tutorial-button").click();
  await tip(page, 1);
  assert.equal(await page.locator("#home-screen").isVisible(), true);
  await next(page, 2);
  await next(page, 3);
  await page.locator("#add-button").click();
  await tip(page, 4);
  assert.equal(await page.evaluate(() => window.JapaneseCardsHandleBack()), true);
  assert.match(await page.locator("#tutorial-title").textContent(), /skipped/);
  await page.locator("#tutorial-next").click();
  assert.equal(await page.locator(".deck-entry-japanese").inputValue(), "sora");
  assert.equal(await page.locator(".deck-entry-meaning").inputValue(), "sky");
});

test("Escape can skip the menu; blocked background clicks cannot clear or save cards", { skip: !chromium }, async t => {
  const page = await session(t, { language: "en", saved: true });
  const before = await page.evaluate(key => localStorage.getItem(key), deckKey);
  await manualEntry(page);
  await page.locator("#deck-tools-button").click();
  await tip(page, 10);
  await page.evaluate(() => document.querySelector("#clear-action").click());
  assert.equal(await page.locator("#clear-screen").isVisible(), false);
  await page.keyboard.press("Escape");
  await page.locator("#tutorial-next").click();
  await page.locator("#home-screen").waitFor({ state: "visible" });
  assert.equal(await page.evaluate(key => localStorage.getItem(key), deckKey), before);
  assert.equal(await page.locator("#home-screen").isVisible(), true);
});

test("catalog failure still allows finishing the tutorial and explains device import", { skip: !chromium }, async t => {
  const page = await session(t, { language: "en", failCatalog: true });
  await manualEntry(page);
  await deckTools(page);
  await page.locator("#tutorial-skip").click();
  await page.locator("#tutorial-next").click();
  await page.locator("#home-screen").waitFor({ state: "visible" });
  await page.locator("#add-button").click();
  await page.locator("#deck-tools-button").click();
  await page.locator("#import-action").click();
  await page.getByRole("button", { name: "Import from device storage", exact: true }).waitFor();
  assert.match(await page.locator("#default-decks-status").textContent(), /503/);
});

test("Prev crosses Home, entry, menu, and import steps without losing the demo or loading a deck", { skip: !chromium }, async t => {
  const page = await session(t, { language: "en", saved: true });
  const before = await page.evaluate(key => localStorage.getItem(key), deckKey);
  await tip(page, 1);
  assert.equal(await page.locator("#tutorial-prev").isDisabled(), true);
  await manualEntry(page);
  await previous(page, 8);
  await previous(page, 7);
  await page.locator(".deck-entry-example-english").fill("Keep this edited example");
  for (const number of [6, 5, 4, 3, 2, 1]) await previous(page, number);
  assert.equal(await page.locator("#home-screen").isVisible(), true);
  assert.equal(await page.locator("#tutorial-prev").isDisabled(), true);
  await next(page, 2);
  await next(page, 3);
  await page.locator("#add-button").click();
  await tip(page, 4);
  await next(page, 5);
  await next(page, 6);
  assert.equal(await page.locator("#tutorial-next").isDisabled(), true);
  await page.keyboard.press("Tab");
  await tip(page, 7);
  assert.equal(await page.locator(".deck-entry-example-english").inputValue(), "Keep this edited example");
  await next(page, 8);
  await next(page, 9);
  await page.locator("#deck-tools-button").click();
  await tip(page, 10);
  await next(page, 11);
  await next(page, 12);
  await page.locator("#import-action").click();
  await starterDeckSpotlight(page);
  await previous(page, 12);
  assert.equal(await page.locator("#deck-screen").isVisible(), true);
  await previous(page, 11);
  await previous(page, 10);
  await next(page, 11);
  await next(page, 12);
  await page.locator("#import-action").click();
  await starterDeckSpotlight(page);
  await page.setViewportSize({ width: 390, height: 440 });
  const compact = await starterDeckSpotlight(page);
  assert.equal(compact.scrollable, true, "Short viewports scroll inside the highlighted group");
  await next(page, 14);
  const prevTops = await page.locator("#tutorial-prev").evaluate(async button => {
    const tops = [];
    for (let frame = 0; frame < 6; frame += 1) {
      await new Promise(resolve => requestAnimationFrame(resolve));
      tops.push(button.getBoundingClientRect().top);
    }
    return tops;
  });
  assert.ok(Math.max(...prevTops) - Math.min(...prevTops) < 0.1, "Prev stays in place on the compact import tip");
  await previous(page, 13);
  await starterDeckSpotlight(page);
  await next(page, 14);
  await next(page, 15);
  await previous(page, 14);
  await next(page, 15);
  await page.locator("#tutorial-skip").click();
  await page.locator("#tutorial-next").click();
  await page.locator("#home-screen").waitFor({ state: "visible" });
  assert.equal(await page.evaluate(key => localStorage.getItem(key), deckKey), before);
  await page.locator("#add-button").click();
  await page.locator("#deck-tools-button").waitFor({ state: "visible" });
  await page.locator("#deck-tools-button").press("Enter");
  await page.locator("#import-action").click();
  await page.locator("#starter-deck-options .default-deck-option").last().click();
  await page.locator("#default-deck-confirm-screen").waitFor({ state: "visible" });
  await page.locator("#cancel-default-deck-load").click();
  await page.locator("#default-decks-screen").waitFor({ state: "visible" });
  assert.equal(await page.locator("#starter-deck-options .default-deck-option").count(), 5);
  assert.equal(await page.evaluate(key => localStorage.getItem(key), deckKey), before);
});

test("starter-deck Cancel, Escape, and system Back return to the selected option", { skip: !chromium }, async t => {
  const page = await session(t, { language: "en", seen: true, saved: true, learningTutorial: false });
  const originalDeck = await page.evaluate(key => localStorage.getItem(key), deckKey);
  const option = page.locator("#starter-deck-options .default-deck-option").last();
  const cancel = page.locator("#cancel-default-deck-load");
  await page.locator("#add-button").click();
  await page.locator("#deck-tools-button").press("Enter");
  await page.locator("#import-action").click();

  for (const dismiss of [
    () => cancel.click(),
    () => page.keyboard.press("Escape"),
    async () => assert.equal(await page.evaluate(() => window.JapaneseCardsHandleBack()), true),
  ]) {
    await option.click();
    await page.locator("#default-deck-confirm-screen").waitFor({ state: "visible" });
    await dismiss();
    await page.locator("#default-decks-screen").waitFor({ state: "visible" });
    assert.equal(await option.evaluate(element => element === document.activeElement), true);
  }

  await page.keyboard.press("Escape");
  await page.locator("#deck-screen").waitFor({ state: "visible" });
  assert.equal(await page.evaluate(key => localStorage.getItem(key), deckKey), originalDeck);
});

test("device-file replacement can be cancelled and retried from the import list", { skip: !chromium }, async t => {
  const page = await session(t, { language: "es", seen: true, saved: true });
  const originalDeck = await page.evaluate(key => localStorage.getItem(key), deckKey);
  const file = page.locator("#import-file");
  const prompt = page.getByRole("dialog", { name: "¿Reemplazar tu mazo?" });
  const replacement = { name: "sky.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify([
    { japanese: "sora", hiragana: "そら", english: "sky" },
  ])) };
  await page.locator("#add-button").click();
  await page.locator("#deck-tools-button").press("Enter");
  await page.locator("#import-action").click();
  await page.locator(".own-deck-option").waitFor();

  for (const dismiss of [
    () => page.keyboard.press("Escape"),
    async () => assert.equal(await page.evaluate(() => window.JapaneseCardsHandleBack()), true),
  ]) {
    await file.setInputFiles(replacement);
    await prompt.waitFor();
    assert.match(await prompt.innerText(), /1 tarjeta de tu mazo actual por 1/);
    assert.equal(await prompt.getByRole("button", { name: "Cancelar" }).evaluate(button => button === document.activeElement), true);
    await dismiss();
    await prompt.waitFor({ state: "hidden" });
    await page.waitForFunction(() => !document.querySelector("#import-file").files.length);
    assert.equal(await page.locator("#default-decks-screen").isVisible(), true);
    assert.equal(await page.evaluate(key => localStorage.getItem(key), deckKey), originalDeck);
  }

  await file.setInputFiles(replacement);
  await prompt.getByRole("button", { name: "Reemplazar mazo" }).click();
  await page.locator("#deck-screen").waitFor();
  assert.deepEqual(await page.evaluate(key => JSON.parse(localStorage.getItem(key)).map(card => card.japanese), deckKey), ["sora"]);
});

test("all-correct sessions handle save failures, restore session size, and replay without duplicate words", { skip: !chromium }, async t => {
  const page = await session(t, { language: "en", seen: true, saved: true });
  await page.locator('[data-session-size="20"]').click();
  await page.locator("#settings-button").click();
  await page.locator("#tutorial-button").click();
  await manualEntry(page);
  await deckTools(page);
  const originalDeck = await page.evaluate(key => localStorage.getItem(key), deckKey);
  await page.evaluate(() => {
    window.testStorageSetItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function(key, value) {
      if (key === "japanese-cards.deck.v1") throw new Error("Quota exceeded");
      return window.testStorageSetItem.call(this, key, value);
    };
  });
  page.once("dialog", dialog => dialog.dismiss());
  await page.locator("#tutorial-next").click();
  await tip(page, 15);
  assert.equal(await page.evaluate(key => localStorage.getItem(key), deckKey), originalDeck);
  await page.evaluate(() => { Storage.prototype.setItem = window.testStorageSetItem; delete window.testStorageSetItem; });
  await learningSession(page, { grades: Array(5).fill("correct") });
  assert.equal(await page.evaluate(() => selectedSessionSize), 20);
  const before = await page.evaluate(() => ({ deck: localStorage.getItem("japanese-cards.deck.v1"), learning: localStorage.getItem("japanese-cards.learning.v2") }));
  await page.locator("#settings-button").click();
  await page.locator("#tutorial-button").click();
  await manualEntry(page);
  await deckTools(page);
  await next(page, 16);
  await next(page, 17);
  assert.equal(await page.evaluate(key => localStorage.getItem(key), deckKey), before.deck);
  assert.equal(await page.evaluate(() => localStorage.getItem("japanese-cards.learning.v2")), before.learning);
  await page.locator("#tutorial-skip").click();
  await page.locator("#tutorial-next").click();
  assert.equal(await page.evaluate(key => JSON.parse(localStorage.getItem(key)).length, deckKey), 7);
});

test("all-missed sessions show five failed cards; Prev reviews instructions without changing grades", { skip: !chromium }, async t => {
  const page = await session(t, { language: "en", mobile: true });
  await manualEntry(page, { touch: true });
  await deckTools(page);
  await learningSession(page, { touch: true, grades: Array(5).fill("incorrect"), finish: false });
  await previous(page, 24);
  await previous(page, 22);
  assert.equal(await page.evaluate(() => attemptGrades.filter(grade => grade === "incorrect").length), 5);
  await next(page, 24);
  await next(page, 25);
  await page.locator("#tutorial-next").click();
  assert.equal(await page.locator("#practice-summary").isVisible(), true);
  assert.equal(await page.locator("#summary-missed-list li[data-attempt-index]").count(), 5);
});

test("skipping a held grade keeps saved words and cannot advance or grade another card", { skip: !chromium }, async t => {
  const page = await session(t, { language: "en" });
  await manualEntry(page);
  await deckTools(page);
  await learningSession(page, { stopAtFirstFeedback: true });
  await previous(page, 21);
  await next(page, 22);
  await page.locator("#tutorial-skip").click();
  await page.locator("#tutorial-next").click();
  await page.locator("#home-screen").waitFor({ state: "visible" });
  await page.waitForTimeout(800);
  assert.equal(await page.evaluate(() => attemptGrades.filter(Boolean).length), 2);
  assert.equal(await page.evaluate(() => practiceIndex), 1);
  assert.equal(await page.evaluate(key => JSON.parse(localStorage.getItem(key)).length, deckKey), 6);
});

test("the free-practice interval always offers Skip tutorial", { skip: !chromium }, async t => {
  const page = await session(t, { language: "en" });
  await manualEntry(page);
  await deckTools(page);
  await learningSession(page, { stopAtRest: true });
  await page.locator(".tutorial-session-controls button").click();
  assert.match(await page.locator("#tutorial-title").textContent(), /skipped/);
  await page.locator("#tutorial-next").click();
  await page.locator("#home-screen").waitFor({ state: "visible" });
  assert.equal(await page.evaluate(() => attemptGrades.filter(Boolean).length), 1);
  assert.equal(await page.locator(".tutorial-session-controls").isVisible(), false);
});

test("part one can end at 15/15 and read-only deck options do not advertise clicks", { skip: !chromium }, async t => {
  const page = await session(t, { language: "en" });
  await manualEntry(page);
  await page.locator("#deck-tools-button").click();
  await tip(page, 10);
  for (const [number, selector] of [[10, "#clear-action"], [11, "#export-action"]]) {
    if (number === 11) await next(page, 11);
    await page.locator(selector).hover();
    assert.deepEqual(await page.locator(selector).evaluate(element => ({ background: getComputedStyle(element).backgroundColor, cursor: getComputedStyle(element).cursor })),
      { background: "rgb(255, 255, 255)", cursor: "default" });
  }
  await next(page, 12);
  await page.locator("#import-action").click();
  await starterDeckSpotlight(page);
  await page.locator("#starter-deck-options .default-deck-option").first().hover();
  assert.deepEqual(await page.locator("#starter-deck-options .default-deck-option").first().evaluate(element => ({ background: getComputedStyle(element).backgroundColor, cursor: getComputedStyle(element).cursor })),
    { background: "rgb(255, 255, 255)", cursor: "default" });
  await next(page, 14);
  await next(page, 15);
  assert.equal(await page.locator("#tutorial-next").textContent(), "Start learning");
  assert.equal(await page.locator("#tutorial-later").evaluate(element => getComputedStyle(element).backgroundColor), "rgb(255, 240, 237)");
  await page.locator("#tutorial-later").click();
  await tip(page, 25, { introEnd: true });
  assert.match(await page.locator("#tutorial-message").textContent(), /Settings.*Tutorial/);
  await page.keyboard.press("Space");
  await page.locator("#home-screen").waitFor({ state: "visible" });
  assert.equal(await page.locator("#tutorial-overlay").isVisible(), false);
  assert.equal(await page.locator("#settings-screen").isVisible(), false, "Space release does not trigger the newly focused Settings button");
  assert.equal(await page.evaluate(key => localStorage.getItem(key), deckKey), null, "Maybe later does not add sample words");
  await page.locator("#add-button").click();
  await page.locator("#deck-tools-button").hover();
  await page.locator("#clear-action").hover();
  await page.waitForFunction(() => getComputedStyle(document.querySelector("#clear-action")).backgroundColor === "rgb(210, 216, 201)");
  assert.equal(await page.locator("#clear-action").evaluate(element => getComputedStyle(element).backgroundColor), "rgb(210, 216, 201)", "Normal hover returns after the tutorial");
});

async function spacebarWalkthrough(t, mobile = false) {
  const page = await session(t, { language: "en", mobile });
  await tip(page, 1);
  await page.keyboard.down("Space");
  await tip(page, 2);
  await page.keyboard.down("Space");
  assert.equal(await page.locator("#tutorial-counter").textContent(), "2/15", "Holding Space cannot skip several tips");
  await page.keyboard.up("Space");
  for (let number = 3; number <= 15; number += 1) {
    await page.keyboard.press("Space");
    await tip(page, number);
  }
  await page.keyboard.press("Space");
  await tip(page, 16);
  assert.equal(await page.locator("#tutorial-counter").textContent(), "1/10");
  assert.equal(await page.locator("#tutorial-prev").isDisabled(), true);
  for (const number of [17, 18, 19, 20]) {
    await page.keyboard.press("Space");
    await tip(page, number);
  }
  await page.keyboard.press("Space");
  await page.locator("#tutorial-overlay").waitFor({ state: "hidden" });
  assert.equal(await page.evaluate(() => practicePhase), "guessing", "Advancing a tip does not also reveal the next card");
  await page.keyboard.press("Space");
  await tip(page, 21);
  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowUp");
  await tip(page, 22);
  await page.keyboard.press("Space");
  for (let position = 2; position < 5; position += 1) {
    await page.waitForFunction(position => practiceIndex === position && practicePhase === "guessing", position);
    await page.keyboard.press("Space");
    await page.waitForFunction(() => practicePhase === "revealed");
    await page.keyboard.press("ArrowUp");
  }
  await tip(page, 24);
  await page.keyboard.press("Space");
  await tip(page, 25);
  await page.keyboard.press("Space");
  assert.equal(await page.locator("#practice-summary").isVisible(), true);
  assert.equal(await page.locator("#home-screen").isVisible(), false);
  assert.equal(await page.locator("#tutorial-overlay").isVisible(), false);
  assert.equal(await page.evaluate(() => attemptGrades.filter(grade => grade === "correct").length), 5);
  await page.locator("#summary-back-button").click();
  await page.locator("#home-screen").waitFor({ state: "visible" });
}

test("Spacebar performs highlighted actions through both parts without double grading or leaving results", { skip: !chromium }, async t => {
  await spacebarWalkthrough(t);
});

test("Mobile hardware Spacebar performs the same tutorial actions", { skip: !chromium }, async t => {
  await spacebarWalkthrough(t, true);
});

test("Home i launches part two with easy varied examples and reuses previously added words", { skip: !chromium }, async t => {
  const page = await session(t, { language: "es", seen: true, saved: true, mobile: true });
  assert.equal(await page.locator("#learning-demo-button").evaluate(element => element.getBoundingClientRect().right
    < document.querySelector("#add-button").getBoundingClientRect().left), true);
  await page.locator("#learning-demo-button").click();
  await tip(page, 16);
  const before = await page.evaluate(key => localStorage.getItem(key), deckKey);
  const examples = await page.evaluate(() => cards.filter(card => card.japanese !== "neko").map(card => ({
    romaji: card.examples[0].romaji,
    translation: card.examples[0].english,
    annotationCount: window.JapaneseCardsCore.normalizeWordMeanings(card.examples[0].wordMeanings, card.examples[0].romaji)?.length,
  })));
  assert.equal(examples.length, 6);
  assert.equal(new Set(examples.map(example => example.romaji)).size, 6);
  for (const example of examples) {
    const words = example.romaji.trim().split(/\s+/).length;
    assert.ok(words <= 3, "Beginner examples have at most three words");
    assert.equal(example.annotationCount, words, "Every word has an immediate translation");
    assert.ok(example.translation);
  }
  assert.equal(examples[0].translation, "Agua, por favor.");
  await page.locator("#tutorial-skip").click();
  await page.keyboard.press("Space");
  await page.locator("#home-screen").waitFor({ state: "visible" });
  await page.locator("#learning-demo-button").click();
  await tip(page, 16);
  assert.equal(await page.evaluate(key => localStorage.getItem(key), deckKey), before);
  await learningSession(page, { touch: true, direction: "english" });
  assert.equal(await page.evaluate(key => localStorage.getItem(key), deckKey), before, "The saved deck is unchanged by repeated demo launches");
});

test("Reset setup clears app preferences, history, caches, and databases while preserving the deck", { skip: !chromium }, async t => {
  const page = await session(t, { language: "es", seen: true, saved: true });
  const before = await page.evaluate(async () => {
    const identity = JSON.parse(localStorage.getItem("japanese-cards.deck-identity.v1"));
    localStorage.setItem("japanese-cards.learning.v2", JSON.stringify({ version: 2, decks: {
      [identity.activeDeckId]: { japanese: { neko: { correct: 8, incorrect: 2 } }, english: { neko: { correct: 3, incorrect: 0 } } },
    } }));
    localStorage.setItem("japanese-cards.future-setting", "old preference");
    sessionStorage.setItem("japanese-cards.pending-language", "es");
    localStorage.setItem("other-app-setting", "keep");
    const cache = await caches.open("japanese-cards-pwa-test");
    await cache.put("/test-cached-card", new Response("cached"));
    await caches.open("other-app-cache");
    for (const name of ["japanese-cards-settings", "japanese-cards-test", "other-app-db"]) {
      await new Promise((resolve, reject) => {
        const request = indexedDB.open(name, 1);
        request.onsuccess = () => { request.result.close(); resolve(); };
        request.onerror = () => reject(request.error);
      });
    }
    return { deck: localStorage.getItem("japanese-cards.deck.v1"), identity: identity.activeDeckId,
      correct: learningForCard({ japanese: "neko" }).correct };
  });
  assert.equal(before.correct, 8);
  await page.locator("#settings-button").click();
  assert.equal(await page.locator("#reset-setup-button span").first().textContent(), "Restablecer ajustes");
  await page.locator("#reset-setup-button").click();
  const prompt = page.getByRole("dialog", { name: "¿Restablecer los ajustes?" });
  assert.match(await prompt.innerText(), /Se conservará tu mazo actual/);
  await Promise.all([page.waitForNavigation(), prompt.getByRole("button", { name: "Restablecer y reiniciar" }).click()]);
  await page.locator("#language-gate").waitFor({ state: "visible" });
  const after = await page.evaluate(async () => ({
    deck: localStorage.getItem("japanese-cards.deck.v1"),
    learning: localStorage.getItem("japanese-cards.learning.v2"),
    language: localStorage.getItem("japanese-cards.current-language"),
    tutorial: localStorage.getItem("japanese-cards.tutorial-seen.v1"),
    preference: localStorage.getItem("japanese-cards.future-setting"),
    pendingLanguage: sessionStorage.getItem("japanese-cards.pending-language"),
    other: localStorage.getItem("other-app-setting"),
    caches: await caches.keys(),
    databases: (await indexedDB.databases()).map(database => database.name),
    correct: learningForCard({ japanese: "neko" }).correct,
    englishCorrect: learningForCard({ japanese: "neko" }, activeDeckId, "english").correct,
    identity: activeDeckId,
  }));
  assert.equal(after.deck, before.deck, "Preserve stored deck byte-for-byte");
  for (const key of ["learning", "language", "tutorial", "preference", "pendingLanguage"]) assert.equal(after[key], null, key);
  assert.equal(after.correct, 0);
  assert.equal(after.englishCorrect, 0);
  assert.notEqual(after.identity, before.identity);
  assert.deepEqual(after.caches, ["other-app-cache"]);
  assert.deepEqual(after.databases.filter(name => name !== "japanese-cards.deck-sync"), ["other-app-db"], "Startup can recreate the sync database");
  assert.equal(after.other, "keep");
  assert.equal(await page.locator("#tutorial-overlay").isVisible(), false);
  await page.locator('[data-language="en"]').click();
  await tip(page, 1);
  await next(page, 2);
  assert.match(await page.locator("#deck-count").textContent(), /^1 word/);
});

test("Reset setup cancellation and cache errors keep the deck and leave Settings usable", { skip: !chromium }, async t => {
  const page = await session(t, { language: "en", seen: true, saved: true });
  const before = await page.evaluate(key => localStorage.getItem(key), deckKey);
  await page.locator("#settings-button").click();
  const reset = page.locator("#reset-setup-button");
  const prompt = page.getByRole("dialog", { name: "Reset setup?" });
  for (const dismiss of [
    () => page.keyboard.press("Escape"),
    async () => assert.equal(await page.evaluate(() => window.JapaneseCardsHandleBack()), true),
  ]) {
    await reset.click();
    await prompt.waitFor();
    assert.equal(await prompt.getByRole("button", { name: "Cancel" }).evaluate(button => button === document.activeElement), true);
    await dismiss();
    await prompt.waitFor({ state: "hidden" });
    assert.equal(await page.locator("#settings-screen").isVisible(), true);
    assert.equal(await page.evaluate(() => localStorage.getItem("japanese-cards.current-language")), "en");
    assert.equal(await page.evaluate(key => localStorage.getItem(key), deckKey), before);
  }
  await page.evaluate(() => Object.defineProperty(window, "caches", { value: { keys: async () => { throw new Error("Unavailable"); } } }));
  await reset.click();
  const errorAlert = page.waitForEvent("dialog");
  const confirm = prompt.getByRole("button", { name: "Reset and restart" }).click();
  const alert = await errorAlert;
  assert.equal(alert.type(), "alert");
  assert.match(alert.message(), /Your current deck was kept/);
  await alert.dismiss();
  await confirm;
  await page.waitForFunction(() => !document.querySelector("#reset-setup-button").disabled);
  assert.equal(await page.evaluate(() => document.querySelector(".app-shell").inert), false);
  assert.equal(await page.evaluate(key => localStorage.getItem(key), deckKey), before);
  assert.equal(await page.evaluate(() => localStorage.getItem("japanese-cards.current-language")), "en");
});
