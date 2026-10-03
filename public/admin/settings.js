import { api, confirmDialog, toast } from '../ui.js';

const $ = (sel) => document.querySelector(sel);
const form = $('#settings-form');
const num = (v, d = 2) => Number(v).toLocaleString('de-DE', { minimumFractionDigits: d, maximumFractionDigits: d });

let defaults = null;
let labels = null;
let saved = null;


// --- Formular <-> Konfiguration über data-path ("scale.0") ---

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
    if (input.type === 'checkbox') input.checked = Boolean(v);
    else input.value = input.hasAttribute('data-percent') ? round(v * 100) : v;
  }
  update();
}

function readForm() {
  const config = {};
  for (const input of form.querySelectorAll('[data-path]')) {
    if (input.type === 'checkbox') {
      setPath(config, input.dataset.path, input.checked);
      continue;
    }
    const v = input.value === '' ? NaN : Number(input.value);
    setPath(config, input.dataset.path, input.hasAttribute('data-percent') ? round(v / 100) : v);
  }
  return config;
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
  config.scale.forEach((v, i) => {
    if (!(v > 0)) invalid.push(`scale.${i}`);
  });
  if (config.scale.some((v) => !(v > 0))) errors.push('Wirtschaftsfaktor: alle 4 Punkte müssen größer 0 sein');
  else config.scale.forEach((v, i) => {
    if (i > 0 && v < config.scale[i - 1]) {
      invalid.push(`scale.${i}`);
      if (!errors.length) errors.push('Wirtschaftsfaktor: die Punkte müssen aufsteigend sortiert sein');
    }
  });
  invalid.push(...checkRange('demandRange', config.demandRange, 'Nachfragefaktor', errors));
  invalid.push(...checkRange('randomRange', config.randomRange, 'Zufallsfaktor', errors));
  for (const [key, label, min] of [['repeatDecay', 'Wiederholungs-Faktor', 0.0001],
    ['hintChance', 'Hinweis-Chance', 0], ['hintThreshold', 'Hinweis-Schwelle', 0], ['plannedShare', 'Planbarer Anteil', 0]]) {
    if (!(config[key] >= min && config[key] <= 1)) {
      errors.push(`${label}: Wert außerhalb des gültigen Bereichs`);
      invalid.push(key);
    }
  }
  if (!Number.isInteger(config.autoPeriodMonths) || config.autoPeriodMonths < 1 || config.autoPeriodMonths > 120) {
    errors.push('Automatischer Wechsel: ganze Zahl von 1 bis 120 Monaten');
    invalid.push('autoPeriodMonths');
  }
  return { errors, invalid };
}

// --- Skala mit 4 verschiebbaren Punkten ---

const SCALE_POINTS = [
  ['krise', 'Krise min'], ['normal', 'Übergang Krise – Normal'],
  ['boom', 'Übergang Normal – Boom'], ['boom', 'Boom max'],
];
const track = $('#scale-track');
let axis = [0.5, 1.5];
let dragging = false;

// Achse mindestens 0,5–1,5, wächst bei größeren Werten mit (beim Ziehen eingefroren)
function computeAxis(scale) {
  const ok = scale.filter((v) => v > 0);
  if (!ok.length) return [0.5, 1.5];
  return [Math.min(0.5, Math.floor(Math.min(...ok) * 10) / 10), Math.max(1.5, Math.ceil(Math.max(...ok) * 10) / 10)];
}
const axisPos = (v) => ((v - axis[0]) / (axis[1] - axis[0])) * 100;

