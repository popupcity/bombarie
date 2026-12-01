import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { loadChannels } from './channels.ts';
import { referrersOf } from './insights.ts';
import { readTokens } from './secrets.ts';
import { articlesOf, pageResults } from './signs.ts';
import { readStats } from './stats.ts';
import { collectUmami, pickSite, saveUmami } from './umami.ts';

const SITE = '11111111-2222-3333-4444-555555555555';
const OTHER = '99999999-2222-3333-4444-555555555555';

function setup(extra = ''): { root: string; tokens: string } {
  const root = mkdtempSync(join(tmpdir(), 'umami-'));
  mkdirSync(join(root, 'channels'), { recursive: true });
  writeFileSync(join(root, 'channels', 'channels.yml'), `city-website:\n  platform: website\n  name: City\n${extra}`);
  return { root, tokens: join(root, 'config', 'tokens.json') };
}

const answering = (body: (url: URL) => unknown, asked: URL[] = []): typeof fetch =>
  (async (input: URL, init: RequestInit) => {
    asked.push(input);
    assert.equal(init.redirect, 'error');
    return Response.json(body(input));
  }) as unknown as typeof fetch;

test('collects visits per day, where they came from and views per page', async () => {
  const { root } = setup(`  umami: https://stats.example.com\n  site: ${SITE}\n`);
  const asked: URL[] = [];
  const fetchImpl = answering((url) => {
    if (url.pathname === `/api/websites/${SITE}`) return { createdAt: '2026-11-28T09:00:00Z' };
    if (url.pathname.endsWith('/pageviews')) return { pageviews: [{ x: '2026-11-29T00:00:00Z', y: 12 }], sessions: [{ x: '2026-11-29T00:00:00Z', y: 7 }] };
    if (url.searchParams.get('type') === 'referrer') return [{ name: 'l.instagram.com', pageviews: 4, visitors: 3 }];
    return [{ name: '/en/radar/one/', pageviews: '9', visitors: '5' }];
  }, asked);
  const left = await collectUmami(root, 'city-website', { accessToken: 'k' }, fetchImpl, new Date('2026-11-30T12:00:00Z'));
  assert.equal(left, 0);
  assert.deepEqual(readStats(root, 'city-website', 'days').map((row) => [row.date, row.pageviews, row.visitors, row.sources]), [
    ['2026-11-28', '0', '0', '0'],
    ['2026-11-29', '12', '7', '1'],
    ['2026-11-30', '0', '0', '0']
  ]);
  assert.deepEqual(readStats(root, 'city-website', 'referrers'), [{ date: '2026-11-29', source: 'l.instagram.com', visitors: '3' }]);
  assert.deepEqual(readStats(root, 'city-website', 'pages'), [{ path: '/en/radar/one/', pageviews: '9', visitors: '5' }]);
  assert.equal(asked.filter((url) => url.searchParams.get('type') === 'referrer').length, 1);
});

test('takes the only site, or the one on the domain of the feed', () => {
  const sites = [{ id: SITE, name: 'City', domain: 'www.city.net' }, { id: OTHER, name: 'Other', domain: 'other.nl' }];
  assert.equal(pickSite([sites[1]!], undefined, undefined), OTHER);
  assert.equal(pickSite(sites, undefined, 'https://city.net/rss.xml'), SITE);
  assert.equal(pickSite(sites, OTHER, 'https://city.net/rss.xml'), OTHER);
  assert.equal(pickSite(sites, undefined, undefined), undefined);
});

test('stores the key encrypted and never sends it to another address', async () => {
  const { root, tokens } = setup();
  const fetchImpl = answering(() => ({ data: [{ id: SITE, name: 'City', domain: 'city.net' }] }));
  await saveUmami(root, tokens, 'city-website', { address: 'https://stats.example.com/', key: 'umami_secret' }, fetchImpl);
  assert.equal(loadChannels(root)['city-website']?.umami, 'https://stats.example.com');
  assert.equal(loadChannels(root)['city-website']?.site, SITE);
  assert.equal((await readTokens(tokens))['city-website']?.accessToken, 'umami_secret');
  assert.doesNotMatch(readFileSync(tokens, 'utf8'), /umami_secret/);
  await assert.rejects(saveUmami(root, tokens, 'city-website', { address: 'https://elsewhere.example.com', key: '' }, fetchImpl), /API key/);
  await assert.rejects(saveUmami(root, tokens, 'city-website', { address: 'http://stats.example.com', key: 'k' }, fetchImpl), /https/);
  await saveUmami(root, tokens, 'city-website', { address: 'https://stats.example.com', key: '••••••••' }, fetchImpl);
  assert.equal((await readTokens(tokens))['city-website']?.accessToken, 'umami_secret');
  await assert.rejects(saveUmami(root, tokens, 'city-website', { address: '', key: 'umami_secret' }, fetchImpl), /address too/);
  await saveUmami(root, tokens, 'city-website', { address: '', key: '' }, fetchImpl);
  assert.equal(loadChannels(root)['city-website']?.umami, undefined);
  assert.equal((await readTokens(tokens))['city-website'], undefined);
});

test('gives an article its pageviews by path, never the home page', () => {
  const pages = [{ path: '/a/', pageviews: '3' }, { path: '/a', pageviews: '2' }, { path: '/', pageviews: '100' }];
  assert.deepEqual([...pageResults(['https://city.net/a/?utm=1', 'https://city.net/?p=4', 'https://city.net/b'], pages)], [['https://city.net/a/?utm=1', { views: 5 }]]);
});

test('names the social sources and adds up their addresses', () => {
  const rows = [
    { date: '2026-11-29', source: 'l.instagram.com', visitors: '3' },
    { date: '2026-11-29', source: 'instagram.com', visitors: '2' },
    { date: '2026-11-29', source: 'google.com', visitors: '4' },
    { date: '2026-11-29', source: 'com.linkedin.android', visitors: '1' },
    { date: '2026-11-29', source: 'popupcity.substack.com', visitors: '1' },
    { date: '2026-11-01', source: 'google.com', visitors: '50' }
  ];
  assert.deepEqual(referrersOf(rows, '2026-11-20').map((found) => [found.label, found.visitors]), [['Instagram', 5], ['google.com', 4], ['LinkedIn', 1], ['Substack', 1]]);
});

test('takes the feed articles of the last year as posts, with the pageviews of their path', () => {
  const item = (at: string, path: string) => ({ guid: path, title: path, url: `https://city.net/${path}`, at, text: '' });
  const rows = articlesOf([item('2026-11-20T09:00:00Z', 'new'), item('2026-11-21T09:00:00Z', 'unread'), item('2024-01-01T09:00:00Z', 'old')], [{ path: '/new/', pageviews: '81' }, { path: '/old', pageviews: '900' }], new Date('2026-11-30T12:00:00Z'));
  assert.deepEqual(rows.map((row) => [row.text, row.views, row.type]), [['new', '81', 'ARTICLE'], ['unread', '', 'ARTICLE']]);
});
