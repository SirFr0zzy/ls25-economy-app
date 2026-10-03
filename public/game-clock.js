// Spielzeit aus LS25 oben in der Leiste (Daten über /api/public/game-time von der Bridge).
// Ohne GAME_TIME_URL in der .env bleibt die Anzeige ausgeblendet.

const el = document.getElementById('game-clock');
const POLL_MS = 5000;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function render(data) {
  if (!data?.enabled) {
    el.hidden = true;
    return;
  }
  el.hidden = false;

  if (!data.time) {
    el.className = 'game-clock offline';
    el.title = data.reachable ? (data.error ?? 'Keine Daten vom Spiel') : 'Bridge nicht erreichbar';
    el.innerHTML = '<span class="gc-dot" aria-hidden="true"></span><span class="gc-date">Spielzeit nicht verfügbar</span>';
    return;
  }

  el.className = `game-clock${data.live ? '' : ' offline'}`;
  el.title = data.live
    ? `Spielzeit LS25 · ${data.date?.season ?? ''}`
    : `Spiel pausiert oder beendet – letzter Stand vor ${data.ageSeconds ?? '?'} s`;
  el.innerHTML = `
    <span class="gc-dot" aria-hidden="true"></span>
    <span class="gc-time">${esc(data.time.text)}</span>
    ${data.date?.text ? `<span class="gc-date">${esc(data.date.text)}</span>` : ''}`;
}

async function poll() {
  if (document.hidden) return;
  try {
    const res = await fetch('/api/public/game-time');
    render(await res.json());
  } catch {
    render({ enabled: true, reachable: false });
  }
}

if (el) {
  poll();
  setInterval(poll, POLL_MS);
  document.addEventListener('visibilitychange', poll);
}
