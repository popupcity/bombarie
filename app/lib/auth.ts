import { issue, who } from '../../src/auth.ts';
import { appsPath, readApp, readPasskeys, readUsers, secretOf } from '../../src/secrets.ts';
import type { AstroCookies } from 'astro';
import { hasAdmin } from '../../src/users.ts';

export const COOKIE = 'bombarie_session';
export const STATE_COOKIE = 'bombarie_oauth';
export const CHALLENGE_COOKIE = 'bombarie_passkey';
export const OPEN = ['/login', '/login/', '/join', '/passkey/', '/setup', '/public/', '/healthz', '/api/telegram'];

const STARTED = Date.now();
export const setupOpen = (): boolean => Date.now() - STARTED < 15 * 60_000;

export const githubApp = () => readApp(appsPath(), 'github');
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
export const installed = async (): Promise<boolean> => (await githubApp()) !== null && hasAdmin(await users());
export const required = async (): Promise<boolean> => import.meta.env.PROD || (await installed());

export const sessionToken = (name: string, now = new Date()): string => issue(secretOf(appsPath()), name, now);
export const signedInAs = (cookie: string | undefined, now = new Date()): string | null => who(secretOf(appsPath()), cookie, now);
