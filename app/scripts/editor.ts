import { paintSave } from './saved.ts';
import { icons } from '@popupcity/ui/src/components/icons.ts';
import { readFields, statusOfRaw, withBody, withDate, withImages, withLink, withManual, withStatus, withTitle } from '../../src/frontmatter.ts';
import type { Fields } from '../../src/frontmatter.ts';
import { fromEdit, toEdit } from '../../src/mentions.ts';
import type { Entities, Entity } from '../../src/mentions.ts';
import { preview } from '../../src/preview.ts';
import type { Preview } from '../../src/preview.ts';
import { dateLabel, postsNow, readiness } from '../../src/plan.ts';
import { endsWord, firstUrl, sentence } from '../../src/text.ts';
import { clock, longWhenLabel, parseDate, whenLabel, ymd } from '../../src/time.ts';
import { coverLabel, isDocument, linkExcludesMedia, mediaKind, needsCover } from '../../src/types.ts';
import { pdfCover } from './pdfcover.ts';
import { videoCover } from './videocover.ts';
import { PLATFORM_LABEL, type Platform, type PostStatus } from '../../src/types.ts';
import { ADD_TILE, BAND, BANDS, BOX_TEXT, BY_PHOTO, byWhom, initialOf, plannedText, segmentLook } from '../lib/ui.ts';
import { autocomplete } from './autocomplete.ts';
import { afterText, allMedia, joinThread, splitThread } from '../../src/parts.ts';
import './datepicker.ts';
import { h } from './dom.ts';
import { movable, moving } from './motion.ts';
import { uploadTile } from './uploads.ts';
import { toast, toastAfterReload, working } from './toast.ts';

const SCROLL = 'bombarie.scroll';

function reload(): void {
  sessionStorage.setItem(SCROLL, JSON.stringify({ path: location.pathname, y: scrollY }));
  location.reload();
}

try {
  const kept = JSON.parse(sessionStorage.getItem(SCROLL) ?? 'null') as { path: string; y: number } | null;
  sessionStorage.removeItem(SCROLL);
  if (kept?.path === location.pathname) {
    const back = () => scrollTo({ top: kept.y, behavior: 'instant' });
    back();
    addEventListener('load', back, { once: true });
  }
} catch {
  sessionStorage.removeItem(SCROLL);
}

const MODE_KEY = 'bombarie:editor-mode';
const IMAGE_MIME = 'application/x-bombarie-image';

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const json = <T>(id: string, fallback: string): T => JSON.parse($(id).textContent ?? fallback) as T;

function overdue(iso: string, manual: boolean): string {
  const minutes = Math.round((new Date(iso).getTime() - Date.now()) / 60_000);
  return !manual && minutes < -60 ? 'Overdue. It will be skipped.' : '';
}

function reminderTip(iso: string, stamp: string): { on: boolean; text: string } {
  const minutes = Math.round((new Date(iso).getTime() - Date.now()) / 60_000);
  if (minutes < -1440) return { on: false, text: 'The time has passed, so no reminder is sent.' };
  return { on: true, text: minutes > 0 ? `You get a reminder on ${longWhenLabel(stamp)}.` : 'The reminder is due now.' };
}

type Mode = 'edit' | 'source';

