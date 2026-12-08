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

export function createSyntheticState(directory, namespace) {
  const target = path.resolve(directory);
  const parent = longLocalDirectory(path.dirname(target));
  const local = path.join(parent, path.basename(target));
  fs.mkdirSync(local);
  const db = new DatabaseSync(path.join(local, stateName));
  try {
    db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;
      CREATE TABLE checkpoint (id INTEGER PRIMARY KEY CHECK (id = 1), namespace TEXT NOT NULL, body TEXT NOT NULL,
        digest TEXT NOT NULL) STRICT;`);
    const body = JSON.stringify({ version: 1, cursor: 0, tasks: {}, cooldowns: {}, audit: [] });
    db.prepare("INSERT INTO checkpoint VALUES (1, ?, ?, ?)").run(namespace, body, digest(body));
  } finally {
    db.close();
  }
}

export function openSyntheticState(directory, namespace) {
  const file = path.join(longLocalDirectory(directory), stateName);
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
      try {
        const row = read.get();
        if (!row || row.namespace !== namespace || row.digest !== digest(row.body)) throw new Error();
        const state = JSON.parse(row.body);
        if (state.version !== 1 || !Number.isSafeInteger(state.cursor) || state.cursor < 0 ||
            !state.tasks || !state.cooldowns || !Array.isArray(state.audit)) throw new Error();
        return state;
      } catch {
        throw new Error("Missing, damaged or unexpected synthetic checkpoint");
      }
    };
    readState();
    return {
      read: readState,
      update(change) {
        db.exec("BEGIN IMMEDIATE");
        try {
          const state = readState();
          const result = change(state);
          const body = JSON.stringify(state);
          write.run(body, digest(body));
          db.exec("COMMIT");
          return result;
        } catch (error) {
          db.exec("ROLLBACK");
          throw error;
        }
      },
      close() { db.close(); },
    };
  } catch {
    db?.close();
    throw new Error("Missing, damaged or unexpected synthetic checkpoint");
  }
}
