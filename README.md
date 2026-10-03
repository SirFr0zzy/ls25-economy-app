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

Die Seite ist per **PIN** geschützt (`APP_PIN` in `.env`, 4–8 Ziffern). Nach 5 Fehlversuchen ist der Login
für 5 Minuten gesperrt. Eine Anmeldung gilt 30 Tage; PIN ändern meldet alle Geräte ab.

## Deployment auf einem Server (VPS)

Voraussetzungen: Docker installiert, eine Domain mit A-Record auf die Server-IP, Ports 80 und 443 offen.

```bash
git clone https://github.com/SirFr0zzy/ls25-economy-app.git && cd ls25-economy-app
cp .env.example .env
# .env anpassen:
#   POSTGRES_PASSWORD → openssl rand -hex 16
#   SESSION_SECRET    → openssl rand -hex 32
#   APP_PIN           → eigene PIN
#   DOMAIN            → z. B. wirtschaft.meinedomain.de
docker compose --profile proxy up -d --build
```

Caddy holt automatisch ein HTTPS-Zertifikat. App und Datenbank sind nur intern bzw. über `127.0.0.1` erreichbar,
öffentlich ist nur Caddy auf 80/443.

Update: `git pull && docker compose --profile proxy up -d --build`

Backup der Datenbank:

```bash
docker compose exec db pg_dump -U ls25 ls25_wirtschaft > backup.sql
```

Alternativ läuft die App auch auf Plattformen wie Railway oder Render: dort `DATABASE_URL`, `APP_PIN` und
`SESSION_SECRET` als Umgebungsvariablen setzen, das `Dockerfile` wird automatisch erkannt.

## Wie die Preise entstehen

**Endpreis = Basispreis × Wirtschaftsfaktor × Nachfragefaktor × Zufallsfaktor**

- **Wirtschaftsfaktor (WF)** – global. Jede Wirtschaftsperiode (Krise / Normal / Boom) bekommt beim Auslosen
  ein zufälliges min/max aus ihrem Band; der WF liegt zufällig dazwischen.
- **Nachfragefaktor** 0,90–1,10 und **Zufallsfaktor** 0,95–1,05 pro Produkt (wie in `prototyp.xlsx`).
- **Periode wechseln**: zufällig, aber die aktuelle Periode hat für eine Wiederholung nur das Gewicht
  `0.5 ^ streak` (die anderen 1) – jede weitere Wiederholung wird also unwahrscheinlicher.
- **Preise neu würfeln**: neuer WF innerhalb der Spanne der aktuellen Periode + neue Produktfaktoren.

Alle Spannen, der Wiederholungs-Faktor und die Hinweis-Logik sind unter **Einstellungen** (`/settings.html`)
änderbar und werden in der Tabelle `settings` gespeichert (Standardwerte: `DEFAULT_CONFIG` in `src/economy.js`).
Änderungen gelten ab dem nächsten Würfeln bzw. der nächsten Periode. Das Schema legt der Server beim Start selbst an.

Alle Perioden und Preise werden in `periods` bzw. `price_history` gespeichert.
