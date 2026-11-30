import { rm } from 'node:fs/promises';
import { loadChannels, setUmami } from './channels.ts';
import type { Row } from './csv.ts';
import { feedUrlProblem } from './feed.ts';
import { readTokens, removeToken, writeToken } from './secrets.ts';
import { forgetStats, readStats, statsFile, writeStats } from './stats.ts';
import { parseDate, ymd, zoneName } from './time.ts';
import type { Credentials } from './types.ts';

export interface UmamiSite {
  id: string;
  name: string;
  domain: string;
}

const SITE_COLUMNS = ['date', 'visitors', 'pageviews', 'sources'];
const REFERRER_COLUMNS = ['date', 'source', 'visitors'];
const PAGE_COLUMNS = ['path', 'pageviews', 'visitors'];
const WINDOW_DAYS = 180;
const FRESH_DAYS = 3;
const PAGE_DAYS = 365;
const PAGE_SIZE = 500;
const MOST_PAGES = 10;
const BATCH = 120;
const DAY_MS = 86_400_000;

export const umamiUrlProblem = (address: string): string | null => feedUrlProblem(address, 'Umami address');

const addDays = (day: string, count: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + count * DAY_MS).toISOString().slice(0, 10);
const startOf = (day: string): number => parseDate(`${day}T00:00`).getTime();

