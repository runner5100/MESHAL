// meshal enable/on/off/rollback/update/disable --target codex, against the REAL Codex CLI (no model call, no login).
// Skipped when the codex command is missing. Uses this checkout as the library source (its git tags).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { LIB } from "./helpers.mjs";

const hasCodex = spawnSync("codex", ["--version"]).status === 0;
const hasTag = spawnSync("git", ["-C", LIB, "rev-parse", "-q", "--verify", "refs/tags/v1.2.0"]).status === 0;

test("Codex: project-scoped, version-pinned enable, toggles, rollback/update and clean removal", { skip: !hasCodex || !hasTag ? "codex CLI or library tags missing" : false, timeout: 900000 }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "meshal-cx-"));
  const home = fs.mkdtempSync(path.join(os.homedir(), ".meshal-cx-home-")); // Codex refuses helper files under /tmp
  try {
    spawnSync("git", ["init", "-q"], { cwd: dir }); spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "i"], { cwd: dir });
    fs.writeFileSync(path.join(home, "config.toml"), `[projects.${JSON.stringify(fs.realpathSync(dir))}]\ntrust_level = "trusted"\n`); // the owner trusting the project in Codex
    fs.mkdirSync(path.join(dir, ".codex")); fs.writeFileSync(path.join(dir, ".codex", "config.toml"), 'approval_policy = "on-request"\n');
    const env = { ...process.env, CODEX_HOME: home, MESHAL_SOURCE: LIB };
    const m = (...a) => { const r = spawnSync("node", [path.join(LIB, "bin", "meshal.mjs"), ...a], { cwd: dir, env, encoding: "utf8" }); return { code: r.status, out: r.stdout + r.stderr }; };
    const list = () => spawnSync("codex", ["plugin", "list"], { cwd: dir, env, encoding: "utf8" }).stdout;
    const cfg = () => fs.readFileSync(path.join(dir, ".codex", "config.toml"), "utf8");

    let r = m("enable", "--target", "codex", "--profile", "dev", "--version", "v1.2.0");
    assert.equal(r.code, 0, r.out);
    assert.match(list(), /ponytail@meshal\s+installed, enabled\s+1\.0\.0/);
    assert.match(list(), /meshal-core@meshal\s+installed, enabled\s+1\.2\.0/);
    assert.match(cfg(), /^approval_policy = "on-request"/, "owner settings kept");
    r = m("off", "ponytail-debt"); assert.equal(r.code, 0, r.out);
    assert.match(list(), /ponytail-debt@meshal\s+installed, disabled/);
    r = m("on", "feature-dev"); assert.match(r.out, /Claude-only/);
    r = m("rollback", "v1.1.0"); assert.equal(r.code, 0, r.out);
    assert.match(list(), /meshal-core@meshal\s+installed, enabled\s+1\.1\.0/);
    r = m("update", "--to", "v1.2.0"); assert.equal(r.code, 0, r.out);
    assert.match(list(), /meshal-core@meshal\s+installed, enabled\s+1\.2\.0/);
    // outside the project nothing from MESHAL is in scope
    assert.match(spawnSync("codex", ["plugin", "marketplace", "list"], { cwd: os.tmpdir(), env, encoding: "utf8" }).stdout, /No plugin marketplaces in scope/);
    r = m("disable"); assert.equal(r.code, 0, r.out);
    assert.equal(cfg(), 'approval_policy = "on-request"\n');
  } finally { fs.rmSync(home, { recursive: true, force: true }); fs.rmSync(dir, { recursive: true, force: true }); }
});

test("enable refuses the home folder (its .claude and .codex settings apply to every project)", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "meshal-home-only-"));
  const env = { ...process.env, HOME: home, USERPROFILE: home, MESHAL_SOURCE: LIB };
  const r = spawnSync("node", [path.join(LIB, "bin", "meshal.mjs"), "enable", "--target", "codex", "--version", "v1.2.0"], { cwd: home, env, encoding: "utf8" });
  assert.notEqual(r.status, 0);
  assert.match(r.stdout + r.stderr, /home folder, not a project/);
  assert.equal(fs.existsSync(path.join(home, ".codex", "config.toml")), false);
});

test("Codex: enable before the owner trusts the folder, then update finishes the install", { skip: !hasCodex || !hasTag ? "codex CLI or library tags missing" : false, timeout: 600000 }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "meshal-cx-trust-"));
  const home = fs.mkdtempSync(path.join(os.homedir(), ".meshal-cx-home-"));
  try {
    spawnSync("git", ["init", "-q"], { cwd: dir }); spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "i"], { cwd: dir });
    const env = { ...process.env, CODEX_HOME: home, MESHAL_SOURCE: LIB };
    const m = (...a) => { const r = spawnSync("node", [path.join(LIB, "bin", "meshal.mjs"), ...a], { cwd: dir, env, encoding: "utf8" }); return { code: r.status, out: r.stdout + r.stderr }; };
    const e = m("enable", "--target", "codex", "--profile", "minimal", "--version", "v1.2.0");
    assert.equal(e.code, 0, e.out);
    assert.match(e.out, /does not load this project's settings yet/);
    fs.writeFileSync(path.join(home, "config.toml"), `[projects.${JSON.stringify(fs.realpathSync(dir))}]\ntrust_level = "trusted"\n`); // the owner accepts "trust"
    const u = m("update", "--target", "codex", "--to", "v1.2.0");
    assert.equal(u.code, 0, u.out);
    assert.doesNotMatch(u.out, /already on/);
    assert.match(u.out, /installed/);
    assert.match(spawnSync("codex", ["plugin", "list"], { cwd: dir, env, encoding: "utf8" }).stdout, /meshal-core@meshal\s+installed, enabled/);
    assert.match(m("update", "--target", "codex", "--to", "v1.2.0").out, /already on v1\.2\.0/);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});
