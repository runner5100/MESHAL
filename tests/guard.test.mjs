// meshal-core guard: the same safety rules for Claude Code and Codex.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { guardProject, hook, GUARD } from "./helpers.mjs";

const bash = (cmd, extra = {}) => ({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command: cmd }, ...extra });

test("Claude: deploys ask the owner", (t) => {
  const p = guardProject(t, "g1");
  const r = hook(GUARD, { ...bash("vercel deploy --prod"), cwd: p.dir }, { cwd: p.dir, home: p.home });
  assert.equal(r.json.hookSpecificOutput.permissionDecision, "ask");
});

test("Codex: an ask becomes deny (Codex fails open on ask)", (t) => {
  const p = guardProject(t, "g2");
  for (const cmd of ["vercel deploy --prod", "supabase db push", "gh pr merge 4", "prisma migrate deploy"]) {
    const r = hook(GUARD, { ...bash(cmd, { turn_id: "t" }), cwd: p.dir }, { cwd: p.dir, home: p.home });
    assert.equal(r.json?.hookSpecificOutput?.permissionDecision, "deny", cmd);
  }
  const mcp = hook(GUARD, { tool_name: "mcp__supabase__execute_sql", turn_id: "t", tool_input: {}, cwd: p.dir }, { cwd: p.dir, home: p.home });
  assert.equal(mcp.json.hookSpecificOutput.permissionDecision, "deny");
  const read = hook(GUARD, { tool_name: "mcp__supabase__list_tables", turn_id: "t", tool_input: {}, cwd: p.dir }, { cwd: p.dir, home: p.home });
  assert.equal(read.code, 0); assert.equal(read.json, null);
});

test("blocked everywhere: unscanned installs, Agent Reach login, FreeLLMAPI", (t) => {
  const p = guardProject(t, "g3");
  for (const extra of [{}, { turn_id: "t" }]) {
    for (const cmd of ["npx skills add foo/bar --skill x", "agent-reach login", "npx freellmapi", "claude plugin install evil@market"]) {
      assert.equal(hook(GUARD, { ...bash(cmd, extra), cwd: p.dir }, { cwd: p.dir, home: p.home }).code, 2, cmd);
    }
  }
});

test("workers: no git history changes or publishing, normal work allowed", (t) => {
  const p = guardProject(t, "g4");
  const env = { MESHAL_WORKER: "1" };
  for (const cmd of ["git push origin main", "git merge feature", "git commit -m x", "git reset --hard HEAD~1", "git checkout main"]) {
    assert.equal(hook(GUARD, { ...bash(cmd), cwd: p.dir }, { cwd: p.dir, home: p.home, env }).code, 2, cmd);
  }
  assert.equal(hook(GUARD, { ...bash("vercel deploy"), cwd: p.dir }, { cwd: p.dir, home: p.home, env }).json.hookSpecificOutput.permissionDecision, "deny");
  for (const cmd of ["npm test", "git status", "git diff", "node build.js"]) {
    assert.equal(hook(GUARD, { ...bash(cmd), cwd: p.dir }, { cwd: p.dir, home: p.home, env }).code, 0, cmd);
  }
});

test("emergency stop blocks commands, edits and services in every worktree, for both agents", (t) => {
  const p = guardProject(t, "g5");
  p.git("worktree", "add", "-q", path.join(p.dir, "..", path.basename(p.dir) + "-wt"), "-b", "w");
  const wt = path.join(p.dir, "..", path.basename(p.dir) + "-wt");
  fs.writeFileSync(path.join(p.dir, ".git", "meshal-stop"), "owner said stop");
  const cases = [
    [p.dir, bash("ls")], [wt, bash("ls", { turn_id: "t" })],
    [wt, { tool_name: "apply_patch", turn_id: "t", tool_input: { command: "*** Begin Patch" } }],
    [p.dir, { tool_name: "Edit", tool_input: { file_path: "a" } }],
    [p.dir, { tool_name: "mcp__github__list_issues", tool_input: {} }],
  ];
  for (const [cwd, input] of cases) {
    const r = hook(GUARD, { ...input, cwd }, { cwd, home: p.home });
    assert.equal(r.code, 2); assert.match(r.stderr, /stopped all work/);
  }
  fs.rmSync(path.join(p.dir, ".git", "meshal-stop"));
  assert.equal(hook(GUARD, { ...bash("ls"), cwd: p.dir }, { cwd: p.dir, home: p.home }).code, 0);
});
