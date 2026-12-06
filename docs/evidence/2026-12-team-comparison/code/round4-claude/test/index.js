// Entry point so `node --test --experimental-test-coverage test/` works on Node 22,
// which resolves a directory argument to its index.js instead of scanning it.
// `npm test` does not use this file; it globs test/**/*.test.js directly.
import { readdirSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join } from "node:path";

const dir = dirname(fileURLToPath(import.meta.url));
for (const f of readdirSync(dir).filter((n) => n.endsWith(".test.js")).sort()) {
  await import(pathToFileURL(join(dir, f)).href);
}
