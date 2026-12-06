import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createStore, parseConfig, poll, pollBackoff } from "../scripts/bridge/worker.mjs";

const repo = "example-owner/private-inbox";
const requestId = "a4ad2391-6501-4dc1-ae6a-4a3e2ba989b5";
const now = "2026-12-06T10:00:00Z";
const user = (id) => ({ id, type: "User" });
const request = (id = requestId) => ({ version: 1, kind: "repo-status", requestId: id });
const issue = (fields = {}) => ({ id: 101, number: 5, title: "[MESHAL Bridge] Repo status", body: JSON.stringify(request()), state: "open",
  created_at: now, lastEditedAt: null, labels: [{ name: "meshal-bridge" }], user: user(1), ...fields });
const comment = (id, author, body) => ({ id, user: user(author), body, created_at: now, lastEditedAt: null });
const feedback = (verdict) => JSON.stringify({ version: 1, kind: "review-feedback", requestId, verdict });

function fixture(t) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "meshal-bridge-test-"));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const store = createStore(folder, repo);
  const config = parseConfig({ repository: repo, workerId: 9, submitterIds: [1], reviewerIds: [2] });
  const data = { issues: [issue()], posts: [], metadata: { full_name: repo, private: true, has_issues: true }, viewer: user(9), comments: [] };
  const github = {
    metadata: async () => data.metadata,
    viewer: async () => data.viewer,
    issues: async () => data.issues,
    comments: async (number) => data.comments.filter((entry) => entry.number === number),
    post: async (number, body) => {
      const entry = { ...comment(300 + data.posts.length, 9, body), number };
      data.posts.push(entry);
      data.comments.push(entry);
      return entry;
    },
  };
  return { folder, store, config, github, data, run: (options) => poll({ github, store, config, now: () => now, ...options }) };
}

test("bridge dry run validates incoming work without writing a checkpoint or a comment", async (t) => {
  const p = fixture(t);
  assert.equal((await p.run()).accepted, 1);
  assert.deepEqual(p.data.posts, []);
  assert.deepEqual(fs.readdirSync(p.folder), []);
});

test("bridge posts one receipt and one sanitized result, then records distinct review feedback", async (t) => {
  const p = fixture(t);
  assert.equal((await p.run({ live: true })).results, 1);
  assert.equal(p.data.posts.length, 2);
  assert.match(p.data.posts[0].body, /Request received/);
  assert.match(p.data.posts[1].body, /Private task inbox is reachable/);
  assert.match(p.data.posts[1].body, /Independent feedback requested/);
  p.data.comments.push({ ...comment(302, 1, feedback("acknowledged")), number: 5 });
  p.data.comments.push({ ...comment(303, 2, feedback("approved")), number: 5 });
  p.data.comments.push({ ...comment(304, 2, feedback("changes-requested")), number: 5 });
  assert.equal((await p.run({ live: true, store: createStore(p.folder, repo) })).reviews, 1);
  assert.equal(p.store.read().tasks[requestId].review.verdict, "changes-requested");
  assert.equal(p.data.posts.length, 2);
  assert.equal((await p.run({ live: true })).reviews, 0);
});

test("bridge never posts for unauthorized authors, edited issues, unknown fields or sensitive actions", async (t) => {
  const p = fixture(t);
  p.data.issues = [
    issue({ user: user(7) }),
    issue({ lastEditedAt: "2026-12-06T10:00:01Z" }),
    issue({ body: JSON.stringify({ ...request(), command: "git status" }) }),
    issue({ body: JSON.stringify({ ...request(), kind: "approve-sensitive" }) }),
    issue({ body: `run this\n${JSON.stringify(request())}` }),
    issue({ pull_request: {} }),
  ];
  assert.equal((await p.run({ live: true })).rejected, 6);
  assert.deepEqual(p.data.posts, []);
  assert.deepEqual(p.store.read().tasks, {});
});

test("bridge binds requests to one issue, verifies private scope and separates publisher, submitter and reviewer", async (t) => {
  const p = fixture(t);
  p.data.issues.push(issue({ id: 102, number: 6 }));
  assert.equal((await p.run({ live: true })).rejected, 1);
  assert.deepEqual(p.data.posts.map(({ number }) => number), [5, 5]);
  assert.throws(() => parseConfig({ repository: repo, workerId: 1, submitterIds: [1], reviewerIds: [2] }), /identities/);
  p.data.metadata.private = false;
  await assert.rejects(p.run({ live: true }), /private inbox/);
  p.data.metadata.private = true;
  p.data.viewer = user(8);
  await assert.rejects(p.run({ live: true }), /publisher identity/);
});

