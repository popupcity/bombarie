import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { loadCampaign } from './campaign.ts';
import { fileContentStore } from './content-store.ts';
import { withStatus } from './frontmatter.ts';
import { McpProblem, addVariantTo, createDraft, deleteDraft, getPost, listChannels, listPosts, schedulePost, unschedulePost, updateDraft } from './mcp.ts';
import type { McpContext } from './mcp.ts';
import { addToken, findToken, limited, parseTokens, removeToken, setSchedule } from './mcp-tokens.ts';
import { fileStore } from './state.ts';

function context(): McpContext {
  const root = mkdtempSync(join(tmpdir(), 'mcp-'));
  mkdirSync(join(root, 'posts'), { recursive: true });
  mkdirSync(join(root, 'entities'), { recursive: true });
  mkdirSync(join(root, 'channels'), { recursive: true });
  writeFileSync(join(root, 'channels', 'channels.yml'), 'pop-linkedin:\n  platform: linkedin\n  kind: person\n  urn: urn:li:person:abc\nsecond-linkedin:\n  platform: linkedin\n  kind: person\n  urn: urn:li:person:def\npop-instagram:\n  platform: instagram\n  username: pop\npop-threads:\n  platform: threads\nfeed-substack:\n  platform: website\n');
  const seen = new Map<string, string>();
  return { root, store: fileContentStore(root), states: fileStore(root), user: 'jeroen', requests: { get: async (id) => seen.get(id), set: async (id, folder) => void seen.set(id, folder) }, now: new Date('2026-12-10T09:00:00') };
}

test('channels list the names a draft accepts, with typed variants and without feed-only channels', () => {
  const names = listChannels(context()).map((entry) => entry.channel);
  assert.deepEqual(names, ['pop-instagram', 'pop-instagram-story', 'pop-linkedin', 'pop-threads', 'second-linkedin']);
});

test('a draft is created per channel with its own body, as a draft, by the token user', async () => {
  const ctx = context();
  const made = await createDraft(ctx, { title: 'Expo opens', channels: [{ channel: 'pop-linkedin', body: 'Long text' }, { channel: 'pop-instagram', body: 'Short' }] });
  assert.equal(made.variants.length, 2);
  const linkedin = made.variants.find((variant) => variant.channel === 'pop-linkedin')!;
  assert.match(linkedin.file, /Long text/);
  assert.match(linkedin.file, /by: jeroen/);
  assert.equal(linkedin.status, 'draft');
  assert.doesNotMatch(linkedin.file, /status: planned/);
});

test('the same request id returns the existing post and no second folder', async () => {
  const ctx = context();
  const first = await createDraft(ctx, { title: 'Once', channels: [{ channel: 'pop-linkedin', body: 'a' }], client_request_id: 'r1' });
  const again = await createDraft(ctx, { title: 'Once', channels: [{ channel: 'pop-linkedin', body: 'a' }], client_request_id: 'r1' });
  assert.equal(again.folder, first.folder);
  assert.equal((await listPosts(ctx, {})).posts.length, 1);
});

test('media are stored in the post folder under a tidy name and nothing escapes it', async () => {
  const ctx = context();
  const made = await createDraft(ctx, { title: 'Pic', channels: [{ channel: 'pop-linkedin', body: 'x' }], media: [{ filename: '../../Evil Name.JPG', content_base64: Buffer.from('jpegbytes').toString('base64') }] });
  assert.ok(existsSync(join(ctx.root, 'posts', made.folder, 'evil-name.jpg')));
  assert.equal(readFileSync(join(ctx.root, 'posts', made.folder, 'evil-name.jpg'), 'utf8'), 'jpegbytes');
});

test('bad input is a plain problem, not a silent fix', async () => {
  const ctx = context();
  await assert.rejects(createDraft(ctx, { title: 'x', channels: [{ channel: 'nope', body: 'x' }] }), McpProblem);
  await assert.rejects(createDraft(ctx, { title: 'x', channels: [] }), McpProblem);
  await assert.rejects(createDraft(ctx, { title: 'x', channels: [{ channel: 'pop-linkedin', body: 'x' }], date: 'tomorrow' }), /date/);
  await assert.rejects(createDraft(ctx, { title: 'x', channels: [{ channel: 'pop-linkedin', body: 'x' }], media: [{ filename: 'a.jpg', content_base64: '' }] }), /empty/);
});

