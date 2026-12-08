import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { formatRequest, inspectRequest, prepareReport } from "../scripts/meshal-local-coordination.mjs";

const now = Date.parse("2026-12-08T12:30:00.000Z");
const request = { version: 2, repository: "runner5100/meshal", id: "bada5500-46bd-452b-8760-85f375bc045f",
  kind: "summarize-local-test-evidence", priority: "normal", revision: "a".repeat(40),
  scope: [{ path: "docs/guide.md", sha256: "b".repeat(64) }] };
const json = (value) => Buffer.from(JSON.stringify(value, null, 2) + "\n");
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const input = json(request);
const requestSha256 = hash(input);
const ownerRecord = { version: 2, requestSha256, decision: "approved", issuedAt: "2026-12-08T12:00:00.000Z",
  expiresAt: "2026-12-08T14:00:00.000Z" };
const result = { version: 2, requestSha256, outcome: "completed", checkPasses: 4, checkFailures: 0 };
const script = fileURLToPath(new URL("../scripts/meshal-local-coordination.mjs", import.meta.url));
const cli = (cwd, args, env = process.env) => spawnSync(process.execPath, [script, ...args], { cwd, env, encoding: "utf8" });
const runCli = (cwd, ...args) => cli(cwd, args);

test("an inspected request without an owner record stays pending", () => {
  assert.deepEqual(inspectRequest(input), {
    status: "awaiting-owner-record", authorization: "verify-owner-manually", ...request, requestSha256,
  });
});

test("a matching record refers to the exact bytes and never authenticates the owner", () => {
  const matched = inspectRequest(input, json(ownerRecord), now);
  assert.equal(matched.status, "owner-record-matches");
  assert.equal(matched.authorization, "verify-owner-manually");
  assert.throws(() => inspectRequest(Buffer.from(input.toString().trim()), json(ownerRecord), now), /canonical request/);
  assert.throws(() => inspectRequest(json({ ...request, priority: "high" }), json(ownerRecord), now), /does not match/);
});

test("any change to a scope path, approved content digest or file list invalidates the approval", () => {
  for (const scope of [
    [{ ...request.scope[0], path: "docs/other.md" }],
    [{ ...request.scope[0], sha256: "c".repeat(64) }],
    [...request.scope, { path: "docs/notes.md", sha256: "e".repeat(64) }],
  ]) assert.throws(() => inspectRequest(json({ ...request, scope }), json(ownerRecord), now), /does not match/);
});

test("edits, commands, external repositories and unsupported roles cannot enter the request", () => {
  for (const invalid of [
    json({ ...request, command: "example command" }), json({ ...request, instructions: "example instructions" }),
    json({ ...request, repository: "somewhere/else" }), json({ ...request, kind: "run-command" }),
    json({ ...request, revision: "refs/heads/main" }), json({ ...request, priority: "other" }),
    json({ ...request, revision: request.revision + "\n" }),
    Buffer.from(input.toString().replace('"version": 2', '"version": 2, "version": 2')),
  ]) assert.throws(() => inspectRequest(invalid), /request/);
});

test("input must be bounded JSON in UTF-8", () => {
  assert.throws(() => inspectRequest(Buffer.alloc(4097, 32)), /request/);
  assert.throws(() => inspectRequest(Buffer.concat([input, Buffer.from([0xc0, 0xaf])])), /request/);
  assert.throws(() => inspectRequest(Buffer.from('[]')), /request/);
});

test("formats BOM and CRLF input to fixed UTF-8 LF bytes and checks those exact bytes", () => {
  const bom = Buffer.from([0xef, 0xbb, 0xbf]);
  const withBom = Buffer.concat([bom, Buffer.from(input.toString().replaceAll("\n", "\r\n"))]);
  assert.deepEqual(formatRequest(withBom), input);
  assert.deepEqual(formatRequest(Buffer.from(JSON.stringify(request))), input);
  assert.equal(inspectRequest(input, Buffer.concat([bom, json(ownerRecord)]), now).requestSha256, requestSha256);
  assert.throws(() => inspectRequest(withBom, json(ownerRecord), now), /canonical request/);
  assert.throws(() => inspectRequest(Buffer.concat([bom, withBom])), /request/);
});

test("the version 1 format remains inspectable as history only", () => {
  const { scope, ...fields } = request;
  const historical = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), json({ ...fields, version: 1 })]);
  assert.equal(inspectRequest(historical).status, "legacy-request");
  assert.equal(inspectRequest(historical).requestSha256, hash(historical));
  assert.throws(() => formatRequest(historical), /historical only/);
  assert.throws(() => inspectRequest(historical, json(ownerRecord), now), /historical only/);
});

