import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { pinnedGitTimeoutMs, verifyPinnedGitScope } from "./bridge-pinned-git.mjs";

const maxInputBytes = 4096;
const maxBlobBytes = 8 * 1024 * 1024;
const maxApprovalDurationMs = 24 * 60 * 60 * 1000;
const repositories = ["runner5100/meshal", "runner5100/execai"];
const kinds = ["review-local-diff", "summarize-local-test-evidence", "review-local-document"];
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const commitId = /^[a-f0-9]{40}$/;
const sha256Hex = /^[a-f0-9]{64}$/;
const windowsDevice = /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i;
const authorization = "verify-owner-manually";
const requestFields = ["version", "repository", "id", "kind", "priority", "revision"];

function hasFields(value, fields) {
  return value && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).length === fields.length && fields.every((field) => Object.hasOwn(value, field));
}

function parseInput(bytes, label) {
  if (!(bytes instanceof Uint8Array) || bytes.length > maxInputBytes) throw new Error(`Invalid ${label} input`);
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    const value = JSON.parse(text);
    const tokens = text.match(/"(?:[^"\\]|\\.)*"|[^\s]/g)?.join("");
    if (tokens !== JSON.stringify(value)) throw new Error();
    return value;
  } catch {
    throw new Error(`Invalid ${label} schema or encoding`);
  }
}

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function parseRequest(bytes) {
  const request = parseInput(bytes, "request");
  const legacy = request?.version === 1;
  if (!hasFields(request, legacy ? requestFields : [...requestFields, "scope"]) || (!legacy && request.version !== 2)) {
    throw new Error("Invalid request schema");
  }
  const { version, repository, id, kind, priority, revision } = request;
  const canonicalRepo = typeof repository === "string" && repository.toLowerCase();
  if (!repositories.includes(canonicalRepo) || (legacy && repository !== repositories[0]) ||
      typeof id !== "string" || id.length !== 36 || !uuid.test(id) || !kinds.includes(kind) ||
      !["normal", "high"].includes(priority) || typeof revision !== "string" || revision.length !== 40 || !commitId.test(revision)) {
    throw new Error("Invalid request repository or fields");
  }
  if (legacy) return request;

  if (!Array.isArray(request.scope) || request.scope.length < 1 || request.scope.length > 16) {
    throw new Error("Request scope must list 1 to 16 files");
  }
  const seen = new Set();
  const scope = request.scope.map((file) => {
    if (!hasFields(file, ["path", "sha256"]) || typeof file.path !== "string" || file.path.length > 200 ||
        typeof file.sha256 !== "string" || file.sha256.length !== 64 || !sha256Hex.test(file.sha256) ||
        !file.path.split("/").every((part) => part && !/[^a-z0-9_.-]/i.test(part) && !part.startsWith("-") &&
          !part.endsWith(".") && part.toLowerCase() !== ".git" && !windowsDevice.test(part))) {
      throw new Error("Invalid request scope path or digest");
    }
    const comparisonPath = file.path.toLowerCase();
    if (seen.has(comparisonPath)) throw new Error("Duplicate file in request scope");
    seen.add(comparisonPath);
    return { path: file.path, sha256: file.sha256 };
  });
  scope.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  return { version, repository: canonicalRepo, id, kind, priority, revision, scope };
}

export function formatRequest(bytes) {
  const request = parseRequest(bytes);
  if (request.version !== 2) throw new Error("Legacy requests are historical only");
  const canonical = canonicalRequestBytes(request);
  if (canonical.length > maxInputBytes) throw new Error("Canonical request exceeds the input size limit");
  return canonical;
}

function canonicalRequestBytes(request) {
  return Buffer.from(JSON.stringify(request, null, 2) + "\n", "utf8");
}

function utcTimestamp(text) {
  const timestamp = typeof text === "string" ? Date.parse(text) : NaN;
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString() === text ? timestamp : NaN;
}

export function inspectRequest(bytes, ownerBytes, now = Date.now()) {
  const request = parseRequest(bytes);
  const requestSha256 = sha256(bytes);
  if (request.version === 1) {
    if (ownerBytes !== undefined) throw new Error("Legacy requests are historical only");
    return { status: "legacy-request", authorization, ...request, requestSha256 };
  }
  if (!Buffer.from(bytes).equals(canonicalRequestBytes(request))) {
    throw new Error("Use format to create a canonical request, then compare the published digest");
  }
  const status = { status: "awaiting-owner-record", authorization, ...request, requestSha256 };
  if (ownerBytes === undefined) return status;
  const owner = parseInput(ownerBytes, "owner record");
  if (!hasFields(owner, ["version", "requestSha256", "decision", "issuedAt", "expiresAt"]) || owner.version !== 2) {
    throw new Error("Invalid owner record schema");
  }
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
  const result = inspectResult(resultBytes, request);
  return { ...request, status: "manual-post-draft", evidence: "operator-reported", ...result };
}

