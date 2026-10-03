import express from 'express';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { pool, tx } from './db.js';
import { authRoutes, initAuth, requireAuth } from './auth.js';
import { buildXlsx } from './xlsx.js';
import {
  PERIOD_LABELS, DEFAULT_CONFIG, validateConfig,
  nextPeriodProbabilities, drawNextPeriod, createPeriod, rollProductFactors, rollRandomFactor, finalPrice, rand2,
} from './economy.js';

// Startdaten aus prototyp.xlsx
const SEED_PRODUCTS = [['Kleidung', 26265], ['Bier', 3657.5], ['Brot', 5017], ['Kuchen', 9850.5]];

const app = express();
// Nur hinter einem Reverse-Proxy einschalten – sonst könnte X-Forwarded-For die IP-Sperre aushebeln
app.set('trust proxy', process.env.TRUST_PROXY === 'true' ? 1 : false);
app.disable('x-powered-by');
app.use(express.json());

app.get('/api/health', async (_req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ ok: true });
  } catch {
    res.status(503).json({ ok: false });
  }
});
authRoutes(app, pool);
app.use(requireAuth);
app.use(express.static(fileURLToPath(new URL('../public', import.meta.url))));

const currentPeriod = async (db) =>
  (await db.query('SELECT * FROM periods ORDER BY id DESC LIMIT 1')).rows[0];

// Gespeicherte Einstellungen über die Defaults legen (neue Felder bekommen so automatisch ihren Default)
async function getConfig(db) {
  const saved = (await db.query('SELECT config FROM settings WHERE id = 1')).rows[0]?.config ?? {};
  return {
    ...DEFAULT_CONFIG,
    ...saved,
    periods: { ...DEFAULT_CONFIG.periods, ...saved.periods },
  };
}

// --- Spielzeit aus LS25 über die Wirtschafts-Bridge (ls25-mod/bridge) ---

// Basis-URL der Bridge, z. B. http://host.docker.internal:8787 (leer = Anzeige aus)
const GAME_TIME_URL = (process.env.GAME_TIME_URL ?? '').trim().replace(/\/+$/, '').replace(/\/api\/(state|time)$/, '');
const GAME_TIME_CACHE_MS = 2000;
const GAME_TIME_FAIL_CACHE_MS = 15000;
let gameTimeCache = { at: 0, data: null };

async function fetchGameTime() {
  try {
    const res = await fetch(`${GAME_TIME_URL}/api/state`, { signal: AbortSignal.timeout(2000) });
    const body = await res.json();
    if (!res.ok) return { enabled: true, reachable: true, live: false, error: body.error };
    return { enabled: true, reachable: true, live: body.live, ageSeconds: body.ageSeconds, time: body.time, date: body.date };
  } catch {
    return { enabled: true, reachable: false, live: false };
  }
}

// Wird von allen Seiten alle paar Sekunden abgefragt → kurz zwischenspeichern.
// Ist die Bridge nicht erreichbar, länger warten, damit nicht jede Anfrage in den Timeout läuft.
async function getGameTime() {
  if (!GAME_TIME_URL) return { enabled: false };
  const maxAge = gameTimeCache.data?.reachable === false ? GAME_TIME_FAIL_CACHE_MS : GAME_TIME_CACHE_MS;
  if (Date.now() - gameTimeCache.at > maxAge) {
    gameTimeCache = { at: Date.now(), data: await fetchGameTime() };
  }
  return gameTimeCache.data;
}

// Aktueller Spielmonat (1–12) – auch der letzte bekannte, wenn das Spiel gerade pausiert ist
async function currentGameMonth() {
  return (await getGameTime()).date?.month ?? null;
}

// Fortlaufende Monatsnummer aus Spieljahr und Periode (Periode = Monat), für "N Monate vergangen"
function gameMonthIndex(gameTime) {
  const { year, period } = gameTime.date ?? {};
  return year && period ? (year - 1) * 12 + (period - 1) : null;
}

