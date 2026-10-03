# LS25 Wirtschaftssimulator (Prototyp)

```bash
npm install
npm run db:up     # PostgreSQL in Docker (Zugangsdaten aus .env)
npm start         # http://localhost:3000
```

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
