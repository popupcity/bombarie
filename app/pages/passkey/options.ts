import type { APIRoute } from 'astro';
import { startRegistration } from '../../../src/passkeys.ts';
import { holdChallenge, passkeyOwner, passkeys, secret } from '../../lib/auth.ts';

export const POST: APIRoute = async ({ url, cookies, request }) => {
  const owner = await passkeyOwner(cookies, (await request.json()) as { invite?: string; setup?: string; recover?: { name: string; code: string } });
  if (!owner) return Response.json({ error: 'This link no longer works.' }, { status: 401 });
  const { options, challenge } = await startRegistration(secret(), owner.name, await passkeys(), url.hostname, new Date());
  holdChallenge(cookies, challenge, url, request);
  return Response.json(options);
};
