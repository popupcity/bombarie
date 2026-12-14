import type { APIRoute } from 'astro';
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fetchFavicon, isHost } from '../../../src/favicon.ts';
import type { IconType } from '../../../src/favicon.ts';
import { root } from '../../lib/data.ts';

const TYPES: Record<IconType, string> = { png: 'image/png', svg: 'image/svg+xml', jpg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', ico: 'image/x-icon' };
const FOUND_MS = 30 * 86_400_000;
const MISSING_MS = 7 * 86_400_000;
const dir = join(root, 'icons');

const send = (bytes: Uint8Array, ext: IconType): Response =>
  new Response(new Uint8Array(bytes), { headers: { 'Content-Type': TYPES[ext], 'Cache-Control': 'private, max-age=86400', 'Content-Security-Policy': "default-src 'none'; sandbox", 'X-Content-Type-Options': 'nosniff' } });

export const GET: APIRoute = async ({ params }) => {
  const host = (params.host ?? '').toLowerCase();
  if (!isHost(host)) return new Response('not found', { status: 404 });
  const names = await readdir(dir).catch(() => [] as string[]);
  const own = names.find((name) => name.startsWith(`${host}.`));
  if (own) {
    const age = Date.now() - (await stat(join(dir, own))).mtimeMs;
    const ext = own.slice(host.length + 1);
    if (ext === 'none' ? age < MISSING_MS : age < FOUND_MS) return ext === 'none' ? new Response('not found', { status: 404 }) : send(await readFile(join(dir, own)), ext as IconType);
  }
  const icon = await fetchFavicon(host);
  await mkdir(dir, { recursive: true });
  if (own) await rm(join(dir, own), { force: true });
  await writeFile(join(dir, `${host}.${icon?.ext ?? 'none'}`), icon?.bytes ?? new Uint8Array());
  return icon ? send(icon.bytes, icon.ext) : new Response('not found', { status: 404 });
};
