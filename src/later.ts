import { LATE_AFTER_MS } from './plan.ts';
import { postReplies } from './reply.ts';
import type { RunDeps } from './run.ts';
import type { Post } from './types.ts';

const MINUTE = 60_000;

export const heldAt = (post: Post): number => post.replyAfter?.findIndex((minutes) => minutes > 0) ?? -1;

export function early(post: Post): Post {
  const hold = heldAt(post);
  if (hold < 0) return post;
  const { replies, replyBy, replyImages, replyLinks, replyTags, replyAfter, ...rest } = post;
  if (hold === 0 || replies === undefined) return rest;
  return { ...rest, replies: replies.slice(0, hold), ...(replyBy && { replyBy: replyBy.slice(0, hold) }), ...(replyImages && { replyImages: replyImages.slice(0, hold) }), ...(replyLinks && { replyLinks: replyLinks.slice(0, hold) }), ...(replyTags && { replyTags: replyTags.slice(0, hold) }) };
}

export const dueTimes = (post: Post, postedAt: Date): Date[] => {
  let total = 0;
  return (post.replyAfter ?? []).map((minutes) => new Date(postedAt.getTime() + (total += minutes) * MINUTE));
};

export interface Later {
  id: string;
  sent: number;
  message?: string;
}

async function stop(deps: RunDeps, id: string, message: string): Promise<void> {
  const state = await deps.store.get(id);
  if (state?.status === 'posted') await deps.store.replace(id, { ...state, replies: { count: 0, ...state.replies, stopped: message } });
}

export async function runLater(posts: Post[], deps: RunDeps, busy: Set<string> = new Set(), fetchImpl: typeof fetch = fetch): Promise<Later[]> {
  const outcomes: Later[] = [];
  for (const post of posts) {
    const hold = heldAt(post);
    if (hold < 0 || post.manual || post.replies === undefined || busy.has(post.id)) continue;
    const state = await deps.store.get(post.id);
    if (state?.status !== 'posted' || state.replies?.stopped !== undefined) continue;
    const sent = state.replies?.count ?? 0;
    if (sent < hold) continue;
    const times = dueTimes(post, new Date(state.at));
    let end = sent;
    while (end < post.replies.length && times[end]!.getTime() <= deps.now.getTime()) end += 1;
    if (end === sent) continue;
    busy.add(post.id);
    try {
      if (deps.now.getTime() - times[sent]!.getTime() > LATE_AFTER_MS) {
        const message = 'a reply was more than an hour late, so it was skipped; use Post reply to send it';
        await stop(deps, post.id, message);
        outcomes.push({ id: post.id, sent: 0, message });
        continue;
      }
      const media = deps.context(post);
      const result = await postReplies(post.id, post.channel, post.replies.slice(0, end), { ...deps, fetch: fetchImpl }, post.replyTags?.slice(0, end), post.replyBy?.slice(0, end), { images: post.replyImages?.slice(0, end), links: post.replyLinks?.slice(0, end), publicImage: media.publicImage, publicVideo: media.publicVideo, readMedia: media.readMedia });
      if (result.warning) await stop(deps, post.id, result.warning);
      outcomes.push({ id: post.id, sent: result.sent, ...(result.warning && { message: result.warning }) });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await stop(deps, post.id, message);
      outcomes.push({ id: post.id, sent: 0, message });
    } finally {
      busy.delete(post.id);
    }
  }
  return outcomes;
}
