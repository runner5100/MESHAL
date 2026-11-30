#!/usr/bin/env node
// Visual audit for luxury-web-design: screenshots + automated checks per page, viewport, direction and motion setting.
// Uses the project's own `playwright` package (it installs nothing). See references/visual-qa.md.
//   node visual-audit.mjs --url http://localhost:3000 [--pages /,/pricing] [--rtl-url http://localhost:3000/ar]
//                         [--viewports 390x844,768x1024,1440x900] [--out .visual-audit] [--no-full-page]
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, all) => {
  if (a.startsWith("--")) acc.push([a.slice(2), all[i + 1] && !all[i + 1].startsWith("--") ? all[i + 1] : true]);
  return acc;
}, []));
if (!args.url) { console.error("usage: visual-audit.mjs --url <base url> [--pages /,/about] [--rtl-url <url>] [--viewports WxH,...] [--out dir]"); process.exit(2); }

let chromium;
try {
  ({ chromium } = createRequire(path.join(process.cwd(), "noop.js"))("playwright"));
} catch {
  console.error("playwright is not installed in this project. With the owner's agreement: npm i -D --save-exact playwright@1.64.1, then: npx --no-install playwright install chromium");
  process.exit(2);
}

const pages = String(args.pages || "/").split(",").map((p) => p.trim()).filter(Boolean);
const viewports = String(args.viewports || "390x844,768x1024,1440x900").split(",").map((v) => {
  const [width, height] = v.split("x").map(Number);
  return { width, height, touch: width < 1024 };
});
const out = path.resolve(String(args.out || ".visual-audit"));
fs.mkdirSync(out, { recursive: true });
const variants = [{ dir: "ltr", base: String(args.url) }];
if (args["rtl-url"]) variants.push({ dir: "rtl", base: String(args["rtl-url"]) });
const PLACEHOLDER = /lorem ipsum|dolor sit amet|\bplaceholder\b|your (text|title|company) here|example\.com|picsum\.photos|placehold\.(co|it)|via\.placeholder|dummyimage/i;

// Collected in the page: layout shifts and LCP (lab values for this load).
const vitals = () => {
  window.__cls = 0; window.__lcp = 0;
  new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__cls += e.value; }).observe({ type: "layout-shift", buffered: true });
  new PerformanceObserver((l) => { const e = l.getEntries().at(-1); if (e) window.__lcp = e.startTime; }).observe({ type: "largest-contentful-paint", buffered: true });
};

