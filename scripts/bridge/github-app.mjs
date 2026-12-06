import { assertPrivate, LABEL, noticeFor, requestOf } from "./worker.mjs";

const API = "https://api.github.com";
const rights = { metadata: "read", issues: "write" };
const exactRights = (permissions, expected) => permissions && Object.keys(permissions).length === 2 &&
  permissions.metadata === expected.metadata && permissions.issues === expected.issues;
const author = "author { __typename ... on User { databaseId } ... on Bot { databaseId } }";
const stamp = (value) => ({
  id: Number(value.fullDatabaseId), body: value.body, created_at: value.createdAt, lastEditedAt: value.lastEditedAt,
  user: { type: value.author?.__typename, id: value.author?.databaseId },
});

export function createGitHubApp(config, { signJwt, fetch = globalThis.fetch, writable = false, canPost = () => false, now = Date.now } = {}) {
  const { app, repository, workerId } = config;
  if (!app || typeof signJwt !== "function") throw new Error("The local App signer and authorized installation are required");
  const [owner, name] = repository.split("/");
  const installPath = `/app/installations/${app.installationId}`;
  const repoPath = `/repos/${repository}`;
  const botLogin = `${app.slug}[bot]`;
  const tokenRights = { ...rights, issues: writable ? "write" : "read" };
  let cached;

  async function request(method, path, token, body) {
    let response;
    try {
      response = await fetch(new URL(path, API), {
        method, redirect: "error", signal: AbortSignal.timeout(25000),
        headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json",
          "X-GitHub-Api-Version": "2022-11-28", "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      throw new Error("GitHub App transport failed");
    }
    if (!response.ok) {
      if ([401, 403, 404].includes(response.status)) cached = undefined;
      throw new Error(`GitHub App request failed (${response.status})`);
    }
    try { return await response.json(); } catch { throw new Error("Invalid GitHub App response"); }
  }

  async function session() {
    if (cached && cached.expires > now() + 30000) return cached;
    cached = undefined;
    let jwt;
    try { jwt = await signJwt(app); } catch { throw new Error("The local App signer failed"); }
    if (typeof jwt !== "string" || !jwt) throw new Error("The local App signer returned no credential");
    const identity = await request("GET", "/app", jwt);
    if (identity?.id !== app.id || identity.slug !== app.slug) throw new Error("Unexpected GitHub App identity");
    const installation = await request("GET", installPath, jwt);
    if (installation?.id !== app.installationId || installation.app_id !== app.id || installation.app_slug !== app.slug ||
      installation.repository_selection !== "selected" || installation.suspended_at !== null || !exactRights(installation.permissions, rights)) {
      throw new Error("Unexpected GitHub App installation or permissions");
    }
    const issued = await request("POST", `${installPath}/access_tokens`, jwt, { repository_ids: [app.repositoryId], permissions: tokenRights });
    const expires = Date.parse(issued?.expires_at);
    if (typeof issued?.token !== "string" || !issued.token || !exactRights(issued.permissions, tokenRights) ||
      !Number.isFinite(expires) || expires <= now() + 30000 || expires > now() + 3660000) {
      throw new Error("Unexpected GitHub App token lifetime or permissions");
    }
    const scope = await request("GET", "/installation/repositories?per_page=2", issued.token);
    if (scope?.total_count !== 1 || scope.repositories?.length !== 1 || scope.repositories[0]?.id !== app.repositoryId ||
      scope.repositories[0].full_name?.toLowerCase() !== repository || scope.repositories[0].private !== true) {
      throw new Error("Unexpected GitHub App token repository");
    }
    const bot = await request("GET", `/users/${encodeURIComponent(botLogin)}`, issued.token);
    if (bot?.type !== "Bot" || bot.id !== workerId || bot.login !== botLogin) {
      throw new Error("Unexpected GitHub App bot identity");
    }
    cached = { token: issued.token, expires, bot: { type: "Bot", id: bot.id } };
    return cached;
  }

  const read = async (path) => request("GET", path, (await session()).token);
  async function metadata() {
    const repo = await read(repoPath);
    assertPrivate({ ...repo, private: repo?.visibility === "private" && repo.private === true }, repository);
    if (repo.id !== app.repositoryId) throw new Error("Unexpected GitHub repository identity");
    return repo;
  }
  async function issueWithComments() {
    const fields = `fullDatabaseId number title state createdAt lastEditedAt body ${author} labels(first: 100) { nodes { name } }
      comments(first: 100) { pageInfo { hasNextPage } nodes { fullDatabaseId body createdAt lastEditedAt ${author} } }`;
    const query = `query { repository(owner: "${owner}", name: "${name}") {
      nameWithOwner isPrivate hasIssuesEnabled issue(number: ${app.issueNumber}) { ${fields} } } }`;
    const response = await request("POST", "/graphql", (await session()).token, { query });
    const repo = response?.data?.repository;
    if (response?.errors?.length || !repo?.issue) throw new Error("Could not read the authorized GitHub issue");
    assertPrivate({ full_name: repo.nameWithOwner, private: repo.isPrivate, has_issues: repo.hasIssuesEnabled }, repository);
    const entry = repo.issue;
    if (entry.number !== app.issueNumber || Number(entry.fullDatabaseId) !== app.issueId) {
      throw new Error("Unexpected authorized issue identity");
    }
    const issue = { ...stamp(entry), title: entry.title, number: entry.number,
      state: entry.state === "OPEN" ? "open" : "closed", labels: entry.labels?.nodes };
    if (issue.state !== "open" || !Array.isArray(issue.labels) || !issue.labels.some((item) => item?.name === LABEL)) {
      throw new Error("The authorized issue is closed or missing its intake label");
    }
    return { issue, comments: entry.comments };
  }
  function requireTarget(number, id = app.issueId) {
    if (number !== app.issueNumber || id !== app.issueId) throw new Error("Not the authorized issue");
  }
  return {
    metadata,
    viewer: async () => (await session()).bot,
    issues: async () => [(await issueWithComments()).issue],
    comments: async (number) => {
      requireTarget(number);
      const { comments } = await issueWithComments();
      if (comments?.pageInfo?.hasNextPage !== false || !Array.isArray(comments.nodes)) {
        throw new Error("The pilot requires complete authorized-issue comments");
      }
      return comments.nodes.map(stamp);
    },
    post: async (number, body, issueId) => {
      requireTarget(number, issueId);
      if (!writable || !canPost()) throw new Error("Local publication is disabled");
      await metadata();
      const { issue } = await issueWithComments();
      const requestId = requestOf(issue, config);
      if (!requestId || !["receipt", "result"].some((stage) => noticeFor(stage, requestId) === body) || !canPost()) {
        throw new Error("The notice or authorized request could not be verified");
      }
      const response = await request("POST", `${repoPath}/issues/${number}/comments`, (await session()).token, { body });
      return { ...response, lastEditedAt: null };
    },
  };
}
