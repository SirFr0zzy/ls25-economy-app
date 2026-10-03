// Preisverlauf als SVG-Liniendiagramm mit Periodenbändern, optionaler Basispreis-Linie und Hover-Tooltip.

const NS = 'http://www.w3.org/2000/svg';
const HEIGHT = 300;
const M = { top: 22, right: 16, bottom: 28, left: 78 };

function el(tag, attrs = {}, parent) {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  if (parent) parent.appendChild(node);
  return node;
}

export function niceTicks(min, max, count = 5) {
  const raw = (max - min) / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw);
  const ticks = [];
  for (let v = Math.ceil(min / step) * step; v <= max + 1e-9; v += step) ticks.push(v);
  return ticks;
}

/**
 * @param container  Element, in das gezeichnet wird
 * @param opts.history  [{created_at, price, period_id, period_type, ...}] chronologisch
 * @param opts.basePrice  Referenzlinie (optional, null = keine)
 * @param opts.periodLabels  { krise: 'Krise', ... }
 * @param opts.format  { money(v), moneyShort(v), num(v), date(d) }
 * @param opts.onHover  (index|null) => void
 * @returns { highlight(index|null) }
 */
export function renderPriceChart(container, { history, basePrice, periodLabels, format, onHover }) {
  container.innerHTML = '';
  const width = Math.max(container.clientWidth, 300);
  const svg = el('svg', { viewBox: `0 0 ${width} ${HEIGHT}`, role: 'img', 'aria-label': 'Preisverlauf' }, container);
  const innerW = width - M.left - M.right;
  const innerH = HEIGHT - M.top - M.bottom;

  if (!history.length) {
    el('text', { x: width / 2, y: HEIGHT / 2, 'text-anchor': 'middle', class: 'empty' }, svg)
      .textContent = 'Keine Preisdaten in diesem Zeitraum';
    return { highlight() {} };
  }

  const prices = history.map((h) => h.price);
  const refs = basePrice != null ? [basePrice] : [];
  let lo = Math.min(...prices, ...refs);
  let hi = Math.max(...prices, ...refs);
  const pad = (hi - lo) * 0.08 || hi * 0.05 || 1;
  const ticks = niceTicks(lo - pad, hi + pad);
  lo = Math.min(lo - pad, ticks[0]);
  hi = Math.max(hi + pad, ticks.at(-1));

  const n = history.length;
  const x = (i) => M.left + (n === 1 ? innerW / 2 : (i / (n - 1)) * innerW);
  const y = (v) => M.top + innerH - ((v - lo) / (hi - lo)) * innerH;
  const half = n === 1 ? innerW / 2 : innerW / (n - 1) / 2;

  // Periodenbänder (aufeinanderfolgende Punkte derselben Periode)
  const bands = el('g', {}, svg);
  for (let i = 0; i < n;) {
    let j = i;
    while (j + 1 < n && history[j + 1].period_id === history[i].period_id) j++;
    const x0 = Math.max(M.left, x(i) - half);
    const x1 = Math.min(M.left + innerW, x(j) + half);
    el('rect', {
      x: x0, y: M.top, width: Math.max(x1 - x0, 1), height: innerH,
      class: 'band', fill: `var(--${history[i].period_type})`,
    }, bands);
    if (x1 - x0 > 44) {
      el('text', { x: x0 + 4, y: M.top - 6, class: 'band-label' }, bands)
        .textContent = periodLabels[history[i].period_type];
    }
    i = j + 1;
  }

  // Raster + y-Achse
  const grid = el('g', { class: 'grid' }, svg);
  const axis = el('g', { class: 'axis' }, svg);
  for (const t of ticks) {
    el('line', { x1: M.left, x2: M.left + innerW, y1: y(t), y2: y(t) }, grid);
    el('text', { x: M.left - 8, y: y(t) + 4, 'text-anchor': 'end' }, axis).textContent = format.moneyShort(t);
  }

  // x-Achse: wenige Datumsbeschriftungen
  const labelCount = Math.min(n, Math.max(2, Math.floor(innerW / 130)));
  const idxs = n === 1 ? [0] : [...new Set(Array.from({ length: labelCount },
    (_, k) => Math.round((k / (labelCount - 1)) * (n - 1))))];
  for (const i of idxs) {
    const anchor = n === 1 ? 'middle' : i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle';
    el('text', { x: x(i), y: HEIGHT - 8, 'text-anchor': anchor }, axis).textContent = format.date(history[i].created_at);
  }

  // Basispreis
  if (basePrice != null) {
    el('line', { x1: M.left, x2: M.left + innerW, y1: y(basePrice), y2: y(basePrice), class: 'base' }, svg);
    el('text', { x: M.left + innerW, y: y(basePrice) - 5, 'text-anchor': 'end', class: 'base-label' }, svg)
      .textContent = `Basis ${format.money(basePrice)}`;
  }

  // Preislinie
  el('path', { class: 'line', d: history.map((h, i) => `${i ? 'L' : 'M'}${x(i)},${y(h.price)}`).join(' ') }, svg);
  if (n === 1) el('circle', { cx: x(0), cy: y(history[0].price), r: 4, class: 'dot' }, svg);

  // Hover-Ebene
  const cross = el('line', { y1: M.top, y2: M.top + innerH, class: 'cross', visibility: 'hidden' }, svg);
  const dot = el('circle', { r: 5, class: 'dot', visibility: 'hidden' }, svg);
  const tip = document.createElement('div');
  tip.className = 'tooltip';
  tip.hidden = true;
  container.appendChild(tip);

  function highlight(i) {
    const show = i != null;
    cross.setAttribute('visibility', show ? 'visible' : 'hidden');
    dot.setAttribute('visibility', show ? 'visible' : 'hidden');
    tip.hidden = !show;
    if (!show) return;
    const h = history[i];
    cross.setAttribute('x1', x(i));
    cross.setAttribute('x2', x(i));
    dot.setAttribute('cx', x(i));
    dot.setAttribute('cy', y(h.price));
    tip.innerHTML = `
      <div class="tt-price">${format.money(h.price)}</div>
      <div>${periodLabels[h.period_type]}${h.economy_factor != null ? ` · WF ${format.num(h.economy_factor)}` : ''}</div>
      ${h.demand_factor != null
        ? `<div class="tt-muted">NF ${format.num(h.demand_factor)} · ZF ${format.num(h.random_factor, 3)}</div>` : ''}
      <div class="tt-muted">${format.date(h.created_at)}</div>`;
    // Tooltip neben den Punkt, auf der Seite mit mehr Platz
    const scale = container.clientWidth / width;
    const px = x(i) * scale;
    const left = px > container.clientWidth / 2 ? px - tip.offsetWidth - 12 : px + 12;
    tip.style.left = `${left}px`;
    tip.style.top = `${Math.max(0, y(h.price) * scale - tip.offsetHeight / 2)}px`;
  }

  const overlay = el('rect', { x: M.left - half, y: 0, width: innerW + 2 * half, height: HEIGHT, fill: 'transparent' }, svg);
  overlay.addEventListener('pointermove', (e) => {
    const rect = svg.getBoundingClientRect();
    const sx = ((e.clientX - rect.left) / rect.width) * width;
    const i = n === 1 ? 0 : Math.min(n - 1, Math.max(0, Math.round(((sx - M.left) / innerW) * (n - 1))));
    highlight(i);
    onHover?.(i);
  });
  overlay.addEventListener('pointerleave', () => { highlight(null); onHover?.(null); });

  return { highlight };
}
