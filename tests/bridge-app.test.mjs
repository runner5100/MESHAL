import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomUUID, sign, verify } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { signAppJwt, signLocalAppJwt } from "../scripts/bridge/app-signer.mjs";
import { previewSigningBytes } from "../scripts/bridge/authorization.mjs";
import { createGitHubApp } from "../scripts/bridge/github-app.mjs";
import { runProtectedPreview } from "../scripts/bridge/protected-preview.mjs";
import { parseConfig, poll } from "../scripts/bridge/worker.mjs";

const instant = Date.parse("2026-12-06T12:00:00Z");
const requestId = "a4ad2391-6501-4dc1-ae6a-4a3e2ba989b5";
const repository = "example-owner/private-inbox";
const credentials = { repository, workerId: 10, submitterIds: [11], reviewerIds: [12],
  app: { id: 21, slug: "bridge-fixture", installationId: 22, repositoryId: 23, issueNumber: 3, issueId: 24 } };
const rights = { metadata: "read", issues: "write" };
const repo = { id: 23, full_name: repository, private: true, visibility: "private", has_issues: true };

function fixture() {
  const posted = [];
  const calls = [];
  const data = { now: instant, mints: 0, available: true, ambiguous: false, permissions: null,
    installedPermissions: rights, repositories: [repo], publisher: { id: 10, login: "bridge-fixture[bot]", type: "Bot" },
    request: { fullDatabaseId: "24", number: 3, title: "[MESHAL Bridge] Repo status", state: "OPEN",
      lastEditedAt: null, createdAt: new Date(instant).toISOString(), author: { __typename: "User", databaseId: 11 },
      body: JSON.stringify({ version: 1, kind: "repo-status", requestId }), labels: { nodes: [{ name: "meshal-bridge" }] } } };
  const answer = (value, status = 200) => Response.json(value, { status });
  const fetch = async (url, init) => {
    assert.equal(new URL(url).origin, "https://api.github.com");
    assert.equal(init.redirect, "error");
    const key = `${init.method} ${new URL(url).pathname}`;
    const body = init.body && JSON.parse(init.body);
    calls.push([key, body]);
    if (key === "GET /app") return answer({ id: 21, slug: "bridge-fixture" });
    if (key === "GET /app/installations/22") return data.available
      ? answer({ id: 22, app_id: 21, app_slug: "bridge-fixture", repository_selection: "selected", suspended_at: null, permissions: data.installedPermissions })
      : answer({}, 404);
    if (key === "POST /app/installations/22/access_tokens") {
      data.mints++;
      return answer({ token: "fixture-installation-token", expires_at: new Date(data.now + 3600000).toISOString(), permissions: data.permissions ?? body.permissions });
    }
    if (!data.available) return answer({ message: "untrusted remote text" }, 401);
    if (key === "GET /installation/repositories") return answer({ total_count: data.repositories.length, repositories: data.repositories });
    if (key === "GET /users/bridge-fixture%5Bbot%5D") return answer(data.publisher);
    if (key === `GET /repos/${repository}`) return answer(repo);
    if (key === "POST /graphql") {
      assert.match(body.query, /^query\s/);
      return answer({ data: { repository: { nameWithOwner: repository, isPrivate: true, hasIssuesEnabled: true,
        issue: { ...data.request, comments: { pageInfo: { hasNextPage: false }, nodes: posted.map((c) => ({
          fullDatabaseId: String(c.id), body: c.body, lastEditedAt: null, createdAt: c.created_at,
          author: { __typename: "Bot", databaseId: c.user.id },
        })) } } } } });
    }
    if (key === `POST /repos/${repository}/issues/3/comments`) {
      const result = { id: 100 + posted.length, body: body.body, created_at: new Date(data.now).toISOString(), user: data.publisher };
      posted.push(result);
      if (data.ambiguous) { data.ambiguous = false; throw new Error("untrusted credential-like error"); }
      return answer(result, 201);
    }
    throw new Error("Unexpected fixture route");
  };
  let state = { version: 1, repository, tasks: {} };
  const store = { read: () => structuredClone(state), write: (value) => { state = structuredClone(value); } };
  const config = parseConfig(credentials);
  const github = (canPost) => createGitHubApp(config, { fetch, signJwt: async () => "fixture-app-jwt", now: () => data.now,
    writable: !!canPost, canPost });
  const run = (client, live = false) => poll({ github: client, store, config, live, now: () => new Date(data.now).toISOString() });
  return { data, posted, calls, github, config, store, run, fetch };
}

test("App preview authenticates the independent bot and mints a token for one repository only", async () => {
  const f = fixture();
  const client = f.github();
  assert.equal((await f.run(client)).accepted, 1);
  assert.deepEqual(await client.viewer(), { id: 10, type: "Bot" });
  assert.deepEqual(f.calls.find(([key]) => key.endsWith("/access_tokens"))[1],
    { repository_ids: [23], permissions: { metadata: "read", issues: "read" } });
  await assert.rejects(client.post(3, "unapproved", 24), /disabled/);
  assert.equal(f.posted.length, 0);
  assert.throws(() => parseConfig({ ...credentials, submitterIds: [10] }), /distinct/);
});