function buildScale() {
  track.innerHTML = ['krise', 'normal', 'boom'].map((t) => `<span class="zone ${t}" data-zone="${t}"></span>`).join('')
    + SCALE_POINTS.map(([type, label], i) => `<button type="button" class="handle ${type}" data-i="${i}" role="slider" aria-label="${label}"></button>`).join('');
  track.querySelectorAll('.handle').forEach((h) => {
    h.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      h.setPointerCapture(e.pointerId);
      dragging = true;
      axis = computeAxis(readForm().scale);
    });
    h.addEventListener('pointermove', (e) => {
      if (!h.hasPointerCapture(e.pointerId)) return;
      const i = Number(h.dataset.i);
      const rect = track.getBoundingClientRect();
      let v = axis[0] + ((e.clientX - rect.left) / rect.width) * (axis[1] - axis[0]);
      const scale = readForm().scale;
      v = Math.round(v * 100) / 100;
      v = Math.max(i > 0 ? scale[i - 1] : axis[0], Math.min(i < 3 ? scale[i + 1] : axis[1], v));
      const input = $(`[data-path="scale.${i}"]`);
      if (Number(input.value) !== v) {
        input.value = v;
        form.dispatchEvent(new Event('input'));
      }
    });
    const end = () => { dragging = false; update(); };
    h.addEventListener('pointerup', end);
    h.addEventListener('pointercancel', end);
    h.addEventListener('keydown', (e) => {
      const d = { ArrowLeft: -0.01, ArrowDown: -0.01, ArrowRight: 0.01, ArrowUp: 0.01 }[e.key];
      if (!d) return;
      e.preventDefault();
      const input = $(`[data-path="scale.${h.dataset.i}"]`);
      input.value = Math.round((Number(input.value) + d) * 100) / 100;
      form.dispatchEvent(new Event('input'));
    });
  });
}

function renderScale(config) {
  const { scale } = config;
  if (!dragging) axis = computeAxis(scale);
  const valid = scale.every((v) => v > 0);
  track.querySelectorAll('.handle').forEach((h, i) => {
    h.style.left = `${axisPos(scale[i] > 0 ? scale[i] : axis[0])}%`;
    h.setAttribute('aria-valuenow', scale[i]);
    h.title = `${SCALE_POINTS[i][1]}: ${num(scale[i])}`;
  });
  [['krise', 0, 1], ['normal', 1, 2], ['boom', 2, 3]].forEach(([t, a, b]) => {
    const z = track.querySelector(`[data-zone="${t}"]`);
    z.style.left = `${axisPos(scale[a])}%`;
    z.style.width = `${Math.max(axisPos(scale[b]) - axisPos(scale[a]), 0)}%`;
    z.style.display = valid ? '' : 'none';
  });
  const steps = Math.round((axis[1] - axis[0]) / 0.1);
  const every = Math.ceil(steps / 10);
  $('#scale-axis').innerHTML = Array.from({ length: steps + 1 }, (_, i) => axis[0] + i * 0.1)
    .filter((_, i) => i % every === 0)
    .map((v) => `<span style="left:${axisPos(v)}%">${num(v, 1)}</span>`).join('');
  $('#scale-help').textContent = valid
    ? `Krise: ${num(scale[0])} – ${num(scale[1])} · Normal: ${num(scale[1])} – ${num(scale[2])} · Boom: ${num(scale[2])} – ${num(scale[3])}`
    : '';
}

