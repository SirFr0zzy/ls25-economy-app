import { openPriceModal } from './price-modal.js';
import { api, toast } from './ui.js';
import { createProductSort } from './product-sort.js';

const $ = (sel) => document.querySelector(sel);
const money = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
const num = (v, d = 1) => Number(v).toLocaleString('de-DE', { minimumFractionDigits: d, maximumFractionDigits: d });
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const REFRESH_MS = 30_000;

const PERIOD_TEXT = {
  krise: 'Die Wirtschaft schwächelt – die Preise liegen unter dem Normalniveau.',
  normal: 'Die Wirtschaft läuft stabil – die Preise bewegen sich um ihr Normalniveau.',
  boom: 'Die Wirtschaft boomt – die Preise liegen über dem Normalniveau.',
};

let market = null;

// Ansicht (Kacheln/Tabelle) wird pro Browser gemerkt
const VIEW_KEY = 'ls25.marketView';
let view = 'cards';
try { if (localStorage.getItem(VIEW_KEY) === 'table') view = 'table'; } catch { /* Standard */ }

const tableSort = createProductSort({
  storageKey: 'ls25.marketSort',
  thead: $('#market-table-wrap thead'),
  onChange: () => render(),
});

function sparkline(values, w = 120, h = 32) {
  if (values.length < 2) return '';
  const min = Math.min(...values), max = Math.max(...values);
  const span = max - min || 1;
  const d = values
    .map((v, i) => `${i ? 'L' : 'M'}${(i / (values.length - 1)) * w},${h - 3 - ((v - min) / span) * (h - 6)}`)
    .join(' ');
  return `<svg class="spark" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true"><path d="${d}"/></svg>`;
}

function render() {
  const { period, labels, products } = market;

  $('#period-card').style.setProperty('--period-color', `var(--${period.type})`);
  $('#period-name').textContent = labels[period.type];
  $('#period-text').textContent = PERIOD_TEXT[period.type];
  $('#period-since').textContent =
    `seit ${new Date(period.started_at).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' })}`;
  $('#updated').textContent =
    `Stand ${new Date().toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}`;

  document.querySelectorAll('[data-view]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.view === view)));
  $('#market').hidden = view !== 'cards';
  $('#market-table-wrap').hidden = view !== 'table';
  if (view === 'table') renderTable(products);
  else renderCards(products);
}

// Veränderung zum vorherigen Preis (der Basispreis wird bewusst nicht ausgeliefert)
function priceChange(p) {
  const last = p.spark.at(-1);
  const prev = last === p.price ? p.spark.at(-2) : last;
  return prev ? p.price / prev - 1 : null;
}

function deltaInfo(p) {
  const delta = p.change;
  if (delta == null) return { cls: '', text: '–' };
  return {
    cls: delta > 0.0001 ? 'up' : delta < -0.0001 ? 'down' : '',
    text: `${delta >= 0 ? '▲ +' : '▼ '}${num(delta * 100)} %`,
  };
}
const hintClass = (p) => (p.hint === 'Hohe Nachfrage' ? 'up' : 'down');

function renderCards(products) {
  $('#market').innerHTML = products.length ? products.map((p) => {
    const d = deltaInfo(p);
    return `
      <button class="market-card" data-id="${p.id}" title="Preisverlauf anzeigen">
        <span class="mc-head">
          <span class="mc-name">${esc(p.name)}</span>
          ${p.hint ? `<span class="mc-hint ${hintClass(p)}">${esc(p.hint)}</span>` : ''}
        </span>
        <span class="mc-price">${money.format(p.price)}</span>
        <span class="mc-delta ${d.cls}">${p.change == null ? 'Noch keine Veränderung' : `${d.text} seit letzter Änderung`}</span>
        <span class="mc-spark">${sparkline(p.spark)}</span>
      </button>`;
  }).join('') : '<p class="note">Noch keine Produkte.</p>';
}

function renderTable(products) {
  tableSort.renderHeaders();
  $('#market-rows').innerHTML = products.length ? tableSort.apply(products).map((p) => {
    const d = deltaInfo(p);
    return `
      <tr class="clickable" data-id="${p.id}" tabindex="0" title="Preisverlauf anzeigen">
        <td class="mt-name">${esc(p.name)}</td>
        <td class="num price">${money.format(p.price)}</td>
        <td class="num ${d.cls}">${d.text}</td>
        <td>${sparkline(p.spark, 80, 22)}</td>
        <td>${p.hint ? `<span class="hint ${hintClass(p)}">${esc(p.hint)}</span>` : ''}</td>
      </tr>`;
  }).join('') : '<tr><td colspan="5" class="note">Noch keine Produkte.</td></tr>';
}

async function load() {
  try {
    market = await api('/api/public/market');
    market.products.forEach((p) => (p.change = priceChange(p)));
    render();
  } catch (err) {
    toast(err.message);
  }
}

async function showHistory(id) {
  try {
    await openPriceModal({
      labels: market.labels,
      load: (range) => api(`/api/public/products/${id}/history?range=${range}`),
    });
  } catch (err) {
    toast(err.message);
  }
}

$('#market').addEventListener('click', (e) => {
  const card = e.target.closest('.market-card');
  if (card) showHistory(card.dataset.id);
});
$('#market-rows').addEventListener('click', (e) => {
  const row = e.target.closest('tr[data-id]');
  if (row) showHistory(row.dataset.id);
});
$('#market-rows').addEventListener('keydown', (e) => {
  const row = e.target.closest('tr[data-id]');
  if (row && (e.key === 'Enter' || e.key === ' ')) {
    e.preventDefault();
    showHistory(row.dataset.id);
  }
});

document.querySelector('.segmented').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-view]');
  if (!btn || btn.dataset.view === view) return;
  view = btn.dataset.view;
  try { localStorage.setItem(VIEW_KEY, view); } catch { /* egal */ }
  if (market) render();
});

// Automatisch aktualisieren, solange der Tab sichtbar ist
setInterval(() => { if (!document.hidden) load(); }, REFRESH_MS);
document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });

load();