test("canonicalization normalizes repository case and orders files, but preserves case of each Git path", () => {
  const first = { path: "docs/Guide.md", sha256: "d".repeat(64) };
  const second = { path: "docs/notes.md", sha256: "b".repeat(64) };
  const draftObject = { ...request, repository: "Runner5100/EXECai", scope: [second, first] };
  const draft = json({ scope: draftObject.scope, ...draftObject });
  const normalized = { ...request, repository: "runner5100/execai", scope: [first, second] };
  assert.deepEqual(formatRequest(json(draftObject)), json(normalized));
  assert.equal(inspectRequest(formatRequest(draft)).repository, normalized.repository);
  assert.throws(() => formatRequest(json({ ...request, repository: "runner5100/exec-ai" })), /repository/);
});

test("rejects ambiguous or unsafe scope paths, duplicate paths and invalid digests", () => {
  for (const path of ["/docs/guide.md", "docs/../guide.md", "docs/./guide.md", "docs//guide.md", "docs\\guide.md",
    "docs/guide.md:stream", "docs/SHORT~1.MD", "docs/aux.txt", "docs/folder./guide.md", "docs/guide.md\n", ".Git/config",
    "docs/*", "docs/.git/config", "docs/-flag", "docs/My File.md"]) {
    assert.throws(() => formatRequest(json({ ...request, scope: [{ ...request.scope[0], path }] })), /scope path/, path);
  }
  for (const scope of [[], [...request.scope, { ...request.scope[0], path: "DOCS/GUIDE.MD" }],
    [{ ...request.scope[0], sha256: "c".repeat(64) + "\n" }], [{ ...request.scope[0], access: "yes" }]]) {
    assert.throws(() => formatRequest(json({ ...request, scope })), /scope/);
  }
  const scope = Array.from({ length: 14 }, (_, index) => ({ path: `docs/${"z".repeat(177)}-${index}`, sha256: "b".repeat(64) }));
  assert.throws(() => formatRequest(Buffer.from(JSON.stringify({ ...request, scope }))), /size limit/);
});

test("expired, denied and malformed approval records do not match", () => {
  assert.throws(() => inspectRequest(input, json(ownerRecord), Date.parse(ownerRecord.expiresAt)), /expired/);
  assert.throws(() => inspectRequest(input, json({ ...ownerRecord, decision: "denied" }), now), /approved record/);
  assert.throws(() => inspectRequest(input, json({ ...ownerRecord, expiresAt: "2026-12-08" }), now), /approved record/);
  assert.throws(() => inspectRequest(input, json({ ...ownerRecord, signer: "shared-login" }), now), /owner record/);
});

test("approval intervals must be current and no longer than 24 hours", () => {
  const tomorrow = "2026-12-09T12:00:00.000Z";
  assert.equal(inspectRequest(input, json({ ...ownerRecord, expiresAt: tomorrow }), now).status, "owner-record-matches");
  for (const invalid of [
    { ...ownerRecord, expiresAt: "2026-12-09T12:00:00.001Z" },
    { ...ownerRecord, expiresAt: "9999-12-31T00:00:00.000Z" },
    { ...ownerRecord, issuedAt: "2026-12-08T12:30:00.001Z" },
    { ...ownerRecord, issuedAt: ownerRecord.expiresAt },
  ]) assert.throws(() => inspectRequest(input, json(invalid), now), /owner record|approved record/i);
});

test("prepares only a manual, caller-reported summary bound to the request", () => {
  assert.deepEqual(prepareReport(input, json(ownerRecord), json(result), now), {
    status: "manual-post-draft", authorization: "verify-owner-manually", evidence: "operator-reported",
    ...request, requestSha256, outcome: "completed", checkPasses: 4, checkFailures: 0,
  });
  assert.throws(() => prepareReport(input, undefined, json(result), now), /owner record required/);
  assert.throws(() => prepareReport(input, json(ownerRecord), json({ ...result, requestSha256: "d".repeat(64) }), now), /result does not match/);
});

test("report fields do not carry arbitrary text, secrets or invalid tallies", () => {
  for (const invalid of [
    { ...result, note: "example confidential content" }, { ...result, outcome: "independently-approved" },
    { ...result, checkFailures: -1 }, { ...result, checkPasses: 0.5 }, { ...result, checkPasses: "4" },
  ]) assert.throws(() => prepareReport(input, json(ownerRecord), json(invalid), now), /result/);
  assert.equal(prepareReport(input, json(ownerRecord), json({ ...result, outcome: "blocked" }), now).outcome, "blocked");
});

