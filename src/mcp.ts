import { PlanBlocked, addVariant, createPost, deletePost, deleteVariant, loadCampaign, postFolders, saveVariant, slugify, VARIANT_TYPES } from './campaign.ts';
import type { Campaign } from './campaign.ts';
import { channelInfos, loadChannels } from './channels.ts';
import type { ContentStore } from './content-store.ts';
import { readFields, statusOfRaw, withBody, withDate, withManual, withStatus } from './frontmatter.ts';
import { tidyName } from './media.ts';
import { allMedia } from './parts.ts';
import { readPosts } from './posts.ts';
import type { StateStore } from './state.ts';
import { statusOf } from './calendar.ts';
import { clock, ymd } from './time.ts';
import { FEED_ONLY } from './types.ts';

export class McpProblem extends Error {}

export interface RequestLog {
  get(id: string): Promise<string | undefined>;
  set(id: string, folder: string): Promise<void>;
}

export interface McpContext {
  root: string;
  store: ContentStore;
  states: StateStore;
  user: string;
  requests: RequestLog;
  now?: Date;
  schedule?: boolean;
  connection?: (channel: string) => Promise<string | null>;
}

type Variant = Campaign['variants'][number];

const MAX_FILES = 10;
const MAX_BYTES = 25 * 1024 * 1024;
const MAX_CHANNELS = 8;
const MAX_LISTED = 200;

const problem = (message: string): never => {
  throw new McpProblem(message);
};

const guard = async <T>(work: () => Promise<T> | T): Promise<T> => {
  try {
    return await work();
  } catch (err) {
    if (err instanceof McpProblem) throw err;
    throw new McpProblem(err instanceof Error ? err.message : String(err));
  }
};

export function listChannels(ctx: McpContext): { channel: string; platform: string; label: string; type: string | null; username?: string }[] {
  return channelInfos(loadChannels(ctx.root))
    .filter((info) => !FEED_ONLY.includes(info.platform))
    .flatMap((info) =>
      [null, ...(VARIANT_TYPES[info.platform] ?? [])].map((type) => ({
        channel: type ? `${info.name}-${type}` : info.name,
        platform: info.platform,
        label: info.label,
        type,
        ...(info.username !== undefined && { username: info.username })
      }))
    );
}

const whenOf = (value: string | undefined): string | undefined => {
  if (value === undefined) return undefined;
  const parts = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  const [year, month, day, hour, minute] = (parts?.slice(1) ?? []).map(Number);
  const real = parts && new Date(Date.UTC(year!, month! - 1, day!, hour!, minute!));
  if (!real || real.getUTCMonth() !== month! - 1 || real.getUTCDate() !== day! || hour! > 23 || minute! > 59) problem('date must be a date and time like 2026-12-11T09:00, in the installation time zone');
  return value;
};

const dayOf = (value: string | undefined, name: string): string | undefined => {
  if (value === undefined) return undefined;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) problem(`${name} must be a date like 2026-12-24`);
  return value;
};

interface Listed {
  path: string;
  channel: string;
  type: string | null;
  date: string;
  status: string;
  title: string | null;
  text: string;
}

export async function listPosts(ctx: McpContext, input: { from?: string | undefined; to?: string | undefined }): Promise<{ posts: Listed[]; unreadable: string[] }> {
  const from = dayOf(input.from, 'from');
  const to = dayOf(input.to, 'to');
  const now = ctx.now ?? new Date();
  const found: Listed[] = [];
  const read = readPosts(ctx.root, loadChannels(ctx.root));
  for (const post of read.posts) {
    const day = ymd(post.date);
    if ((from && day < from) || (to && day > to)) continue;
    found.push({
      path: post.id,
      channel: post.channel,
      type: post.type,
      date: `${day}T${clock(post.date)}`,
      status: statusOf(post, await ctx.states.get(post.id), now),
      title: post.title ?? null,
      text: post.text.slice(0, 160)
    });
  }
  return { posts: found.sort((a, b) => a.date.localeCompare(b.date)).slice(0, MAX_LISTED), unreadable: read.errors };
}

async function describe(ctx: McpContext, folder: string, variant: Variant) {
  const id = `${folder}/${variant.base}.md`;
  const state = await ctx.states.get(id);
  const missing: string[] = [];
  for (const name of variant.fields.ok ? allMedia(variant.fields.images, variant.fields.body) : []) if (!(await ctx.store.readFile(`posts/${folder}/${name}`))) missing.push(`the picture ${name} is not in the post folder; upload it as media`);
  return {
    path: id,
    channel: variant.channel,
    type: variant.type,
    platform: variant.platform,
    status: state ? state.status : statusOfRaw(variant.raw),
    revision: variant.revision,
    file: variant.raw,
    problems: [...(variant.error ? [variant.error] : []), ...variant.issues, ...missing]
  };
}

