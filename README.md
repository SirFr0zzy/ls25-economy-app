# LS25 Wirtschaftssimulator (Prototyp)

## Starten

Alles in Docker (App + Datenbank):

```bash
cp .env.example .env   # Passwort, APP_PIN und SESSION_SECRET setzen
npm run docker:up      # baut und startet → http://localhost:3000
```

Lokale Entwicklung (nur die DB in Docker, App mit Auto-Reload):

```bash
npm install
npm run db:up
npm run dev
```

## Bereiche

- **Marktansicht** `/` – öffentlich, nur zum Anschauen: aktuelle Wirtschaftslage, Preise, Trend und Hinweise.
  Faktoren werden nicht angezeigt. Aktualisiert sich alle 30 Sekunden.
- **Verwaltung** `/admin/` – per **PIN** geschützt: Perioden wechseln, Preise würfeln, Produkte, Einstellungen.

Die PIN wird beim allerersten Start aus `APP_PIN` in `.env` übernommen und danach im Adminbereich unter
**Einstellungen → Admin-PIN ändern** gesetzt (gespeichert als scrypt-Hash in der Tabelle `auth`; `APP_PIN` wird
dann ignoriert). Nach 5 Fehlversuchen ist der Login für 5 Minuten gesperrt. Eine Anmeldung gilt 30 Tage;
PIN ändern meldet alle anderen Geräte ab.

## Spielzeit aus LS25

Mit der Mod und Bridge aus [`ls25-mod/`](ls25-mod/README.md) zeigen Markt- und Adminbereich oben in der Leiste
die aktuelle Spielzeit und das Datum an. Dazu in `.env` die Adresse der Bridge eintragen:

```
GAME_TIME_URL=http://host.docker.internal:8787   # Bridge auf demselben Rechner wie Docker
GAME_TIME_URL=http://192.168.1.50:8787           # Bridge auf einem anderen Rechner
```

Die App fragt die Bridge serverseitig ab (der Browser muss sie also nicht erreichen können). Leer = keine Anzeige.
Ist das Spiel pausiert oder beendet, wird der letzte Stand ausgegraut angezeigt.

## Deployment auf einem Server

Voraussetzung: Docker ist installiert.

```bash
git clone https://github.com/SirFr0zzy/ls25-economy-app.git && cd ls25-economy-app
cp .env.example .env
# .env anpassen:
#   POSTGRES_PASSWORD → openssl rand -hex 16
#   SESSION_SECRET    → openssl rand -hex 32
#   APP_PIN           → Start-PIN (danach im Adminbereich ändern)
#   PORT / APP_BIND   → z. B. 3000 / 0.0.0.0
docker compose up -d --build
```

Die App ist dann unter `http://<server-ip>:3000` erreichbar, die Datenbank bleibt intern.

Update: `git pull && docker compose up -d --build`

Backup der Datenbank:

```bash
docker compose exec db pg_dump -U ls25 ls25_wirtschaft > backup.sql
```

Hinweis: Ohne HTTPS wird die PIN unverschlüsselt übertragen. Wenn die Seite übers Internet erreichbar ist,
empfiehlt sich ein vorhandener Reverse-Proxy mit HTTPS (z. B. von deinem Hoster) vor Port 3000 –
dann `TRUST_PROXY=true` setzen.

Alternativ läuft die App auch auf Plattformen wie Railway oder Render: dort `DATABASE_URL`, `APP_PIN` und
`SESSION_SECRET` als Umgebungsvariablen setzen, das `Dockerfile` wird automatisch erkannt.

## Wie die Preise entstehen

**Endpreis = Monatspreis × (planbarer Anteil + Zufallsanteil × Wirtschaftsfaktor × Nachfragefaktor × Zufallsfaktor)**

Standard: 30 % planbar, 70 % Zufall (Einstellungen → Planbarkeit). Ohne Monatspreise gilt der Basispreis.

- **Wirtschaftsfaktor (WF)** – global. Eine Skala mit 4 Punkten (Krise min, Übergang Krise/Normal,
  Übergang Normal/Boom, Boom max) teilt den WF in drei Abschnitte. Beim Periodenwechsel wird der WF zufällig aus
  dem Abschnitt der neuen Periode gezogen.
- **Nachfragefaktor** 0,90–1,10 und **Zufallsfaktor** 0,95–1,05 pro Produkt (wie in `prototyp.xlsx`).
- **Periode wechseln**: zufällig, aber die aktuelle Periode hat für eine Wiederholung nur das Gewicht
  `0.5 ^ streak` (die anderen 1) – jede weitere Wiederholung wird also unwahrscheinlicher.
- **Preise neu würfeln**: neue Produktfaktoren (Nachfrage, Zufall, Hinweis); der WF bleibt gleich und ändert sich nur beim Periodenwechsel.

Alle Spannen, der Wiederholungs-Faktor und die Hinweis-Logik sind unter **Einstellungen** (`/settings.html`)
änderbar und werden in der Tabelle `settings` gespeichert (Standardwerte: `DEFAULT_CONFIG` in `src/economy.js`).
Änderungen gelten ab dem nächsten Würfeln bzw. der nächsten Periode. Das Schema legt der Server beim Start selbst an.

Alle Perioden und Preise werden in `periods` bzw. `price_history` gespeichert.