test("the CLI formats, reports and closes a handoff once without overwriting input files", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "meshal-manual-fixture-"));
  const issuedAt = new Date().toISOString();
  const expiresAt = new Date(Date.now() + 60_000).toISOString();
  const files = { "draft.json": Buffer.from(input.toString().replaceAll("\n", "\r\n")),
    "owner.json": json({ ...ownerRecord, issuedAt, expiresAt }), "result.json": json(result) };
  const marker = `closed-${request.id}.json`;
  const run = (...args) => runCli(directory, ...args);
  try {
    for (const [name, bytes] of Object.entries(files)) fs.writeFileSync(path.join(directory, name), bytes, { flag: "wx" });
    assert.equal(run("format", "draft.json", "task.json").status, 0);
    assert.match(run("format", "draft.json", "task.json").stderr, /never overwritten/);
    assert.deepEqual(fs.readFileSync(path.join(directory, "task.json")), input);
    const pending = run("check", "task.json");
    assert.equal(pending.status, 0, pending.error?.message ?? pending.stderr);
    assert.equal(JSON.parse(pending.stdout).status, "awaiting-owner-record");
    const report = run("report", "task.json", "owner.json", "result.json");
    assert.equal(report.status, 0, report.error?.message ?? report.stderr);
    assert.equal(JSON.parse(report.stdout).status, "manual-post-draft");
    const invalid = run("check", "../task.json");
    assert.equal(invalid.status, 1, invalid.error?.message ?? invalid.stderr);
    assert.equal(invalid.stdout, "");
    assert.match(invalid.stderr, /local JSON filename/);
    const closed = run("close", "task.json", "result.json");
    assert.equal(closed.status, 0, closed.error?.message ?? closed.stderr);
    assert.equal(JSON.parse(closed.stdout).requestSha256, requestSha256);
    for (const args of [["check", "task.json"], ["report", "task.json", "owner.json", "result.json"],
      ["close", "task.json", "result.json"], ["verify", "task.json", "owner.json", directory, "git"]]) {
      const refused = run(...args);
      assert.equal(refused.status, 1);
      assert.match(refused.stderr, /already closed/);
    }
    fs.writeFileSync(path.join(directory, "task.json"), json({ ...request, priority: "high" }));
    assert.match(run("check", "task.json").stderr, /already closed/);
    assert.deepEqual(fs.readdirSync(directory).sort(), [...Object.keys(files), "task.json", marker].sort());
    for (const [name, bytes] of Object.entries(files)) assert.deepEqual(fs.readFileSync(path.join(directory, name)), bytes);
  } finally {
    for (const name of [...Object.keys(files), "task.json", marker]) fs.rmSync(path.join(directory, name), { force: true });
    fs.rmdirSync(directory);
  }
});

test("the CLI refuses a hard-linked file in the working directory", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "meshal-manual-link-"));
  const folder = path.join(root, "work");
  const original = path.join(root, "outside.json");
  const linked = path.join(folder, "request.json");
  fs.mkdirSync(folder);
  try {
    fs.writeFileSync(original, input, { flag: "wx" });
    try { fs.linkSync(original, linked); } catch (error) {
      if (["EPERM", "EACCES", "ENOTSUP"].includes(error.code)) return t.skip("hard links unavailable on fixture volume");
      throw error;
    }
    const rejected = runCli(folder, "check", "request.json");
    assert.equal(rejected.status, 1, rejected.error?.message ?? rejected.stderr);
    assert.equal(rejected.stdout, "");
    assert.deepEqual(fs.readFileSync(original), input);
  } finally {
    fs.rmSync(linked, { force: true });
    fs.rmSync(original, { force: true });
    fs.rmdirSync(folder);
    fs.rmdirSync(root);
  }
});

