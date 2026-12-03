import assert from 'node:assert/strict';
import { test } from 'node:test';
import { issue, SESSION_DAYS, who } from './auth.ts';

const now = new Date('2026-11-20T09:00:00Z');

test('a session cookie names its user, until it expires and only for the secret that signed it', () => {
  const token = issue('secret', 'anna', now);
  assert.equal(who('secret', token, now), 'anna');
  assert.equal(who('secret', token, new Date(now.getTime() + (SESSION_DAYS * 24 * 60 - 1) * 60_000)), 'anna');
  assert.equal(who('secret', token, new Date(now.getTime() + SESSION_DAYS * 24 * 60 * 60_000)), null);
  assert.equal(who('other', token, now), null);
});

test('a missing, cut or tampered cookie is refused, and the name cannot be swapped', () => {
  const token = issue('secret', 'anna', now);
  const [name, expires, signature] = token.split('.') as [string, string, string];
  assert.equal(who('secret', undefined, now), null);
  assert.equal(who('secret', '', now), null);
  assert.equal(who('secret', `${name}.${expires}`, now), null);
  assert.equal(who('secret', `jeroen.${expires}.${signature}`, now), null);
  assert.equal(who('secret', `${name}.${Number(expires) + 1}.${signature}`, now), null);
  assert.equal(who('secret', `${name}.${expires}.${signature.slice(1)}`, now), null);
});

test('a signed payload is read back until it expires and only for its secret', async () => {
  const { readPayload, signPayload } = await import('./auth.ts');
  const token = signPayload('secret', 'invite:anna:0', 60, now);
  assert.equal(readPayload('secret', token, now), 'invite:anna:0');
  assert.equal(readPayload('secret', token, new Date(now.getTime() + 61 * 60_000)), null);
  assert.equal(readPayload('other', token, now), null);
  assert.equal(readPayload('secret', `${token}x`, now), null);
});

test('a recovery code matches only itself', async () => {
  const { sameCode } = await import('./auth.ts');
  assert.equal(sameCode('abc123', 'abc123'), true);
  assert.equal(sameCode('abc123', 'abc124'), false);
  assert.equal(sameCode('abc123', 'abc12'), false);
  assert.equal(sameCode('abc123', undefined), false);
  assert.equal(sameCode('', ''), false);
});
