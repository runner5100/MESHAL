// Runs only through Node in the A/B tests, never through either vendor CLI.
const [provider, stage] = process.argv.slice(2);
if (!["codex", "claude"].includes(provider) || !["execute", "review"].includes(stage)) process.exit(2);
const chunks = [];
for await (const chunk of process.stdin) chunks.push(chunk);
const input = JSON.parse(Buffer.concat(chunks));
if (!Array.isArray(input.files) || !input.files.length) process.exit(2);
const result = stage === "review"
  ? { status: "approved", artifactDigest: input.evidence.digest }
  : { status: "completed", passed: (input.evidence?.passed ?? 0) + (provider === "codex" ? 2 : 1),
    failed: input.evidence?.failed ?? 0 };
process.stdout.write(JSON.stringify(result));
