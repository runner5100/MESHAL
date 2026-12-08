import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import { createC1Reference, openC1Reference } from "../scripts/bridge-c1-reference.mjs";
import { createSyntheticState, openSyntheticState } from "../scripts/bridge-synthetic-store.mjs";
import { createC1Coordinator, createDirectIssueConnector } from "../scripts/bridge-synthetic-c1.mjs";
import { sha256, jsonDigest, repository } from "../scripts/bridge-synthetic-protocol.mjs";
import { formatRequest, verifyScope } from "../scripts/meshal-local-coordination.mjs";
import { verifyPinnedGitScope } from "../scripts/bridge-pinned-git.mjs";

const initialTime = Date.parse("2032-03-04T12:00:00.000Z");
const namespace = "meshal-synthetic-c1";
const json = (value) => Buffer.from(JSON.stringify(value));
const document = Buffer.from("C1 fixture document.\n");
const scratchEnv = () => Object.fromEntries(Object.entries(process.env).filter(([name]) => /^(systemroot|windir|temp|tmp)$/i.test(name)));

function gitFixture(root, useAlternate) {
  const name = process.platform === "win32" ? "git.exe" : "git";
  const executable = process.env.PATH.split(path.delimiter).filter((dir) => path.isAbsolute(dir))
    .map((dir) => path.join(dir, name)).find((file) => fs.statSync(file, { throwIfNoEntry: false })?.isFile());
  assert.ok(executable, "Git fixture needs a local Git executable");
  const env = { ...scratchEnv(), GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null" };
  function run(directory, args, input) {
    const out = spawnSync(executable, ["--no-replace-objects", "--no-lazy-fetch", ...args],
      { cwd: directory, env, input, shell: false, windowsHide: true });
    assert.equal(out.status, 0, out.error?.message ?? out.stderr.toString());
    return out.stdout;
  }
  const git = (directory, ...args) => run(directory, args);
  function init(directory) {
    fs.mkdirSync(directory);
    git(directory, "init", "-q", "-b", "fixture");
    git(directory, "config", "user.email", "fixture@example.invalid");
    git(directory, "config", "user.name", "C1 fixture");
    git(directory, "config", "core.autocrlf", "false");
    git(directory, "config", "remote.origin.url", "https://github.com/runner5100/MESHAL.git");
  }
  const origin = path.join(root, "source-repo");
  init(origin);
  fs.writeFileSync(path.join(origin, "README.md"), document);
  git(origin, "add", "--", "README.md");
  git(origin, "commit", "-qm", "Fixture initial");
  const revision = git(origin, "rev-parse", "HEAD").toString().trim();
  const commitSha256 = sha256(git(origin, "cat-file", "commit", revision));
  let directory = origin;
  if (useAlternate) {
    directory = path.join(root, "alternate-repo");
    init(directory);
    fs.writeFileSync(path.join(directory, ".git", "objects", "info", "alternates"), path.join(origin, ".git", "objects") + "\n");
  }
  const batch = (id) => run(directory, ["cat-file", "--batch"], Buffer.from(id + "\n", "ascii"));
  return { directory, origin, executable, revision, commitSha256, git, batch };
}

function fixture(t, { count = 3, checkoutKind = "none", timeoutMs = 2000 } = {}) {
  const parent = fs.realpathSync.native(os.tmpdir());
  const root = fs.mkdtempSync(path.join(parent, "meshal-c1-fixture-"));
  const original = fs.lstatSync(root, { bigint: true });
  const directory = path.join(root, "store");
  const referenceDirectory = path.join(root, "reference");
  const reference = createC1Reference(referenceDirectory);
  const stores = new Set();
  t.after(() => {
    for (const store of stores) store.close();
    const current = fs.lstatSync(root, { bigint: true });
    const resolved = fs.realpathSync.native(root);
    assert.ok(current.isDirectory() && current.ino !== 0n && current.ino === original.ino && current.dev === original.dev);
    assert.equal(path.relative(root, resolved), "");
    assert.equal(path.relative(parent, path.dirname(resolved)), "");
    fs.rmSync(resolved, { recursive: true, force: true, maxRetries: 3 });
  });
  createSyntheticState(directory, namespace, reference);
  const checkout = checkoutKind === "none" ? { revision: "a".repeat(40) } : gitFixture(root, checkoutKind === "alternate");
  const issues = Array.from({ length: count }, (_, index) => index + 1);
  const issueNumbers = Object.fromEntries(issues.map((issueId) => [issueId, 1000 + issueId]));
  const policy = { issues, issueNumbers, repositoryId: 950, submitterId: 201, ownerId: 202, publisherId: 203,
    actors: { codex: 207, claude: 208 } };
  const source = new Map(), owners = new Map(), commits = new Map(), controls = new Map(), inbox = new Map(), subscriptions = new Map();
  const remote = { publications: new Map(), workers: new Map(), lookups: [] };
  const calls = [];
  let time = initialTime;
  let fault = () => {};
  let reviewerEvidence = true;
  for (const [provider, actorId] of Object.entries(policy.actors)) {
    subscriptions.set(provider, { verified: true, auth: "subscription", extraPaid: false, actorId, identity: `${provider}-c1`,
      generation: 1, issuer: "subscription-fixture", expiresAt: time + 120_000 });
  }
  const transport = {
    mode: "fixture-github-direct",
    getIssue({ repository: name, number }) {
      assert.equal(name, repository);
      calls.push(number);
      return inbox.get(number) ?? { status: 404 };
    },
  };
  const notObserved = (operation) => ({ verified: true, issuer: "reconciliation-fixture", status: "not-observed", key: operation.key,
    operationDigest: jsonDigest(operation) });
  const lookup = (journal, operation) => {
    remote.lookups.push(operation.key);
    return journal.get(operation.key) ?? notObserved(operation);
  };
  const remember = (journal, operation, reply) => {
    assert.ok(!journal.has(operation.key), "external effect was repeated");
    journal.set(operation.key, reply);
    return reply;
  };
  const workerResult = (op, value) => remember(remote.workers, op, { ...op, verified: true, output: json(value) });
  const ports = {
    mode: "synthetic-c1-fixtures",
    github: {
      inbox: () => ({ private: true, repository, repositoryId: policy.repositoryId }),
      page: () => assert.fail("C1 must not list issues"),
      issue: () => assert.fail("C1 must use the direct connector"),
    },
    authority: {
      source: (issueId) => source.get(issueId),
      owner: (issueId) => owners.get(issueId),
      commit: (issueId) => commits.get(issueId),
      control: (issueId) => controls.get(issueId) ?? "allow",
      subscription: (provider) => subscriptions.get(provider),
      reviewer(issueId, provider) {
        const task = active.store.read().tasks[issueId];
        const identity = subscriptions.get(provider);
        if (!reviewerEvidence) return undefined;
        return { verified: true, issuer: "review-fixture", issueId, requestSha256: task.digest,
          artifactDigest: task.artifact.digest, provider, actorId: identity.actorId, identity: identity.identity,
          expiresAt: time + 60_000 };
      },
    },
    files: () => assert.fail("C1 must verify files using the shared Git verifier"),
    publisher: {
      lookup: (op) => lookup(remote.publications, op),
      perform(op) { return remember(remote.publications, op, { ...op, verified: true, commentId: 100 + remote.publications.size }); },
    },
    workers: {
      lookup: (op) => lookup(remote.workers, op),
      perform(op, input) {
        assert.deepEqual(input.files, [{ path: "README.md", base64: document.toString("base64") }]);
        return workerResult(op, op.phase === "review" ? { status: "approved", artifactDigest: input.evidence.digest } :
          { status: "completed", passed: 2, failed: 0 });
      },
    },
  };
  function open() {
    const external = openC1Reference(referenceDirectory);
    const store = openSyntheticState(directory, namespace, external);
    stores.add(store);
    const bridge = createC1Coordinator({ store, reference: external, policy, ports, transport, checkout,
      now: () => time, timeoutMs, fault: (label) => fault(label) });
    return { store, bridge, external };
  }
  function close() {
    if (!active) return;
    active.store.close();
    stores.delete(active.store);
    active = null;
  }
  function add(issueId) {
    const number = issueNumbers[issueId];
    const body = formatRequest(json({ version: 2, repository, revision: checkout.revision,
      id: `11111111-2222-4333-8444-${String(issueId).padStart(12, "0")}`,
      kind: "review-local-diff", priority: "normal", scope: [{ path: "README.md", sha256: sha256(document) }] }));
    const issue = { id: issueId, number, repositoryId: policy.repositoryId, updatedAt: time, sourceId: `c1-source-${issueId}`,
      edited: false, state: "open", authorId: policy.submitterId, body };
    inbox.set(number, { status: 200, issue });
    const requestSha256 = sha256(body);
    source.set(issueId, { verified: true, issuer: "submission-fixture", channel: "chatgpt-fixture", actorId: policy.submitterId,
      sourceId: issue.sourceId, repositoryId: policy.repositoryId, issueId, requestSha256 });
    owners.set(issueId, { verified: true, issuer: "owner-fixture", ownerId: policy.ownerId,
      sourceId: issue.sourceId, issueId, repositoryId: policy.repositoryId, action: "synthetic-read-cycle",
      record: json({ version: 2, decision: "approved", requestSha256, issuedAt: new Date(time - 1000).toISOString(),
        expiresAt: new Date(time + 3_600_000).toISOString() }) });
    commits.set(issueId, { verified: true, issuer: "commit-fixture", repositoryId: policy.repositoryId,
      issueId, requestSha256, revision: checkout.revision, commitSha256: checkout.commitSha256 });
    return issue;
  }
  let active = open();
  return { root, directory, referenceDirectory, checkout, policy, calls, inbox, source, owners, commits, controls,
    subscriptions, ports, transport, remote, workerResult, add, close, open: () => { active = open(); },
    restart() { close(); active = open(); }, get bridge() { return active.bridge; }, get store() { return active.store; },
    get reference() { return active.external; }, get time() { return time; }, advance(ms) { time += ms; },
    fault: (fn) => { fault = fn; }, reviewerEvidence: (enabled) => { reviewerEvidence = enabled; } };
}

async function receive(f) {
  f.add(1);
  await f.bridge.scan();
  assert.equal(await f.bridge.step(1), "ready");
}

const checkpointFixture = fileURLToPath(new URL("./fixtures/bridge-c1-checkpoint-process.mjs", import.meta.url));

function checkpointProcess(f, mode) {
  const marker = path.join(f.root, mode + "-" + fs.readdirSync(f.root).length + "-" + process.hrtime.bigint());
  const child = spawn(process.execPath, [checkpointFixture, mode, f.directory, f.referenceDirectory, namespace, marker], {
    env: scratchEnv(), shell: false, windowsHide: true, timeout: 16_000, stdio: ["ignore", "pipe", "pipe"],
  });
  let stdout = "", stderr = "";
  child.stdout.setEncoding("utf8").on("data", (chunk) => { stdout += chunk; });
  child.stderr.setEncoding("utf8").on("data", (chunk) => { stderr += chunk; });
  const result = new Promise((resolve, reject) => {
    child.on("error", reject);
    child.on("close", (exitCode) => {
      try { resolve({ exitCode, ...(stdout ? JSON.parse(stdout) : {}), stderr }); }
      catch (error) { reject(error); }
    });
  });
  return {
    child, result,
    signal(event) { fs.writeFileSync(`${marker}.${event}`, ""); },
    async wait(event) {
      const deadline = performance.now() + 8000;
      while (!fs.existsSync(`${marker}.${event}`)) {
        if (child.exitCode !== null || performance.now() >= deadline) throw new Error(`Fixture did not signal ${event}: ${stderr}`);
        await delay(10);
      }
    },
  };
}

test("R1: independent open and read wait while anchor advance is visible before SQLite COMMIT", async (t) => {
  const f = fixture(t);
  const openReader = checkpointProcess(f, "read-existing");
  let writer, newReader;
  try {
    await openReader.wait("opened");
    writer = checkpointProcess(f, "hold");
    await writer.wait("advanced");
    openReader.signal("go");
    newReader = checkpointProcess(f, "read-open");
    await Promise.all([openReader.wait("reading"), newReader.wait("reading")]);
    await delay(150);
    assert.equal(openReader.child.exitCode, null);
    assert.equal(newReader.child.exitCode, null);
  } finally {
    openReader.signal("go");
    writer?.signal("release");
    await Promise.allSettled([openReader.result, writer?.result, newReader?.result]);
  }
  for (const child of [writer, openReader, newReader]) {
    const result = await child.result;
    assert.equal(result.exitCode, 0, result.message ?? result.stderr);
    assert.equal(result.cursor, 1);
  }
});

test("R1: temporary SQLite contention is bounded and distinct from anchor mismatch", async (t) => {
  const f = fixture(t);
  const writer = checkpointProcess(f, "hold");
  let reader;
  try {
    await writer.wait("advanced");
    reader = checkpointProcess(f, "read-open");
    await reader.wait("reading");
    const started = performance.now();
    const result = await reader.result;
    assert.equal(result.exitCode, 1);
    assert.equal(result.code, "SYNTHETIC_CHECKPOINT_BUSY");
    assert.equal(result.message, "Synthetic checkpoint is temporarily busy");
    assert.ok(performance.now() - started < 5000);
    assert.equal(writer.child.exitCode, null);
  } finally {
    writer.signal("release");
    await Promise.allSettled([writer.result, reader?.result]);
  }
  assert.equal(await writer.result.then(({ cursor }) => cursor), 1);
  assert.equal(f.store.read().cursor, 1);
});

test("R1: three independent Node processes update and read without loss or false mismatch", async (t) => {
  const f = fixture(t);
  const workers = Array.from({ length: 3 }, () => checkpointProcess(f, "loop"));
  const results = await Promise.allSettled(workers.map(({ result }) => result));
  for (const entry of results) {
    assert.equal(entry.status, "fulfilled", String(entry.reason));
    assert.equal(entry.value.exitCode, 0, entry.value.message ?? entry.value.stderr);
  }
  assert.equal(f.store.read().cursor, 75);
});

for (const [mode, exitCode] of [["cut-before", 81], ["cut-after", 82]]) {
  test(`R1: abrupt process exit ${mode === "cut-before" ? "before" : "after"} SQLite COMMIT`, async (t) => {
    const f = fixture(t);
    const result = await checkpointProcess(f, mode).result;
    assert.equal(result.exitCode, exitCode, result.message ?? result.stderr);
    f.close();
    if (mode === "cut-before") assert.throws(() => f.open(), /external checkpoint does not match/);
    else {
      f.open();
      assert.equal(f.store.read().cursor, 1);
    }
  });
}

test("R1: an intent persisted before reserve is reconciled without dispatch after restart", async (t) => {
  const f = fixture(t, { checkoutKind: "normal" });
  await receive(f);
  f.fault((label) => { if (label === "after-execute-intent") throw Error("fixture interruption before reserve"); });
  await assert.rejects(f.bridge.step(1), /before reserve/);
  const pending = f.store.read().tasks[1].pending;
  assert.equal(pending.phase, "execute");
  const reservation = path.join(f.referenceDirectory, `effect-${pending.key}.json`);
  assert.ok(!fs.existsSync(reservation));
  f.fault(() => {});
  f.advance(30_001);
  f.restart();
  assert.equal(await f.bridge.step(1), "needs-reconciliation");
  assert.ok(f.remote.lookups.includes(pending.key));
  assert.ok(!fs.existsSync(reservation));
  assert.equal(f.remote.workers.size, 0);
});

function nestedGit(t, alternate = false) {
  const f = fixture(t, { checkoutKind: alternate ? "alternate" : "normal" });
  const { origin, directory, executable, git, batch } = f.checkout;
  const scopedPath = "docs/deep/note.md";
  const alternateContent = Buffer.from("Not in the independently pinned commit.\n");
  fs.mkdirSync(path.join(origin, "docs", "deep"), { recursive: true });
  const local = path.join(origin, scopedPath);
  fs.writeFileSync(local, document);
  git(origin, "add", "--", scopedPath);
  git(origin, "commit", "-qm", "Nested approved fixture");
  const revision = git(origin, "rev-parse", "HEAD").toString().trim();
  const commitSha256 = sha256(git(origin, "cat-file", "commit", revision));
  fs.writeFileSync(local, alternateContent);
  git(origin, "add", "--", scopedPath);
  git(origin, "commit", "-qm", "Different nested fixture");
  const ids = (ref) => Object.fromEntries([
    ["commit", ref], ["root", ref + "^{tree}"], ["subtree", ref + ":docs/deep"], ["blob", ref + ":" + scopedPath],
  ].map(([key, expression]) => [key, git(origin, "rev-parse", expression).toString().trim()]));
  const pinned = ids(revision), other = ids("HEAD");
  function replace(key, wrongType = null) {
    const type = wrongType ?? (["root", "subtree"].includes(key) ? "tree" : key);
    const source = wrongType === "tree" ? other.subtree : other[key];
    const content = git(origin, "cat-file", type, source);
    const id = pinned[key];
    const file = path.join(origin, ".git", "objects", id.slice(0, 2), id.slice(2));
    fs.unlinkSync(file);
    fs.writeFileSync(file, deflateSync(Buffer.concat([Buffer.from(`${type} ${content.length}\0`, "ascii"), content])), { flag: "wx" });
  }
  const request = (content = document) => ({ repository, revision, scope: [{ path: scopedPath, sha256: sha256(content) }] });
  return { directory, executable, batch, replace, request, pinned, alternateContent,
    proof: { commitSha256, scopeByteLimit: 64 * 1024 } };
}

for (const alternate of [false, true]) {
  for (const object of ["root", "subtree", "blob"]) {
    test(`R2: rejects a forged ${object} with the original loose ID in ${alternate ? "alternates" : "local storage"}`, (t) => {
      const f = nestedGit(t, alternate);
      assert.equal(verifyScope(f.request(), f.directory, f.executable, f.proof)[0].bytes.toString(), document.toString());
      f.replace(object);
      assert.throws(() => verifyScope(f.request(f.alternateContent), f.directory, f.executable, f.proof), /Git object type, length or ID/);
    });
  }
}

test("R2: rejects an object stored with the wrong type beneath the approved blob ID", (t) => {
  const f = nestedGit(t);
  f.replace("blob", "tree");
  assert.throws(() => verifyScope(f.request(), f.directory, f.executable, f.proof), /Git object type, length or ID/);
});

test("R2: the commit itself must match its Git ID in addition to the SHA-256 proof", (t) => {
  const f = nestedGit(t);
  f.replace("commit");
  const batch = f.batch(f.pinned.commit);
  const digest = sha256(batch.subarray(batch.indexOf(0x0a) + 1, -1));
  assert.throws(() => verifyScope(f.request(f.alternateContent), f.directory, f.executable,
    { ...f.proof, commitSha256: digest }), /Git object type, length or ID/);
});

test("R2: parsing uses the verified tree bytes even if the loose object changes immediately after capture", (t) => {
  const f = nestedGit(t, true);
  let reads = 0;
  const files = verifyPinnedGitScope(f.request(), f.proof, (id) => {
    const batch = f.batch(id);
    if (id === f.pinned.root) {
      reads++;
      f.replace("root");
    }
    return batch;
  }, () => 1000);
  assert.equal(reads, 1);
  assert.deepEqual(files[0].bytes, document);
  assert.throws(() => verifyScope(f.request(f.alternateContent), f.directory, f.executable, f.proof), /Git object type, length or ID/);
});

test("R2: pinned Git enforces declared length, cumulative content limit and a shared deadline", (t) => {
  const f = nestedGit(t);
  assert.throws(() => verifyScope(f.request(), f.directory, f.executable, { ...f.proof, scopeByteLimit: document.length - 1 }), /byte limit/);
  const twoFiles = f.request();
  twoFiles.scope.unshift({ path: "README.md", sha256: sha256(document) });
  assert.throws(() => verifyScope(twoFiles, f.directory, f.executable, { ...f.proof, scopeByteLimit: document.length + 1 }), /byte limit/);
  assert.throws(() => verifyPinnedGitScope(f.request(), f.proof, (id) => {
    const response = f.batch(id);
    return id === f.pinned.blob ? response.subarray(0, response.length - 1) : response;
  }, () => 1000), /Git object type, length or ID/);
  let left = 120, calls = 0;
  assert.throws(() => verifyPinnedGitScope(f.request(), f.proof, (id, maxBuffer, timeout) => {
    calls++;
    assert.ok(maxBuffer > 0);
    assert.equal(timeout, 120);
    left = 0;
    return f.batch(id);
  }, () => left), /timed out/);
  assert.equal(calls, 1);
  assert.throws(() => verifyPinnedGitScope(f.request(), f.proof, () => assert.fail("expired deadline started Git"), () => 0), /timed out/);
});

test("C1 direct: isolated source timeout, equal timestamps, late response and durable independent cursors", async (t) => {
  const f = fixture(t, { timeoutMs: 30 });
  const one = f.add(1);
  const two = f.add(2);
  const get = f.transport.getIssue;
  let aborted = false;
  f.transport.getIssue = (query, signal) => {
    if (query.number !== one.number) return get(query);
    f.calls.push(query.number);
    return new Promise((resolve) => signal.addEventListener("abort", () => {
      aborted = true;
      setTimeout(() => resolve(f.inbox.get(one.number)), 20);
    }, { once: true }));
  };
  assert.equal(await f.bridge.scan(), "direct-incomplete");
  assert.ok(aborted);
  assert.deepEqual(f.store.read().directCursors, { 2: two.updatedAt });
  assert.deepEqual(f.bridge.queue(), [2]);
  f.restart();
  f.transport.getIssue = get;
  await f.bridge.scan();
  assert.deepEqual(f.bridge.queue(), [1, 2]);
  assert.deepEqual(f.store.read().directCursors, { 1: one.updatedAt, 2: two.updatedAt });
  one.edited = true;
  await f.bridge.scan();
  assert.equal(f.store.read().tasks[1].status, "blocked");
  assert.equal(f.store.read().directCursors[1], one.updatedAt);
});

test("C1 direct: unavailable source proof isolates one issue and a same-timestamp retry is not skipped", async (t) => {
  const f = fixture(t);
  f.add(1);
  f.add(2);
  const proof = f.source.get(1);
  f.source.delete(1);
  assert.equal(await f.bridge.scan(), "direct-incomplete");
  assert.deepEqual(f.bridge.queue(), [2]);
  f.restart();
  f.source.set(1, proof);
  await f.bridge.scan();
  assert.deepEqual(f.bridge.queue(), [1, 2]);
});

test("C1 direct: a stale delivery cannot supersede the durable cursor", async (t) => {
  const f = fixture(t);
  const task = f.add(1);
  await f.bridge.scan();
  f.advance(2000);
  task.updatedAt = f.time;
  await f.bridge.scan();
  task.updatedAt--;
  task.edited = true;
  assert.equal(await f.bridge.step(1), "inbox-unavailable");
  await f.bridge.scan();
  assert.equal(f.store.read().directCursors[1], f.time);
  assert.deepEqual(f.bridge.queue(), [1]);
  assert.equal(f.remote.publications.size, 0);
});

test("C1 direct: scope is bounded to 64 direct GETs and rejects a mismatched issue number", async (t) => {
  const f = fixture(t, { count: 64 });
  const issue = f.add(1);
  issue.number = f.policy.issueNumbers[2];
  await f.bridge.scan();
  assert.equal(f.calls.length, 64);
  assert.deepEqual(f.calls, Object.values(f.policy.issueNumbers));
  assert.equal(f.store.read().directCursors, undefined);
  assert.throws(() => createDirectIssueConnector({ ...f.policy, issues: [...f.policy.issues, 65],
    issueNumbers: { ...f.policy.issueNumbers, 65: 1065 } }, f.transport), /Invalid synthetic direct issue policy/);
});

test("C1 direct: rate limit survives restart, preserves earlier cursors and honors owner stop before GET", async (t) => {
  const f = fixture(t);
  const one = f.add(1);
  const two = f.add(2);
  const three = f.add(3);
  f.inbox.set(two.number, { status: 429, retryAt: f.time + 5000 });
  assert.equal(await f.bridge.scan(), "rate-limited");
  assert.deepEqual(f.calls, [one.number, two.number]);
  assert.deepEqual(f.store.read().directCursors, { 1: one.updatedAt });
  f.restart();
  assert.equal(await f.bridge.scan(), "rate-limited");
  assert.equal(await f.bridge.step(1), "inbox-unavailable");
  assert.equal(f.calls.length, 2);
  f.advance(5000);
  f.inbox.set(two.number, { status: 200, issue: two });
  f.controls.set(1, "stop");
  f.controls.set(3, "revoked");
  assert.equal(await f.bridge.scan(), "scanned");
  assert.equal(f.calls.at(-1), two.number);
  assert.ok(!f.calls.includes(three.number));
  assert.deepEqual(f.bridge.queue(), [1, 2]);
  f.controls.set(2, "stop");
  assert.equal(await f.bridge.scan(), "stopped");
  assert.equal(f.calls.length, 3);
});

test("C1 Git: independent commit proof and PR8 verification complete the read-only fixture cycle", async (t) => {
  const f = fixture(t, { checkoutKind: "normal" });
  // A dirty working copy must not affect verification or the bytes given to the fixtures.
  fs.writeFileSync(path.join(f.checkout.directory, "README.md"), "Unverified working copy.\n");
  await receive(f);
  assert.equal(await f.bridge.step(1), "awaiting-review");
  assert.equal(await f.bridge.step(1), "reviewed");
  assert.equal(await f.bridge.step(1), "completed");
  assert.equal(f.remote.publications.size, 2);
  assert.equal(f.remote.workers.size, 2);
});

for (const change of ["none", "wrong-commit", "wrong-issuer"]) {
  test(`C1 Git: alternates and a matching local origin are insufficient with ${change} independent proof`, async (t) => {
    const f = fixture(t, { checkoutKind: "alternate" });
    await receive(f);
    const proof = f.commits.get(1);
    if (change === "none") f.commits.delete(1);
    if (change === "wrong-commit") proof.commitSha256 = "f".repeat(64);
    if (change === "wrong-issuer") proof.issuer = "local-origin";
    assert.equal(await f.bridge.step(1), "blocked");
    assert.equal(f.remote.workers.size, 0);
  });
}

test("C1 Git: independently pinned bytes from alternates match, even when the checkout installs a replacement ref", async (t) => {
  const f = fixture(t, { checkoutKind: "alternate" });
  const { directory, revision, git } = f.checkout;
  git(directory, "update-ref", "HEAD", revision);
  fs.writeFileSync(path.join(directory, "README.md"), "Wrong replacement content.\n");
  git(directory, "add", "--", "README.md");
  git(directory, "commit", "-qm", "Replacement fixture");
  const replacement = git(directory, "rev-parse", "HEAD").toString().trim();
  git(directory, "replace", revision, replacement);
  await receive(f);
  assert.equal(await f.bridge.step(1), "awaiting-review");
  assert.equal(f.remote.workers.size, 1);
});

test("C1 reference: restoring a valid but older SQLite snapshot stops before any effect and cannot fall back", async (t) => {
  const f = fixture(t, { checkoutKind: "normal" });
  await receive(f);
  f.close();
  const db = path.join(f.directory, "synthetic.sqlite");
  const old = path.join(f.root, "old-copy.sqlite");
  fs.copyFileSync(db, old);
  f.open();
  assert.equal(await f.bridge.step(1), "awaiting-review");
  assert.equal(f.remote.workers.size, 1);
  const recent = f.reference;
  f.close();
  fs.copyFileSync(old, db);
  assert.throws(() => openSyntheticState(f.directory, namespace, recent), /external checkpoint does not match/);
  assert.throws(() => openSyntheticState(f.directory, namespace), /external checkpoint does not match/);
  assert.equal(f.remote.workers.size, 1);
});

test("C1 reference: a crash between anchor advance and database commit stops instead of accepting an older state", (t) => {
  const f = fixture(t);
  f.close();
  const external = openC1Reference(f.referenceDirectory);
  const wrapped = { ...external, advance(...args) { external.advance(...args); throw Error("fixture crash after anchor"); } };
  const store = openSyntheticState(f.directory, namespace, wrapped);
  try {
    assert.throws(() => store.update((state) => { state.cursor = 1; }), /fixture crash after anchor/);
  } finally { store.close(); }
  assert.throws(() => openSyntheticState(f.directory, namespace, external), /external checkpoint does not match/);
  assert.equal(f.remote.workers.size + f.remote.publications.size, 0);
});

test("C1 reference: a reserved effect with a late receipt is reconciled once without retry", async (t) => {
  const f = fixture(t, { checkoutKind: "normal", timeoutMs: 60 });
  await receive(f);
  const perform = f.ports.workers.perform;
  let late;
  f.ports.workers.perform = (op, input) => {
    late = () => perform(op, input);
    return new Promise(() => {});
  };
  assert.equal(await f.bridge.step(1), "needs-reconciliation");
  f.restart();
  assert.equal(await f.bridge.step(1), "needs-reconciliation");
  assert.equal(f.remote.workers.size, 0);
  late();
  f.ports.workers.perform = perform;
  assert.equal(await f.bridge.step(1), "awaiting-review");
  assert.equal(f.remote.workers.size, 1);
});

test("C1 reference: an external reservation already present forbids dispatch even with an absence observation", async (t) => {
  const f = fixture(t, { checkoutKind: "normal" });
  await receive(f);
  f.fault((label) => {
    if (label === "before-execute-effect") assert.ok(f.reference.reserve(f.store.read().tasks[1].pending));
  });
  assert.equal(await f.bridge.step(1), "needs-reconciliation");
  f.restart();
  assert.equal(await f.bridge.step(1), "needs-reconciliation");
  assert.equal(f.remote.workers.size, 0);
});

test("C1 reference: missing lookup prevents both dispatch and replay after reopening", async (t) => {
  const f = fixture(t);
  f.add(1);
  await f.bridge.scan();
  delete f.ports.publisher.lookup;
  assert.equal(await f.bridge.step(1), "needs-reconciliation");
  f.restart();
  assert.equal(await f.bridge.step(1), "needs-reconciliation");
  assert.equal(f.remote.publications.size, 0);
});

test("C1 reference: unverified or mismatching absence proof cannot authorize dispatch", async (t) => {
  const f = fixture(t);
  f.add(1);
  await f.bridge.scan();
  f.ports.publisher.lookup = (operation) => ({ verified: true, issuer: "reconciliation-fixture", status: "not-observed",
    key: operation.key, operationDigest: "e".repeat(64) });
  assert.equal(await f.bridge.step(1), "needs-reconciliation");
  assert.equal(f.remote.publications.size, 0);
});

test("C1 N1: retained legacy result intent is explicitly referred to the operator, with no lookup or publication", async (t) => {
  const f = fixture(t);
  await receive(f);
  f.store.update((state) => {
    const task = state.tasks[1];
    task.status = "reviewed";
    task.artifact = { digest: "a".repeat(64), passed: 1, failed: 5 };
    task.pending = { phase: "result", key: "f".repeat(64) };
  });
  const lookups = f.remote.lookups.length;
  assert.equal(await f.bridge.step(1), "blocked");
  f.restart();
  assert.equal(f.store.read().tasks[1].intervention, "legacy-result-needs-operator");
  assert.equal(f.store.read().tasks[1].pending.phase, "result");
  assert.equal(f.remote.lookups.length, lookups);
  assert.equal(f.remote.publications.size, 1);
});

test("C1 N2: a failed partial result is preserved and blocked before another model can reset counters", async (t) => {
  const f = fixture(t, { checkoutKind: "normal" });
  await receive(f);
  f.ports.workers.perform = (op) => f.workerResult(op, { status: "weekly-limit", resetAt: null, passed: 1, failed: 1 });
  assert.equal(await f.bridge.step(1), "blocked");
  f.restart();
  assert.equal(await f.bridge.step(1), "unavailable");
  const task = f.store.read().tasks[1];
  assert.equal(task.progress.failed, 1);
  assert.equal(task.blockedReason, "failed-checks");
  assert.equal(f.remote.workers.size, 1);
  assert.equal(f.remote.publications.size, 1);
});

test("C1 evidence: an unverified or missing submission or owner issuer never publishes a receipt", async (t) => {
  const f = fixture(t);
  f.add(1);
  f.add(2);
  f.source.get(1).issuer = "shared-github-login";
  delete f.owners.get(2).issuer;
  await f.bridge.scan();
  assert.deepEqual(f.bridge.queue(), [2]);
  assert.equal(await f.bridge.step(2), "waiting-approval");
  assert.equal(f.remote.publications.size, 0);
});

test("C1 evidence: unknown subscription evidence and paid fallback prevent model dispatch", async (t) => {
  const f = fixture(t);
  await receive(f);
  f.subscriptions.get("codex").extraPaid = true;
  f.subscriptions.get("claude").issuer = "unverified";
  assert.equal(await f.bridge.step(1), "waiting-auth");
  assert.equal(f.remote.workers.size, 0);
});

test("C1 evidence: separate reviewer proof must bind the artifact before review and before publication", async (t) => {
  const f = fixture(t, { checkoutKind: "normal" });
  await receive(f);
  assert.equal(await f.bridge.step(1), "awaiting-review");
  f.reviewerEvidence(false);
  assert.equal(await f.bridge.step(1), "awaiting-review");
  assert.equal(f.remote.workers.size, 1);
  f.reviewerEvidence(true);
  const review = f.ports.authority.reviewer;
  f.ports.authority.reviewer = (...args) => ({ ...review(...args), artifactDigest: "f".repeat(64) });
  assert.equal(await f.bridge.step(1), "awaiting-review");
  f.ports.authority.reviewer = review;
  assert.equal(await f.bridge.step(1), "reviewed");
  f.reviewerEvidence(false);
  assert.equal(await f.bridge.step(1), "awaiting-review");
  assert.equal(f.remote.publications.size, 1);
  assert.equal(f.remote.workers.size, 2);
  f.reviewerEvidence(true);
  assert.equal(await f.bridge.step(1), "completed");
});

test("C1 evidence: losing reviewer proof after publication intent prevents the result effect", async (t) => {
  const f = fixture(t, { checkoutKind: "normal" });
  await receive(f);
  await f.bridge.step(1);
  assert.equal(await f.bridge.step(1), "reviewed");
  f.fault((label) => { if (label === "before-result-effect") f.reviewerEvidence(false); });
  assert.equal(await f.bridge.step(1), "awaiting-review");
  assert.equal(f.store.read().tasks[1].pending.phase, "result");
  assert.equal(f.remote.publications.size, 1);
});