test('a draft can be updated, a changed post cannot be overwritten blindly, a planned one is refused', async () => {
  const ctx = context();
  const made = await createDraft(ctx, { title: 'Edit', channels: [{ channel: 'pop-linkedin', body: 'one' }] });
  const path = made.variants[0]!.path.replace(/\.md$/, '');
  const stale = made.variants[0]!.revision;
  const next = await updateDraft(ctx, { path, body: 'two', revision: stale });
  assert.match(next.variants[0]!.file, /two/);
  await assert.rejects(updateDraft(ctx, { path, body: 'three', revision: stale }), /changed since/);
  const file = join(ctx.root, 'posts', made.folder, 'pop-linkedin.md');
  writeFileSync(file, readFileSync(file, 'utf8').replace('---\n', '---\nstatus: planned\n'));
  await assert.rejects(updateDraft(ctx, { path, body: 'four' }), /only a draft/);
});

test('an added variant gets its own body and no replies from another variant', async () => {
  const ctx = context();
  const made = await createDraft(ctx, { title: 'Thread', channels: [{ channel: 'pop-linkedin', body: 'Post\n\n---\n\nReply text' }] });
  const added = await addVariantTo(ctx, { path: made.folder, channel: 'pop-instagram', body: 'Insta text' });
  assert.match(added.variants[0]!.file, /Insta text/);
  assert.doesNotMatch(added.variants[0]!.file, /Reply text/);
  assert.equal((await getPost(ctx, { path: made.folder })).variants.length, 2);
  await assert.rejects(addVariantTo(ctx, { path: made.folder, channel: 'pop-instagram', body: 'again' }), /already/);
});

test('a path cannot leave the posts folder', async () => {
  const ctx = context();
  await assert.rejects(getPost(ctx, { path: '../secrets' }), McpProblem);
  await assert.rejects(getPost(ctx, { path: 'a/b/c' }), McpProblem);
});

test('tokens are stored hashed, found by their bearer value, and can be revoked', () => {
  const now = new Date('2026-12-10T09:00:00Z');
  const { list, token } = addToken([], 'Claude', 'jeroen', now);
  assert.doesNotMatch(JSON.stringify(list), new RegExp(token));
  assert.equal(findToken(list, `Bearer ${token}`)?.user, 'jeroen');
  assert.equal(findToken(list, `Bearer ${token}x`), null);
  assert.equal(findToken(list, null), null);
  assert.throws(() => addToken(list, 'Claude', 'jeroen', now), /already/);
  assert.deepEqual(removeToken(list, list[0]!.id), []);
  assert.deepEqual(parseTokens(JSON.stringify(list)), list);
  assert.deepEqual(parseTokens('nonsense'), []);
});

test('the rate limit lets sixty calls through a minute and then says no', () => {
  const hits = new Map<string, number[]>();
  for (let call = 0; call < 60; call++) assert.equal(limited(hits, 't', 1000 + call), false);
  assert.equal(limited(hits, 't', 2000), true);
  assert.equal(limited(hits, 't', 62_000), false);
});

test('a post that cannot be read is reported next to the list instead of vanishing', async () => {
  const ctx = context();
  await createDraft(ctx, { title: 'Mention', channels: [{ channel: 'pop-linkedin', body: 'Hi [[Nobody]]' }, { channel: 'pop-instagram', body: 'Hi' }] });
  const listed = await listPosts(ctx, {});
  assert.equal(listed.posts.length, 1);
  assert.match(listed.unreadable.join(), /Nobody/);
});

