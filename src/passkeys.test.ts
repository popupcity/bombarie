import assert from 'node:assert/strict';
import { test } from 'node:test';
import { invite, inviteName } from './passkeys.ts';
import type { Passkeys } from './secrets.ts';

const now = new Date('2026-12-03T10:00:00Z');
const none: Passkeys = {};
const one: Passkeys = { anna: { abc: { key: 'k', counter: 0 } } };

test('an invite works until the person has a passkey, then not again', () => {
  const token = invite('secret', 'anna', none, now);
  assert.equal(inviteName('secret', token, none, now), 'anna');
  assert.equal(inviteName('secret', token, one, now), null);
});

test('an invite for another device works once for a person who already has a passkey', () => {
  const token = invite('secret', 'anna', one, now);
  assert.equal(inviteName('secret', token, one, now), 'anna');
  assert.equal(inviteName('secret', token, { anna: { ...one.anna, def: { key: 'k2', counter: 0 } } }, now), null);
});

test('an invite lasts an hour and is not valid for another secret or a cut token', () => {
  const token = invite('secret', 'anna', none, now);
  assert.equal(inviteName('secret', token, none, new Date(now.getTime() + 61 * 60_000)), null);
  assert.equal(inviteName('other', token, none, now), null);
  assert.equal(inviteName('secret', token.slice(1), none, now), null);
  assert.equal(inviteName('secret', undefined, none, now), null);
});
