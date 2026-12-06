#!/usr/bin/env node
// meshal: use the MESHAL library (https://github.com/runner5100/MESHAL) in any project.
// Uses only official Claude Code commands (claude plugin ...). No dependencies. See docs/USAGE.md.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as CX from "./codex.mjs";
import { resolveBin } from "../plugins/meshal-team/lib/spawnbin.mjs";

const SOURCE = process.env.MESHAL_SOURCE || "https://github.com/runner5100/MESHAL.git";
const MP = "meshal";
const CORE = "meshal-core";
const LEMO = { marketplace: "lemomo-ai/lemo-opuscar", id: "lemo-opuscar@lemolab", name: "lemolab" };
// Built-in profiles for library versions that have no catalog/meta.json (v1.0.0).
// Newer versions ship their own profiles, opt-in list and requirements in catalog/meta.json.
const PROFILES = {
  minimal: [],
  dev: ["writing-plans", "test-driven-development", "ponytail", "ponytail-review", "ponytail-debt", "ponytail-help"],
  design: ["frontend-design", "ui-ux-pro-max", "canvas-design"],
  media: ["hyperframes", "canvas-design"],
  security: ["skill-inspector", "security-audit", "ponytail-audit"],
  research: ["agent-reach", "find-skills"],
};
// Settings keys meshal may write. Anything else in the project's settings must stay byte-for-byte the same.
// Also owned: duplicates MESHAL turned off in this project only (recorded in .claude/meshal.json "silenced").
const SILENCED = new Set();
const OWN = (k, sub) => (k === "extraKnownMarketplaces" && [MP, LEMO.name].includes(sub)) ||
  (k === "enabledPlugins" && (sub.endsWith("@" + MP) || sub === LEMO.id || SILENCED.has(sub)));

// ---------- helpers ----------
const say = (...a) => console.log(...a);
class MeshalError extends Error {}
const fail = (msg) => { throw new MeshalError(msg); };
// resolveBin: on Windows, npm installs claude/codex as .cmd shims that Node cannot start without a shell.
const run = (cmd, args, opts = {}) => { const b = resolveBin(cmd); return spawnSync(b.cmd, [...b.pre, ...args], { encoding: "utf8", ...opts, ...(b.shell ? { shell: true } : {}) }); };
const claude = (args, { quiet = false } = {}) => {
  const r = run("claude", args, { cwd: project() });
  const out = (r.stdout || "") + (r.stderr || "");
  if (r.status !== 0) fail(`claude ${args.join(" ")}\n${out.trim()}`);
  if (!quiet && out.trim()) say("  " + out.trim().split("\n").pop());
  return out;
};
let _project;
function project() {
  if (_project) return _project;
  const r = run("git", ["rev-parse", "--show-toplevel"]);
  _project = r.status === 0 ? r.stdout.trim() : process.cwd();
  return _project;
}
const settingsFile = () => path.join(project(), ".claude", "settings.json");
const stateFile = () => path.join(project(), ".claude", "meshal.json");
const readJson = (f, dflt) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return dflt; } };
const writeJson = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 2) + "\n"); };
const semver = (t) => (t.match(/^v(\d+)\.(\d+)\.(\d+)$/) || []).slice(1).map(Number);
const cmpVer = (a, b) => { const x = semver(a), y = semver(b); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i]; return 0; };

