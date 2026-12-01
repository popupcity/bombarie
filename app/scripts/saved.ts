export function paintSave(button: HTMLButtonElement, clean: boolean): void {
  if (button.getAttribute('aria-busy') !== 'true') button.textContent = clean ? 'Saved' : 'Save';
}