const folderOf = (path: string): { folder: string; base: string | undefined } => {
  const parts = path.replace(/\.md$/, '').split('/').filter((part) => part !== '');
  if (parts.length < 1 || parts.length > 2 || parts.some((part) => part.startsWith('.') || part.includes('..'))) problem('path must be a post folder, or folder/channel');
  return { folder: parts[0]!, base: parts[1] };
};

const campaignOf = (ctx: McpContext, folder: string): Campaign => loadCampaign(ctx.root, folder) ?? problem('post not found');

export async function getPost(ctx: McpContext, input: { path: string }) {
  const { folder, base } = folderOf(input.path);
  const campaign = campaignOf(ctx, folder);
  const variants = campaign.variants.filter((variant) => base === undefined || variant.base === base);
  if (variants.length === 0) problem('post not found');
  return { folder, variants: await Promise.all(variants.map((variant) => describe(ctx, folder, variant))) };
}

async function change(ctx: McpContext, folder: string, base: string, edit: { body?: string | undefined; date?: string | undefined; manual?: boolean | undefined }) {
  const current = campaignOf(ctx, folder).variants.find((variant) => variant.base === base) ?? problem('post not found');
  let raw = current.raw;
  if (edit.body !== undefined) raw = withBody(raw, edit.body);
  if (edit.date !== undefined) raw = withDate(raw, edit.date);
  if (edit.manual) raw = withManual(raw, true);
  await saveVariant(ctx.root, ctx.store, folder, base, { raw, revision: current.revision, by: ctx.user }, ctx.now);
}

export type Media = { filename: string; content_base64: string }[];

function decodeMedia(media: Media | undefined): { name: string; bytes: Uint8Array }[] {
  const list = media ?? [];
  if (list.length > MAX_FILES) problem(`at most ${MAX_FILES} media files`);
  const images = list.map((file) => ({ name: tidyName(file.filename), bytes: new Uint8Array(Buffer.from(file.content_base64, 'base64')) }));
  if (images.some((image) => image.bytes.length === 0)) problem('a media file is empty or not base64');
  if (images.reduce((sum, image) => sum + image.bytes.length, 0) > MAX_BYTES) problem('media are over 25 MB together');
  if (new Set(images.map((image) => image.name)).size !== images.length) problem('two media files end up with the same name');
  return images;
}

async function saveMedia(ctx: McpContext, folder: string, images: { name: string; bytes: Uint8Array }[], replace = false): Promise<void> {
  if (!replace) for (const image of images) if (await ctx.store.readFile(`posts/${folder}/${image.name}`)) problem(`${image.name} is already in this post; use another file name`);
  for (const image of images) await ctx.store.writeFile(`posts/${folder}/${image.name}`, image.bytes);
}

const words = (text: string): Set<string> => new Set(text.split('-').filter((word) => word.length > 1));

function similarFolders(ctx: McpContext, title: string): string[] {
  const mine = words(slugify(title));
  if (mine.size === 0) return [];
  return postFolders(ctx.root).filter((folder) => {
    const theirs = words(folder.replace(/^\d{4}-\d{2}-\d{2}-/, '').replace(/-\d+$/, ''));
    const shared = [...mine].filter((word) => theirs.has(word)).length;
    return shared > 0 && shared / Math.min(mine.size, theirs.size) >= 0.75;
  });
}

export interface DraftChannel {
  channel: string;
  body: string;
  manual?: true | undefined;
}

export async function createDraft(
  ctx: McpContext,
  input: { title: string; channels: DraftChannel[]; date?: string | undefined; media?: Media | undefined; client_request_id?: string | undefined }
) {
  return guard(async () => {
    if (input.client_request_id) {
      const folder = await ctx.requests.get(input.client_request_id);
      if (folder && loadCampaign(ctx.root, folder)) return getPost(ctx, { path: folder });
    }
    if (input.channels.length === 0 || input.channels.length > MAX_CHANNELS) problem(`give between 1 and ${MAX_CHANNELS} channels`);
    const names = input.channels.map((entry) => entry.channel);
    if (new Set(names).size !== names.length) problem('a channel can appear only once');
    const images = decodeMedia(input.media);
    const date = whenOf(input.date);
    const similar = similarFolders(ctx, input.title);
    const made = await createPost(ctx.root, ctx.store, { title: input.title, channels: names, by: ctx.user }, ctx.now);
    await saveMedia(ctx, made.folder, images);
    for (const entry of input.channels) await change(ctx, made.folder, entry.channel, { body: entry.body, date, manual: entry.manual });
    if (input.client_request_id) await ctx.requests.set(input.client_request_id, made.folder);
    const result = await getPost(ctx, { path: made.folder });
    if (similar.length === 0) return result;
    const warning = `a post with a similar title exists: ${similar.join(', ')}; for the same story use add_variant on that folder instead`;
    return { ...result, variants: result.variants.map((variant) => ({ ...variant, problems: [...variant.problems, warning] })) };
  });
}

