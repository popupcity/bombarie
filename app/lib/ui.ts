import { cardFace, focus, looks } from '@popupcity/ui/src/components/looks.ts';
import type { Status } from '../../src/calendar.ts';
import type { Platform } from '../../src/types.ts';

export const brand = 'bombarie';
export const brandName = 'Bombarie';

export const CARET = 'transition-[rotate] in-aria-expanded:rotate-180';

export const OVERLAY =
  'origin-top -translate-y-1 scale-98 opacity-0 ease-leave open:ease-pop transition-[opacity,scale,translate,overlay,display] transition-discrete open:translate-y-0 open:scale-100 open:opacity-100 starting:open:-translate-y-1 starting:open:scale-98 starting:open:opacity-0';
export const DIALOG = `${OVERLAY} backdrop:opacity-0 backdrop:ease-leave open:backdrop:ease-pop backdrop:transition-[opacity,overlay,display] backdrop:transition-discrete open:backdrop:opacity-100 starting:open:backdrop:opacity-0`;

export const FLOAT = `${OVERLAY} rounded-xl bg-surface text-sm text-ink shadow-float ring-1 ring-line ring-inset`;
export const MENU = `${FLOAT} p-2`;
export const PANEL = `${FLOAT} p-4`;
const ROW = 'flex min-h-10 w-full cursor-pointer items-center gap-3 rounded-lg px-3 text-left text-sm focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-ink';

export const MENU_ITEM = `${ROW} transition hover:bg-(--tone-hover)`;

export const NAV_ITEM = `${ROW} transition not-aria-[current=page]:hover:bg-(--tone-hover)`;

export const jsonForScript = (value: unknown): string =>
  JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');

export const postHref = (id: string): string => {
  const [folder = '', file = ''] = id.split('/');
  return `/posts/${encodeURIComponent(folder)}/${encodeURIComponent(file.replace(/\.md$/, ''))}`;
};

export const STATUS_TONE: Record<Status, string> = {
  posted: 'ok',
  planned: 'info',
  posting: 'info',
  draft: 'warn',
  reminded: 'manual',
  late: 'bad',
  failed: 'bad',
  unconfirmed: 'bad',
  deleted: 'paper'
};

export const TINTED = 'bg-(--tone-soft) text-(--tone-text)';

export const segmentLook = (platform: string, kind: string): { class: string | undefined; tone: string | undefined } =>
  platform === 'linkedin' && (kind === 'mention' || kind === 'link') ? { class: 'font-semibold text-linkedin', tone: undefined } : { class: SEGMENT_CLASS[kind], tone: SEGMENT_TONE[kind] };

const SEGMENT_CLASS: Record<string, string> = {
  text: '',
  mention: 'text-(--tone-text)',
  username: 'text-(--tone-text)',
  plain: 'underline decoration-dotted underline-offset-4',
  unknown: 'text-(--tone-text) ring-1 ring-(--tone-text) ring-inset rounded-sm px-1'
};

const SEGMENT_TONE: Record<string, string> = { mention: 'info', username: 'info', unknown: 'bad' };

export function cardActions(card: { status: Status; url?: string }) {
  if (card.url !== undefined) return { toggles: null, movable: false, removable: false, any: false };
  const toggles = card.status === 'draft' ? { action: 'plan', label: 'Plan' } : card.status === 'planned' || card.status === 'reminded' ? { action: 'draft', label: 'Back to draft' } : null;
  const movable = ['draft', 'planned', 'late', 'reminded'].includes(card.status);
  const removable = !['posting', 'unconfirmed'].includes(card.status);
  return { toggles, movable, removable, any: toggles !== null || movable || removable };
}

export const quiet = { 'data-bwignore': true, 'data-1p-ignore': true, 'data-lpignore': 'true', autocomplete: 'off' };

export const SCHEME_COOKIE = 'bombarie_scheme';

export const RAIL_COOKIE = 'bombarie_rail';

export interface Tip {
  title: string;
  total?: string;
  rows: { fill: string; channel: { label: string; platform: Platform; avatar?: string | undefined }; value: string; change?: number | undefined }[];
}

