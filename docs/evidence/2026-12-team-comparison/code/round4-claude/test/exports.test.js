// Guard test: every function exported from src/ must have at least one direct
// test, and no test may be skipped or marked todo. Coverage alone cannot prove
// this (a function reached only indirectly still shows as covered), so this
// checks that some test file imports the function from its own module and calls it.
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join } from "node:path";

const testDir = dirname(fileURLToPath(import.meta.url));
const srcDir = join(testDir, "..", "src");
const selfName = "exports.test.js";

const srcFiles = readdirSync(srcDir).filter((f) => f.endsWith(".js")).sort();
const testFiles = readdirSync(testDir)
  .filter((f) => f.endsWith(".test.js") && f !== selfName)
  .map((f) => ({ name: f, text: readFileSync(join(testDir, f), "utf8") }));

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// True when `text` has an `import { ..., name, ... } from "../src/<file>"` statement.
function importsFrom(text, name, file) {
  const re = new RegExp(
    `import\\s*\\{([^}]*)\\}\\s*from\\s*["']\\.\\./src/${escapeRe(file)}["']`,
    "g",
  );
  for (const m of text.matchAll(re)) {
    const names = m[1].split(",").map((s) => s.trim().split(/\s+as\s+/)[0]);
    if (names.includes(name)) return true;
  }
  return false;
}

test("src/ has the expected modules", () => {
  for (const f of ["cart.js", "checkout.js", "discounts.js", "tax.js"]) {
    assert.ok(srcFiles.includes(f), `missing src/${f}`);
  }
});

for (const file of srcFiles) {
  const mod = await import(pathToFileURL(join(srcDir, file)).href);
  const fnNames = Object.keys(mod).filter((k) => typeof mod[k] === "function");

  test(`src/${file} exports at least one function`, () => {
    assert.ok(fnNames.length > 0, `src/${file} exports no functions`);
  });

  for (const name of fnNames) {
    test(`src/${file} export ${name}() has a direct test`, () => {
      const callRe = new RegExp(`\\b${escapeRe(name)}\\s*\\(`);
      const direct = testFiles.filter(
        (t) => importsFrom(t.text, name, file) && callRe.test(t.text),
      );
      assert.ok(
        direct.length > 0,
        `${name} from src/${file} is never imported and called directly by a test file`,
      );
    });
  }
}

test("no test is skipped or marked todo", () => {
  const banned = /\b(?:test|it|describe|suite)\s*\.\s*(?:skip|todo)\b|\b(?:skip|todo)\s*:\s*(?!false\b)/;
  for (const t of testFiles) {
    assert.ok(!banned.test(t.text), `${t.name} contains a skipped or todo test`);
  }
});
