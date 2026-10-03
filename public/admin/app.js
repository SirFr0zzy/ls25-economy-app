import { openPriceModal } from '../price-modal.js';
import { api, confirmDialog, toast } from '../ui.js';
import { createProductSort } from '../product-sort.js';
import { openMonthlyPrices } from './monthly-prices.js';

const $ = (sel) => document.querySelector(sel);
const money = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });
const num = (v, d = 2) => Number(v).toLocaleString('de-DE', { minimumFractionDigits: d, maximumFractionDigits: d });
const pct = (v) => `${Math.round(v * 100)} %`;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const MONTH_NAMES = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni',
  'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];

let state = null;
let editingId = null;

// Sortierung der Produkttabelle (wird pro Browser gemerkt)
const productSort = createProductSort({
  storageKey: 'ls25.productSort',
  thead: $('#products').closest('table').querySelector('thead'),
  onChange: () => render(),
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

function autoPeriodText(a) {
  if (!a?.enabled) return 'manuell';
  if (!a.gameTimeAvailable) return 'automatisch – wartet auf Spielzeit';
  if (a.elapsed == null) return `automatisch – Zählung startet (alle ${a.months} Monate)`;
  if (a.remaining === 0) return 'automatisch – jetzt fällig';
  return `in ${a.remaining} Spielmonat${a.remaining === 1 ? '' : 'en'} (automatisch)`;
}

function render() {
  const { period, config, labels, probabilities, periods, periodCounts, products } = state;

  $('#period-card').style.setProperty('--period-color', periodColor(period.type));
  $('#period-name').textContent = labels[period.type];
  $('#period-factor').textContent = num(period.economy_factor);
  $('#period-range').textContent = `${num(period.min_factor)} – ${num(period.max_factor)}`;
  $('#period-streak').textContent = `${period.streak}×`;
  $('#period-auto').textContent = autoPeriodText(state.autoPeriod);
  const planned = Math.round(config.plannedShare * 100);
  $('#formula-note').textContent = `Endpreis = Monatspreis × (${planned} % + ${100 - planned} % × Wirtschaftsfaktor × Nachfragefaktor × Zufallsfaktor) – ohne Monatspreise gilt der Basispreis`;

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

  productSort.renderHeaders();
  $('#products').innerHTML = productSort.apply(products).map((p) => {
    const base = p.effective_base ?? p.base_price;
    const delta = base ? p.price / base - 1 : 0;
    const monthlyActive = Array.isArray(p.monthly_prices);
    const cls = delta > 0.0001 ? 'up' : delta < -0.0001 ? 'down' : '';
    const hintCls = p.hint === 'Hohe Nachfrage' ? 'up' : 'down';
    const editing = editingId === p.id;
    return `
      <tr data-id="${p.id}">
        <td>${editing ? `<input name="name" value="${esc(p.name)}">`
          : `<button class="link" data-act="chart">${esc(p.name)}</button>`}</td>
        <td class="num">${editing
          ? `<input name="base_price" type="number" step="0.01" min="0" value="${p.base_price}">`
          : `${money.format(base)}${monthlyActive
            ? `<span class="mp-badge" title="Monatspreis${state.gameMonth ? ` für ${MONTH_NAMES[state.gameMonth - 1]}` : ''} aktiv – normaler Basispreis ${money.format(p.base_price)}">${state.gameMonth ? MONTH_NAMES[state.gameMonth - 1].slice(0, 3) : 'Monat'}</span>` : ''}`}</td>
        <td class="num">${num(period.economy_factor)}</td>
        <td class="num">${num(p.demand_factor)}</td>
        <td class="num zf-cell">${num(p.random_factor, 3)}${editing ? '' : `
          <button class="icon dice" data-act="reroll-zf" title="Zufallsfaktor von „${esc(p.name)}“ neu würfeln" aria-label="Zufallsfaktor neu würfeln">
            <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><rect x="1.75" y="1.75" width="12.5" height="12.5" rx="3" fill="none" stroke="currentColor" stroke-width="1.5"/><circle cx="5.2" cy="5.2" r="1.25" fill="currentColor"/><circle cx="10.8" cy="5.2" r="1.25" fill="currentColor"/><circle cx="8" cy="8" r="1.25" fill="currentColor"/><circle cx="5.2" cy="10.8" r="1.25" fill="currentColor"/><circle cx="10.8" cy="10.8" r="1.25" fill="currentColor"/></svg>
          </button>`}</td>
        <td class="num price">${money.format(p.price)}</td>
        <td class="num ${cls}">${delta >= 0 ? '+' : ''}${num(delta * 100, 1)} %</td>
        <td>${p.spark.length > 1
          ? `<button class="spark-btn" data-act="chart" title="Preisverlauf anzeigen">${sparkline(p.spark)}</button>`
          : ''}</td>
        <td>${p.hint ? `<span class="hint ${hintCls}">${esc(p.hint)}</span>` : ''}</td>
        <td class="num">${editing
          ? `<button class="icon" data-act="save" title="Speichern">✔</button>
             <button class="icon" data-act="cancel" title="Abbrechen">✕</button>`
          : `<button class="icon${monthlyActive ? ' on' : ''}" data-act="monthly" title="Monatspreise">
               <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><rect x="2" y="3" width="12" height="11" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M2 6.5h12M5 1.5v3M11 1.5v3" stroke="currentColor" stroke-width="1.4"/></svg>
             </button>
             <button class="icon" data-act="edit" title="Bearbeiten">✎</button>
             <button class="icon" data-act="delete" title="Löschen">🗑</button>`}</td>
      </tr>`;
  }).join('');
}

$('#btn-period').addEventListener('click', async (e) => {
  const btn = e.currentTarget;
  if (!(await confirmDialog({
    title: 'Wirtschaftsperiode wechseln?',
    message: 'Es wird eine neue Periode ausgelost und alle Preise werden neu berechnet.',
    confirmLabel: 'Periode wechseln',
  }))) return;
  const before = state?.period.type;
  if (await run(() => api('/api/period/next', { method: 'POST' }), btn)) {
    const label = state.labels[state.period.type];
    toast(before === state.period.type ? `${label} hält an!` : `Neue Wirtschaftsperiode: ${label}`);
  }
});

$('#btn-reroll').addEventListener('click', async (e) => {
  const btn = e.currentTarget;
  if (!(await confirmDialog({
    title: 'Preise neu würfeln?',
    message: 'Wirtschafts-, Nachfrage- und Zufallsfaktor werden innerhalb der aktuellen Periode neu gewürfelt.',
    confirmLabel: 'Neu würfeln',
  }))) return;
  run(() => api('/api/prices/reroll', { method: 'POST' }), btn);
});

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
    case 'reroll-zf': {
      const before = state.products.find((p) => p.id === id)?.random_factor;
      if (await run(() => api(`/api/products/${id}/reroll-random`, { method: 'POST' }), btn)) {
        const after = state.products.find((p) => p.id === id)?.random_factor;
        toast(`${name}: Zufallsfaktor ${num(before, 3)} → ${num(after, 3)}`);
      }
      break;
    }
    case 'monthly':
      openMonthlyPrices({
        product: state.products.find((p) => p.id === id),
        gameMonth: state.gameMonth,
        onSaved: (next) => { state = next; render(); },
      });
      break;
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

async function openChart(id) {
  try {
    await openPriceModal({
      labels: state.labels,
      showFactors: true,
      showCount: true,
      load: (range) => api(`/api/products/${id}/history?range=${range}`),
    });
  } catch (err) {
    toast(err.message);
  }
}

run(() => api('/api/state'));
