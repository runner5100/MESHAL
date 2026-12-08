import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";

const stateName = "synthetic.sqlite";
const digest = (body) => createHash("sha256").update(body).digest("hex");

function longLocalDirectory(directory) {
  const absolute = path.resolve(directory);
  const resolved = fs.realpathSync.native(absolute);
  if (resolved.startsWith("\\\\") || path.relative(absolute, resolved)) {
    throw new Error("Use a trusted local directory without aliases");
  }
  return resolved;
}

function assertSeparate(directory, reference) {
  if (!reference) return;
  for (const relative of [path.relative(directory, reference.root), path.relative(reference.root, directory)]) {
    if (!path.isAbsolute(relative) && !relative.startsWith(".." + path.sep) && relative !== "..") {
      throw new Error("Synthetic external reference must be outside the database directory");
    }
  }
}

export function createSyntheticState(directory, namespace, reference) {
  const target = path.resolve(directory);
  const parent = longLocalDirectory(path.dirname(target));
  const local = path.join(parent, path.basename(target));
  assertSeparate(local, reference);
  fs.mkdirSync(local);
  const db = new DatabaseSync(path.join(local, stateName));
  try {
    db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;
      CREATE TABLE checkpoint (id INTEGER PRIMARY KEY CHECK (id = 1), namespace TEXT NOT NULL, body TEXT NOT NULL,
        digest TEXT NOT NULL) STRICT;`);
    const state = { version: 1, cursor: 0, tasks: {}, cooldowns: {}, audit: [] };
    if (reference) state.referenceRequired = true;
    const body = JSON.stringify(state);
    const hash = digest(body);
    if (reference) reference.advance(namespace, null, hash);
    db.prepare("INSERT INTO checkpoint VALUES (1, ?, ?, ?)").run(namespace, body, hash);
  } finally {
    db.close();
  }
}

export function openSyntheticState(directory, namespace, reference) {
  const local = longLocalDirectory(directory);
  assertSeparate(local, reference);
  const file = path.join(local, stateName);
  let db;
  try {
    const info = fs.lstatSync(file);
    if (!info.isFile() || info.nlink !== 1 || info.size === 0) throw new Error();
    db = new DatabaseSync(file);
    db.exec("PRAGMA busy_timeout=3000; PRAGMA synchronous=FULL; PRAGMA trusted_schema=OFF;");
    if (db.prepare("PRAGMA quick_check").get()?.quick_check !== "ok") throw new Error();
    const read = db.prepare("SELECT namespace, body, digest FROM checkpoint WHERE id = 1");
    const write = db.prepare("UPDATE checkpoint SET body = ?, digest = ? WHERE id = 1");
    const readState = () => {
      let state, row;
      try {
        row = read.get();
        if (!row || row.namespace !== namespace || row.digest !== digest(row.body)) throw new Error();
        state = JSON.parse(row.body);
        if (state.version !== 1 || !Number.isSafeInteger(state.cursor) || state.cursor < 0 ||
            !state.tasks || !state.cooldowns || !Array.isArray(state.audit)) throw new Error();
      } catch {
        throw new Error("Missing, damaged or unexpected synthetic checkpoint");
      }
      if ((state.referenceRequired === true) !== Boolean(reference)) {
        throw new Error("Synthetic external checkpoint does not match");
      }
      reference?.assertCurrent(namespace, row.digest);
      return { state, hash: row.digest };
    };
    readState();
    return {
      externalReference: reference,
      read: () => readState().state,
      update(change) {
        db.exec("BEGIN IMMEDIATE");
        try {
          const { state, hash } = readState();
          const result = change(state);
          const body = JSON.stringify(state);
          const next = digest(body);
          if (next !== hash) {
            write.run(body, next);
            reference?.advance(namespace, hash, next);
          }
          db.exec("COMMIT");
          return result;
        } catch (error) {
          db.exec("ROLLBACK");
          throw error;
        }
      },
      close() { db.close(); },
    };
  } catch (error) {
    db?.close();
    if (error.message === "Synthetic external checkpoint does not match") throw error;
    throw new Error("Missing, damaged or unexpected synthetic checkpoint");
  }
}
