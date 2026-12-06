import assert from "node:assert/strict";
import { before, after, test } from "node:test";
import { createRequire } from "node:module";
import { mkdir } from "node:fs/promises";
import path from "node:path";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE_PATH || "playwright");
const baseURL = (process.env.BASE_URL || "http://127.0.0.1:4173").replace(/\/$/, "");
assert.ok(["localhost", "127.0.0.1", "::1"].includes(new URL(baseURL).hostname), "Exercise only the isolated local preview");
const storageKey = "saneko.preview.city.v1";
const cities = { moskva: "Москва", "sankt-peterburg": "Санкт-Петербург", kazan: "Казань" };
let browser;
before(async () => { browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined }); });
after(async () => { await browser?.close(); });

async function ready(page) {
  await page.waitForFunction(() => document.documentElement.dataset.interactionsReady === "true");
  await page.evaluate(() => document.fonts.ready);
}

async function open(page, route) {
  const response = await page.goto(`${baseURL}${route}`, { waitUntil: "load" });
  assert.ok(response?.ok(), `Expected successful preview route ${route}`);
  await ready(page);
}

async function withPage(run, { width = 390, init } = {}) {
  const context = await browser.newContext({ viewport: { width, height: 900 }, locale: "ru-RU", reducedMotion: "reduce" });
  if (init) await context.addInitScript(init);
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  try { await run(page, context); assert.deepEqual(errors, [], "No browser JavaScript errors"); }
  finally { await context.close(); }
}

async function choose(page, slug, { directory = false, keyboard = false } = {}) {
  if (!directory) await page.locator(".city-trigger").click();
  const scope = page.locator(directory ? "main .city-directory" : "#city-dialog");
  const link = scope.locator(`[data-city-name="${cities[slug]}"]`);
  if (keyboard) { await link.focus(); await page.keyboard.press("Enter"); }
  else await link.click();
  await page.waitForURL(`${baseURL}/${slug}/`);
  await ready(page);
}

async function assertCity(page, name, { selected = true } = {}) {
  assert.equal((await page.locator(".city-label").textContent()).trim(), name || "Ваш город");
  const input = page.locator("#lead-city");
  assert.equal(await input.inputValue(), name);
  assert.equal(await input.evaluate(node => node.defaultValue), name, "Form resets must restore the effective city");
  if (selected) {
    const trigger = page.locator(".city-trigger");
    assert.ok((await trigger.getAttribute("aria-label"))?.includes(name), "The accessible name must announce the full current city");
    assert.ok((await trigger.getAttribute("title"))?.includes(name), "The city tooltip must announce the full current city");
  }
}

async function assertOnlyCityStored(page, slug) {
  assert.deepEqual(await page.evaluate(() => ({
    local: Object.fromEntries(Object.entries(localStorage)),
    session: Object.fromEntries(Object.entries(sessionStorage)),
    cookie: document.cookie,
  })), { local: {}, session: { [storageKey]: slug }, cookie: "" }, "Only the selected city slug belongs in sessionStorage");
}

async function closeDialog(page) {
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.querySelector("dialog[open]") && document.body.style.position !== "fixed");
}

test("an unselected session retains route defaults without silently remembering a direct city visit", async () => {
  await withPage(async page => {
    await open(page, "/");
    await assertCity(page, "", { selected: false });
    await open(page, "/moskva/");
    await assertCity(page, "Москва", { selected: false });
    assert.equal(await page.evaluate(key => sessionStorage.getItem(key), storageKey), null);
    await open(page, "/faq/");
    await assertCity(page, "", { selected: false });
    await open(page, "/sankt-peterburg/");
    await assertCity(page, "Санкт-Петербург", { selected: false });
    assert.deepEqual(await page.evaluate(() => [Object.keys(sessionStorage), Object.keys(localStorage), document.cookie]), [[], [], ""]);
  });
});

test("a keyboard city choice survives real links, route changes and reload in the same session", async () => {
  await withPage(async (page, context) => {
    await open(page, "/");
    await choose(page, "sankt-peterburg", { keyboard: true });
    await assertOnlyCityStored(page, "sankt-peterburg");
    await assertCity(page, "Санкт-Петербург");
    await page.locator(".brand").click();
    await page.waitForURL(`${baseURL}/`);
    await ready(page);
    await assertCity(page, "Санкт-Петербург");
    await page.locator('.desktop-nav > a[href$="ceny/"]').click();
    await page.waitForURL(`${baseURL}/ceny/`);
    await ready(page);
    await assertCity(page, "Санкт-Петербург");
    await open(page, "/blog/blohi-v-dome/");
    await assertCity(page, "Санкт-Петербург");
    await page.reload();
    await ready(page);
    await assertCity(page, "Санкт-Петербург");
    await assertOnlyCityStored(page, "sankt-peterburg");
    const independentPage = await context.newPage();
    await open(independentPage, "/faq/");
    await assertCity(independentPage, "", { selected: false });
    assert.equal(await independentPage.evaluate(key => sessionStorage.getItem(key), storageKey), null, "A new unrelated tab starts without an explicit city choice");
    await independentPage.close();
  }, { width: 1440 });
});

