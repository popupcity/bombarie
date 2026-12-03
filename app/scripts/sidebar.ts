import { gone, groups, namesOf, readHidden, save } from './filter.ts';

const filters = [...document.querySelectorAll<HTMLElement>('[data-filter]')];
const filterable = ['list', 'month'].includes(document.querySelector<HTMLElement>('[data-view]')?.dataset.view ?? '');

if (!filterable) {
  const away = gone();
  for (const button of filters) {
    button.setAttribute('aria-pressed', String(!away.has(button.dataset.filter ?? '')));
    button.title = `Show ${button.dataset.label ?? ''}`;
  }
  for (const group of groups()) {
    group.setAttribute('aria-pressed', String(namesOf(group).some((name) => !away.has(name))));
    group.title = `Show ${group.dataset.label ?? ''}`;
  }
  document.addEventListener('click', (event) => {
    const group = (event.target as Element).closest<HTMLElement>('[data-filter-group]');
    if (group) {
      const hidden = readHidden();
      for (const name of namesOf(group)) hidden.delete(name);
      save(hidden, new Set(groups().map((other) => other.dataset.label ?? '').filter((label) => label !== (group.dataset.label ?? ''))));
      location.assign('/');
      return;
    }
    const button = (event.target as Element).closest<HTMLElement>('[data-filter]');
    if (!button) return;
    const only = button.dataset.filter ?? '';
    save(new Set(filters.map((item) => item.dataset.filter ?? '').filter((name) => name !== only)), new Set());
    location.assign('/');
  });
}
