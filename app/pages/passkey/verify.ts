import type { APIRoute } from 'astro';
import { appsPath, writePasskeys } from '../../../src/secrets.ts';
import { finishRegistration, inviteName } from '../../../src/passkeys.ts';
import { roleOf } from '../../../src/users.ts';
import { CHALLENGE_COOKIE, COOKIE, passkeys, secret, signedInAs, startSession, users } from '../../lib/auth.ts';

export const POST: APIRoute = async ({ url, cookies, request }) => {
  const { invite, response } = (await request.json()) as { invite?: string; response: Parameters<typeof finishRegistration>[2] };
  const known = await passkeys();
  const name = invite ? inviteName(secret(), invite, known, new Date()) : signedInAs(cookies.get(COOKIE)?.value);
  const challenge = cookies.get(CHALLENGE_COOKIE)?.value;
  cookies.delete(CHALLENGE_COOKIE, { path: '/' });
  if (!name || !roleOf(await users(), name)) return Response.json({ error: 'This link no longer works.' }, { status: 401 });
  const made = await finishRegistration(secret(), challenge, response, url.origin, url.hostname, new Date()).catch(() => null);
  if (!made) return Response.json({ error: 'The passkey could not be saved. Try again.' }, { status: 400 });
  await writePasskeys(appsPath(), { ...known, [name]: { ...known[name], [made.id]: made.passkey } });
  if (invite) startSession(cookies, name, url, request);
  return Response.json({ ok: true });
};
