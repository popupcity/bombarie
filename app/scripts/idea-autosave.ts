import { paintSave } from './saved.ts';
import { toast } from './toast.ts';

const form = document.getElementById('idea-form') as HTMLFormElement | null;
const button = document.getElementById('idea-save') as HTMLButtonElement | null;

const show = (clean: boolean) => {
  if (!button) return;
  paintSave(button, clean);
  button.disabled = clean;
};

if (form) {
  let timer: number | undefined;
  let sending = false;
  let again = false;
  let renaming = false;

  const send = async () => {
    if (sending) {
      again = true;
      return;
    }
    sending = true;
    const rename = renaming;
    renaming = false;
    const body = new FormData(form);
    let ok = false;
    body.set('intent', 'save');
    if (!rename) body.set('quiet', '1');
    try {
      const response = await fetch(location.pathname, { method: 'POST', body, redirect: rename ? 'follow' : 'manual' });
      ok = rename ? response.ok : response.status === 204;
      if (ok && rename && new URL(response.url).pathname !== location.pathname) {
        location.replace(response.url);
        return;
      }
      if (!ok) toast(response.status === 422 ? `Not saved: ${await response.text()}` : 'Not saved. Reload the page and try again.', 'bad');
    } catch {
      toast('Not saved: no connection to the server.', 'bad');
    } finally {
      sending = false;
      show(ok && !again && timer === undefined);
      if (again) {
        again = false;
        void send();
      }
    }
  };

  document.addEventListener('input', (event) => {
    if (!(event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) || event.target.type === 'file' || event.target.form !== form) return;
    clearTimeout(timer);
    show(false);
    timer = window.setTimeout(() => {
      timer = undefined;
      void send();
    }, 1000);
  });
  document.addEventListener('change', (event) => {
    if (!(event.target instanceof HTMLInputElement) || event.target.name !== 'title' || event.target.form !== form) return;
    clearTimeout(timer);
    timer = undefined;
    renaming = true;
    void send();
  });
  form.addEventListener('submit', () => {
    clearTimeout(timer);
    timer = undefined;
  });
}
