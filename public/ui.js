// Gemeinsame UI-Bausteine: Bestätigungsdialog, Toast, API-Aufrufe mit Login-Weiterleitung.

export function toast(msg) {
  let el = document.getElementById('toast');
  if (!el) {
    el = Object.assign(document.createElement('div'), { id: 'toast', className: 'toast', hidden: true });
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => (el.hidden = true), 2500);
}

let dialog = null;

function buildDialog() {
  dialog = document.createElement('dialog');
  dialog.className = 'confirm';
  dialog.innerHTML = `
    <form method="dialog">
      <h3 class="confirm-title"></h3>
      <p class="confirm-message"></p>
      <div class="confirm-actions">
        <button value="cancel" class="secondary" type="submit">Abbrechen</button>
        <button value="ok" class="confirm-ok" type="submit"></button>
      </div>
    </form>`;
  document.body.appendChild(dialog);
  // Klick neben den Dialog = Abbrechen
  dialog.addEventListener('click', (e) => {
    if (e.target !== dialog) return;
    const r = dialog.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dialog.close('cancel');
  });
}

/**
 * Seiteneigener Ersatz für confirm(). Liefert true, wenn bestätigt.
 * @param {{ title: string, message?: string, confirmLabel?: string, danger?: boolean }} opts
 */
export function confirmDialog({ title, message = '', confirmLabel = 'Bestätigen', danger = false }) {
  if (!dialog) buildDialog();
  dialog.querySelector('.confirm-title').textContent = title;
  dialog.querySelector('.confirm-message').textContent = message;
  dialog.querySelector('.confirm-message').hidden = !message;
  const ok = dialog.querySelector('.confirm-ok');
  ok.textContent = confirmLabel;
  ok.classList.toggle('danger-fill', danger);
  dialog.returnValue = 'cancel';
  dialog.showModal();
  // Bei gefährlichen Aktionen ist "Abbrechen" vorausgewählt
  dialog.querySelector(danger ? 'button[value=cancel]' : '.confirm-ok').focus();
  return new Promise((resolve) => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'ok'), { once: true });
  });
}

const toLogin = () => {
  location.href = `/login.html?next=${encodeURIComponent(location.pathname + location.search)}`;
};

export async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  if (res.status === 401) {
    toLogin();
    throw new Error('Nicht angemeldet');
  }
  const data = res.status === 204 ? null : await res.json();
  if (!res.ok) throw new Error(data?.error || res.statusText);
  return data;
}

// Abmelde-Knopf (falls auf der Seite vorhanden)
document.getElementById('btn-logout')?.addEventListener('click', async () => {
  if (!(await confirmDialog({ title: 'Abmelden?', confirmLabel: 'Abmelden' }))) return;
  await fetch('/api/logout', { method: 'POST' });
  location.href = '/login.html';
});
