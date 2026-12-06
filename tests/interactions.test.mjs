import assert from "node:assert/strict";
import { before, after, test } from "node:test";
import { createRequire } from "node:module";
import { existsSync } from "node:fs";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE_PATH || "playwright");
const baseURL = (process.env.BASE_URL || "http://127.0.0.1:4173").replace(/\/$/, "");
let browser;

before(async () => {
  const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
    || (existsSync("/usr/lib/chromium/chromium") ? "/usr/bin/chromium" : undefined);
  browser = await chromium.launch({ headless: true, executablePath });
});
after(async () => { await browser?.close(); });

// Small, deliberately ordinary HTML contract; production app.js is fetched from the preview server.
// No replicas of implementation helpers are used in these behaviour tests.
const fixture = `<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>СанЭко: interaction tests</title>
<style>
  html{scroll-behavior:smooth}body{margin:0;padding:16px;font:18px/1.5 system-ui}
  [hidden]{display:none!important}button,a,input,select{min-height:44px;margin:4px}button{padding:10px}
  dialog{width:min(360px,calc(100% - 64px));max-height:80vh;padding:24px;border:1px solid #444}
  dialog::backdrop{background:#10251c88}label{display:block}input,select{max-width:95%}.spacer{height:1100px}
</style></head><body>
<main><h1>Проверка поведения интерфейса</h1>
<button id="nav-opener" data-open-dialog="nav-dialog">Меню</button>
<button id="city-opener" data-open-dialog="city-dialog">Выбрать город</button>
<button id="lead-opener" data-open-dialog="lead-dialog" data-lead-service="Тараканы">Рассчитать стоимость</button>
<details data-mega><summary>Услуги</summary><a href="/services.html">Все услуги</a></details>
<section data-service-catalog><h2>Каталог</h2>
<label for="service-search">Найти услугу</label><input id="service-search" data-service-search>
<button data-filter="all" aria-pressed="true">Все</button><button data-filter="insects">Насекомые</button><button data-filter="rodents">Грызуны</button>
<p>Найдено: <span data-service-count></span></p>
<div data-service-list>
<article data-service-card data-category="insects" data-search="Тараканы обработка квартиры"><h3>Тараканы</h3></article>
<article data-service-card data-category="insects" data-search="Клопы обработка квартиры"><h3>Клопы</h3></article>
<article data-service-card data-category="rodents" data-search="Крысы мыши дератизация"><h3>Крысы и мыши</h3></article>
</div><p data-service-empty hidden>По вашему запросу ничего не найдено</p></section>
<div class="spacer"></div><button id="scroll-lead" data-open-dialog="lead-dialog">Обсудить задачу</button>
</main>
<dialog id="nav-dialog" aria-labelledby="nav-title"><h2 id="nav-title" tabindex="-1" data-dialog-initial-focus>Навигация</h2>
<button data-close-dialog>Закрыть меню</button><a href="/services.html">Все услуги</a>
<button data-open-dialog="city-dialog">Сменить город</button>
<button id="nav-lead" data-open-dialog="lead-dialog" data-lead-service="rodents">Рассчитать обработку</button></dialog>
<dialog id="city-dialog" aria-labelledby="city-title"><h2 id="city-title" tabindex="-1" data-dialog-initial-focus>Город</h2>
<button data-close-dialog>Закрыть города</button><label for="city-search">Город</label><input id="city-search" data-city-search>
<p>Найдено: <span data-city-count></span></p><div data-city-list>
<a href="/city-moscow.html" data-city-name="Москва">Москва</a><a href="/city-khimki.html" data-city-name="Химки">Химки</a>
<a href="/city-shchelkovo.html" data-city-name="Щёлково">Щёлково</a></div><p data-city-empty hidden>Город не найден</p></dialog>
<dialog id="lead-dialog" aria-labelledby="lead-title"><h2 id="lead-title" tabindex="-1" data-dialog-initial-focus>Заявка</h2>
<button data-close-dialog>Закрыть форму</button>
<form data-demo-form action="/must-never-submit" method="post"><label for="service">Услуга</label>
<select id="service" name="service" required><option value="">Выберите услугу</option><option value="roaches">Тараканы</option><option value="rodents">Грызуны</option></select>
<label for="phone">Телефон</label><input id="phone" name="phone" type="tel" required pattern=".{5,}">
<label><input id="consent" type="checkbox" required>Согласен с условиями демонстрации</label>
<button id="demo-submit" data-demo-submit type="submit" disabled>Проверить форму</button>
<p data-form-status role="status" hidden></p></form></dialog>
</body></html>`;

