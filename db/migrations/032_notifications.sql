-- 032: the bell at the top right. Events (a payout received, a parcel delivered, a new website order…) are kept
-- here; each says which permission may see it. What still needs doing (messages to send, orders stuck, website
-- orders not imported) is worked out when the bell is opened, not stored. Each person has their own "seen up to".
CREATE TABLE notifications (
  id          SERIAL PRIMARY KEY,
  kind        TEXT NOT NULL,                              -- payout | delivered | delivery_problem | returned | website_order
  title       TEXT NOT NULL,
  detail      TEXT,
  link        TEXT,
  permission  TEXT NOT NULL DEFAULT 'orders:read',        -- who may see it (lib/auth.js can())
  dedupe_key  TEXT UNIQUE,                                -- the same event is noted once
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX notifications_created ON notifications (created_at DESC);

ALTER TABLE users ADD COLUMN notifications_seen_at TIMESTAMPTZ;

-- Small pieces of state the app keeps between requests: when the couriers and the website were last checked,
-- and what the website check found
CREATE TABLE app_state (
  key         TEXT PRIMARY KEY,
  value       JSONB,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