const browser = await chromium.launch();
const report = { generatedAt: new Date().toISOString(), base: args.url, results: [] };
let blocking = 0;
try {
  for (const variant of variants) for (const pagePath of pages) for (const vp of viewports) for (const reduced of [false, true]) {
    const context = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, hasTouch: vp.touch, isMobile: vp.touch && vp.width < 768, reducedMotion: reduced ? "reduce" : "no-preference" });
    const page = await context.newPage();
    await page.addInitScript(vitals);
    const consoleErrors = [], failed = [];
    page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(m.text().slice(0, 200)); });
    page.on("pageerror", (e) => consoleErrors.push(String(e).slice(0, 200)));
    page.on("requestfailed", (r) => failed.push(`${r.failure()?.errorText} ${r.url()}`.slice(0, 200)));
    // Pages are relative to the base URL's path ("/" means the base itself), so /ar/ + /pricing -> /ar/pricing.
    const base = variant.base.endsWith("/") ? variant.base : variant.base + "/";
    const url = pagePath === "/" ? base : new URL(pagePath.replace(/^\//, ""), base).href;
    const name = `${variant.dir}_${pagePath.replace(/[^a-z0-9]+/gi, "_").replace(/^_|_$/g, "") || "home"}_${vp.width}x${vp.height}${reduced ? "_reduced" : ""}`;
    let navError = null;
    try { await page.goto(url, { waitUntil: "networkidle", timeout: 45000 }); } catch (e) { navError = String(e).slice(0, 200); }
    await page.waitForTimeout(reduced ? 300 : 1200); // let entrance motion settle
    const checks = navError ? {} : await page.evaluate(({ touch, placeholder }) => {
      const vw = document.documentElement.clientWidth;
      const overflow = [...document.querySelectorAll("body *")].filter((el) => {
        const r = el.getBoundingClientRect(); const s = getComputedStyle(el);
        return r.width > 0 && (r.right > vw + 1 || r.left < -1) && s.position !== "fixed" && s.visibility !== "hidden";
      }).slice(0, 10).map((el) => `${el.tagName.toLowerCase()}${el.id ? "#" + el.id : ""}${el.className && typeof el.className === "string" ? "." + el.className.trim().split(/\s+/).slice(0, 2).join(".") : ""}`);
      const imgs = [...document.images];
      const smallTargets = touch ? [...document.querySelectorAll("a, button, [role=button], input, select, textarea")].filter((el) => {
        const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && (r.width < 44 || r.height < 44);
      }).length : 0;
      const text = document.body?.innerText || "";
      const srcs = imgs.map((i) => i.currentSrc || i.src).join(" ");
      return {
        horizontalOverflow: document.documentElement.scrollWidth > vw + 1,
        overflowingElements: overflow,
        brokenImages: imgs.filter((i) => i.complete && i.naturalWidth === 0).map((i) => i.src).slice(0, 10),
        imagesWithoutAlt: imgs.filter((i) => !i.hasAttribute("alt")).length,
        imagesWithoutDimensions: imgs.filter((i) => !i.getAttribute("width") && !i.getAttribute("height") && getComputedStyle(i).aspectRatio === "auto").length,
        smallTapTargets: smallTargets,
        placeholderContent: new RegExp(placeholder, "i").test(text + " " + srcs),
        lang: document.documentElement.getAttribute("lang"),
        dir: document.documentElement.getAttribute("dir") || getComputedStyle(document.documentElement).direction,
        h1Count: document.querySelectorAll("h1").length,
        cls: Math.round((window.__cls || 0) * 1000) / 1000,
        lcpMs: Math.round(window.__lcp || 0),
      };
    }, { touch: vp.touch, placeholder: PLACEHOLDER.source });
    const shot = path.join(out, `${name}.png`);
    if (!navError) await page.screenshot({ path: shot, fullPage: args["no-full-page"] !== true });
    const issues = [];
    if (navError) issues.push(`page did not load: ${navError}`);
    if (checks.horizontalOverflow) issues.push(`horizontal overflow (${checks.overflowingElements.join(", ")})`);
    if (checks.brokenImages?.length) issues.push(`${checks.brokenImages.length} broken image(s)`);
    if (checks.placeholderContent) issues.push("placeholder content found");
    if (consoleErrors.length) issues.push(`${consoleErrors.length} console error(s)`);
    if (!checks.lang && !navError) issues.push("<html> has no lang");
    if (variant.dir === "rtl" && checks.dir !== "rtl" && !navError) issues.push("RTL page is not dir=rtl");
    const warnings = [];
    if (checks.imagesWithoutAlt) warnings.push(`${checks.imagesWithoutAlt} image(s) without alt`);
    if (checks.imagesWithoutDimensions) warnings.push(`${checks.imagesWithoutDimensions} image(s) without width/height or aspect-ratio`);
    if (checks.smallTapTargets) warnings.push(`${checks.smallTapTargets} tap target(s) smaller than 44px`);
    if (checks.cls > 0.05) warnings.push(`CLS ${checks.cls} > 0.05`);
    if (checks.lcpMs > 2000) warnings.push(`LCP ${checks.lcpMs}ms > 2000ms (lab)`);
    if (checks.h1Count !== undefined && checks.h1Count !== 1) warnings.push(`${checks.h1Count} <h1> elements`);
    blocking += issues.length;
    report.results.push({ name, url, viewport: `${vp.width}x${vp.height}`, direction: variant.dir, reducedMotion: reduced, screenshot: navError ? null : shot, issues, warnings, checks, consoleErrors: consoleErrors.slice(0, 10), failedRequests: failed.slice(0, 10) });
    console.log(`${issues.length ? "✗" : warnings.length ? "!" : "✓"} ${name}${issues.length ? "  " + issues.join("; ") : ""}${warnings.length ? "  [" + warnings.join("; ") + "]" : ""}`);
    await context.close();
  }
} finally {
  await browser.close();
}
fs.writeFileSync(path.join(out, "report.json"), JSON.stringify(report, null, 2));
console.log(`\n${report.results.length} checks, ${blocking} blocking issue(s). Screenshots and report.json in ${out}`);
process.exit(blocking ? 1 : 0);
