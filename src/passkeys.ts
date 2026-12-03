import { generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse } from '@simplewebauthn/server';
import type { AuthenticationResponseJSON, PublicKeyCredentialCreationOptionsJSON, PublicKeyCredentialRequestOptionsJSON, RegistrationResponseJSON } from '@simplewebauthn/server';
import { readPayload, signPayload } from './auth.ts';
import type { Passkey, Passkeys } from './secrets.ts';

const INVITE_MINUTES = 60;
const CHALLENGE_MINUTES = 5;

const count = (passkeys: Passkeys, name: string): number => Object.keys(passkeys[name] ?? {}).length;

export const invite = (secret: string, name: string, passkeys: Passkeys, now: Date): string => signPayload(secret, `invite:${name}:${count(passkeys, name)}`, INVITE_MINUTES, now);

export function inviteName(secret: string, token: string | undefined, passkeys: Passkeys, now: Date): string | null {
  const [kind, name = '', seen = ''] = readPayload(secret, token, now)?.split(':') ?? [];
  return kind === 'invite' && name !== '' && Number(seen) === count(passkeys, name) ? name : null;
}

const challengeOf = (secret: string, token: string | undefined, now: Date): string | null => {
  const payload = readPayload(secret, token, now);
  return payload?.startsWith('challenge:') ? payload.slice('challenge:'.length) : null;
};

export async function startRegistration(secret: string, name: string, passkeys: Passkeys, host: string, now: Date): Promise<{ options: PublicKeyCredentialCreationOptionsJSON; challenge: string }> {
  const options = await generateRegistrationOptions({
    rpName: 'Bombarie',
    rpID: host,
    userName: name,
    excludeCredentials: Object.entries(passkeys[name] ?? {}).map(([id, known]) => ({ id, ...(known.transports && { transports: known.transports }) })),
    authenticatorSelection: { residentKey: 'required', userVerification: 'preferred' }
  });
  return { options, challenge: signPayload(secret, `challenge:${options.challenge}`, CHALLENGE_MINUTES, now) };
}

export async function finishRegistration(secret: string, challenge: string | undefined, response: RegistrationResponseJSON, origin: string, host: string, now: Date): Promise<{ id: string; passkey: Passkey } | null> {
  const expectedChallenge = challengeOf(secret, challenge, now);
  if (!expectedChallenge) return null;
  const verified = await verifyRegistrationResponse({ response, expectedChallenge, expectedOrigin: origin, expectedRPID: host });
  if (!verified.verified) return null;
  const { credential } = verified.registrationInfo;
  return { id: credential.id, passkey: { key: Buffer.from(credential.publicKey).toString('base64url'), counter: credential.counter, ...(credential.transports && { transports: credential.transports }) } };
}

export async function startLogin(secret: string, host: string, now: Date): Promise<{ options: PublicKeyCredentialRequestOptionsJSON; challenge: string }> {
  const options = await generateAuthenticationOptions({ rpID: host, userVerification: 'preferred' });
  return { options, challenge: signPayload(secret, `challenge:${options.challenge}`, CHALLENGE_MINUTES, now) };
}

export async function finishLogin(secret: string, challenge: string | undefined, response: AuthenticationResponseJSON, passkeys: Passkeys, origin: string, host: string, now: Date): Promise<{ name: string; id: string; counter: number } | null> {
  const expectedChallenge = challengeOf(secret, challenge, now);
  const name = Object.keys(passkeys).find((each) => passkeys[each]?.[response.id]);
  const known = name ? passkeys[name]?.[response.id] : undefined;
  if (!expectedChallenge || !name || !known) return null;
  const verified = await verifyAuthenticationResponse({
    response,
    expectedChallenge,
    expectedOrigin: origin,
    expectedRPID: host,
    credential: { id: response.id, publicKey: Buffer.from(known.key, 'base64url'), counter: known.counter, ...(known.transports && { transports: known.transports }) }
  });
  return verified.verified ? { name, id: response.id, counter: verified.authenticationInfo.newCounter } : null;
}