test("protected preview fails before fetching without valid approval, then consumes it for one read-only request", async (t) => {
  const f = fixture();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "meshal-protected-preview-"));
  const state = path.join(root, "state");
  const settings = path.join(root, "config.json");
  fs.mkdirSync(state);
  fs.writeFileSync(settings, JSON.stringify(credentials));
  t.after(() => fs.rmSync(root, { force: true, recursive: true }));
  const owner = generateKeyPairSync("ed25519");
  const signer = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const opts = { settings, state, fetch: f.fetch, now: () => instant, getKey: () => signer.privateKey,
    ownerKey: owner.publicKey.export({ format: "pem", type: "spki" }) };
  const claims = { version: 1, purpose: "github-app-authenticate-read-only", repository,
    appId: 21, installationId: 22, repositoryId: 23, issueId: 24, issueNumber: 3, submitterId: 11,
    revision: createHash("sha256").update(f.data.request.body).digest("hex"), nonce: randomUUID(),
    issuedAt: instant, expiresAt: instant + 60000 };
  const signed = (value) => ({ claims: value, signature: sign(null, previewSigningBytes(value), owner.privateKey).toString("base64url") });
  await assert.rejects(runProtectedPreview({ ...opts, approval: {} }), /owner authorization/);
  assert.equal(f.calls.length, 0);
  assert.deepEqual(fs.readdirSync(state), []);
  assert.equal((await runProtectedPreview({ ...opts, approval: signed(claims) })).accepted, 1);
  const calls = f.calls.length;
  await assert.rejects(runProtectedPreview({ ...opts, approval: signed(claims) }), /already used/);
  assert.equal(f.calls.length, calls);
  f.data.request.body += "\n";
  await assert.rejects(runProtectedPreview({ ...opts, approval: signed({ ...claims, nonce: randomUUID() }) }), /authorized revision/);
  assert.deepEqual(f.posted, []);
  assert.equal(fs.existsSync(path.join(state, "state.json")), false);
});

test("App renews on expiry and fails closed after revocation", async () => {
  const f = fixture();
  const client = f.github();
  await client.metadata();
  f.data.now += 3600000;
  await client.metadata();
  assert.equal(f.data.mints, 2);
  f.data.available = false;
  await assert.rejects(client.metadata(), /401/);
  await assert.rejects(client.metadata(), /404/);
  assert.equal(f.data.mints, 2);
});

test("App refuses broad permissions, extra repositories and a mismatched bot identity", async () => {
  for (const overrides of [{ permissions: { ...rights, contents: "read" } },
    { installedPermissions: { ...rights, actions: "write" } },
    { repositories: [repo, { ...repo, id: 99 }] },
    { publisher: { id: 11, type: "Bot", login: "bridge-fixture[bot]" } }]) {
    const f = fixture();
    Object.assign(f.data, overrides);
    await assert.rejects(f.run(f.github(() => true), true), /permissions|repository|bot identity/);
    assert.equal(f.posted.length, 0);
  }
});

test("App refuses edited or bot-authored tasks and publication outside the pinned issue", async () => {
  const f = fixture();
  const client = f.github(() => true);
  await assert.rejects(client.post(4, "unapproved", 24), /authorized issue/);
  await assert.rejects(client.post(3, "unapproved", 24), /notice/);
  f.data.request.author = { __typename: "Bot", databaseId: 10 };
  assert.equal((await f.run(client, true)).rejected, 1);
  f.data.request.author = { __typename: "User", databaseId: 11 };
  f.data.request.lastEditedAt = new Date(instant).toISOString();
  assert.equal((await f.run(client, true)).rejected, 1);
  assert.equal(f.posted.length, 0);
});

test("App reconciles an ambiguous publication across restart without duplicate comments", async () => {
  const f = fixture();
  f.data.ambiguous = true;
  await assert.rejects(f.run(f.github(() => true), true), /transport failed/);
  assert.equal(f.store.read().tasks[requestId].intent, "receipt");
  assert.equal(f.posted.length, 1);
  assert.equal((await f.run(f.github(() => true), true)).results, 1);
  assert.equal((await f.run(f.github(() => true), true)).results, 0);
  assert.equal(f.posted.length, 2);
});

test("the local signer produces a short-lived RSA JWT and rejects repository key paths", (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "meshal-app-signer-"));
  const filename = path.join(directory, "fixture.pem");
  const marker = path.join(directory, ".git");
  t.after(() => {
    fs.rmSync(marker, { force: true });
    fs.rmSync(filename, { force: true });
    fs.rmdirSync(directory);
  });
  const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  fs.writeFileSync(filename, privateKey.export({ format: "pem", type: "pkcs8" }), { mode: 0o600, flag: "wx" });
  if (process.platform === "win32") assert.throws(() => signLocalAppJwt({ id: 21 }, { filename }), /protected preview launcher/);
  const jwt = process.platform === "win32" ? signAppJwt({ id: 21 }, privateKey, () => instant)
    : signLocalAppJwt({ id: 21 }, { filename, now: () => instant });
  const [header, payload, signature] = jwt.split(".");
  const decode = (value) => JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
  assert.equal(decode(header).alg, "RS256");
  assert.deepEqual(decode(payload), { iss: "21", iat: instant / 1000 - 60, exp: instant / 1000 + 480 });
  assert.ok(verify("RSA-SHA256", Buffer.from(`${header}.${payload}`), publicKey, Buffer.from(signature, "base64url")));
  fs.writeFileSync(marker, "repository-marker");
  assert.throws(() => signLocalAppJwt({ id: 21 }, { filename }),
    process.platform === "win32" ? /protected preview launcher/ : /outside repositories/);
});