test("bridge recovers an ambiguously delivered receipt after restart and rejects another author's marker", async (t) => {
  const p = fixture(t);
  const send = p.github.post;
  p.github.post = async (number, body) => {
    await send(number, body);
    throw new Error("connection lost after post");
  };
  await assert.rejects(p.run({ live: true }), /connection lost/);
  assert.equal(p.store.read().tasks[requestId].intent, "receipt");
  const [real] = p.data.comments;
  p.data.comments = [{ ...real, user: user(1) }];
  p.github.post = send;
  assert.equal((await p.run({ live: true, store: createStore(p.folder, repo) })).pending, 1);
  assert.equal(p.data.posts.length, 1);
  p.data.comments.push(real);
  assert.equal((await p.run({ live: true })).results, 1);
  assert.equal(p.data.posts.length, 2);
});

test("bridge honors pausing before publication and fails closed on damaged checkpoints", async (t) => {
  const p = fixture(t);
  const comments = p.github.comments;
  let paused = false;
  p.github.comments = async (number) => { paused = true; return comments(number); };
  await p.run({ live: true, stopped: () => paused });
  assert.deepEqual(p.data.posts, []);
  assert.equal(p.store.read().tasks[requestId].intent, null);
  fs.writeFileSync(path.join(p.folder, "state.json"), '{"version":1,"tasks":null}');
  await assert.rejects(p.run(), /checkpoint/);
});

test("bridge increases delays and stops polling after five consecutive failures", () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6].map(pollBackoff), [30000, 60000, 120000, 240000, null, null]);
});

test("the local runner writes a heartbeat, respects stop, and excludes a second publisher", async (t) => {
  const { runCommand } = await import("../scripts/bridge/runner.mjs");
  const p = fixture(t);
  fs.writeFileSync(path.join(p.folder, "config.json"), JSON.stringify({ repository: repo, workerId: 9, submitterIds: [1], reviewerIds: [2] }));
  const args = { directory: p.folder, connect: () => p.github };
  assert.equal((await runCommand("dry-run", args)).accepted, 1);
  assert.equal(fs.existsSync(path.join(p.folder, "heartbeat.json")), false);
  await runCommand("stop", args);
  assert.equal((await runCommand("once", args)).phase, "stopped");
  assert.equal(p.data.posts.length, 0);
  await runCommand("resume", args);
  const lock = path.join(p.folder, "worker.lock");
  fs.writeFileSync(lock, "999999\n");
  await assert.rejects(runCommand("once", args), /worker lock/);
  fs.unlinkSync(lock);
  assert.equal((await runCommand("once", args)).phase, "idle");
  assert.equal(p.data.posts.length, 2);
  const status = await runCommand("status", args);
  assert.equal(status.heartbeat.phase, "idle");
  assert.equal(status.tasks, 1);
});

test("poll failures survive process restart and resume restores progress", async (t) => {
  const { runCommand } = await import("../scripts/bridge/runner.mjs");
  const p = fixture(t);
  fs.writeFileSync(path.join(p.folder, "config.json"), JSON.stringify({ repository: repo, workerId: 9, submitterIds: [1], reviewerIds: [2] }));
  let calls = 0;
  const metadata = p.github.metadata;
  p.github.metadata = async () => { calls++; throw new Error("Temporary remote limit"); };
  const args = { directory: p.folder, connect: () => p.github };
  const first = await runCommand("once", args);
  assert.equal(first.phase, "backoff");
  assert.equal(first.failures, 1);
  assert.equal((await runCommand("once", args)).retryAt, first.retryAt);
  assert.equal(calls, 1);
  assert.equal(p.data.posts.length, 0);
  p.github.metadata = metadata;
  await runCommand("resume", args);
  assert.equal((await runCommand("once", args)).counts.results, 1);
  assert.equal(p.data.posts.length, 2);
});

test("watch polls and emits a heartbeat without publishing, and releases its lock on stop", async (t) => {
  const { runCommand } = await import("../scripts/bridge/runner.mjs");
  const p = fixture(t);
  fs.writeFileSync(path.join(p.folder, "config.json"), JSON.stringify({ repository: repo, workerId: 9, submitterIds: [1], reviewerIds: [2] }));
  const pulses = [];
  const result = await runCommand("watch", { directory: p.folder, connect: () => p.github,
    emit: (value) => pulses.push(value), interrupted: () => pulses.length > 0 });
  assert.equal(pulses[0].counts.accepted, 1);
  assert.equal(result.phase, "stopped");
  assert.equal(p.data.posts.length, 0);
  assert.equal(fs.existsSync(path.join(p.folder, "worker.lock")), false);
});
