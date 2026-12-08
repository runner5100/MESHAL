import { createHash, createPublicKey, verify } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { requestOf } from "./worker.mjs";

const fields = ["version", "purpose", "repository", "appId", "installationId", "repositoryId", "issueId", "issueNumber",
  "submitterId", "revision", "nonce", "issuedAt", "expiresAt"];
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const hasKeys = (record, keys) => record && typeof record === "object" && !Array.isArray(record) &&
  Object.keys(record).length === keys.length && keys.every((name) => Object.hasOwn(record, name));

export function previewSigningBytes(claims) {
  return Buffer.from("MESHAL/Bridge/owner-authorization/v1\n" + JSON.stringify(fields.map((name) => claims[name])), "utf8");
}

export function authorizePreview(envelope, config, ownerKey, now = Date.now()) {
  const reject = () => { throw new Error("Missing or invalid owner authorization for live read-only authentication"); };
  if (!hasKeys(envelope, ["claims", "signature"]) || !hasKeys(envelope.claims, fields)) reject();
  const c = envelope.claims;
  const app = config.app;
  if (!app || c.version !== 1 || c.purpose !== "github-app-authenticate-read-only" || c.repository !== config.repository ||
    c.appId !== app.id || c.installationId !== app.installationId || c.repositoryId !== app.repositoryId ||
    c.issueId !== app.issueId || c.issueNumber !== app.issueNumber || !config.submitterIds.has(c.submitterId) ||
    typeof c.revision !== "string" || !/^[a-f0-9]{64}$/.test(c.revision) || typeof c.nonce !== "string" || !uuid.test(c.nonce) ||
    !Number.isSafeInteger(c.issuedAt) || !Number.isSafeInteger(c.expiresAt) || c.issuedAt > now || c.expiresAt <= now ||
    c.expiresAt - c.issuedAt > 15 * 60_000 || typeof envelope.signature !== "string" || !/^[A-Za-z0-9_-]{86}$/.test(envelope.signature)) reject();
  let valid = false;
  try {
    const key = createPublicKey(ownerKey);
    const signature = Buffer.from(envelope.signature, "base64url");
    valid = key.asymmetricKeyType === "ed25519" && signature.toString("base64url") === envelope.signature &&
      verify(null, previewSigningBytes(c), key, signature);
  } catch { /* Treat malformed data uniformly. */ }
  if (!valid) reject();
  return Object.freeze({ ...c });
}

export class PreviewAuthorizationUsedError extends Error {}

export function consumePreviewNonce(directory, { nonce }) {
  if (typeof nonce !== "string" || !uuid.test(nonce)) throw new Error("Invalid authorization nonce");
  try { fs.writeFileSync(path.join(directory, `approval-${nonce}.used`), "", { flag: "wx", mode: 0o600 }); }
  catch (error) {
    if (error.code === "EEXIST") throw new PreviewAuthorizationUsedError("Owner authorization already used");
    throw new Error("Unable to record owner authorization");
  }
}

export function matchesApprovedIssue(issue, claims, config) {
  return !!requestOf(issue, config) && issue.id === claims.issueId && issue.number === claims.issueNumber &&
    issue.user.id === claims.submitterId && createHash("sha256").update(issue.body, "utf8").digest("hex") === claims.revision;
}
