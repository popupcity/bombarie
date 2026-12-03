import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import sharp from 'sharp';
import { bluesky, connectBluesky, facetsOf } from './bluesky.ts';
import { preview } from './preview.ts';
import { readTokens } from './secrets.ts';
import { collectBluesky, readStats } from './stats.ts';
import { ProviderError } from './types.ts';
import type { Channel, Post, SendContext } from './types.ts';

const channel: Channel = { platform: 'bluesky', username: 'pop.bsky.social' };
const credentials = { accessToken: 'app-password', accountId: 'did:plc:pop' };
const post = (extra: Partial<Post> = {}): Post => ({ id: 'a/b.md', channel: 'pop', type: null, status: 'planned', manual: false, date: new Date(), images: [], mentions: {}, text: 'Hello', ...extra });

interface Call {
  name: string;
  method: string;
  body: Record<string, any>;
  query: URLSearchParams;
  auth: string | null;
}

function setup(media: Record<string, Uint8Array> = {}) {
  const calls: Call[] = [];
  let made = 0;
  const checkpoints: string[] = [];
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    const parsed = new URL(url);
    const name = parsed.pathname.replace('/xrpc/', '');
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const raw = init?.body;
    calls.push({ name, method: init?.method ?? 'GET', body: typeof raw === 'string' ? JSON.parse(raw) : {}, query: parsed.searchParams, auth: headers.Authorization ?? null });
    if (name === 'com.atproto.server.createSession') return Response.json({ accessJwt: 'jwt', did: 'did:plc:pop', username: 'pop.bsky.social' });
    if (name === 'com.atproto.identity.resolveHandle') return parsed.searchParams.get('handle') === 'joop.bsky.social' ? Response.json({ did: 'did:plc:joop' }) : Response.json({ error: 'InvalidRequest', message: 'unable to resolve' }, { status: 400 });
    if (name === 'com.atproto.repo.uploadBlob') return Response.json({ blob: { $type: 'blob', size: 1 } });
    if (name === 'com.atproto.repo.createRecord') {
      made += 1;
      return Response.json({ uri: `at://did:plc:pop/app.bsky.feed.post/r${made}`, cid: `cid${made}` });
    }
    if (name === 'com.atproto.repo.getRecord') return Response.json({ uri: `at://x/${parsed.searchParams.get('rkey')}`, cid: `cid-${parsed.searchParams.get('rkey')}` });
    return Response.json({});
  }) as unknown as typeof fetch;
  const context: SendContext = {
    fetch: fetchImpl,
    publicImage: async (path) => path,
    publicVideo: async (path) => path,
    readMedia: async (path) => media[path] ?? new Uint8Array([1, 2, 3]),
    checkpoint: async (id) => void checkpoints.push(id)
  };
  return { calls, context, fetchImpl, checkpoints };
}

test('a link and a mention become facets with byte positions, after text that takes more than one byte a character', async () => {
  const text = 'Café ☕ @joop.bsky.social wrote https://popupcity.net/a, and www.example.com. @nobody.example stays plain';
  const found = await facetsOf(text, async (username) => (username === 'joop.bsky.social' ? 'did:plc:joop' : null));
  const bytes = new TextEncoder().encode(text);
  const slice = (facet: (typeof found)[number]): string => new TextDecoder().decode(bytes.slice(facet.index.byteStart, facet.index.byteEnd));
  assert.deepEqual(found.map(slice), ['@joop.bsky.social', 'https://popupcity.net/a', 'www.example.com']);
  assert.deepEqual(found.map((facet) => facet.features[0]), [
    { $type: 'app.bsky.richtext.facet#mention', did: 'did:plc:joop' },
    { $type: 'app.bsky.richtext.facet#link', uri: 'https://popupcity.net/a' },
    { $type: 'app.bsky.richtext.facet#link', uri: 'https://www.example.com' }
  ]);
});

