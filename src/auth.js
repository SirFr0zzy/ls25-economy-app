// PIN-Login mit signiertem Session-Cookie (HMAC) – ohne Session-Store, ohne Zusatzpakete.
// Die PIN liegt als scrypt-Hash in der Tabelle `auth` und wird im Adminbereich geändert.
// APP_PIN aus .env wird nur beim allerersten Start als Start-PIN übernommen.
import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

const SECRET = process.env.SESSION_SECRET ?? '';
const COOKIE = 'ls25_session';
const SESSION_DAYS = 30;
const MAX_FAILS = 5;
const LOCK_MS = 5 * 60 * 1000;
const PIN_PATTERN = /^\d{4,8}$/;

if (SECRET.length < 32) throw new Error('SESSION_SECRET in .env muss mindestens 32 Zeichen lang sein');

// Geschützt sind der Adminbereich und alle API-Endpunkte außer diesen:
const PUBLIC_API = new Set(['/api/auth', '/api/login', '/api/logout', '/api/health']);
const isPublicApi = (path) => PUBLIC_API.has(path) || path.startsWith('/api/public/');

// Aktuelle PIN im Speicher: { hash: 'salt:key', length }
let pin = null;

function hashPin(value) {
  const salt = randomBytes(16).toString('hex');
  return `${salt}:${scryptSync(value, salt, 32).toString('hex')}`;
}

function checkPin(value) {
  const [salt, key] = pin.hash.split(':');
  return safeEqual(scryptSync(String(value), salt, 32).toString('hex'), key);
}

function safeEqual(a, b) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

// PIN-Hash fließt in den Schlüssel ein → PIN ändern meldet alle Sitzungen ab
const sign = (data) => createHmac('sha256', `${SECRET}:${pin.hash}`).update(data).digest('base64url');

export async function initAuth(db) {
  const row = (await db.query('SELECT pin_hash, pin_length FROM auth WHERE id = 1')).rows[0];
  if (row) {
    pin = { hash: row.pin_hash, length: row.pin_length };
    return;
  }
  const start = process.env.APP_PIN ?? '';
  if (!PIN_PATTERN.test(start)) throw new Error('Erster Start: APP_PIN in .env muss aus 4–8 Ziffern bestehen');
  pin = { hash: hashPin(start), length: start.length };
  await db.query('INSERT INTO auth (id, pin_hash, pin_length) VALUES (1, $1, $2)', [pin.hash, pin.length]);
}

function readCookie(req, name) {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
}

function isAuthenticated(req) {
  const token = readCookie(req, COOKIE);
  if (!token) return false;
  const [exp, sig] = token.split('.');
  return Boolean(sig) && safeEqual(sig, sign(exp)) && Number(exp) > Date.now();
}

function setSession(req, res) {
  const exp = String(Date.now() + SESSION_DAYS * 864e5);
  res.cookie(COOKIE, `${exp}.${sign(exp)}`, {
    httpOnly: true, sameSite: 'lax', secure: req.secure, maxAge: SESSION_DAYS * 864e5, path: '/',
  });
}

// Fehlversuche pro IP – nach MAX_FAILS für LOCK_MS gesperrt
const attempts = new Map();

function lockedFor(ip) {
  const a = attempts.get(ip);
  if (!a?.until) return 0;
  const left = a.until - Date.now();
  if (left > 0) return left;
  attempts.delete(ip);
  return 0;
}

function registerFail(ip) {
  const a = attempts.get(ip) ?? { fails: 0 };
  a.fails += 1;
  if (a.fails >= MAX_FAILS) a.until = Date.now() + LOCK_MS;
  attempts.set(ip, a);
  return { remaining: Math.max(MAX_FAILS - a.fails, 0), lockedSeconds: a.until ? Math.ceil(LOCK_MS / 1000) : 0 };
}

export function authRoutes(app, db) {
  app.get('/api/auth', (req, res) => {
    res.json({ authenticated: isAuthenticated(req), pinLength: pin.length, lockedSeconds: Math.ceil(lockedFor(req.ip) / 1000) });
  });

  app.post('/api/login', (req, res) => {
    const locked = lockedFor(req.ip);
    if (locked) return res.status(429).json({ error: 'Zu viele Fehlversuche', lockedSeconds: Math.ceil(locked / 1000) });

    if (checkPin(req.body?.pin ?? '')) {
      attempts.delete(req.ip);
      setSession(req, res);
      return res.json({ ok: true });
    }
    res.status(401).json({ error: 'Falsche PIN', ...registerFail(req.ip) });
  });

  app.post('/api/logout', (_req, res) => {
    res.clearCookie(COOKIE, { path: '/' });
    res.status(204).end();
  });

  // PIN ändern (nur angemeldet). Andere Geräte werden dadurch abgemeldet, dieses bleibt angemeldet.
  app.put('/api/pin', async (req, res) => {
    if (!isAuthenticated(req)) return res.status(401).json({ error: 'Nicht angemeldet' });
    const locked = lockedFor(req.ip);
    if (locked) return res.status(429).json({ error: `Zu viele Fehlversuche – erneut in ${Math.ceil(locked / 60000)} min` });

    const { current, next } = req.body ?? {};
    if (!checkPin(current ?? '')) {
      const { remaining } = registerFail(req.ip);
      return res.status(400).json({ error: `Aktuelle PIN ist falsch (noch ${remaining} Versuche)` });
    }
    attempts.delete(req.ip);
    if (!PIN_PATTERN.test(String(next ?? ''))) return res.status(400).json({ error: 'Neue PIN muss aus 4–8 Ziffern bestehen' });

    try {
      const hash = hashPin(next);
      await db.query('UPDATE auth SET pin_hash = $1, pin_length = $2, updated_at = now() WHERE id = 1', [hash, next.length]);
      pin = { hash, length: next.length };
      setSession(req, res);
      res.status(204).end();
    } catch (err) {
      console.error(err);
      res.status(500).json({ error: err.message });
    }
  });
}

function normalizedPath(req) {
  try {
    return decodeURIComponent(req.path).toLowerCase();
  } catch {
    return req.path.toLowerCase();
  }
}

export function requireAuth(req, res, next) {
  const path = normalizedPath(req);
  const isApi = path.startsWith('/api/');
  const isAdmin = path === '/admin' || path.startsWith('/admin/');
  if ((!isApi && !isAdmin) || (isApi && isPublicApi(path)) || isAuthenticated(req)) return next();
  if (isApi) return res.status(401).json({ error: 'Nicht angemeldet' });
  res.redirect(`/login.html?next=${encodeURIComponent(req.originalUrl)}`);
}
