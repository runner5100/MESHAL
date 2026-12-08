import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const maxInputBytes = 4096;
const maxApprovalDurationMs = 24 * 60 * 60 * 1000;
const repository = "runner5100/meshal";
const kinds = ["review-local-diff", "summarize-local-test-evidence", "review-local-document"];
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const authorization = "verify-owner-manually";

function parseInput(bytes, label, fields) {
  if (!(bytes instanceof Uint8Array) || bytes.length > maxInputBytes) throw new Error(`Invalid ${label} input`);
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    const value = JSON.parse(text);
    const tokens = text.match(/"(?:[^"\\]|\\.)*"|[^\s]/g)?.join("");
    if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).length !== fields.length ||
        !fields.every((field) => Object.hasOwn(value, field)) || tokens !== JSON.stringify(value) || value.version !== 1) {
      throw new Error();
    }
    return value;
  } catch {
    throw new Error(`Invalid ${label} schema or encoding`);
  }
}

function utcTimestamp(text) {
  const timestamp = typeof text === "string" ? Date.parse(text) : NaN;
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString() === text ? timestamp : NaN;
}

export function inspectRequest(bytes, ownerBytes, now = Date.now()) {
  const request = parseInput(bytes, "request", ["version", "repository", "id", "kind", "priority", "revision"]);
  if (request.repository !== repository || typeof request.id !== "string" || !uuid.test(request.id) || !kinds.includes(request.kind) ||
      !["normal", "high"].includes(request.priority) || typeof request.revision !== "string" || !/^[a-f0-9]{40}$/.test(request.revision)) {
    throw new Error("Invalid request scope or fields");
  }
  const requestSha256 = createHash("sha256").update(bytes).digest("hex");
  const status = { status: "awaiting-owner-record", authorization, ...request, requestSha256 };
  if (ownerBytes === undefined) return status;
  const owner = parseInput(ownerBytes, "owner record", ["version", "requestSha256", "decision", "issuedAt", "expiresAt"]);
  if (owner.requestSha256 !== requestSha256) throw new Error("Owner record does not match the request bytes");
  const issued = utcTimestamp(owner.issuedAt);
  const expires = utcTimestamp(owner.expiresAt);
  if (owner.decision !== "approved" || !Number.isFinite(issued) || !Number.isFinite(expires) || expires <= issued ||
      expires - issued > maxApprovalDurationMs) {
    throw new Error("An approved record with a valid UTC interval of at most 24 hours is required");
  }
  if (!Number.isFinite(now) || expires <= now) throw new Error("Owner record expired or current time invalid");
  if (issued > now) throw new Error("Owner record is not yet valid");
  return { ...status, status: "owner-record-matches" };
}

function sameSingleLinkFile(reference, ...others) {
  return reference.ino !== 0n && [reference, ...others].every((file) => file.isFile() && file.nlink === 1n &&
    file.dev === reference.dev && file.ino === reference.ino && file.size === reference.size &&
    file.mtimeNs === reference.mtimeNs && file.ctimeNs === reference.ctimeNs);
}

export function prepareReport(requestBytes, ownerBytes, resultBytes, now = Date.now()) {
  if (ownerBytes === undefined) throw new Error("Matching owner record required to prepare a report");
  const request = inspectRequest(requestBytes, ownerBytes, now);
  const result = parseInput(resultBytes, "result", ["version", "requestSha256", "outcome", "checkPasses", "checkFailures"]);
  if (result.requestSha256 !== request.requestSha256) throw new Error("The result does not match the approved request bytes");
  if (!["completed", "blocked"].includes(result.outcome) ||
      ![result.checkPasses, result.checkFailures].every((count) => Number.isSafeInteger(count) && count >= 0)) {
    throw new Error("Invalid result fields");
  }
  return { ...request, status: "manual-post-draft", evidence: "operator-reported", ...result };
}

function readLocalJson(name) {
  if (!/^[a-z0-9][a-z0-9._-]{0,59}\.json$/i.test(name) || /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])\./i.test(name) ||
      process.cwd().startsWith("\\\\")) throw new Error("Use a local JSON filename in the current directory");
  try {
    const cwd = process.cwd();
    const realCwd = fs.realpathSync.native(cwd);
    if (realCwd.startsWith("\\\\") || path.relative(cwd, realCwd)) throw new Error();
    const before = fs.lstatSync(name, { bigint: true });
    if (!sameSingleLinkFile(before) || before.size > BigInt(maxInputBytes)) throw new Error();
    const fd = fs.openSync(name, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
    try {
      const opened = fs.fstatSync(fd, { bigint: true });
      if (!sameSingleLinkFile(before, opened, fs.lstatSync(name, { bigint: true }))) throw new Error();
      const buffer = Buffer.alloc(maxInputBytes + 1);
      let length = 0;
      while (length < buffer.length) {
        const count = fs.readSync(fd, buffer, length, buffer.length - length, null);
        if (!count) break;
        length += count;
      }
      if (BigInt(length) !== before.size || !sameSingleLinkFile(before, fs.fstatSync(fd, { bigint: true }), fs.lstatSync(name, { bigint: true }))) {
        throw new Error();
      }
      return buffer.subarray(0, length);
    } finally { fs.closeSync(fd); }
  } catch { throw new Error("Could not read an ordinary local JSON file"); }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    const [mode, ...files] = process.argv.slice(2);
    if (mode === "check" && (files.length === 1 || files.length === 2)) {
      console.log(JSON.stringify(inspectRequest(...files.map(readLocalJson)), null, 2));
    } else if (mode === "report" && files.length === 3) {
      console.log(JSON.stringify(prepareReport(...files.map(readLocalJson)), null, 2));
    } else {
      throw new Error("Usage: check request.json [owner-record.json] | report request.json owner-record.json result.json");
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
