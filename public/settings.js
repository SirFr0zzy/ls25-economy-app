const $ = (sel) => document.querySelector(sel);
const form = $('#settings-form');
const num = (v, d = 2) => Number(v).toLocaleString('de-DE', { minimumFractionDigits: d, maximumFractionDigits: d });

let defaults = null;
let labels = null;
let saved = null;

function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => (el.hidden = true), 2500);
}

// --- Formular <-> Konfiguration über data-path ("periods.krise.minRange.0") ---

const getPath = (obj, path) => path.split('.').reduce((o, k) => o?.[k], obj);
function setPath(obj, path, value) {
  const keys = path.split('.');
  let o = obj;
  keys.slice(0, -1).forEach((k, i) => (o = o[k] ??= /^\d+$/.test(keys[i + 1]) ? [] : {}));
  o[keys.at(-1)] = value;
}
// Prozentfelder werden als 0..100 angezeigt, aber als 0..1 gespeichert
const round = (v) => Math.round(v * 10000) / 10000;

function fillForm(config) {
  for (const input of form.querySelectorAll('[data-path]')) {
    const v = getPath(config, input.dataset.path);
    input.value = input.hasAttribute('data-percent') ? round(v * 100) : v;
  }
  update();
}

function readForm() {
  const config = {};
  for (const input of form.querySelectorAll('[data-path]')) {
    const v = input.value === '' ? NaN : Number(input.value);
    setPath(config, input.dataset.path, input.hasAttribute('data-percent') ? round(v / 100) : v);
  }
  return config;
}

// --- Aufbau ---

function buildPeriodRows() {
  const pair = (type, key) => `
    <input type="number" step="0.01" data-path="periods.${type}.${key}.0">
    <span class="sep">–</span>
    <input type="number" step="0.01" data-path="periods.${type}.${key}.1">`;
  $('#period-rows').innerHTML = Object.entries(labels).map(([type, label]) => `
    <tr>
      <td><span class="tag ${type}">${label}</span></td>
      <td>${pair(type, 'minRange')}</td>
      <td>${pair(type, 'maxRange')}</td>
      <td class="num" data-total="${type}"></td>
    </tr>`).join('');
}

// --- Live-Vorschau & Prüfung ---

function checkRange(path, [a, b], label, errors) {
  const bad = !(a > 0) || !(b > 0) || a > b;
  if (!(a > 0) || !(b > 0)) errors.push(`${label}: Werte müssen größer 0 sein`);
  else if (a > b) errors.push(`${label}: von darf nicht größer als bis sein`);
  return bad ? [`${path}.0`, `${path}.1`] : [];
}

function validate(config) {
  const errors = [];
  const invalid = [];
  for (const [type, label] of Object.entries(labels)) {
    const p = config.periods[type];
    invalid.push(...checkRange(`periods.${type}.minRange`, p.minRange, `${label} min`, errors));
    invalid.push(...checkRange(`periods.${type}.maxRange`, p.maxRange, `${label} max`, errors));
    if (p.minRange[1] > p.maxRange[0]) {
      errors.push(`${label}: das min-Band muss unterhalb des max-Bands liegen`);
      invalid.push(`periods.${type}.minRange.1`, `periods.${type}.maxRange.0`);
    }
  }
  invalid.push(...checkRange('demandRange', config.demandRange, 'Nachfragefaktor', errors));
  invalid.push(...checkRange('randomRange', config.randomRange, 'Zufallsfaktor', errors));
  for (const [key, label, min] of [['repeatDecay', 'Wiederholungs-Faktor', 0.0001],
    ['hintChance', 'Hinweis-Chance', 0], ['hintThreshold', 'Hinweis-Schwelle', 0]]) {
    if (!(config[key] >= min && config[key] <= 1)) {
      errors.push(`${label}: Wert außerhalb des gültigen Bereichs`);
      invalid.push(key);
    }
  }
  return { errors, invalid };
}

