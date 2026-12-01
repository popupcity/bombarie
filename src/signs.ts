import type { Channels } from './channels.ts';
import type { Row } from './csv.ts';
import { readFeed } from './feed.ts';
import type { FeedItem } from './feed.ts';
import { passedIn } from './insights.ts';
import { readStats } from './stats.ts';
import type { Platform } from './types.ts';

const WINDOW_MS = 90 * 86_400_000;
const MOST = 3;
const ONE_IN = 4;

export function standoutPosts(posts: Row[], now: Date): Map<string, number> {
  const recent = posts.filter((row) => row.views !== undefined && row.views !== '' && now.getTime() - Date.parse(row.date!) <= WINDOW_MS);
  const best = recent.sort((a, b) => Number(b.views) - Number(a.views) || b.date!.localeCompare(a.date!)).slice(0, Math.min(MOST, Math.floor(recent.length / ONE_IN)));
  return new Map(best.filter((row) => Number(row.views) > 0).map((row) => [row.url!, Number(row.views)]));
}

export const readStars = (root: string, channels: Channels, now: Date): Map<string, number> => new Map(Object.keys(channels).flatMap((name) => [...standoutPosts(readStats(root, name, 'posts'), now)]));

export interface Results {
  views?: number;
  passed?: number;
}

export function resultsOf(posts: Row[], platform: Platform): Map<string, Results> {
  return new Map(
    posts.flatMap((row) => {
      const views = Number(row.views || 0);
      const passed = passedIn(row, platform) ?? 0;
      return row.url && views + passed > 0 ? [[row.url, { ...(views > 0 && { views }), ...(passed > 0 && { passed }) }] as const] : [];
    })
  );
}

const pathOf = (path: string): string => {
  const trimmed = path.replace(/(?<=.)\/+$/, '');
  try {
    return decodeURI(trimmed);
  } catch {
    return trimmed;
  }
};

export function pageResults(urls: string[], pages: Row[]): Map<string, Results> {
  const views = new Map<string, number>();
  for (const row of pages) views.set(pathOf(row.path!), (views.get(pathOf(row.path!)) ?? 0) + Number(row.pageviews || 0));
  return new Map(
    urls.flatMap((url) => {
      const path = URL.canParse(url) ? pathOf(new URL(url).pathname) : '/';
      const found = path === '/' ? 0 : (views.get(path) ?? 0);
      return found > 0 ? [[url, { views: found }] as const] : [];
    })
  );
}

const RECENT_MS = 365 * 86_400_000;

export function articlesOf(items: FeedItem[], pages: Row[], now: Date): Row[] {
  const recent = items.filter((item) => item.url && now.getTime() - Date.parse(item.at) <= RECENT_MS);
  const results = pageResults(recent.map((item) => item.url), pages);
  return recent.map((item) => ({ date: item.at, url: item.url, type: 'ARTICLE', text: item.title, views: String(results.get(item.url)?.views ?? '') }));
}

export const readResults = (root: string, channels: Channels): Map<string, Results> =>
  new Map(
    Object.entries(channels).flatMap(([name, channel]) => [
      ...(channel.platform === 'website'
        ? pageResults((readFeed(root, name)?.items ?? []).map((item) => item.url), readStats(root, name, 'pages'))
        : resultsOf([...readStats(root, name, 'posts'), ...readStats(root, name, 'stories')], channel.platform))
    ])
  );
