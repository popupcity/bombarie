import { loadChannels } from '../../src/channels.ts';
import { localDeps } from '../../src/local.ts';
import { readPosts } from '../../src/posts.ts';
import { remind } from '../../src/remind.ts';
import { report } from '../../src/notify.ts';
import { refreshFeeds } from '../../src/feed.ts';
import { collectStats } from '../../src/stats.ts';
import { tokensPath } from '../../src/secrets.ts';
import { refreshThreadsTokens } from '../../src/threads.ts';
import { run } from '../../src/run.ts';
import { runLater } from '../../src/later.ts';
import { rearm } from '../../src/state.ts';
import { startScheduler } from '../../src/scheduler.ts';
import type { Scheduler } from '../../src/scheduler.ts';
import { root } from './data.ts';
import { linkStories } from '../../src/story-match.ts';
import { compare } from './story-compare.ts';
import { thumbnail } from './thumbnail.ts';
import { applyZone } from '../../src/settings.ts';
import { reportingOf } from './telegram.ts';

const KEY = Symbol.for('social.scheduler');
const busy = new Set<string>();
type Holder = { [KEY]?: Scheduler };

async function tick(): Promise<void> {
  applyZone(root);
  const now = new Date();
  const { posts } = readPosts(root, loadChannels(root));
  const deps = localDeps(root, now);
  for (const post of posts) await rearm(deps.store, post.id, post);
  const outcomes = await run(posts, deps);
  for (const later of await runLater(posts, deps, busy)) if (later.message) console.error(`replies of ${later.id}: ${later.message}`);
  await refreshFeeds(root, deps.channels, fetch, now);
  const stories = (channel: string, live: Parameters<typeof linkStories>[2]) => linkStories(root, channel, live, { store: deps.store, posts, fetch, picture: (post, index) => thumbnail(root, post, index), compare });
  void collectStats(root, deps.channels, deps.credentials, fetch, now, stories).then((problems) => {
    for (const problem of problems) console.error(`statistics: ${problem}`);
  });
  await refreshThreadsTokens(tokensPath(), Object.entries(deps.channels).filter(([, channel]) => channel.platform === 'threads').map(([name]) => name), fetch, now);
  const told = await reportingOf(root, deps);
  if (!told) return;
  const failed = await report(posts, outcomes, told);
  const reminded = await remind(posts, told);
  for (const problem of [...failed, ...reminded.flatMap((reminder) => (reminder.status === 'error' ? [reminder.message ?? 'a reminder failed'] : []))]) console.error(`telegram: ${problem}`);
}

export function ensureScheduler(): void {
  const holder = globalThis as Holder;
  holder[KEY] ??= startScheduler(tick, 60_000);
}

