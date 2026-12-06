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

async function withPage(run) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "ru-RU", reducedMotion: "reduce" });
  const page = await context.newPage();
  const errors = [];
  page.setDefaultTimeout(10000);
  page.on("pageerror", error => errors.push(error.message));
  const open = async (route, width = 390) => {
    await page.setViewportSize({ width, height: width <= 430 ? 844 : 1000 });
    const response = await page.goto(`${baseURL}${route}`, { waitUntil: "load" });
    assert.ok(response?.ok(), `Expected successful preview route ${route}`);
    await page.waitForFunction(() => document.documentElement.dataset.interactionsReady === "true");
    await page.evaluate(() => document.fonts.ready);
  };
  try { await run(page, open); assert.deepEqual(errors, [], "No browser JavaScript errors"); }
  finally { await context.close(); }
}

test("skip link stays hidden until keyboard focus at 320px with 200% text", async () => {
  await withPage(async (page, open) => {
    await open("/", 320);
    await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const link = page.locator(".skip-link");
    assert.equal(await link.evaluate(node => node === document.activeElement), false);
    assert.ok(await link.evaluate(node => node.getBoundingClientRect().bottom <= 0), "The unfocused link must not cover the header at enlarged text size");
    await page.keyboard.press("Tab");
    assert.equal(await link.evaluate(node => node === document.activeElement), true);
    const bounds = await link.evaluate(node => { const r = node.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: innerWidth, height: innerHeight }; });
    assert.ok(bounds.left >= 0 && bounds.right <= bounds.width && bounds.top >= 0 && bounds.bottom <= bounds.height, "The focused skip action must be fully visible");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.activeElement?.id === "main");
  });
});

test("city directory and city dialog keep independent searches and counts", async () => {
  await withPage(async (page, open) => {
    await open("/goroda/");
    const main = page.locator("main");
    const dialog = page.locator("#city-dialog");
    assert.equal(await main.locator("[data-city-count]").innerText(), "6");
    assert.equal(await dialog.locator("[data-city-count]").textContent(), "6");
    await main.locator("[data-city-search]").fill("Казань");
    assert.equal(await main.locator("[data-city-count]").innerText(), "1");
    assert.equal(await main.locator("[data-city-name]:visible").count(), 1);
    assert.equal(await dialog.locator("[data-city-count]").textContent(), "6");
    await page.locator(".city-trigger").click();
    assert.equal(await dialog.locator("[data-city-name]:visible").count(), 6);
    await dialog.locator("[data-city-search]").fill("Москва");
    assert.equal(await dialog.locator("[data-city-count]").innerText(), "1");
    assert.equal(await main.locator("[data-city-count]").textContent(), "1");
    assert.equal(await main.locator("[data-city-search]").inputValue(), "Казань");
    await dialog.locator("[data-city-search]").fill("");
    assert.equal(await dialog.locator("[data-city-name]:visible").count(), 6);
    await page.keyboard.press("Escape");
    await main.locator("[data-city-search]").fill("");
    assert.equal(await main.locator("[data-city-count]").innerText(), "6");
    assert.equal(await main.locator("[data-city-name]:visible").count(), 6);
  });
});

test("detail pages identify their parent navigation in desktop and mobile menus", async () => {
  await withPage(async (page, open) => {
    const routes = [
      ["/unichtozhenie-klopov/", "Услуги", "summary"],
      ["/dezinsekciya/", "Услуги", "summary"],
      ["/biznesu/restorany-i-kafe/", "Для бизнеса", "link"],
      ["/blog/blohi-v-dome/", "Журнал", "link"],
      ["/posle-obrabotki/", "Инструкции", null],
    ];
    for (const [route, parent, desktopControl] of routes) {
      await open(route, 1440);
      if (desktopControl) {
        const control = desktopControl === "summary" ? page.locator(".desktop-nav summary") : page.locator(".desktop-nav").getByRole("link", { name: parent, exact: true });
        assert.equal(await control.getAttribute("aria-current"), "true", `${route}: current parent section`);
      }
      await page.setViewportSize({ width: 390, height: 844 });
      if (parent === "Услуги") assert.equal(await page.locator(".mobile-services").getAttribute("aria-current"), "true");
      if (parent === "Журнал") assert.equal(await page.locator(".mobile-journal").getAttribute("aria-current"), "true");
      await page.locator('.mobile-menu[data-open-dialog="nav-dialog"]').click();
      assert.equal(await page.locator("#nav-dialog .nav-links").getByRole("link", { name: parent, exact: true }).getAttribute("aria-current"), "true", `${route}: mobile parent section`);
      await page.keyboard.press("Escape");
    }
    await open("/uslugi/");
    assert.equal(await page.locator(".mobile-services").getAttribute("aria-current"), "page", "The exact current page retains page semantics");
    await open("/blog/");
    assert.equal(await page.locator(".mobile-journal").getAttribute("aria-current"), "page", "The journal tab identifies its index page");
  });
});

