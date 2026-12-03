import type { APIRoute } from 'astro';
import { startRegistration, inviteName } from '../../../src/passkeys.ts';
import { roleOf } from '../../../src/users.ts';
import { COOKIE, holdChallenge, passkeys, secret, signedInAs, users } from '../../lib/auth.ts';

export const POST: APIRoute = async ({ url, cookies, request }) => {
  const { invite } = (await request.json()) as { invite?: string };
  const known = await passkeys();
  const name = invite ? inviteName(secret(), invite, known, new Date()) : signedInAs(cookies.get(COOKIE)?.value);
  if (!name || !roleOf(await users(), name)) return Response.json({ error: 'This link no longer works.' }, { status: 401 });
  const { options, challenge } = await startRegistration(secret(), name, known, url.hostname, new Date());
  holdChallenge(cookies, challenge, url, request);
  return Response.json(options);
};
