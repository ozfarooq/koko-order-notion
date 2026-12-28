-- 038: Marketing › Meta ads (docs/meta-ads-plan.mdx). Read-only copy of the Meta (Facebook + Instagram) ad accounts:
-- campaigns, ad sets, ads and their daily figures, loaded by lib/meta.js. Nothing here is ever sent back to Meta.
--
-- meta_settings      one row (id = 1): the access token (AES-256-GCM, see lib/meta.js; only its last 4 characters are
--                    shown), and the owner's settings (history to load, what counts as a result, attribution, PKR rate…)
-- meta_accounts      the ad accounts picked in settings, with how far their figures are loaded
-- meta_campaigns / meta_adsets / meta_ads   names, statuses, budgets (account currency, main unit) and the ad's
--                    thumbnail and text; raw keeps Meta's answer
-- meta_insights_daily  one row per day × ad × platform (facebook, instagram, audience_network, messenger). Reach is per
--                    day only and is never added up: reach for a period comes from Meta into meta_reach_cache
-- meta_sync_runs     each refresh: when, by whom, rows, error
CREATE TABLE meta_settings (
  id            SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  token_enc     TEXT,
  token_last4   TEXT,
  token_set_at  TIMESTAMPTZ,
  token_set_by  INTEGER REFERENCES users(id),
  token_user    TEXT,                                   -- whose token it is (Meta's name for it), shown in settings
  settings      JSONB NOT NULL DEFAULT '{}',
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO meta_settings (id) VALUES (1);

CREATE TABLE meta_accounts (
  account_id    TEXT PRIMARY KEY,                        -- without "act_"
  name          TEXT NOT NULL,
  currency      TEXT NOT NULL,
  timezone      TEXT,
  status        INT,                                     -- Meta's account_status (1 = active)
  business      TEXT,
  enabled       BOOLEAN NOT NULL DEFAULT true,
  loaded_from   DATE,                                    -- earliest day whose figures are loaded
  loaded_to     DATE,                                    -- latest day loaded
  last_sync_at  TIMESTAMPTZ,
  last_error    TEXT,
  sort          INT NOT NULL DEFAULT 0
);

CREATE TABLE meta_campaigns (
  id              TEXT PRIMARY KEY,
  account_id      TEXT NOT NULL REFERENCES meta_accounts(account_id) ON DELETE CASCADE,
  name            TEXT NOT NULL,
  status          TEXT,
  effective_status TEXT,
  objective       TEXT,
  daily_budget    NUMERIC(14,2),
  lifetime_budget NUMERIC(14,2),
  start_time      TIMESTAMPTZ,
  stop_time       TIMESTAMPTZ,
  created_time    TIMESTAMPTZ,
  raw             JSONB,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX meta_campaigns_account_idx ON meta_campaigns (account_id);

CREATE TABLE meta_adsets (
  id              TEXT PRIMARY KEY,
  account_id      TEXT NOT NULL REFERENCES meta_accounts(account_id) ON DELETE CASCADE,
  campaign_id     TEXT,
  name            TEXT NOT NULL,
  status          TEXT,
  effective_status TEXT,
  optimization_goal TEXT,
  daily_budget    NUMERIC(14,2),
  lifetime_budget NUMERIC(14,2),
  start_time      TIMESTAMPTZ,
  end_time        TIMESTAMPTZ,
  raw             JSONB,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX meta_adsets_campaign_idx ON meta_adsets (campaign_id);

CREATE TABLE meta_ads (
  id              TEXT PRIMARY KEY,
  account_id      TEXT NOT NULL REFERENCES meta_accounts(account_id) ON DELETE CASCADE,
  campaign_id     TEXT,
  adset_id        TEXT,
  name            TEXT NOT NULL,
  status          TEXT,
  effective_status TEXT,
  creative_id     TEXT,
  thumbnail_url   TEXT,
  title           TEXT,
  body            TEXT,
  preview_url     TEXT,
  raw             JSONB,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX meta_ads_adset_idx ON meta_ads (adset_id);
CREATE INDEX meta_ads_campaign_idx ON meta_ads (campaign_id);

CREATE TABLE meta_insights_daily (
  account_id    TEXT NOT NULL REFERENCES meta_accounts(account_id) ON DELETE CASCADE,
  date          DATE NOT NULL,
  ad_id         TEXT NOT NULL,
  platform      TEXT NOT NULL,
  campaign_id   TEXT,
  adset_id      TEXT,
  spend         NUMERIC(14,2) NOT NULL DEFAULT 0,
  impressions   BIGINT NOT NULL DEFAULT 0,
  reach         BIGINT NOT NULL DEFAULT 0,             -- that day only; never summed across days
  clicks        BIGINT NOT NULL DEFAULT 0,
  link_clicks   BIGINT NOT NULL DEFAULT 0,
  -- The results the settings can choose between, picked out of actions when the row is loaded
  purchases     NUMERIC(14,2) NOT NULL DEFAULT 0,
  purchase_value NUMERIC(14,2) NOT NULL DEFAULT 0,
  messages      NUMERIC(14,2) NOT NULL DEFAULT 0,
  leads         NUMERIC(14,2) NOT NULL DEFAULT 0,
  actions       JSONB NOT NULL DEFAULT '{}',           -- {action_type: count}
  action_values JSONB NOT NULL DEFAULT '{}',           -- {action_type: value in account currency}
  PRIMARY KEY (ad_id, date, platform)
);
CREATE INDEX meta_insights_account_date_idx ON meta_insights_daily (account_id, date);
CREATE INDEX meta_insights_campaign_idx ON meta_insights_daily (campaign_id, date);

CREATE TABLE meta_reach_cache (
  key         TEXT PRIMARY KEY,
  value       JSONB NOT NULL,
  fetched_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE meta_sync_runs (
  id           BIGSERIAL PRIMARY KEY,
  started_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at  TIMESTAMPTZ,
  by_user      INTEGER REFERENCES users(id),
  rows         INT NOT NULL DEFAULT 0,
  detail       TEXT,
  error        TEXT
);
