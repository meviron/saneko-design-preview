import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE_PATH || "playwright");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const baseURL = (process.env.BASE_URL || "http://127.0.0.1:8920").replace(/\/$/, "");
assert.ok(["localhost", "127.0.0.1", "::1"].includes(new URL(baseURL).hostname), "Audit only the isolated local preview");
const outputRoot = process.env.QA_OUTPUT_DIR || path.join(root, "qa-results", "interactions");
await mkdir(outputRoot, { recursive: true });
const manifest = JSON.parse(await readFile(path.join(root, "source", "page-manifest.json"), "utf8"));
const representatives = new Map();
for (const [route, metadata] of Object.entries(manifest)) if (!representatives.has(metadata.kind)) representatives.set(metadata.kind, route);
const cases = Object.entries(manifest).flatMap(([route, metadata]) => [390, 1440].map(width => ({ route, kind: metadata.kind, width, textScale: 1 })));
for (const [kind, route] of representatives) for (const [width, textScale] of [[320, 1], [768, 1], [1024, 1], [320, 2]]) cases.push({ route, kind, width, textScale });
const focused = process.env.QA_AUDIT_ROUTES?.split(",").filter(Boolean);
const focusedWidths = process.env.QA_AUDIT_WIDTHS?.split(",").map(Number);
const queue = cases.filter(item => (!focused || focused.includes(item.route)) && (!focusedWidths || focusedWidths.includes(item.width)));
const report = { status: "RUNNING", startedAt: new Date().toISOString(), browser: "", plannedCases: queue.length, routeCount: Object.keys(manifest).length, pageTypes: representatives.size, cases: [], errors: [] };
const browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined });
report.browser = browser.version();

