# Marketing module: functional spec for ATELIQ

As of 2026-12-29. Based on what is live in Koko CRM (migrations 038 and 039, `lib/meta.js`, `src/pages/marketing/`).
ATELIQ builds it in its own repo from this spec; no code is copied across.

## 1. What it does

Each brand sees its Meta (Facebook + Instagram) ads inside the app, next to the website orders those ads brought in.

- **Read-only.** The app never creates, edits, pauses or pays for ads. The only Meta permission it needs is `ads_read`.
- **Fast pages.** Meta is read by a refresh (sync) into the app's own tables. Pages read those tables and never wait on
  Meta, apart from reach (section 4.3).
- **Two sources of truth, never mixed.** Meta's own figures ("Purchases (Meta)") sit beside the orders the shop
  recorded from ad clicks ("Website orders from ads").

Out of scope: creating or editing ads, organic Instagram posts and followers, Google/TikTok ads, booking ad spend to
the ledger. Ad charges reach the books through the normal expense flow, so nothing is booked twice.

## 2. Screens

Every page has the same filter bar: **period** (this month, last month, last 7 / 30 / 90 days, custom; default last
30 days), **ad account** (when the brand has more than one) and **platform** (all shown platforms, or one). Each page
shows when the figures were last refreshed and has a **Refresh** button.

### 2.1 Overview

| Block | Shows |
|---|---|
| Tiles | Spend (with change against the same-length period before) · Reach (people, and how many times each saw the ads) · Impressions (with CPM) · Clicks (with CTR and CPC) · Results as Meta reports them (with cost per result) · Website orders from ads (sales, cost per order, return on spend) |
| Facebook and Instagram | A split bar of spend by platform, then a card per platform: spend, reach, impressions, clicks, CTR, results |
| Spend per day | Stacked bars: the 5 biggest campaigns, the rest as "Other", with results per day as a line |
| Top campaigns | Up to 8 campaigns by spend: status, spend, results, cost per result, website orders. Each opens its campaign page |
| Website orders from ads | Every matched order: order number, date, what was bought, total, campaign › ad set › ad, "last click" or "first visit", days to order. Links open the order in the app and in the shop admin |
| Notes | How reach is counted; what "website orders from ads" means; all orders from the ad channels in the app and spend per order |

Empty states: not connected (link to settings), connected but nothing loaded yet (the first refresh starts by itself),
no spend in the period.

### 2.2 Campaigns

A table of every campaign with spend in the period, plus every active one.

- **Columns:** name, status, objective, budget (daily or lifetime), spend, reach, impressions, frequency, clicks, CTR,
  CPC, CPM, results, cost per result, website orders, website sales.
- **Filters:** status (all, active, paused, with issues: disapproved, billing problem), plus the shared filter bar.
- **Sort:** by spend, highest first; every column sortable.
- A row opens the campaign page.

### 2.3 Campaign page

- Header: name, status, objective, budget, dates, a link to the campaign in Ads Manager.
- The same tiles as the Overview, for this campaign only.
- Spend and results per day.
- Facebook against Instagram, for this campaign.
- **Ad sets:** status, optimisation goal, budget, the same figures, website orders.
- **Ads:** thumbnail, title and text, status, figures, website orders. The thumbnail opens Meta's preview.
- The website orders this campaign brought in (same list as the Overview).

### 2.4 Meta settings (brand admin only)

1. **Connection:** connect or disconnect Meta. Shows whose token it is, the last 4 characters, when it was set and
   by whom. **Test connection** shows the account name, currency and status.
2. **Ad accounts:** tick the accounts to load from those the token can see.
3. **Settings:** every brand setting in section 5.
4. **Pixel check:** for each pixel, which active ad sets optimise for it and which events it received in the last 7
   days (PageView, ViewContent, AddToCart, Purchase…). It shows at a glance why Meta reports no purchases while the shop
   has ad orders.
