import fs from "node:fs";
import path from "node:path";
import { createPrivateKey, sign } from "node:crypto";

export function signLocalAppJwt(app, { filename = process.env.MESHAL_BRIDGE_APP_KEY_FILE, now = Date.now } = {}) {
  if (process.platform === "win32") throw new Error("Windows App authentication requires the protected preview launcher");
  if (!filename || !path.isAbsolute(filename)) throw new Error("An approved local App key file outside repositories is required");
  const file = fs.realpathSync(filename);
  for (let dir = path.dirname(file); ; dir = path.dirname(dir)) {
    if (fs.existsSync(path.join(dir, ".git"))) throw new Error("The App key must be outside repositories");
    if (path.dirname(dir) === dir) break;
  }
  const stat = fs.statSync(file);
  if (!stat.isFile() || stat.size > 16384 || (stat.mode & 0o077)) {
    throw new Error("The App key requires a restricted local file");
  }
  return signAppJwt(app, createPrivateKey(fs.readFileSync(file)), now);
}

export function signAppJwt(app, key, now = Date.now) {
  if (key.asymmetricKeyType !== "rsa") throw new Error("The App key must be RSA");
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const seconds = Math.floor(now() / 1000);
  const input = `${encode({ alg: "RS256", typ: "JWT" })}.${encode({ iat: seconds - 60, exp: seconds + 480, iss: String(app.id) })}`;
  return `${input}.${sign("RSA-SHA256", Buffer.from(input), key).toString("base64url")}`;
}