// Geometry failures are deterministic gates. Contrast and whitespace candidates
// remain review items: gradients, imagery and intentional local scrolling need eyes.
function measure() {
  const vw = document.documentElement.clientWidth;
  const round = value => Math.round(value * 10) / 10;
  const rectOf = node => { const r = node.getBoundingClientRect(); return { x: round(r.x), y: round(r.y + scrollY), width: round(r.width), height: round(r.height) }; };
  const label = node => (node.getAttribute("aria-label") || node.textContent || node.querySelector("img")?.alt || "").trim().replace(/\s+/g, " ").slice(0, 130);
  const identify = node => ({ tag: node.tagName.toLowerCase(), id: node.id, class: typeof node.className === "string" ? node.className : "", text: label(node), ...rectOf(node) });
  const visible = node => {
    if (node.closest(".sr-only, .skip-link") || !node.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
    const r = node.getBoundingClientRect();
    return r.width > 1 && r.height > 1;
  };
  const localScroller = node => {
    for (let a = node; a && a !== document.body; a = a.parentElement) if (["auto", "scroll"].includes(getComputedStyle(a).overflowX)) return a;
    return null;
  };
  const textNodes = [...document.querySelectorAll("body *")].filter(node => !node.closest("svg, script, style, noscript, option") && visible(node) && [...node.childNodes].some(child => child.nodeType === Node.TEXT_NODE && child.textContent.trim()));
  const content = [...document.querySelectorAll("header a, header button, main h1, main h2, main h3, main p, main li, main a, main button, main img, main input, main select, main textarea, .site-footer a, .site-footer p, .bottom-nav > *")].filter(visible);
  const outside = content.filter(node => { const r = node.getBoundingClientRect(); return !localScroller(node) && (r.left < -1 || r.right > vw + 1); }).map(identify);
  const clipped = [];
  for (const node of textNodes) {
    if (localScroller(node) || node.matches("input,select,textarea")) continue;
    const ranges = [];
    for (const child of node.childNodes) if (child.nodeType === Node.TEXT_NODE && child.textContent.trim()) { const range = document.createRange(); range.selectNodeContents(child); ranges.push(...range.getClientRects()); }
    let clipping = null;
    for (let a = node; a && a !== document.body; a = a.parentElement) {
      const style = getComputedStyle(a), r = a.getBoundingClientRect();
      if (style.webkitLineClamp !== "none" && style.webkitLineClamp !== "0") break;
      if (ranges.some(t => (["hidden", "clip"].includes(style.overflowX) && (t.left < r.left - 2 || t.right > r.right + 2)) || (["hidden", "clip"].includes(style.overflowY) && (t.top < r.top - 2 || t.bottom > r.bottom + 2)))) { clipping = a; break; }
    }
    if (clipping) clipped.push({ ...identify(node), clippedBy: `${clipping.tagName.toLowerCase()}.${clipping.className}` });
  }
  const controls = [...document.querySelectorAll("button, summary, input, select, textarea, a[href]")].filter(visible);
  const smallControls = [];
  const unnamed = [];
  for (const node of controls) {
    const accessibleName = node.getAttribute("aria-label") || node.getAttribute("aria-labelledby") || node.labels?.[0]?.textContent || label(node) || node.querySelector("img")?.alt || node.getAttribute("title");
    if (!accessibleName) unnamed.push(identify(node));
    if (vw > 430 || node.matches(":disabled")) continue;
    if (node.matches("a") && getComputedStyle(node).display === "inline" && node.closest("p, li") && !node.closest("nav")) continue; // Ordinary links inside prose.
    const target = node.matches('input[type="checkbox"],input[type="radio"]') && node.closest("label") || node;
    const r = target.getBoundingClientRect();
    if (r.width < 43.5 || r.height < 43.5) smallControls.push(identify(target));
  }
  const links = [...document.querySelectorAll("a[href]")].filter(visible);
  const badLinks = links.filter(node => !node.getAttribute("href").trim() || /^javascript:/i.test(node.getAttribute("href")) || node.getAttribute("href") === "#").map(identify);
  const images = [...document.images].filter(visible);
  const missingImages = images.filter(node => !node.complete || !node.naturalWidth).map(node => ({ ...identify(node), src: node.getAttribute("src") }));
  const missingAlt = images.filter(node => !node.hasAttribute("alt")).map(node => node.getAttribute("src"));
  const blocks = [...document.querySelectorAll("header.site-header, main > *, main section, main article, main aside, .site-footer, .bottom-nav")].filter(visible).map(node => ({ ...identify(node), heading: node.querySelector("h1,h2,h3")?.textContent.trim() || "", links: [...node.querySelectorAll("a[href]")].filter(visible).length, controls: [...node.querySelectorAll("button,input,select,textarea,summary")].filter(visible).length, images: [...node.querySelectorAll("img")].filter(visible).length }));
  const whitespace = [];
  for (const section of document.querySelectorAll("main > section")) {
    if (!visible(section)) continue;
    const bounds = section.getBoundingClientRect();
    const occupied = [...textNodes.filter(node => section.contains(node)), ...section.querySelectorAll('img,iframe,svg,video,canvas,[role="img"]')].filter(visible).map(n => n.getBoundingClientRect()).filter(r => r.height > 2).sort((a,b) => a.top - b.top);
    let end = bounds.top;
    for (const r of occupied) { if (r.top - end > 160) whitespace.push({ section: section.className, heading: section.querySelector("h1,h2")?.textContent.trim(), y: round(end + scrollY), gap: round(r.top - end) }); end = Math.max(end, r.bottom); }
    if (bounds.bottom - end > 160) whitespace.push({ section: section.className, heading: section.querySelector("h1,h2")?.textContent.trim(), y: round(end + scrollY), gap: round(bounds.bottom - end) });
  }
  const rgb = value => { const parts = value.match(/[\d.]+/g)?.map(Number); return parts?.length >= 3 ? [parts[0],parts[1],parts[2],parts[3] ?? 1] : null; };
  const composite = (fg,bg) => [0,1,2].map(i => fg[i]*fg[3]+bg[i]*(1-fg[3])).concat(1);
  const lum = color => color.slice(0,3).map(v => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055)/1.055)**2.4; }).reduce((n,v,i) => n + v * [0.2126,0.7152,0.0722][i], 0);
  const contrast = [], contrastSkipped = [];
  let contrastCheckedCount = 0, contrastExcludedCount = 0;
  for (const node of textNodes) {
    if (node.matches(":disabled") || node.closest(':disabled,[aria-hidden="true"]')) { contrastExcludedCount += 1; continue; }
    const colors = []; let uncertain = "";
    for (let a = node; a; a = a.parentElement) {
      const style = getComputedStyle(a);
      if (parseFloat(style.opacity) < 0.999 || style.filter !== "none" || style.mixBlendMode !== "normal") { uncertain = "opacity/filter/blend"; break; }
      if (style.backgroundImage !== "none") { uncertain = "image/gradient"; break; }
      const color = rgb(style.backgroundColor);
      if (color && color[3] > 0) colors.push(color);
      if (color?.[3] === 1) break;
    }
    if (uncertain) { contrastSkipped.push({ tag: node.tagName.toLowerCase(), class: node.className, reason: uncertain }); continue; }
    const style = getComputedStyle(node), fg = rgb(style.color);
    if (!fg) continue;
    const bg = colors.reverse().reduce((back,front) => composite(front,back), [255,255,255,1]);
    const actualFg = composite(fg,bg), l1 = lum(actualFg), l2 = lum(bg);
    const ratio = (Math.max(l1,l2)+0.05)/(Math.min(l1,l2)+0.05);
    contrastCheckedCount += 1;
    const size = parseFloat(style.fontSize), bold = parseFloat(style.fontWeight) >= 700;
    const required = size >= 24 || bold && size >= 18.666 ? 3 : 4.5;
    if (ratio + 0.02 < required) contrast.push({ ...identify(node), foreground: style.color, background: bg.slice(0,3).map(Math.round), ratio: round(ratio), required, fontSize: size, fontWeight: style.fontWeight });
  }
  return { viewport: vw, scrollWidth: document.documentElement.scrollWidth, pageHeight: document.documentElement.scrollHeight, bodyFont: parseFloat(getComputedStyle(document.body).fontSize), h1: [...document.querySelectorAll("main h1")].filter(visible).map(n => n.textContent.trim()), counts: { blocks: blocks.length, links: links.length, controls: controls.length, images: images.length, textNodes: textNodes.length }, outside, clipped, smallControls, unnamed, badLinks, missingImages, missingAlt, blocks, whitespace, contrast, contrastCheckedCount, contrastExcludedCount, contrastSkippedCount: contrastSkipped.length };
}

