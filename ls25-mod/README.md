# LS25 Wirtschafts-Bridge (Mod + API)

Stellt **Spielzeit und Datum aus Landwirtschafts-Simulator 25** als HTTP-API bereit.

```
LS25 + Mod  ──schreibt alle 5 s──▶  state.xml  ──liest──▶  Bridge  ──▶  http://<rechner>:8787/api/state
```

Warum zwei Teile? LS25-Mods laufen in einer abgeschotteten Lua-Umgebung **ohne Netzwerkzugriff** –
eine Mod kann keinen Port öffnen. Die Mod schreibt die Daten deshalb in eine Datei, und die kleine
Bridge (Node.js, ohne Abhängigkeiten) macht daraus die API mit einstellbarem Port.

## 1. Mod installieren

```bash
./tools/pack-mod.sh     # erzeugt FS25_WirtschaftBridge.zip
```

Unter Windows alternativ: den **Inhalt** von `FS25_WirtschaftBridge/` (modDesc.xml, Icon, scripts) zu
`FS25_WirtschaftBridge.zip` packen – die Dateien müssen direkt im ZIP liegen, nicht in einem Unterordner.

Die ZIP nach `Dokumente/My Games/FarmingSimulator2025/mods/` kopieren und die Mod im Spielstand aktivieren.
Beim Dedicated Server die ZIP über das Webinterface bzw. den Mod-Ordner des Servers hochladen.

Im Spiel-Log (`log.txt`) erscheint dann:
`[WirtschaftBridge] aktiv – schreibe alle 5 s nach …/modSettings/FS25_WirtschaftBridge/state.xml`

Intervall ändern: `modSettings/FS25_WirtschaftBridge/settings.xml` → `<settings intervalSeconds="5"/>`
(wird beim ersten Start angelegt, gilt nach Neuladen des Spielstands).

## 2. Bridge starten

Voraussetzung: [Node.js](https://nodejs.org) **22.9 oder neuer**, auf dem Rechner, auf dem LS25 bzw. der
Dedicated Server läuft.

- **Windows:** `bridge/start-bridge.bat` doppelklicken (legt beim ersten Start `bridge/.env` an).
- **Andere:** `cd bridge && cp .env.example .env && npm start`

Einstellungen in `bridge/.env`:

| Variable | Standard | Bedeutung |
|---|---|---|
| `BRIDGE_PORT` | `8787` | Port der API |
| `BRIDGE_HOST` | `0.0.0.0` | `0.0.0.0` = im Netzwerk erreichbar, `127.0.0.1` = nur lokal |
| `STATE_FILE` | `~/Documents/My Games/FarmingSimulator2025/modSettings/FS25_WirtschaftBridge/state.xml` | Pfad zur Datei der Mod |
| `STALE_SECONDS` | `30` | ab wann `live` auf `false` springt (Spiel aus/pausiert im Menü) |

Liegt dein Dokumente-Ordner woanders (z. B. OneDrive), `STATE_FILE` auf den echten Pfad setzen.

## 3. API

`GET /api/state`

```json
{
  "live": true,
  "updatedAt": "2026-10-03T15:30:09.983Z",
  "ageSeconds": 1,
  "time": { "hour": 7, "minute": 5, "text": "07:05", "dayTimeMs": 25500000, "timeScale": 5 },
  "date": {
    "day": 12, "dayInPeriod": 2, "daysPerPeriod": 3, "period": 11,
    "month": 1, "monthName": "Januar", "season": "Winter", "year": 2,
    "text": "Tag 2/3 · Januar · Jahr 2"
  }
}
```

- `GET /api/time` – nur `live`, `time` und `date`
- `GET /health` – `{ "ok": true }`
- `503`, solange die Mod noch keine Datei geschrieben hat

Nur lesend, CORS ist für alle Seiten offen.

Hinweise:
- Eine *Periode* ist in LS25 ein Monat; Periode 1 = März. Die Umrechnung in Monat/Jahreszeit geht von der
  Nordhalbkugel aus.
- Das Icon (`icon_wirtschaftBridge.dds`) ist eine unkomprimierte DDS, erzeugt mit `tools/make-icon.py`.
  Falls LS25 es nicht anzeigt, mit dem GIANTS Texture Tool in eine komprimierte DDS umwandeln.
