import assert from "node:assert/strict";
import { before, after, test } from "node:test";
import { createRequire } from "node:module";
import { mkdir } from "node:fs/promises";
import path from "node:path";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE_PATH || "playwright");
const baseURL = (process.env.BASE_URL || "http://127.0.0.1:8918").replace(/\/$/, "");
let browser;
before(async () => { browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined }); });
after(async () => { await browser?.close(); });

const pattern = String.raw`\+7 \([0-9]{3}\) [0-9]{3}-[0-9]{2}-[0-9]{2}`;
const fixture = `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Телефон</title><link rel="stylesheet" href="${baseURL}/assets/app.css"></head><body>
<button id="open-lead" data-open-dialog="lead-dialog">Рассчитать</button><input id="ordinary-tel" type="tel">
<button id="open-callback" data-open-dialog="lead-dialog" data-lead-intent="callback">Заказать звонок</button><button id="open-menu" data-open-dialog="nav-dialog">Меню</button>
<dialog id="nav-dialog"><h2 tabindex="-1" data-dialog-initial-focus>Меню</h2><button id="menu-lead" data-open-dialog="lead-dialog">Расчёт</button></dialog>
<dialog id="lead-dialog" aria-labelledby="lead-title"><div class="dialog-head"><h2 id="lead-title" tabindex="-1" data-lead-title data-dialog-initial-focus>Расчёт стоимости</h2><button data-close-dialog>Закрыть</button></div><div class="dialog-content">
<form data-demo-form method="dialog"><div class="field"><label for="lead-phone">Телефон</label><input id="lead-phone" data-phone-input type="tel" inputmode="tel" autocomplete="tel" required pattern="${pattern}" placeholder="+7 (___) ___-__-__"></div>
<div class="field"><label for="lead-description">Опишите ситуацию (необязательно)</label><textarea id="lead-description" rows="4"></textarea></div>
<button data-demo-submit disabled type="submit">Проверить форму</button><p data-form-status hidden></p></form></div></dialog>
<script src="${baseURL}/assets/app.js" defer></script></body></html>`;

async function setup(width = 390) {
  const context = await browser.newContext({ viewport: { width, height: 844 }, locale: "ru-RU" });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  const url = `${baseURL}/__phone-fixture.html`;
  await page.route(url, route => route.fulfill({ contentType: "text/html; charset=utf-8", body: fixture }));
  await page.goto(url);
  await page.waitForFunction(() => document.documentElement.dataset.interactionsReady === "true");
  await page.locator("#open-lead").click();
  const phone = page.locator("#lead-phone");
  await phone.focus();
  return { context, page, phone, url };
}

async function selection(phone, start, end = start) {
  await phone.evaluate((input, bounds) => input.setSelectionRange(...bounds), [start, end]);
}

async function paste(phone, text) {
  // Dispatch the same clipboard-data contract without touching the user's system clipboard.
  await phone.evaluate((input, value) => {
    const data = new DataTransfer();
    data.setData("text/plain", value);
    input.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: data }));
  }, text);
}

for (const width of [390, 1440]) {
  test(`phone begins with +7 (, formats national digits, and validates at ${width}px`, async () => {
    const { context, page, phone } = await setup(width);
    try {
      assert.equal(await phone.inputValue(), "+7 (");
      assert.equal(await phone.evaluate(input => input.selectionStart), 4);
      assert.equal(await phone.evaluate(input => input.validity.valid), false);
      await page.keyboard.type("912");
      assert.equal(await phone.inputValue(), "+7 (912) ");
      await page.keyboard.type("3456789");
      assert.equal(await phone.inputValue(), "+7 (912) 345-67-89");
      assert.equal(await phone.evaluate(input => input.validity.valid), true);
      assert.equal(await phone.evaluate(input => input.selectionStart), 18);
      await page.keyboard.type("0");
      assert.equal(await phone.inputValue(), "+7 (912) 345-67-89", "extra digits must not grow the number");
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1), true);
    } finally { await context.close(); }
  });
}

test("phone deletes digits across punctuation and keeps the prefix editable safely", async () => {
  const { context, page, phone } = await setup();
  try {
    await phone.fill("+7 (912) 345-67-89");
    await selection(phone, 13);
    await page.keyboard.press("Backspace");
    assert.equal(await phone.inputValue(), "+7 (912) 346-78-9");
    assert.equal(await phone.evaluate(input => input.selectionStart), 11);
    await phone.fill("+7 (912) 345-67-89");
    await selection(phone, 7);
    await page.keyboard.press("Delete");
    assert.equal(await phone.inputValue(), "+7 (912) 456-78-9");
    await selection(phone, 0, (await phone.inputValue()).length);
    await page.keyboard.press("Backspace");
    assert.equal(await phone.inputValue(), "+7 (");
    await selection(phone, 0);
    await page.keyboard.press("Backspace");
    assert.equal(await phone.inputValue(), "+7 (");
    await page.keyboard.type("9");
    assert.equal(await phone.inputValue(), "+7 (9", "typing at the prefix must insert a national digit");
  } finally { await context.close(); }
});