export interface Colour {
  fill: string;
  stroke: string;
}

const shades = (...pairs: [string, string][]): Colour[] => pairs.map(([fill, stroke]) => ({ fill, stroke }));

const COLOURS: Record<Platform, Colour[]> = {
  instagram: shades(['fill-chart-instagram', 'stroke-chart-instagram'], ['fill-chart-instagram-light', 'stroke-chart-instagram-light']),
  facebook: shades(['fill-chart-facebook', 'stroke-chart-facebook'], ['fill-chart-facebook-light', 'stroke-chart-facebook-light']),
  linkedin: shades(['fill-chart-linkedin', 'stroke-chart-linkedin'], ['fill-chart-linkedin-light', 'stroke-chart-linkedin-light']),
  substack: shades(['fill-chart-substack', 'stroke-chart-substack'], ['fill-chart-substack-light', 'stroke-chart-substack-light']),
  threads: shades(['fill-ink', 'stroke-ink'], ['fill-ink-faint', 'stroke-ink-faint']),
  bluesky: shades(['fill-chart-bluesky', 'stroke-chart-bluesky'], ['fill-chart-bluesky-light', 'stroke-chart-bluesky-light']),
  x: shades(['fill-ink', 'stroke-ink']),
  website: shades(['fill-ink-soft', 'stroke-ink-soft'])
};

export function channelColours(channels: { name: string; platform: Platform }[]): Map<string, Colour> {
  const used = new Map<Platform, number>();
  return new Map(
    channels.map(({ name, platform }) => {
      const nth = used.get(platform) ?? 0;
      used.set(platform, nth + 1);
      return [name, COLOURS[platform][nth % COLOURS[platform].length]!];
    })
  );
}

export const schemeOf = (value: string | undefined): 'light' | 'dark' | undefined => (value === 'light' || value === 'dark' ? value : undefined);

export const HTML_CLASS = 'scheme-light-dark data-[scheme=light]:scheme-light data-[scheme=dark]:scheme-dark scroll-smooth bg-page';

export const plannedText = (manual: boolean, ago = 0): string => {
  if (!manual) return 'Posts by itself at the date.';
  if (ago <= 0) return 'You get a reminder at the date.';
  return ago <= 24 * 60 * 60_000 ? 'That time has passed: the reminder comes right away.' : 'That time has passed, so no reminder comes.';
};

export const VISIBLE_CHIPS = 3;
export const SWAPPED = 'bombarie:swapped';

export const INITIAL = 'grid shrink-0 place-items-center rounded-lg bg-track text-sm text-ink-soft';
export const initialOf = (name: string): string => name.charAt(0).toUpperCase() + name.slice(1, 2).toLowerCase();

export const STATIC_CHIP = 'inline-flex h-(--control-md) items-center gap-3 rounded-lg bg-surface pr-4 text-sm ring-1 ring-line ring-inset';

export const FADE_BELOW = 'after:pointer-events-none after:absolute after:inset-x-0 after:top-full after:h-8 after:bg-linear-to-b after:from-page after:to-transparent';

export const FADE_ABOVE = 'before:pointer-events-none before:absolute before:inset-x-0 before:bottom-full before:h-8 before:bg-linear-to-t before:from-page before:to-transparent';

const DOT_ORDER = ['bad', 'info', 'warn', 'manual', 'ok', 'feed'];

export const dotTones = (tones: string[]): string[] =>
  tones
    .filter((tone) => DOT_ORDER.includes(tone))
    .sort((a, b) => DOT_ORDER.indexOf(a) - DOT_ORDER.indexOf(b))
    .slice(0, 3);

export const dotClass = (tone: string): string => `size-1 rounded-full ${tone === 'feed' ? 'bg-ink-faint' : 'bg-(--tone)'}`;

export const OUTLINE_FIT = `transition h-10 cursor-pointer rounded-lg ${looks.outline} ${focus}`;
export const OUTLINE = `${OUTLINE_FIT} px-6`;
export const FILLED = `transition h-10 cursor-pointer rounded-lg px-6 ${looks.solid} hover:opacity-(--hover-opacity) ${focus}`;

