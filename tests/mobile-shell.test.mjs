import assert from "node:assert/strict";
import { before, after, test } from "node:test";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE_PATH || "playwright");
const baseURL = (process.env.BASE_URL || "http://127.0.0.1:4173").replace(/\/$/, "");
assert.ok(["localhost", "127.0.0.1", "::1"].includes(new URL(baseURL).hostname), "Exercise only the isolated local preview");
let browser;

before(async () => {
  browser = await chromium.launch({
    headless: true,
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
  });
});
after(async () => { await browser?.close(); });

async function settle(page) {
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

// Model the read-only VisualViewport API rather than assigning its browser getters.
// Geometry changes are explicit; production CSS and app.js handle their consequences.
async function installViewportFixture(context) {
  await context.addInitScript(() => {
    const state = { height: innerHeight, width: innerWidth, offsetTop: 0, offsetLeft: 0, scale: 1 };
    class TestVisualViewport extends EventTarget {
      get height() { return state.height; }
      get width() { return state.width; }
      get offsetTop() { return state.offsetTop; }
      get offsetLeft() { return state.offsetLeft; }
      get pageTop() { return scrollY + state.offsetTop; }
      get pageLeft() { return scrollX + state.offsetLeft; }
      get scale() { return state.scale; }
    }
    const viewport = new TestVisualViewport();
    Object.defineProperty(window, "visualViewport", { configurable: true, get: () => viewport });
    window.setTestVisualViewport = (values, event = "resize") => {
      Object.assign(state, values);
      viewport.dispatchEvent(new Event(event));
    };
  });
}

const fixture = `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>СанЭко: mobile viewport contract</title><link rel="stylesheet" href="${baseURL}/assets/app.css">
<style>html{scroll-behavior:auto}.fixture-main{min-height:1800px}.fixture-gap{height:240px}</style></head><body>
<header class="site-header"><div class="container header-inner"><a href="/" class="brand">СанЭко</a><div class="header-right"><button id="fixture-menu" class="icon-button mobile-control mobile-menu" data-open-dialog="nav-dialog" aria-label="Открыть меню">Меню</button><button class="city-trigger" data-open-dialog="city-dialog"><span class="city-label">Ваш город</span></button><a class="icon-button mobile-control mobile-services" href="/uslugi/" aria-label="Услуги">Услуги</a><a class="icon-button mobile-control mobile-journal" href="/blog/" aria-label="Журнал">Журнал</a><button class="icon-button mobile-control mobile-calc" data-open-dialog="lead-dialog" aria-label="Рассчитать стоимость">Расчёт</button></div></div></header>
<main class="container fixture-main"><h1>Проверка мобильного экрана</h1><p>Страница остаётся на месте при работе с формой.</p></main>
<div class="bottom-nav" role="group" aria-label="Быстрые действия"><a class="bottom-primary" href="tel:+79319542689">Позвонить</a><button data-open-dialog="lead-dialog" data-lead-intent="callback">Заказать звонок</button></div>
<dialog id="nav-dialog" class="nav-dialog"><div class="dialog-head"><h2 tabindex="-1" data-dialog-initial-focus>Меню</h2><button class="icon-button" data-close-dialog aria-label="Закрыть меню">×</button></div><div class="dialog-content"><p>Разделы сайта</p><button class="button" data-open-dialog="lead-dialog">Рассчитать стоимость</button></div></dialog>
<dialog id="city-dialog"><div class="dialog-head"><h2 tabindex="-1" data-dialog-initial-focus>Город</h2><button class="icon-button" data-close-dialog aria-label="Закрыть города">×</button></div><div class="dialog-content"><label class="search-field"><span>Город</span><input data-city-search type="search"></label><a href="/moskva/" data-city-name="Москва">Москва</a><button class="button" data-open-dialog="lead-dialog">Другой город</button></div></dialog>
<dialog id="lead-dialog"><div class="dialog-head"><h2 tabindex="-1" data-lead-title data-dialog-initial-focus>Расчёт стоимости</h2><button class="icon-button" data-close-dialog aria-label="Закрыть форму">×</button></div><div class="dialog-content"><form id="fixture-lead" class="demo-form" data-demo-form method="dialog"><div class="field"><label for="fixture-city">Город</label><input id="fixture-city" required></div><div class="fixture-gap" aria-hidden="true"></div><div class="field"><label for="fixture-phone">Телефон</label><input id="fixture-phone" type="tel" required></div><div class="field"><label for="fixture-description">Опишите ситуацию (необязательно)</label><textarea id="fixture-description" rows="4"></textarea></div><p>Можно прокрутить форму до конца.</p><button type="submit" class="button button--primary" data-demo-submit disabled>Проверить форму</button><p data-form-status hidden></p></form></div></dialog>
<script src="${baseURL}/assets/app.js" defer></script></body></html>`;

async function setup({ viewport = { width: 390, height: 844 }, mockViewport = false, useFixture = false, route = "/" } = {}) {
  const context = await browser.newContext({ viewport, locale: "ru-RU", reducedMotion: "reduce" });
  if (mockViewport) await installViewportFixture(context);
  const page = await context.newPage();
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  const url = `${baseURL}${useFixture ? "/__mobile-shell.html" : route}`;
  if (useFixture) await page.route(url, route => route.fulfill({ contentType: "text/html; charset=utf-8", body: fixture }));
  const response = await page.goto(url, { waitUntil: "load" });
  assert.ok(response?.ok(), `Expected successful preview route ${url}`);
  await page.waitForFunction(() => document.documentElement.dataset.interactionsReady === "true");
  await page.evaluate(() => document.fonts.ready);
  await settle(page);
  return { context, page, errors };
}

async function waitClosed(page) {
  await page.waitForFunction(() => !document.querySelector("dialog[open]") && document.body.style.position !== "fixed");
  await settle(page);
}

async function sheetStyles(page, selector = "dialog[open]") {
  return page.locator(selector).evaluate(node => ({
    height: node.style.getPropertyValue("--sheet-viewport-height"),
    bottom: node.style.getPropertyValue("--sheet-viewport-bottom"),
  }));
}

async function measuredShell(page) {
  const ready = await page.waitForFunction(() => {
    const root = document.documentElement;
    const header = document.querySelector(".site-header").getBoundingClientRect();
    const dock = document.querySelector(".bottom-nav");
    const bounds = dock.getBoundingClientRect();
    const bottom = parseFloat(getComputedStyle(dock).bottom) || 0;
    const values = {
      header: header.height,
      dockSpace: bounds.height ? bounds.height + bottom + 12 : 0,
      headerVariable: parseFloat(root.style.getPropertyValue("--mobile-header-height")),
      dockVariable: parseFloat(root.style.getPropertyValue("--mobile-dock-space")),
    };
    return Number.isFinite(values.headerVariable) && Number.isFinite(values.dockVariable)
      && Math.abs(values.headerVariable - values.header) <= 1
      && Math.abs(values.dockVariable - values.dockSpace) <= 1 ? values : false;
  });
  try { return await ready.jsonValue(); }
  finally { await ready.dispose(); }
}

function accurateMeasurements(values) {
  assert.ok(Number.isFinite(values.headerVariable), "The measured header height must be available to CSS");
  assert.ok(Number.isFinite(values.dockVariable), "The measured dock obstruction must be available to CSS");
  assert.ok(Math.abs(values.headerVariable - values.header) <= 1, "Header spacing must follow its rendered height");
  assert.ok(Math.abs(values.dockVariable - values.dockSpace) <= 1, "Page spacing must include the rendered dock, its bottom offset, and the 12px gap");
}

test("mobile header menu → calculation → close restores the header opener and the reading position", async () => {
  const { context, page, errors } = await setup();
  try {
    const dock = page.locator(".bottom-nav");
    assert.equal(await dock.getAttribute("role"), "group");
    assert.deepEqual(await dock.locator(":scope > a, :scope > button").allTextContents().then(labels => labels.map(label => label.trim())), ["Позвонить", "Заказать звонок"]);
    assert.equal(await dock.locator("a").getAttribute("href"), "tel:+79319542689");
    assert.equal(await dock.locator(".bottom-primary").getAttribute("href"), "tel:+79319542689", "The highlighted action must be the immediate call");
    const headerControls = page.locator(".site-header .mobile-menu, .site-header .mobile-services, .site-header .city-trigger, .site-header .mobile-journal, .site-header .mobile-calc");
    assert.deepEqual(await headerControls.evaluateAll(nodes => nodes.map(node => node.getAttribute("aria-label") || node.textContent.trim())), ["Открыть меню", "Ваш город. Выбрать город", "Услуги", "Журнал", "Рассчитать стоимость"]);
    assert.equal(await page.locator(".site-header .city-label").textContent(), "Ваш город");
    assert.equal(await page.locator(".mobile-services").evaluate(node => new URL(node.href).pathname), "/uslugi/");
    assert.equal(await page.locator(".mobile-journal").evaluate(node => new URL(node.href).pathname), "/blog/");
    assert.equal(await page.locator(".mobile-back, .mobile-price").count(), 0);
    assert.equal(await page.locator(".header-menu").isVisible(), false);
    await page.evaluate(() => scrollTo({ top: 900, behavior: "instant" }));
    const before = await page.evaluate(() => ({ y: scrollY, history: history.length }));
    const opener = page.locator('.mobile-menu[data-open-dialog="nav-dialog"]');
    const menuBounds = await opener.boundingBox();
    const viewport = page.viewportSize();
    assert.ok(menuBounds && menuBounds.x >= 0 && menuBounds.y >= 0
      && menuBounds.x + menuBounds.width <= viewport.width && menuBounds.y + menuBounds.height <= viewport.height,
    "The sticky menu opener must remain fully visible while reading");
    // Click the visible control without locator.click() scrolling the sticky header first.
    await page.mouse.click(menuBounds.x + menuBounds.width / 2, menuBounds.y + menuBounds.height / 2);
    assert.equal(await page.locator("dialog[open]").count(), 1);
    const home = page.locator("#nav-dialog .nav-home");
    assert.equal(await home.isVisible(), true);
    assert.equal(await home.evaluate(node => new URL(node.href).pathname), "/");
    assert.equal(await page.evaluate(() => document.activeElement?.hasAttribute("data-dialog-initial-focus")), true, "Opening the menu must not focus a text field");
    await page.locator('#nav-dialog [data-open-dialog="lead-dialog"]').click();
    assert.equal(await page.locator("dialog[open]").count(), 1);
    assert.equal(await page.locator("#lead-title").textContent(), "Расчёт стоимости");
    await page.locator("#lead-city").fill("Тестовый город");
    await page.locator("#lead-phone").fill("+7 (900) 123-45-67");
    await page.locator("#lead-description").fill("Нужна обработка кухни, продукты уже убрали.");
    await page.locator("#lead-dialog [data-close-dialog]").click();
    await waitClosed(page);
    assert.equal(await opener.evaluate(node => node === document.activeElement), true);
    assert.equal(await page.locator("#lead-phone").inputValue(), "");
    assert.equal(await page.locator("#lead-city").inputValue(), "");
    assert.equal(await page.locator("#lead-description").inputValue(), "");
    const restoredY = await page.evaluate(() => scrollY);
    assert.ok(Math.abs(restoredY - before.y) <= 1, `Closing the form must preserve the reading position: before=${before.y}, after=${restoredY}`);
    assert.equal(await page.evaluate(() => history.length), before.history, "Dialog navigation must not add history entries");
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("city → other city → calculation restores the city trigger after native cancellation", async () => {
  const { context, page, errors } = await setup();
  try {
    const city = page.locator(".site-header .city-trigger");
    await city.click();
    assert.equal(await page.evaluate(() => document.activeElement?.hasAttribute("data-dialog-initial-focus")), true);
    await page.locator('#city-dialog [data-open-dialog="lead-dialog"]').click();
    assert.equal(await page.locator("dialog[open]").count(), 1);
    assert.equal(await page.locator("#lead-dialog").evaluate(node => node.open), true);
    assert.equal(await page.evaluate(() => document.activeElement?.hasAttribute("data-dialog-initial-focus")), true, "Replacing a dialog must not summon the keyboard");
    await page.keyboard.press("Escape");
    await waitClosed(page);
    assert.equal(await city.evaluate(node => node === document.activeElement), true);
    assert.deepEqual(await sheetStyles(page, "#city-dialog"), { height: "", bottom: "" });
    assert.deepEqual(await sheetStyles(page, "#lead-dialog"), { height: "", bottom: "" });
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("keyboard viewport keeps the focused field and close control visible using only the sheet scrollport", async () => {
  const { context, page, errors } = await setup({ mockViewport: true, useFixture: true });
  try {
    assert.equal(await page.evaluate(() => Reflect.set(visualViewport, "height", 123)), false, "The viewport fixture must expose read-only dimensions");
    await page.evaluate(() => scrollTo({ top: 650, behavior: "instant" }));
    const before = await page.evaluate(() => scrollY);
    await page.locator('[data-lead-intent="callback"]').click();
    const lockedTop = await page.evaluate(() => document.body.style.top);
    await page.locator("#fixture-phone").evaluate(node => node.focus({ preventScroll: true }));
    await page.evaluate(() => setTestVisualViewport({ height: 350, offsetTop: 24 }));
    await settle(page);
    assert.deepEqual(await sheetStyles(page), { height: "350px", bottom: "470px" });
    const geometry = await page.locator("#lead-dialog").evaluate(dialog => {
      const rect = node => { const r = node.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, height: r.height }; };
      const content = dialog.querySelector(".dialog-content");
      return {
        dialog: rect(dialog), content: rect(content), input: rect(document.activeElement),
        close: rect(dialog.querySelector("[data-close-dialog]")),
        contentScroll: content.scrollTop, contentScrollable: content.scrollHeight > content.clientHeight,
        dialogScroll: dialog.scrollTop, lockedTop: document.body.style.top,
      };
    });
    assert.ok(geometry.dialog.top >= 24 && geometry.dialog.bottom <= 375, "The sheet must fit above the simulated keyboard");
    assert.ok(geometry.input.top >= geometry.content.top - 1 && geometry.input.bottom <= geometry.content.bottom + 1, "The focused field must be visible within the content scrollport");
    assert.ok(geometry.close.top >= 24 && geometry.close.bottom <= 374, "The native sheet close action must remain visible");
    assert.ok(geometry.contentScrollable && geometry.contentScroll > 0);
    assert.equal(geometry.dialogScroll, 0, "The dialog itself must not become a second scrollport");
    assert.equal(geometry.lockedTop, lockedTop, "Adapting the keyboard must not move the locked document");
    await page.locator("#fixture-description").evaluate(node => node.focus({ preventScroll: true }));
    await settle(page);
    const descriptionBounds = await page.locator("#fixture-description").evaluate(node => {
      const field = node.getBoundingClientRect(), content = node.closest(".dialog-content").getBoundingClientRect();
      return { top: field.top, bottom: field.bottom, contentTop: content.top, contentBottom: content.bottom };
    });
    assert.ok(descriptionBounds.top >= descriptionBounds.contentTop - 1 && descriptionBounds.bottom <= descriptionBounds.contentBottom + 1, "The optional description must remain usable above the keyboard");
    await page.locator("#lead-dialog .dialog-content").evaluate(node => { node.scrollTop = node.scrollHeight; });
    const finalControl = await page.locator("#lead-dialog [data-demo-submit]").evaluate(node => {
      const r = node.getBoundingClientRect(), c = node.closest(".dialog-content").getBoundingClientRect();
      return { top: r.top, bottom: r.bottom, contentTop: c.top, contentBottom: c.bottom };
    });
    assert.ok(finalControl.top >= finalControl.contentTop - 1 && finalControl.bottom <= finalControl.contentBottom + 1, "The final form action must be reachable inside the same scrollport");
    await page.locator("#lead-dialog [data-close-dialog]").click();
    await waitClosed(page);
    assert.ok(Math.abs((await page.evaluate(() => scrollY)) - before) <= 1);
    assert.deepEqual(await sheetStyles(page, "#lead-dialog"), { height: "", bottom: "" });
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("viewport styles follow the active sheet and clear on pinch zoom, desktop, replacement, and close", async () => {
  const { context, page, errors } = await setup({ mockViewport: true, useFixture: true });
  try {
    await page.locator("#fixture-menu").click();
    await page.evaluate(() => setTestVisualViewport({ height: 360, offsetTop: 18 }, "scroll"));
    await settle(page);
    assert.deepEqual(await sheetStyles(page), { height: "360px", bottom: "466px" });
    await page.locator('#nav-dialog [data-open-dialog="lead-dialog"]').click();
    await settle(page);
    assert.deepEqual(await sheetStyles(page, "#nav-dialog"), { height: "", bottom: "" });
    assert.deepEqual(await sheetStyles(page), { height: "360px", bottom: "466px" });
    await page.evaluate(() => setTestVisualViewport({ scale: 2, height: 180 }));
    await settle(page);
    assert.deepEqual(await sheetStyles(page), { height: "", bottom: "" }, "Pinch zoom must retain the browser's own viewport behavior");
    assert.equal(await page.locator("#lead-dialog").evaluate(node => node.open), true);
    await page.evaluate(() => setTestVisualViewport({ scale: 1, height: 430, offsetTop: 15 }));
    await settle(page);
    assert.deepEqual(await sheetStyles(page), { height: "430px", bottom: "399px" });
    await page.setViewportSize({ width: 1024, height: 768 });
    await settle(page);
    assert.deepEqual(await sheetStyles(page), { height: "", bottom: "" });
    assert.deepEqual(await page.evaluate(() => ["--mobile-header-height", "--mobile-dock-space"].map(name => document.documentElement.style.getPropertyValue(name))), ["", ""]);
    await page.setViewportSize({ width: 667, height: 375 });
    await page.evaluate(() => {
      setTestVisualViewport({ height: 260, offsetTop: 0 });
      dispatchEvent(new Event("orientationchange"));
    });
    await settle(page);
    assert.deepEqual(await sheetStyles(page), { height: "260px", bottom: "115px" });
    const bounds = await page.locator("#lead-dialog").evaluate(node => { const r = node.getBoundingClientRect(); return { top: r.top, bottom: r.bottom }; });
    assert.ok(bounds.top >= 0 && bounds.bottom <= 261, "A short landscape sheet must stay above the keyboard");
    await page.setViewportSize({ width: 844, height: 390 });
    await page.evaluate(() => setTestVisualViewport({ height: 280, offsetTop: 0 }));
    await settle(page);
    assert.deepEqual(await sheetStyles(page), { height: "280px", bottom: "110px" });
    const wideLandscape = await page.locator("#lead-dialog").evaluate(node => {
      const sheet = node.getBoundingClientRect(), close = node.querySelector("[data-close-dialog]").getBoundingClientRect();
      return { top: sheet.top, bottom: sheet.bottom, closeTop: close.top, closeBottom: close.bottom };
    });
    assert.ok(wideLandscape.top >= 0 && wideLandscape.bottom <= 281 && wideLandscape.closeTop >= 0 && wideLandscape.closeBottom <= 280,
      "A wide phone in landscape must retain the mobile sheet and its reachable close action");
    await page.locator("#lead-dialog .dialog-content").evaluate(node => { node.scrollTop = node.scrollHeight; });
    assert.ok(await page.locator("#lead-dialog .dialog-content").evaluate(node => node.scrollTop > 0), "The test must close a scrolled form");
    await page.keyboard.press("Escape");
    await waitClosed(page);
    assert.deepEqual(await sheetStyles(page, "#lead-dialog"), { height: "", bottom: "" });
    await page.locator('[data-lead-intent="callback"]').click();
    await settle(page);
    assert.deepEqual(await sheetStyles(page), { height: "280px", bottom: "110px" }, "Reopening must use the current viewport without stale dimensions");
    assert.equal(await page.locator("#lead-dialog .dialog-content").evaluate(node => node.scrollTop), 0, "A reset form must reopen at the first field");
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("ResizeObserver updates header and dock spacing after their content changes without a window resize", async () => {
  const { context, page, errors } = await setup({ useFixture: true });
  try {
    const before = await measuredShell(page);
    accurateMeasurements(before);
    await page.locator(".header-inner").evaluate(node => { node.style.paddingBlock = "36px"; });
    await settle(page);
    const headerChanged = await measuredShell(page);
    accurateMeasurements(headerChanged);
    assert.ok(headerChanged.header > before.header + 20, "The test must change the rendered header");
    await page.locator(".bottom-nav").evaluate(node => { node.style.paddingBlock = "24px"; });
    await settle(page);
    const dockChanged = await measuredShell(page);
    accurateMeasurements(dockChanged);
    assert.ok(dockChanged.dockSpace > before.dockSpace + 20, "The observer must detect dock padding even when its content box does not change");
    await page.locator(".bottom-nav").evaluate(node => { node.style.display = "none"; });
    await settle(page);
    assert.equal((await measuredShell(page)).dockVariable, 0, "A hidden preview dock must reserve no space");
    await page.setViewportSize({ width: 1440, height: 900 });
    await settle(page);
    assert.deepEqual(await page.evaluate(() => ["--mobile-header-height", "--mobile-dock-space"].map(name => document.documentElement.style.getPropertyValue(name))), ["", ""]);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("320px and 200% text keep five header actions, two contact actions, and the final page content reachable", async () => {
  const { context, page, errors } = await setup({ viewport: { width: 320, height: 844 } });
  try {
    for (const route of ["/", "/sankt-peterburg/"]) {
      if (new URL(page.url()).pathname !== route) {
        const response = await page.goto(`${baseURL}${route}`, { waitUntil: "load" });
        assert.ok(response?.ok());
        await page.waitForFunction(() => document.documentElement.dataset.interactionsReady === "true");
        await page.evaluate(() => document.fonts.ready);
      }
      await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
      accurateMeasurements(await measuredShell(page));
      const header = await page.locator(".site-header").evaluate(node => {
        const r = node.getBoundingClientRect();
        return { top: r.top, bottom: r.bottom, height: r.height, viewportHeight: innerHeight,
          controls: [...node.querySelectorAll(".mobile-menu, .mobile-services, .city-trigger, .mobile-journal, .mobile-calc")].map(control => {
            const c = control.getBoundingClientRect();
            return { width: c.width, height: c.height, top: c.top, bottom: c.bottom, left: c.left, right: c.right };
          }) };
      });
      assert.equal(header.controls.length, 5);
      assert.ok(header.controls.every(r => r.width >= 48 && r.height >= 48 && r.left >= 0 && r.right <= 320
        && r.top >= header.top && r.bottom <= header.bottom), `${route}: all five header actions must remain complete 48px touch targets`);
      assert.ok(header.height < header.viewportHeight / 3, `${route}: the header must reflow without taking most of the reading area`);
      const dockControls = await page.locator(".bottom-nav > a, .bottom-nav > button").evaluateAll(nodes => nodes.map(node => {
        const r = node.getBoundingClientRect();
        const label = node.querySelector("span");
        const labelRect = label.getBoundingClientRect();
        return { width: r.width, height: r.height, left: r.left, right: r.right,
          labelFits: labelRect.left >= r.left && labelRect.right <= r.right && labelRect.top >= r.top && labelRect.bottom <= r.bottom
            && label.scrollWidth <= label.clientWidth + 1 };
      }));
      assert.equal(dockControls.length, 2);
      assert.ok(dockControls.every(r => r.width >= 48 && r.height >= 48 && r.left >= 0 && r.right <= 320), "Every dock action must retain a visible 48px touch target");
      assert.ok(dockControls.every(r => r.labelFits), "Contact labels must remain fully readable inside their actions at 200% text");
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1), true);
      await page.evaluate(() => scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" }));
      await settle(page);
      const end = await page.evaluate(() => {
        const footer = document.querySelector(".footer-bottom");
        const last = footer.lastElementChild.getBoundingClientRect();
        const dock = document.querySelector(".bottom-nav").getBoundingClientRect();
        return { bottom: last.bottom, dockTop: dock.top };
      });
      assert.ok(end.bottom <= end.dockTop - 11, "The last page content must clear the measured dock and its gap");
    }
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("short landscape article anchors stay below the measured sticky header", async () => {
  const { context, page, errors } = await setup({ viewport: { width: 667, height: 375 }, route: "/blog/kak-izbavitsya-ot-domashnih-klopov/" });
  try {
    accurateMeasurements(await measuredShell(page));
    const toc = page.locator("main details.toc");
    await toc.locator("summary").click();
    await toc.locator('a[href="#podgotovka"]').click();
    await page.waitForURL(/#podgotovka$/);
    await settle(page);
    const anchor = await page.locator("#podgotovka").evaluate(node => ({
      top: node.getBoundingClientRect().top,
      headerBottom: document.querySelector(".site-header").getBoundingClientRect().bottom,
      viewportHeight: innerHeight,
    }));
    assert.ok(anchor.top >= anchor.headerBottom - 1, "A short-screen anchor must not disappear behind the sticky header");
    assert.ok(anchor.top < anchor.viewportHeight - 48, "The destination heading must remain in the reading viewport");
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});
