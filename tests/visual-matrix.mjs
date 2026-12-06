import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE_PATH || "playwright");
const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const baseURL = (process.env.BASE_URL || "http://127.0.0.1:8916").replace(/\/$/, "");
assert.ok(["localhost", "127.0.0.1", "::1"].includes(new URL(baseURL).hostname), "QA may navigate only the isolated local preview");
const outputRoot = process.env.QA_OUTPUT_DIR || path.join(projectRoot, "qa-results");
await mkdir(outputRoot, { recursive: true });
const manifest = JSON.parse(await readFile(path.join(projectRoot, "source", "page-manifest.json"), "utf8"));
const representatives = new Map();
for (const [route, metadata] of Object.entries(manifest)) {
  if (!representatives.has(metadata.kind)) representatives.set(metadata.kind, route);
}
const widths = [320, 360, 390, 768, 1024, 1280, 1440];
const textScaleOnly = process.env.QA_FOCUSED_TEXT === "1";
const report = { status: "RUNNING", browser: "", startedAt: new Date().toISOString(), cases: [], textScale: [], interactions: [], screenshots: [], pageErrors: [], consoleErrors: [], failedRequests: [], errors: [] };
const browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined });
report.browser = browser.version();
const context = await browser.newContext({ locale: "ru-RU", colorScheme: "light", reducedMotion: "reduce", deviceScaleFactor: 1 });
const page = await context.newPage();
page.setDefaultTimeout(10000);
page.on("pageerror", (error) => report.pageErrors.push({ url: page.url(), message: error.message }));
page.on("console", (message) => {
  if (message.type() === "error") report.consoleErrors.push({ url: page.url(), message: message.text() });
});
page.on("requestfailed", (request) => report.failedRequests.push({ url: request.url(), error: request.failure()?.errorText }));

async function open(route, width) {
  await page.setViewportSize({ width, height: width <= 430 ? 844 : 1000 });
  const response = await page.goto(`${baseURL}${route}`, { waitUntil: "load" });
  assert.ok(response?.ok(), `HTTP success required: ${route}`);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForFunction(() => document.documentElement.dataset.interactionsReady === "true");
}

async function screenshot(name) {
  const file = `${name}.png`;
  await page.screenshot({ path: path.join(outputRoot, file), fullPage: false, animations: "disabled" });
  report.screenshots.push(file);
}

async function check(name, run) {
  try { await run(); report.interactions.push({ name, status: "PASS" }); }
  catch (error) {
    report.interactions.push({ name, status: "FAIL", message: error.message });
    report.errors.push(`${name}: ${error.message}`);
  }
}

