import { startAuthentication, startRegistration } from '@simplewebauthn/browser';

async function post(url: string, body: unknown): Promise<unknown> {
  const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = (await response.json()) as { error?: string };
  if (!response.ok) throw new Error(data.error ?? 'That did not work.');
  return data;
}

export async function signIn(): Promise<void> {
  const optionsJSON = (await post('/login/passkey/options', {})) as Parameters<typeof startAuthentication>[0]['optionsJSON'];
  await post('/login/passkey/verify', { response: await startAuthentication({ optionsJSON }) });
}

export async function register(who: { invite?: string; setup?: string; recover?: { name: string; code: string }; timezone?: string } = {}): Promise<void> {
  const optionsJSON = (await post('/passkey/options', who)) as Parameters<typeof startRegistration>[0]['optionsJSON'];
  await post('/passkey/verify', { ...who, response: await startRegistration({ optionsJSON }) });
}

export const reason = (err: unknown): string => {
  if (err instanceof DOMException && (err.name === 'NotAllowedError' || err.name === 'AbortError')) return 'Cancelled.';
  return err instanceof Error ? err.message : 'That did not work.';
};
