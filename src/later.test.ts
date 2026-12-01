import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { dueTimes, early, heldAt, runLater } from './later.ts';
import { linkedin } from './linkedin.ts';
import { joinThread, splitThread } from './parts.ts';
import { fileStore } from './state.ts';
import type { Post } from './types.ts';

const body = 'Main.\n\n--- joop-linkedin +15m\n\nJoop.\n\n---\n\nThen me.\n\n--- +1d\n\nNext day.';

test('a separator takes an account and a wait, and writes them back the same', () => {
  const parts = splitThread(body);
  assert.deepEqual(parts.map((part) => [part.by, part.after]), [[undefined, undefined], ['joop-linkedin', 15], [undefined, undefined], [undefined, 1440]]);
  assert.equal(joinThread(parts), body.replaceAll('\n\n---\n\nThen me.', '\n\n---\n\nThen me.'));
  assert.equal(joinThread(splitThread('A\n\n--- +90m\n\nB')), 'A\n\n--- +90m\n\nB');
  assert.equal(joinThread(splitThread('A\n\n--- +2h\n\nB')), 'A\n\n--- +2h\n\nB');
});

const post = (replyAfter: number[]): Post => ({ id: 'f/jeroen.md', channel: 'jeroen', type: null, status: 'planned', manual: false, date: new Date('2026-12-01T10:00:00Z'), images: [], mentions: {}, text: 'Main.', replies: ['a', 'b', 'c'], replyBy: ['', '', ''], replyAfter });

test('the post goes out with the replies before the first wait', () => {
  assert.equal(heldAt(post([0, 0, 0])), -1);
  assert.equal(heldAt(post([0, 15, 0])), 1);
  assert.deepEqual(early(post([0, 15, 0])).replies, ['a']);
  assert.deepEqual(early(post([0, 15, 0])).replyBy, ['']);
  assert.equal(early(post([15, 0, 0])).replies, undefined);
  assert.deepEqual(dueTimes(post([0, 15, 60]), new Date('2026-12-01T10:00:00Z')).map((at) => at.toISOString()), ['2026-12-01T10:00:00.000Z', '2026-12-01T10:15:00.000Z', '2026-12-01T11:15:00.000Z']);
});

function setup(now: string) {
  const calls: string[] = [];
  const fetchImpl = (async (_url: string, init: RequestInit) => {
    calls.push(JSON.parse(String(init.body)).message.text);
    return new Response(null, { status: 201, headers: { 'x-restli-id': `urn:li:comment:${calls.length}` } });
  }) as unknown as typeof fetch;
  const store = fileStore(mkdtempSync(join(tmpdir(), 'later-')));
  const channels = { jeroen: { platform: 'linkedin', kind: 'person', urn: 'urn:li:person:a' } } as never;
  const deps = { store, channels, providers: { linkedin }, credentials: async () => ({ accessToken: 't' }), context: () => ({ fetch: fetchImpl }), now: new Date(now) } as never;
  return { calls, store, deps, fetchImpl };
}

test('a reply goes out when its time has come, once, in order', async () => {
  const { calls, store, deps, fetchImpl } = setup('2026-12-01T10:10:00Z');
  await store.create('f/jeroen.md', { status: 'posted', at: '2026-12-01T10:00:00.000Z', remoteId: 'urn:li:share:7', replies: { count: 1 } });
  const later = post([0, 15, 0]);
  assert.deepEqual(await runLater([later], deps, new Set(), fetchImpl), []);
  const ready = { ...(deps as object), now: new Date('2026-12-01T10:16:00Z') } as never;
  const done = await runLater([later], ready, new Set(), fetchImpl);
  assert.deepEqual(done.map((outcome) => outcome.sent), [2]);
  assert.deepEqual(calls, ['b', 'c']);
  assert.deepEqual(await runLater([later], ready, new Set(), fetchImpl), []);
  assert.equal(calls.length, 2);
});

test('a reply more than an hour late is skipped and nothing goes out until you press Post reply', async () => {
  const { calls, store, deps, fetchImpl } = setup('2026-12-01T12:00:00Z');
  await store.create('f/jeroen.md', { status: 'posted', at: '2026-12-01T10:00:00.000Z', remoteId: 'urn:li:share:7', replies: { count: 1 } });
  const [outcome] = await runLater([post([0, 15, 0])], deps, new Set(), fetchImpl);
  assert.match(outcome?.message ?? '', /more than an hour late/);
  assert.deepEqual(await runLater([post([0, 15, 0])], deps, new Set(), fetchImpl), []);
  assert.equal(calls.length, 0);
});

test('a reply without a wait is never sent by itself, and a failed one is not retried', async () => {
  const { calls, store, deps, fetchImpl } = setup('2026-12-01T10:20:00Z');
  await store.create('f/jeroen.md', { status: 'posted', at: '2026-12-01T10:00:00.000Z', remoteId: 'urn:li:share:7', replies: { count: 0 } });
  assert.deepEqual(await runLater([post([0, 0, 0])], deps, new Set(), fetchImpl), []);
  const failing = (async () => new Response('{"message":"no"}', { status: 403 })) as unknown as typeof fetch;
  const [first] = await runLater([post([5, 0, 0])], deps, new Set(), failing);
  assert.match(first?.message ?? '', /failed/);
  assert.deepEqual(await runLater([post([5, 0, 0])], deps, new Set(), fetchImpl), []);
  assert.equal(calls.length, 0);
});