try {
  if (!textScaleOnly) {
  for (const [kind, route] of [...representatives, ["Город: длинное название", "/sankt-peterburg/"]]) {
    for (const width of kind === "Город: длинное название" ? [320] : widths) {
      await open(route, width);
      const measurement = await page.evaluate(() => {
        const viewport = document.documentElement.clientWidth;
        const clipped = [];
        const isLocalScroller = (node) => {
          for (let ancestor = node.parentElement; ancestor && ancestor !== document.body; ancestor = ancestor.parentElement) {
            if (["auto", "scroll"].includes(getComputedStyle(ancestor).overflowX)) return true;
          }
          return false;
        };
        document.querySelectorAll("main h1, main h2, main h3, main p, main a, main button, main img, main input, main select, main textarea").forEach((node) => {
          const rect = node.getBoundingClientRect();
          if (!rect.width || !rect.height || isLocalScroller(node)) return;
          if (rect.left < -1 || rect.right > viewport + 1) clipped.push({ tag: node.tagName, class: node.className, text: node.textContent.trim().slice(0, 90), left: Math.round(rect.left), right: Math.round(rect.right) });
        });
        const smallControls = [];
        if (viewport <= 430) document.querySelectorAll("button, summary, input, select").forEach((node) => {
          const rect = node.getBoundingClientRect();
          if (!rect.width || !rect.height) return;
          if (rect.width < 43.5 || rect.height < 43.5) smallControls.push({ tag: node.tagName, text: (node.getAttribute("aria-label") || node.textContent).trim().slice(0, 80), width: Math.round(rect.width), height: Math.round(rect.height) });
        });
        return { viewport, scrollWidth: document.documentElement.scrollWidth, h1: document.querySelector("main h1")?.textContent.trim(), clipped: clipped.slice(0, 12), smallControls: smallControls.slice(0, 12), missingImages: [...document.images].filter((image) => image.loading !== "lazy" && (!image.complete || !image.naturalWidth)).map((image) => image.getAttribute("src")) };
      });
      const failures = [];
      if (!measurement.h1) failures.push("missing main heading");
      if (measurement.scrollWidth > measurement.viewport + 1) failures.push("page horizontal overflow");
      if (measurement.clipped.length) failures.push("content outside viewport");
      if (measurement.smallControls.length) failures.push("mobile control below 44 CSS px");
      report.cases.push({ kind, route, width, ...measurement, status: failures.length ? "FAIL" : "PASS", failures });
      if (failures.length) report.errors.push(`${route} at ${width}: ${failures.join(", ")}`);
    }
    console.log(JSON.stringify({ kind, route, completed: report.cases.length, failures: report.errors.length }));
  }

  for (const [name, route, width] of [
    ["home-390", "/", 390], ["home-1440", "/", 1440], ["home-1280", "/", 1280],
    ["service-390", representatives.get("Услуга"), 390],
    ["article-390", representatives.get("Статья"), 390], ["pricing-320", "/ceny/", 320], ["city-320", "/sankt-peterburg/", 320],
  ]) { await open(route, width); await screenshot(name); }
  await open(representatives.get("Статья"), 390);
  await page.locator(".article-body h2").first().scrollIntoViewIfNeeded();
  await screenshot("article-content-390");
  }

  for (const route of ["/", "/uslugi/", "/unichtozhenie-klopov/", "/blog/blohi-v-dome/"]) {
    await check(`200% root text scale: ${route}`, async () => {
      await open(route, 390);
      const baseFont = await page.evaluate(() => parseFloat(getComputedStyle(document.body).fontSize));
      await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const result = await page.evaluate(() => {
        const viewport = document.documentElement.clientWidth;
        const offenders = [];
        document.querySelectorAll("header a, header button, main h1, main h2, main h3, main p, main a, main button, .bottom-nav>*").forEach((node) => {
          const rect = node.getBoundingClientRect();
          if (!rect.width || !rect.height) return;
          let localScroll = false;
          for (let ancestor = node.parentElement; ancestor && ancestor !== document.body; ancestor = ancestor.parentElement) {
            if (["auto", "scroll"].includes(getComputedStyle(ancestor).overflowX)) { localScroll = true; break; }
          }
          if (!localScroll && (rect.left < -1 || rect.right > viewport + 1)) offenders.push({ tag: node.tagName, class: node.className, text: node.textContent.trim().slice(0, 90), left: Math.round(rect.left), right: Math.round(rect.right) });
        });
        const menu = document.querySelector('.mobile-menu[data-open-dialog="nav-dialog"]').getBoundingClientRect();
        return { viewport, scrollWidth: document.documentElement.scrollWidth, bodyFont: parseFloat(getComputedStyle(document.body).fontSize), offenders: offenders.slice(0, 16), menu: { left: menu.left, right: menu.right, top: menu.top, bottom: menu.bottom } };
      });
      report.textScale.push({ route, baseFont, ...result });
      if (route === "/") await screenshot("home-text-200-390");
      assert.ok(result.bodyFont >= baseFont * 1.99, "body text must actually double");
      assert.ok(result.scrollWidth <= result.viewport + 1 && !result.offenders.length, `overflow at 200%: ${JSON.stringify(result.offenders.slice(0, 5))}; scrollWidth=${result.scrollWidth}`);
      assert.ok(result.menu.left >= 0 && result.menu.right <= result.viewport + 1, "menu must remain inside viewport");
      await page.locator('.mobile-menu[data-open-dialog="nav-dialog"]').click();
      assert.equal(await page.locator("#nav-dialog").evaluate((dialog) => dialog.open), true);
      const modal = await page.locator("#nav-dialog").evaluate((dialog) => ({ width: dialog.clientWidth, scroll: dialog.scrollWidth }));
      assert.ok(modal.scroll <= modal.width + 1, "modal must not overflow horizontally at 200% text scale");
      await page.keyboard.press("Escape");
    });
  }

  if (!textScaleOnly) {
  await check("mobile menu keyboard, dialog replacement and demo form", async () => {
    await open("/", 390);
    const opener = page.locator('.mobile-menu[data-open-dialog="nav-dialog"]');
    await opener.click();
    assert.equal(await page.locator("#nav-dialog").evaluate((dialog) => dialog.open), true);
    for (let index = 0; index < 12; index += 1) {
      await page.keyboard.press("Tab");
      assert.equal(await page.evaluate(() => document.activeElement?.closest("dialog")?.id), "nav-dialog");
    }
    await screenshot("nav-390");
    await page.locator('#nav-dialog [data-open-dialog="lead-dialog"]').click();
    assert.equal(await page.locator("dialog[open]").count(), 1);
    await screenshot("lead-390");
    const forbiddenRequests = [];
    const watch = (request) => { if (request.method() !== "GET" || ["xhr", "fetch"].includes(request.resourceType())) forbiddenRequests.push(request.url()); };
    page.on("request", watch);
    await page.locator("#lead-city").fill("Тестовый город");
    await page.locator("#lead-phone").fill("+7 000 000-00-00");
    await page.locator("#lead-dialog [data-demo-submit]").click();
    assert.equal(await page.locator("#lead-dialog [data-form-status]").textContent(), "Это демонстрация. Заявка не отправлена.");
    assert.equal(await page.locator("#lead-phone").inputValue(), "");
    assert.deepEqual(forbiddenRequests, []);
    page.off("request", watch);
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => document.body.style.position !== "fixed");
    assert.equal(await opener.evaluate((button) => button === document.activeElement), true);
  });

  await check("real catalogue search and city filtering", async () => {
    await open("/uslugi/", 390);
    await page.locator("[data-service-search]").fill("таракан");
    assert.ok(await page.locator("[data-service-card]:visible").count() > 0);
    await page.locator("[data-service-search]").fill("Несуществующая услуга 78431");
    assert.equal(await page.locator("[data-service-card]:visible").count(), 0);
    assert.equal(await page.locator("[data-service-empty]").isVisible(), true);
    await open("/", 1440);
    await page.locator('.city-trigger[data-open-dialog="city-dialog"]').click();
    await page.locator("[data-city-search]").fill("КАЗАНЬ");
    assert.equal(await page.locator("[data-city-name]:visible").count(), 1);
    assert.equal(await page.locator("[data-city-count]").textContent(), "1");
    await page.keyboard.press("Escape");
  });

  await check("service selection and reduced motion", async () => {
    await open(representatives.get("Услуга"), 390);
    const trigger = page.locator("[data-lead-service]").first();
    const value = await trigger.getAttribute("data-lead-service");
    await trigger.click();
    const selected = await page.locator('#lead-dialog select[name="service"]').inputValue();
    assert.equal(selected, value);
    assert.equal(await page.evaluate(() => matchMedia("(prefers-reduced-motion: reduce)").matches), true);
    await page.keyboard.press("Escape");
  });
  }

  report.errors.push(...report.pageErrors.map((error) => `JavaScript: ${error.message}`));
  report.status = report.errors.length ? "FAIL" : "PASS";
} catch (error) {
  report.status = "FAIL";
  report.errors.push(error.stack || error.message);
} finally {
  report.completedAt = new Date().toISOString();
  await writeFile(path.join(outputRoot, "browser-matrix.json"), JSON.stringify(report, null, 2));
  await context.close();
  await browser.close();
}
console.log(JSON.stringify({ status: report.status, cases: report.cases.length, pageTypes: representatives.size, interactions: report.interactions, screenshotCount: report.screenshots.length, errors: report.errors, report: path.join(outputRoot, "browser-matrix.json") }));
if (report.status !== "PASS") process.exitCode = 1;
