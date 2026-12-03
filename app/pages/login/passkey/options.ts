import type { APIRoute } from 'astro';
import { holdChallenge, secret } from '../../../lib/auth.ts';
import { startLogin } from '../../../../src/passkeys.ts';

export const POST: APIRoute = async ({ url, cookies, request }) => {
  const { options, challenge } = await startLogin(secret(), url.hostname, new Date());
  holdChallenge(cookies, challenge, url, request);
  return Response.json(options);
};