function tags() {
  const r = run("git", ["ls-remote", "--tags", "--refs", SOURCE]);
  if (r.status !== 0) fail(`cannot reach ${SOURCE}: ${(r.stderr || "").trim()}`);
  return r.stdout.split("\n").map((l) => l.split("refs/tags/")[1]).filter((t) => t && semver(t).length === 3).sort(cmpVer);
}
function catalogAt(version) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "meshal-"));
  try {
    const r = run("git", ["clone", "-q", "--depth", "1", "--branch", version, "--filter=blob:none", "--no-checkout", SOURCE, dir]);
    if (r.status !== 0) fail(`cannot read version ${version} of the library: ${(r.stderr || "").trim()}`);
    const show = run("git", ["-C", dir, "show", "HEAD:.claude-plugin/marketplace.json"]);
    if (show.status !== 0) fail(`version ${version} has no .claude-plugin/marketplace.json`);
    const catalog = JSON.parse(show.stdout);
    const meta = run("git", ["-C", dir, "show", "HEAD:catalog/meta.json"]);
    catalog.meta = meta.status === 0 ? JSON.parse(meta.stdout) : { profiles: PROFILES, optIn: {}, needs: {} };
    return catalog;
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
function installedHere() {
  const list = JSON.parse(claude(["plugin", "list", "--json"], { quiet: true }));
  const here = fs.realpathSync(project());
  return list.filter((p) => p.id.endsWith("@" + MP) && p.scope === "project" && p.projectPath && fs.existsSync(p.projectPath) && fs.realpathSync(p.projectPath) === here);
}
function pinnedVersion() { return readJson(settingsFile(), {})?.extraKnownMarketplaces?.[MP]?.source?.ref; }

// Everything in settings that meshal does not own, for the "nothing else changed" check.
function foreign(settings) {
  const out = {};
  for (const [k, v] of Object.entries(settings || {})) {
    if (v && typeof v === "object" && !Array.isArray(v) && (k === "extraKnownMarketplaces" || k === "enabledPlugins")) {
      const rest = Object.fromEntries(Object.entries(v).filter(([s]) => !OWN(k, s)));
      if (Object.keys(rest).length) out[k] = rest;
    } else out[k] = v;
  }
  return canonical(out);
}
// JSON with object keys sorted at every level: Claude Code may reorder keys when it rewrites the file.
function canonical(v) {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(",")}}`;
  return JSON.stringify(v);
}
// Run an action that changes settings; on any failure put the settings file back exactly and run `undo`.
function guarded(action, undo = () => {}) {
  loadSilenced();
  const file = settingsFile();
  const before = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null;
  if (before !== null) {
    try { JSON.parse(before); } catch { fail(`${file} is not valid JSON; fix it first (meshal never overwrites it)`); }
    const backup = path.join(project(), ".claude", "settings.json.meshal-backup");
    fs.writeFileSync(backup, before);
  }
  const was = foreign(before ? JSON.parse(before) : {});
  const rollbackAll = (e) => {
    try { undo(); } catch {}
    restore(before);
    throw e instanceof MeshalError ? new MeshalError(`${e.message}\n  (project settings restored to how they were)`) : e;
  };
  try { action(); } catch (e) { rollbackAll(e); }
  if (foreign(readJson(file, {})) !== was) rollbackAll(new MeshalError("a setting meshal does not own changed"));
}
function restore(before) {
  if (before === null) fs.rmSync(settingsFile(), { force: true });
  else fs.writeFileSync(settingsFile(), before);
}
function pointTo(version) { claude(["plugin", "marketplace", "add", `${SOURCE}#${version}`, "--scope", "project"], { quiet: true }); }
function record(version, extra = {}) {
  const st = readJson(stateFile(), { history: [] });
  if (st.version !== version) st.history = [...(st.history || []), { version, at: new Date().toISOString() }].slice(-20);
  writeJson(stateFile(), { ...st, ...extra, version, source: SOURCE });
}
function parseFlags(argv) {
  const flags = {}, rest = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) { const [k, v] = a.slice(2).split("="); flags[k] = v ?? (argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[++i] : true); }
    else rest.push(a);
  }
  return { flags, rest };
}
// ---------- duplicates: the same plugin enabled from another catalog (official, claude.ai-synced) ----------
// MESHAL turns the other copy off in THIS project only (project scope; the account and other projects keep it),
// records it, and turns it back on when the MESHAL copy is turned off or MESHAL is removed.
function loadSilenced() {
  const m = readJson(stateFile(), {}).silenced || {};
  for (const id of Object.keys(m)) SILENCED.add(id);
  return m;
}
function saveSilenced(map) {
  const st = readJson(stateFile(), { history: [] });
  st.silenced = map;
  writeJson(stateFile(), st);
}
function silenceDuplicates(names) {
  const map = loadSilenced();
  const explicit = readJson(settingsFile(), {})?.enabledPlugins || {};
  for (const p of JSON.parse(claude(["plugin", "list", "--json"], { quiet: true }))) {
    const [name, market] = p.id.split("@");
    if (market === MP || !names.includes(name) || !p.enabled || SILENCED.has(p.id)) continue;
    if (p.id in explicit) { say(`  ! ${p.id} is set explicitly in this project; left as is (it duplicates ${name}@${MP})`); continue; }
    claude(["plugin", "disable", p.id, "--scope", "project"], { quiet: true });
    SILENCED.add(p.id);
    map[p.id] = name;
    say(`  ~ ${p.id} turned off in this project only (duplicate of ${name}@${MP}); your account keeps it`);
  }
  saveSilenced(map);
}
function restoreDuplicates(names) {
  const map = loadSilenced();
  const s = readJson(settingsFile(), null);
  for (const [id, name] of Object.entries(map)) {
    if (names && !names.includes(name)) continue;
    if (s?.enabledPlugins && id in s.enabledPlugins) {
      delete s.enabledPlugins[id];
      if (!Object.keys(s.enabledPlugins).length) delete s.enabledPlugins;
    }
    delete map[id];
    say(`  ~ ${id} follows your account setting again in this project`);
  }
  if (s) writeJson(settingsFile(), s);
  saveSilenced(map);
}

function requireClaude() { if (run("claude", ["--version"]).status !== 0) fail("Claude Code (the claude command) is not installed"); }
// Plugins with a cost, a conflict or a licence limit are added only with --opt-in, after reading why.
function checkOptIn(names, optIn, flags) {
  const flagged = names.filter((n) => n in optIn);
  if (!flagged.length) return;
  const why = flagged.map((n) => `  - ${n}: ${optIn[n]}`).join("\n");
  if (!flags["opt-in"]) fail(`these plugins need explicit consent:\n${why}\nRe-run with --opt-in if the owner accepts this.`);
  say(`! adding opt-in plugins:\n${why}`);
}

// ---------- commands ----------
// Which agents a command applies to: --target claude|codex|both, else every agent MESHAL is enabled for here.
function targets(flags, { forEnable = false } = {}) {
  const t = flags.target;
  if (t && !["claude", "codex", "both"].includes(t)) fail("--target must be claude, codex or both");
  if (t) return { claude: t !== "codex", codex: t !== "claude" };
  if (forEnable) return { claude: true, codex: false };
  const here = { claude: !!pinnedVersion(), codex: !!CX.state(project()) };
  if (!here.claude && !here.codex) fail("MESHAL is not enabled here; run: meshal enable [--target claude|codex|both]");
  return here;
}
function enable({ flags }) {
  const tg = targets(flags, { forEnable: true });
  // the home folder is not a project: its .claude/ and .codex/ settings apply to every project on the machine
  if (path.resolve(project()).toLowerCase() === path.resolve(os.homedir()).toLowerCase()) fail("this is your home folder, not a project. Its .claude and .codex settings apply to every project, so MESHAL is not enabled here. Open the project folder first (cd <project folder>), then run this again.");
  if (tg.claude) requireClaude();
  const all = tags();
  if (!all.length) fail("the library has no released version yet");
  const version = flags.version || all.at(-1);
  if (!all.includes(version)) fail(`unknown version ${version}; available: ${all.join(", ")}`);
  const catalog = catalogAt(version);
  const names = catalog.plugins.map((p) => p.name);
  const { profiles = PROFILES, optIn = {} } = catalog.meta;
  const profile = flags.profile || "all";
  if (profile !== "all" && !(profile in profiles)) fail(`unknown profile ${profile} in ${version}; choose: all, ${Object.keys(profiles).join(", ")}`);
  let want = flags.only ? String(flags.only).split(",").map((s) => s.trim())
    : profile === "all" ? names.filter((n) => n !== CORE && !(n in optIn)) : profiles[profile];
  const unknown = want.filter((n) => !names.includes(n));
  if (unknown.length) fail(`not in the library: ${unknown.join(", ")}`);
  checkOptIn(want, optIn, flags);
  want = [CORE, ...want.filter((n) => n !== CORE)];
  say(`MESHAL ${version} → ${project()}`);
  if (tg.claude) enableClaude(version, want, flags, profile);
  // Codex second: if Claude Code's step failed it was rolled back and nothing reached Codex either.
  if (tg.codex) enableCodex(version, want, catalog.meta, flags);
}
function enableClaude(version, want, flags, profile) {
  const added = [];
  const already = new Set(installedHere().map((p) => p.id));
  guarded(() => {
    pointTo(version);
    for (const n of want) {
      claude(["plugin", "install", `${n}@${MP}`, "--scope", "project"]);
      if (!already.has(`${n}@${MP}`)) added.push(`${n}@${MP}`);
    }
    if (flags["with-lemo"]) {
      say("! Lemo-OpusCar styles are CC-BY-NC-4.0: non-commercial projects only.");
      claude(["plugin", "marketplace", "add", LEMO.marketplace, "--scope", "project"], { quiet: true });
      claude(["plugin", "install", LEMO.id, "--scope", "project"]);
      added.push(LEMO.id);
    }
    silenceDuplicates(want);
  }, () => { for (const id of added) run("claude", ["plugin", "uninstall", id, "--scope", "project"], { cwd: project() }); });
  record(version, { lemo: !!flags["with-lemo"], profile: flags.only ? "custom" : profile, userOff: [] });
  say(`✓ enabled ${want.length} MESHAL plugins (${version}). Restart Claude Code in this project to load them.`);
}

