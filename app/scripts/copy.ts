document.addEventListener('click', (event) => {
  const button = (event.target as Element).closest<HTMLButtonElement>('[data-copy]');
  const field = button && document.getElementById(button.dataset.copy ?? '');
  if (!button || !(field instanceof HTMLInputElement)) return;
  void navigator.clipboard.writeText(field.value).then(() => {
    button.textContent = 'Copied';
    setTimeout(() => (button.textContent = 'Copy'), 2000);
  });
});
