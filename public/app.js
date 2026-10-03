import { renderPriceChart } from './chart.js';
import { api, confirmDialog, toast } from './ui.js';

const $ = (sel) => document.querySelector(sel);
const money = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });
const num = (v, d = 2) => Number(v).toLocaleString('de-DE', { minimumFractionDigits: d, maximumFractionDigits: d });
const pct = (v) => `${Math.round(v * 100)} %`;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

let state = null;
let editingId = null;

// --- Sortierung der Produkttabelle (wird pro Browser gemerkt) ---

const SORT_KEY = 'ls25.productSort';
const TEXT_COLUMNS = new Set(['name', 'hint']);
const sortValue = {
  name: (p) => p.name,
  base_price: (p) => p.base_price,
  demand_factor: (p) => p.demand_factor,
  random_factor: (p) => p.random_factor,
  price: (p) => p.price,
  delta: (p) => (p.base_price ? p.price / p.base_price - 1 : 0),
  hint: (p) => p.hint ?? '',
};
let sort = { key: 'name', dir: 'asc' };
try {
  const saved = JSON.parse(localStorage.getItem(SORT_KEY));
  if (saved && sortValue[saved.key] && ['asc', 'desc'].includes(saved.dir)) sort = saved;
} catch { /* ohne Speicher einfach Standard */ }

function sortProducts(products) {
  const get = sortValue[sort.key];
  const factor = sort.dir === 'asc' ? 1 : -1;
  return [...products].sort((a, b) => {
    const va = get(a), vb = get(b);
    // Leere Hinweise immer ans Ende
    if (sort.key === 'hint' && !va !== !vb) return va ? -1 : 1;
    const cmp = TEXT_COLUMNS.has(sort.key)
      ? String(va).localeCompare(String(vb), 'de', { sensitivity: 'base' })
      : va - vb;
    return cmp * factor || a.name.localeCompare(b.name, 'de');
  });
}

