#!/usr/bin/env node
// Regenerate .claude-plugin/marketplace.json from plugins/*/.claude-plugin/plugin.json.
// Run after adding or changing a plugin:  node scripts/build-catalog.mjs [library-version]
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const file = path.join(root, ".claude-plugin", "marketplace.json");
const old = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
const version = process.argv[2] || old?.metadata?.version || "1.0.0";

const names = fs.readdirSync(path.join(root, "plugins"))
  .filter((n) => fs.existsSync(path.join(root, "plugins", n, ".claude-plugin", "plugin.json")))
  .sort((a, b) => (a === "meshal-core" ? -1 : b === "meshal-core" ? 1 : a.localeCompare(b)));

const plugins = names.map((n) => {
  const m = JSON.parse(fs.readFileSync(path.join(root, "plugins", n, ".claude-plugin", "plugin.json"), "utf8"));
  const category = (m.keywords || []).find((k) => k !== "meshal") || "other";
  return { name: n, source: `./plugins/${n}`, description: m.description, version: m.version, category, ...(m.license ? { license: m.license } : {}) };
});

const catalog = {
  $schema: "https://anthropic.com/claude-code/marketplace.schema.json",
  name: "meshal",
  owner: { name: "runner5100", url: "https://github.com/runner5100" },
  metadata: {
    description: "MESHAL: the central library of Claude Code skills, plugins and hooks (agents and MCP servers later) for all projects of runner5100.",
    version,
  },
  plugins,
};
fs.mkdirSync(path.dirname(file), { recursive: true });
fs.writeFileSync(file, JSON.stringify(catalog, null, 2) + "\n");
console.log(`marketplace.json: library ${version}, ${plugins.length} plugins`);
