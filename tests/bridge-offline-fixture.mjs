import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomUUID, sign, verify } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { previewSigningBytes } from "../scripts/bridge/authorization.mjs";

const repository = "fixture-owner/inbox";
const app = { id: 21, slug: "bridge-fixture", installationId: 22, repositoryId: 23, issueNumber: 3, issueId: 24 };
const repo = { id: 23, full_name: repository, private: true, visibility: "private", has_issues: true };
const rights = { issues: "read", metadata: "read" };
const body = JSON.stringify({ version: 1, kind: "repo-status", requestId: "6aa0a40f-d470-4c6f-a2e6-dd8541bb6790" });
const json = (file, value) => fs.writeFileSync(file, JSON.stringify(value), { flag: "wx" });

if (import.meta.main) {
  const [root] = process.argv.slice(2);
  const config = path.join(root, "config");
  const runtime = path.join(root, "runtime", "scripts", "bridge");
  for (const directory of [config, runtime, path.join(root, "state")]) fs.mkdirSync(directory, { recursive: true });
  const owner = generateKeyPairSync("ed25519");
  const signer = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const now = Date.now();
  const claims = { version: 1, purpose: "github-app-authenticate-read-only", repository, appId: app.id,
    installationId: app.installationId, repositoryId: app.repositoryId, issueId: app.issueId, issueNumber: app.issueNumber,
    submitterId: 11, revision: createHash("sha256").update(body).digest("hex"), nonce: randomUUID(), issuedAt: now, expiresAt: now + 120000 };
  json(path.join(config, "config.json"), { repository, workerId: 10, submitterIds: [11], reviewerIds: [12], app });
  json(path.join(config, "approval.json"), { claims, signature: sign(null, previewSigningBytes(claims), owner.privateKey).toString("base64url") });
  fs.writeFileSync(path.join(config, "owner-public.pem"), owner.publicKey.export({ format: "pem", type: "spki" }), { flag: "wx" });
  fs.writeFileSync(path.join(config, "fixture-app-public.pem"), signer.publicKey.export({ format: "pem", type: "spki" }), { flag: "wx" });
  fs.writeFileSync(path.join(root, "fixture.pem"), signer.privateKey.export({ format: "pem", type: "pkcs8" }), { flag: "wx" });
  for (const name of ["protected-preview.mjs", "app-signer.mjs", "authorization.mjs", "github-app.mjs", "runner.mjs", "worker.mjs"]) {
    fs.copyFileSync(new URL(`../scripts/bridge/${name}`, import.meta.url), path.join(runtime, name), fs.constants.COPYFILE_EXCL);
  }
} else {
  // Loaded only by the test command line. No route invokes a native network API.
  globalThis.fetch = async (url, init) => {
    const [config, state] = process.argv.slice(2);
    assert.equal(process.env.MESHAL_FIXTURE_AMBIENT, undefined);
    const read = (name) => fs.readFileSync(path.join(config, name), "utf8");
    const approval = JSON.parse(read("approval.json"));
    const now = approval.claims.issuedAt;
    const responses = new Map([
      ["GET /app", { id: app.id, slug: app.slug }],
      ["GET /app/installations/22", { id: app.installationId, app_id: app.id, app_slug: app.slug,
        repository_selection: "selected", suspended_at: null, permissions: { ...rights, issues: "write" } }],
      ["POST /app/installations/22/access_tokens", { token: "fixture-only", expires_at: new Date(now + 3600000).toISOString(), permissions: rights }],
      ["GET /installation/repositories", { total_count: 1, repositories: [repo] }],
      ["GET /users/bridge-fixture%5Bbot%5D", { id: 10, login: "bridge-fixture[bot]", type: "Bot" }],
      [`GET /repos/${repository}`, repo],
      ["POST /graphql", { data: { repository: { nameWithOwner: repository, isPrivate: true, hasIssuesEnabled: true,
        issue: { fullDatabaseId: "24", number: 3, title: "[MESHAL Bridge] Repo status", state: "OPEN", lastEditedAt: null,
          createdAt: new Date(now).toISOString(), body, author: { __typename: "User", databaseId: 11 },
          labels: { nodes: [{ name: "meshal-bridge" }] }, comments: { nodes: [], pageInfo: { hasNextPage: false } } } } } }],
    ]);
    const endpoint = `${init.method} ${url.pathname}`;
    assert.equal(url.origin, "https://api.github.com");
    assert.ok(responses.has(endpoint));
    if (endpoint === "GET /app") {
      const [header, payload, signature] = init.headers.Authorization.slice("Bearer ".length).split(".");
      assert.ok(verify("RSA-SHA256", Buffer.from(`${header}.${payload}`), read("fixture-app-public.pem"), Buffer.from(signature, "base64url")));
    }
    if (endpoint === "POST /app/installations/22/access_tokens") {
      assert.deepEqual(JSON.parse(init.body), { repository_ids: [app.repositoryId], permissions: rights });
    }
    fs.appendFileSync(path.join(state, "offline.requests"), `${endpoint}\n`);
    return Response.json(responses.get(endpoint));
  };
}
