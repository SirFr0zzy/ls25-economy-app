// Preisverlauf-Fenster (Diagramm + Datentabelle), genutzt von Markt- und Adminbereich.
// showFactors = false blendet Wirtschafts-, Nachfrage- und Zufallsfaktor aus, showCount die Anzahl der Datenpunkte.
// Ohne product.base_price (Marktansicht) gibt es keine Basispreis-Linie, Δ bezieht sich dann auf den Vorpreis.
import { renderPriceChart } from './chart.js';

const money = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });
const moneyShort = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
const num = (v, d = 2) => Number(v).toLocaleString('de-DE', { minimumFractionDigits: d, maximumFractionDigits: d });
const format = {
  money: (v) => money.format(v),
  moneyShort: (v) => moneyShort.format(v),
  num: (v) => num(v),
  date: (d) => new Date(d).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }),
};

let modal = null;
let current = null; // { product, history, labels }
let chart = null;

const q = (sel) => modal.querySelector(sel);

function build() {
  modal = document.createElement('dialog');
  modal.className = 'modal';
  modal.innerHTML = `
    <div class="modal-head">
      <div>
        <h2 class="modal-kicker">Preisverlauf</h2>
        <div class="modal-title" data-title>–</div>
      </div>
      <button class="icon close" data-close title="Schließen">✕</button>
    </div>
    <div class="stats" data-stats></div>
    <div class="chart" data-chart></div>
    <div class="chart-legend" data-legend></div>
    <div class="table-wrap modal-table">
      <table>
        <thead><tr data-head></tr></thead>
        <tbody data-rows></tbody>
      </table>
    </div>`;
  document.body.appendChild(modal);

  q('[data-close]').addEventListener('click', () => modal.close());
  modal.addEventListener('click', (e) => {
    if (e.target !== modal) return;
    const r = modal.getBoundingClientRect();
    const inside = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
    if (!inside) modal.close();
  });
  q('[data-rows]').addEventListener('pointerover', (e) => {
    const row = e.target.closest('tr[data-i]');
    if (row) chart?.highlight(Number(row.dataset.i));
  });
  q('[data-rows]').addEventListener('pointerleave', () => chart?.highlight(null));
  window.addEventListener('resize', () => { if (modal.open) draw(); });
}

function setActiveRow(i) {
  q('[data-rows]').querySelectorAll('tr.active').forEach((r) => r.classList.remove('active'));
  if (i == null) return;
  const row = q(`tr[data-i="${i}"]`);
  row?.classList.add('active');
  row?.scrollIntoView({ block: 'nearest' });
}

function draw() {
  const { product, history, labels } = current;
  chart = renderPriceChart(q('[data-chart]'), {
    history, basePrice: product.base_price ?? null, periodLabels: labels, format, onHover: setActiveRow,
  });
}

/**
 * @param {{ product: object, history: object[], labels: Record<string,string>, showFactors?: boolean, showCount?: boolean }} opts
 */
export function openPriceModal({ product, history, labels, showFactors = false, showCount = false }) {
  if (!modal) build();
  current = { product, history, labels };
  const prices = history.map((h) => h.price);
  const hasBase = product.base_price != null;
  const avg = prices.reduce((a, b) => a + b, 0) / (prices.length || 1);

  q('[data-title]').textContent = product.name;
  q('[data-stats]').innerHTML = [
    ['Aktuell', prices.at(-1)], ...(hasBase ? [['Basis', product.base_price]] : []),
    ['Minimum', Math.min(...prices)], ['Maximum', Math.max(...prices)], ['Durchschnitt', avg],
  ].map(([k, v]) => `<dl class="stat"><dt>${k}</dt><dd>${prices.length ? money.format(v) : '–'}</dd></dl>`).join('')
    + (showCount ? `<dl class="stat"><dt>Datenpunkte</dt><dd>${prices.length}</dd></dl>` : '');

  q('[data-legend]').innerHTML =
    '<span><span class="sw line"></span>Preis</span>'
    + (hasBase ? '<span><span class="sw dash"></span>Basispreis</span>' : '')
    + Object.entries(labels).map(([k, v]) =>
      `<span><span class="sw" style="background:var(--${k});opacity:.35"></span>${v}</span>`).join('');

  q('[data-head]').innerHTML = '<th>Zeitpunkt</th><th>Periode</th>'
    + (showFactors ? '<th class="num">WF</th><th class="num">Nachfrage</th><th class="num">Zufall</th>' : '')
    + `<th class="num">Preis</th><th class="num">${hasBase ? 'Δ Basis' : 'Δ Vorher'}</th>`;

  // Neueste zuerst
  q('[data-rows]').innerHTML = history.map((h, i) => {
    const ref = hasBase ? product.base_price : history[i - 1]?.price;
    const delta = ref ? h.price / ref - 1 : null;
    const cls = delta > 0.0001 ? 'up' : delta < -0.0001 ? 'down' : '';
    return `<tr data-i="${i}">
      <td>${new Date(h.created_at).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'medium' })}</td>
      <td><span class="tag ${h.period_type}">${labels[h.period_type]}</span></td>
      ${showFactors ? `
      <td class="num">${num(h.economy_factor)}</td>
      <td class="num">${num(h.demand_factor)}</td>
      <td class="num">${num(h.random_factor)}</td>` : ''}
      <td class="num price">${money.format(h.price)}</td>
      <td class="num ${cls}">${delta == null ? '–' : `${delta >= 0 ? '+' : ''}${num(delta * 100, 1)} %`}</td>
    </tr>`;
  }).reverse().join('');

  modal.showModal();
  draw();
}
