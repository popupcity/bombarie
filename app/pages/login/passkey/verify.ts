import type { APIRoute } from 'astro';
import { appsPath, writePasskeys } from '../../../../src/secrets.ts';
import { finishLogin } from '../../../../src/passkeys.ts';
import { roleOf } from '../../../../src/users.ts';
import { CHALLENGE_COOKIE, passkeys, secret, startSession, users } from '../../../lib/auth.ts';

const refused = Response.json({ error: 'That passkey is not known here.' }, { status: 401 });

export const POST: APIRoute = async ({ url, cookies, request }) => {
  const { response } = (await request.json()) as { response: Parameters<typeof finishLogin>[2] };
  const known = await passkeys();
  const found = await finishLogin(secret(), cookies.get(CHALLENGE_COOKIE)?.value, response, known, url.origin, url.hostname, new Date()).catch(() => null);
  cookies.delete(CHALLENGE_COOKIE, { path: '/' });
  if (!found || !roleOf(await users(), found.name)) return refused;
  await writePasskeys(appsPath(), { ...known, [found.name]: { ...known[found.name], [found.id]: { ...known[found.name]![found.id]!, counter: found.counter } } });
  startSession(cookies, found.name, url, request);
  return Response.json({ ok: true });
};
