import type { Channels } from './channels.ts';
import type { StateStore } from './state.ts';
import type { MediaFile, Message, Notify } from './telegram.ts';
import { PLATFORM_LABEL } from './types.ts';
import type { Post } from './types.ts';

export interface Reminder {
  id: string;
  status: 'reminded' | 'would-remind' | 'error';
  message?: string;
}

const REMIND_WINDOW_MS = 24 * 60 * 60_000;

const folderOf = (post: Post): string => post.id.split('/')[0] ?? post.id;

export const titleOf = (post: Post, posts: Post[]): string | undefined => post.title || posts.find((other) => other.title && folderOf(other) === folderOf(post))?.title;

export function whereOf(post: Post, channels: Channels): string {
  const channel = channels[post.channel];
  const where = channel ? `as ${channel.name ?? post.channel} on ${PLATFORM_LABEL[channel.platform]}` : `on ${post.channel}`;
  return post.type ? `${where} (${post.type})` : where;
}

export const postPath = (post: Post): string => `/posts/${post.id.replace(/\.md$/, '').split('/').map(encodeURIComponent).join('/')}`;

export function reminderMessages(post: Post, { channels, title, base }: { channels: Channels; title?: string | undefined; base?: string | undefined }): Message[] {
  const head: Message = { text: `Time to post ${whereOf(post, channels)}${title ? `: ${title}` : ''}`, ...(title && { bold: title }) };
  const view = base ? { view: `${base}${postPath(post)}` } : {};
  const copy = [post.text, post.link ?? ''].filter(Boolean).join('\n\n');
  return copy ? [head, { text: copy, ...view }] : [{ ...head, ...view }];
}

export async function remind(
  posts: Post[],
  deps: { store: StateStore; notify: Notify; now: Date; channels: Channels; base?: string | undefined; dryRun?: boolean; media?: (post: Post, name: string) => Promise<Uint8Array> }
): Promise<Reminder[]> {
  const results: Reminder[] = [];
  for (const post of posts) {
    if (post.status !== 'planned' || !post.manual) continue;
    const age = deps.now.getTime() - post.date.getTime();
    if (age < 0 || age > REMIND_WINDOW_MS) continue;
    try {
      if (await deps.store.get(post.id)) continue;
      const [head, ...rest] = reminderMessages(post, { channels: deps.channels, title: titleOf(post, posts), base: deps.base });
      if (deps.dryRun) {
        results.push({ id: post.id, status: 'would-remind', message: [head!, ...rest].map((message) => message.text).join('\n\n') });
        continue;
      }
      await deps.notify(head!);
      await deps.store.create(post.id, { status: 'reminded', at: deps.now.toISOString() });
      const missed: string[] = [];
      for (const name of deps.media ? post.images : []) {
        await deps
          .media!(post, name)
          .then((bytes) => deps.notify({ text: '', file: { name, bytes } satisfies MediaFile }))
          .catch((err) => missed.push(`${name}: ${err instanceof Error ? err.message : String(err)}`));
      }
      if (missed.length > 0) await deps.notify({ text: 'The media could not be sent. Take it from the post.' }).catch(() => {});
      for (const message of rest) await deps.notify(message);
      results.push(missed.length > 0 ? { id: post.id, status: 'error', message: `reminded without ${missed.join(', ')}` } : { id: post.id, status: 'reminded' });
    } catch (err) {
      results.push({ id: post.id, status: 'error', message: err instanceof Error ? err.message : String(err) });
    }
  }
  return results;
}
