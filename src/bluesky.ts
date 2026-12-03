import sharp from 'sharp';
import { storeAvatar } from './avatars.ts';
import { setChannelField } from './channels.ts';
import { fetchPreview } from './link-preview.ts';
import { graphemeCount } from './preview.ts';
import { writeToken } from './secrets.ts';
import { LINK_OR_PICTURES, ProviderError, isDocument, isVideo } from './types.ts';
import type { Channel, Credentials, Post, Provider, ReplyResult, SendContext, SendResult } from './types.ts';

const BLUESKY_HOST = 'https://bsky.social';
const PUBLIC_HOST = 'https://public.api.bsky.app';
const MAX_GRAPHEMES = 300;
const MAX_BYTES = 3000;
const MAX_IMAGES = 4;
const MAX_REPLIES = 20;
const IMAGE_BYTES = 1_900_000;
const POST = 'app.bsky.feed.post';

const LINK = /((?:https?:\/\/|www\.)[^\s]*[^\s.,;:!?)\]}'"])/g;
const MENTION = /(^|[\s(])@((?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)/g;

interface Session {
  jwt: string;
  did: string;
  username: string;
}

interface Ref {
  uri: string;
  cid: string;
}

interface Request {
  token?: string;
  json?: unknown;
  query?: Record<string, string>;
  bytes?: Uint8Array;
  type?: string;
  host?: string;
}

type Fetching = { fetch: typeof fetch };

async function xrpc(context: Fetching, what: string, name: string, request: Request, final = false): Promise<Record<string, unknown>> {
  const query = request.query ? `?${new URLSearchParams(request.query)}` : '';
  const headers: Record<string, string> = {};
  if (request.token) headers.Authorization = `Bearer ${request.token}`;
  let init: RequestInit = { headers };
  if (request.json !== undefined) {
    headers['Content-Type'] = 'application/json';
    init = { method: 'POST', headers, body: JSON.stringify(request.json) };
  } else if (request.bytes) {
    headers['Content-Type'] = request.type ?? 'application/octet-stream';
    init = { method: 'POST', headers, body: request.bytes as unknown as BodyInit };
  }
  let res: Response;
  try {
    res = await context.fetch(`${request.host ?? BLUESKY_HOST}/xrpc/${name}${query}`, init);
  } catch (err) {
    const cause = err instanceof Error ? err.message : String(err);
    throw new ProviderError(`${what} failed: ${cause}${final ? '; the post may have been posted' : ''}`, final ? 'unconfirmed' : 'transient');
  }
  const text = await res.text().catch(() => '');
  let body: Record<string, unknown> = {};
  try {
    body = JSON.parse(text) as Record<string, unknown>;
  } catch {
    body = {};
  }
  if (res.ok) return body;
  const detail = typeof body.message === 'string' ? body.message : text.slice(0, 300);
  const message = `${what} failed (${res.status}): ${detail}`;
  if (res.status === 401 || res.status === 403 || body.error === 'ExpiredToken' || body.error === 'AuthenticationRequired') throw new ProviderError(message, 'auth');
  if (res.status === 429) throw new ProviderError(message, 'rate');
  if (res.status >= 500) throw new ProviderError(message, final ? 'unconfirmed' : 'transient');
  throw new ProviderError(message, 'invalid');
}

export const readPublic = (fetchImpl: typeof fetch, what: string, name: string, query: Record<string, string>): Promise<Record<string, unknown>> => xrpc({ fetch: fetchImpl }, what, name, { query, host: PUBLIC_HOST });

async function login(context: Fetching, username: string | undefined, credentials: Credentials): Promise<Session> {
  const identifier = username ?? credentials.accountId;
  if (!identifier) throw new ProviderError('this channel has no Bluesky username; fill it in on the channel page', 'invalid');
  const data = await xrpc(context, 'Bluesky sign-in', 'com.atproto.server.createSession', { json: { identifier, password: credentials.accessToken } });
  if (typeof data.accessJwt !== 'string' || typeof data.did !== 'string') throw new ProviderError('Bluesky sign-in returned no session', 'invalid');
  return { jwt: data.accessJwt, did: data.did, username: typeof data.handle === 'string' ? data.handle : identifier };
}

const rkeyOf = (uri: string): string => uri.split('/').at(-1) ?? '';

export const profileUrl = (username: string, uri: string): string => `https://bsky.app/profile/${username}/post/${rkeyOf(uri)}`;

const bytes = new TextEncoder();
const offset = (text: string, index: number): number => bytes.encode(text.slice(0, index)).length;

export interface Facet {
  index: { byteStart: number; byteEnd: number };
  features: ({ $type: 'app.bsky.richtext.facet#link'; uri: string } | { $type: 'app.bsky.richtext.facet#mention'; did: string })[];
}

export async function facetsOf(text: string, resolve: (username: string) => Promise<string | null>): Promise<Facet[]> {
  const found: Facet[] = [];
  for (const match of text.matchAll(MENTION)) {
    const start = match.index + (match[1] ?? '').length;
    const did = await resolve(match[2]!);
    if (did) found.push({ index: { byteStart: offset(text, start), byteEnd: offset(text, start + 1 + match[2]!.length) }, features: [{ $type: 'app.bsky.richtext.facet#mention', did }] });
  }
  for (const match of text.matchAll(LINK)) {
    const link = match[0];
    found.push({ index: { byteStart: offset(text, match.index), byteEnd: offset(text, match.index + link.length) }, features: [{ $type: 'app.bsky.richtext.facet#link', uri: link.startsWith('http') ? link : `https://${link}` }] });
  }
  return found.sort((a, b) => a.index.byteStart - b.index.byteStart);
}

function resolver(context: Fetching): (username: string) => Promise<string | null> {
  const known = new Map<string, string | null>();
  return async (username) => {
    const key = username.toLowerCase();
    if (!known.has(key)) {
      try {
        const data = await xrpc(context, 'Bluesky handle lookup', 'com.atproto.identity.resolveHandle', { query: { handle: key }, host: PUBLIC_HOST });
        known.set(key, typeof data.did === 'string' ? data.did : null);
      } catch {
        known.set(key, null);
      }
    }
    return known.get(key) ?? null;
  };
}

const MIME: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

async function picture(bytesIn: Uint8Array, path: string): Promise<{ bytes: Uint8Array; type: string }> {
  const type = MIME[path.split('.').at(-1)?.toLowerCase() ?? ''];
  if (type && bytesIn.length <= IMAGE_BYTES) return { bytes: bytesIn, type };
  for (const quality of [85, 70, 55, 40]) {
    const out = await sharp(bytesIn).rotate().resize(2000, 2000, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality }).toBuffer();
    if (out.length <= IMAGE_BYTES) return { bytes: out, type: 'image/jpeg' };
  }
  throw new ProviderError(`"${path}" is too large for Bluesky even when shrunk`, 'invalid');
}

async function upload(context: SendContext, session: Session, path: string): Promise<unknown> {
  return uploadBytes(context, session, await context.readMedia(path), path);
}

async function uploadBytes(context: SendContext, session: Session, bytes: Uint8Array, path: string): Promise<unknown> {
  const made = await picture(bytes, path);
  const data = await xrpc(context, 'Bluesky picture upload', 'com.atproto.repo.uploadBlob', { token: session.jwt, bytes: made.bytes, type: made.type });
  if (!data.blob) throw new ProviderError('Bluesky accepted the picture but returned no reference', 'invalid');
  return data.blob;
}

async function create(context: Fetching, session: Session, record: Record<string, unknown>, what: string): Promise<Ref> {
  const data = await xrpc(context, what, 'com.atproto.repo.createRecord', { token: session.jwt, json: { repo: session.did, collection: POST, record: { $type: POST, ...record, createdAt: new Date().toISOString() } } }, true);
  if (typeof data.uri !== 'string' || typeof data.cid !== 'string') throw new ProviderError(`Bluesky accepted ${what} but returned no id; find it on Bluesky`, 'unconfirmed');
  return { uri: data.uri, cid: data.cid };
}

async function refOf(context: Fetching, session: Session, uri: string): Promise<Ref> {
  const data = await xrpc(context, 'Bluesky post lookup', 'com.atproto.repo.getRecord', { token: session.jwt, query: { repo: session.did, collection: POST, rkey: rkeyOf(uri) } });
  if (typeof data.cid !== 'string') throw new ProviderError('Bluesky returned no id for the post to reply to', 'invalid');
  return { uri, cid: data.cid };
}

async function chain(context: Fetching, session: Session, root: Ref, from: Ref, texts: string[], first: number): Promise<ReplyResult> {
  const lookup = resolver(context);
  let parent = from;
  const ids: string[] = [];
  let sent = 0;
  for (const [index, text] of texts.entries()) {
    const label = `reply ${first + index + 1}`;
    try {
      parent = await create(context, session, { text, facets: await facetsOf(text, lookup), reply: { root, parent } }, label);
      ids.push(parent.uri);
      sent += 1;
    } catch (err) {
      return { sent, ids, ...(parent.uri !== from.uri && { last: parent.uri }), warning: `${label} of ${first + texts.length} failed: ${err instanceof Error ? err.message : String(err)}` };
    }
  }
  return { sent, ids, ...(parent.uri !== from.uri && { last: parent.uri }) };
}

async function removeRecord(uri: string, channel: Channel, credentials: Credentials, fetchImpl: typeof fetch): Promise<void> {
  const context = { fetch: fetchImpl };
  const session = await login(context, channel.username, credentials);
  await xrpc(context, 'Bluesky delete', 'com.atproto.repo.deleteRecord', { token: session.jwt, json: { repo: session.did, collection: POST, rkey: rkeyOf(uri) } });
}

export const bluesky: Provider = {
  platform: 'bluesky',

  validate(post: Post, channel: Channel): string[] {
    const issues: string[] = [];
    if (!channel.username) issues.push('this channel has no Bluesky username yet; fill it in on the Channels page');
    if (post.text === '' && post.images.length === 0) issues.push('post needs text or a picture');
    if (graphemeCount(post.text) > MAX_GRAPHEMES) issues.push(`text is over ${MAX_GRAPHEMES} characters`);
    if (bytes.encode(post.text).length > MAX_BYTES) issues.push(`text is over ${MAX_BYTES} bytes`);
    if (post.images.some(isDocument)) issues.push('Bluesky does not take a PDF');
    if (post.images.some(isVideo)) issues.push('video on Bluesky is not built yet');
    if (post.link && post.images.length > 0) issues.push(LINK_OR_PICTURES);
    if (post.images.length > MAX_IMAGES) issues.push(`more than ${MAX_IMAGES} images`);
    if (post.type === 'story') issues.push('Bluesky has no stories');
    const replies = post.replies ?? [];
    if (replies.length > MAX_REPLIES) issues.push(`more than ${MAX_REPLIES} replies`);
    if (post.replyImages?.some((names) => names.length > 0)) issues.push('replies on Bluesky take no pictures yet');
    replies.forEach((reply, index) => {
      if (reply === '') issues.push(`reply ${index + 1} is empty`);
      if (graphemeCount(reply) > MAX_GRAPHEMES) issues.push(`reply ${index + 1} is over ${MAX_GRAPHEMES} characters`);
    });
    return issues;
  },

  async send(post: Post, channel: Channel, credentials: Credentials, context: SendContext): Promise<SendResult> {
    const session = await login(context, channel.username, credentials);
    const lookup = resolver(context);
    const record: Record<string, unknown> = { text: post.text, facets: await facetsOf(post.text, lookup) };
    if (post.images.length > 0) {
      context.progress?.(post.images.length === 1 ? 'Sending the picture to Bluesky…' : 'Sending the pictures to Bluesky…');
      const images = [];
      for (const path of post.images) images.push({ alt: '', image: await upload(context, session, path) });
      record.embed = { $type: 'app.bsky.embed.images', images };
    } else if (post.link) {
      const found = await fetchPreview(post.link, { fetch: context.fetch });
      const external: Record<string, unknown> = { uri: post.link, title: found?.title ?? post.title ?? post.link, description: found?.description ?? '' };
      if (found?.image) {
        try {
          external.thumb = await uploadBytes(context, session, found.image.bytes, `link.${found.image.ext}`);
        } catch {
          delete external.thumb;
        }
      }
      record.embed = { $type: 'app.bsky.embed.external', external };
    }
    context.progress?.('Posting to Bluesky…');
    const made = await create(context, session, record, 'post');
    await context.checkpoint(made.uri);
    const replies = post.replies ?? [];
    const done = await chain(context, session, made, made, replies, 0);
    return {
      id: made.uri,
      url: profileUrl(session.username, made.uri),
      ...(done.warning !== undefined && { warning: `Posted, but ${done.warning}` }),
      ...(replies.length > 0 && { replies: { count: done.sent, ids: done.ids, ...(done.last !== undefined && { last: done.last }) } })
    };
  },

  async reply(input, channel, credentials, fetchImpl): Promise<ReplyResult> {
    const context = { fetch: fetchImpl };
    const session = await login(context, channel.username, credentials);
    const root = await refOf(context, session, input.remoteId);
    const from = input.last && input.last !== input.remoteId ? await refOf(context, session, input.last) : root;
    return chain(context, session, root, from, input.texts, input.offset);
  },

  remove: (remoteId, channel, credentials, fetchImpl) => removeRecord(remoteId, channel, credentials, fetchImpl),

  removeReply: (input, channel, credentials, fetchImpl) => removeRecord(input.replyId, channel, credentials, fetchImpl)
};

export interface BlueskyConnected {
  username: string;
  avatar: string;
}

export async function connectBluesky(args: { root: string; name: string; username: string; password: string; tokens: string; fetchImpl?: typeof fetch }): Promise<BlueskyConnected> {
  const fetchImpl = args.fetchImpl ?? fetch;
  const typed = args.username.trim().replace(/^@/, '').toLowerCase();
  if (typed === '') throw new Error('fill in the Bluesky username');
  if (args.password === '') throw new Error('fill in an app password');
  const session = await login({ fetch: fetchImpl }, typed, { accessToken: args.password });
  await writeToken(args.tokens, args.name, { accessToken: args.password, accountId: session.did });
  await setChannelField(args.root, args.name, 'username', session.username);
  let avatar = 'Bluesky returned no profile picture';
  try {
    const profile = await xrpc({ fetch: fetchImpl }, 'Bluesky profile', 'app.bsky.actor.getProfile', { query: { actor: session.did }, host: PUBLIC_HOST });
    if (typeof profile.avatar === 'string') avatar = `avatar saved as ${await storeAvatar({ root: args.root, channel: args.name, picture: profile.avatar, fetchImpl })}`;
  } catch (err) {
    avatar = `avatar not saved: ${err instanceof Error ? err.message : String(err)}`;
  }
  return { username: session.username, avatar };
}