test("the CLI refuses a visibly aliased working directory", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "meshal-manual-junction-"));
  const folder = path.join(root, "work");
  const alias = path.join(root, "alias");
  const file = path.join(folder, "request.json");
  let linked = false;
  fs.mkdirSync(folder);
  try {
    fs.writeFileSync(file, input, { flag: "wx" });
    try { fs.symlinkSync(folder, alias, process.platform === "win32" ? "junction" : "dir"); linked = true; } catch (error) {
      if (["EPERM", "EACCES", "ENOTSUP"].includes(error.code)) return t.skip("directory aliases unavailable");
      throw error;
    }
    const observed = spawnSync(process.execPath, ["-p", "process.cwd()"], { cwd: alias, encoding: "utf8" });
    assert.equal(observed.status, 0, observed.error?.message ?? observed.stderr);
    const visible = observed.stdout.trim();
    if (visible.toLowerCase() === fs.realpathSync.native(visible).toLowerCase()) return t.skip("process start resolved the working directory alias");
    const rejected = runCli(alias, "check", "request.json");
    assert.equal(rejected.status, 1, rejected.error?.message ?? rejected.stderr);
    assert.equal(rejected.stdout, "");
  } finally {
    if (linked) fs.unlinkSync(alias);
    fs.rmSync(file, { force: true });
    fs.rmdirSync(folder);
    fs.rmdirSync(root);
  }
});

test("verify compares local origin, exact commit, Git file mode and blob bytes without using the working copy", () => {
  const parent = fs.realpathSync.native(os.tmpdir());
  const root = fs.mkdtempSync(path.join(parent, "meshal-scope-git-"));
  const original = fs.lstatSync(root, { bigint: true });
  const repo = path.join(root, "testing-repo");
  const queue = path.join(root, "coordination");
  const gitName = process.platform === "win32" ? "git.exe" : "git";
  const gitPath = process.env.PATH.split(path.delimiter).filter((entry) => path.isAbsolute(entry))
    .map((entry) => path.join(entry, gitName)).find((file) => fs.statSync(file, { throwIfNoEntry: false })?.isFile());
  fs.mkdirSync(repo);
  fs.mkdirSync(queue);
  const git = (args, options) => {
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^git_/i.test(name)));
    Object.assign(env, { GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null" });
    const run = spawnSync(gitPath, args, { cwd: repo, env, ...options, encoding: "utf8" });
    assert.equal(run.status, 0, run.error?.message ?? run.stderr);
    return run.stdout.trim();
  };
  try {
    git(["init", "-q", "-b", "fixture"]);
    git(["config", "user.email", "test@example.invalid"]);
    git(["config", "user.name", "MESHAL fixture"]);
    git(["config", "core.autocrlf", "false"]);
    git(["config", "remote.origin.url", "https://github.com/Runner5100/MESHAL.git"]);
    fs.mkdirSync(path.join(repo, "docs"));
    const bytes = Buffer.from("Committed evidence\r\n");
    fs.writeFileSync(path.join(repo, "docs", "guide.md"), bytes);
    git(["add", "--", "docs/guide.md"]);
    const blob = git(["hash-object", "-w", "--stdin"], { input: "docs/guide.md" });
    git(["update-index", "--add", "--cacheinfo", `120000,${blob},pointer.md`]);
    git(["commit", "-qm", "Fixture"]);
    const revision = git(["rev-parse", "HEAD"]);
    fs.writeFileSync(path.join(repo, "docs", "guide.md"), "Uncommitted change\n");
    const scoped = { ...request, revision, scope: [{ path: "docs/guide.md", sha256: hash(bytes) }] };
    const verify = (candidate, target = repo, executable = gitPath) => {
      const data = formatRequest(json(candidate));
      fs.writeFileSync(path.join(queue, "request.json"), data);
      fs.writeFileSync(path.join(queue, "owner.json"), json({
        ...ownerRecord, requestSha256: hash(data), issuedAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
      }));
      return cli(queue, ["verify", "request.json", "owner.json", target, executable],
        { ...process.env, GIT_DIR: path.join(root, "untrusted-git-dir") });
    };
    const checked = verify(scoped);
    assert.equal(checked.status, 0, checked.error?.message ?? checked.stderr);
    assert.equal(JSON.parse(checked.stdout).status, "local-scope-matches");
    assert.ok(!checked.stdout.includes("Committed evidence"));
    assert.match(verify(scoped, path.join(repo, "docs")).stderr, /root of the approved/);
    assert.match(verify(scoped, "testing-repo").stderr, /full local directory/);
    assert.match(verify(scoped, repo, gitName).stderr, /full local directory/);
    const embedded = path.join(repo, gitName);
    fs.writeFileSync(embedded, "This repository file must never be run");
    assert.match(verify(scoped, repo, embedded).stderr, /outside the repository/);
    assert.match(verify({ ...scoped, revision: "f".repeat(40) }).stderr, /Local Git could not/);
    assert.match(verify({ ...scoped, revision: blob }).stderr, /must be a Git commit/);
    for (const scope of [
      [{ ...scoped.scope[0], sha256: "f".repeat(64) }],
      [{ ...scoped.scope[0], path: "docs/Guide.md" }],
      [{ ...scoped.scope[0], path: "pointer.md", sha256: hash("docs/guide.md") }],
      [{ ...scoped.scope[0], path: "docs" }],
    ]) assert.match(verify({ ...scoped, scope }).stderr, /ordinary Git file|different digest/);
    assert.match(verify({ ...scoped, repository: "runner5100/execai" }).stderr, /origin does not match/);
    git(["config", "--add", "remote.origin.url", "https://github.com/Runner5100/MESHAL.git"]);
    assert.match(verify(scoped).stderr, /origin does not match/);
    git(["config", "--replace-all", "remote.origin.url", "git@github.com:runner5100/execai.git"]);
    assert.equal(verify({ ...scoped, repository: "runner5100/execai" }).status, 0);
    assert.equal(fs.readFileSync(path.join(repo, "docs", "guide.md"), "utf8"), "Uncommitted change\n");
  } finally {
    const current = fs.lstatSync(root, { bigint: true });
    const resolved = fs.realpathSync.native(root);
    assert.ok(current.isDirectory() && original.ino !== 0n && original.ino === current.ino && original.dev === current.dev);
    assert.equal(path.relative(root, resolved), "");
    assert.equal(path.relative(parent, path.dirname(resolved)), "");
    fs.rmSync(resolved, { recursive: true, force: true, maxRetries: 3 });
  }
});

