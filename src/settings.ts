import { existsSync, readFileSync } from 'node:fs';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseDocument } from 'yaml';
import { DEFAULT_ZONE, isZone, setZone } from './time.ts';

const fileOf = (root: string): string => join(root, 'settings.yml');

const documentOf = (root: string) => parseDocument(existsSync(fileOf(root)) ? readFileSync(fileOf(root), 'utf8') : '');

export function readZone(root: string): string {
  const found: unknown = documentOf(root).get('timezone');
  return typeof found === 'string' && isZone(found) ? found : DEFAULT_ZONE;
}

export const applyZone = (root: string): void => setZone(readZone(root));

export async function writeZone(root: string, zone: string): Promise<void> {
  if (!isZone(zone)) throw new Error('choose a time zone from the list');
  const document = documentOf(root);
  document.set('timezone', zone);
  await mkdir(root, { recursive: true });
  await writeFile(`${fileOf(root)}.tmp`, String(document));
  await rename(`${fileOf(root)}.tmp`, fileOf(root));
  setZone(zone);
}
