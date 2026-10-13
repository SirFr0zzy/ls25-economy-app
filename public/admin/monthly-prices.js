// Editor für Monatspreise: 12 Eingabefelder + Diagramm mit ziehbaren Punkten.
// Feld ändern → Punkt bewegt sich, Punkt ziehen → Feld ändert sich (live, in beide Richtungen).
import { niceTicks } from '../chart.js';
import { api, confirmDialog, toast } from '../ui.js';

const MONTHS = ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'];
const MONTHS_LONG = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni',
  'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const NS = 'http://www.w3.org/2000/svg';
const HEIGHT = 260;
const M = { top: 24, right: 20, bottom: 30, left: 78 };

const money = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
const moneyShort = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });

let dialog = null;
let product = null;      // { id, name, base_price, monthly_prices }
let values = [];         // 12 Zahlen
let savedJson = '';
let gameMonth = null;
let domain = [0, 1];     // y-Bereich, bleibt während des Ziehens fest
let onSaved = null;
let geom = null;         // aktuelle Diagramm-Geometrie für Umrechnung Pixel ↔ Preis

const q = (sel) => dialog.querySelector(sel);

function el(tag, attrs = {}, parent) {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  if (parent) parent.appendChild(node);
  return node;
}

// Schrittweite fürs Ziehen/Pfeiltasten: ~1/200 des sichtbaren Bereichs, auf "runde" Werte
function step() {
  const raw = Math.max(1, (domain[1] - domain[0]) / 200); // mind. 1 €, sonst Schritte mit Cent
  const mag = 10 ** Math.floor(Math.log10(raw || 1));
  return [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= raw);
}
const roundTo = (v, s) => Math.round(v / s) * s;

function computeDomain() {
  const all = [...values, product.base_price];
  const lo = Math.min(...all), hi = Math.max(...all);
  const pad = (hi - lo) * 0.25 || hi * 0.2 || 10;
  domain = [Math.max(0, lo - pad), hi + pad];
}

function build() {
  dialog = document.createElement('dialog');
  dialog.className = 'modal monthly';
  dialog.innerHTML = `
    <div class="modal-head">
      <div>
        <h2 class="modal-kicker">Monatspreise</h2>
        <div class="modal-title" data-title>–</div>
      </div>
      <button class="icon close" data-close title="Schließen">✕</button>
    </div>
    <p class="note mp-help" data-help></p>
    <div class="mp-chart" data-chart></div>
    <div class="mp-grid" data-grid>
      ${MONTHS_LONG.map((m, i) => `
        <label class="mp-field" data-month="${i}">
          <span>${m}</span>
          <input type="number" min="0" step="1" inputmode="numeric" data-i="${i}">
        </label>`).join('')}
    </div>
    <div class="mp-actions">
      <button type="button" class="secondary" data-act="fill">Alle auf Basispreis</button>
      <button type="button" class="secondary" data-act="remove">Monatspreise entfernen</button>
      <button type="button" class="secondary" data-act="export" title="12 Spalten Januar–Dezember mit den aktuellen Werten">Als Excel exportieren</button>
      <span class="spacer"></span>
      <span class="errors" data-error></span>
      <button type="button" class="secondary" data-act="cancel">Abbrechen</button>
      <button type="button" data-act="save">Speichern</button>
    </div>`;
  document.body.appendChild(dialog);

  // Feld → Punkt
  q('[data-grid]').addEventListener('input', (e) => {
    const i = Number(e.target.dataset.i);
    const v = e.target.value === '' ? NaN : Number(e.target.value);
    values[i] = Number.isFinite(v) && v >= 0 ? v : values[i];
    e.target.classList.toggle('invalid', !(Number.isFinite(v) && v >= 0));
    draw();
  });
  // Nach dem Tippen Skala anpassen, falls ein Wert außerhalb liegt
  q('[data-grid]').addEventListener('change', () => { computeDomain(); draw(); });
  q('[data-grid]').addEventListener('focusin', (e) => highlight(Number(e.target.dataset.i)));
  q('[data-grid]').addEventListener('focusout', () => highlight(null));

  q('[data-close]').addEventListener('click', () => close());
  q('[data-act="cancel"]').addEventListener('click', () => close());
  q('[data-act="save"]').addEventListener('click', save);
  q('[data-act="fill"]').addEventListener('click', () => {
    values = values.map(() => product.base_price);
    syncInputs(); computeDomain(); draw();
  });
  q('[data-act="remove"]').addEventListener('click', removeAll);
  q('[data-act="export"]').addEventListener('click', exportXlsx);
  dialog.addEventListener('cancel', (e) => { e.preventDefault(); close(); }); // Esc
  dialog.addEventListener('click', (e) => {
    if (e.target !== dialog) return;
    const r = dialog.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) close();
  });
  window.addEventListener('resize', () => { if (dialog.open) draw(); });
}

