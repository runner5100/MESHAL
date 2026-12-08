// A/B only. All I/O ports are supplied by the synthetic harness; there is no live entry point.
import { randomUUID } from "node:crypto";
import { choose } from "../plugins/meshal-team/lib/router.mjs";
import {
  repository, models, id, fixtureIdentifier, jsonDigest, readCandidate, ownerAuthorizes,
  scopedInput, modelResult, publicationMatches,
} from "./bridge-synthetic-protocol.mjs";

const maxTasks = 64;
const maxPages = 16;
const maxItems = 256;
const maxAudit = 2048;
const maxParallel = 2;
const maxAttempts = 2;
const overlapMs = 60_000;
const leaseMs = 30_000;
const scanTimeoutMs = 20_000;
const terminal = (task) => ["blocked", "completed", "attempts-exhausted"].includes(task.status);

function audit(state, at, issueId, event, actorId = null) {
  state.audit.push({ at, issueId, event, actorId });
  if (state.audit.length > maxAudit) state.audit.shift();
}

function phase(state, task, status, at) {
  if (task.status !== status) audit(state, at, task.issueId, status);
  task.status = status;
  return status;
}

function blockFailedChecks(state, task, at) {
  task.blockedReason = "failed-checks";
  audit(state, at, task.issueId, task.blockedReason);
  return phase(state, task, "blocked", at);
}

function sameTask(a, b) {
  return a && a.digest === b.digest && a.sourceId === b.sourceId && a.authorId === b.authorId;
}

function scopesOverlap(a, b) {
  const paths = new Set(a.request.scope.map(({ path }) => path.toLowerCase()));
  return b.request.scope.some(({ path }) => paths.has(path.toLowerCase()));
}

function activeLimits(agent, cooldowns, at) {
  return Object.entries(cooldowns[agent.provider] ?? {}).filter(([, limit]) =>
    limit.resetAt === null ? agent.generation <= limit.generation : at < limit.resetAt);
}

function claimTask(state, issueId, at) {
  const task = state.tasks[issueId];
  if (!task || terminal(task) || task.claim?.until > at) return null;
  const active = Object.values(state.tasks).filter((other) => other.issueId !== issueId &&
    (other.claim?.until > at || ["execute", "review"].includes(other.pending?.phase)));
  if (active.length >= maxParallel || active.some((other) => scopesOverlap(task, other))) return null;
  task.claim = { token: randomUUID(), until: at + leaseMs };
  audit(state, at, issueId, "claimed");
  return task.claim.token;
}