function renderBands(config) {
  const all = Object.values(config.periods).flatMap((p) => [...p.minRange, ...p.maxRange]).filter((v) => v > 0);
  if (!all.length) return ($('#band-preview').innerHTML = '');
  const lo = Math.floor(Math.min(...all, 1) * 10) / 10;
  const hi = Math.ceil(Math.max(...all, 1) * 10) / 10;
  const pos = (v) => `${((v - lo) / (hi - lo || 1)) * 100}%`;
  const width = (a, b) => `${Math.max(((b - a) / (hi - lo || 1)) * 100, 0.6)}%`;

  const rows = Object.entries(labels).map(([type, label]) => {
    const { minRange: mn, maxRange: mx } = config.periods[type];
    return `
      <div class="band-row">
        <span class="tag ${type}">${label}</span>
        <div class="track" title="${label}: min ${num(mn[0])}–${num(mn[1])}, max ${num(mx[0])}–${num(mx[1])}">
          <span class="one" style="left:${pos(1)}"></span>
          <span class="span" style="left:${pos(mn[0])};width:${width(mn[0], mx[1])}"></span>
          <span class="seg" style="left:${pos(mn[0])};width:${width(mn[0], mn[1])};background:var(--${type})"></span>
          <span class="seg" style="left:${pos(mx[0])};width:${width(mx[0], mx[1])};background:var(--${type})"></span>
        </div>
      </div>`;
  }).join('');

  const steps = Math.round((hi - lo) / 0.1);
  const every = Math.ceil(steps / 8);
  const ticks = Array.from({ length: steps + 1 }, (_, i) => lo + i * 0.1)
    .filter((_, i) => i % every === 0)
    .map((v) => `<span style="left:${pos(v)}">${num(v, 1)}</span>`).join('');
  $('#band-preview').innerHTML = rows + `<div class="scale"><span></span><div class="ticks">${ticks}</div></div>`;
}

function update() {
  const config = readForm();
  const { errors, invalid } = validate(config);

  form.querySelectorAll('[data-path]').forEach((i) => i.classList.toggle('invalid', invalid.includes(i.dataset.path)));
  $('#errors').textContent = errors.join('\n');
  form.querySelector('[type=submit]').disabled = errors.length > 0;

  for (const type of Object.keys(labels)) {
    const p = config.periods[type];
    $(`[data-total="${type}"]`).textContent =
      p.minRange[0] > 0 && p.maxRange[1] > 0 ? `${num(p.minRange[0])} – ${num(p.maxRange[1])}` : '–';
  }
  renderBands(config);

  const d = config.repeatDecay;
  if (d > 0 && d <= 1) {
    // Chance, dass die aktuelle Periode direkt nochmal kommt (andere zwei haben Gewicht 1)
    const chances = [1, 2, 3].map((k) => `${Math.round((d ** k / (d ** k + 2)) * 100)} %`);
    $('#decay-help').textContent =
      `Chance, dass dieselbe Periode direkt nochmal kommt: ${chances.join(' → ')} (nach 1×, 2×, 3× hintereinander). 1 = keine Abschwächung.`;
  }

  const dirty = JSON.stringify(config) !== JSON.stringify(saved);
  $('#status').textContent = dirty ? 'Ungespeicherte Änderungen' : 'Gespeichert';
}

// --- Laden & Speichern ---

function applyResponse(data) {
  defaults = data.defaults;
  labels = data.labels;
  saved = data.config;
}

async function load() {
  const res = await fetch('/api/settings');
  applyResponse(await res.json());
  buildPeriodRows();
  fillForm(saved);
}

form.addEventListener('input', update);

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = form.querySelector('[type=submit]');
  btn.disabled = true;
  try {
    const res = await fetch('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(readForm()),
    });
    const data = await res.json();
    if (!res.ok) {
      $('#errors').textContent = data.error;
      return;
    }
    applyResponse(data);
    fillForm(saved);
    toast('Gespeichert – gilt ab dem nächsten Würfeln bzw. der nächsten Periode');
  } catch (err) {
    toast(err.message);
  } finally {
    update();
  }
});

$('#btn-defaults').addEventListener('click', () => {
  fillForm(defaults);
  toast('Standardwerte geladen – zum Übernehmen speichern');
});

$('#btn-clear-history').addEventListener('click', async (e) => {
  if (!confirm('Gesamten Preis- und Periodenverlauf wirklich löschen? Das kann nicht rückgängig gemacht werden.')) return;
  const btn = e.currentTarget;
  btn.disabled = true;
  try {
    const res = await fetch('/api/history', { method: 'DELETE' });
    if (!res.ok) throw new Error((await res.json()).error || res.statusText);
    toast('Verlauf gelöscht');
  } catch (err) {
    toast(err.message);
  } finally {
    btn.disabled = false;
  }
});

window.addEventListener('beforeunload', (e) => {
  if (saved && JSON.stringify(readForm()) !== JSON.stringify(saved)) e.preventDefault();
});

load().catch((err) => toast(err.message));