test('a post is checked against the limits of Bluesky', () => {
  assert.deepEqual(bluesky.validate(post(), channel), []);
  assert.deepEqual(bluesky.validate(post({ text: '🙂'.repeat(300) }), channel), []);
  assert.match(bluesky.validate(post({ text: '👩‍👩‍👧‍👦'.repeat(300) }), channel).join(), /3000 bytes/);
  assert.match(bluesky.validate(post({ text: 'x'.repeat(301) }), channel).join(), /over 300 characters/);
  assert.match(bluesky.validate(post(), { platform: 'bluesky' }).join(), /no Bluesky username/);
  assert.match(bluesky.validate(post({ images: ['a.pdf'] }), channel).join(), /PDF/);
  assert.match(bluesky.validate(post({ images: ['a.mp4'] }), channel).join(), /video/);
  assert.match(bluesky.validate(post({ images: ['1.jpg', '2.jpg', '3.jpg', '4.jpg', '5.jpg'] }), channel).join(), /more than 4 images/);
  assert.match(bluesky.validate(post({ type: 'story' }), channel).join(), /no stories/);
  assert.match(bluesky.validate(post({ replies: ['ok', ''] }), channel).join(), /reply 2 is empty/);
  assert.match(bluesky.validate(post({ replies: ['ok'], replyImages: [['a.jpg']] }), channel).join(), /no pictures/);
});

test('a post with pictures, a mention and a thread is sent as records that point at each other', async () => {
  const { calls, context, checkpoints } = setup();
  const sent = await bluesky.send(post({ text: 'Hi @joop.bsky.social https://popupcity.net', images: ['a.jpg', 'b.png'], replies: ['one', 'two'] }), channel, credentials, context);
  assert.equal(sent.id, 'at://did:plc:pop/app.bsky.feed.post/r1');
  assert.equal(sent.url, 'https://bsky.app/profile/pop.bsky.social/post/r1');
  assert.deepEqual(checkpoints, [sent.id]);
  assert.deepEqual(sent.replies, { count: 2, ids: ['at://did:plc:pop/app.bsky.feed.post/r2', 'at://did:plc:pop/app.bsky.feed.post/r3'], last: 'at://did:plc:pop/app.bsky.feed.post/r3' });
  const records = calls.filter((call) => call.name === 'com.atproto.repo.createRecord');
  assert.equal(calls.filter((call) => call.name === 'com.atproto.repo.uploadBlob').length, 2);
  assert.equal(records[0]!.auth, 'Bearer jwt');
  assert.equal(records[0]!.body.repo, 'did:plc:pop');
  assert.equal(records[0]!.body.record.embed.$type, 'app.bsky.embed.images');
  assert.equal(records[0]!.body.record.embed.images.length, 2);
  assert.equal(records[0]!.body.record.facets.length, 2);
  assert.deepEqual(records[1]!.body.record.reply, { root: { uri: 'at://did:plc:pop/app.bsky.feed.post/r1', cid: 'cid1' }, parent: { uri: 'at://did:plc:pop/app.bsky.feed.post/r1', cid: 'cid1' } });
  assert.deepEqual(records[2]!.body.record.reply, { root: { uri: 'at://did:plc:pop/app.bsky.feed.post/r1', cid: 'cid1' }, parent: { uri: 'at://did:plc:pop/app.bsky.feed.post/r2', cid: 'cid2' } });
});

test('a picture over the limit is shrunk before it is uploaded', async () => {
  const noise = await sharp({ create: { width: 3000, height: 3000, channels: 3, background: '#808080', noise: { type: 'gaussian', mean: 128, sigma: 60 } } }).png().toBuffer();
  assert.ok(noise.length > 1_900_000);
  const { context } = setup({ 'big.png': noise });
  let uploaded = 0;
  const inner = context.fetch;
  context.fetch = (async (url: string, init?: RequestInit) => {
    if (String(url).includes('uploadBlob')) uploaded = (init?.body as Uint8Array).length;
    return inner(url, init);
  }) as typeof fetch;
  await bluesky.send(post({ images: ['big.png'] }), channel, credentials, context);
  assert.ok(uploaded > 0 && uploaded <= 1_900_000);
});

test('a link without pictures becomes a link card, and a reply later finds the ids it needs', async () => {
  const { calls, context, fetchImpl } = setup();
  await bluesky.send(post({ link: 'https://93.184.216.34/a', title: 'A title' }), channel, credentials, context);
  assert.deepEqual(calls.find((call) => call.name === 'com.atproto.repo.createRecord')!.body.record.embed, { $type: 'app.bsky.embed.external', external: { uri: 'https://93.184.216.34/a', title: 'A title', description: '' } });
  calls.length = 0;
  const result = await bluesky.reply!({ remoteId: 'at://did:plc:pop/app.bsky.feed.post/r1', texts: ['later'], offset: 1, last: 'at://did:plc:pop/app.bsky.feed.post/r2' }, channel, credentials, fetchImpl);
  assert.equal(result.sent, 1);
  const made = calls.find((call) => call.name === 'com.atproto.repo.createRecord')!.body.record;
  assert.deepEqual(made.reply, { root: { uri: 'at://did:plc:pop/app.bsky.feed.post/r1', cid: 'cid-r1' }, parent: { uri: 'at://did:plc:pop/app.bsky.feed.post/r2', cid: 'cid-r2' } });
});