test('a draft gets a date and time, and only a real one', async () => {
  const ctx = context();
  const made = await createDraft(ctx, { title: 'Timed', channels: [{ channel: 'pop-linkedin', body: 'x' }, { channel: 'pop-instagram', body: 'y' }], date: '2026-12-11T09:00' });
  for (const variant of made.variants) {
    assert.match(variant.file, /date: 2026-12-11T09:00/);
    assert.equal(variant.status, 'draft');
  }
  for (const date of ['2026-12-11', '2026-12-11T25:00', '2026-02-30T09:00', '2026-12-11T09:60', 'tomorrow'])
    await assert.rejects(createDraft(ctx, { title: 'Bad', channels: [{ channel: 'pop-linkedin', body: 'x' }], date }), /date and time/);
});

test('update_draft changes the date alone, or the body alone, and still never plans', async () => {
  const ctx = context();
  const made = await createDraft(ctx, { title: 'Move', channels: [{ channel: 'pop-linkedin', body: 'Keep this' }], date: '2026-12-11T09:00' });
  const path = made.variants[0]!.path.replace(/\.md$/, '');
  const moved = await updateDraft(ctx, { path, date: '2026-12-12T14:30' });
  assert.match(moved.variants[0]!.file, /date: 2026-12-12T14:30/);
  assert.match(moved.variants[0]!.file, /Keep this/);
  assert.equal(moved.variants[0]!.status, 'draft');
  const reworded = await updateDraft(ctx, { path, body: 'New words' });
  assert.match(reworded.variants[0]!.file, /date: 2026-12-12T14:30/);
  assert.match(reworded.variants[0]!.file, /New words/);
  await assert.rejects(updateDraft(ctx, { path }), /body, a date/);
  await assert.rejects(updateDraft(ctx, { path, date: '2026-12-12' }), /date and time/);
});

test('a reply can name its author and a delay', async () => {
  const ctx = context();
  const made = await createDraft(ctx, { title: 'Thread', channels: [{ channel: 'pop-linkedin', body: 'Post\n\n--- second-linkedin +1h\n\nReply text' }] });
  assert.deepEqual(made.variants[0]!.problems, []);
  const post = loadCampaign(ctx.root, made.folder)!.variants[0]!.post!;
  assert.deepEqual(post.replies, ['Reply text']);
  assert.deepEqual(post.replyBy, ['second-linkedin']);
  assert.deepEqual(post.replyAfter, [60]);
});

const JPEG = Buffer.from('jpegbytes').toString('base64');

test('media go where the body puts them: a picture of the post and a picture of a reply stay apart', async () => {
  const ctx = context();
  const made = await createDraft(ctx, {
    title: 'Pictures',
    channels: [{ channel: 'pop-threads', body: 'Post\n\n![](a.jpg)\n\n---\n\nReply\n\n![](b.jpg)\n\n[link](https://example.com/x)' }],
    media: [{ filename: 'a.jpg', content_base64: JPEG }, { filename: 'b.jpg', content_base64: JPEG }]
  });
  assert.deepEqual(made.variants[0]!.problems, []);
  const post = loadCampaign(ctx.root, made.folder)!.variants[0]!.post!;
  assert.deepEqual(post.images, ['a.jpg']);
  assert.deepEqual(post.replyImages, [['b.jpg']]);
  assert.deepEqual(post.replyLinks, ['https://example.com/x']);
});

test('the platform rules still speak: a LinkedIn reply with a picture comes back as a problem', async () => {
  const ctx = context();
  const made = await createDraft(ctx, { title: 'No', channels: [{ channel: 'pop-linkedin', body: 'Post\n\n---\n\nReply\n\n![](r.jpg)' }], media: [{ filename: 'r.jpg', content_base64: JPEG }] });
  assert.match(made.variants[0]!.problems.join(), /LinkedIn allows none in a comment/);
});

test('a picture the body names but nobody uploaded is a problem, and update_draft can upload it', async () => {
  const ctx = context();
  const made = await createDraft(ctx, { title: 'Late', channels: [{ channel: 'pop-linkedin', body: 'Post\n\n![](later.jpg)' }] });
  assert.match(made.variants[0]!.problems.join(), /later\.jpg is not in the post folder/);
  const path = made.variants[0]!.path.replace(/\.md$/, '');
  const fixed = await updateDraft(ctx, { path, media: [{ filename: 'later.jpg', content_base64: JPEG }] });
  assert.deepEqual(fixed.variants[0]!.problems, []);
});