// ---------- Codex (see bin/codex.mjs) ----------
function enableCodex(version, want, meta, flags) {
  const skip = want.filter((n) => !CX.codexSupported(n, meta));
  const plugins = want.filter((n) => CX.codexSupported(n, meta));
  if (skip.length) say(`  Codex: not added (Claude-only content, see docs/CODEX.md): ${skip.join(", ")}`);
  if (flags["with-lemo"]) say("  Codex: Lemo-OpusCar is added for Claude Code only");
  const r = CX.apply(project(), { source: SOURCE, version, plugins, say, profile: flags.only ? "custom" : (flags.profile || "all") });
  say(`✓ Codex: ${plugins.length} MESHAL plugins configured in .codex/config.toml (${version})${r.installed ? " and installed" : ""}. Restart Codex in this project to load them.`);
}
function codexToggle(on, names) {
  const st = CX.state(project());
  const meta = catalogAt(st.version).meta || {};
  const plugins = new Set(st.plugins), off = new Set(st.off || []);
  for (const n of names) {
    if (!CX.codexSupported(n, meta)) { say(`  Codex: ${n} has Claude-only content; left out for Codex`); continue; }
    if (on) { plugins.add(n); off.delete(n); } else off.add(n);
  }
  CX.apply(project(), { source: SOURCE, version: st.version, plugins: [...plugins], off: [...off], say });
  say("✓ Codex: done. Restart Codex in this project to apply.");
}
function codexMove(version, label) {
  const st = CX.state(project());
  // same version but the install waited for Codex's trust: finish it now
  if (st.version === version && st.installed !== true) { // also settings written before this flag existed
    const r = CX.apply(project(), { source: SOURCE, version, plugins: st.plugins, off: st.off || [], say });
    if (r.installed) say(`✓ Codex: ${st.plugins.length} MESHAL plugins installed (${version}). Restart Codex in this project to load them.`);
    return;
  }
  if (st.version === version) { say(`Codex: already on ${version}`); return; }
  const cat = catalogAt(version);
  const names = new Set(cat.plugins.map((p) => p.name));
  // Profiles follow the library on update, as for Claude Code (never re-adding what the owner turned off).
  const meta = cat.meta || {}, prof = st.profile;
  const wanted = label === "update" && prof && prof !== "custom" ? (prof === "all" ? [...names].filter((n) => !(n in (meta.optIn || {}))) : (meta.profiles?.[prof] || [])) : [];
  const gained = wanted.filter((n) => !st.plugins.includes(n) && !(st.off || []).includes(n) && CX.codexSupported(n, meta));
  const all = [...st.plugins, ...gained];
  const present = all.filter((n) => names.has(n) && CX.codexSupported(n, meta));
  const gone = all.filter((n) => !present.includes(n));
  CX.apply(project(), { source: SOURCE, version, plugins: present, remember: all, off: st.off || [], say });
  if (gained.length) say(`  + Codex: added by profile "${prof}": ${gained.join(", ")}`);
  if (gone.length) say(`  Codex: not in ${version} (kept in your list, back when a version has them): ${gone.join(", ")}`);
  say(`✓ Codex ${label}: ${st.version} → ${version}. Restart Codex in this project. Undo: meshal rollback ${st.version} --target codex`);
}

function toggle(on, { rest, flags }) {
  const tg = targets(flags);
  if (!rest.length) fail(`usage: meshal ${on ? "on" : "off"} <skill> [more skills]`);
  if (!on && rest.includes(CORE)) fail("meshal-core holds the safety rules and stays on; use `meshal disable` to remove MESHAL");
  if (tg.codex) codexToggle(on, rest);
  if (!tg.claude) return;
  requireClaude();
  if (!pinnedVersion()) fail("MESHAL is not enabled here for Claude Code; run: meshal enable");
  if (!rest.length) fail(`usage: meshal ${on ? "on" : "off"} <skill> [more skills]`);
  if (!on && rest.includes(CORE)) fail("meshal-core holds the safety rules and stays on; use `meshal disable` to remove MESHAL");
  const have = new Set(installedHere().map((p) => p.id.split("@")[0]));
  const cat = catalogAt(pinnedVersion());
  const names = cat.plugins.map((p) => p.name);
  if (on) checkOptIn(rest.filter((n) => !have.has(n)), cat.meta.optIn || {}, flags);
  guarded(() => {
    pointTo(pinnedVersion());
    for (const n of rest) {
      if (!names.includes(n)) fail(`${n} is not in MESHAL ${pinnedVersion()}`);
      if (on && !have.has(n)) claude(["plugin", "install", `${n}@${MP}`, "--scope", "project"]);
      else claude(["plugin", on ? "enable" : "disable", `${n}@${MP}`, "--scope", "project"]);
    }
    if (on) silenceDuplicates(rest); else restoreDuplicates(rest);
  });
  const st1 = readJson(stateFile(), {});
  const off = new Set(st1.userOff || []);
  for (const n of rest) on ? off.delete(n) : off.add(n);
  writeJson(stateFile(), { ...st1, userOff: [...off] });
  say("✓ done. Restart Claude Code in this project to apply.");
}