test("home and directory choices replace the previous city and win over another city route", async () => {
  await withPage(async page => {
    await open(page, "/");
    await page.locator('.city-grid a[href$="moskva/"]').click();
    await page.waitForURL(`${baseURL}/moskva/`);
    await ready(page);
    await assertOnlyCityStored(page, "moskva");
    await open(page, "/goroda/");
    await choose(page, "kazan", { directory: true });
    await assertOnlyCityStored(page, "kazan");
    await assertCity(page, "Казань");
    await open(page, "/sankt-peterburg/");
    await assertCity(page, "Казань");
    await open(page, "/faq/");
    await assertCity(page, "Казань");
    await choose(page, "moskva");
    await assertOnlyCityStored(page, "moskva");
    await open(page, "/faq/");
    await assertCity(page, "Москва");
  });
});

test("editing a form city stays local; reset, close and demo submit restore the preference without sending details", async () => {
  await withPage(async page => {
    await open(page, "/");
    await choose(page, "kazan");
    await open(page, "/faq/");
    const requests = [];
    page.on("request", request => requests.push({ url: request.url(), method: request.method() }));
    const url = page.url();
    const historyLength = await page.evaluate(() => history.length);
    const city = page.locator("#lead-city"), phone = page.locator("#lead-phone"), description = page.locator("#lead-description");
    await page.locator('[data-lead-intent="callback"]').click();
    await assertCity(page, "Казань");
    await city.fill("Тестовый населённый пункт");
    assert.equal(await city.inputValue(), "Тестовый населённый пункт", "The effective city must remain editable");
    assert.equal(await city.evaluate(node => node.defaultValue), "Казань");
    await assertOnlyCityStored(page, "kazan");
    await city.evaluate(node => node.form.reset());
    await assertCity(page, "Казань");
    await city.fill("Другой город");
    await phone.fill("89001234567");
    await description.fill("Тестовое описание для проверки сброса формы.");
    await page.locator("[data-demo-submit]").click();
    assert.equal(await page.locator("[data-form-status]").innerText(), "Это демонстрация. Заявка не отправлена.");
    await assertCity(page, "Казань");
    assert.equal(await phone.inputValue(), "");
    assert.equal(await description.inputValue(), "");
    await city.fill("Город перед закрытием");
    await phone.fill("89001234567");
    await description.fill("Данные перед закрытием");
    await closeDialog(page);
    await page.locator(".mobile-calc").click();
    await assertCity(page, "Казань");
    assert.equal(await phone.inputValue(), "");
    assert.equal(await description.inputValue(), "");
    await closeDialog(page);
    assert.equal(page.url(), url);
    assert.equal(await page.evaluate(() => history.length), historyLength);
    await assertOnlyCityStored(page, "kazan");
    assert.deepEqual(requests, [], "The preview must not send the form or request a city service");
  });
});

test("unknown and malformed stored values never become displayed cities and can be replaced normally", async () => {
  await withPage(async page => {
    await open(page, "/faq/");
    for (const value of ["unknown-city", "__proto__", '{"slug":"moskva"}', "{broken", '<img src=x onerror="window.invalidCity=true">']) {
      await page.evaluate(({ key, value }) => sessionStorage.setItem(key, value), { key: storageKey, value });
      await open(page, "/faq/");
      await assertCity(page, "", { selected: false });
      assert.equal(await page.evaluate(() => window.invalidCity), undefined);
      await open(page, "/sankt-peterburg/");
      await assertCity(page, "Санкт-Петербург", { selected: false });
    }
    await choose(page, "moskva");
    await assertOnlyCityStored(page, "moskva");
    await open(page, "/faq/");
    await assertCity(page, "Москва");
  });
});

test("blocked storage access and writes do not break selection, navigation or the form", async () => {
  for (const mode of ["read", "write"]) {
    await withPage(async page => {
      await open(page, "/faq/");
      await assertCity(page, "", { selected: false });
      await choose(page, "moskva");
      await assertCity(page, "Москва", { selected: false });
      await page.locator('[data-lead-intent="callback"]').click();
      await page.locator("#lead-phone").fill("89001234567");
      await page.locator("[data-demo-submit]").click();
      assert.match(await page.locator("[data-form-status]").innerText(), /Заявка не отправлена/);
      await closeDialog(page);
      await open(page, "/faq/");
      await assertCity(page, "", { selected: false });
      assert.deepEqual(await page.evaluate(() => [Object.keys(localStorage), document.cookie]), [[], ""]);
    }, { init: mode === "read" ? () => {
      Object.defineProperty(window, "sessionStorage", { configurable: true, get() { throw new DOMException("Storage access blocked", "SecurityError"); } });
    } : () => {
      const original = Storage.prototype.setItem;
      Storage.prototype.setItem = function(...args) {
        if (this === sessionStorage) throw new DOMException("Storage quota blocked", "QuotaExceededError");
        return original.apply(this, args);
      };
    } });
  }
});