test("phone supports full and partial paste, middle replacement, and native autofill input", async () => {
  const { context, page, phone } = await setup();
  try {
    for (const raw of ["+7 (912) 345-67-89", "8 912 345 67 89", "9123456789"]) {
      await selection(phone, 4);
      await paste(phone, raw);
      assert.equal(await phone.inputValue(), "+7 (912) 345-67-89");
    }
    await selection(phone, 9, 12);
    await page.keyboard.type("000");
    assert.equal(await phone.inputValue(), "+7 (912) 000-67-89");
    await selection(phone, 13, 15);
    await paste(phone, "55");
    assert.equal(await phone.inputValue(), "+7 (912) 000-55-89");
    assert.equal(await phone.evaluate(input => input.selectionStart), 16);
    await phone.fill("+7 495 1234567");
    assert.equal(await phone.inputValue(), "+7 (495) 123-45-67", "autofill must accept a complete city number too");
    assert.equal(await phone.evaluate(input => input.validity.valid), true);
    await phone.fill("8123456789");
    assert.equal(await phone.inputValue(), "+7 (812) 345-67-89", "ten national digits beginning with 8 must not lose the first digit");
  } finally { await context.close(); }
});

test("partial phone blocks submission; successful demo and close clear it without requests", async () => {
  const { context, page, phone, url } = await setup();
  try {
    const requests = [];
    page.on("request", request => requests.push(request.url()));
    await page.keyboard.type("91234");
    await page.locator("[data-demo-submit]").click();
    assert.equal(await phone.evaluate(input => input.validity.valid), false);
    assert.equal(await page.locator("[data-form-status]").textContent(), "");
    await phone.fill("89123456789");
    await page.locator("[data-demo-submit]").click();
    assert.match(await page.locator("[data-form-status]").textContent(), /Заявка не отправлена/);
    assert.equal(await phone.inputValue(), "");
    await phone.focus();
    assert.equal(await phone.inputValue(), "+7 (");
    await page.keyboard.type("9123456789");
    await page.locator("[data-close-dialog]").click();
    await page.waitForFunction(() => !document.querySelector("#lead-dialog").open);
    await page.locator("#open-lead").click();
    assert.equal(await phone.inputValue(), "");
    await phone.focus();
    assert.equal(await phone.inputValue(), "+7 (");
    await page.locator("#lead-title").focus();
    assert.equal(await phone.inputValue(), "", "a prefix with no national digits must clear on blur");
    assert.equal(page.url(), url);
    assert.deepEqual(requests, []);
    assert.deepEqual(await page.evaluate(() => ({ local: Object.keys(localStorage), session: Object.keys(sessionStorage) })), { local: [], session: [] });
  } finally { await context.close(); }
});

test("phone mask is scoped to marked controls and exposes normal input events", async () => {
  const { context, page, phone } = await setup();
  try {
    await phone.evaluate(input => { input.dataset.events = "0"; input.addEventListener("input", () => { input.dataset.events = String(Number(input.dataset.events) + 1); }); });
    await page.keyboard.type("912");
    await page.keyboard.press("Backspace");
    assert.equal(await phone.getAttribute("data-events"), "4");
    await page.locator("[data-close-dialog]").click();
    const ordinary = page.locator("#ordinary-tel");
    await ordinary.fill("12345");
    assert.equal(await ordinary.inputValue(), "12345");
  } finally { await context.close(); }
});

