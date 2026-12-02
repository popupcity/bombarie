import type { APIRoute } from 'astro';
import { fetchPreview } from '../../../src/link-preview.ts';
import { json } from '../../lib/data.ts';

export const POST: APIRoute = async ({ request }) => {
  const { url = '' } = (await request.json().catch(() => ({}))) as { url?: string };
  if (!/^https?:\/\/\S+$/.test(String(url))) return json({ error: 'not a web address' }, 400);
  const found = await fetchPreview(String(url));
  if (!found) return json({ error: 'no preview' }, 404);
  const { image: _image, ...card } = found;
  return json(card);
};
