import { runCommand } from "./bridge/runner.mjs";

let interrupted = false;
process.on("SIGINT", () => { interrupted = true; });
process.on("SIGTERM", () => { interrupted = true; });

const emit = (record) => console.log(JSON.stringify(record));
try {
  const [mode = "dry-run", ...extra] = process.argv.slice(2);
  if (extra.length) throw new Error("The pilot accepts one operation");
  const result = await runCommand(mode, { emit, interrupted: () => interrupted });
  emit(result);
  if (["backoff", "blocked"].includes(result.phase)) process.exitCode = 1;
} catch (error) {
  console.error(error instanceof SyntaxError ? "Invalid bridge state" : error.message);
  process.exitCode = 1;
}
