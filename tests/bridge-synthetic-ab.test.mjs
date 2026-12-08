import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { formatRequest } from "../scripts/meshal-local-coordination.mjs";
import { createSyntheticState, openSyntheticState } from "../scripts/bridge-synthetic-store.mjs";
import { createSyntheticCoordinator } from "../scripts/bridge-synthetic.mjs";
import { sha256 } from "../scripts/bridge-synthetic-protocol.mjs";

const policy = { repositoryId: 101, submitterId: 11, ownerId: 12, publisherId: 13,
  actors: { codex: 21, claude: 22 }, issues: [1, 2, 3, 4, 5] };
const initialTime = Date.parse("2031-02-03T12:00:00.000Z");
const namespace = "meshal-ab-synthetic-fixture";
const bytes = Buffer.from("Document in the synthetic checkout.\n");
const cli = fileURLToPath(new URL("./fixtures/bridge-synthetic-cli.mjs", import.meta.url));
const noop = () => {};
const json = (value) => Buffer.from(JSON.stringify(value));
const fixtureEnvironment = () => Object.fromEntries(Object.entries(process.env).filter(([name]) => /^(systemroot|windir|temp|tmp)$/i.test(name)));

function fixture(t, { timeoutMs = 2000, fakeProcesses = false } = {}) {
  const parent = fs.realpathSync.native(os.tmpdir());
  const root = fs.mkdtempSync(path.join(parent, "meshal-ab-fixture-"));
  const original = fs.lstatSync(root, { bigint: true });
  const directory = path.join(root, "state");
  createSyntheticState(directory, namespace);
  let time = initialTime;
  let local;
  let afterFault = noop;
  const openStores = new Set();
  const inbox = new Map(), proofs = new Map(), owners = new Map(), controls = new Map();
  const comments = new Map(), runs = new Map(), subscriptions = new Map();
  const log = { pages: [], publications: [], workers: [] };
  const user = { private: true, repository: "runner5100/meshal", repositoryId: policy.repositoryId };
  for (const [provider, actorId] of Object.entries(policy.actors)) {
    subscriptions.set(provider, { auth: "subscription", verified: true, extraPaid: false, actorId,
      identity: `${provider}-fixture-identity`, generation: 1 });
  }
  const ports = {
    mode: "synthetic-fixtures",
    github: {
      inbox: () => user,
      page({ after, until, pageKey, issueIds = [...inbox.keys()] }) {
        log.pages.push({ after, until, pageKey, issueIds });
        const items = [...inbox.values()].filter((issue) => issueIds.includes(issue.id) && issue.updatedAt >= after && issue.updatedAt <= until);
        return { items, next: null };
      },
      issue: (id) => inbox.get(id) ?? null,
    },
    authority: {
      source: (id) => proofs.get(id) ?? null,
      owner: (id) => owners.get(id) ?? null,
      control: (id) => controls.get(id) ?? "allow",
      subscription: (provider) => subscriptions.get(provider) ?? null,
    },
    files: (_revision, scope) => scope.map(({ path }) => ({ path, bytes })),
    publisher: {
      perform(op, input) {
        const valid = policy.issues.includes(op.issueId) && op.actorId === policy.publisherId &&
          ["receipt", "result"].includes(op.phase) && input.issueId === op.issueId;
        assert.ok(valid);
        assert.ok(!comments.has(op.key), "duplicate publication effect");
        log.publications.push({ ...op, input });
        const reply = { verified: true, ...op, commentId: comments.size + 1000 };
        comments.set(op.key, reply);
        return reply;
      },
      lookup: (op) => comments.get(op.key) ?? null,
    },
    workers: {
      async perform(op, input, signal) {
        assert.ok(!runs.has(op.key), "duplicate worker effect");
        log.workers.push({ ...op, input });
        const output = fakeProcesses ? await fixtureCLI(op, input, signal) : json(op.phase === "review"
          ? { status: "approved", artifactDigest: input.evidence.digest }
          : { status: "completed", passed: (input.evidence?.passed ?? 0) + 2, failed: 0 });
        const reply = { verified: true, ...op, output };
        runs.set(op.key, reply);
        return reply;
      },
      lookup: (op) => runs.get(op.key) ?? null,
    },
  };

  function open() {
    const store = openSyntheticState(directory, namespace);
    openStores.add(store);
    return { store, bridge: createSyntheticCoordinator({ store, policy, ports, timeoutMs,
      now: () => time, fault: (label) => afterFault(label) }) };
  }
  function close(store) {
    store.close();
    openStores.delete(store);
  }
  function recreateWorker() {
    close(local.store);
    local = open();
  }
  function approve(issueId, edits = {}) {
    const issue = inbox.get(issueId);
    const owner = { verified: true, ownerId: policy.ownerId, issueId, repositoryId: policy.repositoryId,
      sourceId: issue.sourceId, action: "synthetic-read-cycle", record: json({
        version: 2, requestSha256: sha256(issue.body), decision: "approved",
        issuedAt: new Date(time - 1000).toISOString(), expiresAt: new Date(time + 7_200_000).toISOString(), ...edits,
      }) };
    owners.set(issueId, owner);
    return owner;
  }
  function add(issueId, changes = {}) {
    const fields = { version: 2, repository: "runner5100/meshal", kind: "review-local-diff", priority: "normal",
      revision: "a".repeat(40), id: `11111111-2222-4333-8444-55555555555${issueId}`,
      scope: [{ path: `docs/item-${issueId}.md`, sha256: sha256(bytes) }], ...changes };
    const issue = { id: issueId, repositoryId: policy.repositoryId, edited: false, state: "open", updatedAt: time,
      body: formatRequest(json(fields)), authorId: policy.submitterId, author: { login: "shared-handle" },
      sourceId: `fixture-source-${issueId}`, note: "This untrusted text must not reach either worker" };
    inbox.set(issueId, issue);
    attest(issueId);
    approve(issueId);
    return issue;
  }
  function attest(issueId) {
    const issue = inbox.get(issueId);
    proofs.set(issueId, { verified: true, channel: "chatgpt-fixture", actorId: issue.authorId, sourceId: issue.sourceId,
      repositoryId: issue.repositoryId, issueId, requestSha256: sha256(issue.body) });
  }

  local = open();
  t.after(() => {
    for (const store of openStores) store.close();
    const current = fs.lstatSync(root, { bigint: true });
    const resolved = fs.realpathSync.native(root);
    assert.ok(current.isDirectory() && current.ino !== 0n && current.ino === original.ino && current.dev === original.dev);
    assert.equal(path.relative(root, resolved), "");
    assert.equal(path.relative(parent, path.dirname(resolved)), "");
    fs.rmSync(resolved, { recursive: true, force: true, maxRetries: 3 });
  });
  return {
    root, directory, ports, log, user, inbox, owners, proofs, controls, comments, runs, subscriptions, add, attest, approve, open, close,
    recreateWorker, get bridge() { return local.bridge; }, get store() { return local.store; },
    get time() { return time; }, advance: (ms) => { time += ms; }, fault: (fn) => { afterFault = fn; },
    putWorker(op, value, changes = {}) {
      const output = Buffer.isBuffer(value) ? value : json(value);
      const reply = { verified: true, ...op, output, ...changes };
      log.workers.push(op);
      runs.set(op.key, reply);
      return reply;
    },
  };
}