export async function updateDraft(ctx: McpContext, input: { path: string; body?: string | undefined; date?: string | undefined; media?: Media | undefined; revision?: string | undefined; manual?: true | undefined }) {
  return guard(async () => {
    if (input.body === undefined && input.date === undefined && !input.manual && !input.media) problem('give a body, a date, media or a mix');
    const images = decodeMedia(input.media);
    const date = whenOf(input.date);
    const { folder, base } = folderOf(input.path);
    if (!base) problem('path must be folder/channel');
    const current = campaignOf(ctx, folder).variants.find((variant) => variant.base === base) ?? problem('post not found');
    if ((await ctx.states.get(`${folder}/${base}.md`)) || statusOfRaw(current.raw) !== 'draft') problem('only a draft that was never planned can be changed');
    if (input.revision && input.revision !== current.revision) problem('the post changed since you read it; read it again');
    await saveMedia(ctx, folder, images, true);
    await change(ctx, folder, base!, { body: input.body, date, manual: input.manual });
    return getPost(ctx, { path: `${folder}/${base}` });
  });
}

export async function addVariantTo(ctx: McpContext, input: { path: string; channel: string; body: string; media?: Media | undefined; manual?: true | undefined }) {
  return guard(async () => {
    const images = decodeMedia(input.media);
    const { folder, base } = folderOf(input.path);
    if (base) problem('path must be the post folder');
    const campaign = campaignOf(ctx, folder);
    const created = await addVariant(ctx.root, ctx.store, folder, campaign.variants[0]!.base, input.channel, ctx.user);
    await saveMedia(ctx, folder, images);
    await change(ctx, folder, created, { body: input.body, manual: input.manual });
    return getPost(ctx, { path: `${folder}/${created}` });
  });
}


export async function deleteDraft(ctx: McpContext, input: { path: string; revision?: string | undefined }) {
  return guard(async () => {
    const { folder, base } = folderOf(input.path);
    const campaign = campaignOf(ctx, folder);
    const targets = campaign.variants.filter((variant) => base === undefined || variant.base === base);
    if (targets.length === 0) problem('post not found');
    for (const variant of targets) if ((await ctx.states.get(`${folder}/${variant.base}.md`)) || statusOfRaw(variant.raw) !== 'draft') problem('only drafts that were never planned can be deleted');
    if (input.revision && base && input.revision !== targets[0]!.revision) problem('the post changed since you read it; read it again');
    try {
      if (base) await deleteVariant(ctx.root, ctx.store, ctx.states, folder, base);
      else await deletePost(ctx.root, ctx.store, ctx.states, folder);
    } catch (err) {
      problem(err instanceof Error && err.message.includes('at least one variant') ? 'this is the last file of the post; delete the whole post folder instead' : 'the post could not be deleted');
    }
    return { deleted: input.path };
  });
}

export async function schedulePost(ctx: McpContext, input: { path: string; date?: string | undefined; revision?: string | undefined }) {
  return guard(async () => {
    if (!ctx.schedule) problem('this token cannot plan posts');
    const date = whenOf(input.date);
    const { folder, base } = folderOf(input.path);
    if (!base) problem('path must be folder/channel');
    const current = campaignOf(ctx, folder).variants.find((variant) => variant.base === base) ?? problem('post not found');
    if ((await ctx.states.get(`${folder}/${base}.md`)) || statusOfRaw(current.raw) !== 'draft') problem('only a draft that was never planned can be planned');
    if (input.revision && input.revision !== current.revision) problem('the post changed since you read it; read it again');
    const fields = readFields(current.raw);
    if (!date && !(fields.ok && fields.date)) problem('give a date; the draft has none');
    const raw = withStatus(date ? withDate(current.raw, date) : current.raw, 'planned');
    try {
      await saveVariant(ctx.root, ctx.store, folder, base!, { raw, revision: current.revision, by: ctx.user }, ctx.now, ctx.connection);
    } catch (err) {
      if (err instanceof PlanBlocked) problem(`not planned: ${err.problems.join('; ')}`);
      throw err;
    }
    return getPost(ctx, { path: `${folder}/${base}` });
  });
}

export async function unschedulePost(ctx: McpContext, input: { path: string; revision?: string | undefined }) {
  return guard(async () => {
    if (!ctx.schedule) problem('this token cannot plan posts');
    const { folder, base } = folderOf(input.path);
    if (!base) problem('path must be folder/channel');
    const current = campaignOf(ctx, folder).variants.find((variant) => variant.base === base) ?? problem('post not found');
    if ((await ctx.states.get(`${folder}/${base}.md`)) || statusOfRaw(current.raw) !== 'planned') problem('only a planned post that has not been posted can go back to a draft');
    if (input.revision && input.revision !== current.revision) problem('the post changed since you read it; read it again');
    await saveVariant(ctx.root, ctx.store, folder, base!, { raw: withStatus(current.raw, 'draft'), revision: current.revision, by: ctx.user }, ctx.now);
    return getPost(ctx, { path: `${folder}/${base}` });
  });
}
