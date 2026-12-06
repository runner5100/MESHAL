// Shared helpers for MESHAL's own tests (node --test tests/). No dependencies.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const LIB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const MEM_HANDLER = path.join(LIB, "plugins/persistent-project-memory/hooks/handler.mjs");
export const MEM_CLI = path.join(LIB, "plugins/persistent-project-memory/bin/memory.mjs");
export const GUARD = path.join(LIB, "plugins/meshal-core/hooks/guard.mjs");
export const TEAM_CLI = path.join(LIB, "plugins/meshal-team/cli/team.mjs");

// A fresh git project with one commit, isolated HOME so global files never touch the real account.
export function project(name = "proj", { remote = `https://example.com/${name}.git` } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `meshal-${name}-`));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "meshal-home-"));
  const g = (...a) => spawnSync("git", a, { cwd: dir, encoding: "utf8" });
  g("init", "-q", "-b", "main"); g("config", "user.email", "t@t"); g("config", "user.name", "t");
  if (remote) g("remote", "add", "origin", remote);
  fs.writeFileSync(path.join(dir, "README.md"), `# ${name}\n`);
  g("add", "."); g("commit", "-q", "-m", "init");
  return { dir, home, git: g };
}

// Clean environment: no Claude/Codex variables leak in from the session running the tests.
export function cleanEnv(home, extra = {}) {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) if (!/^(CLAUDE|CODEX|MESHAL_|PLUGIN_ROOT)/.test(k)) env[k] = v;
  return { ...env, HOME: home, ...extra };
}

export function hook(script, input, { cwd, home, env = {} } = {}) {
  const r = spawnSync("node", [script], { cwd, input: JSON.stringify(input), encoding: "utf8", env: cleanEnv(home, env) });
  let json = null; try { json = r.stdout.trim() ? JSON.parse(r.stdout) : null; } catch {}
  return { code: r.status, stdout: r.stdout, stderr: r.stderr, json };
}

export function cli(script, args, { cwd, home, env = {} } = {}) {
  const r = spawnSync("node", [script, ...args], { cwd, encoding: "utf8", env: cleanEnv(home, env) });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

export function events(dir) {
  const logDir = path.join(dir, ".project-memory", "log");
  if (!fs.existsSync(logDir)) return [];
  // same order as the memory library (readEvents): by time across all session files
  return fs.readdirSync(logDir).sort().flatMap((f) => fs.readFileSync(path.join(logDir, f), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)))
    .sort((a, b) => (a.ts || "").localeCompare(b.ts || ""));
}
