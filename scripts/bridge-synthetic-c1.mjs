// C1 uses injected fixture evidence and a fixed local test checkout. No network client or login.
import { createSyntheticCoordinator } from "./bridge-synthetic.mjs";
import { id, jsonDigest, maxPayloadBytes, repository } from "./bridge-synthetic-protocol.mjs";
import { verifyScope } from "./meshal-local-coordination.mjs";

export function createDirectIssueConnector(policy, transport) {
  const numbers = new Map(policy.issues.map((issueId) => [issueId, policy.issueNumbers?.[issueId]]));
  if (transport.mode !== "fixture-github-direct" || !numbers.size || numbers.size > 64 ||
      numbers.size !== policy.issues.length || ![...numbers.keys(), ...numbers.values()].every(id) ||
      new Set(numbers.values()).size !== numbers.size) throw new Error("Invalid synthetic direct issue policy");

  return async (issueId, signal) => {
    const number = numbers.get(issueId);
    if (!number) return { status: "unavailable" };
    const reply = await transport.getIssue({ repository, number }, signal);
    if (reply?.status === 429 || (reply?.status === 403 && reply.rateLimited === true)) {
      return { status: "rate-limited", retryAt: reply.retryAt };
    }
    const issue = reply?.issue;
    if (reply?.status !== 200 || issue?.id !== issueId || issue.number !== number ||
        issue.repositoryId !== policy.repositoryId) return { status: "unavailable" };
    return { status: "observed", issue };
  };
}

export function createC1Coordinator({ store, reference, policy, ports, transport, checkout, ...options }) {
  if (ports.mode !== "synthetic-c1-fixtures" || !reference || store.externalReference !== reference ||
      typeof ports.authority.commit !== "function" || typeof ports.authority.reviewer !== "function") {
    throw new Error("Synthetic C1 requires independent fixture reference and evidence ports");
  }
  const directory = checkout.directory;
  const executable = checkout.executable;
  const c1 = {
    readIssue: createDirectIssueConnector(policy, transport),
    async scope(task, signal) {
      const proof = await ports.authority.commit(task.issueId, signal);
      if (signal.aborted || proof?.verified !== true || proof.issuer !== "commit-fixture" ||
          proof.repositoryId !== policy.repositoryId || proof.issueId !== task.issueId ||
          proof.requestSha256 !== task.digest || proof.revision !== task.request.revision ||
          typeof proof.commitSha256 !== "string") return null;
      return verifyScope(task.request, directory, executable, { commitSha256: proof.commitSha256, scopeByteLimit: maxPayloadBytes });
    },
    async reviewer(task, actor, signal) {
      const proof = await ports.authority.reviewer(task.issueId, actor.provider, signal);
      return proof?.verified === true && proof.issuer === "review-fixture" && proof.issueId === task.issueId &&
        proof.requestSha256 === task.digest && proof.artifactDigest === task.artifact.digest &&
        proof.provider === actor.provider && proof.actorId === actor.actorId && proof.identity === actor.identity &&
        id(proof.expiresAt) && proof.expiresAt > (options.now ?? Date.now)();
    },
    reserve: (operation) => reference.reserve(operation),
    notObserved: (proof, operation) => proof?.verified === true && proof.status === "not-observed" &&
      proof.issuer === "reconciliation-fixture" && proof.key === operation.key &&
      proof.operationDigest === jsonDigest(operation) && Object.keys(proof).length === 5,
  };
  return createSyntheticCoordinator({ store, policy, ports, c1, ...options });
}