test('update_draft replaces a file of the same name; add_variant still refuses one', async () => {
  const ctx = context();
  const made = await createDraft(ctx, { title: 'Swap', channels: [{ channel: 'pop-linkedin', body: 'a\n\n![](s.jpg)' }], media: [{ filename: 's.jpg', content_base64: Buffer.from('old').toString('base64') }] });
  await updateDraft(ctx, { path: `${made.folder}/pop-linkedin`, media: [{ filename: 's.jpg', content_base64: Buffer.from('new').toString('base64') }] });
  assert.equal(readFileSync(join(ctx.root, 'posts', made.folder, 's.jpg'), 'utf8'), 'new');
  await assert.rejects(addVariantTo(ctx, { path: made.folder, channel: 'pop-threads', body: 'b', media: [{ filename: 's.jpg', content_base64: JPEG }] }), /already in this post/);
});

test('a second draft with a similar title warns and names the existing folder; a different one does not', async () => {
  const ctx = context();
  const first = await createDraft(ctx, { title: 'Expo opens in Paris', channels: [{ channel: 'pop-linkedin', body: 'a' }] });
  const second = await createDraft(ctx, { title: 'Expo opens', channels: [{ channel: 'pop-threads', body: 'b' }] });
  assert.match(second.variants[0]!.problems.join(), new RegExp(`similar title exists: ${first.folder}.*add_variant`));
  const other = await createDraft(ctx, { title: 'Something else entirely', channels: [{ channel: 'pop-threads', body: 'c' }] });
  assert.deepEqual(other.variants[0]!.problems, []);
});

test('a draft file or a whole draft folder can be deleted; the last file needs the folder', async () => {
  const ctx = context();
  const made = await createDraft(ctx, { title: 'Gone', channels: [{ channel: 'pop-linkedin', body: 'a' }, { channel: 'pop-threads', body: 'b' }] });
  await deleteDraft(ctx, { path: `${made.folder}/pop-threads` });
  assert.equal((await getPost(ctx, { path: made.folder })).variants.length, 1);
  await assert.rejects(deleteDraft(ctx, { path: `${made.folder}/pop-linkedin` }), /whole post folder/);
  await deleteDraft(ctx, { path: made.folder });
  assert.equal((await listPosts(ctx, {})).posts.length, 0);
});

test('planned posts, posts with a state and changed revisions are not deleted', async () => {
  const ctx = context();
  const planned = await createDraft(ctx, { title: 'Planned one', channels: [{ channel: 'pop-linkedin', body: 'a' }] });
  const file = join(ctx.root, 'posts', planned.folder, 'pop-linkedin.md');
  writeFileSync(file, withStatus(readFileSync(file, 'utf8'), 'planned'));
  await assert.rejects(deleteDraft(ctx, { path: planned.folder }), /only drafts/);
  const draft = await createDraft(ctx, { title: 'Unrelated draft', channels: [{ channel: 'pop-linkedin', body: 'a' }] });
  await assert.rejects(deleteDraft(ctx, { path: `${draft.folder}/pop-linkedin`, revision: 'stale' }), /changed since/);
  await assert.rejects(deleteDraft(ctx, { path: 'nope' }), /not found/);
});

test('add_variant takes media too', async () => {
  const ctx = context();
  const made = await createDraft(ctx, { title: 'More', channels: [{ channel: 'pop-linkedin', body: 'a' }] });
  const added = await addVariantTo(ctx, { path: made.folder, channel: 'pop-threads', body: 'b\n\n![](t.jpg)', media: [{ filename: 't.jpg', content_base64: JPEG }] });
  assert.deepEqual(added.variants[0]!.problems, []);
  assert.ok(existsSync(join(ctx.root, 'posts', made.folder, 't.jpg')));
});

const planner = (ctx: McpContext): McpContext => ({ ...ctx, schedule: true });

