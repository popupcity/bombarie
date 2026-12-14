import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fetchFavicon, isHost, readIcons } from './favicon.ts';

const base = new URL('https://example.com/blog/');

test('the biggest icon wins: a vector, then the largest size, then a touch icon, and .ico comes last', () => {
  const html = `<link rel="icon" href="/f.ico"><link rel="icon" sizes="16x16" href="/16.png"><link rel="apple-touch-icon" href="/touch.png"><link rel="icon" sizes="192x192" href="/192.png"><link rel="shortcut icon" href="/x.svg" type="image/svg+xml"><link rel="stylesheet" href="/a.css">`;
  assert.deepEqual(readIcons(html, base).map((icon) => new URL(icon.href).pathname), ['/x.svg', '/192.png', '/touch.png', '/16.png', '/f.ico']);
});

test('only public host names are looked up', () => {
  assert.deepEqual(['example.com', 'a.b-c.nl', '127.0.0.1', 'localhost', 'a b.com', '(direct)'].map(isHost), [true, true, false, false, false, false]);
});

test('the page icon is tried first, favicon.ico when the page has none or fails', async () => {
  const png = new Uint8Array([1, 2, 3]);
  const asked: string[] = [];
  const fetchImpl = (async (url: URL) => {
    asked.push(url.pathname);
    if (url.pathname === '/') return new Response('<link rel="icon" sizes="64x64" href="/big.png">', { headers: { 'content-type': 'text/html' } });
    if (url.pathname === '/big.png') return new Response(png, { headers: { 'content-type': 'image/png' } });
    return new Response('no', { status: 404 });
  }) as unknown as typeof fetch;
  const lookup = async () => ['93.184.216.34'];
  assert.deepEqual(await fetchFavicon('example.com', { fetch: fetchImpl, lookup }), { bytes: png, ext: 'png' });
  assert.deepEqual(asked, ['/', '/big.png']);
  const none = (async () => new Response('no', { status: 404 })) as unknown as typeof fetch;
  assert.equal(await fetchFavicon('example.com', { fetch: none, lookup }), null);
  assert.equal(await fetchFavicon('example.com', { fetch: fetchImpl, lookup: async () => ['10.0.0.1'] }), null);
});