// Basispreis für den Spielmonat: Monatspreis, falls gesetzt, sonst normaler Basispreis
function effectiveBase(product, month) {
  const monthly = month ? product.monthly_prices?.[month - 1] : null;
  return monthly ?? product.base_price;
}


async function insertPeriod(db, p, gameMonthIdx = null) {
  const { rows } = await db.query(
    `INSERT INTO periods (type, min_factor, max_factor, economy_factor, streak, game_month_index)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
    [p.type, p.min_factor, p.max_factor, p.economy_factor, p.streak, gameMonthIdx],
  );
  return rows[0];
}

// Aktuelle Periode sperren, damit manueller und automatischer Wechsel nicht gleichzeitig laufen
const lockCurrentPeriod = async (db) =>
  (await db.query('SELECT * FROM periods ORDER BY id DESC LIMIT 1 FOR UPDATE')).rows[0];

// Neue Periode auslosen und alle Preise neu würfeln
async function advancePeriod(db, gameMonthIdx) {
  const period = await insertPeriod(db, drawNextPeriod(await lockCurrentPeriod(db), await getConfig(db)), gameMonthIdx);
  await rerollProducts(db, period);
  return period;
}

// --- Automatischer Periodenwechsel nach N Spielmonaten ---

const AUTO_PERIOD_CHECK_MS = 10_000;
let autoPeriodBusy = false;

async function checkAutoPeriod() {
  if (autoPeriodBusy) return;
  autoPeriodBusy = true;
  try {
    const config = await getConfig(pool);
    if (!config.autoPeriodEnabled) return;
    const gameTime = await getGameTime();
    const idx = gameMonthIndex(gameTime);
    if (!gameTime.live || idx == null) return;

    await tx(async (db) => {
      const cur = await lockCurrentPeriod(db);
      // Noch kein Startmonat (z. B. Periode vor dem Einschalten) oder neuer/zurückgesetzter Spielstand → ab jetzt zählen
      if (cur.game_month_index == null || idx < cur.game_month_index) {
        await db.query('UPDATE periods SET game_month_index = $2 WHERE id = $1', [cur.id, idx]);
        return;
      }
      if (idx - cur.game_month_index >= config.autoPeriodMonths) {
        const period = await advancePeriod(db, idx);
        console.log(`Automatischer Periodenwechsel nach ${idx - cur.game_month_index} Spielmonaten: ${period.type}`);
      }
    });
  } catch (err) {
    console.error('Automatischer Periodenwechsel fehlgeschlagen:', err.message);
  } finally {
    autoPeriodBusy = false;
  }
}

// Würfelt Nachfrage- und Zufallsfaktor aller Produkte neu und schreibt die Preishistorie.
async function rerollProducts(db, period, productIds = null) {
  const config = await getConfig(db);
  const month = await currentGameMonth();
  const { rows: products } = await db.query(
    productIds ? 'SELECT * FROM products WHERE id = ANY($1)' : 'SELECT * FROM products',
    productIds ? [productIds] : [],
  );
  for (const p of products) {
    const f = rollProductFactors(config);
    await db.query(
      `UPDATE products SET demand_factor = $2, random_factor = $3, hint = $4, updated_at = now()
       WHERE id = $1`,
      [p.id, f.demand_factor, f.random_factor, f.hint],
    );
    await db.query(
      `INSERT INTO price_history (product_id, period_id, economy_factor, demand_factor, random_factor, price)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [p.id, period.id, period.economy_factor, f.demand_factor, f.random_factor,
        finalPrice(effectiveBase(p, month), period.economy_factor, f.demand_factor, f.random_factor, config.plannedShare)],
    );
  }
}

