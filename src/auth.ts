import { createHmac, timingSafeEqual } from 'node:crypto';

export function sameCode(known: string, given: string | null | undefined): boolean {
  const a = Buffer.from(known);
  const b = Buffer.from(given ?? '');
  return a.length > 0 && a.length === b.length && timingSafeEqual(a, b);
}

export const SESSION_DAYS = 30;

const mac = (secret: string, text: string): string => createHmac('sha256', secret).update(text).digest('hex');

export function issue(secret: string, name: string, now: Date): string {
  const expires = now.getTime() + SESSION_DAYS * 24 * 60 * 60_000;
  return `${name}.${expires}.${mac(secret, `${name}.${expires}`)}`;
}

export function who(secret: string, token: string | undefined, now: Date): string | null {
  if (!token) return null;
  const [name = '', expires = '', signature = ''] = token.split('.');
  const expected = Buffer.from(mac(secret, `${name}.${expires}`));
  const given = Buffer.from(signature);
  if (name === '' || given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  return Number(expires) > now.getTime() ? name : null;
}

const encode = (text: string): string => Buffer.from(text).toString('base64url');

export function signPayload(secret: string, payload: string, minutes: number, now: Date): string {
  const body = encode(payload);
  const expires = now.getTime() + minutes * 60_000;
  return `${body}.${expires}.${mac(secret, `${body}.${expires}`)}`;
}

export function readPayload(secret: string, token: string | undefined, now: Date): string | null {
  if (!token) return null;
  const [body = '', expires = '', signature = ''] = token.split('.');
  const expected = Buffer.from(mac(secret, `${body}.${expires}`));
  const given = Buffer.from(signature);
  if (body === '' || given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  return Number(expires) > now.getTime() ? Buffer.from(body, 'base64url').toString() : null;
}
