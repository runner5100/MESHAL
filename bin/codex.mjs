// MESHAL for OpenAI Codex, per project, with Codex's own official mechanisms only:
//   .codex/config.toml  [marketplaces.meshal] (git source pinned to a tag) + [plugins."<name>@meshal"] enabled
//   codex plugin marketplace upgrade meshal   (clones that tag and installs the enabled plugins)
// Codex reads project config only in a project the owner trusted in Codex; meshal never marks a project trusted.
// meshal owns one marked block at the end of .codex/config.toml and never touches anything else in the file.
import fs from "node:fs";
import path from "node:path";
import { spawnSync as rawSpawnSync } from "node:child_process";
import { resolveBin } from "../plugins/meshal-team/lib/spawnbin.mjs";
// resolveBin: on Windows, npm installs codex as a .cmd shim that Node cannot start without a shell.
const spawnSync = (cmd, args, opts = {}) => { const b = resolveBin(cmd); return rawSpawnSync(b.cmd, [...b.pre, ...args], { ...opts, ...(b.shell ? { shell: true } : {}) }); };

const BEGIN = "# >>> MESHAL (managed by `meshal`; edit with meshal on/off/update/rollback) >>>";
const END = "# <<< MESHAL <<<";
// Plugins whose content is Claude-only (commands/agents/LSP/Claude transcript format), verified in docs/CODEX.md.
// Library versions with catalog/meta.json "targets" override this list.
export const CODEX_UNSUPPORTED = ["feature-dev", "pr-review-toolkit", "typescript-lsp", "ralph-loop", "automation-recommender"];

const file = (project) => path.join(project, ".codex", "config.toml");
const stateFile = (project) => path.join(project, ".codex", "meshal.json");
const readState = (project) => { try { return JSON.parse(fs.readFileSync(stateFile(project), "utf8")); } catch { return null; } };
const writeState = (project, s) => { fs.mkdirSync(path.dirname(stateFile(project)), { recursive: true }); fs.writeFileSync(stateFile(project), JSON.stringify(s, null, 2) + "\n"); };

export function codexInstalled() { return spawnSync("codex", ["--version"], { encoding: "utf8" }).status === 0; }
export function codexSupported(name, meta = {}) {
  const t = meta.targets?.[name];
  return t ? t.includes("codex") : !CODEX_UNSUPPORTED.includes(name);
}

function split(text) {
  const a = text.indexOf(BEGIN), b = text.indexOf(END);
  if (a === -1 || b === -1) return { outside: text, inside: "" };
  return { outside: (text.slice(0, a) + text.slice(b + END.length)).replace(/\n{3,}/g, "\n\n"), inside: text.slice(a, b) };
}
// Tables meshal would define must not also be defined by the owner (TOML forbids duplicates).
function conflicts(outside, names) {
  const own = [/^\s*\[marketplaces\.meshal\]/m, /^\s*\[mcp_servers\.meshal-github\]/m, ...names.map((n) => new RegExp(`^\\s*\\[plugins\\."${n}@meshal"`, "m"))];
  return own.filter((rx) => rx.test(outside)).map((rx) => rx.source);
}

export function block({ source, version, plugins, off = [] }) {
  const L = [BEGIN, "[marketplaces.meshal]", 'source_type = "git"', `source = ${JSON.stringify(source)}`, `ref = ${JSON.stringify(version)}`, ""];
  for (const n of plugins) L.push(`[plugins."${n}@meshal"]`, `enabled = ${off.includes(n) ? "false" : "true"}`, "");
  if (plugins.includes("github") && !off.includes("github")) {
    // Codex plugin MCP files cannot read a token from an environment variable; Codex's own MCP config can.
    // The token stays in the owner's environment (GITHUB_PERSONAL_ACCESS_TOKEN); it is never copied anywhere.
    L.push(`[plugins."github@meshal".mcp_servers.github]`, "enabled = false", "",
      "[mcp_servers.meshal-github]", 'url = "https://api.githubcopilot.com/mcp/readonly"', 'bearer_token_env_var = "GITHUB_PERSONAL_ACCESS_TOKEN"', "");
  }
  L.push(END);
  return L.join("\n");
}

// Write the block (always last in the file, so no owner key can fall into a MESHAL table) and let Codex install.
export function apply(project, { source, version, plugins, off = [], remember = plugins, profile, say = console.log, install = true }) {
  const f = file(project);
  const text = fs.existsSync(f) ? fs.readFileSync(f, "utf8") : "";
  const { outside } = split(text);
  const bad = conflicts(outside, plugins);
  if (bad.length) throw new Error(`.codex/config.toml already defines MESHAL tables outside meshal's block (${bad.join(", ")}); remove them, then retry`);
  const backup = text;
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, `${outside.replace(/\s*$/, "")}${outside.trim() ? "\n\n" : ""}${block({ source, version, plugins, off })}\n`);
  writeState(project, { version, plugins: remember, off, source, profile: profile ?? readState(project)?.profile ?? null, updated: new Date().toISOString(), history: [...(readState(project)?.history || []), { version, at: new Date().toISOString() }].slice(-20) });
  if (!install) return { ok: true, installed: false };
  if (!codexInstalled()) { say("  Codex CLI not found: the configuration is written; Codex installs the plugins the next time it refreshes marketplaces (or run: codex plugin marketplace upgrade meshal)"); return { ok: true, installed: false }; }
  const r = spawnSync("codex", ["plugin", "marketplace", "upgrade", "meshal"], { cwd: project, encoding: "utf8", timeout: 300000 });
  const out = `${r.stdout}${r.stderr}`.split("\n").filter((l) => !/^WARNING|^\s+\d+: |Stack backtrace/.test(l)).join("\n").trim();
  if (r.status !== 0) {
    if (/not .*configured|No plugin marketplaces in scope|not found/i.test(out)) {
      say("  ! Codex does not load this project's settings yet: open Codex in this folder (the Codex panel in VS Code, or codex in a terminal) and accept \"trust this project\", then run: meshal update --target codex");
      writeState(project, { ...readState(project), installed: false });
      return { ok: true, installed: false, trust: false };
    }
    fs.writeFileSync(f, backup); // undo: leave the file as it was
    throw new Error(`codex plugin marketplace upgrade failed; .codex/config.toml restored.\n${out}`);
  }
  writeState(project, { ...readState(project), installed: true });
  return { ok: true, installed: true };
}

export function remove(project) {
  const f = file(project);
  if (!fs.existsSync(f)) return false;
  const { outside, inside } = split(fs.readFileSync(f, "utf8"));
  if (!inside) return false;
  fs.writeFileSync(f, outside.replace(/\s*$/, "\n"));
  fs.rmSync(stateFile(project), { force: true });
  return true;
}
export const state = readState;
