import fs from "node:fs";
import path from "node:path";
import { jsonDigest } from "./bridge-synthetic-protocol.mjs";

const checkpointPattern = /^checkpoint-([0-9]{12})\.json$/;
const hashPattern = /^[0-9a-f]{64}$/;
const mismatch = () => new Error("Synthetic external checkpoint does not match");

function readRecord(file) {
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return null;
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > 2048) throw mismatch();
  try { return JSON.parse(fs.readFileSync(file, "utf8")); }
  catch { throw mismatch(); }
}

function writeOnce(file, value) {
  let fd;
  try { fd = fs.openSync(file, "wx"); }
  catch (error) { if (error.code === "EEXIST") return false; throw error; }
  try {
    fs.writeFileSync(fd, JSON.stringify(value));
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  return true;
}

export function createC1Reference(directory) {
  fs.mkdirSync(directory);
  return openC1Reference(directory);
}

export function openC1Reference(directory) {
  const root = fs.realpathSync.native(directory);
  if (root.startsWith("\\\\") || path.relative(root, path.resolve(directory)) || !fs.statSync(root).isDirectory()) throw mismatch();

  function latest(namespace) {
    const names = fs.readdirSync(root).filter((name) => name.startsWith("checkpoint-")).sort();
    const name = names.at(-1);
    if (name === undefined) return null;
    for (const [index, candidate] of names.entries()) {
      if (Number(checkpointPattern.exec(candidate)?.[1]) !== index + 1) throw mismatch();
    }
    const record = readRecord(path.join(root, name));
    if (!record || record.namespace !== namespace || !hashPattern.test(record.digest) ||
        record.sequence !== names.length) throw mismatch();
    return record;
  }

  return {
    root,
    assertCurrent(namespace, digest) {
      if (latest(namespace)?.digest !== digest) throw mismatch();
    },
    advance(namespace, before, after) {
      const previous = latest(namespace);
      if ((previous?.digest ?? null) !== before) throw mismatch();
      const sequence = (previous?.sequence ?? 0) + 1;
      const name = `checkpoint-${String(sequence).padStart(12, "0")}.json`;
      if (!writeOnce(path.join(root, name), { namespace, sequence, digest: after })) throw mismatch();
    },
    reserve(operation) {
      if (typeof operation.key !== "string" || operation.key.length !== 64 || !hashPattern.test(operation.key)) throw mismatch();
      const file = path.join(root, `effect-${operation.key}.json`);
      const digest = jsonDigest(operation);
      if (writeOnce(file, { digest })) return true;
      if (readRecord(file)?.digest !== digest) throw mismatch();
      return false;
    },
  };
}