function inspectResult(resultBytes, request) {
  const result = parseInput(resultBytes, "result");
  if (!hasFields(result, ["version", "requestSha256", "outcome", "checkPasses", "checkFailures"]) || result.version !== 2) {
    throw new Error("Invalid result schema");
  }
  if (result.requestSha256 !== request.requestSha256) throw new Error("The result does not match the approved request bytes");
  if (!["completed", "blocked"].includes(result.outcome) ||
      ![result.checkPasses, result.checkFailures].every((count) => Number.isSafeInteger(count) && count >= 0)) {
    throw new Error("Invalid result fields");
  }
  return result;
}

function localDirectory(directory) {
  if (!path.isAbsolute(directory) || directory.startsWith("\\\\")) throw new Error("Use a full local directory path");
  let resolved;
  try { resolved = fs.realpathSync.native(directory); }
  catch { throw new Error("Could not resolve a local directory"); }
  if (resolved.startsWith("\\\\") || path.relative(directory, resolved)) {
    throw new Error("Use the long local directory path without short names or directory aliases");
  }
  return resolved;
}

function localJsonPath(name) {
  if (!/^[a-z0-9][a-z0-9._-]{0,59}\.json$/i.test(name) || !name.toLowerCase().endsWith(".json") || windowsDevice.test(name)) {
    throw new Error("Use a local JSON filename in the current directory");
  }
  return path.join(localDirectory(process.cwd()), name);
}

function readLocalJson(name) {
  const file = localJsonPath(name);
  try {
    const before = fs.lstatSync(file, { bigint: true });
    if (!sameSingleLinkFile(before) || before.size > BigInt(maxInputBytes)) throw new Error();
    const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
    try {
      const opened = fs.fstatSync(fd, { bigint: true });
      if (!sameSingleLinkFile(before, opened, fs.lstatSync(file, { bigint: true }))) throw new Error();
      const buffer = Buffer.alloc(maxInputBytes + 1);
      let length = 0;
      while (length < buffer.length) {
        const count = fs.readSync(fd, buffer, length, buffer.length - length, null);
        if (!count) break;
        length += count;
      }
      if (BigInt(length) !== before.size || !sameSingleLinkFile(before, fs.fstatSync(fd, { bigint: true }), fs.lstatSync(file, { bigint: true }))) {
        throw new Error();
      }
      return buffer.subarray(0, length);
    } finally { fs.closeSync(fd); }
  } catch { throw new Error("Could not read an ordinary local JSON file"); }
}

function writeNewFile(file, bytes) {
  try { fs.writeFileSync(file, bytes, { flag: "wx" }); }
  catch { throw new Error("Could not create a new local file; existing files are never overwritten"); }
}

function completionPath(request) {
  return localJsonPath(`closed-${request.id}.json`);
}

function requireOpen(request) {
  const marker = completionPath(request);
  let present;
  try { present = fs.lstatSync(marker, { throwIfNoEntry: false }); }
  catch { throw new Error("Could not read the local completion state"); }
  if (present) throw new Error("Request is already closed in this coordination directory");
}

