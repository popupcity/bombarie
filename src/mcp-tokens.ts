import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

export interface McpToken {
  id: string;
  name: string;
  user: string;
  hash: string;
  created: string;
  schedule?: true;
}

const hashOf = (token: string): string => createHash('sha256').update(token).digest('hex');

export function parseTokens(raw: string | null): McpToken[] {
  if (!raw) return [];
  try {
    const list: unknown = JSON.parse(raw);
    return Array.isArray(list) ? list.filter((item): item is McpToken => typeof item?.id === 'string' && typeof item?.hash === 'string' && typeof item?.user === 'string') : [];
  } catch {
    return [];
  }
}

export function addToken(list: McpToken[], name: string, user: string, now: Date): { list: McpToken[]; token: string } {
  const label = name.trim();
  if (label === '') throw new Error('give the token a name');
  if (list.some((item) => item.name === label && item.user === user)) throw new Error('you already have a token with that name');
  const token = `bmb_${randomBytes(24).toString('base64url')}`;
  return { list: [...list, { id: randomBytes(6).toString('hex'), name: label, user, hash: hashOf(token), created: now.toISOString() }], token };
}

export const setSchedule = (list: McpToken[], id: string, on: boolean): McpToken[] =>
  list.map((item) => {
    if (item.id !== id) return item;
    const { schedule: _, ...rest } = item;
    return on ? { ...rest, schedule: true } : rest;
  });

export const removeToken = (list: McpToken[], id: string): McpToken[] => list.filter((item) => item.id !== id);

export function findToken(list: McpToken[], header: string | null): McpToken | null {
  const token = /^Bearer (\S+)$/.exec(header ?? '')?.[1];
  if (!token) return null;
  const wanted = Buffer.from(hashOf(token), 'hex');
  return list.find((item) => {
    const have = Buffer.from(item.hash, 'hex');
    return have.length === wanted.length && timingSafeEqual(have, wanted);
  }) ?? null;
}

export function limited(hits: Map<string, number[]>, key: string, now: number, max = 60, windowMs = 60_000): boolean {
  const recent = (hits.get(key) ?? []).filter((at) => now - at < windowMs);
  if (recent.length >= max) {
    hits.set(key, recent);
    return true;
  }
  hits.set(key, [...recent, now]);
  return false;
}