function fixtureCLI(op, input, signal) {
  // Native executable and fixed fixture path. No shell, credentials or lookup via PATH.
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cli, op.provider, op.phase], {
      env: fixtureEnvironment(), signal, shell: false, windowsHide: true, stdio: ["pipe", "pipe", "ignore"],
    });
    const chunks = [];
    let length = 0;
    child.stdout.on("data", (chunk) => {
      length += chunk.length;
      if (length > 4096) child.kill();
      else chunks.push(chunk);
    });
    child.stdin.on("error", reject);
    child.on("error", reject);
    child.on("close", (code) => code === 0 && length <= 4096 ? resolve(Buffer.concat(chunks)) : reject(new Error("Fixture CLI failed")));
    child.stdin.end(json(input));
  });
}

async function drive(f, issueId = 1) {
  let outcome;
  for (let i = 0; i < 8; i++) {
    outcome = await f.bridge.step(issueId);
    if (!["ready", "running", "awaiting-review", "reviewed"].includes(outcome)) return outcome;
    if (outcome === "awaiting-review" && (f.store.read().tasks[issueId].pending || i >= 4)) return outcome;
  }
  return outcome;
}

test("A: paged private intake through two isolated CLI fixtures, independent review and final publication", async (t) => {
  const f = fixture(t, { fakeProcesses: true });
  const task = f.add(1);
  f.add(2, { priority: "high" });
  f.ports.github.page = ({ pageKey }) => pageKey === null
    ? { items: [task], next: "page-2" } : { items: [task, f.inbox.get(2)], next: null };
  assert.equal(await f.bridge.scan(), "scanned");
  assert.deepEqual(f.bridge.queue(), [2, 1]);
  assert.equal(await drive(f), "completed");
  assert.deepEqual(f.log.workers.map(({ provider, phase }) => [provider, phase]), [["codex", "execute"], ["claude", "review"]]);
  assert.ok(f.log.workers.every(({ input }) => Object.keys(input).length === 4 &&
    input.files.length === 1 && !JSON.stringify(input).includes(task.note)));
  const state = f.store.read();
  assert.equal(state.tasks[1].artifact.passed, 2);
  assert.equal(state.tasks[1].review.artifactDigest, state.tasks[1].artifact.digest);
  assert.equal(state.tasks[1].review.actorId, policy.actors.claude);
  assert.deepEqual(f.log.publications.map(({ issueId, phase }) => [issueId, phase]), [[1, "receipt"], [1, "result"]]);
  assert.deepEqual(state.audit.filter(({ event }) => ["received", "ready", "running", "awaiting-review", "reviewed", "completed"].includes(event))
    .filter(({ issueId }) => issueId === 1).map(({ event }) => event),
  ["received", "ready", "running", "awaiting-review", "reviewed", "completed"]);
  f.recreateWorker();
  assert.equal(await f.bridge.scan(), "scanned");
  assert.equal(await f.bridge.step(1), "unavailable");
  assert.equal(f.comments.size, 2);
});