export function verifyScope(request, directory, executable, { commitSha256, scopeByteLimit } = {}) {
  const root = localDirectory(directory);
  const gitName = process.platform === "win32" ? "git.exe" : "git";
  if (path.basename(executable).toLowerCase() !== gitName) throw new Error("Supply the full path to the trusted Git executable");
  const supplied = path.join(localDirectory(path.dirname(executable)), path.basename(executable));
  let gitPath;
  try { gitPath = fs.realpathSync.native(supplied); }
  catch { throw new Error("Could not resolve the trusted Git executable"); }
  const fromRepo = path.relative(root, gitPath);
  if (gitPath.startsWith("\\\\") || !(fromRepo.startsWith(".." + path.sep) || path.isAbsolute(fromRepo))) {
    throw new Error("Use a trusted local Git executable outside the repository");
  }
  const pinnedCommit = commitSha256 !== undefined;
  if (pinnedCommit && (typeof commitSha256 !== "string" || commitSha256.length !== 64 || !sha256Hex.test(commitSha256) ||
      !Number.isSafeInteger(scopeByteLimit) || scopeByteLimit < 1 || scopeByteLimit > maxBlobBytes)) {
    throw new Error("Invalid independent commit proof or scope limit");
  }
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) =>
    pinnedCommit ? /^(systemroot|windir|temp|tmp)$/i.test(name) : !/^git_/i.test(name)));
  Object.assign(env, { GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null",
    GIT_OPTIONAL_LOCKS: "0", GIT_TERMINAL_PROMPT: "0" });
  const deadline = performance.now() + pinnedGitTimeoutMs;
  const timeLeft = () => deadline - performance.now();
  const capture = (args, { input, maxBuffer = maxBlobBytes, timeout = pinnedCommit ? Math.ceil(timeLeft()) : undefined } = {}) => {
    if (pinnedCommit && timeout <= 0) throw new Error("Git scope verification timed out");
    const response = spawnSync(gitPath, ["--no-replace-objects", "--no-lazy-fetch", "--literal-pathspecs", ...args],
      { cwd: root, env, input, maxBuffer, timeout, killSignal: "SIGKILL", windowsHide: true });
    if (pinnedCommit && (response.error?.code === "ETIMEDOUT" || timeLeft() <= 0)) throw new Error("Git scope verification timed out");
    if (pinnedCommit && response.error?.code === "ENOBUFS") throw new Error("Git scope exceeds byte limit");
    if (response.status !== 0 || response.error) throw new Error("Local Git could not verify the repository or approved object");
    return response.stdout;
  };
  const git = (...args) => capture(args);
  const top = git("rev-parse", "--show-toplevel").toString("utf8").trim();
  if (!path.isAbsolute(top) || path.relative(root, top)) throw new Error("Use the root of the approved Git repository");
  const origin = git("config", "--local", "--get-all", "remote.origin.url").toString("utf8").replace(/\r?\n$/, "");
  const remote = /^(?:https:\/\/github\.com\/|git@github\.com:)([a-z0-9_-]+\/[a-z0-9_-]+)(?:\.git)?$/i.exec(origin);
  if (!remote || remote[0] !== origin || remote[1].toLowerCase() !== request.repository) {
    throw new Error("Local origin does not match the approved repository");
  }
  if (pinnedCommit) {
    return verifyPinnedGitScope(request, { commitSha256, scopeByteLimit }, (id, maxBuffer, timeout) =>
      capture(["cat-file", "--batch"], { input: Buffer.from(id + "\n", "ascii"), maxBuffer, timeout }), timeLeft);
  }
  if (git("cat-file", "-t", request.revision).toString("utf8").trim() !== "commit") {
    throw new Error("Approved revision must be a Git commit");
  }
  for (const file of request.scope) {
    const entry = git("ls-tree", "-z", "--full-tree", request.revision, "--", file.path).toString("utf8");
    const blob = /^100(?:644|755) blob ([a-f0-9]{40})\t([^\0]+)\0$/.exec(entry);
    if (!blob || blob[2] !== file.path) {
      throw new Error("Approved path is missing, is not an ordinary Git file, or has a different digest");
    }
    const bytes = git("cat-file", "blob", blob[1]);
    if (sha256(bytes) !== file.sha256) throw new Error("Approved path has a different digest");
  }
  return { ...request, status: "local-scope-matches" };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    const [mode, ...files] = process.argv.slice(2);
    if (mode === "format" && files.length === 2) {
      const bytes = formatRequest(readLocalJson(files[0]));
      writeNewFile(localJsonPath(files[1]), bytes);
      console.log(JSON.stringify(inspectRequest(bytes), null, 2));
    } else if (mode === "check" && (files.length === 1 || files.length === 2)) {
      const request = inspectRequest(...files.map(readLocalJson));
      if (request.version === 2) requireOpen(request);
      console.log(JSON.stringify(request, null, 2));
    } else if (mode === "verify" && files.length === 4) {
      const request = inspectRequest(readLocalJson(files[0]), readLocalJson(files[1]));
      requireOpen(request);
      console.log(JSON.stringify(verifyScope(request, files[2], files[3]), null, 2));
    } else if (mode === "report" && files.length === 3) {
      const report = prepareReport(...files.map(readLocalJson));
      requireOpen(report);
      console.log(JSON.stringify(report, null, 2));
    } else if (mode === "close" && files.length === 2) {
      const request = inspectRequest(readLocalJson(files[0]));
      if (request.version !== 2) throw new Error("Legacy requests are historical only");
      requireOpen(request);
      if (inspectResult(readLocalJson(files[1]), request).outcome !== "completed") {
        throw new Error("Close is for a completed request after its result is posted");
      }
      const marker = { version: 2, id: request.id, requestSha256: request.requestSha256, status: "closed" };
      writeNewFile(completionPath(request), JSON.stringify(marker, null, 2) + "\n");
      console.log(JSON.stringify(marker, null, 2));
    } else {
      throw new Error("Usage: format draft.json request.json | check request.json [owner-record.json] | " +
        "verify request.json owner-record.json ABSOLUTE_REPO_ROOT ABSOLUTE_GIT | " +
        "report request.json owner-record.json result.json | close request.json result.json");
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