async function getState() {
  const period = await currentPeriod(pool);
  const config = await getConfig(pool);
  const gameTime = await getGameTime();
  const month = gameTime.date?.month ?? null;
  const idx = gameMonthIndex(gameTime);
  const elapsed = idx != null && period.game_month_index != null ? Math.max(idx - period.game_month_index, 0) : null;
  const { rows: products } = await pool.query('SELECT * FROM products ORDER BY name');
  const { rows: periods } = await pool.query('SELECT * FROM periods ORDER BY id DESC LIMIT 15');
  const { rows: counts } = await pool.query('SELECT type, count(*)::int AS n FROM periods GROUP BY type');
  const { rows: history } = await pool.query(
    `SELECT product_id, price FROM (
       SELECT product_id, price, id,
              row_number() OVER (PARTITION BY product_id ORDER BY id DESC) AS rn
       FROM price_history) h
     WHERE rn <= 20 ORDER BY product_id, id`,
  );
  const sparkByProduct = {};
  for (const h of history) (sparkByProduct[h.product_id] ??= []).push(h.price);

  return {
    config,
    labels: PERIOD_LABELS,
    gameMonth: month,
    autoPeriod: {
      enabled: config.autoPeriodEnabled,
      months: config.autoPeriodMonths,
      gameTimeAvailable: idx != null,
      live: Boolean(gameTime.live),
      elapsed,
      remaining: elapsed != null ? Math.max(config.autoPeriodMonths - elapsed, 0) : null,
    },
    period,
    probabilities: nextPeriodProbabilities(period, config),
    periodCounts: Object.fromEntries(counts.map((c) => [c.type, c.n])),
    periods,
    products: products.map((p) => ({
      ...p,
      effective_base: effectiveBase(p, month),
      price: finalPrice(effectiveBase(p, month), period.economy_factor, p.demand_factor, p.random_factor, config.plannedShare),
      spark: sparkByProduct[p.id] ?? [],
    })),
  };
}

const route = (fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (err) {
    if (err.code === '23505') return res.status(409).json({ error: 'Produkt existiert bereits' });
    console.error(err);
    res.status(500).json({ error: err.message });
  }
};

app.get('/api/public/game-time', route(async (_req, res) => res.json(await getGameTime())));

// --- Öffentliche Marktansicht: nur Preise – keine Faktoren, kein Basispreis ---

app.get('/api/public/market', route(async (_req, res) => {
  const { period, labels, products } = await getState();
  res.json({
    period: { type: period.type, started_at: period.started_at },
    labels,
    products: products.map((p) => ({
      id: p.id, name: p.name, price: p.price, hint: p.hint, spark: p.spark,
    })),
  });
}));

// Preisverlauf eines Produkts für einen Zeitraum (24h/7d/30d/all), chronologisch, höchstens HISTORY_LIMIT Punkte
const HISTORY_RANGES = { '24h': '24 hours', '7d': '7 days', '30d': '30 days', all: null };
const HISTORY_LIMIT = 1000;

async function loadHistory(productId, range, columns) {
  const interval = HISTORY_RANGES[range] ?? null;
  const { rows } = await pool.query(
    `SELECT * FROM (
       SELECT h.id, ${columns}, p.type AS period_type
       FROM price_history h JOIN periods p ON p.id = h.period_id
       WHERE h.product_id = $1 AND ($2::interval IS NULL OR h.created_at >= now() - $2::interval)
       ORDER BY h.id DESC LIMIT ${HISTORY_LIMIT}) x
     ORDER BY id`,
    [productId, interval],
  );
  return rows;
}

app.get('/api/public/products/:id/history', route(async (req, res) => {
  const { rows: [product] } = await pool.query('SELECT id, name FROM products WHERE id = $1', [req.params.id]);
  if (!product) return res.status(404).json({ error: 'Produkt nicht gefunden' });
  const history = await loadHistory(product.id, req.query.range, 'h.created_at, h.price, h.period_id');
  res.json({ product, history: history.map(({ id, ...h }) => h), labels: PERIOD_LABELS });
}));

// --- Adminbereich (PIN) ---

app.get('/api/state', route(async (_req, res) => res.json(await getState())));

// Neue Wirtschaftsperiode auslosen
app.post('/api/period/next', route(async (_req, res) => {
  const idx = gameMonthIndex(await getGameTime());
  await tx((db) => advancePeriod(db, idx));
  res.json(await getState());
}));

