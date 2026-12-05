#!/usr/bin/env node
// memory: the command line for persistent-project-memory. No network, no model calls.
//   node memory.mjs <command> [args] [--flags]       (run inside the project; see `help`)
import fs from "node:fs";
import path from "node:path";
import * as M from "../lib/core.mjs";

const argv = process.argv.slice(2);
const flags = {}, rest = [];
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a.startsWith("--")) { const k = a.slice(2); flags[k] = argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[++i] : true; } else rest.push(a);
}
const [cmd, ...args] = rest;
const root = M.findRoot(flags.cwd || process.cwd());
const sid = flags.session || M.sessionId();
Object.assign(M.ctx, M.detectAgent());
process.stdout.on("error", (e) => { if (e.code === "EPIPE") process.exit(0); throw e; }); // e.g. `memory search x | head -1`
const out = (s) => process.stdout.write(s.endsWith("\n") ? s : s + "\n");
const die = (s, code = 1) => { process.stderr.write(`✗ ${s}\n`); process.exit(code); };
const need = () => { if (!M.isInitialized(root)) die("project memory is not initialized here: memory init"); };
const list = (v) => (v && v !== true ? String(v).split(/\s*;\s*/).filter(Boolean) : []);
function write(ev) {
  try { return M.append(root, sid, ev); } catch (e) { if (e.code === "SECRET") die(`${e.message}. Nothing was stored. Describe it without the secret (e.g. "API key stored in Vercel env var X").`, 3); throw e; }
}
const find = (id) => M.state(root).items.get(id) || die(`no item ${id}`);
const after = (msg) => { M.rebuild(root, sid); out(msg); };

const ADD = {
  requirement: (t) => ({ text: t, title: t, status: flags.status || "active" }),
  decision: (t) => ({ title: t, why: flags.why || die("a decision needs --why"), alternatives: flags.alternatives, status: "active", supersedes: flags.supersedes }),
  rejected: (t) => ({ title: t, why: flags.why || die("a rejected idea needs --why") }),
  preference: (t) => ({ text: t, title: t }),
  feature: (t) => ({ title: t, status: flags.status || "planned" }),
  task: (t) => ({ title: t, status: flags.status || "todo", weight: flags.weight ? Number(flags.weight) : undefined, feature: flags.feature }),
  bug: (t) => ({ title: t, cause: flags.cause, fix: flags.fix, status: flags.status || (flags.fix ? "fixed" : "open") }),
  architecture: (t) => ({ text: t, title: t, area: flags.area || "general" }),
  integration: (t) => ({ title: t, purpose: flags.purpose, config: flags.config }),
  file: (t) => ({ path: t, title: t, role: flags.role || die("a file needs --role") }),
  idea: (t) => ({ text: t, title: t, status: "deferred" }),
};
const ALIAS = { req: "requirement", pref: "preference", arch: "architecture", int: "integration", dec: "decision", reject: "rejected" };

