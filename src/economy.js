// Reine Simulationslogik – keine DB, damit sie leicht testbar bleibt.
// Alle Spannen kommen aus der Konfiguration (Einstellungsseite), DEFAULT_CONFIG ist der Ausgangswert.

export const PERIOD_LABELS = { krise: 'Krise', normal: 'Normal', boom: 'Boom' };

export const DEFAULT_CONFIG = {
  // Pro Wirtschaftsperiode: aus welchem Band min und max zufällig gezogen werden.
  periods: {
    krise:  { minRange: [0.70, 0.85], maxRange: [0.86, 0.96] },
    normal: { minRange: [0.94, 0.98], maxRange: [1.02, 1.06] },
    boom:   { minRange: [1.04, 1.14], maxRange: [1.15, 1.30] },
  },
  // Spannen aus prototyp.xlsx
  demandRange: [0.90, 1.10],
  randomRange: [0.95, 1.05],
  // Gewicht der aktuellen WP für eine Wiederholung: repeatDecay ^ streak (die anderen WPs haben Gewicht 1)
  repeatDecay: 0.5,
  // Hinweis-Logik aus prototyp.xlsx: in 20 % der Fälle wird eine Nachfrage > ±2,5 % gemeldet
  hintChance: 0.2,
  hintThreshold: 0.025,
  // Planbarer Anteil: so viel vom Endpreis ist fest der (Monats-)Basispreis, der Rest ist Zufall
  plannedShare: 0.3,
  // Automatischer Periodenwechsel nach N Spielmonaten (braucht die Spielzeit über die Bridge)
  autoPeriodEnabled: false,
  autoPeriodMonths: 3,
};

// Prüft eine Konfiguration aus dem Formular. Gibt { config } oder { error } zurück.
export function validateConfig(input) {
  const errors = [];
  const range = (r, label) => {
    const [a, b] = Array.isArray(r) ? r.map(Number) : [];
    if (!Number.isFinite(a) || !Number.isFinite(b) || a <= 0 || b <= 0) {
      errors.push(`${label}: Werte müssen Zahlen größer 0 sein`);
    } else if (a > b) {
      errors.push(`${label}: von darf nicht größer als bis sein`);
    }
    return [a, b];
  };
  const fraction = (v, label) => {
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0 || n > 1) errors.push(`${label}: muss zwischen 0 und 1 liegen`);
    return n;
  };

  const periods = {};
  for (const type of Object.keys(PERIOD_LABELS)) {
    const p = input?.periods?.[type] ?? {};
    const label = PERIOD_LABELS[type];
    const minRange = range(p.minRange, `${label} min`);
    const maxRange = range(p.maxRange, `${label} max`);
    if (minRange[1] > maxRange[0]) {
      errors.push(`${label}: das min-Band muss unterhalb des max-Bands liegen (${minRange[1]} > ${maxRange[0]})`);
    }
    periods[type] = { minRange, maxRange };
  }
  const config = {
    periods,
    demandRange: range(input?.demandRange, 'Nachfragefaktor'),
    randomRange: range(input?.randomRange, 'Zufallsfaktor'),
    repeatDecay: fraction(input?.repeatDecay, 'Wiederholungs-Faktor'),
    hintChance: fraction(input?.hintChance, 'Hinweis-Chance'),
    hintThreshold: fraction(input?.hintThreshold, 'Hinweis-Schwelle'),
    plannedShare: fraction(input?.plannedShare, 'Planbarer Anteil'),
    autoPeriodEnabled: input?.autoPeriodEnabled === true,
    autoPeriodMonths: Number(input?.autoPeriodMonths),
  };
  if (!Number.isInteger(config.autoPeriodMonths) || config.autoPeriodMonths < 1 || config.autoPeriodMonths > 120) {
    errors.push('Automatischer Wechsel: Anzahl Monate muss eine ganze Zahl von 1 bis 120 sein');
  }
  if (config.repeatDecay === 0) errors.push('Wiederholungs-Faktor: muss größer als 0 sein');
  return errors.length ? { error: errors.join('\n') } : { config };
}

// Zufallswert zwischen min und max (inklusive) auf `decimals` Nachkommastellen
export function randDec(min, max, decimals) {
  const f = 10 ** decimals;
  const lo = Math.round(min * f);
  const hi = Math.round(max * f);
  return (lo + Math.floor(Math.random() * (hi - lo + 1))) / f;
}

// Wie RANDBETWEEN(a*100, b*100)/100 im Sheet: auf 2 Nachkommastellen
export const rand2 = (min, max) => randDec(min, max, 2);

// Zufallsfaktor auf 3 Nachkommastellen, damit Produkte selten denselben Wert bekommen
// (bei 0,95–1,05 sonst nur 11 mögliche Werte)
export const rollRandomFactor = (config) => randDec(...config.randomRange, 3);

export function nextPeriodProbabilities(current, config) {
  const weights = Object.keys(PERIOD_LABELS).map((type) => [
    type,
    current && current.type === type ? config.repeatDecay ** current.streak : 1,
  ]);
  const total = weights.reduce((sum, [, w]) => sum + w, 0);
  return Object.fromEntries(weights.map(([type, w]) => [type, w / total]));
}

export function drawNextPeriod(current, config) {
  const probs = nextPeriodProbabilities(current, config);
  let r = Math.random();
  let type = 'normal';
  for (const [t, p] of Object.entries(probs)) {
    if (r < p) { type = t; break; }
    r -= p;
  }
  return createPeriod(type, config, current && current.type === type ? current.streak + 1 : 1);
}

// min/max der Periode zufällig aus ihrem Band, WF zufällig zwischen min und max
export function createPeriod(type, config, streak = 1) {
  const def = config.periods[type];
  const min = rand2(...def.minRange);
  const max = rand2(...def.maxRange);
  return { type, min_factor: min, max_factor: max, economy_factor: rand2(min, max), streak };
}

export function rollProductFactors(config) {
  const demand = rand2(...config.demandRange);
  const random = rollRandomFactor(config);
  let hint = null;
  if (Math.random() < config.hintChance) {
    if (demand < 1 - config.hintThreshold) hint = 'Geringe Nachfrage';
    else if (demand > 1 + config.hintThreshold) hint = 'Hohe Nachfrage';
  }
  return { demand_factor: demand, random_factor: random, hint };
}

// Endpreis = Basis × (planbar + (1 − planbar) × WF × NF × ZF)
// plannedShare = fester Anteil des (Monats-)Basispreises, der Rest schwankt mit den Faktoren
export function finalPrice(basePrice, economy, demand, random, plannedShare = 0) {
  const factor = plannedShare + (1 - plannedShare) * economy * demand * random;
  return Math.round(basePrice * factor * 100) / 100;
}