const invokePowerShell = (shell, cwd, command) => spawnSync(shell, [
  "-NoLogo", "-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(command, "utf16le").toString("base64"),
], { cwd, encoding: "utf8" });

for (const [edition, shell] of [["5.1", "powershell.exe"], ["7", "pwsh.exe"]]) {
  test(`PowerShell ${edition} creates byte-identical canonical request output`, { skip: process.platform !== "win32" }, (t) => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "meshal-request-powershell-"));
    try {
      const draft = Buffer.from(input.toString().trimEnd().replaceAll("\n", "\r\n")).toString("base64");
      const write = invokePowerShell(shell, folder, `
        $ErrorActionPreference = 'Stop'
        $text = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${draft}'))
        Set-Content -LiteralPath draft.json -Value $text -Encoding UTF8
        $PSVersionTable.PSVersion.ToString()
      `);
      if (write.error?.code === "ENOENT") return t.skip(`PowerShell ${edition} unavailable`);
      assert.equal(write.status, 0, write.error?.message ?? write.stderr);
      assert.ok(write.stdout.trim().startsWith(edition + "."));
      const formatted = runCli(folder, "format", "draft.json", "request.json");
      assert.equal(formatted.status, 0, formatted.error?.message ?? formatted.stderr);
      assert.equal(JSON.parse(formatted.stdout).requestSha256, requestSha256);
      assert.deepEqual(fs.readFileSync(path.join(folder, "request.json")), input);
    } finally {
      for (const name of ["draft.json", "request.json"]) fs.rmSync(path.join(folder, name), { force: true });
      fs.rmdirSync(folder);
    }
  });
}

test("Windows reports a short working-directory name and accepts the full spelling", { skip: process.platform !== "win32" }, (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "meshal-coordination-long-name-"));
  const file = path.join(folder, "request.json");
  try {
    fs.writeFileSync(file, input, { flag: "wx" });
    const short = invokePowerShell("powershell.exe", folder,
      "(New-Object -ComObject Scripting.FileSystemObject).GetFolder((Get-Location).Path).ShortPath");
    if (short.status !== 0) return t.skip("Windows ShortPath query unavailable for the fixture");
    const alias = short.stdout.trim();
    if (!alias || !path.relative(alias, fs.realpathSync.native(folder))) return t.skip("8.3 names unavailable for the fixture");
    const observed = spawnSync(process.execPath, ["-p", "process.cwd()"], { cwd: alias, encoding: "utf8" });
    assert.equal(observed.status, 0, observed.error?.message ?? observed.stderr);
    if (!path.relative(observed.stdout.trim(), fs.realpathSync.native(folder))) return t.skip("Windows resolved the short name before Node started");
    assert.match(runCli(alias, "check", "request.json").stderr, /long local directory path/);
    assert.equal(runCli(folder, "check", "request.json").status, 0);
  } finally {
    fs.rmSync(file, { force: true });
    fs.rmdirSync(folder);
  }
});
