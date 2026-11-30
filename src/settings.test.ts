import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { applyZone, readZone, writeZone } from './settings.ts';
import { clock, parseDate, ymd, zoneName } from './time.ts';

test('the time zone of the installation is kept with the content and moves every date', async () => {
  const root = await mkdtemp(join(tmpdir(), 'settings-'));
  assert.equal(readZone(root), 'Europe/Amsterdam');
  await writeFile(join(root, 'settings.yml'), '# kept\nother: 1\n');
  await writeZone(root, 'America/New_York');
  assert.equal(await readFile(join(root, 'settings.yml'), 'utf8'), '# kept\nother: 1\ntimezone: America/New_York\n');
  assert.equal(parseDate('2026-11-20T09:00').toISOString(), '2026-11-20T14:00:00.000Z');
  assert.equal(`${ymd(new Date('2026-11-20T03:00:00Z'))} ${clock(new Date('2026-11-20T03:00:00Z'))}`, '2026-11-19 22:00');
  await assert.rejects(writeZone(root, 'Mars/Olympus'), /time zone/);
  assert.equal(readZone(root), 'America/New_York');
  await writeFile(join(root, 'settings.yml'), 'timezone: Asia/Tokyo\n');
  applyZone(root);
  assert.equal(zoneName(), 'Asia/Tokyo');
});