test("A/B: full paging, overlap after restart and no cursor movement on a failed or looping page", async (t) => {
  const f = fixture(t);
  const one = f.add(1);
  f.ports.github.page = ({ pageKey }) => ({ items: pageKey === null ? [one] : [], next: "same-page" });
  assert.equal(await f.bridge.scan(), "paging-incomplete");
  assert.equal(f.store.read().cursor, 0);
  f.ports.github.page = ({ pageKey }) => {
    if (pageKey !== null) throw Error("synthetic network error");
    return { items: [one], next: "next" };
  };
  assert.equal(await f.bridge.scan(), "paging-incomplete");
  assert.deepEqual(f.bridge.queue(), []);
  f.ports.github.page = ({ after, pageKey }) => {
    f.log.pages.push(after);
    return pageKey === null ? { items: [one], next: "next" } :
      { items: [...f.inbox.values()], next: null };
  };
  assert.equal(await f.bridge.scan(), "scanned");
  assert.equal(f.store.read().cursor, f.time);
  f.recreateWorker();
  f.advance(500);
  f.add(2).updatedAt = initialTime - 500;
  assert.equal(await f.bridge.scan(), "scanned");
  assert.equal(f.log.pages.at(-1), initialTime - 60_000);
  assert.deepEqual(f.bridge.queue(), [1, 2]);
  assert.equal(f.store.read().audit.filter(({ event }) => event === "received").length, 2);
});

test("R2: 300 unrelated issues never consume the page budget for allowlisted issues with equal timestamps", async (t) => {
  const f = fixture(t);
  const first = f.add(1);
  const second = f.add(2);
  const updates = Array.from({ length: 300 }, (_, index) => ({ id: 100 + index, updatedAt: f.time }));
  updates.push(first, second);
  const readPages = [];
  f.ports.github.page = ({ after, until, pageKey, issueIds }) => {
    readPages.push({ pageKey, issueIds });
    const selected = updates.filter(({ id, updatedAt }) =>
      (!issueIds || issueIds.includes(id)) && updatedAt >= after && updatedAt <= until);
    const offset = Number(pageKey ?? 0);
    return { items: selected.slice(offset, offset + 1), next: offset + 1 < selected.length ? String(offset + 1) : null };
  };
  assert.equal(await f.bridge.scan(), "scanned");
  assert.equal(f.store.read().cursor, f.time);
  assert.deepEqual(f.bridge.queue(), [1, 2]);
  assert.equal(readPages.length, 2);
  assert.ok(readPages.every(({ issueIds }) => JSON.stringify(issueIds) === JSON.stringify(policy.issues)));
  f.recreateWorker();
  assert.equal(await f.bridge.scan(), "scanned");
  assert.equal(f.store.read().audit.filter(({ event }) => event === "received").length, 2);
});

for (const [name, pages, perPage, expected] of [
  ["page limit", 16, 1, "scanned"], ["page limit exceeded", 17, 1, "paging-incomplete"],
  ["item limit", 1, 256, "scanned"], ["item limit exceeded", 1, 257, "paging-incomplete"],
]) {
  test(`R2: ${name} preserves bounded paging and advances only on completion`, async (t) => {
    const f = fixture(t);
    const issue = f.add(1);
    let calls = 0;
    f.ports.github.page = ({ pageKey, issueIds }) => {
      assert.deepEqual(issueIds, policy.issues);
      calls++;
      const page = Number(pageKey ?? 0);
      return { items: Array(perPage).fill(issue), next: page + 1 < pages ? String(page + 1) : null };
    };
    assert.equal(await f.bridge.scan(), expected);
    assert.equal(calls, Math.min(pages, 16));
    assert.equal(f.store.read().cursor, expected === "scanned" ? f.time : 0);
    assert.deepEqual(f.bridge.queue(), expected === "scanned" ? [1] : []);
  });
}

test("R2: unresolved proof stalls the cursor and restart replays same-timestamp pages without duplicating work", async (t) => {
  const f = fixture(t);
  f.add(1);
  await f.bridge.scan();
  const cursor = f.store.read().cursor;
  f.advance(90_001);
  const first = f.add(2);
  const second = f.add(3);
  const afters = [];
  f.ports.github.page = ({ after, pageKey }) => {
    afters.push(after);
    return pageKey === null ? { items: [first], next: "next" } : { items: [first, second], next: null };
  };
  const source = f.ports.authority.source;
  f.ports.authority.source = (id) => id === 3 ? undefined : source(id);
  assert.equal(await f.bridge.scan(), "origin-unavailable");
  assert.equal(f.store.read().cursor, cursor);
  assert.deepEqual(f.bridge.queue(), [1]);
  assert.ok(f.store.read().audit.some(({ issueId, event }) => issueId === 3 && event === "scan-origin-unavailable"));
  f.recreateWorker();
  f.ports.authority.source = source;
  assert.equal(await f.bridge.scan(), "scanned");
  assert.ok(afters.every((after) => after === cursor - 60_000));
  assert.equal(f.store.read().cursor, f.time);
  assert.deepEqual(f.bridge.queue(), [1, 2, 3]);
  assert.equal(f.store.read().audit.filter(({ event }) => event === "received").length, 3);
});

