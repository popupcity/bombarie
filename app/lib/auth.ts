import { randomBytes } from 'node:crypto';
import { issue, sameCode, who } from '../../src/auth.ts';
import { appsPath, readPasskeys, readUsers, secretOf } from '../../src/secrets.ts';
import type { AstroCookies } from 'astro';
import { inviteName } from '../../src/passkeys.ts';
import { hasAdmin, roleOf, validName } from '../../src/users.ts';

export const COOKIE = 'bombarie_session';
export const CHALLENGE_COOKIE = 'bombarie_passkey';
export const OPEN = ['/login', '/login/', '/join', '/recover', '/passkey/', '/setup', '/public/', '/healthz', '/api/telegram', '/mcp'];

export const RECOVERY = randomBytes(16).toString('hex');
const STARTED = Date.now();
export const setupOpen = (): boolean => Date.now() - STARTED < 15 * 60_000;

export const users = () => readUsers(appsPath());
export const passkeys = () => readPasskeys(appsPath());
export const secret = () => secretOf(appsPath());

const secured = (url: URL, request: Request): boolean => url.protocol === 'https:' || request.headers.get('x-forwarded-proto') === 'https';

export function startSession(cookies: AstroCookies, name: string, url: URL, request: Request): void {
  cookies.set(COOKIE, sessionToken(name), { httpOnly: true, sameSite: 'lax', secure: secured(url, request), path: '/', maxAge: 30 * 24 * 60 * 60 });
}

export function holdChallenge(cookies: AstroCookies, challenge: string, url: URL, request: Request): void {
  cookies.set(CHALLENGE_COOKIE, challenge, { httpOnly: true, sameSite: 'lax', secure: secured(url, request), path: '/', maxAge: 300 });
}
export const installed = async (): Promise<boolean> => hasAdmin(await users());
export const required = async (): Promise<boolean> => import.meta.env.PROD || (await installed());

export const sessionToken = (name: string, now = new Date()): string => issue(secretOf(appsPath()), name, now);
export const signedInAs = (cookie: string | undefined, now = new Date()): string | null => who(secretOf(appsPath()), cookie, now);

export async function passkeyOwner(cookies: AstroCookies, input: { invite?: string; setup?: string; recover?: { name: string; code: string } }): Promise<{ name: string; first: boolean } | null> {
  const known = await users();
  if (input.recover) return sameCode(RECOVERY, input.recover.code) && roleOf(known, input.recover.name) ? { name: input.recover.name, first: false } : null;
  if (input.setup !== undefined) return !hasAdmin(known) && setupOpen() && validName(input.setup) ? { name: input.setup, first: true } : null;
  const name = input.invite ? inviteName(secret(), input.invite, await passkeys(), new Date()) : signedInAs(cookies.get(COOKIE)?.value);
  return name && roleOf(known, name) ? { name, first: false } : null;
}