test("history traversal and a persisted pageshow refresh stale city labels and form defaults", async () => {
  await withPage(async page => {
    await open(page, "/");
    await choose(page, "moskva");
    await open(page, "/faq/");
    await choose(page, "sankt-peterburg");
    await page.goBack();
    await ready(page);
    await assertCity(page, "Санкт-Петербург");
    await page.goForward();
    await ready(page);
    await assertCity(page, "Санкт-Петербург");
    // Chromium automation can disable BFCache. Exercise its persisted pageshow
    // contract deterministically as well as native Back/Forward navigation.
    await page.evaluate(key => {
      sessionStorage.setItem(key, "kazan");
      document.querySelector("#lead-city").value = "Stale restored form";
      window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    }, storageKey);
    await assertCity(page, "Казань");
    await assertOnlyCityStored(page, "kazan");
  });
});

test("modified, middle, new-tab and cancelled city clicks do not change the current tab preference", async () => {
  await withPage(async page => {
    await open(page, "/");
    await choose(page, "moskva");
    await open(page, "/goroda/");
    const link = page.locator('main [data-city-name="Казань"]');
    const url = page.url();
    for (const options of [{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { altKey: true }, { button: 1 }]) {
      await link.evaluate((node, options) => {
        // Cancel only the browser's default navigation, after document handlers.
        const type = options.button === 1 ? "auxclick" : "click";
        window.addEventListener(type, event => event.preventDefault(), { once: true });
        node.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, ...options }));
      }, options);
      await assertOnlyCityStored(page, "moskva");
      await assertCity(page, "Москва");
    }
    await link.evaluate(node => {
      node.target = "_blank";
      window.addEventListener("click", event => event.preventDefault(), { once: true });
      node.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      node.removeAttribute("target");
    });
    await assertOnlyCityStored(page, "moskva");
    await link.evaluate(node => {
      node.addEventListener("click", event => event.preventDefault(), { once: true });
      node.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });
    await assertOnlyCityStored(page, "moskva");
    assert.equal(page.url(), url);
  });
});

test("the selected long city stays accessible without overflow at 320px and on desktop", async () => {
  await withPage(async page => {
    await open(page, "/");
    await choose(page, "sankt-peterburg");
    await open(page, "/faq/");
    const output = process.env.QA_OUTPUT_DIR || "tests/ui-evidence-city";
    await mkdir(output, { recursive: true });
    for (const width of [320, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      await assertCity(page, "Санкт-Петербург");
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1), true);
      if (width === 320) {
        const controls = await page.locator(".site-header .mobile-menu, .site-header .mobile-services, .site-header .city-trigger, .site-header .mobile-journal, .site-header .mobile-calc").evaluateAll(nodes => nodes.map(node => {
          const r = node.getBoundingClientRect();
          return { width: r.width, height: r.height, left: r.left, right: r.right };
        }));
        assert.equal(controls.length, 5);
        assert.ok(controls.every(r => r.width >= 48 && r.height >= 48 && r.left >= 0 && r.right <= 320), "The selected city must preserve all five complete 48px header targets");
      }
      await page.screenshot({ path: path.join(output, `city-selected-${width}.jpg`), type: "jpeg", quality: 85, animations: "disabled" });
    }
  }, { width: 320 });
});

test("a city chosen in the preview iframe synchronizes the parent header and form", async () => {
  await withPage(async page => {
    await open(page, "/preview/");
    await page.locator('[data-preview-size="1440"]').click();
    const iframe = page.locator("[data-preview-frame]");
    await iframe.scrollIntoViewIfNeeded();
    const frame = await (await iframe.elementHandle()).contentFrame();
    assert.ok(frame, "The preview must have a live same-origin frame");
    await frame.waitForLoadState("load");
    await ready(frame);
    await assertCity(page, "", { selected: false });
    await choose(frame, "kazan");
    await page.waitForFunction(() => document.querySelector(".city-label").textContent.trim() === "Казань");
    await assertCity(frame, "Казань");
    await assertCity(page, "Казань");
    assert.equal(page.url(), `${baseURL}/preview/`, "Only the frame navigates after its explicit city choice");
    await assertOnlyCityStored(frame, "kazan");
    await assertOnlyCityStored(page, "kazan");
  });
});
