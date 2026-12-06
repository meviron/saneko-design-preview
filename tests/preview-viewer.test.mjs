import assert from "node:assert/strict";
import { test } from "node:test";
import { createRequire } from "node:module";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE_PATH || "playwright");
const baseURL = (process.env.BASE_URL || "http://127.0.0.1:8916").replace(/\/$/, "");
const outputRoot = process.env.QA_OUTPUT_DIR || "tests/ui-evidence";

test("mobile preview switches frame size, page and same-origin open link without overflow", async () => {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "ru-RU", reducedMotion: "reduce" });
  const page = await context.newPage();
  const result = { status: "RUNNING", sizes: [], selectedPage: "", pageErrors: [], errors: [] };
  await mkdir(outputRoot, { recursive: true });
  page.on("pageerror", (error) => result.pageErrors.push(error.message));
  try {
    await page.goto(`${baseURL}/preview/`, { waitUntil: "load" });
    const iframe = page.locator("[data-preview-frame]");
    await iframe.scrollIntoViewIfNeeded();
    const frame = await (await iframe.elementHandle()).contentFrame();
    await frame.waitForURL(`${baseURL}/`);
    for (const width of [390, 768, 1440]) {
      await page.locator(`[data-preview-size="${width}"]`).click();
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const measurement = await iframe.evaluate((node) => ({
        cssWidth: parseFloat(node.style.width), innerWidth: node.contentWindow.innerWidth,
        visualWidth: node.getBoundingClientRect().width,
        outerWidth: document.documentElement.clientWidth, outerScrollWidth: document.documentElement.scrollWidth,
      }));
      result.sizes.push({ width, ...measurement });
      assert.equal(measurement.cssWidth, width);
      assert.equal(measurement.innerWidth, width);
      assert.ok(measurement.visualWidth <= measurement.outerWidth + 1);
      assert.ok(measurement.outerScrollWidth <= measurement.outerWidth + 1);
      assert.equal(await page.locator(`[data-preview-size="${width}"]`).getAttribute("aria-pressed"), "true");
    }
    await page.locator("[data-preview-select]").selectOption("../ceny/");
    await frame.waitForURL(`${baseURL}/ceny/`);
    const href = await page.locator("[data-preview-open]").evaluate((link) => link.href);
    assert.equal(href, `${baseURL}/ceny/`);
    assert.equal(new URL(frame.url()).origin, new URL(baseURL).origin);
    const popupPromise = context.waitForEvent("page");
    await page.locator("[data-preview-open]").click();
    const popup = await popupPromise;
    await popup.waitForURL(`${baseURL}/ceny/`);
    result.selectedPage = popup.url();
    await popup.close();
    await page.locator("[data-preview-select]").selectOption("../");
    await frame.waitForURL(`${baseURL}/`);
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    await page.screenshot({ path: path.join(outputRoot, "preview-desktop-on-phone.jpg"), type: "jpeg", quality: 82, animations: "disabled" });
    assert.deepEqual(result.pageErrors, []);
    result.status = "PASS";
  } catch (error) {
    result.status = "FAIL";
    result.errors.push(error.message);
    throw error;
  } finally {
    await writeFile(path.join(outputRoot, "preview-viewer.json"), JSON.stringify(result, null, 2));
    await context.close();
    await browser.close();
  }
});