function update() {
  const config = readForm();
  const { errors, invalid } = validate(config);

  form.querySelectorAll('[data-path]').forEach((i) => i.classList.toggle('invalid', invalid.includes(i.dataset.path)));
  $('#errors').textContent = errors.join('\n');
  form.querySelector('[type=submit]').disabled = errors.length > 0;

  renderScale(config);

  const d = config.repeatDecay;
  if (d > 0 && d <= 1) {
    // Chance, dass die aktuelle Periode direkt nochmal kommt (andere zwei haben Gewicht 1)
    const chances = [1, 2, 3].map((k) => `${Math.round((d ** k / (d ** k + 2)) * 100)} %`);
    $('#decay-help').textContent =
      `Chance, dass dieselbe Periode direkt nochmal kommt: ${chances.join(' → ')} (nach 1×, 2×, 3× hintereinander). 1 = keine Abschwächung.`;
  }

  // Mögliche Preisspanne relativ zum Monatspreis (Krise-Minimum bis Boom-Maximum)
  const s = config.plannedShare;
  if (s >= 0 && s <= 1) {
    const lowF = config.scale[0] * config.demandRange[0] * config.randomRange[0];
    const highF = config.scale[3] * config.demandRange[1] * config.randomRange[1];
    const pctOf = (f) => Math.round((s + (1 - s) * f) * 100);
    $('#planned-help').textContent = Number.isFinite(lowF) && Number.isFinite(highF)
      ? `${Math.round(s * 100)} % planbar, ${Math.round((1 - s) * 100)} % Zufall → Preise liegen zwischen ${pctOf(lowF)} % und ${pctOf(highF)} % des Monatspreises (bei 0 % planbar: ${Math.round(lowF * 100)} % bis ${Math.round(highF * 100)} %).`
      : '';
  }

  $('#autoPeriodMonths').disabled = !config.autoPeriodEnabled;
  $('#auto-help').textContent = config.autoPeriodEnabled
    ? `Neue Periode, wenn seit Beginn der aktuellen Periode ${config.autoPeriodMonths} Spielmonat${config.autoPeriodMonths === 1 ? '' : 'e'} vergangen sind. Ein manueller Wechsel startet die Zählung neu.`
    : 'Aus – die Periode wechselt nur über den Knopf „Wirtschaftsperiode wechseln“.';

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
  applyResponse(await api('/api/settings'));
  buildScale();
  fillForm(saved);
}

form.addEventListener('input', update);

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = form.querySelector('[type=submit]');
  btn.disabled = true;
  try {
    applyResponse(await api('/api/settings', { method: 'PUT', body: readForm() }));
    fillForm(saved);
    toast('Gespeichert – gilt ab dem nächsten Würfeln bzw. der nächsten Periode');
  } catch (err) {
    update();
    $('#errors').textContent = err.message;
    return;
  }
  update();
});

$('#btn-defaults').addEventListener('click', () => {
  fillForm(defaults);
  toast('Standardwerte geladen – zum Übernehmen speichern');
});

$('#btn-clear-history').addEventListener('click', async (e) => {
  const btn = e.currentTarget;
  if (!(await confirmDialog({
    title: 'Verlauf löschen?',
    message: 'Der gesamte Preis- und Periodenverlauf wird gelöscht. Das kann nicht rückgängig gemacht werden.',
    confirmLabel: 'Verlauf löschen',
    danger: true,
  }))) return;
  btn.disabled = true;
  try {
    await api('/api/history', { method: 'DELETE' });
    toast('Verlauf gelöscht');
  } catch (err) {
    toast(err.message);
  } finally {
    btn.disabled = false;
  }
});

// --- PIN ändern ---

const pinForm = $('#pin-change');
pinForm.querySelectorAll('input').forEach((input) =>
  input.addEventListener('input', () => { input.value = input.value.replace(/\D/g, ''); $('#pin-errors').textContent = ''; }));

pinForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const { current, next, repeat } = Object.fromEntries(new FormData(pinForm));
  const error = !/^\d{4,8}$/.test(next) ? 'Neue PIN muss aus 4–8 Ziffern bestehen'
    : next !== repeat ? 'Die neuen PINs stimmen nicht überein'
      : next === current ? 'Neue PIN ist gleich der aktuellen' : '';
  if (error) return ($('#pin-errors').textContent = error);
  if (!(await confirmDialog({
    title: 'PIN ändern?',
    message: 'Alle anderen Geräte müssen sich danach mit der neuen PIN anmelden.',
    confirmLabel: 'PIN ändern',
  }))) return;

  const btn = pinForm.querySelector('button[type=submit]');
  btn.disabled = true;
  try {
    await api('/api/pin', { method: 'PUT', body: { current, next } });
    pinForm.reset();
    toast('PIN geändert');
  } catch (err) {
    $('#pin-errors').textContent = err.message;
  } finally {
    btn.disabled = false;
  }
});

window.addEventListener('beforeunload', (e) => {
  if (saved && JSON.stringify(readForm()) !== JSON.stringify(saved)) e.preventDefault();
});

load().catch((err) => toast(err.message));
