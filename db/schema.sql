-- LS25 Wirtschaftssimulator – Schema (wird bei jedem Serverstart angewendet, daher idempotent)

CREATE TABLE IF NOT EXISTS products (
  id            SERIAL PRIMARY KEY,
  name          TEXT NOT NULL UNIQUE,
  base_price    NUMERIC(12,2) NOT NULL CHECK (base_price >= 0),
  demand_factor NUMERIC(6,4) NOT NULL DEFAULT 1,
  random_factor NUMERIC(6,4) NOT NULL DEFAULT 1,
  hint          TEXT,
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Jede Zeile = eine ausgeloste Wirtschaftsperiode. Die aktuelle ist die neueste.
CREATE TABLE IF NOT EXISTS periods (
  id              SERIAL PRIMARY KEY,
  type            TEXT NOT NULL CHECK (type IN ('krise', 'normal', 'boom')),
  min_factor      NUMERIC(6,4) NOT NULL,
  max_factor      NUMERIC(6,4) NOT NULL,
  economy_factor  NUMERIC(6,4) NOT NULL,
  streak          INTEGER NOT NULL DEFAULT 1, -- wie oft diese WP direkt hintereinander kam
  started_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS price_history (
  id             BIGSERIAL PRIMARY KEY,
  product_id     INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  period_id      INTEGER NOT NULL REFERENCES periods(id) ON DELETE CASCADE,
  economy_factor NUMERIC(6,4) NOT NULL,
  demand_factor  NUMERIC(6,4) NOT NULL,
  random_factor  NUMERIC(6,4) NOT NULL,
  price          NUMERIC(12,2) NOT NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS price_history_product_idx ON price_history (product_id, created_at DESC);

-- Einstellungen (genau eine Zeile), Werte werden über DEFAULT_CONFIG in src/economy.js ergänzt
CREATE TABLE IF NOT EXISTS settings (
  id         INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  config     JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Admin-PIN (genau eine Zeile), als scrypt-Hash. Beim ersten Start aus APP_PIN in .env angelegt.
CREATE TABLE IF NOT EXISTS auth (
  id         INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  pin_hash   TEXT NOT NULL,
  pin_length INTEGER NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Optionale Monatspreise je Produkt: JSON-Array mit 12 Werten (Jan–Dez) oder NULL = immer Basispreis
ALTER TABLE products ADD COLUMN IF NOT EXISTS monthly_prices JSONB;

-- Fortlaufender Spielmonat (aus Jahr + Periode), ab dem die Periode für den automatischen Wechsel zählt
ALTER TABLE periods ADD COLUMN IF NOT EXISTS game_month_index INTEGER;

-- Preise sind volle Euro: alte Basispreise mit Cent einmalig runden (danach No-Op)
UPDATE products SET base_price = ROUND(base_price) WHERE base_price <> ROUND(base_price);
