#!/usr/bin/env node
// Stop hook: caps Ralph loops (ralph-loop plugin), whose upstream default is unlimited.
// Limits come from .claude/meshal.json ("ralph": {...}); defaults below. When a loop goes past a
// limit, its state file is moved aside, which is how the plugin's own /cancel-ralph ends a loop.
// Stop hooks run side by side, so at most one more iteration can start before the loop ends.
import fs from "node:fs";
import path from "node:path";

const DEFAULTS = { maxIterations: 20, maxOutputTokens: 200000, maxMinutes: 120 };
let raw = "";
process.stdin.on("data", (c) => (raw += c));
process.stdin.on("end", () => {
  let input = {};
  try { input = JSON.parse(raw); } catch { process.exit(0); }
  const cwd = input.cwd || process.cwd();
  const state = path.join(cwd, ".claude", "ralph-loop.local.md");
  if (!fs.existsSync(state)) process.exit(0);
  const text = fs.readFileSync(state, "utf8");
  const fm = (text.match(/^---\n([\s\S]*?)\n---/) || [])[1] || "";
  const field = (k) => (fm.match(new RegExp(`^${k}:\\s*(.*)$`, "m")) || [])[1]?.replace(/^"|"$/g, "").trim();
  const owner = field("session_id");
  if (owner && input.session_id && owner !== input.session_id) process.exit(0); // another session's loop

  let limits = { ...DEFAULTS };
  try { limits = { ...limits, ...(JSON.parse(fs.readFileSync(path.join(cwd, ".claude", "meshal.json"), "utf8")).ralph || {}) }; } catch {}
  const iteration = Number(field("iteration") || 0);
  const max = Number(field("max_iterations") || 0);
  const started = Date.parse(field("started_at") || "") || Date.now();

  // Output tokens spent since the loop started, from this session's transcript.
  let tokens = 0;
  try {
    for (const line of fs.readFileSync(input.transcript_path, "utf8").split("\n")) {
      if (!line) continue;
      const e = JSON.parse(line);
      if (e.type === "assistant" && Date.parse(e.timestamp) >= started) tokens += e.message?.usage?.output_tokens || 0;
    }
  } catch {}
  const minutes = (Date.now() - started) / 60000;

  const stop = (why) => {
    fs.renameSync(state, path.join(cwd, ".claude", "ralph-loop.stopped-by-meshal.md"));
    process.stdout.write(JSON.stringify({ systemMessage: `MESHAL stopped the Ralph loop: ${why} Limits are in .claude/meshal.json ("ralph").` }));
    process.exit(0);
  };
  if (iteration >= limits.maxIterations) stop(`it reached ${iteration} iterations (limit ${limits.maxIterations}).`);
  if (tokens >= limits.maxOutputTokens) stop(`it used ${tokens} output tokens (limit ${limits.maxOutputTokens}).`);
  if (minutes >= limits.maxMinutes) stop(`it ran ${Math.round(minutes)} minutes (limit ${limits.maxMinutes}).`);
  // Unlimited or above the cap: clamp the loop's own limit so it stops by itself.
  if (max === 0 || max > limits.maxIterations) {
    fs.writeFileSync(state, text.replace(/^max_iterations:.*$/m, `max_iterations: ${limits.maxIterations}`));
  }
  process.exit(0);
});