function init(root: HTMLElement) {
  const { folder = '', variant = '', platform = 'linkedin', connection = '', type = '' } = root.dataset;
  const manualOnly = root.dataset.manualOnly !== undefined;
  const byHand = (fields: Fields): boolean => fields.ok && (fields.manual || manualOnly || (connection !== '' && fields.status !== 'planned'));
  const api = `/api/posts/${encodeURIComponent(folder)}/${encodeURIComponent(variant)}`;
  const draftKey = `bombarie:draft:${folder}/${variant}`;
  const entities: Entities = new Map(Object.entries(json<Record<string, Entity>>('entities', '{}')));
  let revision = root.dataset.revision ?? '';
  let due = root.dataset.due ?? '';
  let raw = json<string>('raw', '""');
  let savedRaw = raw;
  let mode: Mode = 'edit';
  let theirs = '';
  let offered: string | null = null;
  let leaving = false;

  let sealed = root.dataset.sealed !== undefined;
  const link = document.getElementById('link') as HTMLInputElement | null;
  const [body, source, date, manual, title] = ['body', 'source', 'date', 'manual', 'title'].map((id) => $(id)) as [
    HTMLTextAreaElement,
    HTMLTextAreaElement,
    HTMLInputElement,
    HTMLInputElement,
    HTMLInputElement
  ];
  const [save, restore, plan, overwrite] = ['save', 'restore', 'plan', 'overwrite'].map((id) => $<HTMLButtonElement>(id)) as [
    HTMLButtonElement,
    HTMLButtonElement,
    HTMLButtonElement,
    HTMLButtonElement
  ];
  const statusButton = document.getElementById('state') as HTMLButtonElement | null;
  const statusOption = (name: string) => document.querySelector<HTMLButtonElement>(`[data-status="${name}"]`);

  const dirty = () => raw !== savedRaw;
  const tell = (text: string, tone: 'ok' | 'bad' | 'warn') => toast(text, tone);
  const whenText = (fields: Fields) => {
    $('date-open').textContent = fields.ok && fields.date ? dateLabel(fields.date, fields.status === 'planned' || plan.dataset.recorded !== undefined, new Date()) : 'Pick a date';
    const stamp = document.getElementById('preview-when');
    if (stamp) stamp.textContent = fields.ok && fields.date ? whenLabel(fields.date) : 'No date yet';
  };
  const plannedInfo = () => {
    const saved = readFields(savedRaw);
    return saved.ok && saved.status === 'planned' && due ? overdue(due, saved.manual) : '';
  };
  const renderReminder = () => {
    const bell = document.getElementById('reminder');
    if (!bell) return;
    const saved = readFields(savedRaw);
    const show = saved.ok && saved.status === 'planned' && saved.manual && due !== '' && root.dataset.reminders !== undefined;
    bell.hidden = !show;
    if (!show || !saved.ok) return;
    const tip = reminderTip(due, saved.date);
    bell.title = tip.text;
    bell.setAttribute('aria-label', tip.text);
    bell.classList.toggle('text-ink-faint', !tip.on);
    bell.querySelector<HTMLElement>('[data-on]')!.hidden = !tip.on;
    bell.querySelector<HTMLElement>('[data-off]')!.hidden = tip.on;
  };

  const own = root.dataset.own ?? '';
  const authors = JSON.parse(root.dataset.authors ?? '[]') as { key: string; name: string; avatar?: string; usable: boolean }[];
  const authorOf = (key: string | undefined) => (key && key !== own ? authors.find((author) => author.key === key) : undefined);
  const replyParts = () => splitThread(readFields(raw).body).slice(1);

  const spans = (segments: Preview['segments']): HTMLElement[] =>
    segments.map((segment) => {
      const look = segmentLook(platform, segment.kind);
      return h('span', { class: look.class, 'data-tone': look.tone, title: segment.kind === 'plain' ? 'posted as plain text' : undefined }, segment.text);
    });

  interface Found {
    title?: string;
    description?: string;
    imageUrl?: string;
  }
  const pictured = () => {
    const fields = readFields(raw);
    return fields.ok && fields.images.length > 0;
  };
  const exclusive = linkExcludesMedia(platform);
  const linkTaken = () => Boolean(link) && link!.value.trim() !== '';
  function lockLink() {
    if (!link) return;
    const withPictures = pictured();
    const withLink = linkTaken();
    document.getElementById('link-band')!.hidden = ((exclusive && withPictures) || sealed) && !withLink;
    for (const field of document.querySelectorAll<HTMLElement>('#link-band [data-link-field]')) field.hidden = sealed;
    const tile = document.getElementById('image-dropzone');
    if (tile) tile.hidden = sealed || (exclusive && withLink && !withPictures);
    for (const card of mainCards()) card.hidden = (exclusive && withPictures) || !card.dataset.valid;
  }
  const mainCards = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('[data-card]:not([data-reply-link-band] [data-card])')];
  async function showCard() {
    const cards = mainCards();
    if (cards.length === 0 || !link) return;
    await fillCards(cards, link.value.trim(), mainTicket, lockLink);
  }
  const mainTicket = { n: 0 };
  async function fillCards(cards: HTMLElement[], address: string, ticket: { n: number }, done: () => void) {
    const valid = /^https?:\/\/\S+$/.test(address);
    const fill = (found: Found, host: string) => {
      for (const card of cards) {
        card.dataset.valid = valid ? '1' : '';
        if (card instanceof HTMLAnchorElement && valid) card.href = address;
        card.querySelector('[data-card-site]')!.textContent = host;
        card.querySelector('[data-card-title]')!.textContent = found.title ?? '';
        const description = card.querySelector('[data-card-description]');
        if (description) description.textContent = found.description ?? '';
        const image = card.querySelector<HTMLImageElement>('[data-card-image]')!;
        image.hidden = !found.imageUrl;
        if (found.imageUrl) image.src = found.imageUrl;
      }
      done();
    };
    if (!valid) return fill({}, '');
    const host = new URL(address).hostname.replace(/^www\./, '');
    fill({}, host);
    const asked = ++ticket.n;
    const response = await fetch('/api/link-preview', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: address }) }).catch(() => null);
    if (!response?.ok || asked !== ticket.n) return;
    fill((await response.json()) as Found, host);
  }

  function renderPreview(result: Preview) {
    document.getElementById('preview-text')?.replaceChildren(...spans(result.segments));
    const comment = document.getElementById('preview-comment') as HTMLTemplateElement | null;
    document.getElementById('preview-replies')?.replaceChildren(
      ...(result.replies ?? []).map((segments, index) => {
        if (!comment) {
          const pictures = replyParts()[index]?.images ?? [];
          return h('li', { class: 'flex flex-col gap-1' }, h('span', { class: 'text-xs text-ink-soft' }, `Reply ${index + 1}`), h('p', { class: 'text-sm break-words whitespace-pre-wrap' }, ...spans(segments)), ...(pictures.length > 0 ? [h('div', { class: 'grid grid-cols-2 gap-1' }, ...pictures.map((name) => (needsCover(name) ? pdfPage(name, 'rounded-lg') : h('img', { 'data-photo': true, src: `/img/${encodeURIComponent(folder)}/${encodeURIComponent(name)}?w=640`, alt: '', class: 'block aspect-square w-full rounded-lg object-cover transition-opacity' }))))] : []));
        }
        const item = comment.content.firstElementChild!.cloneNode(true) as HTMLElement;
        item.querySelector('[data-comment-text]')!.replaceChildren(...spans(segments));
        const wait = replyParts()[index]?.after;
        const when = item.querySelector<HTMLElement>('[data-comment-when]');
        if (wait && when) {
          when.hidden = false;
          item.querySelector('[data-comment-time]')!.textContent = afterText(wait).slice(1);
        }
        const other = authorOf(replyParts()[index]?.by);
        if (other) {
          item.querySelector('[data-comment-name]')!.textContent = other.name;
          const face = item.querySelector('[data-comment-avatar]')!.firstElementChild!;
          face.replaceChildren(other.avatar ? h('img', { src: `/img/${other.avatar}?size=96`, alt: '', class: 'size-full object-cover' }) : other.name.slice(0, 2).toUpperCase());
        }
        return item;
      })
    );
    const count = document.getElementById('preview-count');
    if (count) count.textContent = `${result.length}${result.limit ? `/${result.limit}` : ''} characters`;
    $('preview-notes').replaceChildren(...result.notes.map((note) => h('li', {}, sentence(note))));
  }

  const FIT = 'block h-32 w-auto min-w-24 sm:h-40 max-w-72 object-cover';
  const repairs = new Map<string, Promise<number | null>>();
  const repairCover = (name: string): Promise<number | null> => {
    const known = repairs.get(name);
    if (known) return known;
    const work = (async () => {
      const base = `/img/${encodeURIComponent(folder)}/`;
      const source = await fetch(`${base}${encodeURIComponent(name)}`);
      if (!source.ok) return null;
      const file = new File([await source.blob()], name);
      const cover = await (isDocument(name) ? pdfCover(file) : videoCover(file));
      if (!cover) return null;
      const saved = await fetch(`${base}${encodeURIComponent(`${name}.cover.jpg`)}`, { method: 'PUT', body: cover });
      return saved.ok ? Date.now() : null;
    })().catch(() => null);
    repairs.set(name, work);
    return work;
  };
  const pdfPage = (name: string, extra = '', zoom = false, fit = false) => {
    const fallback = () => h('div', { class: `grid ${fit ? 'size-32 sm:size-40' : zoom ? 'aspect-square w-full' : 'aspect-[3/4] w-full'} place-items-center bg-track p-2 text-center text-xs break-all text-ink-soft ${extra}` }, name);
    const cover = h('img', { src: `/img/${encodeURIComponent(folder)}/${encodeURIComponent(`${name}.cover.jpg`)}?w=640`, alt: '', class: `${fit ? FIT : `block w-full ${zoom ? 'aspect-square object-cover' : 'h-auto object-contain'}`} ${extra}` });
    const url = `/img/${encodeURIComponent(folder)}/${encodeURIComponent(name)}`;
    cover.addEventListener(
      'error',
      () => {
        const stand = fallback();
        cover.replaceWith(stand);
        void repairCover(name).then((made) => {
          if (!made) return;
          cover.src = `${cover.src.split('&v=')[0]}&v=${made}`;
          stand.replaceWith(cover);
        });
      },
      { once: true }
    );
    return h('div', { class: 'relative', ...(zoom && { 'data-full': url, 'data-full-kind': mediaKind(name), 'data-full-set': 'editor' }) }, cover, h('span', { class: 'absolute bottom-2 left-2 rounded-sm bg-veil px-2 py-1 text-xs text-white' }, coverLabel(name)));
  };

  function caption(name: string): HTMLElement {
    const stem = name.replace(/\.[^.]+$/, '');
    const pencil = h('span', { class: 'transition shrink-0 opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 [&>svg]:size-4' });
    pencil.innerHTML = icons.regular['pencil-simple'];
    const label = h('button', { type: 'button', title: 'Rename', 'data-plain': '', class: 'transition group flex h-8 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-sm text-left text-sm text-ink-soft hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-ink' }, h('span', { class: 'truncate' }, name), pencil);
    label.addEventListener('click', () => {
      const input = h('input', {
        value: stem,
        'aria-label': `Rename ${name}`,
        autocomplete: 'off',
        class: 'h-8 w-full min-w-0 rounded-lg bg-surface px-2 text-xs text-ink ring-1 ring-line ring-inset focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-ink'
      });
      let finished = false;
      const back = () => {
        if (!finished) input.replaceWith(label);
        finished = true;
      };
      input.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') back();
        if (event.key === 'Enter') {
          event.preventDefault();
          if (input.value.trim() === '' || input.value === stem) back();
          else {
            finished = true;
            void renameImage(name, input);
          }
        }
      });
      input.addEventListener('blur', back);
      label.replaceWith(input);
      input.focus();
      input.select();
    });
    return label;
  }

  function move(from: number, to: number): void {
    const fields = readFields(raw);
    if (!fields.ok) return;
    const next = [...fields.images];
    next.splice(to, 0, ...next.splice(from, 1));
    setImages(next);
  }

  let dragFrom = -1;
  const dropBar = h('div', { hidden: true, class: 'pointer-events-none absolute z-10 w-0.5 rounded-sm bg-ink' });
  $('images').append(dropBar);
  const slotAt = (event: DragEvent): { slot: number; rect: DOMRect } | null => {
    const tiles = [...$('image-list').children] as HTMLElement[];
    let best = -1;
    let nearest = Infinity;
    tiles.forEach((tile, i) => {
      const r = tile.getBoundingClientRect();
      const dx = Math.max(r.left - event.clientX, 0, event.clientX - r.right);
      const dy = Math.max(r.top - event.clientY, 0, event.clientY - r.bottom);
      if (dx * dx + dy * dy < nearest) {
        nearest = dx * dx + dy * dy;
        best = i;
      }
    });
    if (best < 0) return null;
    const rect = (tiles[best]!.querySelector('[data-full]') ?? tiles[best]!).getBoundingClientRect();
    return { slot: best + (event.clientX > rect.left + rect.width / 2 ? 1 : 0), rect };
  };
  $('image-list').addEventListener('dragover', (event) => {
    if (!event.dataTransfer?.types.includes(IMAGE_MIME)) return;
    event.preventDefault();
    const at = slotAt(event);
    if (!at) return;
    const parent = $('images').getBoundingClientRect();
    const after = event.clientX > at.rect.left + at.rect.width / 2;
    dropBar.style.left = `${(after ? at.rect.right + 8 : at.rect.left - 8) - parent.left - 1}px`;
    dropBar.style.top = `${at.rect.top - parent.top}px`;
    dropBar.style.height = `${at.rect.height}px`;
    dropBar.hidden = false;
  });
  $('image-list').addEventListener('dragleave', (event) => {
    if (!$('image-list').contains(event.relatedTarget as Node | null)) dropBar.hidden = true;
  });
  $('image-list').addEventListener('drop', (event) => {
    if (!event.dataTransfer?.types.includes(IMAGE_MIME)) return;
    event.preventDefault();
    event.stopPropagation();
    dropBar.hidden = true;
    const at = slotAt(event);
    if (!at || dragFrom < 0) return;
    const to = at.slot > dragFrom ? at.slot - 1 : at.slot;
    if (to !== dragFrom) move(dragFrom, to);
  });

  async function renameImage(name: string, input: HTMLInputElement) {
    const stem = name.replace(/\.[^.]+$/, '');
    if (dirty()) {
      input.value = stem;
      toast('Save your changes first, then rename the file.', 'warn');
      return;
    }
    const response = await fetch(`/img/${encodeURIComponent(folder)}/${encodeURIComponent(name)}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: input.value }) });
    const data = (await response.json()) as { name?: string; error?: string };
    if (!response.ok) {
      input.value = stem;
      const fields = readFields(raw);
      const taken = fields.ok && unused(allMedia(fields.images, fields.body)).some((other) => data.error?.startsWith(`${other} `));
      toast(`${sentence(data.error ?? 'The file could not be renamed')}${taken ? ' It is among the unused files.' : ''}`, 'bad');
      return;
    }
    toastAfterReload(sentence(`Renamed to ${data.name}`), 'ok');
    leaving = true;
    reload();
  }

  const unusedMenu = document.getElementById('unused-menu');
  const sizes = JSON.parse(unusedMenu?.dataset.sizes ?? '{}') as Record<string, { width?: number; height?: number }>;
  const library = new Set<string>(JSON.parse(unusedMenu?.dataset.files ?? '[]') as string[]);
  const unused = (names: string[]): string[] => [...library].filter((name) => !names.includes(name));

  let left: string[] = [];
  let unusedFor: Element | undefined;
  const usable = (reply: Element | undefined): string[] => (reply ? left.filter((name) => !isDocument(name)) : left);
  const thumbSrc = (name: string, width: number) => `/img/${encodeURIComponent(folder)}/${encodeURIComponent(needsCover(name) ? `${name}.cover.jpg` : name)}?w=${width}`;

  function renderUnused(names: string[] | null) {
    if (!unusedMenu) return;
    left = names ? unused(names) : [];
    const replyMedia = [...(replyBox?.querySelectorAll('[data-box-media] label') ?? [])].map((label) => [label.parentElement!, label.closest('[data-reply]')!] as const);
    for (const [media, reply] of [[$('images'), undefined], ...replyMedia] as const) {
      const found = usable(reply);
      let trigger = media.querySelector<HTMLButtonElement>(':scope > [data-unused-trigger]');
      if (found.length === 0) {
        trigger?.remove();
        continue;
      }
      if (!trigger) {
        trigger = h('button', { type: 'button', 'data-unused-trigger': true, popovertarget: 'unused-menu', title: 'Files of this post that are not used', class: `${ADD_TILE} ${media.id === 'images' ? 'size-32 sm:size-40' : ''} focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-ink` }) as HTMLButtonElement;
        trigger.addEventListener('click', () => openUnused(reply));
        media.append(trigger);
      }
      const icon = h('span', { 'aria-hidden': 'true', class: 'inline-block size-5 shrink-0 [&>svg]:size-full' });
      icon.innerHTML = icons.regular.images;
      trigger.replaceChildren(icon, h('span', {}, `${found.length} unused`));
    }
    if (unusedMenu.matches(':popover-open')) fillUnused();
  }

  function openUnused(reply: Element | undefined) {
    unusedFor = reply;
    fillUnused();
  }

  function fillUnused() {
    const found = usable(unusedFor);
    if (found.length === 0) unusedMenu?.hidePopover();
    const template = $<HTMLTemplateElement>('unused-tile');
    $('unused-list').replaceChildren(
      ...found.map((name) => {
        const tile = template.content.firstElementChild!.cloneNode(true) as HTMLElement;
        const thumbnail = tile.querySelector<HTMLImageElement>('[data-unused-thumb]')!;
        if (sizes[name]?.width) Object.assign(thumbnail, sizes[name]);
        thumbnail.src = thumbSrc(name, 256);
        const label = tile.querySelector<HTMLElement>('[data-unused-label]')!;
        label.hidden = !needsCover(name);
        if (needsCover(name)) label.textContent = coverLabel(`${name}.cover.jpg`);
        const add = tile.querySelector<HTMLElement>('[data-use-image]')!;
        const remove = tile.querySelector<HTMLElement>('[data-open]')!;
        add.dataset.useImage = name;
        remove.dataset.value = name;
        for (const [button, verb] of [[add, 'Add'], [remove, 'Delete']] as const) {
          button.title = `${verb} ${name}`;
          button.setAttribute('aria-label', `${verb} ${name}`);
        }
        return tile;
      })
    );
  }

  const fileUrl = (name: string) => `/img/${encodeURIComponent(folder)}/${encodeURIComponent(name)}`;
  const thumbOf = (name: string, fit = false) =>
    needsCover(name)
      ? pdfPage(name, 'cursor-zoom-in rounded-lg ring-1 ring-line', true, fit)
      : h('img', { 'data-photo': true, ...sizes[name], src: `${fileUrl(name)}?w=512`, alt: '', 'data-full': fileUrl(name), 'data-full-set': 'editor', class: `${fit ? FIT : 'block aspect-square w-full object-cover'} cursor-zoom-in rounded-lg ring-1 ring-line transition-opacity` });

  function tileOf(name: string, index: number, count: number, moveTo: (from: number, to: number) => void, removeAt: (index: number) => void, fit = false): HTMLElement {
    const tile = $<HTMLTemplateElement>('image-tile').content.firstElementChild!.cloneNode(true) as HTMLElement;
    if (fit) tile.classList.add('w-fit', 'max-w-full', 'overflow-hidden', '[&>:last-child]:w-0', '[&>:last-child]:min-w-full');
    tile.querySelector('[data-tile-thumb]')!.replaceWith(thumbOf(name, fit));
    tile.querySelector('[data-tile-name]')!.replaceWith(caption(name));
    const previous = tile.querySelector<HTMLButtonElement>('[data-tile-prev]');
    const following = tile.querySelector<HTMLButtonElement>('[data-tile-next]');
    if (previous) previous.disabled = index === 0;
    if (following) following.disabled = index === count - 1;
    previous?.addEventListener('click', () => moveTo(index, index - 1));
    following?.addEventListener('click', () => moveTo(index, index + 1));
    tile.querySelector('[data-tile-remove]')?.addEventListener('click', () => removeAt(index));
    return tile;
  }

  const replyImages = new WeakMap<Element, string[]>();
  const imagesOf = (wrapper: Element): string[] => replyImages.get(wrapper) ?? [];

  function setReplyImages(wrapper: Element, names: string[]) {
    replyImages.set(wrapper, names);
    paintReplyMedia(wrapper);
    commitBody();
    renderImages(readFields(raw));
  }

  function paintReplyMedia(wrapper: Element) {
    const names = imagesOf(wrapper);
    const band = wrapper.querySelector<HTMLElement>('[data-reply-link-band]');
    if (band) band.hidden = names.length > 0;
    const add = wrapper.querySelector<HTMLElement>('[data-box-media] > label');
    if (add) add.hidden = (wrapper as HTMLElement).dataset.sealed !== undefined;
    const reordered = (from: number, to: number) => {
      const next = [...names];
      next.splice(to, 0, ...next.splice(from, 1));
      setReplyImages(wrapper, next);
    };
    wrapper.querySelector('[data-list]')?.replaceChildren(...names.map((name, index) => tileOf(name, index, names.length, reordered, (at) => setReplyImages(wrapper, names.filter((_, position) => position !== at)), true)));
    lockTiles(wrapper);
  }

  function renderImages(fields: Fields) {
    lockLink();
    const names = fields.ok ? fields.images : [];
    renderUnused(fields.ok ? allMedia(names, fields.body) : null);
    $('image-list').replaceChildren(
      ...names.map((name, index) => {
        const tile = tileOf(name, index, names.length, move, (at) => {
          const current = readFields(raw);
          if (current.ok) setImages(current.images.filter((_, position) => position !== at));
        }, true);
        const handle = tile.querySelector<HTMLElement>('[data-full]')!;
        handle.draggable = true;
        handle.addEventListener('dragstart', (event) => {
          event.dataTransfer?.setData(IMAGE_MIME, String(index));
          if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
          dragFrom = index;
          tile.classList.add('opacity-(--dim)');
        });
        handle.addEventListener('dragend', () => {
          tile.classList.remove('opacity-(--dim)');
          dropBar.hidden = true;
        });
        return tile;
      })
    );
    lockMedia();
    const picture = (name: string) => `/img/${encodeURIComponent(folder)}/${encodeURIComponent(name)}?w=640`;
    $('preview-images').replaceChildren(
      ...names.map((name) =>
        needsCover(name)
          ? h('li', {}, pdfPage(name))
          : type === 'story'
          ? h('li', { class: 'relative' }, h('img', { src: picture(name), alt: '', 'aria-hidden': 'true', class: 'absolute inset-0 size-full scale-125 object-cover blur-2xl brightness-75' }), h('img', { 'data-photo': true, src: picture(name), alt: '', class: 'transition-opacity relative block size-full object-contain' }))
          : h('li', {}, h('img', { 'data-photo': true, src: picture(name), alt: '', class: platform === 'instagram' ? 'block h-auto max-h-[133.34cqw] min-h-[52cqw] w-full object-cover' : 'block h-auto w-full object-cover' }))
      )
    );
    $('preview-images').hidden = names.length === 0;
    syncSlides();
  }

  let slide = 0;
  function syncSlides() {
    const list = document.getElementById('preview-images');
    if (!list) return;
    const items = [...list.children] as HTMLElement[];
    slide = Math.min(slide, Math.max(items.length - 1, 0));
    items.forEach((item, index) => (item.hidden = index !== slide));
    const many = items.length > 1;
    const count = document.getElementById('slide-count');
    const dots = document.getElementById('slide-dots');
    if (count) {
      count.hidden = !many;
      count.textContent = `${slide + 1}/${items.length}`;
    }
    if (dots) {
      dots.hidden = !many;
      dots.replaceChildren(...items.map((_, index) => h('span', { class: `size-2 rounded-full ${index === slide ? 'bg-ink' : 'bg-line-strong'}` })));
    }
    for (const button of document.querySelectorAll<HTMLElement>('[data-slide]')) {
      button.hidden = !many || (button.dataset.slide === '-1' ? slide === 0 : slide === items.length - 1);
    }
  }
  document.addEventListener('click', (event) => {
    const button = (event.target as Element).closest<HTMLElement>('[data-slide]');
    if (!button) return;
    slide += Number(button.dataset.slide);
    syncSlides();
  });

  const setImages = (names: string[]) => {
    edit(withImages(raw, names));
    renderImages(readFields(raw));
  };

  async function addImages(files: File[], reply?: Element) {
    const added: string[] = [];
    const failed: string[] = [];
    const strip = reply?.querySelector<HTMLElement>('[data-list]') ?? $('image-list');
    const tiles = files.map((file) => uploadTile(strip, file.name));
    for (const [index, file] of files.entries()) {
      const tile = tiles[index];
      tile?.state('uploading…');
      try {
        const response = await fetch(`/img/${encodeURIComponent(folder)}/${encodeURIComponent(file.name)}`, { method: 'PUT', body: file });
        const data = (await response.json()) as { name?: string; error?: string };
        if (response.ok && data.name) {
          added.push(data.name);
          library.add(data.name);
          if (needsCover(data.name)) {
            const cover = await (isDocument(data.name) ? pdfCover(file) : videoCover(file));
            if (cover) await fetch(`/img/${encodeURIComponent(folder)}/${encodeURIComponent(`${data.name}.cover.jpg`)}`, { method: 'PUT', body: cover }).catch(() => null);
          }
        }
        else failed.push(sentence(`${file.name}: ${data.error ?? response.statusText}`));
      } catch {
        failed.push(`${file.name}: no connection to the server.`);
      }
      tile?.remove();
    }
    const fields = readFields(raw);
    if (added.length > 0 && fields.ok && reply) setReplyImages(reply, [...imagesOf(reply), ...added.filter((name) => !imagesOf(reply).includes(name))]);
    else if (added.length > 0 && fields.ok) setImages([...fields.images, ...added.filter((name) => !fields.images.includes(name))]);
    else if (added.length > 0) failed.push('Fix the properties first, then add the images again.');
    if (failed.length > 0) toast(failed.join('; '), 'bad');
    if (added.length === 0) update();
  }

  document.addEventListener('click', (event) => {
    const button = (event.target as Element).closest<HTMLElement>('[data-use-image]');
    if (!button?.dataset.useImage) return;
    const fields = readFields(raw);
    if (!fields.ok) return toast('Fix the properties first, then add the image again.', 'bad');
    const name = button.dataset.useImage;
    unusedMenu?.hidePopover();
    if (unusedFor) setReplyImages(unusedFor, [...imagesOf(unusedFor), name]);
    else if (!fields.images.includes(name)) setImages([...fields.images, name]);
  });

  function problems(lines: string[]) {
    $('problems').replaceChildren(...lines.map((text) => h('p', {}, sentence(text))));
    $('problems').hidden = lines.length === 0;
  }

  function showFields(fields: Fields) {
    if (!fields.ok) return;
    date.value = fields.date;
    title.value = fields.title || title.dataset.fallback || '';
    manual.checked = fields.manual;
    if (link && link.value !== fields.link) {
      link.value = fields.link;
      void showCard();
    }
    const stateLabel = document.getElementById('state-label');
    if (stateLabel && statusButton && plan.dataset.recorded === undefined) {
      stateLabel.textContent = fields.status === 'planned' ? 'Planned' : 'Draft';
      statusButton.dataset.tone = fields.status === 'planned' ? 'info' : 'warn';
    }
    for (const [name, active] of [['draft', fields.status !== 'planned'], ['planned', fields.status === 'planned']] as const) {
      const option = statusOption(name);
      option?.setAttribute('aria-pressed', String(active && plan.dataset.recorded === undefined));
      option?.querySelector('span[aria-hidden]')?.classList.toggle('invisible', !(active && plan.dataset.recorded === undefined));
    }
    plan.hidden = fields.status === 'planned' || plan.dataset.recorded !== undefined;
    whenText(fields);
  }

  function refreshReadiness(fields: Fields, result: Preview) {
    const open = plan.dataset.recorded === undefined;
    const isManual = byHand(fields);
    const reached = fields.ok && fields.date !== '' && parseDate(fields.date).getTime() <= Date.now();
    const hand = isManual && reached && open;
    const due = !hand && fields.ok && open && postsNow({ manual: isManual, connected: !connection, date: fields.date, now: new Date() });
    const immediate = due && fields.ok && fields.status !== 'planned';
    const reason = !open
      ? null
      : fields.ok
      ? readiness({ manual: isManual, date: fields.date, images: fields.images.length, needsImage: platform === 'instagram', immediate, preview: result, connection: isManual ? null : connection || null, now: new Date() })
      : 'Fix the properties first.';
    const blocked = fields.ok && fields.status === 'planned' && reason !== null;
    $('actions').toggleAttribute('data-planned', fields.ok && fields.status === 'planned');
    plan.dataset.mode = due ? 'now' : hand ? 'manual' : 'plan';
    if (hand) {
      plan.replaceChildren('Post', Object.assign(document.createElement('span'), { className: 'inline-block size-[1em] [&>svg]:size-full', innerHTML: icons.regular['arrow-square-out'] }));
    } else plan.textContent = due ? 'Post now' : 'Plan';
    plan.hidden = !open || (fields.ok && fields.status === 'planned' && !due && !hand);
    plan.disabled = due && !immediate ? false : reason !== null;
    const plannedOption = statusOption('planned');
    if (plannedOption) {
      const already = fields.ok && fields.status === 'planned';
      plannedOption.disabled = !already && plan.disabled;
      const hint = plannedOption.querySelector('[data-option-text]');
      const ago = fields.ok && fields.date && !already ? Date.now() - parseDate(fields.date).getTime() : 0;
      if (hint) hint.textContent = plannedOption.disabled && reason ? reason : plannedText(isManual, ago);
    }
    const postedOption = statusOption('posted');
    if (postedOption && fields.ok) postedOption.hidden = !byHand(fields);
    paintSave(save, !dirty());
    save.disabled = !dirty() || blocked;
    const hint = $('hint');
    hint.textContent = reason ?? '';
    hint.hidden = reason === null || !fields.ok;
    hint.dataset.tone = plannedInfo() ? 'bad' : 'warn';
  }

  function renderMode(fields: Fields) {
    const label = document.getElementById('mode-label');
    const open = document.getElementById('mode-open');
    if (!label || !open || !fields.ok) return;
    label.textContent = fields.manual ? 'Manual' : 'Auto';
    open.dataset.tone = fields.manual ? 'manual' : 'ink';
    for (const option of document.querySelectorAll<HTMLElement>('[data-mode]')) {
      const active = (option.dataset.mode === 'manual') === fields.manual;
      option.setAttribute('aria-pressed', String(active));
      option.querySelector<HTMLElement>('[data-icon], span[aria-hidden]')?.classList.toggle('invisible', !active);
    }
  }

  function update() {
    const fields = readFields(raw);
    renderMode(fields);
    const result = preview(fields.body, platform as Platform, entities);
    renderPreview(result);
    $('preview').hidden = result.length === 0 && !(fields.ok && fields.images.length > 0);
    refreshReadiness(fields, result);
    whenText(fields);
    $('source-note').textContent = fields.ok ? '' : sentence(fields.error);
    if (mode === 'source') {
      renderImages(fields);
      if (fields.ok) title.value = fields.title || title.dataset.fallback || '';
    }
    if (dirty()) localStorage.setItem(draftKey, JSON.stringify({ revision, raw }));
    else localStorage.removeItem(draftKey);
    scheduleAutosave();
    refreshRepliesButton();
    renderReminder();
    const showCopy = byHand(fields) && type !== 'story';
    const copyText = document.getElementById('copy-text');
    if (copyText) copyText.hidden = !showCopy;
    body.classList.toggle('pr-8', showCopy);
    const dialogImage = document.getElementById('manual-copy-image');
    if (dialogImage && fields.ok) dialogImage.hidden = fields.images.every(needsCover);
    body.hidden = type === 'story' && fields.ok && !fields.manual;
    $('heading').textContent = title.value.trim() || title.dataset.fallback || '';
  }

  function show(next: Mode) {
    const fields = readFields(raw);
    if (next === 'edit' && !fields.ok) {
      $('source-note').textContent = `Fix the properties first: ${fields.error}`;
      next = 'source';
    }
    if (next === 'edit' && fields.ok) {
      fillBody(fields.body);
      showFields(fields);
      renderImages(fields);
      renderPreview(preview(fields.body, platform as Platform, entities));
    } else source.value = raw;
    mode = next;
    for (const [id, visible] of [['edit-view', mode === 'edit'], ['fields', mode === 'edit'], ['source-view', mode === 'source']] as const) $(id).hidden = !visible;
    for (const m of ['edit', 'source'] as const) $(`mode-${m}`).setAttribute('aria-pressed', String(mode === m));
    localStorage.setItem(MODE_KEY, mode);
    if (mode === 'source') update();
  }

  const edit = (next: string) => {
    raw = next;
    update();
  };

  let sending = false;
  let renameTimer: number | undefined;
  let autosaveTimer: number | undefined;
  let autosaveStopped = false;

  function autosaveable(): boolean {
    const now = readFields(raw);
    const stored = readFields(savedRaw);
    return dirty() && !sending && !autosaveStopped && now.ok && stored.ok && now.status !== 'planned' && stored.status !== 'planned' && root.dataset.posted === undefined && root.dataset.posting === undefined && plan.dataset.recorded === undefined && $('conflict').hidden === true;
  }

  function scheduleAutosave() {
    clearTimeout(autosaveTimer);
    if (autosaveable()) autosaveTimer = window.setTimeout(() => void autosave(), 1000);
  }

  async function autosave() {
    if (!autosaveable()) return;
    await submit(undefined, save, true);
    scheduleAutosave();
  }

  function paintBy(name: string | undefined, status: PostStatus) {
    if (!statusButton || plan.dataset.recorded !== undefined) return;
    const by = byWhom(name, status === 'planned' ? 'Planned' : 'Draft');
    let photo = statusButton.querySelector('[data-by-photo]');
    if (!by) return photo?.remove();
    if (!photo) {
      photo = h('span', { class: BY_PHOTO, 'data-by-photo': '' });
      statusButton.prepend(photo);
    }
    photo.textContent = initialOf(by.name);
    photo.setAttribute('title', by.said);
    photo.setAttribute('aria-label', by.said);
  }

  async function submit(rollback?: string, trigger: HTMLButtonElement = save, quiet = false, rename = false) {
    if (quiet && sending) return;
    while (sending) await new Promise((done) => setTimeout(done, 50));
    if (!dirty() && !rename) return;
    clearTimeout(renameTimer);
    const typed = readFields(raw);
    const saved = readFields(savedRaw);
    if (typed.ok && typed.status === 'planned' && !(saved.ok && saved.status === 'planned') && !manualOnly && connection) raw = withManual(raw, true);
    const text = raw;
    const buttons = [save, plan];
    sending = true;
    if (!quiet) for (const button of buttons) button.disabled = true;
    const done = quiet ? () => {} : working(trigger === plan && plan.dataset.mode !== 'now' ? 'Planning…' : trigger === statusButton ? 'Updating…' : 'Saving…');
    let ok = false;
    try {
      const response = await fetch(api, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ raw: text, revision, sync: !quiet }) });
      const data = (await response.json()) as { folder?: string; by?: string | null; rearmed?: boolean; revision?: string | null; error?: string | null; problems?: string[]; due?: string | null };
      if (response.status === 409) {
        theirs = data.revision ?? '';
        $('conflict').hidden = false;
        overwrite.hidden = rollback !== undefined || theirs === '';
        tell('This file changed elsewhere since you opened it. Your text is kept here.', 'warn');
      } else if (response.status === 422) {
        problems(data.problems ?? []);
        tell(sentence(`Not planned: ${(data.problems ?? []).join('; ')}`), 'bad');
      } else if (!response.ok || !data.revision) {
        tell(sentence(`Not saved: ${data.error ?? response.statusText}`), 'bad');
      } else {
        ok = true;
        $('conflict').hidden = true;
        revision = data.revision;
        due = data.due ?? '';
        savedRaw = text;
        localStorage.removeItem(draftKey);
        autosaveStopped = false;
        if (data.rearmed) document.getElementById('reminder-sent')?.remove();
        paintBy(data.by ?? undefined, statusOfRaw(text));
        if (data.folder && data.folder !== folder) {
          sending = false;
          toastAfterReload('Saved.', 'ok');
          location.replace(`/posts/${encodeURIComponent(data.folder)}/${encodeURIComponent(variant)}`);
          return;
        }
        problems(data.error ? [data.error] : []);
        if (!quiet) toast('Saved.');
      }
    } catch {
      tell('Not saved: no connection to the server.', 'bad');
    }
    sending = false;
    if (!ok && quiet) autosaveStopped = true;
    done();
    if (quiet) {
      const current = readFields(raw);
      refreshReadiness(current, preview(current.body, platform as Platform, entities));
      return;
    }
    for (const button of buttons) button.disabled = false;
    if (!ok && rollback !== undefined) raw = rollback;
    const fields = readFields(raw);
    if (ok || rollback !== undefined) showFields(fields);
    refreshReadiness(fields, preview(fields.body, platform as Platform, entities));
  }

  const change = (status: PostStatus, trigger: HTMLButtonElement) => {
    const before = raw;
    raw = withStatus(raw, status);
    return submit(before, trigger);
  };
  const reset = (next: string) => {
    raw = next;
    show(readFields(raw).ok ? mode : 'source');
    update();
  };

  const replyBox = document.getElementById('replies');
  const replyAreas = (): HTMLTextAreaElement[] => (replyBox ? [...replyBox.querySelectorAll('textarea')] : []);
  const commitBody = () => {
    const first = fromEdit(body.value, entities);
    const later = replyAreas().map((area) => {
      const wrapper = area.closest<HTMLElement>('[data-reply]')!;
      const by = wrapper.dataset.by;
      const after = Number(wrapper.dataset.after) || 0;
      const link = wrapper.querySelector<HTMLInputElement>('[data-reply-link]')?.value.trim();
      return { text: fromEdit(area.value, entities), ...(by && { by }), ...(after > 0 && { after }), images: imagesOf(wrapper), ...(link && { link }) };
    });
    edit(withBody(raw, replyBox ? joinThread([{ text: first }, ...later]) : first));
  };
  let repliesSent = Number(root.dataset.repliesSent ?? 0);
  const replyIds = JSON.parse(root.dataset.replyIds ?? '[]') as string[];
  const replyDialog = document.getElementById('reply-delete') as HTMLDialogElement | null;
  let replyIndex = -1;
  const repliesButton = document.getElementById('post-replies') as HTMLButtonElement | null;
  function paintLock(button: Element | null, on: boolean) {
    if (!button) return;
    button.querySelector<HTMLElement>('[data-lock-on]')!.hidden = !on;
    button.querySelector<HTMLElement>('[data-lock-off]')!.hidden = on;
    const said = on ? 'Locked. Click to edit' : 'Unlocked. Click to lock';
    button.setAttribute('aria-label', said);
    button.setAttribute('title', said);
  }
  function seal(on: boolean) {
    sealed = on;
    for (const field of [body, source, title, link]) if (field) field.readOnly = on;
    $('date-open').toggleAttribute('disabled', on);
    paintLock(document.getElementById('lock'), on);
    lockLink();
    lockMedia();
    if (!on) renderImages(readFields(raw));
  }
  function lockMedia() {
    for (const control of document.querySelectorAll<HTMLElement>('#images [data-unused-trigger], #images [data-tile] button')) if (sealed) control.hidden = true;
    for (const handle of document.querySelectorAll<HTMLElement>('#images [data-full]')) handle.draggable = !sealed;
    for (const trigger of document.querySelectorAll<HTMLElement>('#images [data-unused-trigger]')) if (!sealed) trigger.hidden = false;
  }
  function lockTiles(wrapper: Element) {
    const on = (wrapper as HTMLElement).dataset.sealed !== undefined;
    if (on) for (const button of wrapper.querySelectorAll<HTMLElement>('[data-tile] button')) button.hidden = true;
  }
  function sealReply(wrapper: HTMLElement, on: boolean) {
    if (on) wrapper.dataset.sealed = '';
    else delete wrapper.dataset.sealed;
    const area = wrapper.querySelector('textarea');
    if (area) area.readOnly = on;
    const input = wrapper.querySelector<HTMLInputElement>('[data-reply-link]');
    if (input) {
      input.readOnly = on;
      wrapper.querySelector<HTMLElement>('[data-reply-link-band]')!.hidden = on && input.value === '';
      wrapper.querySelector<HTMLElement>('[data-link-field]')!.hidden = on;
    }
    const media = wrapper.querySelector<HTMLElement>('[data-box-media]');
    const add = media?.querySelector<HTMLElement>(':scope > label');
    if (add) add.hidden = on;
    if (media) media.hidden = on && !media.querySelector('li');
    if (!on) paintReplyMedia(wrapper);
    lockTiles(wrapper);
    paintLock(wrapper.querySelector('[data-lock]'), on);
  }
  const unlockDialog = document.getElementById('unlock') as HTMLDialogElement | null;
  let unlocking: HTMLElement | null = null;
  root.addEventListener('click', (event) => {
    const button = (event.target as Element).closest('[data-lock]');
    if (!button) return;
    const wrapper = button.closest<HTMLElement>('[data-reply]');
    if (!(wrapper ? wrapper.dataset.sealed !== undefined : sealed)) return wrapper ? sealReply(wrapper, true) : seal(true);
    unlocking = wrapper;
    unlockDialog?.showModal();
  });
  document.getElementById('unlock-confirm')?.addEventListener('click', () => {
    unlockDialog?.close();
    if (unlocking) sealReply(unlocking, false);
    else seal(false);
  });
  function lockSentReplies() {
    const lock = (document.getElementById('reply-lock') as HTMLTemplateElement | null)?.content.firstElementChild;
    for (const [index, wrapper] of [...(replyBox?.children ?? [])].entries()) {
      if (index >= repliesSent) continue;
      wrapper.querySelector<HTMLButtonElement>('[popovertarget]')?.setAttribute('disabled', '');
      wrapper.querySelector('[data-reply-delay]')?.setAttribute('disabled', '');
      wrapper.querySelector('textarea')?.classList.replace('pr-22', 'pr-32');
      if (lock && !wrapper.querySelector('[data-lock]')) wrapper.querySelector('[data-box]')?.append(lock.cloneNode(true));
      sealReply(wrapper as HTMLElement, true);
    }
  }
  function refreshRepliesButton() {
    if (!repliesButton) return;
    const waiting = replyAreas().slice(repliesSent).filter((area) => area.value.trim() !== '').length;
    repliesButton.hidden = waiting === 0;
    repliesButton.textContent = waiting > 1 ? `Post ${waiting} replies` : 'Post reply';
  }
  function openReplyDialog(position: number) {
    replyIndex = position;
    const both = document.getElementById('reply-delete-both');
    if (both) both.hidden = !(root.dataset.replyRemote !== undefined && (replyIds[position] ?? '') !== '');
    replyDialog?.showModal();
  }
  async function deleteSentReply(scope: 'both' | 'local') {
    const position = replyIndex;
    replyDialog?.close();
    const stop = working('Deleting…');
    try {
      const response = await fetch(`/api/replies/${encodeURIComponent(folder)}/${encodeURIComponent(variant)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ index: position, scope }) });
      const data = (await response.json()) as { ok: boolean; text: string };
      if (!data.ok) return toast(data.text, 'bad');
      replyIds.splice(position, 1);
      repliesSent -= 1;
      await moving(() => {
        replyBox?.children[position]?.remove();
        commitBody();
      });
      stop();
      await submit();
      toast(data.text);
    } catch {
      toast('Not deleted: no connection to the server.', 'bad');
    } finally {
      stop();
    }
  }
  document.getElementById('reply-delete-local')?.addEventListener('click', () => void deleteSentReply('local'));
  document.getElementById('reply-delete-both')?.addEventListener('click', () => void deleteSentReply('both'));
  let replyCounter = 0;
  const nameOf = (key: string): string => {
    const chosen = authors.find((author) => author.key === key);
    return chosen ? `${chosen.name}${chosen.usable || key === own ? '' : ' (not connected)'}` : key;
  };
  const face = (key: string): Node => document.querySelector<HTMLTemplateElement>(`template[data-face="${key}"]`)?.content.cloneNode(true) ?? document.createTextNode('');

  function paintAuthor(wrapper: HTMLElement) {
    const key = wrapper.dataset.by ?? own;
    const holder = wrapper.querySelector<HTMLElement>('[data-reply-face]')!;
    const after = Number(wrapper.dataset.after) || 0;
    const dot = h('span', { 'aria-hidden': 'true', class: 'inline-block size-[1em] shrink-0 [&>svg]:size-full' });
    dot.innerHTML = icons.bold.dot;
    wrapper.querySelector('[data-reply-name]')!.replaceChildren(nameOf(key), ...(after > 0 ? [dot, afterText(after).slice(1)] : []));
    holder.querySelector('[data-face-image]')!.replaceChildren(face(key));
    wrapper.querySelector('textarea')!.setAttribute('aria-label', `Reply by ${nameOf(key)}`);
    holder.querySelector('button')?.setAttribute('aria-label', `Reply by ${nameOf(key)}, choose another account`);
  }

  function replyFace(): HTMLElement {
    const image = h('span', { 'data-face-image': '', class: 'flex' });
    const button = (document.getElementById('reply-face') as HTMLTemplateElement | null)?.content.firstElementChild?.cloneNode(true) as HTMLElement | undefined;
    button?.prepend(image);
    return h('div', { 'data-reply-face': '', class: 'flex self-start md:row-span-2' }, button ?? image);
  }

  const replyMenu = document.getElementById('reply-menu');
  let menuFor: HTMLElement | null = null;
  document.addEventListener(
    'click',
    (event) => {
      const trigger = (event.target as Element).closest<HTMLElement>('[popovertarget="reply-menu"]');
      if (!trigger || !replyMenu) return;
      menuFor = trigger.closest<HTMLElement>('[data-reply]');
      const current = menuFor ? (menuFor.dataset.by ?? own) : null;
      for (const option of replyMenu.querySelectorAll<HTMLElement>('[data-author]')) {
        option.querySelector('[data-check]')!.classList.toggle('invisible', option.dataset.author !== current);
      }
    },
    true
  );
  for (const option of replyMenu?.querySelectorAll<HTMLElement>('[data-author]') ?? [])
    option.addEventListener('click', () => {
      const key = option.dataset.author ?? own;
      replyMenu?.hidePopover();
      if (!menuFor) return addComment(key);
      if (key === own) delete menuFor.dataset.by;
      else menuFor.dataset.by = key;
      paintAuthor(menuFor);
      commitBody();
    });

  const delayMenu = document.getElementById('delay-menu');
  let delayFor: HTMLElement | null = null;
  function paintDelay(wrapper: HTMLElement) {
    paintAuthor(wrapper);
  }
  document.addEventListener(
    'click',
    (event) => {
      const trigger = (event.target as Element).closest<HTMLElement>('[data-reply-delay]');
      if (!trigger || !delayMenu) return;
      delayFor = trigger.closest<HTMLElement>('[data-reply]');
      const current = Number(delayFor?.dataset.after) || 0;
      for (const option of delayMenu.querySelectorAll<HTMLElement>('[data-after]')) option.querySelector('svg')!.parentElement!.classList.toggle('invisible', Number(option.dataset.after) !== current);
    },
    true
  );
  for (const option of delayMenu?.querySelectorAll<HTMLElement>('[data-after]') ?? [])
    option.addEventListener('click', () => {
      delayMenu?.hidePopover();
      if (!delayFor) return;
      const minutes = Number(option.dataset.after);
      if (minutes > 0) delayFor.dataset.after = String(minutes);
      else delete delayFor.dataset.after;
      paintDelay(delayFor);
      commitBody();
    });

  function addReplyField(text: string, by?: string, images: string[] = [], after = 0, link = ''): HTMLTextAreaElement {
    replyCounter += 1;
    const area = h('textarea', { id: `reply-${replyCounter}`, rows: '4', placeholder: 'Write the reply. Type @ to mention.', 'aria-label': 'Reply', class: `${BOX_TEXT} min-h-16 pr-22 text-lg` }) as HTMLTextAreaElement;
    area.value = text;
    const remove = ($<HTMLTemplateElement>('reply-remove').content.firstElementChild as HTMLElement).cloneNode(true) as HTMLElement;
    remove.addEventListener('click', () => {
      const position = [...(replyBox?.children ?? [])].indexOf(wrapper);
      if (position < repliesSent) return openReplyDialog(position);
      moving(() => {
        wrapper.remove();
        commitBody();
        renderImages(readFields(raw));
      });
    });
    const name = h('p', { 'data-reply-name': '', class: 'flex items-center self-center text-sm text-ink-soft md:self-start' });
    const media = ($('reply-media') as HTMLTemplateElement | null)?.content.firstElementChild?.cloneNode(true) as HTMLElement | undefined;
    const delay = (document.getElementById('reply-delay') as HTMLTemplateElement | null)?.content.firstElementChild?.cloneNode(true) as HTMLElement | undefined;
    media?.classList.add(...BAND.split(' '));
    const linkBand = ($('reply-link') as HTMLTemplateElement | null)?.content.firstElementChild?.cloneNode(true) as HTMLElement | undefined;
    const linkInput = linkBand?.querySelector<HTMLInputElement>('[data-reply-link]');
    if (linkBand && linkInput) {
      linkInput.id = `reply-link-${replyCounter}`;
      linkBand.querySelector('label')?.setAttribute('for', linkInput.id);
      linkInput.value = link;
      linkInput.addEventListener('input', commitBody);
      const card = linkBand.querySelector<HTMLElement>('[data-card]');
      const ticket = { n: 0 };
      const paint = () => card && void fillCards([card], linkInput.value.trim(), ticket, () => (card.hidden = !card.dataset.valid));
      linkInput.addEventListener('change', paint);
      if (link !== '') paint();
      area.addEventListener('input', (event) => {
        const url = firstUrl(area.value);
        if (!url || !endsWord(event) || linkInput.value.trim() !== '' || (wrapper as HTMLElement).dataset.sealed !== undefined || imagesOf(wrapper).length > 0) return;
        linkInput.value = url;
        linkInput.dispatchEvent(new Event('input'));
        linkInput.dispatchEvent(new Event('change'));
      });
    }
    const box = h('div', { 'data-box': true, class: `${BANDS} relative col-span-2 md:col-span-1 md:col-start-2` }, h('div', { class: 'flex flex-col divide-y divide-line' }, h('div', { class: `${BAND} relative` }, area), ...(linkBand ? [linkBand] : []), ...(media ? [media] : [])), remove, ...(delay ? [delay] : []));
    const wrapper = h('div', { 'data-reply': '', class: 'grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2' }, replyFace(), name, box);
    const picker = media?.querySelector('input');
    picker?.addEventListener('change', () => {
      void addImages([...(picker.files ?? [])], wrapper);
      picker.value = '';
    });
    for (const node of media?.querySelectorAll('[id]') ?? []) node.removeAttribute('id');
    replyImages.set(wrapper, images);
    if (by && by !== own) wrapper.dataset.by = by;
    if (after > 0) wrapper.dataset.after = String(after);
    paintDelay(wrapper);
    movable(wrapper, `reply-${replyCounter}`);
    paintAuthor(wrapper);
    replyBox?.append(wrapper);
    paintReplyMedia(wrapper);
    autocomplete(area, 'at', entities, platform);
    area.addEventListener('input', commitBody);
    return area;
  }
  function fillBody(text: string) {
    if (!replyBox) {
      body.value = toEdit(text, entities, platform);
      return;
    }
    const [first, ...later] = splitThread(text);
    body.value = toEdit(first?.text ?? '', entities, platform);
    replyBox.replaceChildren();
    for (const part of later) addReplyField(toEdit(part.text, entities, platform), part.by, part.images, part.after, part.link);
    lockSentReplies();
  }
  body.addEventListener('input', commitBody);
  body.addEventListener('input', (event) => {
    const url = firstUrl(body.value);
    if (!link || sealed || !url || !endsWord(event) || linkTaken() || (exclusive && pictured())) return;
    link.value = url;
    link.dispatchEvent(new Event('input'));
    link.dispatchEvent(new Event('change'));
  });
  function addComment(by?: string) {
    moving(() => {
      const area = addReplyField('', by);
      commitBody();
      renderImages(readFields(raw));
      area.focus();
    });
  }
  const addReply = document.getElementById('add-reply');
  if (addReply?.parentElement) movable(addReply.parentElement, 'reply-add');
  addReply?.addEventListener('click', () => {
    if (!replyMenu) addComment();
  });
  repliesButton?.addEventListener('click', () => {
    void (async () => {
      const stop = working('Posting the reply…');
      await submit();
      if (!dirty()) {
        await postAction('post-replies');
        reload();
        return;
      }
      stop();
    })();
  });
  source.addEventListener('input', () => edit(source.value));
  title.addEventListener('input', () => readFields(raw).ok && edit(withTitle(raw, title.value)));
  title.addEventListener('change', () => {
    clearTimeout(renameTimer);
    renameTimer = window.setTimeout(async () => {
      while (sending) await new Promise((done) => setTimeout(done, 50));
      const now = readFields(raw);
      if (!now.ok || now.status === 'planned' || plan.dataset.recorded !== undefined || !$('conflict').hidden) return;
      clearTimeout(autosaveTimer);
      void submit(undefined, save, false, true);
    }, 300);
  });
  date.addEventListener('input', () => edit(withDate(raw, date.value)));
  link?.addEventListener('input', () => {
    if (readFields(raw).ok) edit(withLink(raw, link.value));
    lockLink();
  });
  link?.addEventListener('change', () => void showCard());
  void showCard();
  if (sealed) seal(true);
  manual.addEventListener('input', () => edit(withManual(raw, manual.checked)));
  for (const option of document.querySelectorAll<HTMLElement>('[data-mode]')) {
    option.addEventListener('click', () => {
      manual.checked = option.dataset.mode === 'manual';
      manual.dispatchEvent(new Event('input'));
      document.getElementById('mode-menu')?.hidePopover();
    });
  }
  autocomplete(body, 'at', entities, platform);
  autocomplete(source, 'wiki', entities, platform);

  const input = $<HTMLInputElement>('image-input');
  input.addEventListener('change', () => {
    void addImages([...(input.files ?? [])]);
    input.value = '';
  });
  const zone = document.getElementById('image-dropzone');
  let depth = 0;
  const carriesFiles = (event: DragEvent) => event.dataTransfer?.types.includes('Files') ?? false;
  root.addEventListener('dragenter', (event) => {
    if (mode !== 'edit' || !carriesFiles(event)) return;
    depth += 1;
    zone?.setAttribute('data-active', '');
  });
  root.addEventListener('dragleave', (event) => {
    if (!carriesFiles(event)) return;
    depth = Math.max(0, depth - 1);
    if (depth === 0) zone?.removeAttribute('data-active');
  });
  root.addEventListener('dragover', (event) => {
    if (mode === 'edit' && carriesFiles(event)) event.preventDefault();
  });
  const replyTarget = (from: Element | null): Element | undefined => {
    const wrapper = from?.closest('[data-reply]');
    return wrapper?.querySelector('[data-box-media] label') ? wrapper : undefined;
  };
  const addTo = (files: File[], reply: Element | undefined) => sealed || (!reply && exclusive && linkTaken()) ? undefined : void addImages(reply ? files.filter((file) => file.type !== 'application/pdf') : files, reply);
  const droppable = (file: File): boolean => file.type.startsWith('image/') || $<HTMLInputElement>('image-input').accept.split(',').includes(file.type);
  root.addEventListener('drop', (event) => {
    depth = 0;
    zone?.removeAttribute('data-active');
    if (mode !== 'edit') return;
    event.preventDefault();
    const files = [...(event.dataTransfer?.files ?? [])].filter(droppable);
    if (files.length > 0) addTo(files, replyTarget(event.target as Element));
  });
  document.addEventListener('paste', (event) => {
    if (mode !== 'edit') return;
    const pasted = [...(event.clipboardData?.files ?? [])].filter(droppable);
    if (pasted.length === 0) return;
    event.preventDefault();
    addTo(pasted, replyTarget(document.activeElement));
  });

  const pictures = (): string[] => {
    const fields = readFields(raw);
    return fields.ok ? fields.images.filter((name) => !needsCover(name)) : [];
  };
  const pictureFile = async (name: string): Promise<File> => {
    const blob = await (await fetch(`/img/${encodeURIComponent(folder)}/${encodeURIComponent(name)}`)).blob();
    return new File([blob], name, { type: blob.type });
  };
  const asPng = async (blob: Blob): Promise<Blob> => {
    if (blob.type === 'image/png') return blob;
    const bitmap = await createImageBitmap(blob);
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0);
    return new Promise((resolve) => canvas.toBlob((png) => resolve(png!), 'image/png'));
  };
  const textToPost = (): string => {
    const fields = readFields(raw);
    return fields.ok ? preview(fields.body, platform as Platform, entities).segments.map((segment) => segment.text).join('') : '';
  };
  const copyFirstImage = async (): Promise<void> => {
    const [first] = pictures();
    if (!first) return;
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': pictureFile(first).then(asPng) })]);
      toast('Image copied.');
    } catch {
      toast('This browser cannot copy an image.', 'warn');
    }
  };
  document.getElementById('copy-text')?.addEventListener('click', async () => {
    await navigator.clipboard.writeText(textToPost());
    toast('Text copied.');
  });
  document.getElementById('manual-copy-image')?.addEventListener('click', () => void copyFirstImage());

  document.querySelector<HTMLFormElement>('#manual-dialog form[method="post"]')?.addEventListener('submit', (event) => {
    if (!dirty()) return;
    event.preventDefault();
    const form = event.target as HTMLFormElement;
    void submit().then(() => {
      if (!dirty()) form.requestSubmit();
    });
  });

  async function postManually(): Promise<void> {
    const text = type === 'story' ? '' : textToPost();
    const shown = () => ($('manual-dialog') as HTMLDialogElement).showModal();
    if (text) void navigator.clipboard.writeText(text).then(() => toast('Text copied.'), () => toast('The text could not be copied.', 'warn'));
    if (matchMedia('(pointer: coarse)').matches && pictures().length > 0 && navigator.canShare) {
      try {
        const files = await Promise.all(pictures().slice(0, 10).map(pictureFile));
        if (navigator.canShare({ files })) {
          await navigator.share({ files, ...(text && { text }) });
          shown();
          return;
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
      }
    }
    const url = root.dataset.compose;
    if (!text && pictures().length > 0) void copyFirstImage();
    if (url) window.open(url, '_blank', 'noopener');
    shown();
  }

  plan.addEventListener('click', () => {
    if (plan.dataset.mode === 'manual') return void postManually();
    if (plan.dataset.mode !== 'now') return change('planned', plan);
    void (async () => {
      const stamp = new Date();
      edit(withDate(raw, `${ymd(stamp)}T${clock(stamp)}`));
      await submit(undefined, plan);
      if (!dirty()) ($('post-now') as HTMLDialogElement).showModal();
    })();
  });
  const postAction = async (intent: string): Promise<void> => {
    const body = new FormData();
    body.set('intent', intent);
    body.set('variant', variant);
    await fetch(location.pathname, { method: 'POST', body, redirect: 'manual' });
  };
  const posted = root.dataset.posted !== undefined;
  statusOption('draft')?.addEventListener('click', () => {
    if (!statusButton) return;
    void (async () => {
      if (posted) await postAction('unmark-posted');
      const now = readFields(raw);
      if (now.ok && now.status !== 'draft') await change('draft', statusButton);
      if (posted) {
        leaving = true;
        reload();
      }
    })();
  });
  statusOption('planned')?.addEventListener('click', () => {
    void (async () => {
      if (posted) {
        await postAction('unmark-posted');
        leaving = true;
        reload();
        return;
      }
      if (statusButton && plan.dataset.mode === 'manual') await change('planned', statusButton);
      else if (!plan.hidden && !plan.disabled) plan.click();
    })();
  });
  const storyButton = document.querySelector<HTMLButtonElement>('[data-story]');
  storyButton?.addEventListener('click', () => {
    if (dirty()) return toast('Save your changes first.', 'warn');
    void (async () => {
      await postAction(storyButton.dataset.story!);
      leaving = true;
      reload();
    })();
  });
  statusOption('posted')?.addEventListener('click', () => {
    if (dirty()) return toast('Save your changes first, then mark it as posted.', 'warn');
    void (async () => {
      await postAction('mark-posted');
      leaving = true;
      reload();
    })();
  });
  save.addEventListener('click', () => void submit());
  restore.addEventListener('click', () => {
    if (offered === null) return;
    restore.hidden = true;
    reset(offered);
    offered = null;
  });
  overwrite.addEventListener('click', () => {
    revision = theirs;
    $('conflict').hidden = true;
    void submit();
  });
  const WATCH_MS = 10_000;
  async function watch() {
    if (document.hidden || sending || !$('conflict').hidden || root.dataset.posting !== undefined) return;
    try {
      const response = await fetch(api, { cache: 'no-store' });
      if (!response.ok || sending) return;
      const data = (await response.json()) as { revision?: string };
      if (!data.revision || data.revision === revision || !$('conflict').hidden) return;
      theirs = data.revision;
      $('conflict').hidden = false;
      overwrite.hidden = false;
      tell('This file changed elsewhere. Your text is kept here.', 'warn');
    } catch {
      return;
    }
  }
  setInterval(() => void watch(), WATCH_MS);
  document.addEventListener('visibilitychange', () => void watch());
  $('reload').addEventListener('click', () => {
    savedRaw = raw;
    localStorage.removeItem(draftKey);
    reload();
  });
  $('mode-edit').addEventListener('click', () => show('edit'));
  $('mode-source').addEventListener('click', () => show('source'));
  document.addEventListener('keydown', (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key === 's') {
      event.preventDefault();
      void submit();
    }
  });
  for (const form of document.querySelectorAll('form[data-leave]')) form.addEventListener('submit', () => (leaving = true));

  async function deleteUnused(form: HTMLFormElement) {
    const body = new FormData(form);
    const name = String(body.get('file') ?? '');
    (form.closest('dialog') as HTMLDialogElement).close();
    if (dirty()) await submit();
    if (dirty()) return;
    try {
      const response = await fetch(location.pathname, { method: 'POST', body });
      const shown = new DOMParser().parseFromString(await response.text(), 'text/html').querySelector<HTMLElement>('[data-toast]');
      if (!response.ok || !response.redirected) return toast(shown?.dataset.toast ?? 'The file could not be deleted.', 'bad');
      library.delete(name);
      renderImages(readFields(raw));
      toast(shown?.dataset.toast ?? 'File deleted.');
    } catch {
      toast('No connection to the server.', 'bad');
    }
  }
  document.querySelector<HTMLFormElement>('#delete-file form[data-leave]')?.addEventListener('submit', (event) => {
    event.preventDefault();
    leaving = false;
    void deleteUnused(event.target as HTMLFormElement);
  });
  window.addEventListener('pagehide', (event) => {
    if (!event.persisted) localStorage.removeItem(draftKey);
  });
  window.addEventListener('beforeunload', (event) => {
    if (dirty() && !leaving) event.preventDefault();
  });

  const stored = JSON.parse(localStorage.getItem(draftKey) ?? 'null') as { revision: string; raw: string } | null;
  if (stored && stored.revision === revision && stored.raw !== raw) offered = stored.raw;
  localStorage.removeItem(draftKey);
  show(readFields(raw).ok ? ((localStorage.getItem(MODE_KEY) as Mode | null) ?? 'edit') : 'source');
  const opened = readFields(raw);
  if (opened.ok && opened.status === 'draft' && plan.dataset.recorded === undefined && opened.body.trim() === '') $('body').focus();
  function watchPosting() {
    for (const button of [save, plan]) button.disabled = true;
    const url = `/api/state/${encodeURIComponent(folder)}/${encodeURIComponent(variant)}`;
    const started = Date.now();
    const stop = working(`Posting to ${PLATFORM_LABEL[platform as Platform] ?? platform}…`);
    const finish = (text: string, tone: 'ok' | 'bad' | 'warn') => {
      stop();
      toastAfterReload(text, tone);
      reload();
    };
    const poll = async () => {
      if (Date.now() - started > 10 * 60_000) return finish('Posting took too long. Check the platform before trying again.', 'warn');
      try {
        const response = await fetch(url, { headers: { Accept: 'application/json' } });
        const data = (await response.json()) as { status: string; progress?: string | null; text?: string };
        if (data.status === 'posting') {
          return void setTimeout(poll, 2000);
        }
        if (data.status === 'posted') return finish(data.text ?? 'Posted.', 'ok');
        if (data.status === 'none') return finish('Could not find out how posting went. Check the platform before trying again.', 'warn');
        return finish(data.text ?? 'Not posted.', data.status === 'unconfirmed' ? 'warn' : 'bad');
      } catch {
        return void setTimeout(poll, 4000);
      }
    };
    void poll();
  }
  if (root.dataset.posting !== undefined) watchPosting();

  update();
  syncSlides();
  if (offered !== null) {
    restore.hidden = false;
  }
}

const root = document.querySelector<HTMLElement>('[data-editor]');
if (root) init(root);
