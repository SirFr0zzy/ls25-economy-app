// LS25 Wirtschafts-Bridge
// Liest die von der Mod FS25_WirtschaftBridge geschriebene state.xml und stellt sie als HTTP-API bereit.
// Ohne Abhängigkeiten – nur Node.js (>= 22.9).
//
// Konfiguration über Umgebungsvariablen bzw. bridge/.env:
//   BRIDGE_PORT    Port der API                       (Standard 8787)
//   BRIDGE_HOST    Adresse, an die gebunden wird      (Standard 0.0.0.0 = im Netzwerk erreichbar)
//   STATE_FILE     Pfad zur state.xml                 (Standard: LS25-Benutzerordner unter Dokumente)
//   STALE_SECONDS  ab wann die Daten als veraltet gelten (Standard 30)

import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

const PORT = Number(process.env.BRIDGE_PORT) || 8787;
const HOST = process.env.BRIDGE_HOST || '0.0.0.0';
const STALE_SECONDS = Number(process.env.STALE_SECONDS) || 30;
const STATE_FILE = process.env.STATE_FILE || join(
  homedir(), 'Documents', 'My Games', 'FarmingSimulator2025', 'modSettings', 'FS25_WirtschaftBridge', 'state.xml',
);

const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni',
  'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const SEASONS = ['Frühling', 'Sommer', 'Herbst', 'Winter'];

// Attribute eines Elements aus der (selbst geschriebenen, flachen) XML lesen
function attrs(xml, tag) {
  const match = xml.match(new RegExp(`<${tag}\\b([^>]*)/?>`));
  const result = {};
  if (!match) return result;
  for (const [, key, value] of match[1].matchAll(/(\w+)="([^"]*)"/g)) result[key] = Number(value);
  return result;
}

const pad = (n) => String(n).padStart(2, '0');

function toState(xml, mtime) {
  const time = attrs(xml, 'time');
  const date = attrs(xml, 'date');
  // Periode 1 = März … Periode 10 = Dezember, 11 = Januar, 12 = Februar
  const month = date.period ? ((date.period + 1) % 12) + 1 : null;
  const ageSeconds = Math.round((Date.now() - mtime.getTime()) / 1000);

  return {
    live: ageSeconds <= STALE_SECONDS,
    updatedAt: mtime.toISOString(),
    ageSeconds,
    time: {
      hour: time.hour,
      minute: time.minute,
      text: `${pad(time.hour)}:${pad(time.minute)}`,
      dayTimeMs: time.dayTimeMs,
      timeScale: time.timeScale,
    },
    date: {
      day: date.day,
      dayInPeriod: date.dayInPeriod,
      daysPerPeriod: date.daysPerPeriod,
      period: date.period,
      month,
      monthName: month ? MONTHS[month - 1] : null,
      season: date.period ? SEASONS[Math.floor((date.period - 1) / 3)] : null,
      year: date.year,
      text: month ? `Tag ${date.dayInPeriod}/${date.daysPerPeriod} · ${MONTHS[month - 1]} · Jahr ${date.year}` : null,
    },
  };
}

// Datei nur neu einlesen, wenn sie sich geändert hat
let cache = { mtimeMs: 0, xml: '' };

async function readState() {
  const info = await stat(STATE_FILE);
  if (info.mtimeMs !== cache.mtimeMs) cache = { mtimeMs: info.mtimeMs, xml: await readFile(STATE_FILE, 'utf8') };
  return toState(cache.xml, info.mtime);
}

function send(res, status, body) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*', // nur lesend, daher für alle Seiten freigegeben
  });
  res.end(JSON.stringify(body));
}

const server = createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://localhost');
  if (req.method !== 'GET') return send(res, 405, { error: 'Nur GET erlaubt' });

  if (pathname === '/health') return send(res, 200, { ok: true });

  if (pathname === '/api/state' || pathname === '/api/time') {
    try {
      const state = await readState();
      return send(res, 200, pathname === '/api/time' ? { live: state.live, time: state.time, date: state.date } : state);
    } catch (err) {
      if (err.code === 'ENOENT') {
        return send(res, 503, { error: 'Noch keine Daten – läuft das Spiel mit aktivierter Mod?', stateFile: STATE_FILE });
      }
      console.error(err);
      return send(res, 500, { error: err.message });
    }
  }

  send(res, 404, { error: 'Nicht gefunden', endpoints: ['/api/state', '/api/time', '/health'] });
});

server.listen(PORT, HOST, () => {
  console.log(`LS25 Wirtschafts-Bridge läuft auf http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}/api/state`);
  console.log(`Lese: ${STATE_FILE}`);
});
