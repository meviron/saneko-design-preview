import assert from "node:assert/strict";
import { before, after, test } from "node:test";
import { createRequire } from "node:module";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE_PATH || "playwright");
const baseURL = (process.env.BASE_URL || "http://127.0.0.1:8917").replace(/\/$/, "");
const output = process.env.QA_OUTPUT_DIR || "tests/ui-evidence-faq-motion";
let browser;

before(async () => {
  browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined });
  await mkdir(output, { recursive: true });
});
after(async () => { await browser?.close(); });

const sentence = "Координатор объяснит порядок действий и поможет уточнить оставшиеся вопросы. ";
const fixture = `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>СанЭко: плавный FAQ</title><link rel="stylesheet" href="${baseURL}/assets/app.css">
<style>html{scroll-behavior:auto}body{padding:0}.motion-fixture{max-width:820px;padding-block:24px}#after-faq{min-height:1100px;padding-top:24px}</style>
</head><body><main class="container motion-fixture"><h1>Частые вопросы</h1><div class="faq-list" data-faq-group id="questions">
<details open><summary>Когда можно обсудить задачу?</summary><div>${sentence.repeat(4)}</div></details>
<details><summary>Как подготовиться?</summary><div>${sentence.repeat(7)}</div></details>
<details><summary>От чего зависит порядок работ?</summary><div>${sentence}</div></details>
<details><summary>Как уточнить оставшиеся вопросы?</summary><div>${sentence.repeat(6)}</div></details>
</div><section id="after-faq"><h2>Следующий раздел</h2><p>Этот контент должен оставаться на месте.</p></section></main>
<script src="${baseURL}/assets/app.js" defer></script></body></html>`;

async function setup(width, reducedMotion = "no-preference") {
  const context = await browser.newContext({ viewport: { width, height: 900 }, locale: "ru-RU", reducedMotion });
  const page = await context.newPage();
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const url = `${baseURL}/__faq-motion.html`;
  await page.route(url, (route) => route.fulfill({ contentType: "text/html; charset=utf-8", body: fixture }));
  await page.goto(url, { waitUntil: "load" });
  await page.waitForFunction(() => document.querySelector("#questions")?.dataset.faqReady === "true");
  await settleLayout(page);
  const supported = await page.evaluate(() => CSS.supports("selector(::details-content)") && CSS.supports("transition-behavior", "allow-discrete"));
  assert.equal(supported, true, "this browser must support the native motion path for these tests");
  return { context, page, errors };
}

async function settleLayout(page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    const group = document.querySelector("#questions");
    await Promise.all(group.getAnimations({ subtree: true }).map((animation) => animation.finished.catch(() => {})));
    let previous = "", matchingFrames = 0;
    for (let frame = 0; frame < 120; frame += 1) {
      await new Promise(requestAnimationFrame);
      const box = group.getBoundingClientRect();
      const key = `${innerWidth}:${box.width}:${box.height}:${document.documentElement.scrollHeight}`;
      matchingFrames = key === previous && document.fonts.status === "loaded" ? matchingFrames + 1 : 0;
      if (matchingFrames >= 3) return;
      previous = key;
    }
    throw new Error("FAQ layout did not settle after the viewport change");
  });
}

// Measure rendered disclosure geometry on every actual animation frame. A change
// to an attribute alone cannot make these tests pass without visible motion.
async function capture(page, actions, duration = 420) {
  return page.evaluate(async ({ actions, duration }) => {
    const group = document.querySelector("#questions");
    const items = [...group.querySelectorAll(":scope>details")];
    const summaries = items.map((item) => item.querySelector("summary"));
    const read = (time) => ({
      time,
      groupHeight: group.getBoundingClientRect().height,
      afterY: document.querySelector("#after-faq").getBoundingClientRect().top + scrollY,
      documentHeight: document.documentElement.scrollHeight,
      open: items.map((item) => item.open),
      areas: items.map((item, index) => {
        const style = getComputedStyle(item);
        return Math.max(0, item.getBoundingClientRect().height - summaries[index].getBoundingClientRect().height
          - (parseFloat(style.borderTopWidth) || 0) - (parseFloat(style.borderBottomWidth) || 0));
      }),
    });
    const frames = [read(-1)];
    let action = 0;
    const start = performance.now();
    await new Promise((resolve) => {
      function frame() {
        const elapsed = performance.now() - start;
        while (action < actions.length && elapsed >= actions[action][0]) {
          summaries[actions[action][1]].click();
          action += 1;
        }
        frames.push(read(elapsed));
        if (elapsed < duration) requestAnimationFrame(frame);
        else resolve();
      }
      requestAnimationFrame(frame);
    });
    return frames;
  }, { actions, duration });
}

function stable(frames) {
  const before = frames[0];
  for (const frame of frames) {
    for (const key of ["groupHeight", "afterY", "documentHeight"]) {
      assert.ok(Math.abs(frame[key] - before[key]) <= 1, `${key} moved by ${frame[key] - before[key]}px at ${frame.time.toFixed(1)}ms`);
    }
    assert.ok(frame.open.filter(Boolean).length <= 1, "native expanded state must remain exclusive, including mid-animation");
  }
}

for (const width of [390, 1440]) {
  test(`FAQ opens and closes simultaneously with intermediate frames and stable content at ${width}px`, async () => {
    const { context, page, errors } = await setup(width);
    try {
      const frames = await capture(page, [[0, 1]]);
      await writeFile(path.join(output, `switch-${width}.json`), JSON.stringify(frames, null, 2));
      stable(frames);
      const oldHeight = frames[0].areas[0], newHeight = frames.at(-1).areas[1];
      const middle = frames.filter((frame) => frame.areas[0] > 1 && frame.areas[0] < oldHeight - 1
        && frame.areas[1] > 1 && frame.areas[1] < newHeight - 1);
      assert.ok(middle.length >= 4, `expected simultaneous gradual close/open, got ${middle.length} intermediate frames`);
      assert.ok(frames.at(-1).areas[0] <= 1 && newHeight > 30);
      assert.deepEqual(frames.at(-1).open, [false, true, false, false]);
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });

  test(`FAQ handles rapid switches and reversals without accumulated height at ${width}px`, async () => {
    const { context, page, errors } = await setup(width);
    try {
      const frames = await capture(page, [[0, 1], [43, 3], [87, 0], [126, 2], [169, 1], [215, 1], [256, 3], [301, 0]], 720);
      await writeFile(path.join(output, `rapid-${width}.json`), JSON.stringify(frames, null, 2));
      stable(frames);
      assert.deepEqual(frames.at(-1).open, [true, false, false, false]);
      assert.ok(frames.at(-1).areas[0] > 30 && frames.at(-1).areas.slice(1).every((height) => height <= 1));
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1), true);
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });
}

test("FAQ reduced-motion switches immediately and retains the reserve after resize", async () => {
  const { context, page, errors } = await setup(1440, "reduce");
  try {
    await page.setViewportSize({ width: 390, height: 900 });
    await settleLayout(page);
    const frames = await capture(page, [[0, 1]], 100);
    await writeFile(path.join(output, "reduced-motion.json"), JSON.stringify(frames, null, 2));
    stable(frames);
    for (const frame of frames.slice(1)) {
      assert.ok(frame.areas[0] <= 1, "old answer must disappear on the first frame with reduced motion");
      assert.ok(Math.abs(frame.areas[1] - frames.at(-1).areas[1]) <= 1, "new answer must be fully expanded on the first frame");
    }
    assert.equal(await page.locator("#questions").evaluate((node) => node.getAnimations({ subtree: true }).filter((animation) => animation.playState === "running").length), 0);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});