test("R2: an out-of-scope page fails closed without advancing or consulting its proof", async (t) => {
  const f = fixture(t);
  const issue = f.add(1);
  f.ports.github.page = () => ({ items: [issue, { id: 999, updatedAt: f.time }], next: null });
  const proofReads = [];
  f.ports.authority.source = (id) => { proofReads.push(id); return f.proofs.get(id); };
  assert.equal(await f.bridge.scan(), "paging-incomplete");
  assert.equal(f.store.read().cursor, 0);
  assert.deepEqual(f.bridge.queue(), []);
  assert.deepEqual(proofReads, [1]);
  assert.ok(f.store.read().audit.some(({ event }) => event === "page-outside-allowlist"));
});

test("R2: conflicting page versions are explicitly rejected in the audit", async (t) => {
  const f = fixture(t);
  const issue = f.add(1);
  f.ports.github.page = ({ pageKey }) => pageKey === null
    ? { items: [issue], next: "next" } : { items: [{ ...issue, edited: true }], next: null };
  assert.equal(await f.bridge.scan(), "scanned");
  assert.deepEqual(f.bridge.queue(), []);
  assert.ok(f.store.read().audit.some(({ issueId, event }) => issueId === 1 && event === "rejected-conflicting-pages"));
});

test("A/B: numeric actor, original body, private inbox, scope, source and UUID/digest dedupe", async (t) => {
  const f = fixture(t);
  const one = f.add(1);
  f.add(2).authorId = 999;
  f.add(3).body = Buffer.from('{"instructions":"secret-not-for-the-log"}');
  f.add(4).sourceId = one.sourceId;
  f.attest(4);
  f.add(5).body = one.body;
  f.attest(5);
  f.user.private = false;
  assert.equal(await f.bridge.scan(), "inbox-unavailable");
  assert.deepEqual(f.bridge.queue(), []);
  f.user.private = true;
  assert.equal(await f.bridge.scan(), "scanned");
  assert.deepEqual(f.bridge.queue(), [1]);
  f.inbox.get(1).edited = true;
  assert.equal(await f.bridge.step(1), "blocked");
  assert.equal(f.log.workers.length + f.log.publications.length, 0);
  assert.ok(!JSON.stringify(f.store.read().audit).includes("secret-not-for-the-log"));
});

test("A/B: rejects replay of a UUID with a different canonical digest and rejects EXEC AI scope", async (t) => {
  const f = fixture(t);
  const first = f.add(1);
  f.add(2, { id: JSON.parse(first.body).id, revision: "b".repeat(40) });
  f.add(3, { repository: "runner5100/execai" });
  await f.bridge.scan();
  assert.deepEqual(f.bridge.queue(), [1]);
  assert.ok(f.store.read().audit.some(({ issueId, event }) => issueId === 2 && event === "rejected-duplicate"));
  assert.ok(f.store.read().audit.some(({ issueId, event }) => issueId === 3 && event === "rejected-request-or-origin"));
  assert.equal(await f.bridge.step(3), "unavailable");
  assert.equal(f.log.publications.length, 0);
});

test("A/B: source absence and a changed body remain blocked even with a fresh owner and source fixture record", async (t) => {
  const f = fixture(t);
  f.add(1);
  f.add(2);
  f.proofs.delete(2);
  assert.equal(await f.bridge.scan(), "scanned");
  assert.deepEqual(f.bridge.queue(), [1]);
  f.inbox.get(1).body = formatRequest(json({ ...JSON.parse(f.inbox.get(1).body), revision: "b".repeat(40) }));
  f.attest(1);
  f.approve(1);
  assert.equal(await f.bridge.step(1), "blocked");
  assert.equal(f.log.publications.length, 0);
  assert.equal(f.log.workers.length, 0);
});

test("B: approval, interruption, owner revocation and expiry are rechecked before effects", async (t) => {
  const f = fixture(t);
  f.add(1);
  f.owners.delete(1);
  await f.bridge.scan();
  assert.equal(await f.bridge.step(1), "waiting-approval");
  f.approve(1).record = json({ decision: "approved" });
  assert.equal(await f.bridge.step(1), "waiting-approval");
  f.approve(1, { requestSha256: "d".repeat(64) });
  assert.equal(await f.bridge.step(1), "waiting-approval");
  f.approve(1, { expiresAt: new Date(f.time).toISOString() });
  assert.equal(await f.bridge.step(1), "waiting-approval");
  f.approve(1);
  f.controls.set(1, "stop");
  assert.equal(await f.bridge.step(1), "stopped");
  f.controls.delete(1);
  f.fault((label) => { if (label === "before-receipt-effect") f.controls.set(1, "revoked"); });
  assert.equal(await f.bridge.step(1), "blocked");
  f.controls.delete(1);
  assert.equal(await f.bridge.step(1), "unavailable");
  assert.equal(f.log.workers.length + f.log.publications.length, 0);
});