function syncInputs(except = null) {
  dialog.querySelectorAll('[data-grid] input').forEach((input, i) => {
    if (i === except) return;
    input.value = values[i];
    input.classList.remove('invalid');
  });
}

let activeIndex = null;
function highlight(i) {
  activeIndex = i;
  dialog.querySelectorAll('.mp-field').forEach((f, k) => f.classList.toggle('active', k === i));
  draw();
}

function draw() {
  const container = q('[data-chart]');
  container.innerHTML = '';
  const width = Math.max(container.clientWidth, 320);
  const innerW = width - M.left - M.right;
  const innerH = HEIGHT - M.top - M.bottom;
  const [lo, hi] = domain;
  const x = (i) => M.left + (i + 0.5) * (innerW / 12);
  const y = (v) => M.top + innerH - ((Math.min(Math.max(v, lo), hi) - lo) / (hi - lo)) * innerH;
  geom = { lo, hi, innerH, height: HEIGHT, width };

  const svg = el('svg', { viewBox: `0 0 ${width} ${HEIGHT}`, role: 'img', 'aria-label': 'Monatspreise' }, container);

  // Spielmonat hervorheben
  if (gameMonth) {
    el('rect', { x: x(gameMonth - 1) - innerW / 24, y: M.top, width: innerW / 12, height: innerH, class: 'mp-now' }, svg);
    el('text', { x: x(gameMonth - 1), y: M.top - 8, 'text-anchor': 'middle', class: 'mp-now-label' }, svg).textContent = 'Spielmonat';
  }

  const grid = el('g', { class: 'grid' }, svg);
  const axis = el('g', { class: 'axis' }, svg);
  for (const t of niceTicks(lo, hi)) {
    if (t < lo || t > hi) continue;
    el('line', { x1: M.left, x2: M.left + innerW, y1: y(t), y2: y(t) }, grid);
    el('text', { x: M.left - 8, y: y(t) + 4, 'text-anchor': 'end' }, axis).textContent = moneyShort.format(t);
  }
  MONTHS.forEach((m, i) => {
    el('text', { x: x(i), y: HEIGHT - 8, 'text-anchor': 'middle' }, axis).textContent = m;
  });

  // Basispreis als Referenz
  const by = y(product.base_price);
  el('line', { x1: M.left, x2: M.left + innerW, y1: by, y2: by, class: 'base' }, svg);
  el('text', { x: M.left + innerW, y: by - 5, 'text-anchor': 'end', class: 'base-label' }, svg)
    .textContent = `Basis ${money.format(product.base_price)}`;

  el('path', { class: 'line', d: values.map((v, i) => `${i ? 'L' : 'M'}${x(i)},${y(v)}`).join(' ') }, svg);

  values.forEach((v, i) => {
    const g = el('g', {
      class: `mp-point${i === activeIndex ? ' active' : ''}`, tabindex: 0, role: 'slider',
      'aria-label': MONTHS_LONG[i], 'aria-valuenow': v, 'aria-valuetext': money.format(v), 'data-i': i,
    }, svg);
    el('circle', { cx: x(i), cy: y(v), r: 16, class: 'mp-hit' }, g); // großes Ziehziel
    el('circle', { cx: x(i), cy: y(v), r: i === activeIndex ? 7 : 5.5, class: 'mp-dot' }, g);
    if (i === activeIndex) {
      el('text', { x: x(i), y: y(v) - 14, 'text-anchor': 'middle', class: 'mp-value' }, g).textContent = money.format(v);
    }
  });
}

// Punkt ziehen → Wert ändern
function valueFromPointer(e) {
  const svg = q('[data-chart] svg');
  const rect = svg.getBoundingClientRect();
  const sy = ((e.clientY - rect.top) / rect.height) * geom.height;
  const ratio = 1 - (sy - M.top) / geom.innerH;
  const v = geom.lo + Math.min(Math.max(ratio, 0), 1) * (geom.hi - geom.lo);
  return Math.max(0, roundTo(v, step()));
}

function setValue(i, v) {
  values[i] = Math.round(v);
  const input = dialog.querySelector(`[data-grid] input[data-i="${i}"]`);
  input.value = values[i];
  input.classList.remove('invalid');
}