const commands = {
  init() {
    try { M.init(root); } catch (e) { die(e.message, 2); } M.rebuild(root, sid, { handoff: true, reason: "init" });
    out(`✓ project memory ready in ${path.relative(process.cwd(), M.memDir(root)) || M.DIR} (project id ${M.identity(root).id}). Commit ${M.DIR}/ with the project to share it across devices.`);
  },
  add() {
    need();
    const type = ALIAS[args[0]] || args[0];
    const text = args.slice(1).join(" ").trim();
    if (!ADD[type]) die(`usage: memory add <${Object.keys(ADD).join("|")}> "<text>" [--why ...]`);
    if (!text) die("missing text");
    if (type === "preference" && flags.global) {
      try { const g = M.addGlobalPref(text); return out(`✓ global preference ${g.id} (shared with all projects on this machine)`); }
      catch (e) { die(e.message, 3); }
    }
    const fields = Object.fromEntries(Object.entries(ADD[type](text)).filter(([, v]) => v !== undefined));
    const ev = write({ type, id: M.newId(type), ...fields });
    if (type === "decision" && fields.supersedes) write({ type: "update", id: fields.supersedes, fields: { status: "superseded", supersededBy: ev.id } });
    after(`✓ ${type} ${ev.id}`);
  },
  set() {
    need();
    const [id] = args; find(id);
    const fields = { ...flags }; delete fields.cwd; delete fields.session;
    if (!Object.keys(fields).length) die("usage: memory set <id> --status done [--fix ...]");
    write({ type: "update", id, fields }); after(`✓ ${id} updated`);
  },
  done() { need(); for (const id of args) { find(id); write({ type: "update", id, fields: { status: args.length && M.state(root).items.get(id).type === "bug" ? "fixed" : "done" } }); } after(`✓ done: ${args.join(", ")}`); },
  doing() { need(); for (const id of args) { find(id); write({ type: "update", id, fields: { status: "doing" } }); } after(`✓ doing: ${args.join(", ")}`); },
  next() { need(); const t = args.join(" ").trim() || die("usage: memory next \"<next step>\""); write({ type: "next", id: M.newId("next"), text: t }); after("✓ next step recorded"); },
  current() {
    need();
    const t = args.join(" ").trim() || die("usage: memory current \"<task>\" [--done \"a; b\"] [--pending \"c; d\"]");
    write({ type: "current", id: M.newId("current"), task: t, done: list(flags.done), pending: list(flags.pending) }); after("✓ current work recorded");
  },
  project() {
    need();
    const keys = Object.keys(flags).filter((k) => !["cwd", "session"].includes(k));
    if (!keys.length) die("usage: memory project --vision \"...\" [--goal \"...\"] [--audience \"...\"] [--summary \"...\"]");
    for (const k of keys) write({ type: "project", key: k, text: String(flags[k]) });
    after(`✓ project: ${keys.join(", ")}`);
  },
  merge() { need(); const [keep, drop] = args; find(keep); find(drop); write({ type: "merge", id: drop, into: keep }); after(`✓ ${drop} merged into ${keep}`); },
  status() {
    need();
    const st = M.state(root), pr = M.progress(st), r = M.reality(root), d = M.doctor(root);
    const count = (t) => st.active.filter((i) => i.type === t).length;
    let hand = "-"; try { hand = (fs.readFileSync(path.join(M.memDir(root), "HANDOFF.md"), "utf8").match(/at=(\S+)/) || [])[1]; } catch {}
    out([`Project memory: ${M.identity(root).name} (${M.identity(root).id})`,
      `Progress: ${pr.percent}% (${pr.done}/${pr.total} tasks)  ·  next: ${M.nextStep(st) || "not set"}`,
      `Active: ${count("task")} tasks, ${count("decision")} decisions, ${count("requirement")} requirements, ${count("bug")} bugs, ${count("architecture") + count("integration") + count("file")} architecture items, ${count("idea")} ideas`,
      `Stored: ${d.stats.events} events in ${d.stats.logs} session logs; ${d.stats.archived} archived/forgotten`,
      `Handoff: ${hand}  ·  git: ${r.git ? `${r.branch}@${r.head}` : "no git"}${r.memoryDirty ? "  ·  memory has uncommitted changes" : ""}`,
      `Health: ${d.problems.length ? `${d.problems.length} problem(s)` : "ok"}${d.warnings.length ? `, ${d.warnings.length} warning(s) (memory doctor)` : ""}`,
      `Session start budget: ${M.startContext(root).length}/${M.config(root).maxStartChars} characters`].join("\n"));
  },
  save() {
    need();
    if (flags.task) write({ type: "current", id: M.newId("current"), task: String(flags.task), done: list(flags.done), pending: list(flags.pending) });
    if (flags.next) write({ type: "next", id: M.newId("next"), text: String(flags.next) });
    const f = M.flush(root, sid);
    M.rebuild(root, sid, { handoff: true, reason: "save" });
    out(`✓ memory saved (${f.files.length} changed file(s), ${f.tests.length} test result(s) recorded; HANDOFF.md updated).${M.reality(root).memoryDirty ? `\n  Not committed yet: git add ${M.DIR} && git commit -m "Update project memory"` : ""}`);
  },
  resume() { need(); M.rebuild(root, sid); out(M.startContext(root, { source: "resume-command" }).replace(/^<project-memory[^>]*>\n/, "").replace(/<\/project-memory>$/, "")); },
  search() {
    need();
    const q = args.join(" ").trim() || die("usage: memory search <words> [--type decision] [--all]");
    const res = M.search(root, q, { all: !!flags.all, type: flags.type, limit: Number(flags.limit) || 10 });
    if (!res.length) return out(`no match for "${q}"${flags.all ? "" : " (add --all to include archived items)"}`);
    for (const { i } of res) out(`${i.id} [${i.type}${i.status ? `, ${i.status}` : ""}${i.archived ? ", archived" : ""}] ${i.title || i.text || i.path}${i.why ? `\n    why: ${i.why}` : ""}${i.cause ? `\n    cause: ${i.cause}` : ""}${i.fix ? `\n    fix: ${i.fix}` : ""}  (${(i.created || "").slice(0, 10)})`);
  },
  review() {
    need();
    const type = ALIAS[args[0]] || args[0];
    const st = M.state(root);
    const pool = st.active.filter((i) => !type || i.type === type);
    if (!pool.length) return out("nothing stored" + (type ? ` for ${type}` : ""));
    for (const t of Object.keys(M.TYPES)) {
      const xs = pool.filter((i) => i.type === t); if (!xs.length) continue;
      out(`\n## ${M.TYPES[t].title} (${xs.length})`);
      for (const i of xs.slice(-(Number(flags.limit) || 25))) out(`- ${i.id} ${i.title || i.text || i.path}${i.status ? ` — ${i.status}` : ""} (${(i.updated || i.created || "").slice(0, 10)})`);
    }
  },
  archive() {
    need();
    const st = M.state(root);
    let ids = args;
    if (!ids.length) {
      const days = Number(flags["older-than"] || M.config(root).archiveAfterDays);
      const cut = new Date(Date.now() - days * 864e5).toISOString();
      ids = st.active.filter((i) => (i.updated || i.created) < cut && ((i.type === "task" && ["done", "dropped"].includes(i.status)) || (i.type === "bug" && i.status === "fixed") || (i.type === "decision" && i.status === "superseded") || (i.type === "requirement" && i.status === "done"))).map((i) => i.id);
    }
    for (const id of ids) { find(id); write({ type: "archive", id }); }
    after(`✓ archived ${ids.length} item(s); they stay in archive/ARCHIVE.md and memory search --all`);
  },
  forget() {
    need();
    const [id] = args; const it = find(id);
    if (flags.purge) {
      // Remove the item's content from every log line (for secrets stored by mistake); keep a content-free tombstone.
      const dir = path.join(M.memDir(root), "log");
      for (const f of fs.readdirSync(dir).filter((f) => f.endsWith(".jsonl"))) {
        const p = path.join(dir, f);
        const lines = fs.readFileSync(p, "utf8").split("\n");
        const kept = lines.map((l) => { try { const e = JSON.parse(l); return e.id === id ? JSON.stringify({ v: 1, ts: e.ts, sid: e.sid, project: e.project, type: e.type === "update" ? "update" : e.type, id, title: "(purged)", fields: e.type === "update" ? {} : undefined }) : l; } catch { return l; } });
        fs.writeFileSync(p, kept.join("\n"));
      }
    }
    write({ type: "forget", id });
    after(`✓ ${id} (${it.type}) removed from active memory${flags.purge ? " and its content purged from the log (rewrite git history yourself if it was already pushed)" : "; it stays in the log history"}`);
  },
  doctor() {
    need();
    if (flags.fix) M.rebuild(root, sid);
    const d = M.doctor(root);
    for (const p of d.problems) out(`✗ ${p}`);
    for (const w of d.warnings) out(`! ${w}`);
    out(`${d.problems.length ? "✗" : "✓"} ${d.stats.events} events, ${d.stats.active} active items, ${d.stats.logs} session logs; ${d.problems.length} problem(s), ${d.warnings.length} warning(s)`);
    process.exit(d.problems.length ? 1 : 0);
  },
  rebuild() { need(); M.rebuild(root, sid); out("✓ views rebuilt from the log"); },
  global() {
    const sub = args[0];
    if (sub === "add") { try { const g = M.addGlobalPref(args.slice(1).join(" ")); out(`✓ ${g.id}`); } catch (e) { die(e.message, 3); } }
    else for (const p of M.globalPrefs()) out(`${p.id} ${p.text}`);
  },
  help() {
    out(`memory <command>
  init                         create .project-memory/ in this project
  status | resume | review [type] | search <words> [--type t] [--all]
  save [--task "..." --done "a; b" --pending "c" --next "..."]   flush the session and rewrite HANDOFF.md
  add <requirement|decision|rejected|preference|feature|task|bug|architecture|integration|file|idea> "<text>"
      decision/rejected: --why "..." [--alternatives "..."] [--supersedes D-...]
      task: [--weight 2] [--status doing]   bug: [--cause ...] [--fix ...]   file: --role "..."
      architecture: [--area database]  integration: [--purpose ...] [--config "non-secret notes"]  preference: [--global]
  done <id...> | doing <id...> | set <id> --status <s> [--field value]
  next "<next step>" | current "<task>" [--done "..."] [--pending "..."]
  project --vision "..." [--goal "..."] [--audience "..."]
  archive [<id...>] [--older-than 30] | forget <id> [--purge] | merge <keep-id> <drop-id>
  doctor [--fix] | rebuild | global [add "<text>"]`);
  },
};
(commands[cmd] || commands.help)();