for (const scenario of ["missing", "extra", "wrong-digest", "too-large", "mutated-scope"]) {
  test(`A: refuses ${scenario} files before invoking the worker`, async (t) => {
    const f = fixture(t);
    const file = scenario === "too-large" ? Buffer.alloc(65_537) : bytes;
    f.add(1, { scope: [{ path: "docs/only.md", sha256: sha256(file) }] });
    f.ports.files = (_revision, wanted) => {
      const list = [{ path: "docs/only.md", bytes: scenario === "wrong-digest" ? Buffer.from("changed") : file }];
      if (scenario === "missing") return [];
      if (scenario === "extra") list.push({ path: "docs/extra.md", bytes });
      if (scenario === "mutated-scope") {
        wanted[0].path = "docs/unapproved.md";
        list[0].path = wanted[0].path;
      }
      return list;
    };
    await f.bridge.scan();
    assert.equal(await f.bridge.step(1), "ready");
    assert.equal(await f.bridge.step(1), "blocked");
    assert.equal(f.log.workers.length, 0);
  });
}

const faultCases = [
  "before-scan-checkpoint", "after-scan-checkpoint", "before-claim", "after-claim",
  "before-status", "after-status", "before-release", "after-release",
  ...["receipt", "execute", "review", "result"].flatMap((stage) =>
    ["before", "after"].flatMap((point) => [`${point}-${stage}-intent`, `${point}-${stage}-effect`])),
  "before-receipt-checkpoint", "after-receipt-checkpoint", "before-artifact", "after-artifact",
  "before-review-checkpoint", "after-review-checkpoint", "before-result-checkpoint", "after-result-checkpoint",
];
for (const point of faultCases) {
  test(`B: crash and reopen at ${point}`, async (t) => {
    const f = fixture(t);
    f.add(1);
    f.fault((label) => { if (label === point) throw Error("synthetic interruption"); });
    await assert.rejects(async () => { await f.bridge.scan(); await drive(f); }, /synthetic interruption/);
    f.fault(noop);
    f.advance(30_001);
    f.recreateWorker();
    await f.bridge.scan();
    const uncertain = /^(after-.+-intent|before-.+-effect)$/.test(point);
    const status = await drive(f);
    if (uncertain) {
      assert.ok(["needs-reconciliation", "awaiting-review"].includes(status), status);
      const priorCalls = f.log.publications.length + f.log.workers.length;
      assert.equal(await f.bridge.step(1), status);
      assert.equal(f.log.publications.length + f.log.workers.length, priorCalls);
      assert.ok(f.store.read().tasks[1].pending);
    } else {
      assert.ok(["completed", "unavailable"].includes(status), status);
      assert.equal(f.store.read().tasks[1].status, "completed");
      assert.equal(f.log.publications.length, 2);
      assert.equal(f.log.workers.length, 2);
    }
  });
}

test("B: independent Node process exits with a committed cursor and reopening does not re-ingest the task", async (t) => {
  const f = fixture(t);
  const task = f.add(1);
  const proof = f.proofs.get(1);
  const moduleStore = new URL("../scripts/bridge-synthetic-store.mjs", import.meta.url).href;
  const moduleBridge = new URL("../scripts/bridge-synthetic.mjs", import.meta.url).href;
  const statement = `
    import { openSyntheticState } from ${JSON.stringify(moduleStore)};
    import { createSyntheticCoordinator } from ${JSON.stringify(moduleBridge)};
    const fixture = ${JSON.stringify({ ...task, body: task.body.toString("base64") })};
    fixture.body = Buffer.from(fixture.body, "base64");
    const store = openSyntheticState(process.argv[1], ${JSON.stringify(namespace)});
    const coordinator = createSyntheticCoordinator({ store, policy: ${JSON.stringify(policy)}, now: () => ${f.time},
      ports: { mode: "synthetic-fixtures", github: { inbox: () => (${JSON.stringify(f.user)}),
        page: () => ({ items: [fixture], next: null }) }, authority: { source: () => (${JSON.stringify(proof)}) } },
      fault: (label) => { if (label === "after-scan-checkpoint") process.exit(73); } });
    await coordinator.scan();
  `;
  const child = spawnSync(process.execPath, ["--input-type=module", "-e", statement, f.directory], {
    encoding: "utf8", timeout: 10_000, shell: false, windowsHide: true, env: fixtureEnvironment(),
  });
  assert.equal(child.status, 73, child.error?.message ?? child.stderr);
  f.recreateWorker();
  await f.bridge.scan();
  assert.equal(f.store.read().audit.filter(({ event }) => event === "received").length, 1);
  assert.equal(await drive(f), "completed");
});