// Preise innerhalb der aktuellen Periode neu würfeln (WF bleibt in min/max der Periode)
app.post('/api/prices/reroll', route(async (_req, res) => {
  await tx(async (db) => {
    const cur = await currentPeriod(db);
    const { rows } = await db.query(
      'UPDATE periods SET economy_factor = $2 WHERE id = $1 RETURNING *',
      [cur.id, rand2(cur.min_factor, cur.max_factor)],
    );
    await rerollProducts(db, rows[0]);
  });
  res.json(await getState());
}));

function parseProduct(body) {
  const name = String(body.name ?? '').trim();
  const basePrice = Number(body.base_price);
  if (!name || !Number.isFinite(basePrice) || basePrice < 0) return null;
  return { name, basePrice };
}

app.post('/api/products', route(async (req, res) => {
  const p = parseProduct(req.body);
  if (!p) return res.status(400).json({ error: 'Name und gültiger Basispreis erforderlich' });
  await tx(async (db) => {
    const { rows } = await db.query(
      'INSERT INTO products (name, base_price) VALUES ($1, $2) RETURNING id', [p.name, p.basePrice]);
    await rerollProducts(db, await currentPeriod(db), [rows[0].id]);
  });
  res.status(201).json(await getState());
}));

app.put('/api/products/:id', route(async (req, res) => {
  const p = parseProduct(req.body);
  if (!p) return res.status(400).json({ error: 'Name und gültiger Basispreis erforderlich' });
  await pool.query(
    'UPDATE products SET name = $2, base_price = $3, updated_at = now() WHERE id = $1',
    [req.params.id, p.name, p.basePrice]);
  res.json(await getState());
}));

// Nur den Zufallsfaktor eines Produkts neu würfeln (Nachfrage und Hinweis bleiben)
app.post('/api/products/:id/reroll-random', route(async (req, res) => {
  const found = await tx(async (db) => {
    const { rows: [p] } = await db.query('SELECT * FROM products WHERE id = $1 FOR UPDATE', [req.params.id]);
    if (!p) return false;
    const period = await currentPeriod(db);
    const config = await getConfig(db);
    const random = rollRandomFactor(config);
    await db.query('UPDATE products SET random_factor = $2, updated_at = now() WHERE id = $1', [p.id, random]);
    await db.query(
      `INSERT INTO price_history (product_id, period_id, economy_factor, demand_factor, random_factor, price)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [p.id, period.id, period.economy_factor, p.demand_factor, random,
        finalPrice(effectiveBase(p, await currentGameMonth()), period.economy_factor, p.demand_factor, random, config.plannedShare)]);
    return true;
  });
  if (!found) return res.status(404).json({ error: 'Produkt nicht gefunden' });
  res.json(await getState());
}));

// Monatspreise als Excel: 12 Spalten (Januar–Dezember), darunter die Preise.
// Optional { prices: [12 Zahlen] } im Body = aktuelle (auch ungespeicherte) Werte aus dem Editor.
const MONTH_NAMES = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni',
  'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];

app.post('/api/products/:id/monthly-prices/export', route(async (req, res) => {
  const { rows: [p] } = await pool.query('SELECT * FROM products WHERE id = $1', [req.params.id]);
  if (!p) return res.status(404).json({ error: 'Produkt nicht gefunden' });
  const given = req.body?.prices;
  const valid = Array.isArray(given) && given.length === 12 && given.every((v) => Number.isFinite(v) && v >= 0);
  const prices = valid ? given : (p.monthly_prices ?? Array(12).fill(p.base_price));

  const file = buildXlsx({ sheetName: p.name, headers: MONTH_NAMES, rows: [prices] });
  const filename = `Monatspreise_${p.name}.xlsx`;
  res.set({
    'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'Content-Disposition': `attachment; filename="${filename.replace(/[^\x20-\x7e]|"/g, '_')}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
  });
  res.send(file);
}));