async function boundedCall(action, timeout) {
  const abort = new AbortController();
  let timer;
  try {
    return await Promise.race([
      Promise.resolve().then(() => action(abort.signal)),
      new Promise((resolve) => {
        timer = setTimeout(() => {
          resolve(undefined);
          abort.abort();
        }, timeout);
      }),
    ]);
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

export function createSyntheticCoordinator({ store, policy, ports, now = Date.now, fault = () => {}, timeoutMs = 2000 }) {
  const ids = [policy.repositoryId, policy.submitterId, policy.ownerId, policy.publisherId, ...models.map((m) => policy.actors[m])];
  if (ports.mode !== "synthetic-fixtures" || ids.some((value) => !id(value)) ||
      new Set(ids.slice(1)).size !== ids.length - 1 || !Array.isArray(policy.issues) || !policy.issues.length ||
      policy.issues.length > maxTasks || !policy.issues.every(id) || !id(timeoutMs) || timeoutMs > 2000) {
    throw new Error("Synthetic coordinator requires a bounded private fixture policy");
  }
  const call = (action) => boundedCall(action, timeoutMs);
  const checkpoint = (label, change) => {
    fault(`before-${label}`);
    const result = store.update(change);
    fault(`after-${label}`, result);
    return result;
  };

  async function inboxOK() {
    const info = await call((signal) => ports.github.inbox(signal));
    return info?.private === true && info.repository === repository && info.repositoryId === policy.repositoryId;
  }

  async function candidate(issue) {
    if (issue?.repositoryId !== policy.repositoryId || issue.authorId !== policy.submitterId ||
        !policy.issues.includes(issue.id) || issue.edited !== false || issue.state !== "open") return null;
    const proof = await call((signal) => ports.authority.source(issue.id, signal));
    // Distinguish a timed-out authority from a checked but unverified source.
    return proof === undefined ? undefined : readCandidate(issue, proof, policy);
  }

  async function scan() {
    const deadline = performance.now() + scanTimeoutMs;
    if (!await inboxOK()) return "inbox-unavailable";
    const after = Math.max(0, store.read().cursor - overlapMs);
    const until = now();
    const seenPages = new Set();
    const found = new Map();
    const conflicts = new Set();
    let pageKey = null;
    let cursor = after;
    let items = 0;
    for (let i = 0; i < maxPages; i++) {
      const page = await call((signal) => ports.github.page({ after, until, pageKey, issueIds: [...policy.issues] }, signal));
      if (!Array.isArray(page?.items) || (page.next !== null &&
          (typeof page.next !== "string" || page.next.length > 100 || seenPages.has(page.next)))) return "paging-incomplete";
      items += page.items.length;
      if (items > maxItems) return "paging-incomplete";
      for (const issue of page.items) {
        if (performance.now() >= deadline) return "paging-incomplete";
        if (!policy.issues.includes(issue?.id)) {
          store.update((state) => audit(state, now(), null, "page-outside-allowlist"));
          return "paging-incomplete";
        }
        if (!id(issue?.updatedAt) || issue.updatedAt < after || issue.updatedAt > until) return "paging-incomplete";
        cursor = Math.max(cursor, issue.updatedAt);
        const record = await candidate(issue);
        if (performance.now() >= deadline) return "paging-incomplete";
        if (record === undefined) {
          store.update((state) => audit(state, now(), issue.id, "scan-origin-unavailable"));
          return "origin-unavailable";
        }
        const previous = found.get(issue.id);
        if (found.has(issue.id) && (previous || record) && (!previous || !record || !sameTask(previous, record))) {
          conflicts.add(issue.id);
        }
        found.set(issue.id, conflicts.has(issue.id) ? null : record);
      }
      if (performance.now() >= deadline) return "paging-incomplete";
      if (page.next === null) break;
      if (i === maxPages - 1) return "paging-incomplete";
      seenPages.add(page.next);
      pageKey = page.next;
    }
    return checkpoint("scan-checkpoint", (state) => {
      for (const [issueId, received] of found) {
        const task = state.tasks[issueId];
        if (task && (!received || !sameTask(task, received))) {
          if (!terminal(task)) phase(state, task, "blocked", now());
          audit(state, now(), issueId, "issue-changed");
          continue;
        }
        if (task) continue;
        if (!received) {
          audit(state, now(), issueId, conflicts.has(issueId) ? "rejected-conflicting-pages" : "rejected-request-or-origin");
          continue;
        }
        if (Object.values(state.tasks).some((t) => t.sourceId === received.sourceId ||
            t.digest === received.digest || t.request.id === received.request.id)) {
          audit(state, now(), issueId, "rejected-duplicate");
          continue;
        }
        state.tasks[issueId] = { ...received, status: "received", claim: null, attempts: 0,
          reviewAttempts: 0, executors: [], pending: null, artifact: null, review: null, receipt: null, result: null };
        audit(state, now(), issueId, "received");
      }
      state.cursor = Math.max(state.cursor, cursor);
      return "scanned";
    });
  }

  async function authorize(task) {
    const control = await call((signal) => ports.authority.control(task.issueId, signal));
    if (control === "revoked") return "owner-revoked";
    if (control !== "allow") return "stopped";
    if (!await inboxOK()) return "inbox-unavailable";
    const issue = await call((signal) => ports.github.issue(task.issueId, signal));
    if (issue === undefined) return "inbox-unavailable";
    const current = await candidate(issue);
    if (current === undefined) return "origin-unavailable";
    if (!sameTask(current, task) || current.issueId !== task.issueId) return "issue-changed";
    const owner = await call((signal) => ports.authority.owner(task.issueId, signal));
    return ownerAuthorizes(task, owner, policy, now()) ? "allowed" : "waiting-approval";
  }

  async function trustedAgent(provider) {
    const evidence = await call((signal) => ports.authority.subscription(provider, signal));
    if (evidence?.verified !== true || evidence.auth !== "subscription" || evidence.extraPaid !== false ||
        evidence.actorId !== policy.actors[provider] || !fixtureIdentifier(evidence.identity) || !id(evidence.generation)) return null;
    return { provider, identity: evidence.identity, actorId: evidence.actorId, generation: evidence.generation };
  }

  async function route(task, review) {
    const evidence = (await Promise.all(models.map(trustedAgent))).filter(Boolean);
    const independent = review ? evidence.filter((entry) => task.executors.every((actor) =>
      actor.provider !== entry.provider && actor.actorId !== entry.actorId && actor.identity !== entry.identity)) : evidence;
    const { cooldowns } = store.read();
    const at = now();
    const eligible = independent.filter((entry) => !activeLimits(entry, cooldowns, at).length);
    if (!eligible.length) {
      const hasQuota = independent.some((entry) =>
        activeLimits(entry, cooldowns, at).some(([reason]) => reason !== "auth-failed"));
      return { status: review ? "awaiting-review" : hasQuota ? "waiting-quota" : "waiting-auth" };
    }
    const avail = Object.fromEntries(eligible.map(({ provider }) => [provider, { ok: true }]));
    const pick = choose({ kind: task.request.kind, files: task.request.scope.map(({ path }) => path),
      owner: task.request.kind === "review-local-document" ? "claude" : "codex" },
    { mode: "adaptive", limits: { explore: false } }, { table: {}, avail });
    return { agent: eligible.find(({ provider }) => provider === pick.agent) };
  }

  async function availableForDispatch(operation) {
    const current = await trustedAgent(operation.provider);
    if (!current || current.identity !== operation.identity || current.generation !== operation.generation) return "waiting-auth";
    const limits = activeLimits(current, store.read().cooldowns, now());
    if (limits.some(([reason]) => reason !== "auth-failed")) return "waiting-quota";
    return limits.length ? "waiting-auth" : null;
  }

  const publication = (stage, task) => {
    const summary = stage === "receipt" ? { status: "received" } :
      { status: "completed", ...task.artifact, review: task.review };
    const payload = { issueId: task.issueId, phase: stage, requestDigest: task.digest, summary };
    return { operation: { issueId: task.issueId, phase: stage, actorId: policy.publisherId,
      key: jsonDigest([task.issueId, stage, task.digest]), payloadDigest: jsonDigest(payload) }, payload };
  };

  function mustOwn(state, issueId, token) {
    const task = state.tasks[issueId];
    if (task.claim?.token !== token || task.claim.until <= now() || terminal(task)) throw new Error("Synthetic claim lost");
    return task;
  }

  async function advance(issueId, token) {
    const read = () => mustOwn(store.read(), issueId, token);
    const save = (label, fn) => checkpoint(label, (state) => fn(mustOwn(state, issueId, token), state));
    const wait = (status) => save("status", (task, state) => {
      if (["owner-revoked", "issue-changed", "scope-mismatch"].includes(status)) {
        audit(state, now(), issueId, status);
        return phase(state, task, "blocked", now());
      }
      return phase(state, task, status, now());
    });
    const task = read();
    if (task.artifact?.failed > 0) return save("status", (saved, state) => blockFailedChecks(state, saved, now()));
    const decision = await authorize(task);
    if (decision !== "allowed") return wait(decision);
    if (["received", "waiting-approval"].includes(task.status)) wait("ready");

    let operation = task.pending;
    let input;
    if (!operation) {
      if (!task.receipt || task.review) {
        ({ operation, payload: input } = publication(task.receipt ? "result" : "receipt", task));
      } else {
        const review = Boolean(task.artifact);
        if ((review ? task.reviewAttempts : task.attempts) >= maxAttempts) return wait(review ? "awaiting-review" : "attempts-exhausted");
        const { agent, status } = await route(task, review);
        if (!agent) return wait(status);
        const snapshot = await call((signal) => ports.files(task.request.revision, structuredClone(task.request.scope), signal));
        const files = scopedInput(task.request.scope, snapshot);
        if (!files) return wait("scope-mismatch");
        const stage = review ? "review" : "execute";
        const sequence = (review ? task.reviewAttempts : task.attempts) + 1;
        operation = { ...agent, phase: stage, issueId, sequence, artifactDigest: task.artifact?.digest ?? null,
          key: jsonDigest([issueId, stage, task.digest, sequence]) };
        input = { kind: task.request.kind, revision: task.request.revision, files, evidence: task.artifact ?? task.progress ?? null };
      }
      const current = await authorize(read());
      if (current !== "allowed") return wait(current);
      if (operation.provider) {
        const unavailable = await availableForDispatch(operation);
        if (unavailable) return wait(task.artifact ? "awaiting-review" : unavailable);
      }
      save(`${operation.phase}-intent`, (saved, state) => {
        saved.pending = operation;
        if (operation.phase === "execute") {
          saved.attempts++;
          if (!saved.executors.some((actor) => actor.provider === operation.provider && actor.identity === operation.identity)) {
            saved.executors.push({ provider: operation.provider, identity: operation.identity, actorId: operation.actorId });
          }
          phase(state, saved, "running", now());
        }
        if (operation.phase === "review") saved.reviewAttempts++;
        audit(state, now(), issueId, `${operation.phase}-intent`, operation.actorId);
      });
    }

    const port = operation.provider ? ports.workers : ports.publisher;
    let reply;
    if (task.pending) {
      reply = await call((signal) => port.lookup(structuredClone(operation), signal));
    } else {
      fault(`before-${operation.phase}-effect`);
      const current = await authorize(read());
      if (current !== "allowed") return wait(current);
      if (operation.provider) {
        const unavailable = await availableForDispatch(operation);
        if (unavailable) return wait(operation.phase === "review" ? "awaiting-review" : unavailable);
      }
      read();
      reply = await call((signal) => port.perform(structuredClone(operation), input, signal));
      fault(`after-${operation.phase}-effect`);
    }

    if (!operation.provider) {
      if (!publicationMatches(reply, operation)) return wait("needs-reconciliation");
      return save(`${operation.phase}-checkpoint`, (saved, state) => {
        saved[operation.phase] = reply.commentId;
        saved.pending = null;
        audit(state, now(), issueId, `${operation.phase}-confirmed`, operation.actorId);
        return phase(state, saved, operation.phase === "result" ? "completed" : "ready", now());
      });
    }

    const result = modelResult(reply, operation, operation.identity);
    const lostProgress = result?.passed !== undefined &&
      (result.passed < (task.progress?.passed ?? 0) || result.failed < (task.progress?.failed ?? 0));
    if (!result || lostProgress) return wait(operation.phase === "review" ? "awaiting-review" : "needs-reconciliation");
    return save(operation.phase === "execute" ? "artifact" : "review-checkpoint", (saved, state) => {
      saved.pending = null;
      audit(state, now(), issueId, `worker-${result.status}`, operation.actorId);
      const evidence = result.passed === undefined ? null :
        { digest: jsonDigest([saved.progress?.digest ?? null, operation.key, result]), passed: result.passed, failed: result.failed };
      if (result.status === "completed") {
        saved.artifact = evidence;
        if (evidence.failed > 0) return blockFailedChecks(state, saved, now());
        return phase(state, saved, "awaiting-review", now());
      }
      if (evidence) saved.progress = evidence;
      if (result.status === "approved" || result.status === "changes-requested") {
        saved.review = { provider: operation.provider, actorId: operation.actorId, verdict: result.status,
          artifactDigest: operation.artifactDigest };
        return phase(state, saved, result.status === "approved" ? "reviewed" : "blocked", now());
      }
      const limits = state.cooldowns[operation.provider] ??= {};
      const previous = limits[result.status];
      let resetAt = result.resetAt > now() ? result.resetAt : null;
      if (previous?.generation === operation.generation) {
        resetAt = resetAt === null || previous.resetAt === null ? null : Math.max(resetAt, previous.resetAt);
      }
      if (!previous || operation.generation >= previous.generation) {
        limits[result.status] = { generation: operation.generation, resetAt };
      }
      return phase(state, saved, operation.phase === "review" ? "awaiting-review" :
        result.status === "auth-failed" ? "waiting-auth" : "waiting-quota", now());
    });
  }

  async function step(issueId) {
    if (!policy.issues.includes(issueId)) return "not-allowed";
    const token = checkpoint("claim", (state) => claimTask(state, issueId, now()));
    if (!token) return "unavailable";
    const status = await advance(issueId, token);
    checkpoint("release", (state) => {
      if (state.tasks[issueId].claim?.token === token) state.tasks[issueId].claim = null;
    });
    return status;
  }

  function queue() {
    return Object.values(store.read().tasks).filter((task) => !terminal(task)).sort((a, b) =>
      Number(b.request.priority === "high") - Number(a.request.priority === "high") || a.issueId - b.issueId).map((task) => task.issueId);
  }

  return { scan, step, queue };
}