test("B: two Windows Node processes race for one persistent lease; one can claim and neither invokes a CLI", async (t) => {
  const f = fixture(t);
  f.add(1);
  await f.bridge.scan();
  const moduleStore = new URL("../scripts/bridge-synthetic-store.mjs", import.meta.url).href;
  const moduleBridge = new URL("../scripts/bridge-synthetic.mjs", import.meta.url).href;
  const statement = `
    import { openSyntheticState } from ${JSON.stringify(moduleStore)};
    import { createSyntheticCoordinator } from ${JSON.stringify(moduleBridge)};
    const store = openSyntheticState(process.argv[1], ${JSON.stringify(namespace)});
    const coordinator = createSyntheticCoordinator({ store, policy: ${JSON.stringify(policy)}, now: () => ${f.time},
      ports: { mode: "synthetic-fixtures" },
      fault: (label, result) => { if (label === "after-claim" && result) process.exit(77); } });
    process.exit((await coordinator.step(1)) === "unavailable" ? 42 : 79);
  `;
  const contend = () => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["--input-type=module", "-e", statement, f.directory], {
      env: fixtureEnvironment(), shell: false, windowsHide: true, stdio: ["ignore", "ignore", "inherit"],
    });
    child.on("error", reject);
    child.on("close", resolve);
  });
  const exits = await Promise.all([contend(), contend()]);
  assert.deepEqual(exits.sort(), [42, 77]);
  assert.equal(f.store.read().audit.filter(({ event }) => event === "claimed").length, 1);
  assert.equal(await f.bridge.step(1), "unavailable");
  f.advance(30_001);
  assert.equal(await drive(f), "completed");
});

test("B: two SQLite clients contend on the same issue, overlapping scopes and the parallelism limit", async (t) => {
  const f = fixture(t);
  f.add(1);
  f.add(2, { scope: JSON.parse(f.inbox.get(1).body).scope });
  f.add(3);
  f.add(4);
  await f.bridge.scan();
  for (const issue of [1, 2, 3, 4]) assert.equal(await f.bridge.step(issue), "ready");
  const entered = new Map();
  let release;
  const parked = new Promise((resolve) => { release = resolve; });
  let both;
  const twoWorkers = new Promise((resolve) => { both = resolve; });
  const perform = f.ports.workers.perform;
  f.ports.workers.perform = async (...args) => {
    entered.set(args[0].issueId, true);
    if (entered.size === 2) both();
    await parked;
    return perform(...args);
  };
  const other = f.open();
  const third = f.open();
  const first = f.bridge.step(1);
  const disjoint = other.bridge.step(3);
  try {
    await Promise.race([twoWorkers, first.then(() => assert.fail("first claim finished early")),
      disjoint.then(() => assert.fail("second claim finished early"))]);
    assert.equal(await third.bridge.step(1), "unavailable");
    assert.equal(await third.bridge.step(4), "unavailable");
    assert.equal(await third.bridge.step(2), "unavailable");
    assert.deepEqual([...entered.keys()].sort(), [1, 3]);
  } finally {
    release();
    await Promise.allSettled([first, disjoint]);
  }
  assert.equal(f.log.workers.length, 2);
  assert.equal(await third.bridge.step(2), "awaiting-review");
});

test("B: ambiguity after GitHub accepts a comment is reconciled only with the expected publisher, key and digest", async (t) => {
  const f = fixture(t);
  f.add(1);
  await f.bridge.scan();
  const publish = f.ports.publisher.perform;
  f.ports.publisher.perform = (...args) => {
    publish(...args);
    throw Error("synthetic acknowledgement lost");
  };
  assert.equal(await f.bridge.step(1), "needs-reconciliation");
  f.recreateWorker();
  const lookup = f.ports.publisher.lookup;
  f.ports.publisher.lookup = (op) => ({ ...lookup(op), actorId: policy.submitterId, payloadDigest: "wrong" });
  assert.equal(await f.bridge.step(1), "needs-reconciliation");
  assert.equal(f.comments.size, 1);
  f.ports.publisher.lookup = lookup;
  f.ports.publisher.perform = publish;
  assert.equal(await drive(f), "completed");
  assert.equal(f.comments.size, 2);
});

test("B: delayed GitHub publication remains ambiguous until its late effect becomes observable", async (t) => {
  const f = fixture(t, { timeoutMs: 30 });
  f.add(1);
  await f.bridge.scan();
  const publish = f.ports.publisher.perform;
  let late;
  f.ports.publisher.perform = (operation, input, signal) => {
    late = () => publish(operation, input);
    return new Promise((resolve) => {
      signal.addEventListener("abort", () => resolve(undefined), { once: true });
    });
  };
  assert.equal(await f.bridge.step(1), "needs-reconciliation");
  assert.equal(await f.bridge.step(1), "needs-reconciliation");
  assert.equal(f.comments.size, 0);
  late();
  f.recreateWorker();
  f.ports.publisher.perform = publish;
  assert.equal(await drive(f), "completed");
  assert.equal(f.comments.size, 2);
});

test("B: missing, stale or corrupted checkpoint fails closed; it is never initialized on reopen", async (t) => {
  const f = fixture(t);
  f.add(1);
  await f.bridge.scan();
  assert.throws(() => openSyntheticState(f.directory, "wrong-fixture-namespace"), /unexpected synthetic checkpoint/);
  const file = path.join(f.directory, "synthetic.sqlite");
  const db = new DatabaseSync(file);
  try {
    db.prepare("UPDATE checkpoint SET body = ?").run(JSON.stringify({ version: 1, cursor: 0, tasks: {}, cooldowns: {}, audit: [] }));
  } finally { db.close(); }
  assert.throws(() => f.store.read(), /damaged/);
  assert.throws(() => openSyntheticState(f.directory, namespace), /damaged/);
  f.close(f.store);
  fs.unlinkSync(file);
  assert.throws(() => openSyntheticState(f.directory, namespace), /Missing/);
  assert.throws(() => createSyntheticState(f.directory, namespace), /EEXIST/);
  assert.ok(!fs.existsSync(file));
});

