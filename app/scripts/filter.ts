import { brand } from '../lib/ui.ts';

const HIDDEN = `${brand}:hidden`;
const OFF = `${brand}:off`;

const list = (key: string): Set<string> => {
  try {
    return new Set<string>(JSON.parse(localStorage.getItem(key) ?? '[]'));
  } catch {
    return new Set();
  }
};

export const readHidden = (): Set<string> => list(HIDDEN);
export const readOff = (): Set<string> => list(OFF);

export function save(hidden: Set<string>, off: Set<string>): void {
  localStorage.setItem(HIDDEN, JSON.stringify([...hidden]));
  localStorage.setItem(OFF, JSON.stringify([...off]));
}

export const groups = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('[data-filter-group]')];
export const namesOf = (group: HTMLElement): string[] => (group.dataset.filterGroup ?? '').split(',');

export function gone(): Set<string> {
  const names = readHidden();
  const off = readOff();
  for (const group of groups()) if (off.has(group.dataset.label ?? '')) for (const name of namesOf(group)) names.add(name);
  return names;
}

export const companyOf = (name: string): string | undefined => groups().find((group) => namesOf(group).includes(name))?.dataset.label;
