import { createPrivateKey } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { signAppJwt } from "./app-signer.mjs";
import { authorizePreview, consumePreviewNonce, matchesApprovedIssue } from "./authorization.mjs";
import { createGitHubApp } from "./github-app.mjs";
import { runCommand } from "./runner.mjs";

export function runProtectedPreview({ settings, state, ownerKey, approval, getKey, fetch, now = Date.now }) {
  return runCommand("dry-run", {
    directory: state,
    configPath: settings,
    connect(config) {
      const claims = authorizePreview(approval, config, ownerKey, now());
      const client = createGitHubApp(config, { fetch, now, signJwt(app) {
        if (claims.expiresAt <= now()) throw new Error("Owner authorization expired before authentication");
        return signAppJwt(app, getKey(), now);
      } });
      consumePreviewNonce(state, claims);
      return { ...client, async issues() {
        const issues = await client.issues();
        if (issues.length !== 1 || !matchesApprovedIssue(issues[0], claims, config)) {
          throw new Error("GitHub request differs from owner-authorized revision");
        }
        return issues;
      } };
    },
  });
}

if (import.meta.main) {
  try {
    if (process.platform !== "win32" || process.argv.length !== 4 || process.stdin.isTTY) throw new Error("Invalid launch");
    const [protectedRoot, state] = process.argv.slice(2);
    if (![protectedRoot, state].every((file) => path.isAbsolute(file))) throw new Error("Invalid paths");
    let key;
    const getKey = () => {
      if (key) return key;
      const bytes = Buffer.alloc(16385);
      try {
        let length = 0;
        while (length < bytes.length) {
          const count = fs.readSync(0, bytes, length, bytes.length - length, null);
          if (!count) break;
          length += count;
        }
        if (!length || length === bytes.length) throw new Error("Invalid protected input");
        key = createPrivateKey(bytes.subarray(0, length));
        return key;
      } finally { bytes.fill(0); }
    };
    const result = await runProtectedPreview({ settings: path.join(protectedRoot, "config.json"), state, getKey,
      ownerKey: fs.readFileSync(path.join(protectedRoot, "owner-public.pem")),
      approval: JSON.parse(fs.readFileSync(path.join(protectedRoot, "approval.json"), "utf8")) });
    if (result.accepted !== 1 || result.rejected !== 0) process.exitCode = 1;
  } catch {
    process.exitCode = 1;
  }
}