function renderSortHeaders() {
  document.querySelectorAll('th[data-sort]').forEach((th) => {
    const active = th.dataset.sort === sort.key;
    th.classList.toggle('sorted', active);
    th.setAttribute('aria-sort', active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none');
    th.querySelector('button').dataset.arrow = active ? (sort.dir === 'asc' ? '▲' : '▼') : '';
  });
}

$('#products').closest('table').querySelector('thead').addEventListener('click', (e) => {
  const th = e.target.closest('th[data-sort]');
  if (!th) return;
  const key = th.dataset.sort;
  // Gleiche Spalte: Richtung umdrehen. Neue Spalte: Text A→Z, Zahlen groß→klein
  sort = key === sort.key
    ? { key, dir: sort.dir === 'asc' ? 'desc' : 'asc' }
    : { key, dir: TEXT_COLUMNS.has(key) ? 'asc' : 'desc' };
  try { localStorage.setItem(SORT_KEY, JSON.stringify(sort)); } catch { /* egal */ }
  render();
});

async function run(action, button) {
  if (button) button.disabled = true;
  try {
    state = await action();
    render();
    return true;
  } catch (err) {
    toast(err.message);
    return false;
  } finally {
    if (button) button.disabled = false;
  }
}

const periodColor = (type) => `var(--${type})`;

function sparkline(values) {
  if (values.length < 2) return '';
  const w = 80, h = 22;
  const min = Math.min(...values), max = Math.max(...values);
  const span = max - min || 1;
  const d = values
    .map((v, i) => `${i ? 'L' : 'M'}${(i / (values.length - 1)) * w},${h - 2 - ((v - min) / span) * (h - 4)}`)
    .join(' ');
  return `<svg class="spark" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><path d="${d}"/></svg>`;
}

function render() {
  const { period, config, labels, probabilities, periods, periodCounts, products } = state;

  $('#period-card').style.setProperty('--period-color', periodColor(period.type));
  $('#period-name').textContent = labels[period.type];
  $('#period-factor').textContent = num(period.economy_factor);
  $('#period-range').textContent = `${num(period.min_factor)} – ${num(period.max_factor)}`;
  $('#period-streak').textContent = `${period.streak}×`;

  $('#probs').innerHTML = Object.entries(probabilities).map(([type, p]) => `
    <div class="prob-row">
      <span class="tag ${type}">${labels[type]}</span>
      <div class="prob-bar"><span style="width:${p * 100}%;background:${periodColor(type)}"></span></div>
      <span class="pct">${pct(p)}</span>
    </div>`).join('');
  const counts = Object.keys(labels).map((t) => `${labels[t]} ${periodCounts[t] ?? 0}×`).join(' · ');
  $('#probs-note').textContent =
    `Jede direkte Wiederholung multipliziert das Gewicht mit ${num(config.repeatDecay)}. Bisher: ${counts}`;

  $('#period-history').innerHTML = periods.map((p) => `
    <li>
      <span><span class="tag ${p.type}">${labels[p.type]}</span> · WF ${num(p.economy_factor)}</span>
      <time>${new Date(p.started_at).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })}</time>
    </li>`).join('');

  renderSortHeaders();
  $('#products').innerHTML = sortProducts(products).map((p) => {
    const delta = p.base_price ? p.price / p.base_price - 1 : 0;
    const cls = delta > 0.0001 ? 'up' : delta < -0.0001 ? 'down' : '';
    const hintCls = p.hint === 'Hohe Nachfrage' ? 'up' : 'down';
    const editing = editingId === p.id;
    return `
      <tr data-id="${p.id}">
        <td>${editing ? `<input name="name" value="${esc(p.name)}">`
          : `<button class="link" data-act="chart">${esc(p.name)}</button>`}</td>
        <td class="num">${editing
          ? `<input name="base_price" type="number" step="0.01" min="0" value="${p.base_price}">`
          : money.format(p.base_price)}</td>
        <td class="num">${num(period.economy_factor)}</td>
        <td class="num">${num(p.demand_factor)}</td>
        <td class="num">${num(p.random_factor)}</td>
        <td class="num price">${money.format(p.price)}</td>
        <td class="num ${cls}">${delta >= 0 ? '+' : ''}${num(delta * 100, 1)} %</td>
        <td>${p.spark.length > 1
          ? `<button class="spark-btn" data-act="chart" title="Preisverlauf anzeigen">${sparkline(p.spark)}</button>`
          : ''}</td>
        <td>${p.hint ? `<span class="hint ${hintCls}">${esc(p.hint)}</span>` : ''}</td>
        <td class="num">${editing
          ? `<button class="icon" data-act="save" title="Speichern">✔</button>
             <button class="icon" data-act="cancel" title="Abbrechen">✕</button>`
          : `<button class="icon" data-act="edit" title="Bearbeiten">✎</button>
             <button class="icon" data-act="delete" title="Löschen">🗑</button>`}</td>
      </tr>`;
  }).join('');
}

$('#btn-period').addEventListener('click', async (e) => {
  const before = state?.period.type;
  if (await run(() => api('/api/period/next', { method: 'POST' }), e.currentTarget)) {
    const label = state.labels[state.period.type];
    toast(before === state.period.type ? `${label} hält an!` : `Neue Wirtschaftsperiode: ${label}`);
  }
});

$('#btn-reroll').addEventListener('click', (e) =>
  run(() => api('/api/prices/reroll', { method: 'POST' }), e.currentTarget));

$('#add-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.currentTarget;
  const body = Object.fromEntries(new FormData(form));
  if (await run(() => api('/api/products', { method: 'POST', body }))) form.reset();
});

$('#products').addEventListener('click', async (e) => {
  const btn = e.target.closest('button[data-act]');
  if (!btn) return;
  const row = btn.closest('tr');
  const id = Number(row.dataset.id);
  const name = state.products.find((p) => p.id === id)?.name;

  switch (btn.dataset.act) {
    case 'chart': openChart(id); break;
    case 'edit': editingId = id; render(); break;
    case 'cancel': editingId = null; render(); break;
    case 'save': {
      const body = {
        name: row.querySelector('input[name=name]').value,
        base_price: row.querySelector('input[name=base_price]').value,
      };
      editingId = null;
      await run(() => api(`/api/products/${id}`, { method: 'PUT', body }));
      break;
    }
    case 'delete':
      if (await confirmDialog({
        title: `„${name}“ löschen?`,
        message: 'Das Produkt und sein gesamter Preisverlauf werden entfernt.',
        confirmLabel: 'Löschen',
        danger: true,
      })) await run(() => api(`/api/products/${id}`, { method: 'DELETE' }));
      break;
  }
});

