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
export function project(name = "proj", { remote = `https://example.com/${name}.git`, temporaryRoot = os.tmpdir() } = {}) {
  const dir = fs.mkdtempSync(path.join(temporaryRoot, `meshal-${name}-`));
  const home = fs.mkdtempSync(path.join(temporaryRoot, "meshal-home-"));
  const g = (...a) => spawnSync("git", a, { cwd: dir, encoding: "utf8" });
  g("init", "-q", "-b", "main"); g("config", "user.email", "t@t"); g("config", "user.name", "t");
  if (remote) g("remote", "add", "origin", remote);
  fs.writeFileSync(path.join(dir, "README.md"), `# ${name}\n`);
  g("add", "."); g("commit", "-q", "-m", "init");
  return { dir, home, git: g };
}

export function guardProject(t, name) {
  const parent = fs.realpathSync.native(os.tmpdir());
  const root = fs.mkdtempSync(path.join(parent, `meshal-guard-${name}-`));
  const original = fs.lstatSync(root, { bigint: true });
  t.after(() => {
    const current = fs.lstatSync(root, { bigint: true });
    const resolved = fs.realpathSync.native(root);
    if (!current.isDirectory() || current.ino === 0n || current.ino !== original.ino ||
        current.dev !== original.dev || path.relative(root, resolved) ||
        path.relative(parent, path.dirname(resolved))) {
      throw new Error("Refusing to remove a replaced or unexpected test directory");
    }
    fs.rmSync(resolved, { recursive: true, force: true, maxRetries: 3 });
  });
  return project(name, { temporaryRoot: root });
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