5. **Refresh log:** the last runs, with when, by whom, rows loaded and any error.

## 3. Definitions

| Figure | Meaning |
|---|---|
| Spend | What Meta charged, in the ad account's currency |
| Impressions | Times an ad was shown |
| Reach | People who saw an ad at least once in the period. Asked from Meta for the exact period, never added up from days |
| Frequency | Impressions ÷ reach |
| Clicks / link clicks | All clicks / clicks that went to the website |
| CTR | Clicks ÷ impressions × 100 |
| CPC | Spend ÷ clicks |
| CPM | Spend ÷ impressions × 1,000 |
| Result | The action the brand chose (section 5): purchases, messages started, leads or link clicks, as Meta counts it |
| Cost per result | Spend ÷ results |
| Website order from ads | A shop order (not cancelled) whose visit came from one of the brand's campaigns, matched by the ad IDs in the link (section 4.4) |
| Last click / first visit | Matched on the visit that ended in the order / on the buyer's first visit, when the last one came another way |
| Cost per order | Spend ÷ website orders from ads |
| Return on spend (ROAS) | Website sales ÷ spend, once both are in one currency |

Results follow the brand's attribution window (section 5). The window used is printed on every page.

## 4. How the data moves

```
Meta Marketing API ──refresh──► meta_* tables ──► Overview / Campaigns / Campaign pages
Shop orders API   ──refresh──► order_sources  ──┘   (matched by campaign, ad set and ad IDs)
```

### 4.1 Connecting

| | Single brand (Koko today) | Multi-brand (ATELIQ) |
|---|---|---|
| How | Paste a System User token (`ads_read`, `business_management`, never expires) | **Connect Meta** button: Facebook Login for Business; the brand picks its business and ad accounts; Meta returns a business-integration system-user token that doesn't expire |
| Meta app | The brand's own app, Development mode | ATELIQ's app: Business Verification + App Review for Advanced Access to `ads_read` and `business_management` |
| Legal | Not needed | Privacy policy URL, terms URL, data-deletion callback |
| Disconnect | Remove the token | Delete the token and all of that brand's Meta data |

Start Business Verification and App Review early: they take days to weeks, and until approved only people with a role
on the app can connect.

The token is encrypted at rest (AES-256-GCM, key from an environment variable), never sent to the browser, and only
its last 4 characters are shown. If the key changes, the brand is asked to connect again.

### 4.2 Refresh

1. **Structure:** campaigns, ad sets and ads (name, status, objective, budget, dates; the ad's thumbnail, title, text,
   preview link).
2. **Daily figures:** one row per day × ad × platform. Each refresh re-reads the **last 3 days**, because Meta keeps
   revising them, plus any days since the last refresh.
3. **History:** then goes back a month at a time until the brand's history setting is loaded (Meta keeps 37 months).
   A refresh call stops after ~30 seconds and reports "more to load". The page calls again until it's done.
4. **Shop orders:** the shop's orders from the last 60 days are re-read, with each order's first and last visit,
   because cancellations and payments change.
5. **Log:** each run is recorded with rows, duration and error.

**When it runs:** when a page opens and the figures are older than the brand's refresh interval (default 6 hours), or
when someone presses Refresh. ATELIQ adds a scheduled job per brand, spread across the hour so one brand can't use up
the rate limit for others.

**Rate limits and errors:** few large requests; on Meta's "slow down" codes it waits and retries. "Too much data"
splits the request instead of retrying. Meta's errors are shown in words a brand can act on:

| Meta says | The brand sees |
|---|---|
| Token rejected (code 190) | Meta no longer accepts the connection. Connect again |
| Rate limited | Meta asked us to slow down. Try again in a few minutes |
| Permission (10, 2xx) | The connection can't read this. Give it View performance on the ad account |
| Account not found | Meta can't find that ad account, or the connection can't see it |

### 4.3 Reach

