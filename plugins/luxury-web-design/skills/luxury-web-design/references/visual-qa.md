# Visual QA with Playwright (step 7)

## Option A: the bundled audit script

Needs the `playwright` package in the project and a running site (dev server or preview URL). If Playwright is missing, ask the owner, then install the pinned version and its browser with the project's own copy (nothing is fetched by `npx`):

```bash
npm i -D --save-exact playwright@1.64.1
```

```bash
npx --no-install playwright install chromium
```

```bash
node "<skill base directory>/scripts/visual-audit.mjs" --url http://localhost:3000 --pages /,/pricing --out .visual-audit
```

Options: `--rtl-url <url>` (the Arabic or RTL version, if it lives at another URL), `--viewports 390x844,768x1024,1440x900`, `--no-full-page`.

For each page and viewport, the script saves a full-page screenshot (normal and reduced motion), and writes `report.json` with:
- horizontal overflow (elements wider than the viewport);
- broken images, images without `alt`, and images without width/height or aspect-ratio;
- console errors and failed requests;
- small tap targets (< 44×44px) on touch viewports;
- placeholder content (lorem ipsum, "placeholder", example.com, picsum or placehold images);
- `lang`/`dir` on `<html>`, and LCP and CLS as measured in the lab.

It exits non-zero when it finds blocking issues.

## Option B: Playwright MCP tools

If the `playwright` plugin is on, use its browser tools: open each page, resize to each viewport, take screenshots, check the console, and emulate `prefers-reduced-motion`. Record the same checks as the script.

## Read the screenshots

Automated checks find breakage, not ugliness. Look at every screenshot and ask:
- Is the hierarchy obvious in one second? Is anything cramped, orphaned or misaligned?
- Does Arabic look designed, with good type, line-height and mirroring?
- Does the page still look premium with reduced motion?
- Would a design director sign this off?

Write down every defect you see. Then go to quality-gates.md.