test('without the schedule scope nothing can be planned or unplanned', async () => {
  const ctx = context();
  const made = await createDraft(ctx, { title: 'Held', channels: [{ channel: 'pop-linkedin', body: 'a' }], date: '2026-12-20T09:00' });
  await assert.rejects(schedulePost(ctx, { path: `${made.folder}/pop-linkedin` }), /cannot plan/);
  await assert.rejects(unschedulePost(ctx, { path: `${made.folder}/pop-linkedin` }), /cannot plan/);
});

test('a draft with a date is planned, then goes back to a draft', async () => {
  const ctx = planner(context());
  const made = await createDraft(ctx, { title: 'Go', channels: [{ channel: 'pop-linkedin', body: 'a' }], date: '2026-12-20T09:00' });
  const path = `${made.folder}/pop-linkedin`;
  const planned = await schedulePost(ctx, { path });
  assert.equal(planned.variants[0]!.status, 'planned');
  await assert.rejects(updateDraft(ctx, { path, body: 'b' }), /never planned/);
  const back = await unschedulePost(ctx, { path });
  assert.equal(back.variants[0]!.status, 'draft');
});

test('planning sets the date it is given', async () => {
  const ctx = planner(context());
  const made = await createDraft(ctx, { title: 'Dated', channels: [{ channel: 'pop-linkedin', body: 'a' }] });
  const path = `${made.folder}/pop-linkedin`;
  const planned = await schedulePost(ctx, { path, date: '2026-12-21T10:30' });
  assert.match(planned.variants[0]!.file, /2026-12-21T10:30/);
});

test('planning has the same checks as the UI: a past date, an empty text and a changed revision are refused', async () => {
  const ctx = planner(context());
  const old = await createDraft(ctx, { title: 'Old', channels: [{ channel: 'pop-linkedin', body: 'a' }], date: '2026-12-01T09:00' });
  await assert.rejects(schedulePost(ctx, { path: `${old.folder}/pop-linkedin` }), /future/);
  const empty = await createDraft(ctx, { title: 'Empty', channels: [{ channel: 'pop-linkedin', body: '' }], date: '2026-12-20T09:00' });
  await assert.rejects(schedulePost(ctx, { path: `${empty.folder}/pop-linkedin` }), /not planned/);
  const fresh = await createDraft(ctx, { title: 'Fresh', channels: [{ channel: 'pop-linkedin', body: 'a' }], date: '2026-12-20T09:00' });
  await assert.rejects(schedulePost(ctx, { path: `${fresh.folder}/pop-linkedin`, revision: 'stale' }), /changed since/);
});

test('an unconnected channel makes a planned post a reminder, never an automatic one', async () => {
  const ctx = { ...planner(context()), connection: async () => 'The channel is not connected.' };
  const made = await createDraft(ctx, { title: 'Loose', channels: [{ channel: 'pop-linkedin', body: 'a' }], date: '2026-12-20T09:00' });
  const planned = await schedulePost(ctx, { path: `${made.folder}/pop-linkedin` });
  assert.match(planned.variants[0]!.file, /manual: true/);
});

test('a planned post with a state cannot be unplanned or planned again', async () => {
  const ctx = planner(context());
  const made = await createDraft(ctx, { title: 'Sent', channels: [{ channel: 'pop-linkedin', body: 'a' }], date: '2026-12-20T09:00' });
  const path = `${made.folder}/pop-linkedin`;
  await schedulePost(ctx, { path });
  await ctx.states.create(`${made.folder}/pop-linkedin.md`, { status: 'posted', at: '2026-12-20T09:00:00Z' } as never);
  await assert.rejects(unschedulePost(ctx, { path }), /not been posted/);
  await assert.rejects(schedulePost(ctx, { path }), /never planned/);
});

test('the schedule grant is a flag on one token and can be taken away', () => {
  const { list } = addToken([], 'agent', 'jeroen', new Date('2026-12-12T09:00:00Z'));
  const id = list[0]!.id;
  assert.equal(list[0]!.schedule, undefined);
  assert.equal(setSchedule(list, id, true)[0]!.schedule, true);
  assert.equal(setSchedule(setSchedule(list, id, true), id, false)[0]!.schedule, undefined);
});