function moveTo(target, label) {
  requireClaude();
  const current = pinnedVersion();
  if (!current) fail("MESHAL is not enabled here; run: meshal enable");
  if (target === current) { say(`already on ${current}`); return; }
  const mine = installedHere();
  const catalog = catalogAt(target);
  const names = new Set(catalog.plugins.map((p) => p.name));
  say(`${label}: ${current} → ${target}`);
  // Plugins that do not exist in the target version are turned off (not removed) and remembered,
  // so moving forward again turns them back on: a rollback really behaves like the older version.
  const st0 = readJson(stateFile(), {});
  const held = new Set(st0.heldByVersion || []);
  guarded(() => {
    pointTo(target);
    for (const p of mine) {
      const n = p.id.split("@")[0];
      if (names.has(n)) {
        claude(["plugin", "update", p.id, "--scope", "project"]);
        if (held.has(n)) { claude(["plugin", "enable", p.id, "--scope", "project"]); held.delete(n); say(`  + ${n} is back on (it exists again in ${target})`); }
      } else if (p.enabled) {
        claude(["plugin", "disable", p.id, "--scope", "project"]); held.add(n);
        say(`  - ${n} does not exist in ${target}: turned off here (it comes back on when you move to a version that has it)`);
      }
    }
    // Profiles follow the library: plugins the project's profile gained in this version are added
    // (never ones the owner turned off by hand). "all" means every non-opt-in plugin.
    const prof = st0.profile;
    if (label === "update" && prof && prof !== "custom") {
      const meta = catalog.meta || {};
      const wanted = prof === "all" ? [...names].filter((n) => n !== CORE && !(n in (meta.optIn || {}))) : (meta.profiles?.[prof] || []);
      const have = new Set(mine.map((p) => p.id.split("@")[0]));
      const off = new Set(st0.userOff || []);
      const added = [];
      for (const n of wanted) if (!have.has(n) && !off.has(n) && names.has(n)) { claude(["plugin", "install", `${n}@${MP}`, "--scope", "project"]); added.push(n); }
      if (added.length) { silenceDuplicates(added); say(`  + added by profile "${prof}": ${added.join(", ")}`); }
    }
  });
  writeJson(stateFile(), { ...readJson(stateFile(), {}), heldByVersion: [...held] });
  record(target);
  const before = new Set(catalogAt(current).plugins.map((p) => p.name));
  const nowHave = new Set(installedHere().map((p) => p.id.split("@")[0]));
  const fresh = [...names].filter((n) => !before.has(n) && !nowHave.has(n));
  if (fresh.length && label === "update") say(`  new in ${target} (not enabled): ${fresh.join(", ")}  → meshal on <name>`);
  say(`✓ ${label} done. Restart Claude Code in this project to apply. Undo: meshal rollback ${current}`);
}
function update({ flags }) {
  const tg = targets(flags), all = tags(), to = flags.to || all.at(-1);
  if (!all.includes(to)) fail(`unknown version ${to}`);
  if (tg.claude) moveTo(to, "update");
  if (tg.codex) codexMove(to, "update");
}
function rollback({ rest, flags }) {
  const tg = targets(flags);
  let target = rest[0];
  if (!target) {
    const h = (tg.claude ? readJson(stateFile(), {}).history : CX.state(project())?.history) || [];
    target = h.length >= 2 ? h.at(-2).version : null;
    if (!target) fail("no earlier version recorded; give one: meshal rollback v1.0.0 (see: meshal versions)");
  }
  if (!tags().includes(target)) fail(`unknown version ${target}`);
  if (tg.claude) moveTo(target, "rollback");
  if (tg.codex) codexMove(target, "rollback");
}

function disable({ flags }) {
  const tg = targets(flags);
  if (tg.codex && CX.remove(project())) say("✓ MESHAL removed from this project's Codex settings (.codex/config.toml block; your other Codex settings are untouched)");
  if (!tg.claude) return;
  requireClaude();
  const mine = installedHere();
  const st = readJson(stateFile(), {});
  guarded(() => {
    restoreDuplicates(null);
    for (const p of mine) claude(["plugin", "uninstall", p.id, "--scope", "project"]);
    if (st.lemo) claude(["plugin", "uninstall", LEMO.id, "--scope", "project"]);
    // Remove only meshal's own declarations from this project's settings (other projects are untouched).
    const s = readJson(settingsFile(), null);
    if (s) {
      for (const k of ["extraKnownMarketplaces", "enabledPlugins"]) {
        if (!s[k]) continue;
        for (const sub of Object.keys(s[k])) if (OWN(k, sub)) delete s[k][sub];
        if (!Object.keys(s[k]).length) delete s[k];
      }
      writeJson(settingsFile(), s);
    }
  });
  fs.rmSync(stateFile(), { force: true });
  say(`✓ MESHAL removed from this project (${mine.length} plugins). Backup of the previous settings: .claude/settings.json.meshal-backup`);
}

