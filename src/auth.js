// PIN-Login mit signiertem Session-Cookie (HMAC) – ohne Session-Store, ohne Zusatzpakete.
import { createHmac, timingSafeEqual } from 'node:crypto';

const PIN = process.env.APP_PIN ?? '';
const SECRET = process.env.SESSION_SECRET ?? '';
const COOKIE = 'ls25_session';
const SESSION_DAYS = 30;
const MAX_FAILS = 5;
const LOCK_MS = 5 * 60 * 1000;

// Ohne Zugangsschutz gar nicht erst starten
if (!/^\d{4,8}$/.test(PIN)) throw new Error('APP_PIN in .env muss aus 4–8 Ziffern bestehen');
if (SECRET.length < 32) throw new Error('SESSION_SECRET in .env muss mindestens 32 Zeichen lang sein');

// Öffentlich erreichbar: Login-Seite und was sie braucht
const PUBLIC_PATHS = new Set(['/login.html', '/login.js', '/ui.js', '/style.css', '/api/auth', '/api/login', '/api/health']);

// PIN fließt in den Schlüssel ein → PIN ändern meldet alle Sitzungen ab
const sign = (data) => createHmac('sha256', `${SECRET}:${PIN}`).update(data).digest('base64url');

function safeEqual(a, b) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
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

export function authRoutes(app) {
  app.get('/api/auth', (req, res) => {
    res.json({ authenticated: isAuthenticated(req), pinLength: PIN.length, lockedSeconds: Math.ceil(lockedFor(req.ip) / 1000) });
  });

  app.post('/api/login', (req, res) => {
    const locked = lockedFor(req.ip);
    if (locked) return res.status(429).json({ error: 'Zu viele Fehlversuche', lockedSeconds: Math.ceil(locked / 1000) });

    if (safeEqual(String(req.body?.pin ?? ''), PIN)) {
      attempts.delete(req.ip);
      setSession(req, res);
      return res.json({ ok: true });
    }
    const a = attempts.get(req.ip) ?? { fails: 0 };
    a.fails += 1;
    if (a.fails >= MAX_FAILS) a.until = Date.now() + LOCK_MS;
    attempts.set(req.ip, a);
    res.status(401).json({
      error: 'Falsche PIN',
      remaining: Math.max(MAX_FAILS - a.fails, 0),
      lockedSeconds: a.until ? Math.ceil(LOCK_MS / 1000) : 0,
    });
  });

  app.post('/api/logout', (_req, res) => {
    res.clearCookie(COOKIE, { path: '/' });
    res.status(204).end();
  });
}

export function requireAuth(req, res, next) {
  if (PUBLIC_PATHS.has(req.path) || isAuthenticated(req)) return next();
  if (req.path.startsWith('/api/')) return res.status(401).json({ error: 'Nicht angemeldet' });
  const nextUrl = req.originalUrl === '/' ? '' : `?next=${encodeURIComponent(req.originalUrl)}`;
  res.redirect(`/login.html${nextUrl}`);
}