export const CARD_HEADING = `text-xl ${cardFace}`;
export const MONTH_HEADING = 'text-2xl [font-family:var(--font-heading)] [font-weight:var(--weight-heading)] [letter-spacing:var(--tracking-heading,0)] [text-transform:var(--transform-heading,none)]';

export const SEGMENTS = 'inline-flex h-10 rounded-lg text-sm ring-1 ring-line ring-inset';
export const SEGMENT = 'transition inline-flex h-full cursor-pointer items-center gap-2 rounded-lg px-4 text-ink-soft not-aria-pressed:not-aria-[current=page]:hover:bg-(--tone-hover) aria-pressed:bg-surface aria-pressed:text-ink aria-pressed:ring-1 aria-pressed:ring-line-strong aria-pressed:ring-inset aria-[current=page]:bg-surface aria-[current=page]:text-ink aria-[current=page]:ring-1 aria-[current=page]:ring-line-strong aria-[current=page]:ring-inset';

export interface By {
  name: string;
  said: string;
}
export const byWhom = (name: string | undefined, said: string): By | undefined => (name ? { name, said: `${said} by ${name}` } : undefined);
export const BY_PHOTO = `size-8 ${INITIAL}`;

export const FIELD = 'rounded-lg bg-surface p-4 md:p-6 leading-7 ring-1 ring-line ring-inset read-only:caret-transparent focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-ink read-only:focus-visible:outline-0';
export const BOX = 'flex cursor-text has-[textarea:read-only]:cursor-default flex-col gap-8 rounded-lg bg-surface p-4 md:p-6 ring-1 ring-line ring-inset has-[textarea:not(:read-only):focus-visible]:outline-2 has-[textarea:not(:read-only):focus-visible]:outline-offset-0 has-[textarea:not(:read-only):focus-visible]:outline-ink';
export const BANDS = 'flex cursor-text has-[textarea:read-only]:cursor-default flex-col rounded-lg bg-surface ring-1 ring-line ring-inset has-[textarea:not(:read-only):focus-visible]:outline-2 has-[textarea:not(:read-only):focus-visible]:outline-offset-0 has-[textarea:not(:read-only):focus-visible]:outline-ink';
export const BAND = 'p-4 md:p-6';
export const BOX_TEXT = 'block w-full resize-none field-sizing-content bg-transparent leading-7 outline-none read-only:cursor-default read-only:caret-transparent';
export const BOX_STRIP = 'group/media relative flex cursor-text flex-wrap items-start gap-3';
export const BOX_MEDIA = 'group/media relative grid cursor-text grid-cols-3 items-start gap-3 sm:grid-cols-5 not-has-[li]:flex not-has-[li]:flex-wrap';
export const ADD_TILE = 'transition flex aspect-square cursor-pointer text-sm [font-family:var(--font-control)] [font-weight:var(--weight-control)] flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-line-strong p-2 text-center group-not-has-[li]/media:aspect-auto group-not-has-[li]/media:h-10 group-not-has-[li]/media:w-fit group-not-has-[li]/media:flex-row group-not-has-[li]/media:px-4 group-not-has-[li]/media:py-0 text-ink-soft hover:border-ink-soft hover:text-ink';

export const WEEK_ROW = 'grid grid-cols-7 gap-1';

export const QUIET = 'transition grid shrink-0 cursor-pointer place-items-center rounded-lg text-ink-soft hover:bg-(--tone-hover) hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-ink';

export const CHIP = 'transition inline-flex h-(--control-md) items-center gap-3 rounded-lg text-sm text-ink-soft ring-1 ring-line ring-inset not-aria-pressed:not-aria-[current]:hover:bg-(--tone-hover) aria-[current]:bg-surface aria-[current]:text-ink aria-[current]:ring-line-strong aria-pressed:bg-surface aria-pressed:text-ink aria-pressed:ring-line-strong focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-ink';