async function setup(options = {}) {
  const context = await browser.newContext({ viewport: { width: 1024, height: 768 }, ...options });
  const page = await context.newPage();
  const fixtureURL = `${baseURL}/__interaction-fixture.html`;
  await page.route(fixtureURL, (route) => route.fulfill({ contentType: "text/html; charset=utf-8", body: fixture }));
  await page.goto(fixtureURL);
  await page.addScriptTag({ url: `${baseURL}/assets/app.js` });
  await page.waitForFunction(() => document.documentElement.dataset.interactionsReady === "true");
  return { context, page, fixtureURL };
}

async function waitClosed(page, id) {
  await page.waitForFunction((dialogId) => !document.getElementById(dialogId).open, id);
  await page.waitForFunction(() => document.body.style.position !== "fixed");
}

test("native dialog traps keyboard focus; Escape restores the opener", async () => {
  const { context, page } = await setup();
  try {
    await page.locator("#nav-opener").focus();
    await page.keyboard.press("Enter");
    assert.equal(await page.locator("#nav-dialog").evaluate((dialog) => dialog.open), true);
    assert.equal(await page.locator("#nav-opener").getAttribute("aria-expanded"), "true");
    await page.keyboard.press("Shift+Tab");
    assert.equal(await page.evaluate(() => document.activeElement.id), "nav-lead");
    for (let index = 0; index < 9; index += 1) {
      await page.keyboard.press("Tab");
      assert.equal(await page.evaluate(() => document.activeElement?.closest("dialog")?.id), "nav-dialog");
    }
    await page.keyboard.press("Escape");
    await waitClosed(page, "nav-dialog");
    assert.equal(await page.evaluate(() => document.activeElement.id), "nav-opener");
    assert.equal(await page.locator("#nav-opener").getAttribute("aria-expanded"), "false");
  } finally { await context.close(); }
});

test("dialog replacement keeps one modal and restores a visible external opener", async () => {
  const { context, page } = await setup({ viewport: { width: 390, height: 844 } });
  try {
    await page.locator("#nav-opener").click();
    await page.locator("#nav-lead").click();
    assert.equal(await page.locator("dialog[open]").count(), 1);
    assert.equal(await page.locator("#lead-dialog").evaluate((dialog) => dialog.open), true);
    assert.equal(await page.locator('#lead-dialog select[name="service"]').inputValue(), "rodents");
    await page.locator("#lead-dialog [data-close-dialog]").click();
    await waitClosed(page, "lead-dialog");
    assert.equal(await page.evaluate(() => document.activeElement.id), "nav-opener");
    assert.equal(await page.locator("dialog[open]").count(), 0);
  } finally { await context.close(); }
});

test("backdrop closes the modal without shifting page position or horizontal layout", async () => {
  const { context, page } = await setup();
  try {
    await page.locator("#scroll-lead").scrollIntoViewIfNeeded();
    const before = await page.evaluate(() => ({ y: window.scrollY, left: document.querySelector("#scroll-lead").getBoundingClientRect().left }));
    assert.ok(before.y > 300, "test must open the dialog on a scrolled page");
    await page.locator("#scroll-lead").click();
    assert.equal(await page.evaluate(() => document.body.style.position), "fixed");
    const lockedLeft = await page.locator("#scroll-lead").evaluate((button) => button.getBoundingClientRect().left);
    assert.ok(Math.abs(lockedLeft - before.left) <= 1, "locking must not shift content sideways");
    await page.mouse.click(2, 2);
    await waitClosed(page, "lead-dialog");
    assert.ok(Math.abs(await page.evaluate(() => window.scrollY) - before.y) <= 1, "closing must restore the previous scroll offset");
    assert.equal(await page.evaluate(() => document.activeElement.id), "scroll-lead");
  } finally { await context.close(); }
});

