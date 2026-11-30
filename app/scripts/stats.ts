import { SWAPPED } from '../lib/ui.ts';
import { show } from './inplace.ts';
import { float } from './place.ts';
import { resize } from './motion.ts';

function openDay(mark: Element): HTMLElement | null {
  const panel = document.getElementById(mark.getAttribute('data-opens')!);
  if (!panel) return null;
  panel.showPopover();
  float(panel, mark as HTMLElement);
  return panel;
}

document.addEventListener('click', (event) => {
  const mark = (event.target as Element).closest('[data-opens]');
  if (mark) openDay(mark);
});

document.addEventListener('keydown', (event) => {
  const mark = (event.target as Element).closest('[data-opens][role="button"]');
  if (!mark || (event.key !== 'Enter' && event.key !== ' ')) return;
  event.preventDefault();
  openDay(mark)?.querySelector('a')?.focus();
});

document.addEventListener('click', (event) => {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const link = (event.target as Element).closest<HTMLAnchorElement>('main a[href]');
  if (!link || link.target || new URL(link.href).pathname !== '/stats') return;
  event.preventDefault();
  const group = link.closest('nav')?.getAttribute('aria-label');
  const menu = link.closest('[popover]')?.id;
  const more = link.getAttributeNames().find((name) => name.startsWith('data-more-'));
  const place = [...(link.closest('nav')?.querySelectorAll('a') ?? [])].indexOf(link);
  void show(link.href).then(() => {
    const again = menu
      ? document.querySelector<HTMLElement>(`main [popovertarget="${menu}"]`)
      : group
        ? document.querySelector(`main nav[aria-label="${group}"]`)?.querySelectorAll('a')[place]
        : more
          ? document.querySelector<HTMLElement>(`main [${more}]`)
          : null;
    again?.focus({ preventScroll: true });
  });
});

const unfolded = new Set<string>();

async function unfold(row: HTMLDetailsElement, opening: boolean): Promise<void> {
  row.dataset.wants = String(opening);
  if (opening) unfolded.add(row.dataset.fold!);
  else unfolded.delete(row.dataset.fold!);
  const from = row.offsetHeight;
  for (const running of row.getAnimations()) running.cancel();
  row.open = opening;
  const to = row.offsetHeight;
  row.open = true;
  await resize(row, from, to);
  if (row.getAnimations().length === 0) row.open = row.dataset.wants === 'true';
}

const isOpen = (row: HTMLDetailsElement): boolean => (row.dataset.wants ? row.dataset.wants === 'true' : row.open);

document.addEventListener('click', (event) => {
  const head = (event.target as Element).closest('summary[data-unfold]');
  if (!head) return;
  event.preventDefault();
  const row = head.parentElement as HTMLDetailsElement;
  const opening = !isOpen(row);
  if (opening && row.dataset.alone) {
    for (const other of document.querySelectorAll<HTMLDetailsElement>(`details[data-alone="${row.dataset.alone}"]`)) if (other !== row && isOpen(other)) void unfold(other, false);
  }
  void unfold(row, opening);
});

document.addEventListener(SWAPPED, () => {
  for (const row of document.querySelectorAll<HTMLDetailsElement>('details[data-fold]')) row.open = unfolded.has(row.dataset.fold!);
});

const tidy = (): void => {
  if (location.search) history.replaceState(null, '', location.pathname);
};

document.addEventListener(SWAPPED, tidy);
tidy();
