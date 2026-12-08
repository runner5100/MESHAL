import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { authorizePreview, consumePreviewNonce, matchesApprovedIssue, previewSigningBytes } from '../scripts/bridge/authorization.mjs';

const now = Date.parse('2026-12-08T10:00:00.000Z');
const body = JSON.stringify({version: 1, kind: 'repo-status', requestId: '6aa0a40f-d470-4c6f-a2e6-dd8541bb6790'});
const config = { repository: 'fixture-owner/inbox', submitterIds: new Set([31]),
  app: { id: 42, installationId: 43, repositoryId: 53, issueId: 54, issueNumber: 2 } };
const issue = { id: 54, number: 2, title: '[MESHAL Bridge] Repo status', labels: [{name: 'meshal-bridge'}],
  state: 'open', user: {type: 'User', id: 31}, lastEditedAt: null, created_at: new Date(now).toISOString(), body };
const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
const ownerPublic = publicKey.export({type: 'spki', format: 'pem'});
const claims = { version: 1, purpose: 'github-app-authenticate-read-only', repository: config.repository,
  appId: 42, installationId: 43, repositoryId: 53, issueId: 54, issueNumber: 2, submitterId: 31,
  revision: crypto.createHash('sha256').update(body).digest('hex'), nonce: crypto.randomUUID(),
  issuedAt: now, expiresAt: now + 60_000 };
const seal = (data) => ({ claims: data, signature: crypto.sign(null, previewSigningBytes(data), privateKey).toString('base64url') });

test('owner authorization binds read-only live authentication to one original task revision', () => {
  const authorized = authorizePreview(seal(claims), config, ownerPublic, now);
  assert.equal(matchesApprovedIssue(issue, authorized, config), true);
  for (const modified of [{...issue, body: body + '\n'}, {...issue, lastEditedAt: issue.created_at},
    {...issue, id: 55}, {...issue, user: {type: 'Bot', id: 31}}, {...issue, user: {type: 'User', id: 32}}]) {
    assert.equal(matchesApprovedIssue(modified, authorized, config), false);
  }
});

test('unauthorized signing, expired signatures, wrong scope and invalid semantic changes fail closed', () => {
  const original = seal(claims);
  for (const changed of [seal({...claims, issueNumber: 3}), seal({...claims, installationId: 44}),
    seal({...claims, expiresAt: now}), seal({...claims, expiresAt: now + 16 * 60_000}),
    {...original, claims: {...claims, revision: 'ab'.repeat(32)}},
    seal({...claims, purpose: 'github-app-write'}), seal({...claims, submitterId: 32}), seal({...claims, extra: true})]) {
    assert.throws(() => authorizePreview(changed, config, ownerPublic, now), /authorization/i);
  }
  const other = crypto.generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'pem' });
  assert.throws(() => authorizePreview(original, config, other, now), /authorization/i);
});

test('a nonce is consumed once in the separate state directory', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'meshal-authz-fixture-'));
  try {
    const authorized = authorizePreview(seal(claims), config, ownerPublic, now);
    consumePreviewNonce(root, authorized);
    assert.throws(() => consumePreviewNonce(root, authorized), /already used/);
    assert.throws(() => consumePreviewNonce(root, {...authorized, nonce: '../outside'}), /nonce/);
    fs.unlinkSync(path.join(root, `approval-${authorized.nonce}.used`));
    assert.throws(() => authorizePreview(seal(claims), config, ownerPublic, claims.expiresAt), /authorization/i);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