async function ask<T>(address: string, key: string, path: string, query: Record<string, string>, fetchImpl: typeof fetch): Promise<T> {
  const problem = umamiUrlProblem(address);
  if (problem) throw new Error(problem);
  const url = new URL(`${address.replace(/\/+$/, '')}/api/${path}`);
  url.search = new URLSearchParams(query).toString();
  const res = await fetchImpl(url, { redirect: 'error', signal: AbortSignal.timeout(15_000), headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' } });
  if (res.status === 401 || res.status === 403) throw new Error('Umami refused the API key');
  if (!res.ok) throw new Error(`Umami answered ${res.status}; check the address`);
  try {
    return (await res.json()) as T;
  } catch {
    throw new Error('that address does not answer like Umami');
  }
}

export async function listSites(address: string, key: string, fetchImpl: typeof fetch): Promise<UmamiSite[]> {
  const found = await ask<{ data?: UmamiSite[] }>(address, key, 'websites', { pageSize: '200', includeTeams: 'true' }, fetchImpl);
  if (!Array.isArray(found.data)) throw new Error('that address does not answer like Umami');
  return found.data.map(({ id, name, domain }) => ({ id, name, domain }));
}

const bare = (host: string): string => host.toLowerCase().replace(/^www\./, '');

export function pickSite(sites: UmamiSite[], chosen: string | undefined, feed: string | undefined): string | undefined {
  if (sites.some((site) => site.id === chosen)) return chosen;
  if (sites.length === 1) return sites[0]!.id;
  const host = feed ? bare(new URL(feed).hostname) : '';
  const matching = sites.filter((site) => bare(site.domain ?? '') === host);
  return matching.length === 1 ? matching[0]!.id : undefined;
}

export const typedKey = (value: string): string => (/^•*$/.test(value.trim()) ? '' : value.trim());

export async function saveUmami(root: string, tokensFile: string, channel: string, input: { address: string; key: string; site?: string }, fetchImpl: typeof fetch): Promise<{ sites: UmamiSite[]; site: string | undefined }> {
  const before = loadChannels(root)[channel];
  if (!before) throw new Error('unknown channel');
  const address = input.address.trim().replace(/\/+$/, '');
  let site: string | undefined;
  let sites: UmamiSite[] = [];
  const given = typedKey(input.key);
  if (address === '' && given) throw new Error('fill in the Umami address too');
  if (address === '') {
    if (before.umami) await removeToken(tokensFile, channel);
  } else {
    const saved = address === before.umami ? (await readTokens(tokensFile))[channel]?.accessToken : undefined;
    const key = given || saved;
    if (!key) throw new Error('fill in the API key of this Umami');
    sites = await listSites(address, key, fetchImpl);
    if (sites.length === 0) throw new Error('this API key sees no websites in Umami');
    site = pickSite(sites, input.site || before.site, before.feed);
    if (given) await writeToken(tokensFile, channel, { accessToken: given });
  }
  await setUmami(root, channel, address, site);
  if (before.site && before.site !== site) for (const name of ['days', 'referrers', 'pages'] as const) await rm(statsFile(root, channel, name), { force: true });
  forgetStats(root, channel);
  return { sites, site };
}

interface Counted {
  name: string;
  pageviews: number | string;
  visitors: number | string;
}

export async function collectUmami(root: string, channel: string, credentials: Credentials, fetchImpl: typeof fetch, now: Date): Promise<number> {
  const { umami, site } = loadChannels(root)[channel] ?? {};
  if (!umami || !site) return 0;
  const get = <T>(path: string, query: Record<string, string> = {}) => ask<T>(umami, credentials.accessToken, `websites/${site}${path}`, query, fetchImpl);
  const between = (from: string, to: number) => ({ startAt: String(startOf(from)), endAt: String(to) });

  const days = new Map(readStats(root, channel, 'days').map((row) => [row.date!, row]));
  const today = ymd(now);
  const fresh = addDays(today, 1 - FRESH_DAYS);
  const known = [...days.keys()].sort().at(-1);
  const first = known ? (known < fresh ? known : fresh) : ymd(new Date((await get<{ createdAt: string }>('')).createdAt));
  const daysFile = statsFile(root, channel, 'days');
  const saveDays = () => writeStats(daysFile, SITE_COLUMNS, [...days.values()].sort((a, b) => a.date!.localeCompare(b.date!)));
  for (let from = first; from <= today; from = addDays(from, WINDOW_DAYS)) {
    const next = addDays(from, WINDOW_DAYS);
    const end = next > today ? now.getTime() : startOf(next) - 1;
    const found = await get<{ pageviews: { x: string; y: number }[]; sessions: { x: string; y: number }[] }>('/pageviews', { ...between(from, end), unit: 'day', timezone: zoneName() });
    const byDay = (series: { x: string; y: number }[]) => new Map(series.map((entry) => [entry.x.slice(0, 10), Number(entry.y)]));
    const views = byDay(found.pageviews);
    const visitors = byDay(found.sessions);
    for (let day = from; day < next && day <= today; day = addDays(day, 1)) {
      const row: Row = { ...days.get(day), date: day, pageviews: String(views.get(day) ?? 0), visitors: String(visitors.get(day) ?? 0) };
      if (row.visitors === '0') row.sources = '0';
      days.set(day, row);
    }
  }
  await saveDays();

  const referrers = readStats(root, channel, 'referrers');
  const recent = addDays(today, -1);
  const pending = [...days.values()].filter((row) => row.visitors !== '0' && (!row.sources || row.date! >= recent)).sort((a, b) => b.date!.localeCompare(a.date!));
  const read = new Map<string, Row[]>();
  for (const row of pending.slice(0, BATCH)) {
    const day = row.date!;
    const end = day === today ? now.getTime() : startOf(addDays(day, 1)) - 1;
    const found = await get<Counted[]>('/metrics/expanded', { ...between(day, end), type: 'referrer', limit: '100' });
    read.set(day, found.map((entry) => ({ date: day, source: entry.name, visitors: String(Number(entry.visitors)) })));
    days.set(day, { ...row, sources: String(found.length) });
  }
  if (read.size > 0) {
    const kept = referrers.filter((row) => !read.has(row.date!));
    await writeStats(statsFile(root, channel, 'referrers'), REFERRER_COLUMNS, [...kept, ...[...read.values()].flat()].sort((a, b) => a.date!.localeCompare(b.date!) || a.source!.localeCompare(b.source!)));
    await saveDays();
  }

  const pages: Row[] = [];
  for (let page = 0; page < MOST_PAGES; page++) {
    const found = await get<Counted[]>('/metrics/expanded', { ...between(addDays(today, 1 - PAGE_DAYS), now.getTime()), type: 'path', limit: String(PAGE_SIZE), offset: String(page * PAGE_SIZE) });
    pages.push(...found.map((entry) => ({ path: entry.name, pageviews: String(Number(entry.pageviews)), visitors: String(Number(entry.visitors)) })));
    if (found.length < PAGE_SIZE) break;
  }
  await writeStats(statsFile(root, channel, 'pages'), PAGE_COLUMNS, pages.sort((a, b) => a.path!.localeCompare(b.path!)));
  return Math.max(pending.length - BATCH, 0);
}
