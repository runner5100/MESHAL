import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";

export const LABEL = "meshal-bridge";
export const TITLE = "[MESHAL Bridge] Repo status";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const MAX_TASKS = 500;
const VERDICTS = ["acknowledged", "changes-requested"];
const isId = (value) => Number.isSafeInteger(value) && value > 0;
const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const date = (value) => typeof value === "string" && Number.isFinite(Date.parse(value));
const keysAre = (value, keys) => isRecord(value) && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));

export function parseConfig(value) {
  const required = ["repository", "workerId", "submitterIds", "reviewerIds"];
  if (!keysAre(value, value?.app === undefined ? required : [...required, "app"]) ||
    typeof value.repository !== "string" || !/^[a-z0-9-]+\/[a-z0-9_.-]+$/i.test(value.repository) ||
    [".", ".."].includes(value.repository.split("/")[1])) {
    throw new Error("Expected the exact private inbox and local identity configuration");
  }
  const { workerId, submitterIds, reviewerIds, app } = value;
  if (![submitterIds, reviewerIds].every((ids) => Array.isArray(ids) && ids.length && ids.every(isId))) {
    throw new Error("The publisher, submitters and reviewers must use distinct GitHub user identities");
  }
  const ids = [workerId, ...submitterIds, ...reviewerIds];
  if (!isId(workerId) || new Set(ids).size !== ids.length) {
    throw new Error("The publisher, submitters and reviewers must use distinct GitHub user identities");
  }
  if (app !== undefined) {
    const numbers = ["id", "installationId", "repositoryId", "issueNumber", "issueId"];
    if (!keysAre(app, [...numbers, "slug"]) || !numbers.every((key) => isId(app[key])) ||
      typeof app.slug !== "string" || !/^[a-z0-9-]+$/.test(app.slug)) {
      throw new Error("Expected a locally authorized GitHub App and exact issue identifiers");
    }
  }
  return { repository: value.repository.toLowerCase(), workerId, submitterIds: new Set(submitterIds),
    reviewerIds: new Set(reviewerIds), ...(app === undefined ? {} : { app: { ...app } }) };
}

export function assertPrivate(metadata, repository) {
  if (typeof metadata?.full_name !== "string" || metadata.full_name.toLowerCase() !== repository ||
    metadata.private !== true || metadata.has_issues !== true) {
    throw new Error("Unable to verify the private inbox with issues enabled");
  }
}

const actor = (value, type = "User") => value?.type === type && isId(value.id) ? value.id : null;
const firsthand = (value) => value?.lastEditedAt === null && date(value.created_at);

function parseBody(text, expectedKeys) {
  if (typeof text !== "string" || text.length > 512) return null;
  try {
    const value = JSON.parse(text);
    // Canonical JSON rejects duplicate properties and ambiguous escapes while allowing whitespace and key ordering.
    const tokens = text.match(/"(?:[^"\\]|\\.)*"|[^\s]/g)?.join("");
    return keysAre(value, expectedKeys) && tokens === JSON.stringify(value) && value.version === 1 &&
      typeof value.requestId === "string" && UUID.test(value.requestId) ? value : null;
  } catch {
    return null;
  }
}

export function requestOf(issue, config) {
  if (issue?.title !== TITLE || !Array.isArray(issue.labels) || !issue.labels.some((label) => label?.name === LABEL) ||
    issue.state !== "open" || !isId(issue.id) || !isId(issue.number) || issue.pull_request ||
    (config.app && (issue.id !== config.app.issueId || issue.number !== config.app.issueNumber)) ||
    !firsthand(issue) || !config.submitterIds.has(actor(issue.user))) return null;
  const body = parseBody(issue.body, ["version", "kind", "requestId"]);
  return body?.kind === "repo-status" ? body.requestId : null;
}

function validTask(task) {
  const event = (value) => value === null || (isRecord(value) && isId(value.id) && date(value.at));
  return isRecord(task) && isId(task.issueId) && isId(task.number) && isId(task.submitterId) &&
    date(task.receivedAt) && [null, "receipt", "result"].includes(task.intent) &&
    event(task.receipt) && event(task.result) && event(task.review) &&
    (!task.result || task.receipt) && (!task.review || (task.result && VERDICTS.includes(task.review.verdict)));
}

export function writeJson(file, value) {
  const temporary = path.join(path.dirname(file), `bridge-${randomUUID()}.tmp`);
  try {
    fs.writeFileSync(temporary, JSON.stringify(value) + "\n", { flag: "wx", mode: 0o600 });
    fs.renameSync(temporary, file);
  } finally {
    fs.rmSync(temporary, { force: true });
  }
}