function status() {
  const cx = CX.state(project());
  if (cx) say(`Codex:    MESHAL ${cx.version} · ${cx.plugins.length - (cx.off || []).length} plugins on (.codex/config.toml)`);
  team(["status"], { optional: true });
  if (!pinnedVersion() && cx) return;
  requireClaude();
  const pinned = pinnedVersion();
  const all = tags();
  const latest = all.at(-1);
  say(`Project:  ${project()}`);
  say(`MESHAL:   ${pinned || "not enabled"}${pinned && latest && pinned !== latest ? `   (update available: ${latest})` : pinned ? "   (latest)" : ""}`);
  if (!pinned) return;
  const mine = new Map(installedHere().map((p) => [p.id.split("@")[0], p]));
  const latestCat = catalogAt(latest);
  const ver = (p) => p.version || (p.source?.sha ? p.source.sha.slice(0, 12) : "-");
  const newest = new Map(latestCat.plugins.map((p) => [p.name, ver(p)]));
  const needs = latestCat.meta.needs || {}, optIn = latestCat.meta.optIn || {};
  const rows = [["SKILL / PLUGIN", "INSTALLED", "STATE", "LATEST", "NEEDS TO WORK"]];
  for (const [n, v] of [...newest].sort()) {
    const p = mine.get(n);
    const upd = p && !String(p.version).startsWith(v) && !v.startsWith(String(p.version)) ? "  ← update" : "";
    rows.push([n, p ? p.version : "-", p ? (p.enabled ? "on" : "off") : (n in optIn ? "opt-in" : "not added"), v + upd, needs[n] ? needs[n].split(";")[0] : ""]);
  }
  for (const [n, p] of mine) if (!newest.has(n)) rows.push([n, p.version, p.enabled ? "on" : "off", "(removed upstream)", ""]);
  const w = rows[0].map((_, i) => Math.max(...rows.map((r) => String(r[i]).length)));
  for (const r of rows) say("  " + r.map((c, i) => String(c).padEnd(w[i])).join("  "));
  const st = readJson(stateFile(), {});
  if (st.lemo) say("  lemo-opuscar@lemolab: added (non-commercial only)");
}

function versions() {
  const all = tags();
  const pinned = pinnedVersion();
  say(all.map((t) => (t === pinned ? `* ${t}  (this project)` : `  ${t}`)).join("\n") || "no versions yet");
}

