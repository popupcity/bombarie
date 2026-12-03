import type { APIRoute } from 'astro';
import { appsPath, writePasskeys, writeUsers } from '../../../src/secrets.ts';
import { writeZone } from '../../../src/settings.ts';
import { finishRegistration } from '../../../src/passkeys.ts';
import { CHALLENGE_COOKIE, passkeyOwner, passkeys, secret, startSession, users } from '../../lib/auth.ts';
import { root } from '../../lib/data.ts';

export const POST: APIRoute = async ({ url, cookies, request }) => {
  const { invite, setup, recover, timezone, response } = (await request.json()) as { invite?: string; setup?: string; recover?: { name: string; code: string }; timezone?: string; response: Parameters<typeof finishRegistration>[2] };
  const owner = await passkeyOwner(cookies, { invite, setup, recover });
  const challenge = cookies.get(CHALLENGE_COOKIE)?.value;
  cookies.delete(CHALLENGE_COOKIE, { path: '/' });
  if (!owner) return Response.json({ error: 'This link no longer works.' }, { status: 401 });
  const made = await finishRegistration(secret(), challenge, response, url.origin, url.hostname, new Date()).catch(() => null);
  if (!made) return Response.json({ error: 'The passkey could not be saved. Try again.' }, { status: 400 });
  const known = await passkeys();
  if (owner.first) {
    await writeZone(root, timezone ?? '');
    await writeUsers(appsPath(), { ...(await users()), [owner.name]: 'admin' });
  }
  await writePasskeys(appsPath(), { ...known, [owner.name]: { ...known[owner.name], [made.id]: made.passkey } });
  if (invite || recover || owner.first) startSession(cookies, owner.name, url, request);
  return Response.json({ ok: true });
};