test("demo form validates, announces no delivery, makes no request and persists no details", async () => {
  const { context, page, fixtureURL } = await setup();
  try {
    const requests = [];
    page.on("request", (request) => requests.push({ url: request.url(), method: request.method() }));
    await page.locator("#lead-opener").click();
    assert.equal(await page.locator("#service").inputValue(), "roaches");
    await page.locator("#demo-submit").click();
    assert.equal(await page.locator("#phone").evaluate((input) => input.validity.valid), false);
    assert.equal(await page.locator("[data-form-status]").textContent(), "");
    await page.locator("#phone").fill("+7 000 000-00-00");
    await page.locator("#consent").check();
    await page.locator("#demo-submit").click();
    await page.waitForFunction(() => document.querySelector("[data-form-status]").textContent.includes("Заявка не отправлена"));
    assert.equal(await page.locator("[data-form-status]").textContent(), "Это демонстрация. Заявка не отправлена.");
    assert.equal(await page.locator("[data-form-status]").getAttribute("role"), "status");
    assert.equal(await page.locator("#phone").inputValue(), "");
    assert.equal(await page.locator("#consent").isChecked(), false);
    assert.equal(page.url(), fixtureURL);
    assert.deepEqual(requests, [], "form interaction must not trigger any network request");
    assert.deepEqual(await page.evaluate(() => ({ local: Object.keys(localStorage), session: Object.keys(sessionStorage) })), { local: [], session: [] });
    await page.locator("#lead-dialog [data-close-dialog]").click();
    await waitClosed(page, "lead-dialog");
    assert.equal(await page.locator("[data-form-status]").textContent(), "");
  } finally { await context.close(); }
});

test("service search combines with category selection and handles an empty result", async () => {
  const { context, page } = await setup();
  try {
    assert.equal(await page.locator("[data-service-count]").textContent(), "3");
    await page.locator('[data-filter="insects"]').click();
    assert.equal(await page.locator("[data-service-card]:visible").count(), 2);
    assert.equal(await page.locator('[data-filter="insects"]').getAttribute("aria-pressed"), "true");
    await page.locator("[data-service-search]").fill("КРЫСЫ");
    assert.equal(await page.locator("[data-service-card]:visible").count(), 0);
    assert.equal(await page.locator("[data-service-empty]").isVisible(), true);
    await page.locator('[data-filter="all"]').click();
    assert.equal(await page.locator("[data-service-count]").textContent(), "1");
    assert.equal(await page.locator("[data-service-card]:visible h3").textContent(), "Крысы и мыши");
    assert.equal(await page.locator("[data-service-empty]").isVisible(), false);
  } finally { await context.close(); }
});

test("city filter is case-insensitive, accepts е/ё and shows a useful empty state", async () => {
  const { context, page } = await setup();
  try {
    await page.locator("#city-opener").click();
    assert.equal(await page.locator("[data-city-count]").textContent(), "3");
    await page.locator("[data-city-search]").fill("  ЩЕЛКОВО  ");
    assert.equal(await page.locator("[data-city-count]").textContent(), "1");
    assert.equal(await page.locator("[data-city-name]:visible").textContent(), "Щёлково");
    await page.locator("[data-city-search]").fill("Несуществующий город");
    assert.equal(await page.locator("[data-city-count]").textContent(), "0");
    assert.equal(await page.locator("[data-city-empty]").isVisible(), true);
  } finally { await context.close(); }
});

test("desktop disclosure closes on outside click, Escape and modal opening", async () => {
  const { context, page } = await setup();
  try {
    const summary = page.locator("details[data-mega] summary");
    await summary.click();
    assert.equal(await page.locator("details[data-mega]").evaluate((details) => details.open), true);
    await page.locator("h1").click();
    assert.equal(await page.locator("details[data-mega]").evaluate((details) => details.open), false);
    await summary.click();
    await page.keyboard.press("Escape");
    assert.equal(await page.locator("details[data-mega]").evaluate((details) => details.open), false);
    await summary.click();
    await page.locator("#lead-opener").click();
    assert.equal(await page.locator("details[data-mega]").evaluate((details) => details.open), false);
  } finally { await context.close(); }
});

test("live preview has readable main content and ordinary navigation without JavaScript", async () => {
  const context = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  try {
    const response = await page.goto(`${baseURL}/`);
    assert.ok(response?.ok(), "preview index must be served successfully");
    assert.ok((await page.locator("main").innerText()).trim().length > 100, "main content must exist in the HTML");
    assert.equal(await page.locator("main h1").isVisible(), true);
    assert.ok(await page.locator('a[href]:visible').count() >= 3, "ordinary links must remain usable without JavaScript");
    assert.equal(await page.locator("[data-demo-submit]:enabled").count(), 0, "demo submit buttons must stay disabled without JS");
  } finally { await context.close(); }
});