test("B: session and weekly windows persist separately and only verified subscription evidence can resume a worker", async (t) => {
  const f = fixture(t);
  f.add(1);
  await f.bridge.scan();
  assert.equal(await f.bridge.step(1), "ready");
  const resetAt = f.time + 60_000;
  f.subscriptions.get("claude").extraPaid = true;
  const original = f.ports.workers.perform;
  f.ports.workers.perform = (op) => f.putWorker(op, { status: "session-limit", resetAt, passed: 1, failed: 0 });
  assert.equal(await f.bridge.step(1), "waiting-quota");
  assert.equal(f.store.read().cooldowns.codex["session-limit"].resetAt, resetAt);
  f.recreateWorker();
  assert.equal(await f.bridge.step(1), "waiting-quota");
  f.advance(60_001);
  f.ports.workers.perform = original;
  assert.equal(await f.bridge.step(1), "awaiting-review");
  assert.equal(f.log.workers.at(-1).input.evidence.passed, 1);
  assert.equal(f.store.read().tasks[1].artifact.passed, 3);
  assert.equal(await f.bridge.step(1), "awaiting-review");
  f.subscriptions.get("claude").extraPaid = false;
  f.ports.workers.perform = (op) => f.putWorker(op, { status: "weekly-limit", resetAt: null });
  assert.equal(await f.bridge.step(1), "awaiting-review");
  assert.equal(f.store.read().cooldowns.claude["weekly-limit"].resetAt, null);
  f.advance(120_000);
  assert.equal(await f.bridge.step(1), "awaiting-review");
  assert.equal(f.log.workers.length, 3);
  f.subscriptions.get("claude").generation++;
  f.ports.workers.perform = original;
  assert.equal(await drive(f), "completed");
});

test("B: provider switch preserves approved partial evidence and waits if both models contributed", async (t) => {
  const f = fixture(t);
  f.add(1);
  await f.bridge.scan();
  await f.bridge.step(1);
  const execute = f.ports.workers.perform;
  f.ports.workers.perform = (op, input) => op.provider === "codex"
    ? f.putWorker(op, { status: "weekly-limit", resetAt: f.time + 604_800_000, passed: 1, failed: 0 }) : execute(op, input);
  assert.equal(await f.bridge.step(1), "waiting-quota");
  assert.equal(await f.bridge.step(1), "awaiting-review");
  assert.equal(f.log.workers[1].input.evidence.passed, 1);
  f.advance(604_800_001);
  f.approve(1);
  assert.equal(await f.bridge.step(1), "awaiting-review");
  assert.equal(f.log.workers.length, 2);
  assert.equal(f.log.publications.length, 1);
});

test("B: no API, no unresolved authentication fallback and bounded attempts", async (t) => {
  const f = fixture(t);
  f.add(1);
  await f.bridge.scan();
  await f.bridge.step(1);
  f.subscriptions.get("codex").auth = "api";
  f.subscriptions.get("claude").verified = false;
  assert.equal(await f.bridge.step(1), "waiting-auth");
  assert.equal(f.log.workers.length, 0);
  f.subscriptions.get("codex").auth = "subscription";
  f.ports.workers.perform = (op) => f.putWorker(op, { status: "auth-failed" });
  assert.equal(await f.bridge.step(1), "waiting-auth");
  assert.equal(await f.bridge.step(1), "waiting-auth");
  f.subscriptions.get("codex").generation++;
  assert.equal(await f.bridge.step(1), "waiting-auth");
  assert.equal(await f.bridge.step(1), "attempts-exhausted");
  assert.equal(f.log.workers.length, 2);
});

test("B: an authentication downgrade immediately before dispatch freezes the intent without starting the worker", async (t) => {
  const f = fixture(t);
  f.add(1);
  await f.bridge.scan();
  await f.bridge.step(1);
  f.fault((label) => { if (label === "before-execute-effect") f.subscriptions.get("codex").extraPaid = true; });
  assert.equal(await f.bridge.step(1), "waiting-auth");
  assert.equal(f.log.workers.length, 0);
  assert.equal(f.store.read().tasks[1].pending.phase, "execute");
});

test("B: shared reviewer identity, unverifiable output and changes requested never approve completion", async (t) => {
  const f = fixture(t);
  f.add(1);
  await f.bridge.scan();
  await f.bridge.step(1);
  await f.bridge.step(1);
  f.subscriptions.get("claude").identity = f.subscriptions.get("codex").identity;
  assert.equal(await f.bridge.step(1), "awaiting-review");
  assert.equal(f.log.workers.length, 1);
  f.subscriptions.get("claude").identity = "claude-fixture-identity";
  f.ports.workers.perform = (op) => f.putWorker(op, { status: "approved", artifactDigest: op.artifactDigest }, { verified: false });
  assert.equal(await f.bridge.step(1), "awaiting-review");
  assert.equal(f.log.publications.length, 1);
  const pending = f.store.read().tasks[1].pending;
  f.runs.set(pending.key, { ...f.runs.get(pending.key), verified: true,
    output: json({ status: "changes-requested", artifactDigest: pending.artifactDigest }) });
  assert.equal(await f.bridge.step(1), "blocked");
  assert.equal(f.log.workers.length, 2);
  assert.equal(f.log.publications.length, 1);
});

