import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { createGitHubApp } from "./github-app.mjs";
import { signLocalAppJwt } from "./app-signer.mjs";
import { createStore, parseConfig, poll, pollBackoff, writeJson } from "./worker.mjs";

export const stateDirectory = path.join(process.env.LOCALAPPDATA || os.homedir(), "MESHAL", "bridge-app-poc");
const stamp = () => new Date().toISOString();
const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const controls = ["stop", "pause", "resume"];

function acquire(lock) {
  let fd;
  try {
    fd = fs.openSync(lock, "wx", 0o600);
    fs.writeFileSync(fd, `${process.pid}\n`);
  } catch (error) {
    if (fd !== undefined) {
      fs.closeSync(fd);
      fs.rmSync(lock, { force: true });
    }
    if (error.code === "EEXIST") throw new Error("Bridge worker lock is present");
    throw error;
  }
  fs.closeSync(fd);
}

function readHeartbeat(file) {
  try {
    const value = readJson(file);
    if (!Number.isInteger(value?.failures) || value.failures < 0 || value.failures > 5 ||
      (value.retryAt !== null && !Number.isFinite(Date.parse(value.retryAt)))) throw new Error("Invalid bridge heartbeat");
    return value;
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

export async function runCommand(mode, {
  directory = stateDirectory,
  connect = (config, options) => createGitHubApp(config, { ...options, signJwt: signLocalAppJwt }),
  emit = () => {},
  interrupted = () => false,
} = {}) {
  const heartbeatFile = path.join(directory, "heartbeat.json");
  const configPath = path.join(directory, "config.json");
  const flag = (name) => path.join(directory, `${name}.flag`);
  const lock = path.join(directory, "worker.lock");
  const paused = () => {
    if (interrupted() || fs.existsSync(flag("stop"))) return "stopped";
    return fs.existsSync(flag("pause")) ? "paused" : null;
  };
  if (mode !== "status" && process.env.MESHAL_WORKER === "1") throw new Error("Only the local operator may control the Bridge pilot");
  if (mode === "status") {
    const repository = fs.existsSync(configPath) ? parseConfig(readJson(configPath)).repository : undefined;
    const tasks = Object.values(createStore(directory, repository).read().tasks);
    return { directory, lockPresent: fs.existsSync(lock), control: paused(), heartbeat: readHeartbeat(heartbeatFile),
      tasks: tasks.length, results: tasks.filter((task) => task.result).length,
      reviews: tasks.filter((task) => task.review).length, pendingIssues: tasks.filter((task) => task.intent).map((task) => task.number) };
  }
  if (controls.includes(mode)) {
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(flag(mode), stamp());
    if (mode === "resume") for (const control of ["stop", "pause"]) fs.rmSync(flag(control), { force: true });
    return { control: mode };
  }
  if (!["dry-run", "once", "watch"].includes(mode)) throw new Error("Expected dry-run, once, watch, status, pause, stop or resume");
  const live = mode === "once";
  if (!fs.existsSync(configPath)) throw new Error("Create the local bridge config.json before polling");
  let raw;
  try { raw = readJson(configPath); } catch { throw new Error("Invalid local bridge config.json"); }
  const config = parseConfig(raw);
  const store = createStore(directory, config.repository);
  const github = connect(config, { writable: live, canPost: () => live && !paused() });
  const cycle = () => poll({ github, config, store, live, stopped: paused });
  if (mode === "dry-run") return cycle();

  acquire(lock);
  try {
    let attempt = readHeartbeat(heartbeatFile) ?? { failures: 0, retryAt: null };
    const update = (phase, fields = {}) => {
      attempt = { phase, at: stamp(), failures: attempt.failures, retryAt: attempt.retryAt, ...fields };
      writeJson(heartbeatFile, attempt);
      return attempt;
    };
    for (;;) {
      if (fs.existsSync(flag("resume"))) {
        // Persist the reset before consuming the flag, so restart cannot lose the operator's action.
        update("idle", { failures: 0, retryAt: null });
        fs.rmSync(flag("resume"), { force: true });
      }
      const control = paused();
      if (control) return update(control);
      if (attempt.failures === 5) return update("blocked");
      if (attempt.retryAt && Date.parse(attempt.retryAt) > Date.now()) {
        if (mode === "once") return update("backoff");
        await wait(1000);
        continue;
      }
      update("polling");
      try {
        const counts = await cycle();
        const phase = paused() || "idle";
        const heartbeat = update(phase, { failures: 0, retryAt: null, counts });
        if (mode === "once" || phase !== "idle") return heartbeat;
        emit(heartbeat);
        for (let second = 0; second < 30 && !paused(); second++) await wait(1000);
      } catch {
        const failures = attempt.failures + 1;
        const delay = pollBackoff(failures);
        const heartbeat = update(delay ? "backoff" : "blocked", {
          failures, retryAt: delay ? new Date(Date.now() + delay).toISOString() : null,
        });
        if (mode === "once" || !delay) return heartbeat;
        emit(heartbeat);
      }
    }
  } finally {
    fs.rmSync(lock, { force: true });
  }
}