test("city form defaults are editable and restored by the demo reset", async () => {
  await withPage(async (page, open) => {
    for (const [route, city] of [["/moskva/", "Москва"], ["/sankt-peterburg/", "Санкт-Петербург"]]) {
      await open(route);
      await page.locator('[data-lead-intent="callback"]').click();
      assert.equal(await page.locator("#lead-title").textContent(), "Заказать звонок");
      assert.equal(await page.locator("#lead-city").inputValue(), city);
      await page.locator("#lead-city").fill("Тестовый город");
      await page.locator("#lead-phone").fill("+7 (900) 123-45-67");
      await page.locator("#lead-description").fill("В квартире появились насекомые. Уже провели уборку.");
      await page.locator("[data-demo-submit]").click();
      assert.equal(await page.locator("[data-form-status]").innerText(), "Это демонстрация. Заявка не отправлена.");
      assert.equal(await page.locator("#lead-city").inputValue(), city);
      assert.equal(await page.locator("#lead-phone").inputValue(), "");
      assert.equal(await page.locator("#lead-description").inputValue(), "");
      await page.keyboard.press("Escape");
      await page.locator(".mobile-calc").click();
      assert.equal(await page.locator("#lead-title").textContent(), "Расчёт стоимости");
      assert.equal(await page.locator("#lead-city").inputValue(), city);
      assert.equal(await page.locator("#lead-description").inputValue(), "");
      await page.keyboard.press("Escape");
    }
    await open("/");
    await page.locator('[data-lead-intent="callback"]').click();
    assert.equal(await page.locator("#lead-city").inputValue(), "", "An unselected city is not guessed on the home page");
  });
});

test("preview page selector follows navigation inside its desktop frame on a phone", async () => {
  await withPage(async (page, open) => {
    await open("/preview/");
    await page.locator('[data-preview-size="1440"]').click();
    const iframe = page.locator("[data-preview-frame]");
    await iframe.scrollIntoViewIfNeeded();
    const frame = await (await iframe.elementHandle()).contentFrame();
    await frame.waitForLoadState("load");
    await frame.locator('.desktop-nav > a[href$="ceny/"]').click();
    await frame.waitForURL(`${baseURL}/ceny/`);
    await page.waitForFunction(() => new URL(document.querySelector("[data-preview-select]").value, document.baseURI).pathname === "/ceny/");
    assert.equal(await page.locator("[data-preview-open]").evaluate(node => new URL(node.href).pathname), "/ceny/");
    await frame.locator(".brand").click();
    await frame.waitForURL(`${baseURL}/`);
    await page.waitForFunction(() => new URL(document.querySelector("[data-preview-select]").value, document.baseURI).pathname === "/");
    assert.equal(await page.locator("[data-preview-open]").evaluate(node => new URL(node.href).pathname), "/");
  });
});

test("guide pages retain ordered steps and preparation has working contents and FAQ", async () => {
  await withPage(async (page, open) => {
    for (const route of ["/posle-obrabotki/", "/bezopasnost/", "/holodnyj-tuman/", "/goryachij-tuman/", "/barernaya-obrabotka/"]) {
      await open(route);
      const stepCounts = await page.locator("main ol").evaluateAll(lists => lists.filter(list => !list.closest(".toc")).map(list => list.querySelectorAll(":scope > li").length));
      assert.ok(stepCounts.some(count => count >= 2), `${route}: the instruction sequence must remain an ordered list`);
    }
    await open("/podgotovka-k-obrabotke/");
    const toc = page.locator("main details.toc");
    assert.equal(await toc.count(), 1);
    const targets = await toc.locator('a[href^="#"]').evaluateAll(links => links.map(link => ({ href: link.hash, exists: !!document.getElementById(decodeURIComponent(link.hash.slice(1))) })));
    assert.ok(targets.length >= 2 && targets.every(target => target.exists), "Every contents entry must reach a real preparation section");
    await toc.locator("summary").click();
    assert.equal(await toc.evaluate(node => node.open), true);
    await toc.locator("a").nth(1).click();
    const targetBounds = await page.locator(targets[1].href).evaluate(node => ({ top: node.getBoundingClientRect().top, header: document.querySelector(".site-header").getBoundingClientRect().bottom }));
    assert.ok(targetBounds.top >= targetBounds.header - 1, "The target heading remains below the sticky header");
    const faq = page.locator("main .faq-list details");
    assert.ok(await faq.count() >= 2, "Preparation questions retain accessible disclosures");
    await faq.nth(1).locator("summary").click();
    assert.equal(await faq.nth(1).evaluate(node => node.open), true);
    assert.equal(await page.locator("main .faq-list details[open]").count(), 1);
  });
});