// Monatspreise setzen: { prices: [12 Zahlen ≥ 0, Jan–Dez] } oder { prices: null } zum Entfernen
app.put('/api/products/:id/monthly-prices', route(async (req, res) => {
  const { prices } = req.body ?? {};
  const valid = prices === null
    || (Array.isArray(prices) && prices.length === 12 && prices.every((v) => Number.isFinite(v) && v >= 0));
  if (!valid) return res.status(400).json({ error: '12 Monatspreise (Zahlen ≥ 0) oder null erwartet' });
  const rounded = prices && prices.map((v) => Math.round(v * 100) / 100);
  const { rowCount } = await pool.query(
    'UPDATE products SET monthly_prices = $2, updated_at = now() WHERE id = $1',
    [req.params.id, rounded && JSON.stringify(rounded)]);
  if (!rowCount) return res.status(404).json({ error: 'Produkt nicht gefunden' });
  res.json(await getState());
}));

app.delete('/api/products/:id', route(async (req, res) => {
  await pool.query('DELETE FROM products WHERE id = $1', [req.params.id]);
  res.json(await getState());
}));

app.get('/api/products/:id/history', route(async (req, res) => {
  const { rows: [product] } = await pool.query('SELECT * FROM products WHERE id = $1', [req.params.id]);
  if (!product) return res.status(404).json({ error: 'Produkt nicht gefunden' });
  const history = await loadHistory(product.id, req.query.range,
    'h.created_at, h.economy_factor, h.demand_factor, h.random_factor, h.price, h.period_id');
  res.json({ product, history });
}));

app.get('/api/settings', route(async (_req, res) => {
  res.json({ config: await getConfig(pool), defaults: DEFAULT_CONFIG, labels: PERIOD_LABELS });
}));

// Gilt ab der nächsten Auslosung bzw. dem nächsten Würfeln
app.put('/api/settings', route(async (req, res) => {
  const { config, error } = validateConfig(req.body);
  if (error) return res.status(400).json({ error });
  await pool.query(
    `INSERT INTO settings (id, config) VALUES (1, $1)
     ON CONFLICT (id) DO UPDATE SET config = EXCLUDED.config, updated_at = now()`,
    [config]);
  res.json({ config: await getConfig(pool), defaults: DEFAULT_CONFIG, labels: PERIOD_LABELS });
}));

// Preis- und Periodenverlauf löschen. Aktuelle Periode und aktuelle Preise bleiben als neuer Startpunkt.
app.delete('/api/history', route(async (_req, res) => {
  await tx(async (db) => {
    const cur = await currentPeriod(db);
    await db.query('DELETE FROM price_history');
    await db.query('DELETE FROM periods WHERE id <> $1', [cur.id]);
    const { rows: [period] } = await db.query(
      'UPDATE periods SET streak = 1, started_at = now() WHERE id = $1 RETURNING *', [cur.id]);
    const month = await currentGameMonth();
    const { plannedShare } = await getConfig(db);
    const { rows: products } = await db.query('SELECT * FROM products');
    for (const p of products) {
      await db.query(
        `INSERT INTO price_history (product_id, period_id, economy_factor, demand_factor, random_factor, price)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [p.id, period.id, period.economy_factor, p.demand_factor, p.random_factor,
          finalPrice(effectiveBase(p, month), period.economy_factor, p.demand_factor, p.random_factor, plannedShare)]);
    }
  });
  res.status(204).end();
}));

// Schema anwenden; beim allerersten Start Startprodukte anlegen und mit einer normalen Periode beginnen
await pool.query(await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8'));
await initAuth(pool);
await tx(async (db) => {
  if (await currentPeriod(db)) return;
  for (const [name, price] of SEED_PRODUCTS) {
    await db.query('INSERT INTO products (name, base_price) VALUES ($1, $2) ON CONFLICT (name) DO NOTHING', [name, price]);
  }
  const period = await insertPeriod(db, createPeriod('normal', await getConfig(db)));
  await rerollProducts(db, period);
});

const port = Number(process.env.PORT) || 3000;
app.listen(port, () => console.log(`LS25 Wirtschaft läuft auf http://localhost:${port}`));
setInterval(checkAutoPeriod, AUTO_PERIOD_CHECK_MS);