test('a link card takes the title, the description and the picture of the page it points to', async () => {
  const { calls, context } = setup();
  const inner = context.fetch;
  const picture = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#336699' } }).jpeg().toBuffer();
  context.fetch = (async (url: string, init?: RequestInit) => {
    if (String(url) === 'https://93.184.216.34/a') return new Response('<meta property="og:title" content="The page"><meta property="og:description" content="About it"><meta property="og:image" content="/p.jpg">', { headers: { 'content-type': 'text/html' } });
    if (String(url) === 'https://93.184.216.34/p.jpg') return new Response(picture, { headers: { 'content-type': 'image/jpeg' } });
    return inner(url, init);
  }) as typeof fetch;
  await bluesky.send(post({ link: 'https://93.184.216.34/a', title: 'A title' }), channel, credentials, context);
  const external = calls.find((call) => call.name === 'com.atproto.repo.createRecord')!.body.record.embed.external;
  assert.deepEqual([external.title, external.description, external.thumb.$type], ['The page', 'About it', 'blob']);
  assert.equal(calls.filter((call) => call.name === 'com.atproto.repo.uploadBlob').length, 1);
});

test('a failing reply stops the thread and says which one', async () => {
  const { context } = setup();
  let records = 0;
  const inner = context.fetch;
  context.fetch = (async (url: string, init?: RequestInit) => {
    if (String(url).includes('createRecord') && (records += 1) === 3) return Response.json({ error: 'InvalidRequest', message: 'nope' }, { status: 400 });
    return inner(url, init);
  }) as typeof fetch;
  const sent = await bluesky.send(post({ replies: ['one', 'two'] }), channel, credentials, context);
  assert.equal(sent.replies?.count, 1);
  assert.match(sent.warning ?? '', /Posted, but reply 2 of 2 failed.*nope/);
});

test('posts and replies are removed by their record key, and errors keep their kind', async () => {
  const { calls, fetchImpl } = setup();
  await bluesky.remove!('at://did:plc:pop/app.bsky.feed.post/r9', channel, credentials, fetchImpl);
  await bluesky.removeReply!({ remoteId: 'x', replyId: 'at://did:plc:pop/app.bsky.feed.post/r8' }, channel, credentials, fetchImpl);
  assert.deepEqual(calls.filter((call) => call.name === 'com.atproto.repo.deleteRecord').map((call) => call.body.rkey), ['r9', 'r8']);
  const refuse = (status: number, error: string) => (async () => Response.json({ error, message: 'no' }, { status })) as unknown as typeof fetch;
  const kind = async (status: number, error: string): Promise<string | undefined> => {
    try {
      await bluesky.remove!('at://x/y/z', channel, credentials, refuse(status, error));
    } catch (err) {
      return err instanceof ProviderError ? err.code : 'other';
    }
  };
  assert.deepEqual([await kind(401, 'AuthenticationRequired'), await kind(429, 'RateLimitExceeded'), await kind(502, 'Upstream'), await kind(400, 'InvalidRequest')], ['auth', 'rate', 'transient', 'invalid']);
});