// --- Preisverlauf-Modal ---------------------------------------------------

const modal = $('#chart-modal');
const moneyShort = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
const chartFormat = {
  money: (v) => money.format(v),
  moneyShort: (v) => moneyShort.format(v),
  num: (v) => num(v),
  date: (d) => new Date(d).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }),
};
let chartData = null;
let chart = null;

function setActiveRow(i) {
  $('#chart-rows').querySelectorAll('tr.active').forEach((r) => r.classList.remove('active'));
  if (i == null) return;
  const row = $('#chart-rows').querySelector(`tr[data-i="${i}"]`);
  row?.classList.add('active');
  row?.scrollIntoView({ block: 'nearest' });
}

function drawChart() {
  const { product, history } = chartData;
  chart = renderPriceChart($('#chart'), {
    history, basePrice: product.base_price, periodLabels: state.labels, format: chartFormat, onHover: setActiveRow,
  });
}

async function openChart(id) {
  try {
    chartData = await api(`/api/products/${id}/history`);
  } catch (err) {
    return toast(err.message);
  }
  const { product, history } = chartData;
  const prices = history.map((h) => h.price);
  const avg = prices.reduce((a, b) => a + b, 0) / (prices.length || 1);
  const { labels } = state;

  $('#chart-title').textContent = product.name;
  $('#chart-stats').innerHTML = [
    ['Aktuell', prices.at(-1)], ['Basis', product.base_price],
    ['Minimum', Math.min(...prices)], ['Maximum', Math.max(...prices)], ['Durchschnitt', avg],
  ].map(([k, v]) => `<dl class="stat"><dt>${k}</dt><dd>${prices.length ? money.format(v) : '–'}</dd></dl>`).join('')
    + `<dl class="stat"><dt>Datenpunkte</dt><dd>${prices.length}</dd></dl>`;

  $('#chart-legend').innerHTML =
    `<span><span class="sw line"></span>Preis</span><span><span class="sw dash"></span>Basispreis</span>`
    + Object.entries(labels).map(([k, v]) =>
      `<span><span class="sw" style="background:var(--${k});opacity:.35"></span>${v}</span>`).join('');

  // Neueste zuerst
  $('#chart-rows').innerHTML = history.map((h, i) => {
    const delta = h.price / product.base_price - 1;
    const cls = delta > 0.0001 ? 'up' : delta < -0.0001 ? 'down' : '';
    return `<tr data-i="${i}">
      <td>${new Date(h.created_at).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'medium' })}</td>
      <td><span class="tag ${h.period_type}">${labels[h.period_type]}</span></td>
      <td class="num">${num(h.economy_factor)}</td>
      <td class="num">${num(h.demand_factor)}</td>
      <td class="num">${num(h.random_factor)}</td>
      <td class="num price">${money.format(h.price)}</td>
      <td class="num ${cls}">${delta >= 0 ? '+' : ''}${num(delta * 100, 1)} %</td>
    </tr>`;
  }).reverse().join('');

  modal.showModal();
  drawChart();
}

$('#chart-rows').addEventListener('pointerover', (e) => {
  const row = e.target.closest('tr[data-i]');
  if (row) chart?.highlight(Number(row.dataset.i));
});
$('#chart-rows').addEventListener('pointerleave', () => chart?.highlight(null));
modal.querySelector('[data-close]').addEventListener('click', () => modal.close());
modal.addEventListener('click', (e) => {
  if (e.target !== modal) return;
  const r = modal.getBoundingClientRect();
  const inside = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
  if (!inside) modal.close();
});
window.addEventListener('resize', () => { if (modal.open) drawChart(); });

run(() => api('/api/state'));
