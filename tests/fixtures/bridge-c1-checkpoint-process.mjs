import fs from "node:fs";
import { openC1Reference } from "../../scripts/bridge-c1-reference.mjs";
import { openSyntheticState } from "../../scripts/bridge-synthetic-store.mjs";

const [mode, directory, referenceDirectory, namespace, marker] = process.argv.slice(2);
const waitCell = new Int32Array(new SharedArrayBuffer(4));
const mark = (event) => fs.writeFileSync(`${marker}.${event}`, "");
function wait(event) {
  const deadline = performance.now() + 12_000;
  while (!fs.existsSync(`${marker}.${event}`)) {
    if (performance.now() >= deadline) throw new Error("Fixture handshake timed out");
    Atomics.wait(waitCell, 0, 0, 10);
  }
}

const reference = openC1Reference(referenceDirectory);
const advance = reference.advance;
if (mode === "hold" || mode === "cut-before") {
  reference.advance = (...args) => {
    advance(...args);
    if (mode === "cut-before") process.exit(81);
    mark("advanced");
    wait("release");
  };
}

let store;
try {
  if (mode === "read-open") mark("reading");
  store = openSyntheticState(directory, namespace, reference);
  if (mode === "read-existing") {
    mark("opened");
    wait("go");
    mark("reading");
  }
  if (["hold", "cut-before", "cut-after", "loop"].includes(mode)) {
    const count = mode === "loop" ? 25 : 1;
    for (let i = 0; i < count; i++) {
      store.update((state) => { state.cursor++; });
      store.read();
    }
    if (mode === "cut-after") process.exit(82);
  }
  process.stdout.write(JSON.stringify({ cursor: store.read().cursor }));
} catch (error) {
  process.stdout.write(JSON.stringify({ code: error.code, message: error.message }));
  process.exitCode = 1;
} finally {
  store?.close();
}