function attachDrag() {
  const chart = q('[data-chart]');
  let dragging = null;

  chart.addEventListener('pointerdown', (e) => {
    const point = e.target.closest('.mp-point');
    if (!point) return;
    e.preventDefault();
    dragging = Number(point.dataset.i);
    chart.setPointerCapture(e.pointerId);
    chart.classList.add('dragging');
    activeIndex = dragging;
    dialog.querySelectorAll('.mp-field').forEach((f, k) => f.classList.toggle('active', k === dragging));
  });
  chart.addEventListener('pointermove', (e) => {
    if (dragging == null) return;
    setValue(dragging, valueFromPointer(e));
    draw();
  });
  const end = () => {
    if (dragging == null) return;
    dragging = null;
    chart.classList.remove('dragging');
    computeDomain(); // nach dem Loslassen neu skalieren → man kann weiter nach oben/unten ziehen
    draw();
  };
  chart.addEventListener('pointerup', end);
  chart.addEventListener('pointercancel', end);

  // Tastatur: Pfeil hoch/runter (mit Shift ×10)
  chart.addEventListener('keydown', (e) => {
    const point = e.target.closest('.mp-point');
    if (!point || !['ArrowUp', 'ArrowDown'].includes(e.key)) return;
    e.preventDefault();
    const i = Number(point.dataset.i);
    const delta = step() * (e.shiftKey ? 10 : 1) * (e.key === 'ArrowUp' ? 1 : -1);
    setValue(i, Math.max(0, values[i] + delta));
    if (values[i] > domain[1] || values[i] < domain[0]) computeDomain();
    activeIndex = i;
    draw();
    q(`.mp-point[data-i="${i}"]`)?.focus();
  });
  chart.addEventListener('focusin', (e) => {
    const point = e.target.closest('.mp-point');
    if (point && activeIndex !== Number(point.dataset.i)) {
      highlight(Number(point.dataset.i));
      q(`.mp-point[data-i="${point.dataset.i}"]`)?.focus();
    }
  });
}

const isDirty = () => JSON.stringify(values) !== savedJson;

async function close() {
  if (isDirty() && !(await confirmDialog({
    title: 'Änderungen verwerfen?',
    message: 'Die geänderten Monatspreise wurden noch nicht gespeichert.',
    confirmLabel: 'Verwerfen',
    danger: true,
  }))) return;
  dialog.close();
}

async function save() {
  if (dialog.querySelector('[data-grid] input.invalid')) {
    q('[data-error]').textContent = 'Bitte alle Felder mit Zahlen ≥ 0 füllen';
    return;
  }
  q('[data-error]').textContent = '';
  try {
    const state = await api(`/api/products/${product.id}/monthly-prices`, { method: 'PUT', body: { prices: values } });
    savedJson = JSON.stringify(values);
    dialog.close();
    toast(`Monatspreise für „${product.name}“ gespeichert`);
    onSaved?.(state);
  } catch (err) {
    q('[data-error]').textContent = err.message;
  }
}

// Exportiert die Werte, die gerade im Editor stehen (auch ungespeicherte)
async function exportXlsx() {
  const btn = q('[data-act="export"]');
  btn.disabled = true;
  try {
    const res = await fetch(`/api/products/${product.id}/monthly-prices/export`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prices: values }),
    });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || res.statusText);
    const url = URL.createObjectURL(await res.blob());
    const a = Object.assign(document.createElement('a'), { href: url, download: `Monatspreise_${product.name}.xlsx` });
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (err) {
    q('[data-error]').textContent = err.message;
  } finally {
    btn.disabled = false;
  }
}

async function removeAll() {
  if (!(await confirmDialog({
    title: 'Monatspreise entfernen?',
    message: `„${product.name}“ nutzt danach in jedem Monat wieder den Basispreis.`,
    confirmLabel: 'Entfernen',
    danger: true,
  }))) return;
  try {
    const state = await api(`/api/products/${product.id}/monthly-prices`, { method: 'PUT', body: { prices: null } });
    savedJson = JSON.stringify(values);
    dialog.close();
    toast('Monatspreise entfernt');
    onSaved?.(state);
  } catch (err) {
    q('[data-error]').textContent = err.message;
  }
}

/**
 * @param {{ product: object, gameMonth: number|null, onSaved: (state) => void }} opts
 */
export function openMonthlyPrices(opts) {
  if (!dialog) { build(); attachDrag(); }
  product = opts.product;
  gameMonth = opts.gameMonth;
  onSaved = opts.onSaved;
  const hasMonthly = Array.isArray(product.monthly_prices);
  values = hasMonthly ? [...product.monthly_prices] : Array(12).fill(product.base_price);
  savedJson = JSON.stringify(values);
  activeIndex = null;

  q('[data-title]').textContent = product.name;
  q('[data-help]').textContent = (hasMonthly
    ? 'Diese Preise gelten als Basispreis im jeweiligen Spielmonat.'
    : 'Noch keine Monatspreise – alle Monate starten beim Basispreis.')
    + ' Werte eintippen oder die Punkte im Diagramm ziehen (Pfeiltasten: fein, mit Shift: grob).'
    + (gameMonth ? ` Aktueller Spielmonat: ${MONTHS_LONG[gameMonth - 1]}.` : ' Ohne Spielzeit gilt der Basispreis.');
  q('[data-act="remove"]').hidden = !hasMonthly;
  q('[data-error]').textContent = '';
  dialog.querySelectorAll('.mp-field').forEach((f, i) => f.classList.toggle('now', i + 1 === gameMonth));
  syncInputs();
  computeDomain();
  dialog.showModal();
  draw();
}
