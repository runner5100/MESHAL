import { createHash } from "node:crypto";
import { inspectRequest } from "./meshal-local-coordination.mjs";

export const repository = "runner5100/meshal";
export const models = ["codex", "claude"];
export const maxPayloadBytes = 64 * 1024;
export const maxOutputBytes = 4096;
export const id = (value) => Number.isSafeInteger(value) && value > 0;
export const sha256 = (value) => createHash("sha256").update(value).digest("hex");
export const jsonDigest = (value) => sha256(JSON.stringify(value));
export const fixtureIdentifier = (value) => typeof value === "string" && value.length > 0 &&
  value.length <= 60 && !/[^a-zA-Z0-9_-]/.test(value);
const count = (value) => Number.isSafeInteger(value) && value >= 0 && value <= 1000;
const fields = (value, names) => value && typeof value === "object" && !Array.isArray(value) &&
  Object.keys(value).length === names.length && names.every((key) => Object.hasOwn(value, key));

export function readCandidate(issue, proof, policy) {
  try {
    if (!issue || issue.repositoryId !== policy.repositoryId || !policy.issues.includes(issue.id) ||
        issue.state !== "open" || issue.edited !== false || issue.authorId !== policy.submitterId ||
        !id(issue.updatedAt) || !Buffer.isBuffer(issue.body) || !fixtureIdentifier(issue.sourceId)) return null;
    const { status, authorization, requestSha256, ...request } = inspectRequest(issue.body);
    if (status !== "awaiting-owner-record" || request.repository !== repository) return null;
    if (proof?.verified !== true || proof.channel !== "chatgpt-fixture" || proof.actorId !== issue.authorId ||
        proof.sourceId !== issue.sourceId || proof.repositoryId !== policy.repositoryId ||
        proof.issueId !== issue.id || proof.requestSha256 !== requestSha256) return null;
    return { issueId: issue.id, authorId: issue.authorId, sourceId: issue.sourceId, digest: requestSha256, request };
  } catch {
    return null;
  }
}

export function ownerAuthorizes(task, evidence, policy, now) {
  if (evidence?.verified !== true || evidence.ownerId !== policy.ownerId || evidence.issueId !== task.issueId ||
      evidence.repositoryId !== policy.repositoryId || evidence.sourceId !== task.sourceId ||
      evidence.action !== "synthetic-read-cycle" || !Buffer.isBuffer(evidence.record)) return false;
  try {
    const request = Buffer.from(JSON.stringify(task.request, null, 2) + "\n");
    return inspectRequest(request, evidence.record, now).requestSha256 === task.digest;
  } catch {
    return false;
  }
}

export function scopedInput(scope, files) {
  if (!Array.isArray(files) || files.length !== scope.length) return null;
  const input = [];
  let size = 0;
  for (const expected of scope) {
    const file = files.find((entry) => entry?.path === expected.path);
    if (!Buffer.isBuffer(file?.bytes)) return null;
    size += file.bytes.length;
    if (size > maxPayloadBytes || sha256(file.bytes) !== expected.sha256) return null;
    input.push({ path: expected.path, base64: file.bytes.toString("base64") });
  }
  return input;
}

export function modelResult(receipt, operation, expectedIdentity) {
  if (!expectedIdentity || receipt?.verified !== true || receipt.key !== operation.key ||
      receipt.provider !== operation.provider || receipt.actorId !== operation.actorId ||
      receipt.identity !== expectedIdentity || !Buffer.isBuffer(receipt.output) ||
      receipt.output.length > maxOutputBytes) return null;
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(receipt.output);
    const value = JSON.parse(text);
    if (JSON.stringify(value) !== text) return null;
    if (operation.phase === "review" && fields(value, ["status", "artifactDigest"]) &&
        ["approved", "changes-requested"].includes(value.status) && value.artifactDigest === operation.artifactDigest) return value;
    if (operation.phase === "execute" && fields(value, ["status", "passed", "failed"]) &&
        value.status === "completed" && count(value.passed) && count(value.failed)) return value;
    if (fields(value, ["status"]) && value.status === "auth-failed") return value;
    if (["session-limit", "weekly-limit"].includes(value.status) && (value.resetAt === null || id(value.resetAt))) {
      if (fields(value, ["status", "resetAt"])) return value;
      if (operation.phase === "execute" && fields(value, ["status", "resetAt", "passed", "failed"]) &&
          count(value.passed) && count(value.failed)) return value;
    }
    return null;
  } catch {
    return null;
  }
}

export function publicationMatches(reply, operation) {
  return reply?.verified === true && reply.key === operation.key && reply.phase === operation.phase &&
    reply.issueId === operation.issueId && reply.actorId === operation.actorId && id(reply.commentId) &&
    reply.payloadDigest === operation.payloadDigest;
}
