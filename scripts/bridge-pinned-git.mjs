import { createHash } from "node:crypto";

export const pinnedGitByteLimit = 8 * 1024 * 1024;
export const pinnedGitTimeoutMs = 5000;
const batchHeaderLimit = 128;
const objectHeader = /^([a-f0-9]{40}) (commit|tree|blob) (0|[1-9][0-9]*)$/;
const validModes = new Set(["40000", "100644", "100755", "120000", "160000"]);
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const invalidObject = () => new Error("Git object type, length or ID does not match verified bytes");

function parseTree(bytes) {
  const entries = new Map();
  let offset = 0;
  while (offset < bytes.length) {
    const modeEnd = bytes.indexOf(0x20, offset);
    const nameEnd = modeEnd < 0 ? -1 : bytes.indexOf(0, modeEnd + 1);
    const end = nameEnd + 1 + 20;
    if (nameEnd <= modeEnd + 1 || end > bytes.length) throw invalidObject();
    const mode = bytes.toString("latin1", offset, modeEnd);
    const name = bytes.toString("latin1", modeEnd + 1, nameEnd);
    if (!validModes.has(mode) || name.includes("/") || name === "." || name === ".." || entries.has(name)) throw invalidObject();
    entries.set(name, { mode, id: bytes.toString("hex", nameEnd + 1, end) });
    offset = end;
  }
  return entries;
}

export function verifyPinnedGitScope(request, { commitSha256, scopeByteLimit }, readBatch, timeLeft) {
  function object(id, type, limit) {
    if (typeof id !== "string" || id.length !== 40 || /[^a-f0-9]/.test(id)) throw invalidObject();
    const left = timeLeft();
    if (left <= 0) throw new Error("Git scope verification timed out");
    // The header, type and content come from one batch response.
    const batch = readBatch(id, limit + batchHeaderLimit, Math.ceil(left));
    if (timeLeft() <= 0) throw new Error("Git scope verification timed out");
    if (!Buffer.isBuffer(batch)) throw invalidObject();
    const headerEnd = batch.indexOf(0x0a);
    const header = headerEnd > 0 && headerEnd < batchHeaderLimit && objectHeader.exec(batch.toString("latin1", 0, headerEnd));
    if (!header || header[0].length !== headerEnd || header[1] !== id || header[2] !== type) throw invalidObject();
    const length = Number(header[3]);
    if (!Number.isSafeInteger(length) || length > limit) throw new Error("Git scope exceeds byte limit");
    if (batch.length !== headerEnd + 1 + length + 1 || batch.at(-1) !== 0x0a) throw invalidObject();
    const bytes = batch.subarray(headerEnd + 1, batch.length - 1);
    const calculated = createHash("sha1").update(`${type} ${length}\0`, "ascii").update(bytes).digest("hex");
    if (calculated !== id) throw invalidObject();
    return bytes;
  }

  const commit = object(request.revision, "commit", pinnedGitByteLimit);
  if (sha256(commit) !== commitSha256) throw new Error("Local commit differs from independent proof");
  const lineEnd = commit.indexOf(0x0a);
  const root = lineEnd === 45 && /^tree ([a-f0-9]{40})$/.exec(commit.toString("latin1", 0, lineEnd));
  if (!root) throw invalidObject();
  let metadataRemaining = pinnedGitByteLimit - commit.length;
  let contentRemaining = scopeByteLimit;
  const trees = new Map();
  function tree(id) {
    if (!trees.has(id)) {
      const bytes = object(id, "tree", metadataRemaining);
      metadataRemaining -= bytes.length;
      trees.set(id, parseTree(bytes));
    }
    return trees.get(id);
  }

  const verified = request.scope.map((file) => {
    const components = file.path.split("/");
    const name = components.pop();
    let current = root[1];
    for (const component of components) {
      const sub = tree(current).get(component);
      if (sub?.mode !== "40000") throw new Error("Approved path is missing from the verified tree");
      current = sub.id;
    }
    const leaf = tree(current).get(name);
    if (leaf?.mode !== "100644" && leaf?.mode !== "100755") throw new Error("Approved path is missing or is not an ordinary Git file");
    const bytes = object(leaf.id, "blob", contentRemaining);
    if (sha256(bytes) !== file.sha256) throw new Error("Approved path has a different digest");
    contentRemaining -= bytes.length;
    return { path: file.path, bytes };
  });
  if (timeLeft() <= 0) throw new Error("Git scope verification timed out");
  return verified;
}
