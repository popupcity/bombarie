export const looks = {
  solid: 'bg-(--tone) text-(--tone-on)',
  outline: 'text-(--tone-text) ring-(length:--control-ring) ring-inset ring-(--tone-line,var(--tone-text)) not-disabled:hover:ring-(--tone-line-strong,var(--tone-text)) not-disabled:hover:bg-(--tone-hover)',
  soft: 'bg-(--tone-soft) text-(--tone-text)',
  ghost: 'text-(--tone-text) hover:bg-(--tone-hover)',
  quiet: 'bg-surface text-ink ring-(length:--control-ring) ring-inset ring-line hover:ring-line-strong'
};

export const focus = 'focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-ink';

export const cardFace = '[font-family:var(--font-heading-card,var(--font-heading))] [font-weight:var(--weight-heading-card,var(--weight-heading))] [letter-spacing:var(--tracking-heading-card,0)] [text-transform:var(--transform-heading-card,var(--transform-heading,none))]';
