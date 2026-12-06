// A stand-in for the claude / codex CLIs in MESHAL's logic tests. It speaks the same output formats
// (claude -p --output-format json; codex exec --json + -o) but makes no model call. Behaviour is set by FAKE_SCENARIO.
// These tests check MESHAL's coordination logic, never model quality.
import fs from "node:fs";
import path from "node:path";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function count(name) {
  const f = path.join(process.env.FAKE_STATE, `${name}.count`);
  const n = (Number(fs.existsSync(f) ? fs.readFileSync(f, "utf8") : 0) || 0) + 1;
  fs.writeFileSync(f, String(n)); return n;
}

export async function main(agent) {
  const a = process.argv.slice(2);
  if (a[0] === "--version") return console.log(`fake-${agent} 0.0.1`);
  if (agent === "codex" && a[0] === "login") return console.log(process.env.FAKE_CODEX_LOGIN || "Logged in using ChatGPT");
  let prompt, outFile = null, cwd = process.cwd();
  // like the real CLIs: the brief is an argument, or on stdin (claude -p with no text; codex exec -)
  const stdin = async () => { let t = ""; for await (const c of process.stdin) t += c; return t; };
  if (agent === "claude") { const next = a[a.indexOf("-p") + 1]; prompt = next && !next.startsWith("--") ? next : await stdin(); }
  else { prompt = a.at(-1) === "-" ? await stdin() : a.at(-1); outFile = a[a.indexOf("-o") + 1]; if (a.includes("-C")) cwd = a[a.indexOf("-C") + 1]; }
  const role = /You are planning work/.test(prompt) ? "plan" : /independent reviewer/.test(prompt) ? "review" : /Technical council/.test(prompt) ? "council" : "build";
  const task = (prompt.match(/TASK (T-[\w-]+)/) || prompt.match(/task (T-[\w-]+)/) || [])[1] || null;
  const scenario = process.env.FAKE_SCENARIO || "happy";
  const t0 = Date.now();
  await sleep(Number(process.env.FAKE_DELAY || 400));
  const rec = { agent, role, task, worker: process.env.MESHAL_WORKER, args: a.filter((x) => x !== prompt), start: t0, end: Date.now(), fix: /Fix these verified problems/.test(prompt), recovery: /stopped mid-task/.test(prompt) };
  fs.appendFileSync(path.join(process.env.FAKE_STATE, "calls.jsonl"), JSON.stringify(rec) + "\n");

  if (scenario === "claude-limit" && agent === "claude") { // the exact message a real Claude Code run returned on 2026-12-05
    console.log(JSON.stringify({ type: "result", subtype: "success", is_error: true, result: "You've hit your 5-hour limit · resets 9:10pm (UTC)", usage: { input_tokens: 0, output_tokens: 0 }, total_cost_usd: 0 }));
    process.exit(1);
  }
  if (scenario === "codex-limit" && agent === "codex") {
    console.log(JSON.stringify({ type: "thread.started", thread_id: "x" }));
    console.log(JSON.stringify({ type: "turn.failed", error: { message: "You've hit your usage limit. Try again later." } }));
    process.exit(1);
  }

  let text = "";
  if (role === "plan") {
    text = "Plan:\n```json\n" + JSON.stringify({ tasks: [
      { key: "a", title: "Module A", kind: "feature", risk: "high", weight: 2, files: ["src/a.js"], deps: [], accept: ["A exports ok"], core: true },
      { key: "b", title: "Module B", kind: "feature", risk: "normal", weight: 2, files: ["src/b.js"], deps: [], accept: ["B exports ok"], core: true },
      { key: "c", title: "Module C uses A", kind: "feature", risk: "low", weight: 1, files: ["src/c.js"], deps: ["a"], accept: ["C exports ok"], core: true },
    ], questions: ["Which payment provider should we use?"] }) + "\n```";
  } else if (role === "review") {
    const n = count(`review-${task}`);
    const findings = scenario === "review-finds" && n === 1
      ? [{ file: "src/a.js", line: 1, severity: "high", category: "security", issue: "input not validated", evidence: "module.exports = ...", fix: "validate input" }] : [];
    text = JSON.stringify({ findings, accept: [{ criterion: "exports ok", met: true, evidence: "file exports a value" }] });
  } else if (role === "council") {
    text = `${agent} proposes: keep it simple.`;
  } else {
    const files = ((prompt.match(/Files this task owns \([^)]*\): (.+)/) || [])[1] || "").split(", ").filter(Boolean);
    if (scenario === "needs-task" && files.includes("src/b.js") && !fs.existsSync(path.join(cwd, "src", "config.js"))) {
      text = JSON.stringify({ summary: "", blocked: "src/b.js needs src/config.js, which is outside my files", needsTask: { title: "Add src/config.js", files: ["src/config.js"], why: "config exists" }, needsOwner: null });
      return emit(agent, text, outFile);
    }
    if (scenario === "asks-owner" && (files.includes("src/b.js") || (files.includes("src/c.js") && !/Your question is now with the owner/.test(prompt)))) {
      const q = files.includes("src/b.js") ? "Need the payment provider API key" : "What VAT rate applies in each region?";
      text = JSON.stringify({ summary: "", blocked: null, needsTask: null, needsOwner: q });
      return emit(agent, text, outFile);
    }
    const broken = scenario === "bug-first" && !/Fix these verified problems/.test(prompt);
    for (const f of files) {
      fs.mkdirSync(path.dirname(path.join(cwd, f)), { recursive: true });
      fs.writeFileSync(path.join(cwd, f), `module.exports = ${JSON.stringify(broken ? "BROKEN" : `ok:${task}:${agent}`)};\n`);
    }
    text = `Done.\n${JSON.stringify({ summary: `wrote ${files.join(", ")}`, tests: [{ command: "npm test", result: broken ? "fail" : "pass" }], decisions: task && !broken ? [{ title: `Implement ${task} as a CommonJS module`, why: "matches the project" }] : [], blocked: null, needsOwner: null })}`;
  }
  emit(agent, text, outFile);
}
function emit(agent, text, outFile) {
  if (agent === "claude") {
    console.log(JSON.stringify({ type: "result", subtype: "success", is_error: false, result: text, usage: { input_tokens: 1000, cache_read_input_tokens: 200, output_tokens: 300 }, total_cost_usd: 0.012, modelUsage: { "fake-claude-model": {} } }));
  } else {
    console.log(JSON.stringify({ type: "thread.started", thread_id: "x" }));
    console.log(JSON.stringify({ type: "turn.completed", usage: { input_tokens: 2000, cached_input_tokens: 500, output_tokens: 400, reasoning_output_tokens: 100 } }));
    fs.writeFileSync(outFile, text);
  }
}
