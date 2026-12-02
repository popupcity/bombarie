export function pageFrom(address: string): string | null {
  let url: URL;
  try {
    url = new URL(address.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || !/(^|\.)facebook\.com$/i.test(url.hostname)) return null;
  const match = /^\/([A-Za-z0-9.]{3,})\/?$/.exec(url.pathname);
  return match && !['p', 'profile.php', 'people', 'pages', 'groups'].includes(match[1]!.toLowerCase()) ? match[1]! : null;
}

export function readPage(html: string): { name: string; id: string } | null {
  const counts = new Map<string, number>();
  for (const match of html.matchAll(/fb:\/\/profile\/(\d{5,})|"userID":"(\d{5,})"/g)) {
    const id = (match[1] ?? match[2])!;
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  const id = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  const title = /<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i.exec(html)?.[1] ?? '';
  const name = title
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCharCode(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code: string) => String.fromCharCode(parseInt(code, 16)))
    .split(/\s+\|\s+/)[0]!
    .trim();
  return id && name ? { name, id } : null;
}

export async function lookupPage(page: string, fetchImpl: typeof fetch = fetch): Promise<{ name: string; id: string }> {
  let res: Response;
  try {
    res = await fetchImpl(`https://www.facebook.com/${encodeURIComponent(page)}`, {
      headers: { 'User-Agent': 'Bombarie/1.0 (single page lookup)', 'Accept-Language': 'en', Accept: 'text/html' },
      signal: AbortSignal.timeout(8000)
    });
  } catch {
    throw new Error('Facebook could not be reached');
  }
  const found = res.ok ? readPage((await res.text()).slice(0, 2_000_000)) : null;
  if (!found) throw new Error('Facebook does not show this page to a server; open it, copy the address of a post or the page ID from its About section');
  return found;
}