The same person counts once per day, so daily reach can't be added up. Reach for any period and level (account,
campaign, ad set, ad), split by platform, is asked from Meta for that exact period and cached: 6 hours while the period
includes the last 3 days, a week once it's settled. If Meta doesn't answer, reach shows as "not available" and the
rest of the page still loads.

### 4.4 Matching shop orders to ads

Meta's ads add their IDs to every link: `utm_campaign` = campaign ID, `utm_term` = ad set ID, `utm_content` = ad ID.
The shop (Shopify `customerJourneySummary`) keeps the first and last visit of each order, with their UTM parameters
and landing page.

1. Read the UTM values from the visit, else from the landing page URL. Only numeric Meta IDs count.
2. Match the **last visit's** campaign to the brand's campaigns. If it doesn't match, try the **first visit's**.
3. Leave out cancelled orders. Date orders in the brand's timezone.
4. Link each order to the app's own order where one exists.

This counts sales even when the Meta pixel sends no Purchase event. Shopify only lets the app read the last 60 days
of orders, so the order sources are stored and kept.

## 5. Brand configuration

Every setting is per brand (tenant), editable on Meta settings by the brand's admin. Changing the attribution window
or "include archived" reloads the figures already loaded.

| Setting | Default | Options |
|---|---|---|
| Ad accounts | None | One or more of the accounts the connection can see; their order |
| History to load | 12 months | 1–37 months |
| Refresh interval | 6 hours | 1–24 hours; scheduled refresh on/off and the hour |
| What counts as a result | Purchases | Purchases · Messages started · Leads · Link clicks |
| Attribution window | Same as Ads Manager | Same as Ads Manager · 7-day click · 1-day click |
| Platforms shown | Facebook, Instagram | + Audience Network, Messenger |
| Include archived campaigns and ads | Off | On/off |
| Reporting currency | The ad account's | Any currency, with a fixed rate or the rate from Finance settings. Needed for ROAS when the shop and the ad account use different currencies |
| Timezone | The ad account's | Any IANA zone: used for "today", periods and dating shop orders |
| Ad order channels | Instagram, Shopify | Any of the brand's order channels; used for "all orders from the ad channels" and spend per order |
| Order matching | Last click, then first visit | Last click only · Last click, then first visit |
| Shop | The brand's connected shop | Which shop's orders are matched; off when the brand has no shop |
| Who can see Marketing | Owners, plus the roles given it in Users › Roles | Any of the brand's roles (set on the role, not here) |
| Default period | Last 30 days | Any preset |
| Pixel-gap alert | Off | On: a banner when the shop has ad orders and Meta reports no purchases, pointing to the Pixel check |

What is fixed in Koko and becomes a setting in ATELIQ: the timezone (Asia/Karachi), the PKR rate, the order channel
list, the shop, and the pixel-gap banner (Koko removed it on 2026-12-28; ATELIQ keeps it as a
toggle).

## 6. Permissions, errors and edge cases

**Permissions**

| Permission | Allows |
|---|---|
| `marketing:read` | See the pages and press Refresh |
| `marketing:settings` | Connect or disconnect, choose accounts, change settings, run the Pixel check |

These are ticked on a role in Users › Roles, like every other permission; there is no separate viewer list in the
Marketing settings. A "Marketing" role with only `marketing:read` opens on the Marketing Overview and sees nothing else.

Every settings change and every token set or removed goes to the audit log, without the token.

**Edge cases**

- **Currencies without minor units** (JPY, KRW, IDR, VND…): Meta gives budgets in the smallest unit. Convert them
  per currency.
- **Mixed currencies:** spend is in the ad account's currency, sales in the shop's. ROAS is shown only when they match
  or a rate is set; otherwise the page asks for the rate.
- **Several ad accounts:** pages show one at a time (the account picker), never summed across currencies.
- **Deleted or archived ads:** kept with their figures; hidden unless "include archived" is on.
- **Ad thumbnails** come from Meta's image servers (`*.fbcdn.net`). Either allow that host in the CSP `img-src` or
  serve them through the app.
