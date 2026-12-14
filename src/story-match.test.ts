import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { readStats, statsFile, STORY_COLUMNS, writeStats } from './stats.ts';
import { likeness, linkStories, relinkStory, winnerOf } from './story-match.ts';
import { fileStore } from './state.ts';
import type { Post } from './types.ts';

const picture = (seed: number) => Uint8Array.from({ length: 4096 }, (_, i) => ((i * seed) % 251) & 255);

test('a picture with a sticker over part of it still looks like itself, another picture does not', () => {
  const own = picture(7);
  const stickered = own.map((value, i) => (i >= 1800 && i < 2200 ? 255 : value));
  assert.ok(likeness(stickered, own) > 0.99);
  assert.ok(likeness(picture(113), own) < 0.5);
});

test('only a clear winner counts: alike enough and well ahead of the next', () => {
  const of = (...scores: number[]) => winnerOf(scores.map((score, i) => ({ of: i, score })));
  assert.deepEqual([of(0.93, 0.58), of(0.58, 0.93), of(0.79, 0.1), of(0.93, 0.85), of(0.81), of()], [0, 1, null, null, 0, null]);
});

const at = '2026-11-29T19:48:21+0000';
const story = (id: string, over: Partial<Post> = {}): Post => ({ id, channel: 'ig', type: 'story', status: 'planned', manual: true, date: new Date('2026-11-29T19:36:00Z'), images: ['01.mp4'], tags: [], text: '', ...over });
const url = 'https://instagram.com/stories/x/1';

async function setup(posts: Post[], scores: Record<string, number>) {
  const root = mkdtempSync(join(tmpdir(), 'story-'));
  await writeStats(statsFile(root, 'ig', 'stories'), STORY_COLUMNS, [{ date: at, url, type: 'VIDEO', views: '40' }]);
  const store = fileStore(root);
  const link = () =>
    linkStories(root, 'ig', [{ url, at, picture: 'https://cdn.test/1.jpg' }], {
      store,
      posts,
      fetch: (async () => new Response(new Uint8Array([1]))) as typeof fetch,
      picture: async (post) => new TextEncoder().encode(post.id),
      compare: async (_story, own) => scores[new TextDecoder().decode(own)] ?? 0
    });
  return { root, store, link };
}

test('a story posted by hand is marked as posted with its link, and the story remembers its post', async () => {
  const { root, store, link } = await setup([story('a/ig-story.md'), story('b/ig-story.md')], { 'a/ig-story.md': 0.93, 'b/ig-story.md': 0.58 });
  await store.create('a/ig-story.md', { status: 'reminded', at: '2026-11-29T19:36:00.000Z' });
  assert.deepEqual(await link(), ['a/ig-story.md']);
  assert.deepEqual(await store.get('a/ig-story.md'), { status: 'posted', at: '2026-11-29T19:48:21.000Z', remoteId: 'manual', url });
  assert.equal(readStats(root, 'ig', 'stories')[0]?.post, 'a/ig-story.md');
});

test('a link taken back is not made again', async () => {
  const { store, link } = await setup([story('a/ig-story.md')], { 'a/ig-story.md': 0.93 });
  await link();
  await store.remove('a/ig-story.md');
  assert.deepEqual(await link(), []);
  assert.equal(await store.get('a/ig-story.md'), null);
});

test('a post marked by hand keeps who and when and gets the link, even days later', async () => {
  const { store, link } = await setup([story('a/ig-story.md', { date: new Date('2026-11-24T09:00:00Z') })], { 'a/ig-story.md': 0.9 });
  await store.create('a/ig-story.md', { status: 'posted', at: '2026-12-03T10:00:00.000Z', remoteId: 'manual', by: 'jb' });
  await link();
  assert.deepEqual(await store.get('a/ig-story.md'), { status: 'posted', at: '2026-12-03T10:00:00.000Z', remoteId: 'manual', by: 'jb', url });
});

test('nothing is linked when in doubt: two alike, a draft, a plan days away, a feed post or another channel', async () => {
  for (const [posts, scores] of [
    [[story('a/ig-story.md'), story('b/ig-story.md')], { 'a/ig-story.md': 0.93, 'b/ig-story.md': 0.9 }],
    [[story('a/ig-story.md', { status: 'draft' })], { 'a/ig-story.md': 0.99 }],
    [[story('a/ig-story.md', { date: new Date('2026-12-04T09:00:00Z') })], { 'a/ig-story.md': 0.99 }],
    [[story('a/ig.md', { type: null }), story('b/other-story.md', { channel: 'other' })], { 'a/ig.md': 0.99, 'b/other-story.md': 0.99 }]
  ] as [Post[], Record<string, number>][]) {
    const { store, link } = await setup(posts, scores);
    assert.deepEqual(await link(), []);
    for (const post of posts) assert.equal(await store.get(post.id), null);
  }
});

test('a story can be unlinked and linked again, the post stays posted and the app keeps its hands off', async () => {
  const { store, link } = await setup([story('a/ig-story.md')], { 'a/ig-story.md': 0.93 });
  await link();
  const linked = await store.get('a/ig-story.md');
  await relinkStory(store, 'a/ig-story.md', false);
  assert.deepEqual(await store.get('a/ig-story.md'), { status: 'posted', at: '2026-11-29T19:48:21.000Z', remoteId: 'manual', unlinked: url });
  assert.deepEqual(await link(), []);
  await relinkStory(store, 'a/ig-story.md', false);
  await relinkStory(store, 'a/ig-story.md', true);
  assert.deepEqual(await store.get('a/ig-story.md'), linked);
});

test('a later story of a post with several pictures is remembered by its post', async () => {
  const root = mkdtempSync(join(tmpdir(), 'story-'));
  const second = 'https://instagram.com/stories/x/2';
  await writeStats(statsFile(root, 'ig', 'stories'), STORY_COLUMNS, [
    { date: at, url, type: 'IMAGE', views: '40' },
    { date: at, url: second, type: 'IMAGE', views: '30' }
  ]);
  const store = fileStore(root);
  const own = story('a/ig-story.md', { images: ['01.jpg', '02.jpg'] });
  await store.create(own.id, { status: 'posted', at: '2026-11-29T19:48:21.000Z', remoteId: 'manual', url });
  const linked = await linkStories(root, 'ig', [{ url: second, at, picture: 'https://cdn.test/2.jpg' }], {
    store,
    posts: [own],
    fetch: (async () => new Response(new Uint8Array([1]))) as typeof fetch,
    picture: async (_post, index = 0) => new Uint8Array([index]),
    compare: async (_story, picture) => (picture[0] === 1 ? 0.93 : 0.1)
  });
  assert.deepEqual(linked, ['a/ig-story.md']);
  assert.equal(readStats(root, 'ig', 'stories')[1]?.post, 'a/ig-story.md');
  assert.equal((await store.get(own.id) as { url: string }).url, url);
});
