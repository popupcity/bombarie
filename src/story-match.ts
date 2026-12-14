import { MANUAL_ID } from './unpost.ts';
import { readStats, statsFile, STORY_COLUMNS, writeStats } from './stats.ts';
import type { LiveStory } from './stats.ts';
import type { State, StateStore } from './state.ts';
import type { Post } from './types.ts';

export const SIDE = 64;
const KEPT = 0.85;
const ENOUGH = 0.8;
const AHEAD = 0.15;
const HOUR_MS = 3_600_000;
const PLANNED_MS = 48 * HOUR_MS;
const MARKED_MS = 7 * 24 * HOUR_MS;

export function likeness(a: Uint8Array, b: Uint8Array): number {
  const measure = (at: number[]) => {
    const mean = (of: Uint8Array) => at.reduce((sum, i) => sum + of[i]!, 0) / at.length;
    const [ma, mb] = [mean(a), mean(b)];
    let together = 0, da = 0, db = 0;
    for (const i of at) {
      together += (a[i]! - ma) * (b[i]! - mb);
      da += (a[i]! - ma) ** 2;
      db += (b[i]! - mb) ** 2;
    }
    return { r: da && db ? together / Math.sqrt(da * db) : 0, ma, mb, sa: Math.sqrt(da / at.length) || 1, sb: Math.sqrt(db / at.length) || 1 };
  };
  const every = [...a.keys()];
  const whole = measure(every);
  const apart = (i: number) => Math.abs((a[i]! - whole.ma) / whole.sa - (b[i]! - whole.mb) / whole.sb);
  return measure(every.sort((i, k) => apart(i) - apart(k)).slice(0, Math.round(a.length * KEPT))).r;
}

export function winnerOf<T>(scored: { of: T; score: number }[]): T | null {
  const [best, next] = [...scored].sort((a, b) => b.score - a.score);
  return best && best.score >= ENOUGH && (!next || best.score - next.score >= AHEAD) ? best.of : null;
}

export async function relinkStory(store: StateStore, id: string, link: boolean): Promise<void> {
  const state = await store.get(id);
  if (state?.status !== 'posted' || state.remoteId !== MANUAL_ID) return;
  const { url, unlinked, ...rest } = state;
  const kept = link ? unlinked : url;
  if (kept) await store.replace(id, { ...rest, ...(link ? { url: kept } : { unlinked: kept }) });
}

export interface StoryLinkDeps {
  store: StateStore;
  posts: Post[];
  fetch: typeof fetch;
  picture: (post: Post, index?: number) => Promise<Uint8Array | undefined>;
  compare: (story: Uint8Array, own: Uint8Array) => Promise<number>;
}

interface Candidate {
  post: Post;
  state: State | null;
}

const waiting = ({ post, state }: Candidate): boolean => (state === null || state.status === 'reminded' ? post.manual && post.status === 'planned' : state.status === 'posted' && state.remoteId === MANUAL_ID && !state.url);

const near = ({ post, state }: Candidate, at: number): boolean =>
  state?.status === 'posted' ? [post.date.getTime(), Date.parse(state.at)].some((time) => Math.abs(time - at) <= MARKED_MS) : Math.abs(post.date.getTime() - at) <= PLANNED_MS;

export async function linkStories(root: string, channel: string, live: LiveStory[], deps: StoryLinkDeps): Promise<string[]> {
  const rows = readStats(root, channel, 'stories');
  const own = await Promise.all(deps.posts.filter((post) => post.channel === channel && post.type === 'story' && post.images.length > 0).map(async (post) => ({ post, state: await deps.store.get(post.id) })));
  const taken = new Set(own.flatMap(({ state }) => (state?.status === 'posted' && state.url ? [state.url] : [])));
  let open = own.filter(waiting);
  const linked: string[] = [];
  for (const story of live) {
    const row = rows.find((found) => found.url === story.url);
    if (!row || row.post || taken.has(story.url) || !story.url.startsWith('https://') || !story.picture?.startsWith('https://')) continue;
    const at = Date.parse(story.at);
    const close = open.filter((candidate) => near(candidate, at));
    const more = own.filter((candidate) => candidate.state?.status === 'posted' && candidate.state.url && candidate.post.images.length > 1 && near(candidate, at));
    if (close.length === 0 && more.length === 0) continue;
    const answer = await deps.fetch(story.picture);
    if (!answer.ok) continue;
    const seen = new Uint8Array(await answer.arrayBuffer());
    if (close.length === 0) {
      const scored: { of: Candidate; score: number }[] = [];
      for (const candidate of more) {
        let score = 0;
        for (let index = 1; index < candidate.post.images.length; index++) {
          const picture = await deps.picture(candidate.post, index).catch(() => undefined);
          if (picture) score = Math.max(score, await deps.compare(seen, picture));
        }
        scored.push({ of: candidate, score });
      }
      const extra = winnerOf(scored);
      if (!extra) continue;
      row.post = extra.post.id;
      linked.push(extra.post.id);
      continue;
    }
    const scored: { of: Candidate; score: number }[] = [];
    for (const candidate of close) {
      const picture = await deps.picture(candidate.post).catch(() => undefined);
      if (picture) scored.push({ of: candidate, score: await deps.compare(seen, picture) });
    }
    const found = winnerOf(scored);
    if (!found) continue;
    const { post, state } = found;
    if (state?.status === 'posted') {
      const { unlinked: _, ...rest } = state;
      await deps.store.replace(post.id, { ...rest, url: story.url });
    } else {
      const posted: State = { status: 'posted', at: new Date(story.at).toISOString(), remoteId: MANUAL_ID, url: story.url };
      if (state) await deps.store.replace(post.id, posted);
      else if (!(await deps.store.create(post.id, posted))) continue;
    }
    row.post = post.id;
    open = open.filter((candidate) => candidate !== found);
    linked.push(post.id);
  }
  if (linked.length > 0) await writeStats(statsFile(root, channel, 'stories'), STORY_COLUMNS, rows);
  return linked;
}
