-- 039: where each website order came from, as Shopify records it (customerJourneySummary), read during the Marketing
-- refresh (lib/meta.js syncShopifySources). Meta's ads add their own IDs to the links: utm_campaign = campaign id,
-- utm_term = ad set id, utm_content = ad id, so an order can be matched to the ad that brought the buyer, even when the
-- Meta pixel never sends a Purchase. Kept here because Shopify only lets the CRM read the last 60 days of orders.
--   last_*   the visit that ended in the order (last click); first_*   the buyer's first visit
CREATE TABLE shopify_order_sources (
  shopify_order_id  TEXT PRIMARY KEY,
  name              TEXT NOT NULL,                 -- KA-1214, #1199
  created_at        TIMESTAMPTZ NOT NULL,
  cancelled         BOOLEAN NOT NULL DEFAULT false,
  financial_status  TEXT,
  total             NUMERIC(14,2) NOT NULL DEFAULT 0,
  currency          TEXT,
  last_source       TEXT,
  last_medium       TEXT,
  last_campaign     TEXT,
  last_adset        TEXT,
  last_ad           TEXT,
  last_referrer     TEXT,
  first_source      TEXT,
  first_medium      TEXT,
  first_campaign    TEXT,
  first_adset       TEXT,
  first_ad          TEXT,
  days_to_order     INT,
  raw               JSONB,
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX shopify_order_sources_created_idx ON shopify_order_sources (created_at);
CREATE INDEX shopify_order_sources_last_campaign_idx ON shopify_order_sources (last_campaign);
CREATE INDEX shopify_order_sources_first_campaign_idx ON shopify_order_sources (first_campaign);