test("shared lead dialog resets callback intent and optional description without requests or persistence", async () => {
  const { context, page, phone, url } = await setup();
  try {
    const title = page.locator("#lead-title");
    const description = page.locator("#lead-description");
    const historyBefore = await page.evaluate(() => history.length);
    const requests = [];
    page.on("request", request => requests.push(request.url()));
    assert.equal(await title.textContent(), "Расчёт стоимости");
    await page.locator("[data-close-dialog]").click();
    await page.waitForFunction(() => !document.querySelector("dialog[open]") && document.body.style.position !== "fixed");
    await page.locator("#open-callback").click();
    assert.equal(await title.textContent(), "Заказать звонок");
    assert.equal(await title.evaluate(node => node === document.activeElement), true, "Opening a callback must focus its heading without summoning the keyboard");
    await description.fill("На кухне заметили насекомых.\nУже убрали продукты.");
    await phone.fill("89123456789");
    await page.locator("[data-demo-submit]").click();
    assert.match(await page.locator("[data-form-status]").textContent(), /Заявка не отправлена/);
    assert.equal(await description.inputValue(), "", "The demo reset must clear the optional description");
    assert.equal(await phone.inputValue(), "");
    await description.fill("Описание перед закрытием");
    await page.locator("[data-close-dialog]").click();
    await page.waitForFunction(() => !document.querySelector("dialog[open]") && document.body.style.position !== "fixed");
    assert.equal(await description.inputValue(), "", "Closing the form must also clear the description");
    await page.locator("#open-lead").click();
    assert.equal(await title.textContent(), "Расчёт стоимости", "A calculation must not inherit the previous callback title");
    assert.equal(await description.inputValue(), "");
    await phone.fill("89123456789");
    assert.equal(await page.locator("#lead-dialog form").evaluate(form => form.checkValidity()), true, "The description must remain optional");
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector("dialog[open]") && document.body.style.position !== "fixed");
    await page.locator("#open-callback").click();
    assert.equal(await title.textContent(), "Заказать звонок");
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector("dialog[open]") && document.body.style.position !== "fixed");
    await page.locator("#open-menu").click();
    await page.locator("#menu-lead").click();
    assert.equal(await page.locator("dialog[open]").count(), 1);
    assert.equal(await title.textContent(), "Расчёт стоимости", "Menu-to-form replacement must reset callback intent too");
    assert.equal(await title.evaluate(node => node === document.activeElement), true);
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector("dialog[open]") && document.body.style.position !== "fixed");
    assert.equal(await page.locator("#open-menu").evaluate(node => node === document.activeElement), true);
    assert.equal(page.url(), url);
    assert.equal(await page.evaluate(() => history.length), historyBefore);
    assert.deepEqual(requests, []);
    assert.deepEqual(await page.evaluate(() => ({ local: Object.keys(localStorage), session: Object.keys(sessionStorage) })), { local: [], session: [] });
  } finally { await context.close(); }
});

test("generated shared form has an optional description and steady border focus at 390 and 1440px", async () => {
  for (const width of [390, 1440]) {
    const context = await browser.newContext({ viewport: { width, height: 844 }, locale: "ru-RU" });
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    try {
      await page.goto(`${baseURL}/faq/`);
      await page.waitForFunction(() => document.documentElement.dataset.interactionsReady === "true");
      await page.evaluate(() => document.fonts.ready);
      await page.locator(width < 1031 ? '.mobile-calc[data-open-dialog="lead-dialog"]' : '.site-header [data-open-dialog="lead-dialog"]:visible').click();
      const dialog = page.locator("#lead-dialog");
      const description = dialog.locator("#lead-description");
      assert.equal(await dialog.locator("textarea").count(), 1);
      assert.equal(await description.evaluate(node => node.required), false);
      assert.equal(await description.getAttribute("name"), null, "The preview must not serialize the description");
      assert.equal(await description.getAttribute("rows"), "4");
      assert.match(await description.getAttribute("placeholder"), /что|Что/);
      assert.equal(await dialog.locator("#lead-title[data-lead-title]").textContent(), "Расчёт стоимости");
      const phone = dialog.locator("#lead-phone");
      assert.equal(await phone.getAttribute("placeholder"), "+7 (___) ___-__-__");
      const before = await phone.evaluate(input => {
        const style = getComputedStyle(input), rect = input.getBoundingClientRect();
        return { borderColor: style.borderColor, width: rect.width, height: rect.height, left: rect.left };
      });
      await phone.focus();
      assert.equal(await phone.inputValue(), "+7 (");
      await page.keyboard.type("9123456789");
      const focused = await phone.evaluate(input => {
        const style = getComputedStyle(input), rect = input.getBoundingClientRect();
        return { borderColor: style.borderColor, borderWidth: parseFloat(style.borderWidth), outline: style.outlineStyle, shadow: style.boxShadow, width: rect.width, height: rect.height, left: rect.left, valid: input.validity.valid };
      });
      assert.equal(focused.outline, "none");
      assert.equal(focused.shadow, "none");
      assert.notEqual(focused.borderColor, before.borderColor);
      assert.ok(focused.borderWidth <= 2 && focused.height >= 52);
      assert.ok(["width", "height", "left"].every(key => Math.abs(focused[key] - before[key]) <= 0.1));
      assert.equal(focused.valid, true);
      assert.equal(await phone.inputValue(), "+7 (912) 345-67-89");
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1), true);
      assert.deepEqual(errors, []);
      if (width === 390) {
        const output = process.env.QA_OUTPUT_DIR || "tests/ui-evidence-polish";
        await mkdir(output, { recursive: true });
        await page.screenshot({ path: path.join(output, "form-phone-390.jpg"), type: "jpeg", quality: 85, animations: "disabled" });
      }
    } finally { await context.close(); }
  }
});
