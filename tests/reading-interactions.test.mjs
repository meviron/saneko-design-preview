import assert from "node:assert/strict";
import { before, after, test } from "node:test";
import { createRequire } from "node:module";
import { mkdir } from "node:fs/promises";
import path from "node:path";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE_PATH || "playwright");
const baseURL = (process.env.BASE_URL || "http://127.0.0.1:8917").replace(/\/$/, "");
let browser;

before(async () => {
  browser = await chromium.launch({
    headless: true,
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
  });
});
after(async () => { await browser?.close(); });

const longAnswer = "Подготовка зависит от выбранной услуги и особенностей помещения. Координатор заранее объяснит порядок действий и поможет уточнить оставшиеся вопросы. ".repeat(4);
const faq = (id) => `<div class="faq-list" data-faq-group id="${id}">
  <details open><summary>Когда можно обсудить задачу?</summary><div>В удобное для вас время.</div></details>
  <details><summary>Как подготовиться?</summary><div>${longAnswer}</div></details>
  <details><summary>От чего зависит порядок работ?</summary><div>От площади, типа помещения и выбранной услуги. Все детали можно уточнить заранее.</div></details>
</div>`;
const sections = Array.from({ length: 10 }, (_, index) => ({ id: `section-${index + 1}`, title: `Раздел ${index + 1}` }));
const fixture = (kind) => `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
  <title>СанЭко: чтение и FAQ</title><link rel="stylesheet" href="${baseURL}/assets/app.css">
  <style>html{scroll-behavior:auto}body{padding-bottom:0}.test-header{height:var(--header);position:sticky;top:0;background:white;z-index:5}
  .test-section{min-height:650px;padding-block:20px}.test-after{height:900px}.faq-test{max-width:820px;padding-top:24px}
  .test-gap{height:100px}</style></head><body><header class="site-header test-header">СанЭко</header>
  ${kind === "toc" ? `<main class="container content-layout"><aside class="content-aside"><details class="toc" open><summary>На этой странице</summary><ol>${sections.map(({ id, title }) => `<li><a href="#${id}">${title}</a></li>`).join("")}</ol></details></aside><article class="content-main article-body">${sections.map(({ id, title }) => `<section class="test-section" id="${id}"><h2>${title}</h2><p>Текст раздела для проверки чтения.</p></section>`).join("")}</article></main><footer class="test-after">После статьи</footer>` : `<main class="container faq-test">${faq("questions")}<div id="after-questions" class="test-gap">Следующий раздел</div>${faq("other-questions")}<div class="test-after">После вопросов</div></main>`}
  <script src="${baseURL}/assets/app.js" defer></script></body></html>`;

async function setup(kind, width = 1440, options = {}) {
  const context = await browser.newContext({ viewport: { width, height: 900 }, locale: "ru-RU", reducedMotion: "reduce", ...options });
  const page = await context.newPage();
  page.setDefaultTimeout(6000);
  const fixtureURL = `${baseURL}/__reading-${kind}.html`;
  await page.route(fixtureURL, (route) => route.fulfill({ contentType: "text/html; charset=utf-8", body: fixture(kind) }));
  await page.goto(fixtureURL, { waitUntil: "load" });
  await page.waitForFunction(() => document.documentElement.dataset.interactionsReady === "true");
  await page.evaluate(() => document.fonts.ready);
  await settle(page);
  return { context, page };
}

