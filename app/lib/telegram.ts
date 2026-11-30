import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { appsPath, readSetting } from '../../src/secrets.ts';
import { telegram } from '../../src/telegram.ts';
import type { ReportDeps } from '../../src/notify.ts';
import type { RunDeps } from '../../src/run.ts';
import { thumbnail } from './thumbnail.ts';
import type { Post } from '../../src/types.ts';

export async function telegramOf(): Promise<{ token: string; chat: string } | null> {
  const token = await readSetting(appsPath(), 'telegramToken');
  const chat = await readSetting(appsPath(), 'telegramChat');
  return token && chat ? { token, chat } : null;
}

const mediaOf = (root: string) => (post: Post, name: string): Promise<Uint8Array> => readFile(join(root, 'posts', post.id.split('/')[0] ?? '', name));

export async function reportingOf(root: string, { store, channels, now }: RunDeps): Promise<(ReportDeps & { media: ReturnType<typeof mediaOf> }) | null> {
  const bot = await telegramOf();
  if (!bot) return null;
  return { store, channels, now, notify: telegram(bot.token, bot.chat), base: (await readSetting(appsPath(), 'publicUrl')) ?? undefined, photo: (post) => thumbnail(root, post), media: mediaOf(root) };
}