let index = 0;
async function worker() {
  const context = await browser.newContext({ locale: "ru-RU", colorScheme: "light", reducedMotion: "reduce", deviceScaleFactor: 1 });
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  let active;
  page.on("pageerror", error => { if (active) active.pageErrors.push(error.message); });
  try {
    while (index < queue.length) {
      const spec = queue[index++];
      active = { ...spec, pageErrors: [], failures: [] };
      const start = Date.now();
      try {
        await page.setViewportSize({ width: spec.width, height: spec.width <= 430 ? 844 : 1000 });
        const response = await page.goto(`${baseURL}${spec.route}`, { waitUntil: "load" });
        assert.ok(response?.ok(), `HTTP success required (${response?.status()})`);
        await page.evaluate(async () => { document.querySelectorAll("img[loading]").forEach(i => { i.loading = "eager"; }); await document.fonts.ready; await Promise.race([Promise.all([...document.images].map(i => i.decode().catch(() => null))), new Promise(r => setTimeout(r, 4000))]); });
        const baseFont = await page.evaluate(() => parseFloat(getComputedStyle(document.body).fontSize));
        if (spec.textScale === 2) await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        Object.assign(active, await page.evaluate(measure));
        if (active.scrollWidth > active.viewport + 1) active.failures.push("page horizontal overflow");
        if (active.h1.length !== 1) active.failures.push(`expected one visible main h1, got ${active.h1.length}`);
        for (const [key, description] of [["outside","content outside viewport"],["clipped","text clipped by container"],["smallControls","mobile target below 44px"],["unnamed","unnamed visible control"],["badLinks","empty/placeholder link"],["missingImages","unloaded visible image"],["missingAlt","image without alt"],["pageErrors","JavaScript error"]]) if (active[key].length) active.failures.push(`${description}: ${active[key].length}`);
        if (spec.textScale === 2 && active.bodyFont < baseFont * 1.99) active.failures.push("200% text did not double body font");
      } catch (error) { active.failures.push(error.stack || error.message); }
      active.status = active.failures.length ? "FAIL" : "PASS";
      active.elapsedMs = Date.now() - start;
      report.cases.push(active);
      if (active.status === "FAIL") console.log(JSON.stringify({ route: spec.route, width: spec.width, textScale: spec.textScale, failures: active.failures }));
      if (report.cases.length % 20 === 0 || report.cases.length === queue.length) { await writeFile(path.join(outputRoot,"sitewide-progress.json"), JSON.stringify({ completed: report.cases.length, planned: queue.length, failed: report.cases.filter(c => c.status === "FAIL").length, updatedAt: new Date().toISOString() })); console.log(JSON.stringify({ completed: report.cases.length, planned: queue.length })); }
    }
  } finally { await context.close(); }
}
try { await Promise.all([worker(), worker()]); }
catch (error) { report.errors.push(error.stack || error.message); }
finally { await browser.close(); }
report.completedAt = new Date().toISOString();
report.cases.sort((a,b) => a.route.localeCompare(b.route) || a.width - b.width || a.textScale - b.textScale);
report.status = report.errors.length || report.cases.some(item => item.status === "FAIL") || report.cases.length !== queue.length ? "FAIL" : "PASS";
report.summary = { passed: report.cases.filter(item => item.status === "PASS").length, failed: report.cases.filter(item => item.status === "FAIL").length, contrastChecked: report.cases.reduce((n,item) => n + (item.contrastCheckedCount || 0), 0), contrastCandidates: report.cases.reduce((n,item) => n + (item.contrast?.length || 0), 0), whitespaceCandidates: report.cases.reduce((n,item) => n + (item.whitespace?.length || 0), 0), blocksMeasured: report.cases.reduce((n,item) => n + (item.blocks?.length || 0), 0) };
await writeFile(path.join(outputRoot,"sitewide-ui-audit.json"), JSON.stringify(report,null,2));
await writeFile(path.join(outputRoot,"block-coverage.json"), JSON.stringify(report.cases.map(({route,kind,width,textScale,counts,blocks}) => ({route,kind,width,textScale,counts,blocks})),null,2));
console.log(JSON.stringify({ status: report.status, cases: report.cases.length, ...report.summary, report: path.join(outputRoot,"sitewide-ui-audit.json") }));
if (report.status !== "PASS") process.exitCode = 1;