// ---------- doctor ----------
function doctor() {
  const problems = [], notes = [];
  const ok = (m) => say(`  ✓ ${m}`);
  const bad = (m) => { problems.push(m); say(`  ✗ ${m}`); };
  const warn = (m) => { notes.push(m); say(`  ! ${m}`); };
  const root = project();
  const lib = readJson(path.join(root, ".claude-plugin", "marketplace.json"), null)?.name === MP;
  const cv = run("claude", ["--version"]);
  cv.status === 0 ? ok(`Claude Code ${cv.stdout.trim()}`) : bad("Claude Code is not installed");
  if (lib) doctorLibrary(root, ok, bad, warn); else doctorProject(ok, bad, warn);
  say(problems.length ? `\n✗ ${problems.length} problem(s)` : `\n✓ healthy${notes.length ? ` (${notes.length} note(s))` : ""}`);
  process.exit(problems.length ? 1 : 0);
}
function guardSelfTest(guard) {
  const cases = [["npx skills add a/b", 2], ["agent-reach login x", 2], ["npx freellmapi launch", 2], ["git status", 0], ["claude plugin install x@other", 2]];
  return cases.every(([c, want]) => run("node", [guard], { input: JSON.stringify({ tool_input: { command: c }, cwd: os.tmpdir() }) }).status === want);
}
function doctorProject(ok, bad, warn) {
  const s = readJson(settingsFile(), undefined);
  if (s === undefined && fs.existsSync(settingsFile())) return bad(".claude/settings.json is not valid JSON");
  const pinned = pinnedVersion();
  if (!pinned) return bad("MESHAL is not enabled in this project (meshal enable)");
  ok(`project pinned to MESHAL ${pinned}`);
  const all = tags();
  all.includes(pinned) ? ok("pinned version exists in the library") : bad(`pinned version ${pinned} no longer exists`);
  const mine = installedHere();
  const core = mine.find((p) => p.id === `${CORE}@${MP}`);
  core?.enabled ? ok(`meshal-core ${core.version} installed and on`) : bad("meshal-core (safety rules) is missing or off: run meshal on meshal-core");
  for (const p of mine) fs.existsSync(p.installPath) ? null : bad(`${p.id}: installed files missing (${p.installPath}); run meshal update --to ${pinned}`);
  ok(`${mine.length} MESHAL plugins installed for this project (${mine.filter((p) => p.enabled).length} on)`);
  if (core && fs.existsSync(path.join(core.installPath, "hooks", "guard.mjs"))) {
    guardSelfTest(path.join(core.installPath, "hooks", "guard.mjs")) ? ok("safety guard blocks unsafe commands (self-test)") : bad("safety guard self-test failed");
  }
  const has = (c) => run("sh", ["-c", `command -v ${c} || test -x "$HOME/.local/bin/${c}"`]).status === 0;
  has("skillspector") ? ok("skillspector installed") : warn("skillspector not installed yet (installs in the background at session start)");
  if (mine.some((p) => p.id === `agent-reach@${MP}` && p.enabled)) has("agent-reach") ? ok("agent-reach installed") : warn("agent-reach not installed yet (installs at session start)");
  const forbidden = ["model", "apiKeyHelper", "env"].filter((k) => s && k in s);
  const backup = readJson(path.join(project(), ".claude", "settings.json.meshal-backup"), null);
  if (backup) forbidden.every((k) => JSON.stringify(backup[k]) === JSON.stringify(s[k])) ? ok("model, API key and env settings unchanged by MESHAL") : bad("model/API key/env settings differ from the pre-MESHAL backup");
  // The same plugin enabled from another catalog (official, claude.ai-synced) loads its skills and tools twice.
  const every = JSON.parse(run("claude", ["plugin", "list", "--json"], { cwd: project() }).stdout || "[]");
  const ours = new Set(mine.filter((p) => p.enabled).map((p) => p.id.split("@")[0]));
  for (const p of every) {
    const [name, market] = p.id.split("@");
    if (market !== MP && ours.has(name) && p.enabled) warn(`${name} is also enabled from ${market}: skills and tools load twice; turn one off`);
  }
  const meta = catalogAt(pinned).meta || {};
  const needsLink = (n) => { const t = meta.needs?.[n] || ""; return !/^nothing/i.test(t) && /sign-in|token|api key/i.test(t); };
  const waiting = mine.filter((p) => p.enabled && needsLink(p.id.split("@")[0]));
  if (waiting.length) say(`  i plugins that need an account link to work fully: ${waiting.map((p) => p.id.split("@")[0]).join(", ")} (meshal status shows what each needs)`);
  if (all.at(-1) !== pinned) warn(`update available: ${all.at(-1)} (meshal update)`);
}
function doctorLibrary(root, ok, bad, warn) {
  say("Library checks (MESHAL repository)");
  const v = run("claude", ["plugin", "validate", ".", "--strict"], { cwd: root });
  v.status === 0 ? ok("marketplace manifest valid (claude plugin validate --strict)") : bad("marketplace manifest invalid:\n" + v.stdout + v.stderr);
  const catalog = readJson(path.join(root, ".claude-plugin", "marketplace.json"), { plugins: [] });
  const dirs = fs.readdirSync(path.join(root, "plugins")).filter((d) => fs.existsSync(path.join(root, "plugins", d, ".claude-plugin", "plugin.json")));
  const listed = new Set(catalog.plugins.map((p) => p.name));
  for (const d of dirs) if (!listed.has(d)) bad(`plugins/${d} is not in marketplace.json (node scripts/build-catalog.mjs)`);
  let valid = 0;
  for (const d of dirs) {
    const pdir = path.join(root, "plugins", d);
    const m = readJson(path.join(pdir, ".claude-plugin", "plugin.json"), {});
    const r = run("claude", ["plugin", "validate", pdir, "--strict"]);
    // Newer Claude Code warns that claude.ai (not Claude Code) refuses plugins with a bin/ folder. MESHAL is not
    // published on claude.ai, so that one warning is a note; any other warning still fails.
    const warnings = (r.stdout + r.stderr).match(/Found (\d+) warning/);
    const binOnly = r.status !== 0 && warnings?.[1] === "1" && /> bin: claude\.ai refuses/.test(r.stdout + r.stderr) && run("claude", ["plugin", "validate", pdir]).status === 0;
    if (binOnly) { warn(`plugins/${d}: has a bin/ folder (fine for Claude Code and Codex; claude.ai's plugin directory would refuse it)`); valid++; }
    else if (r.status !== 0) bad(`plugins/${d}: validation failed\n${(r.stdout + r.stderr).trim()}`); else valid++;
    const entry = catalog.plugins.find((p) => p.name === d);
    if (entry && entry.version !== m.version) bad(`plugins/${d}: version ${m.version} but marketplace.json says ${entry.version}`);
    if (!m.description || m.description.length < 15) bad(`plugins/${d}: description missing or broken`);
    // A licence file is required when the plugin redistributes third-party files (skills, agents, commands, hooks).
    const own = d === CORE || (m.keywords || []).includes("meshal-authored");
    const thirdParty = !own && ["skills", "agents", "commands", "hooks"].some((s) => fs.existsSync(path.join(pdir, s)));
    if (thirdParty && !fs.existsSync(path.join(pdir, "LICENSE"))) bad(`plugins/${d}: no LICENSE (required before redistributing)`);
    if (!own && !fs.existsSync(path.join(pdir, "UPSTREAM.md"))) warn(`plugins/${d}: no UPSTREAM.md (where it comes from and what MESHAL changed)`);
    for (const k of ["model", "env", "apiKeyHelper", "permissions"]) if (k in m) bad(`plugins/${d}: plugin.json sets "${k}" (model/key/permission settings are not allowed)`);
    const sk = path.join(pdir, "skills");
    if (fs.existsSync(sk)) for (const s of fs.readdirSync(sk)) {
      const md = path.join(sk, s, "SKILL.md");
      const name = fs.existsSync(md) ? (fs.readFileSync(md, "utf8").match(/^name:\s*["']?([^"'\n]+)/m) || [])[1]?.trim() : null;
      if (name !== s) bad(`plugins/${d}/skills/${s}: SKILL.md name "${name}" does not match its folder`);
      const walk = (p) => fs.readdirSync(p, { withFileTypes: true }).forEach((e) => { const f = path.join(p, e.name); if (e.isSymbolicLink()) bad(`symlink inside a plugin is not portable: ${path.relative(root, f)}`); else if (e.isDirectory()) walk(f); });
      walk(path.join(sk, s));
    }
    const hk = path.join(pdir, "hooks");
    if (fs.existsSync(hk)) for (const f of fs.readdirSync(hk)) {
      const fp = path.join(hk, f);
      if (f.endsWith(".mjs") && run("node", ["--check", fp]).status !== 0) bad(`${path.relative(root, fp)}: syntax error`);
      if (f.endsWith(".json")) { try { JSON.parse(fs.readFileSync(fp, "utf8")); } catch { bad(`${path.relative(root, fp)}: invalid JSON`); } }
    }
    const sc = path.join(pdir, "scripts");
    if (fs.existsSync(sc)) for (const f of fs.readdirSync(sc).filter((f) => f.endsWith(".sh"))) if (run("bash", ["-n", path.join(sc, f)]).status !== 0) bad(`plugins/${d}/scripts/${f}: syntax error`);
  }
  ok(`${valid}/${dirs.length} plugins pass claude plugin validate --strict`);
  const external = catalog.plugins.filter((p) => typeof p.source === "object");
  for (const p of external) if (!/^[0-9a-f]{40}$/.test(p.source.sha || "")) bad(`${p.name}: external source is not pinned to a full commit sha`);
  if (external.length) ok(`${external.length} external plugins pinned to exact commits`);
  const meta = readJson(path.join(root, "catalog", "meta.json"), null);
  if (meta) {
    const known = new Set(catalog.plugins.map((p) => p.name));
    for (const [prof, list] of Object.entries(meta.profiles || {})) for (const n of list) if (!known.has(n)) bad(`profile ${prof}: unknown plugin ${n}`);
    for (const [prof, list] of Object.entries(meta.profiles || {})) for (const n of list) if (n in (meta.optIn || {})) bad(`profile ${prof} includes opt-in plugin ${n}; opt-in plugins are added only on request`);
    ok(`profiles valid: ${Object.keys(meta.profiles || {}).join(", ")}`);
  }
  const guard = path.join(root, "plugins", CORE, "hooks", "guard.mjs");
  guardSelfTest(guard) ? ok("safety guard self-test passed") : bad("safety guard self-test failed");
  for (const l of fs.readdirSync(path.join(root, ".agents", "skills"))) {
    if (!fs.existsSync(path.join(root, ".agents", "skills", l, "SKILL.md"))) bad(`.agents/skills/${l}: broken compatibility link`);
  }
  ok("compatibility links in .agents/skills resolve");
  const last = run("git", ["describe", "--tags", "--abbrev=0", "--match", "v*"], { cwd: root }).stdout.trim();
  if (last) {
    const changed = run("git", ["diff", "--name-only", last, "--", "plugins"], { cwd: root }).stdout.split("\n").filter(Boolean);
    const touched = [...new Set(changed.map((f) => f.split("/")[1]))];
    for (const d of touched) {
      const then = run("git", ["show", `${last}:plugins/${d}/.claude-plugin/plugin.json`], { cwd: root });
      const now = readJson(path.join(root, "plugins", d, ".claude-plugin", "plugin.json"), null);
      if (then.status === 0 && now && JSON.parse(then.stdout).version === now.version) warn(`plugins/${d} changed since ${last} but its version was not bumped`);
    }
  }
}

// ---------- library-only: add a skill, cut a release ----------
function inLibrary() { if (readJson(path.join(project(), ".claude-plugin", "marketplace.json"), null)?.name !== MP) fail("run this inside the MESHAL repository"); return project(); }
function addSkill({ rest, flags }) {
  const root = inLibrary();
  const [src, skill] = rest;
  if (!src || !skill || skill === "*") fail("usage: meshal add-skill <owner/repo> <skill-name> [--reviewed \"reason\"] [--category name]");
  if (fs.existsSync(path.join(root, "plugins", skill))) fail(`plugins/${skill} already exists; existing skills are never replaced`);
  // 1. Scan with SkillSpector and install the files (mandatory scan; see scripts/safe-install-skill.sh)
  const args = [path.join(root, "scripts", "safe-install-skill.sh"), src, skill, ...(flags.reviewed ? ["--reviewed", String(flags.reviewed)] : [])];
  const r = run("bash", args, { cwd: root, stdio: "inherit" });
  if (r.status !== 0) process.exit(r.status || 1);
  // 2. Licence check before redistribution
  const url = /^https?:|^git@/.test(src) ? src : `https://github.com/${src}`;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "meshal-lic-"));
  let spdx = null, licText = null;
  try {
    run("git", ["clone", "-q", "--depth", "1", "--filter=blob:none", "--no-checkout", url, tmp]);
    const files = run("git", ["-C", tmp, "ls-tree", "--name-only", "HEAD"]).stdout.split("\n");
    const lf = files.find((f) => /^(LICEN[CS]E|COPYING)(\.|$)/i.test(f));
    const skillDir = path.join(root, ".agents", "skills", skill);
    const inSkill = ["LICENSE.txt", "LICENSE", "LICENSE.md"].map((f) => path.join(skillDir, f)).find((f) => fs.existsSync(f));
    licText = inSkill ? fs.readFileSync(inSkill, "utf8") : lf ? run("git", ["-C", tmp, "show", `HEAD:${lf}`]).stdout : null;
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  const known = [[/MIT License/i, "MIT"], [/Apache License[\s\S]{0,40}Version 2\.0/i, "Apache-2.0"], [/BSD 3-Clause|Redistributions of source code must retain[\s\S]*Neither the name/i, "BSD-3-Clause"], [/BSD 2-Clause/i, "BSD-2-Clause"], [/ISC License/i, "ISC"], [/Mozilla Public License[\s\S]{0,20}2\.0/i, "MPL-2.0"], [/This is free and unencumbered software released into the public domain/i, "Unlicense"]];
  if (licText) for (const [re, id] of known) if (re.test(licText)) { spdx = id; break; }
  if (!spdx || /non-?commercial|CC-BY-NC/i.test(licText || "")) {
    fail(`licence of ${src} is ${licText ? "not a recognised redistribution-friendly licence" : "missing"}; the skill stays in .agents/skills only and is NOT packaged for other projects. Ask the owner how to proceed.`);
  }
  // 3. Package as its own plugin (files unchanged), leave a compatibility link, rebuild the catalog
  const pdir = path.join(root, "plugins", skill);
  fs.mkdirSync(path.join(pdir, "skills"), { recursive: true });
  fs.mkdirSync(path.join(pdir, ".claude-plugin"), { recursive: true });
  run("git", ["mv", `.agents/skills/${skill}`, `plugins/${skill}/skills/${skill}`], { cwd: root });
  if (fs.existsSync(path.join(root, ".agents", "skills", skill))) fs.renameSync(path.join(root, ".agents", "skills", skill), path.join(pdir, "skills", skill));
  fs.symlinkSync(`../../plugins/${skill}/skills/${skill}`, path.join(root, ".agents", "skills", skill));
  const md = fs.readFileSync(path.join(pdir, "skills", skill, "SKILL.md"), "utf8");
  const desc = (spawnSync("python3", ["-I", "-c", "import sys,yaml; print(' '.join(str(yaml.safe_load(sys.stdin.read().split('---')[1])['description']).split()))"], { input: md, encoding: "utf8" }).stdout || "").trim();
  const owner = src.replace(/^https:\/\/github\.com\//, "").split("/")[0];
  writeJson(path.join(pdir, ".claude-plugin", "plugin.json"), {
    name: skill, version: "1.0.0", description: desc.length > 300 ? desc.slice(0, 297).replace(/\s+\S*$/, "") + "..." : desc,
    author: { name: owner, url: `https://github.com/${owner}` }, homepage: url.replace(/\.git$/, ""), repository: url.replace(/\.git$/, ""),
    license: spdx, keywords: ["meshal", flags.category || "other"],
  });
  fs.writeFileSync(path.join(pdir, "LICENSE"), licText);
  fs.writeFileSync(path.join(pdir, "UPSTREAM.md"), `# ${skill}\n\nRedistributed unchanged from ${url} under the ${spdx} licence (see LICENSE).\n`);
  run("node", [path.join(root, "scripts", "build-catalog.mjs")], { cwd: root, stdio: "inherit" });
  say(`✓ ${skill} packaged as a MESHAL plugin (${spdx}). Next: meshal doctor, then meshal release <next version>.`);
}
function release({ rest, flags }) {
  const root = inLibrary();
  const version = rest[0];
  if (!version || semver(version).length !== 3) fail("usage: meshal release vX.Y.Z [--push]");
  const existing = run("git", ["tag", "--list", "v*"], { cwd: root }).stdout.split("\n").filter(Boolean);
  if (existing.includes(version)) fail(`${version} already exists`);
  if (existing.length && cmpVer(version, existing.sort(cmpVer).at(-1)) <= 0) fail(`${version} must be newer than ${existing.at(-1)}`);
  const d = run(process.execPath, [path.join(root, "bin", "meshal.mjs"), "doctor"], { cwd: root, encoding: "utf8" });
  if (d.status !== 0) fail("doctor found problems; fix them before releasing:\n" + d.stdout);
  run("node", [path.join(root, "scripts", "build-catalog.mjs"), version.slice(1)], { cwd: root });
  const log = path.join(root, "CHANGELOG.md");
  const prev = fs.existsSync(log) ? fs.readFileSync(log, "utf8") : "# Changelog\n";
  const notes = flags.notes ? String(flags.notes) : "See the commit history for details.";
  fs.writeFileSync(log, prev.replace(/^# Changelog\n/, `# Changelog\n\n## ${version} (${new Date().toISOString().slice(0, 10)})\n\n${notes}\n`));
  run("git", ["add", "-A", ".claude-plugin", "plugins", "CHANGELOG.md", ".agents", ".claude/skills", "skills-lock.json", "docs/skill-scans"], { cwd: root });
  const c = run("git", ["commit", "-q", "-m", `Release ${version}`], { cwd: root });
  if (c.status !== 0) fail("git commit failed: " + c.stderr);
  run("git", ["tag", "-a", version, "-m", `MESHAL ${version}`], { cwd: root });
  say(`✓ ${version} committed and tagged.`);
  if (flags.push) {
    const p = run("git", ["push", "origin", "HEAD", version], { cwd: root, stdio: "inherit" });
    if (p.status !== 0) fail("push failed; the release exists locally only");
    say(`✓ pushed. Projects get it with: meshal update`);
  } else say(`  push it: git push origin HEAD ${version}`);
}

// ---------- team (plugins/meshal-team): Claude Code + Codex working as one team ----------
function teamCli() {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const found = [path.join(here, "..", "plugins", "meshal-team", "cli", "team.mjs")];
  for (const cache of [path.join(os.homedir(), ".claude", "plugins", "cache", MP, "meshal-team"), path.join(process.env.CODEX_HOME || path.join(os.homedir(), ".codex"), "plugins", "cache", MP, "meshal-team")]) {
    try { for (const v of fs.readdirSync(cache).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))) found.push(path.join(cache, v, "cli", "team.mjs")); } catch {}
  }
  return found.find((f) => fs.existsSync(f));
}
function team(argv, { optional = false } = {}) {
  const cli = teamCli();
  if (!cli) { if (optional) return; fail("the meshal-team plugin is not available: meshal on meshal-team [--target both]"); }
  if (optional && run("git", ["rev-parse", "--git-dir"], { cwd: project() }).status !== 0) return;
  const r = spawnSync(process.execPath, [cli, ...argv], { cwd: process.cwd(), stdio: optional ? "pipe" : "inherit", encoding: "utf8" });
  if (optional) { if (r.status === 0 && r.stdout) process.stdout.write(r.stdout); return; }
  if (!optional && r.status) process.exitCode = r.status;
}
const TEAM = ["start", "pause", "resume", "stop", "quality", "usage", "progress", "tasks", "task", "mode", "agent", "team"];

function help() {
  say(`meshal: use the MESHAL skill library in this project (official Claude Code plugins)

In any project:
  enable [--profile all|exec-ai|dev|design|media|security|research|minimal] [--only a,b] [--version vX.Y.Z] [--opt-in] [--with-lemo]
  (profiles come from the library version; opt-in plugins (cost or conflict) need --opt-in)
  on <skill...> [--opt-in]  turn a skill or plugin on (adds it if needed)
  off <skill...>         turn a skill off in this project only
  status                 skills here, versions, on/off, updates available
  update [--to vX.Y.Z]   move this project to the newest (or a given) version
  rollback [vX.Y.Z]      move this project back (default: the previous version)
  versions               list library versions
  doctor                 health and compatibility checks
  disable                remove MESHAL from this project (keeps everything else)
  --target claude|codex|both   which agent(s): enable defaults to claude; other commands act on every agent enabled here

Claude Code + Codex as one team (plugin meshal-team; works in Claude Code, Codex or a terminal):
  start ["goal"] [--mode economy|balanced|performance|max-quality|adaptive] [--only claude|codex] [--detach]
  progress [--scan] · tasks · task "title" [--files ..] · quality [--base REF] · usage [day|week|month]
  pause · resume · stop ["reason"] · mode <name> · agent <claude|codex> [on|off] [--plan ...] · team doctor

In the MESHAL repository:
  add-skill <owner/repo> <skill> [--reviewed "reason"] [--category name]
  release vX.Y.Z [--notes "..."] [--push]
  doctor`);
}

const [cmd, ...argv] = process.argv.slice(2);
const opts = parseFlags(argv);
const table = { enable, on: (o) => toggle(true, o), off: (o) => toggle(false, o), status, list: status, update, rollback, versions, doctor, disable, "add-skill": addSkill, release, help, "--help": help, "-h": help };
try {
  if (TEAM.includes(cmd)) team(cmd === "team" ? argv : [cmd === "task" ? "add" : cmd, ...argv]);
  else (table[cmd] || help)(opts);
} catch (e) {
  if (!(e instanceof MeshalError)) throw e;
  console.error(`✗ ${e.message}`);
  process.exit(1);
}