async function settle(page) {
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

async function readSection(page, id) {
  await page.evaluate((sectionId) => {
    const header = document.querySelector(".site-header").getBoundingClientRect().height;
    window.scrollTo({ top: document.getElementById(sectionId).getBoundingClientRect().top + scrollY - header - 16, behavior: "instant" });
  }, id);
  await settle(page);
  await page.waitForFunction((sectionId) => document.querySelector('.toc a[aria-current="location"]')?.hash === `#${sectionId}`, id);
}

async function faqGeometry(page) {
  return page.evaluate(() => ({
    height: document.querySelector("#questions").getBoundingClientRect().height,
    afterY: document.querySelector("#after-questions").getBoundingClientRect().top + scrollY,
    pageHeight: document.documentElement.scrollHeight,
  }));
}

function unchanged(before, after) {
  for (const key of ["height", "afterY", "pageHeight"]) assert.ok(Math.abs(before[key] - after[key]) <= 1, `${key} changed: ${before[key]} -> ${after[key]}`);
}

test("desktop contents stays open and follows reading down, up, and to the final section", async () => {
  const { context, page } = await setup("toc", 1440, { viewport: { width: 1440, height: 600 } });
  try {
    assert.equal(await page.locator(".toc").evaluate((node) => node.open), true, "desktop contents must start open");
    assert.equal(await page.locator(".toc>summary").getAttribute("aria-disabled"), "true");
    assert.equal(await page.locator(".toc>summary").getAttribute("role"), null);
    await page.locator(".toc>summary").click({ force: true });
    assert.equal(await page.locator(".toc").evaluate((node) => node.open), true, "desktop title must not collapse contents");
    assert.equal(await page.locator(".toc").evaluate((node) => node.scrollHeight > node.clientHeight), true, "fixture must exercise contents' own scrollport");
    for (const id of ["section-1", "section-5", "section-10", "section-3"]) {
      await readSection(page, id);
      assert.equal(await page.locator('.toc a[aria-current="location"]').count(), 1);
      assert.equal(await page.locator(".toc a.is-active").count(), 1);
    }
    await readSection(page, "section-10");
    const bounds = await page.locator('.toc a[aria-current="location"]').evaluate((link) => {
      const box = link.getBoundingClientRect(), toc = link.closest(".toc").getBoundingClientRect();
      return { top: box.top, bottom: box.bottom, tocTop: toc.top, tocBottom: toc.bottom, viewport: innerHeight };
    });
    assert.ok(bounds.top >= bounds.tocTop - 1 && bounds.bottom <= Math.min(bounds.tocBottom, bounds.viewport) + 1, "current section must remain visible in long contents");
    await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" }));
    await settle(page);
    assert.equal(await page.locator('.toc a[aria-current="location"]').getAttribute("href"), "#section-10");
  } finally { await context.close(); }
});

test("generated article and FAQ retain the reading controls, button styling, and stable layout", async () => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "ru-RU", reducedMotion: "reduce" });
  const page = await context.newPage();
  page.setDefaultTimeout(6000);
  const output = process.env.QA_OUTPUT_DIR || "tests/ui-evidence-reading";
  await mkdir(output, { recursive: true });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  try {
    await page.goto(`${baseURL}/blog/plesen-v-vannoj-prichiny-i-profilaktika/`, { waitUntil: "load" });
    await page.waitForFunction(() => document.documentElement.dataset.interactionsReady === "true");
    await page.evaluate(() => document.fonts.ready);
    const links = page.locator(".toc a");
    assert.ok(await links.count() >= 15, "real article must exercise a long contents list");
    await readSection(page, (await links.nth(6).getAttribute("href")).slice(1));
    assert.equal(await page.locator(".toc").evaluate((node) => node.open), true);
    const ctas = await page.locator(".article-body a.button").evaluateAll((buttons) => buttons.map((button) => {
      const style = getComputedStyle(button);
      return { underline: style.textDecorationLine, radius: style.borderTopLeftRadius };
    }));
    assert.ok(ctas.length > 0, "article must contain a real link styled as a button");
    assert.ok(ctas.every((style) => style.underline === "none" && style.radius === "18px"));
    await page.screenshot({ path: path.join(output, "article-toc-1440.jpg"), type: "jpeg", quality: 85, animations: "disabled" });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${baseURL}/preparaty-i-oborudovanie/`, { waitUntil: "load" });
    await page.waitForFunction(() => document.querySelector("[data-faq-ready='true']"));
    await page.evaluate(() => document.fonts.ready);
    const group = page.locator(".faq-list").first();
    const summaries = group.locator("details>summary");
    const before = await group.evaluate((node) => ({ height: node.getBoundingClientRect().height, afterY: node.getBoundingClientRect().bottom + scrollY }));
    for (let index = 0; index < await summaries.count(); index += 1) {
      await summaries.nth(index).click();
      await settle(page);
      const after = await group.evaluate((node) => ({ height: node.getBoundingClientRect().height, afterY: node.getBoundingClientRect().bottom + scrollY }));
      assert.ok(Math.abs(before.height - after.height) <= 1 && Math.abs(before.afterY - after.afterY) <= 1, "real FAQ must retain its total height");
      assert.ok(await group.locator("details[open]").count() <= 1);
    }
    await group.locator("details>summary").first().scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(output, "faq-390.jpg"), type: "jpeg", quality: 85, animations: "disabled" });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1), true);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("mobile contents is a disclosure, retains the choice across breakpoints, and supports anchor navigation", async () => {
  const { context, page } = await setup("toc", 390);
  try {
    assert.equal(await page.locator(".toc").evaluate((node) => node.open), false);
    await page.locator(".toc>summary").click();
    assert.equal(await page.locator(".toc").evaluate((node) => node.open), true);
    await page.setViewportSize({ width: 1440, height: 900 });
    await settle(page);
    assert.equal(await page.locator(".toc").evaluate((node) => node.open), true);
    await page.setViewportSize({ width: 390, height: 900 });
    await settle(page);
    assert.equal(await page.locator(".toc").evaluate((node) => node.open), true);
    await page.locator(".toc a[href='#section-4']").click();
    await page.waitForFunction(() => document.querySelector('.toc a[aria-current="location"]')?.hash === "#section-4");
    assert.equal(new URL(page.url()).hash, "#section-4");
    await page.locator(".toc>summary").scrollIntoViewIfNeeded();
    await page.locator(".toc>summary").click();
    assert.equal(await page.locator(".toc").evaluate((node) => node.open), false);
    await page.setViewportSize({ width: 1440, height: 900 });
    await settle(page);
    await page.setViewportSize({ width: 390, height: 900 });
    await settle(page);
    assert.equal(await page.locator(".toc").evaluate((node) => node.open), false);
  } finally { await context.close(); }
});

for (const width of [390, 1440]) {
  test(`FAQ is exclusive and holds the following content still at ${width}px`, async () => {
    const { context, page } = await setup("faq", width);
    try {
      const geometry = await faqGeometry(page);
      assert.equal(await page.locator("#questions details[open]").count(), 1);
      for (const index of [1, 2, 0, 0, 1]) {
        await page.locator("#questions>details>summary").nth(index).click();
        await settle(page);
        assert.ok(await page.locator("#questions details[open]").count() <= 1);
        unchanged(geometry, await faqGeometry(page));
      }
      assert.equal(await page.locator("#other-questions details[open]").count(), 1, "independent FAQ groups must not close each other");
      const visibleAnswer = page.locator("#questions details[open]>div");
      assert.equal(await visibleAnswer.isVisible(), true);
      assert.equal(await visibleAnswer.evaluate((node) => node.scrollHeight <= node.clientHeight + 1), true, "long answers must not be clipped");
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1), true);
    } finally { await context.close(); }
  });
}

test("FAQ supports keyboard, reflows at 200% text, and recalculates its stable height after resize", async () => {
  const { context, page } = await setup("faq", 1440);
  try {
    const second = page.locator("#questions>details>summary").nth(1);
    await second.focus();
    await page.keyboard.press("Enter");
    await settle(page);
    assert.equal(await page.locator("#questions details[open]").count(), 1);
    assert.equal(await second.evaluate((summary) => summary.parentElement.open), true);
    await page.keyboard.press("Space");
    await settle(page);
    assert.equal(await page.locator("#questions details[open]").count(), 0);
    await page.setViewportSize({ width: 390, height: 900 });
    await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
    await settle(page);
    const geometry = await faqGeometry(page);
    for (const index of [1, 2, 0]) {
      await page.locator("#questions>details>summary").nth(index).click();
      await settle(page);
      unchanged(geometry, await faqGeometry(page));
    }
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1), true);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.evaluate(() => { document.documentElement.style.fontSize = "100%"; });
    await settle(page);
    assert.ok((await faqGeometry(page)).height < geometry.height, "reserve must shrink when text fits fewer lines");
  } finally { await context.close(); }
});