test('connecting checks the app password, keeps the account id and the username Bluesky gives, and saves the picture', async () => {
  const root = mkdtempSync(join(tmpdir(), 'bluesky-'));
  mkdirSync(join(root, 'channels'), { recursive: true });
  writeFileSync(join(root, 'channels', 'channels.yml'), 'pop-bluesky:\n  platform: bluesky\n');
  const tokens = join(root, 'tokens.json');
  const picture = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#1185fe' } }).jpeg().toBuffer();
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    if (String(url).includes('createSession')) {
      const given = JSON.parse(String(init?.body));
      return given.password === 'good' ? Response.json({ accessJwt: 'jwt', did: 'did:plc:pop', username: 'pop.bsky.social' }) : Response.json({ error: 'AuthenticationRequired', message: 'Invalid identifier or password' }, { status: 401 });
    }
    if (String(url).includes('getProfile')) return Response.json({ avatar: 'https://cdn.bsky.app/img/avatar/x.jpg' });
    if (String(url).startsWith('https://cdn.bsky.app/')) return new Response(new Uint8Array(picture), { headers: { 'content-type': 'image/jpeg' } });
    return Response.json({});
  }) as unknown as typeof fetch;
  await assert.rejects(connectBluesky({ root, name: 'pop-bluesky', username: '@Pop.Bsky.Social', password: 'bad', tokens, fetchImpl }), /Invalid identifier or password/);
  const done = await connectBluesky({ root, name: 'pop-bluesky', username: '@Pop.Bsky.Social', password: 'good', tokens, fetchImpl });
  assert.equal(done.username, 'pop.bsky.social');
  assert.match(done.avatar, /avatar saved/);
  assert.deepEqual((await readTokens(tokens))['pop-bluesky'], { accessToken: 'good', accountId: 'did:plc:pop' });
  assert.match(readFileSync(join(root, 'channels', 'channels.yml'), 'utf8'), /username: pop\.bsky\.social/);
});

test('statistics keep the followers of the day and the numbers of each post, without the reposts of others', async () => {
  const root = mkdtempSync(join(tmpdir(), 'bluesky-'));
  const entry = (rkey: string, extra: Record<string, unknown> = {}) => ({ post: { uri: `at://did:plc:pop/app.bsky.feed.post/${rkey}`, author: { handle: 'pop.bsky.social' }, record: { text: `Post ${rkey}\nsecond line`, createdAt: '2026-11-20T10:00:00Z' }, likeCount: 3, replyCount: 1, repostCount: 2, quoteCount: 0 }, ...extra });
  const fetchImpl = (async (url: string) => {
    if (String(url).includes('getProfile')) return Response.json({ followersCount: 812 });
    return Response.json({ feed: [entry('a'), entry('b', { reason: { $type: 'repost' } })] });
  }) as unknown as typeof fetch;
  await collectBluesky(root, 'pop-bluesky', credentials, fetchImpl, new Date('2026-12-02T12:00:00Z'));
  assert.deepEqual(readStats(root, 'pop-bluesky', 'days'), [{ date: '2026-12-02', followers: '812' }]);
  assert.deepEqual(readStats(root, 'pop-bluesky', 'posts').map((row) => [row.url, row.text, row.likes, row.replies, row.reposts]), [['https://bsky.app/profile/pop.bsky.social/post/a', 'Post a', '3', '1', '2']]);
});

test('the preview counts graphemes against 300, turns an entity into its username and takes replies', () => {
  const entities = new Map([['joop', { name: 'Joop', slug: 'joop', bluesky: 'joop.bsky.social' }], ['pop', { name: 'Pop', slug: 'pop' }]]);
  const shown = preview('Hi [[Joop]] and [[Pop]] 🇳🇱\n---\nlater', 'bluesky', entities);
  assert.equal(shown.limit, 300);
  assert.equal(shown.segments.map((part) => part.text).join(''), 'Hi @joop.bsky.social and Pop 🇳🇱');
  assert.equal(shown.length, 30);
  assert.match(shown.notes.join(), /Pop has no Bluesky ID/);
  assert.equal(shown.replies?.length, 1);
  assert.match(preview('x'.repeat(305), 'bluesky', new Map()).notes.join(), /5 characters over the Bluesky limit of 300/);
});

test('a link and pictures cannot be combined on Bluesky, Facebook or Threads', async () => {
  const { facebook } = await import('./facebook.ts');
  const { threads } = await import('./threads.ts');
  const both = post({ link: 'https://example.com/a', images: ['a.jpg'] });
  const page: Channel = { platform: 'facebook', page: '1', username: 'x' };
  const holds = (issues: string[]) => issues.some((issue) => issue.includes('a link and pictures cannot be combined'));
  assert.ok(holds(bluesky.validate(both, channel)));
  assert.ok(holds(facebook.validate(both, page)));
  assert.ok(holds(threads.validate(both, { platform: 'threads', username: 'x' })));
  assert.ok(!holds(bluesky.validate(post({ link: 'https://example.com/a' }), channel)));
});
