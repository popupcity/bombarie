import { defaultLookup, get } from './link-preview.ts';
import type { PreviewDeps } from './link-preview.ts';

export type IconType = 'png' | 'svg' | 'jpg' | 'webp' | 'gif' | 'ico';

export interface Icon {
  bytes: Uint8Array;
  ext: IconType;
}

interface Candidate {
  href: string;
  score: number;
}

const MAX_ICON = 500_000;
const TYPES: Record<string, IconType> = { 'image/png': 'png', 'image/svg+xml': 'svg', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'image/x-icon': 'ico', 'image/vnd.microsoft.icon': 'ico' };
const HOST = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

export const isHost = (host: string): boolean => HOST.test(host);

export function readIcons(html: string, base: URL): Candidate[] {
  const found: Candidate[] = [];
  for (const tag of html.match(/<link\s[^>]*>/gi) ?? []) {
    const rel = /rel\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1]?.toLowerCase().split(/\s+/) ?? [];
    const href = /href\s*=\s*"([^"]*)"|href\s*=\s*'([^']*)'/i.exec(tag);
    const link = href?.[1] ?? href?.[2];
    if (!link || !rel.some((word) => word === 'icon' || word === 'apple-touch-icon' || word === 'apple-touch-icon-precomposed')) continue;
    let url: URL;
    try {
      url = new URL(link.replace(/&amp;/g, '&'), base);
    } catch {
      continue;
    }
    const sizes = /sizes\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1]?.toLowerCase() ?? '';
    const side = sizes === 'any' ? 512 : Math.max(0, ...(sizes.match(/\d+(?=x)/g) ?? []).map(Number));
    const vector = /\.svg(\?|$)/i.test(url.pathname) || /type\s*=\s*["']image\/svg/i.test(tag);
    const legacy = /\.ico(\?|$)/i.test(url.pathname);
    const touch = rel.some((word) => word.startsWith('apple-touch-icon'));
    found.push({ href: url.href, score: (vector ? 1000 : side || (touch ? 180 : 32)) - (legacy ? 500 : 0) });
  }
  return found.sort((a, b) => b.score - a.score);
}

export async function fetchFavicon(host: string, given: PreviewDeps = {}): Promise<Icon | null> {
  if (!isHost(host)) return null;
  const deps: Required<PreviewDeps> = { fetch: given.fetch ?? fetch, lookup: given.lookup ?? defaultLookup, image: true };
  const candidates: string[] = [];
  try {
    const page = await get(new URL(`https://${host}/`), 'text/html', 1_000_000, deps);
    if (page) candidates.push(...readIcons(new TextDecoder().decode(page.bytes), page.url).map((icon) => icon.href));
  } catch {
    candidates.length = 0;
  }
  candidates.push(`https://${host}/favicon.ico`);
  for (const href of candidates.slice(0, 4)) {
    try {
      const found = await get(new URL(href), 'image/*', MAX_ICON, deps);
      const ext = found ? TYPES[(found.response.headers.get('content-type') ?? '').split(';')[0]?.trim().toLowerCase() ?? ''] : undefined;
      if (found && ext && found.bytes.length > 0 && found.bytes.length < MAX_ICON) return { bytes: found.bytes, ext };
    } catch {
      continue;
    }
  }
  return null;
}