test("R1: failed checks preserve the artifact and block review and successful publication", async (t) => {
  const f = fixture(t);
  f.add(1);
  await f.bridge.scan();
  assert.equal(await f.bridge.step(1), "ready");
  f.ports.workers.perform = (op) => f.putWorker(op, { status: "completed", passed: 1, failed: 5 });
  assert.equal(await f.bridge.step(1), "blocked");
  const task = f.store.read().tasks[1];
  assert.equal(task.blockedReason, "failed-checks");
  assert.equal(task.artifact.failed, 5);
  assert.match(task.artifact.digest, /^[a-f0-9]{64}$/);
  assert.equal(task.result, null);
  assert.equal(task.review, null);
  assert.equal(f.log.workers.length, 1);
  assert.deepEqual(f.log.publications.map(({ phase }) => phase), ["receipt"]);
  assert.ok(f.store.read().audit.some(({ event }) => event === "failed-checks"));
  f.recreateWorker();
  assert.equal(await f.bridge.step(1), "unavailable");
  assert.equal(f.store.read().tasks[1].blockedReason, "failed-checks");
});

test("R1: a prior approval of the exact failed artifact cannot publish it after restart", async (t) => {
  const f = fixture(t);
  f.add(1);
  await f.bridge.scan();
  assert.equal(await f.bridge.step(1), "ready");
  assert.equal(await f.bridge.step(1), "awaiting-review");
  assert.equal(await f.bridge.step(1), "reviewed");
  f.store.update((state) => {
    const prior = state.tasks[1];
    const digest = sha256("legacy failed artifact");
    prior.artifact = { digest, passed: 1, failed: 5 };
    prior.review.artifactDigest = digest;
  });
  f.recreateWorker();
  assert.equal(await f.bridge.step(1), "blocked");
  assert.equal(f.store.read().tasks[1].review.verdict, "approved");
  assert.equal(f.store.read().tasks[1].artifact.digest, f.store.read().tasks[1].review.artifactDigest);
  assert.equal(f.store.read().tasks[1].blockedReason, "failed-checks");
  assert.deepEqual(f.log.publications.map(({ phase }) => phase), ["receipt"]);
});

test("R1: crash recovery preserves failed evidence without relaunching the worker or starting review", async (t) => {
  const f = fixture(t);
  f.add(1);
  await f.bridge.scan();
  await f.bridge.step(1);
  f.ports.workers.perform = (op) => f.putWorker(op, { status: "completed", passed: 1, failed: 5 });
  f.fault((label) => { if (label === "before-artifact") throw Error("synthetic artifact interruption"); });
  await assert.rejects(f.bridge.step(1), /synthetic artifact interruption/);
  f.fault(noop);
  f.recreateWorker();
  f.advance(30_000);
  assert.equal(await f.bridge.step(1), "blocked");
  assert.equal(f.store.read().tasks[1].artifact.failed, 5);
  assert.equal(f.store.read().tasks[1].blockedReason, "failed-checks");
  assert.equal(f.log.workers.length, 1);
  assert.deepEqual(f.log.publications.map(({ phase }) => phase), ["receipt"]);
});

test("A/B: a claim left by an error expires before another worker can advance the task", async (t) => {
  const f = fixture(t);
  f.add(1);
  await f.bridge.scan();
  await f.bridge.step(1);
  f.fault((label) => { if (label === "before-execute-intent") throw Error("synthetic claim interruption"); });
  await assert.rejects(f.bridge.step(1), /synthetic claim interruption/);
  f.fault(noop);
  f.recreateWorker();
  f.advance(29_999);
  assert.equal(await f.bridge.step(1), "unavailable");
  assert.equal(f.log.workers.length, 0);
  f.advance(1);
  assert.equal(await f.bridge.step(1), "awaiting-review");
  assert.equal(f.log.workers.length, 1);
});

for (const mode of ["timeout", "oversized", "extra-field"]) {
  test(`B: bounds ${mode} worker output without logging secret or replaying`, async (t) => {
    const f = fixture(t, { timeoutMs: 30 });
    f.add(1);
    await f.bridge.scan();
    await f.bridge.step(1);
    let aborted = false;
    f.ports.workers.perform = (op, _input, signal) => {
      if (mode === "timeout") {
        f.log.workers.push(op);
        signal.addEventListener("abort", () => { aborted = true; }, { once: true });
        return new Promise(() => {});
      }
      return f.putWorker(op, mode === "oversized" ? Buffer.alloc(4097, 65) :
        { status: "completed", passed: 1, failed: 0, secret: "local-fixture-secret" });
    };
    assert.equal(await f.bridge.step(1), "needs-reconciliation");
    if (mode === "timeout") assert.ok(aborted);
    assert.equal(await f.bridge.step(1), "needs-reconciliation");
    assert.equal(f.log.workers.length, 1);
    assert.equal(f.log.publications.length, 1);
    assert.ok(!JSON.stringify(f.store.read().audit).includes("local-fixture-secret"));
  });
}
