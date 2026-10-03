import { openPriceModal } from './price-modal.js';
import { api, toast } from './ui.js';

const $ = (sel) => document.querySelector(sel);
const money = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });
const num = (v, d = 1) => Number(v).toLocaleString('de-DE', { minimumFractionDigits: d, maximumFractionDigits: d });
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const REFRESH_MS = 30_000;

const PERIOD_TEXT = {
  krise: 'Die Wirtschaft schwächelt – die Preise liegen unter dem Normalniveau.',
  normal: 'Die Wirtschaft läuft stabil – die Preise bewegen sich um ihr Normalniveau.',
  boom: 'Die Wirtschaft boomt – die Preise liegen über dem Normalniveau.',
};

let market = null;

function sparkline(values) {
  if (values.length < 2) return '';
  const w = 120, h = 32;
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

  $('#market').innerHTML = products.length ? products.map((p) => {
    const delta = p.base_price ? p.price / p.base_price - 1 : 0;
    const cls = delta > 0.0001 ? 'up' : delta < -0.0001 ? 'down' : '';
    const hintCls = p.hint === 'Hohe Nachfrage' ? 'up' : 'down';
    return `
      <button class="market-card" data-id="${p.id}" title="Preisverlauf anzeigen">
        <span class="mc-head">
          <span class="mc-name">${esc(p.name)}</span>
          ${p.hint ? `<span class="mc-hint ${hintCls}">${esc(p.hint)}</span>` : ''}
        </span>
        <span class="mc-price">${money.format(p.price)}</span>
        <span class="mc-delta ${cls}">${delta >= 0 ? '▲' : '▼'} ${delta >= 0 ? '+' : ''}${num(delta * 100)} % zum Normalpreis</span>
        <span class="mc-spark">${sparkline(p.spark)}</span>
      </button>`;
  }).join('') : '<p class="note">Noch keine Produkte.</p>';
}

async function load() {
  try {
    market = await api('/api/public/market');
    render();
  } catch (err) {
    toast(err.message);
  }
}

$('#market').addEventListener('click', async (e) => {
  const card = e.target.closest('.market-card');
  if (!card) return;
  try {
    const { product, history, labels } = await api(`/api/public/products/${card.dataset.id}/history`);
    openPriceModal({ product, history, labels });
  } catch (err) {
    toast(err.message);
  }
});

// Automatisch aktualisieren, solange der Tab sichtbar ist
setInterval(() => { if (!document.hidden) load(); }, REFRESH_MS);
document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });

load();