- **No shop connected:** the website-orders blocks are hidden; everything else works.
- **Pixel sends no Purchase:** Meta's results show 0 while website orders still count from the shop. The Pixel check
  shows which events the pixel receives.

## 7. Data model and API

Every table carries `tenant_id` in ATELIQ, and every query is scoped by it.

| Table | Holds |
|---|---|
| `meta_settings` | One row per tenant: encrypted token, last 4, whose token, set at/by, `settings` JSON (section 5) |
| `meta_accounts` | Chosen ad accounts: name, currency, timezone, status, enabled, loaded from/to, last refresh, last error, order |
| `meta_campaigns` · `meta_adsets` · `meta_ads` | Meta ID, parent IDs, name, status, effective status, objective / optimisation goal, budgets, dates; for ads the creative ID, thumbnail, title, text, preview link; raw JSON |
| `meta_insights_daily` | Key ad × date × platform: spend, impressions, reach (that day only), clicks, link clicks, purchases + value, messages, leads, all actions and action values as JSON |
| `meta_reach_cache` | Key account/level/period/campaign/platforms → reach and frequency in total and per platform, fetched at |
| `meta_sync_runs` | Started, finished, by whom, rows, detail, error |
| `shop_order_sources` | Per shop order: number, date, cancelled, payment status, total, currency, last and first visit (source, medium, campaign, ad set, ad, referrer), days to order, items |

| Method | Path | Permission | Does |
|---|---|---|---|
| GET | `/marketing/overview?from&to&account&platform` | read | Overview data |
| GET | `/marketing/campaigns?from&to&account&platform&status` | read | Campaign table |
| GET | `/marketing/campaigns/:id?from&to&platform` | read | Campaign page |
| POST | `/marketing/sync` `{continuing}` | read | One refresh step; answers `{more, rows, accounts}` |
| GET / PATCH | `/marketing/settings` | settings | Read / change settings |
| PUT / DELETE | `/marketing/token` | settings | Set / remove the connection (ATELIQ: OAuth callback instead of PUT) |
| GET / PUT | `/marketing/accounts` | settings | Accounts the connection can see / choose them |
| POST | `/marketing/test` | settings | Test the connection |
| POST | `/marketing/pixel` | settings | Pixel check |

Meta endpoints used (pinned Graph API version, set by an environment variable): `/act_{id}`,
`/act_{id}/campaigns|adsets|ads`, `/act_{id}/insights` (level ad, daily, broken down by `publisher_platform`; level
account/campaign/adset/ad for reach), `/act_{id}/adspixels`, `/{pixel_id}/stats`.

## 8. Build order for ATELIQ

| Phase | What | Done when |
|---|---|---|
| A0 | Meta app, Business Verification, App Review (runs alongside everything below) | Advanced Access granted |
| A1 | Tables with `tenant_id`, encrypted token, Connect/Disconnect, Test connection, account picker, refresh log | A test brand connects and sees its account name and currency |
| A2 | Refresh (structure, daily figures, history, reach cache) and the Overview | Totals match Ads Manager for last month: spend exact, reach within Meta's rounding |
| A3 | Campaigns table and campaign page with ad sets and ads | Every active ad visible with its figures |
| A4 | Shop order matching and the website-orders blocks | The brand agrees the orders for one month |
| A5 | Settings page with every section 5 setting, Pixel check, pixel-gap alert | Each setting changes the pages as described |
| A6 | Scheduled refresh per brand, spread across the hour | No brand hits Meta's rate limit in a week |

**Tests:** record Meta's and the shop's answers once (made-up names and numbers) and replay them. Tests never call Meta
and never contain a token.

**Open questions**

- Is Marketing in ATELIQ's base plan or an add-on?
- Shops other than Shopify: which ones, and do they keep UTM parameters per order?
- Should a brand with several ad accounts get a combined view (same currency only)?