export function createStore(directory, repository) {
  const file = path.join(directory, "state.json");
  return {
    read() {
      let raw;
      try { raw = fs.readFileSync(file, "utf8"); } catch (error) {
        if (error.code === "ENOENT") return { version: 1, repository, tasks: {} };
        throw error;
      }
      let value;
      try { value = JSON.parse(raw); } catch { throw new Error("Invalid bridge checkpoint"); }
      if (!repository || value?.version !== 1 || value.repository !== repository || !isRecord(value.tasks) ||
        Object.entries(value.tasks).some(([id, task]) => !UUID.test(id) || !validTask(task))) {
        throw new Error("Invalid bridge checkpoint");
      }
      return value;
    },
    write: (value) => writeJson(file, value),
  };
}

export const pollBackoff = (failures) => failures >= 5 ? null : 30000 * 2 ** (failures - 1);

const notice = {
  receipt: "Request received. The pilot will verify the private task inbox.",
  result: "Private task inbox is reachable and issues are enabled. Independent feedback requested.",
};
export const noticeFor = (stage, requestId) => `<!-- meshal-bridge:${stage}:${requestId} -->\n${notice[stage]}`;

async function advance({ github, store, config, state, task, requestId, stopped, counts }) {
  const comments = await github.comments(task.number);
  for (const stage of ["receipt", "result"]) {
    if (task[stage]) continue;
    const body = noticeFor(stage, requestId);
    const matches = (entry) => entry?.body === body && actor(entry.user, config.app ? "Bot" : "User") === config.workerId &&
      isId(entry.id) && firsthand(entry);
    let published = comments.find(matches);
    if (!published) {
      if (task.intent !== null) { counts.pending++; return; }
      if (stopped()) return;
      task.intent = stage;
      store.write(state);
      published = await github.post(task.number, body, task.issueId);
      if (!matches(published)) throw new Error("Could not verify publication response");
    }
    task[stage] = { id: published.id, at: published.created_at };
    task.intent = null;
    store.write(state);
    if (stage === "result") counts.results++;
  }

  let review = task.review;
  for (const entry of comments) {
    if (!firsthand(entry) || !isId(entry.id) || entry.id <= task.result.id || entry.id <= (review?.id ?? 0) ||
      Date.parse(entry.created_at) < Date.parse(task.result.at) || !config.reviewerIds.has(actor(entry.user))) continue;
    const value = parseBody(entry.body, ["version", "kind", "requestId", "verdict"]);
    if (value?.kind === "review-feedback" && value.requestId === requestId && VERDICTS.includes(value.verdict)) {
      review = { id: entry.id, at: entry.created_at, verdict: value.verdict };
    }
  }
  if (review !== task.review) {
    task.review = review;
    store.write(state);
    counts.reviews++;
  }
}

export async function poll({ github, store, config, live = false, now = () => new Date().toISOString(), stopped = () => false }) {
  const state = store.read();
  const counts = { accepted: 0, rejected: 0, pending: 0, results: 0, reviews: 0 };
  if (stopped()) return counts;
  assertPrivate(await github.metadata(), config.repository);
  if (actor(await github.viewer(), config.app ? "Bot" : "User") !== config.workerId) throw new Error("Unexpected GitHub publisher identity");
  for (const issue of await github.issues()) {
    if (stopped()) break;
    if (issue?.title !== TITLE || !issue.labels?.some(({ name }) => name === LABEL)) continue;
    const requestId = requestOf(issue, config);
    const known = requestId && state.tasks[requestId];
    const issueAlreadyUsed = !known && Object.values(state.tasks).some((task) => task.issueId === issue.id || task.number === issue.number);
    if (!requestId || issueAlreadyUsed || (known && (known.issueId !== issue.id || known.number !== issue.number || known.submitterId !== actor(issue.user)))) {
      counts.rejected++;
      continue;
    }
    if (!known) {
      if (Object.keys(state.tasks).length >= MAX_TASKS) throw new Error("Pilot checkpoint capacity reached");
      counts.accepted++;
      state.tasks[requestId] = { issueId: issue.id, number: issue.number, submitterId: actor(issue.user), receivedAt: now(),
        intent: null, receipt: null, result: null, review: null };
      if (live) store.write(state);
    }
    if (live) await advance({ github, store, config, state, task: state.tasks[requestId], requestId, stopped, counts });
  }
  return counts;
}
