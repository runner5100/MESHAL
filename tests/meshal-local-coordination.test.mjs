import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { inspectRequest, prepareReport } from "../scripts/meshal-local-coordination.mjs";

const now = Date.parse("2026-12-08T12:30:00.000Z");
const request = { version: 1, repository: "runner5100/meshal", id: "bada5500-46bd-452b-8760-85f375bc045f",
  kind: "summarize-local-test-evidence", priority: "normal", revision: "a".repeat(40) };
const json = (value) => Buffer.from(JSON.stringify(value, null, 2) + "\n");
const input = json(request);
const requestSha256 = createHash("sha256").update(input).digest("hex");
const ownerRecord = { version: 1, requestSha256, decision: "approved", expiresAt: "2026-12-08T14:00:00.000Z" };
const result = { version: 1, requestSha256, outcome: "completed", checkPasses: 4, checkFailures: 0 };

test("an inspected request without an owner record stays pending", () => {
  assert.deepEqual(inspectRequest(input), {
    status: "awaiting-owner-record", authorization: "verify-owner-manually", ...request, requestSha256,
  });
});

test("a matching record refers to the exact bytes and never authenticates the owner", () => {
  const matched = inspectRequest(input, json(ownerRecord), now);
  assert.equal(matched.status, "owner-record-matches");
  assert.equal(matched.authorization, "verify-owner-manually");
  assert.throws(() => inspectRequest(Buffer.from(input.toString().trim()), json(ownerRecord), now), /does not match/);
  assert.throws(() => inspectRequest(json({ ...request, priority: "high" }), json(ownerRecord), now), /does not match/);
});

test("edits, commands, external repositories and unsupported roles cannot enter the request", () => {
  for (const invalid of [
    json({ ...request, command: "example command" }), json({ ...request, instructions: "example instructions" }),
    json({ ...request, repository: "somewhere/else" }), json({ ...request, kind: "run-command" }),
    json({ ...request, revision: "refs/heads/main" }), json({ ...request, priority: "other" }),
    Buffer.from(input.toString().replace('"version": 1', '"version": 1, "version": 1')),
  ]) assert.throws(() => inspectRequest(invalid), /request/);
});

test("input must be bounded JSON in UTF-8", () => {
  assert.throws(() => inspectRequest(Buffer.alloc(4097, 32)), /request/);
  assert.throws(() => inspectRequest(Buffer.concat([input, Buffer.from([0xc0, 0xaf])])), /request/);
  assert.throws(() => inspectRequest(Buffer.from('[]')), /request/);
});

test("expired, denied and malformed approval records do not match", () => {
  assert.throws(() => inspectRequest(input, json(ownerRecord), Date.parse(ownerRecord.expiresAt)), /expired/);
  assert.throws(() => inspectRequest(input, json({ ...ownerRecord, decision: "denied" }), now), /approved record/);
  assert.throws(() => inspectRequest(input, json({ ...ownerRecord, expiresAt: "2026-12-08" }), now), /approved record/);
  assert.throws(() => inspectRequest(input, json({ ...ownerRecord, signer: "shared-login" }), now), /owner record/);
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

test("the CLI completes a synthetic handoff and leaves its files unchanged", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "meshal-manual-fixture-"));
  const script = fileURLToPath(new URL("../scripts/meshal-local-coordination.mjs", import.meta.url));
  const expiresAt = new Date(Date.now() + 60_000).toISOString();
  const files = { "task.json": input, "owner.json": json({ ...ownerRecord, expiresAt }), "result.json": json(result) };
  const run = (...args) => spawnSync(process.execPath, [script, ...args], { cwd: directory, encoding: "utf8" });
  try {
    for (const [name, bytes] of Object.entries(files)) fs.writeFileSync(path.join(directory, name), bytes, { flag: "wx" });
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
    assert.deepEqual(fs.readdirSync(directory).sort(), Object.keys(files).sort());
    for (const [name, bytes] of Object.entries(files)) assert.deepEqual(fs.readFileSync(path.join(directory, name)), bytes);
  } finally {
    for (const name of Object.keys(files)) fs.rmSync(path.join(directory, name), { force: true });
    fs.rmdirSync(directory);
  }
});
