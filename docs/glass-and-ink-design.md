# Glass & Ink design: the brand-colour version

How the Koko CRM was restyled in December 2026, written so the same design can go into ATELIQ in **each client's own brand colours**. Nothing in this document is tied to Koko's colours: every colour is a brand token, and Koko's values appear only as a worked example.

---

## 1. The idea in one paragraph

The pages stay light, with three additions:

- **Light panels:** white cards with a hairline in the brand colours along the top.
- **Dark tiles:** a few deep, almost-black tiles lit by a glow of the brand's primary colour from one corner and its highlight colour from the other. They carry the most important figure or chart on a page.
- **Ambient glow:** two very soft brand-coloured glows drift slowly behind every page.

Motion is short and soft:

- the menu highlight glides to the item you click;
- pages fade and rise in;
- numbers count up and charts draw in.

Everything respects the device's "reduce motion" setting.

**Rule of thumb:** at most **one or two dark tiles per screen**. The dark tile holds the main number or the main chart. Everything else stays light.

---

## 2. Brand tokens (set these per client)

Each client supplies **four colours**. Everything else is derived from them.

| Token | What it is used for | Koko example |
|---|---|---|
| `primary` | Buttons, active menu glow, main chart fill, dark-tile glow (top-left) | wine `#7B2D45` (123 45 69) |
| `ink` | The dark tile base, sidebar, main text | ink `#1C1A1F` (28 26 31) |
| `highlight` | Chart lines on dark tiles, icon colour on dark, hairline, dark-tile glow (bottom-right) | champagne `#C9A96E` (201 169 110) |
| `alert` | Errors and overdue items | `#D9473A` |

Derived shades (generate from the client colours, don't hand-pick):

| Derived | How | Koko example |
|---|---|---|
| `primary-soft` | primary mixed ~35% with white | `#A9506B` |
| `primary-tint` | primary at ~6% on white (chips, hovers) | `#FBF4F6` |
| `highlight-light` | highlight mixed ~30% with white (lines on dark) | `#DDC79C` |
| `ink-raised` | ink lightened ~6% toward primary (dark-tile gradient start) | `#2A2230` |
| `on-ink` | near-white text on dark tiles | `#F4EFF2` |

### How to choose them well (client checklist)

Fill in this table for each client before building:

| Client | primary | ink | highlight | alert | Notes |
|---|---|---|---|---|---|
| _name_ | | | | | |

- **Contrast:**
  - `on-ink` on `ink` must reach at least 4.5:1, and white on `primary` at least 4.5:1 (button text).
  - If the brand's primary is light (for example pastel pink or sky blue), use a darker shade of it for buttons and keep the light one for glows only.
- **Highlight:**
  - Should be a warm or metallic accent that reads on dark: gold, champagne, rose gold, sage or copper.
  - If the brand has no second colour, use primary mixed ~50% with white.
- **Ink:**
  - Never pure black. Use a very dark shade of the primary or of a neutral, so the dark tiles feel on-brand.
  - Navy brands get a navy-black; green brands a deep forest.
- **Status colours** (paid green, pending amber, cancelled red) stay standard for every client. Don't recolour them to the brand.
- **Dark mode:** keep the same tokens. Only the dark-tile gradient gets slightly stronger and its border picks up a faint primary tint (see §3).

### Wiring the tokens

Put the client's colours in CSS variables as RGB triplets, so Tailwind opacity modifiers work:

```css
:root {
  --brand-primary: 123 45 69;      /* client primary */
  --brand-primary-soft: 169 80 107;
  --brand-ink: 28 26 31;           /* client ink */
  --brand-ink-raised: 42 34 48;
  --brand-highlight: 201 169 110;  /* client highlight */
  --brand-highlight-light: 221 199 156;
  --brand-on-ink: 244 239 242;
}
```

In `tailwind.config.js`, map the brand scale to these variables (e.g. `brand: { primary: 'rgb(var(--brand-primary) / <alpha-value>)', … }`). Chart libraries need real colour strings, so read them once in JS:

```js
// src/ui/brand.js
const css = (n) => `rgb(${getComputedStyle(document.documentElement).getPropertyValue(n).trim().split(/\s+/).join(',')})`
export const brand = () => ({
  primary: css('--brand-primary'), primarySoft: css('--brand-primary-soft'),
  highlight: css('--brand-highlight'), highlightLight: css('--brand-highlight-light'),
  ink: css('--brand-ink'), onInk: css('--brand-on-ink'),
})
```

> In Koko the hex values are written directly in the charts. **In ATELIQ, use `brand()` everywhere a chart, gradient or glow needs a colour.** Then a client change is a variable change only.

---

## 3. The CSS (copy into `src/index.css`)

```css
@layer components {
  /* Every card: soft corners, soft shadow, brand hairline on top (no position change, so dropdowns inside still work) */
  .card {
    @apply rounded-2xl border border-line bg-surface shadow-soft;
    background-image: linear-gradient(90deg, transparent, rgb(var(--brand-primary) / 0.28), rgb(var(--brand-highlight) / 0.38), transparent);
    background-size: 100% 1px; background-repeat: no-repeat;
  }

  /* Light panel for dashboards (same look, positioned for charts) */
  .panel { @apply relative overflow-hidden rounded-2xl border border-line bg-surface shadow-soft; }
  .panel::before { content: ''; position: absolute; inset: 0 0 auto 0; height: 1px; pointer-events: none;
    background: linear-gradient(90deg, transparent, rgb(var(--brand-primary) / 0.35), rgb(var(--brand-highlight) / 0.45), transparent); }

  /* Frosted card for use over the glow (blur only on larger screens) */
  .glass { @apply relative overflow-hidden rounded-2xl border border-white/70 bg-surface/75 shadow-soft dark:border-white/[0.07] dark:bg-surface/70 md:backdrop-blur-xl; }

  /* The dark tile */
  .tile-ink { @apply relative isolate overflow-hidden rounded-2xl border border-white/[0.06] shadow-lift;
    color: rgb(var(--brand-on-ink));
    background:
      radial-gradient(120% 90% at 0% 0%, rgb(var(--brand-primary) / 0.55), transparent 55%),
      radial-gradient(90% 80% at 100% 100%, rgb(var(--brand-highlight) / 0.20), transparent 60%),
      linear-gradient(160deg, rgb(var(--brand-ink-raised)), rgb(var(--brand-ink)) 60%); }
  .dark .tile-ink { border-color: rgb(var(--brand-primary-soft) / 0.14);
    background:
      radial-gradient(120% 90% at 0% 0%, rgb(var(--brand-primary) / 0.6), transparent 55%),
      radial-gradient(90% 80% at 100% 100%, rgb(var(--brand-highlight) / 0.16), transparent 60%),
      linear-gradient(160deg, rgb(var(--brand-ink-raised)), rgb(var(--brand-ink)) 60%); }
  .tile-ink .muted-ink { color: rgb(var(--brand-on-ink) / 0.6); }

  /* Change chips (standard green / red, not brand) */
  .chip-up   { @apply inline-flex items-center gap-0.5 rounded-full bg-emerald-50 px-1.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300; }
  .chip-down { @apply inline-flex items-center gap-0.5 rounded-full bg-rose-50 px-1.5 py-0.5 text-[11px] font-semibold text-rose-700 dark:bg-rose-900/30 dark:text-rose-300; }
  .tile-ink .chip-up   { @apply bg-emerald-400/15 text-emerald-300; }
  .tile-ink .chip-down { @apply bg-rose-400/15 text-rose-300; }
}

/* Soft brand glows behind every page */
.ambient { position: absolute; inset: 0; overflow: hidden; pointer-events: none; z-index: 0; }
.ambient span { position: absolute; border-radius: 9999px; filter: blur(90px); will-change: transform; }
.ambient .a { width: 34rem; height: 34rem; right: -10rem; top: -12rem; background: rgb(var(--brand-primary) / 0.10); animation: drift-b 30s ease-in-out infinite alternate; }
.ambient .b { width: 28rem; height: 28rem; left: -8rem; bottom: -10rem; background: rgb(var(--brand-highlight) / 0.14); animation: drift-a 34s ease-in-out infinite alternate; }
.dark .ambient .a { background: rgb(var(--brand-primary) / 0.22); }
.dark .ambient .b { background: rgb(var(--brand-highlight) / 0.07); }
@keyframes drift-a { from { transform: translate(0, 0) scale(1) } to { transform: translate(7rem, -5rem) scale(1.15) } }
@keyframes drift-b { from { transform: translate(0, 0) scale(1.1) } to { transform: translate(-6rem, -7rem) scale(0.95) } }
@media (max-width: 767px) { .ambient span { filter: blur(60px); animation: none; } }
@media (prefers-reduced-motion: reduce) { .ambient span { animation: none !important; } }
```

**Brand check for the glows:**
- **Very saturated primary** (for example bright red or electric blue): lower `.ambient .a` to about 0.06, or the page tints.
- **Very pale highlight:** raise `.ambient .b` to about 0.20.

---

## 4. App shell (layout)

1. **Ambient glow:**
   - Inside the main column (which must be `relative`), put `<div aria-hidden className="ambient print:hidden"><span className="a" /><span className="b" /></div>` before the header.
   - The `<main>` gets `relative z-10`.
2. **Top bar:**
   - Give it `relative z-30`. Its `backdrop-blur` creates its own layer, and without a z-index the bell and other dropdowns go **behind** dashboard cards (a bug we hit).
3. **Menu highlight that glides:**
   - The active item's background is one shared `motion.span` with `layoutId="nav-active"`, `absolute inset-0 rounded-lg`, filling the item.
   - Use a spring (`stiffness: 420, damping: 36`) and a gradient from `primary/45` to the raised ink.
   - Add a soft primary-coloured shadow, and keep a 3px `highlight` bar on the left inside it.
   - The icon and label need `relative` so they sit above it.
4. **Page transition:**
   - Enter: `opacity 0→1, y 12→0`, 0.26s.
   - Exit: `opacity→0, y→-4`, **0.12s**. A short exit stops navigation feeling slow.
   - Don't animate `filter: blur` on the page wrapper. It leaves a filter behind that breaks `position: fixed` pop-ups inside the page.

---

## 5. Shared components

| Component | Change |
|---|---|
| `PageHeader` | Icon in a small dark square: gradient `primary → ink`, icon in `highlight`, faint primary shadow, `ring-white/10` |
| `StatCard` | Uses `.panel`; icon in a `primary-tint` square. New `dark` prop turns it into a `.tile-ink` (label and sub in `.muted-ink`, value in `on-ink`) |
| `EmptyState` | Same dark square as the page header, rounded-2xl |
| `Modal` | Backdrop `ink/45` with `backdrop-blur-sm` |
| `AnimatedNumber` | (existing) counts up when first shown |

**Dark tile per page:** use `<StatCard dark …>` for the single figure that matters most on that page:

| Page | Dark tile |
|---|---|
| Couriers overview | On the way |
| Reseller dashboard | Owed now |
| Inventory | Studio stock |
| Finance overview | Bank and cash |

---

## 6. Pages

### 6.1 Dashboard
- **Greeting:** "Good morning / afternoon / evening, {first name}" (by the business's time zone), with a sun or moon icon in `highlight`.
  - Under it: the date and "N things need you today", then the bell's to-dos as clickable pills (`primary-tint` background).
- **Four figure tiles:**
  - Each has an icon square, the up/down % chip and a small trend line (sparkline) for the chosen dates. The values count up.
  - The first figure (Sales) is the **dark tile**, with its sparkline in `highlight-light`; the other sparklines are in `primary`.
- **Sales over time:**
  - A large **dark tile** with an area chart: line in `highlight-light` with a soft glow (`drop-shadow` in highlight); fill from `highlight` at 38% through `primary` at 18% to transparent.
  - The previous period is a dashed `on-ink/35` line. The best day or month is marked with a dot and the label "Best day".
  - The period total sits top right.
- **Orders by status:** a ring chart with the total in the middle and a two-column key. Status colours stay standard.
- **Unpaid balances by age:** one stacked bar (amber, orange, red) above the list.
- **Upcoming deliveries:** date chips in `ink` with `on-ink` text, plus a rounded hover row.
- **Bars:** collections run from `primary` to `primary-soft`; channels from `highlight` to `highlight-light`.
- **Data:** each day or month in the series also carries `collected` (money received), for the "Money received" sparkline.

### 6.2 Sign-in
- The form sits on a `.glass` card. A third soft glow (`primary-soft` at 10%) sits behind it.
- Under the form is a dark tile with the main modules as icons (icons in `highlight`). Show what the product covers; never fake figures.
- A glass caption sits over the brand imagery: a small uppercase eyebrow in `highlight` and one line of copy. **The copy comes from the client.**

### 6.3 Catalogue
- **Above the collections:**
  - **Dark tile:** "Units sold by collection", a 6-month stacked bar chart with the top 4 collections plus "Other". Series colours in order: primary, highlight, primary-soft, highlight-light, neutral grey.
  - **Panel:** "Selling now", the top 5 products by pieces sold in the last 30 days, each with photo, collection, weekly trend line and count. Studio stock and samples are listed underneath.
- **Product card:**
  - Photo with a slow zoom on hover. Badges:
    - **Best seller** (top 3 in 30 days): ink background, highlight text;
    - **New** (added in the last 30 days): white background, primary text;
    - **Hidden**.
  - Collection eyebrow, name and price.
  - A footer row with *Sold, 30 days* + an 8-week trend line + *In studio* (+ samples).
- **API:** `GET /catalogue/insights` (permission `products:read`). It returns:
  - `products: { [id]: { sold30, prev30, weeks[8], inStudio, samples, isNew } }`
  - `collections[]`
  - `byMonth[]`
  - Counts only sales orders, not cancelled or returned.

### 6.4 Customers
- **Dark tile, "Where customers are":**
  - A **dotted 3D globe** (`cobe@0.6.5`, ~10 KB, WebGL, lazy-loaded on this page only) with a marker on each city that has customers. Marker size follows the customer count.
  - Globe colours come from the brand tokens as 0–1 RGB: `baseColor` ink lifted a little (so the land dots show), `markerColor` highlight-light, `glowColor` primary.
  - It turns slowly by itself, except with reduce motion. You can drag it (sideways turns, up and down tilts), zoom with + and −, and a locate button turns it back to the client's home country.
  - `touch-action: pan-y` lets phones still scroll the page.
  - The subtitle reads "N customers in M countries". Next to the globe: a top-cities list with bars from `primary-soft` to `highlight-light`, and "N customers have no city on file".
  - Places live in `places.js`: city → [lat, lng], with the country's centre as the fallback.
  - **For each client, set `HOME` to their country and add their cities.** The CSP must allow `img-src data:` (the globe's land map is an embedded image).
  - No "visitors right now" (Shopify shows that from its storefront tracking; a CRM has no such data).
- **Panel, "New customers":**
  - Bars for the last 12 months, by month of first order, with a `primary-soft → primary` gradient.
  - Underneath: "Came back for another order: N of M · %".
- **City for each customer**, in this order:
  1. the latest order's delivery city;
  2. the customer's own city;
  3. a known city found in the address text (longest names first).
- **API:** `GET /customers/insights` (permission `customers:read`). It returns:
  - `{ buyers, repeat, cities[{city, country, customers, orders, spend}], newByMonth[] }`
  - The route must be registered **before** `/customers/:id`.

### 6.5 Finance overview
- **Dark tile, "Sales and profit":**
  - The last 6 months from the books: sales in `highlight-light` with a glow, profit in `primary-soft`.
  - A "Profitable N months running" chip (standard green) when N > 1.
- **Panel, "Where the money goes":**
  - A ring of this fiscal year's costs: the top 5 accounts plus "Everything else", with the total in the middle.
  - Key colours in order: primary, highlight, primary-soft, highlight-light, deep primary, grey.
- Bank and cash becomes a dark `StatCard`. "Needs attention" rows get an amber icon square and an arrow that slides on hover.
- **API:** `/finance/overview` adds:
  - `trend[{month, revenue, profit}]` (6 months; reuse this month's and last month's P&L, query the rest);
  - `spend[{code, name, amount}]` (every non-revenue P&L account in the fiscal year to date).

---

## 7. Motion rules (the "standard")

- **Durations:**
  - 0.12–0.3s for anything a user triggers (hover, menu, page change, pop-up);
  - 0.8–1.1s only for charts drawing in and numbers counting up, and only on first show.
- **Easing:** `cubic-bezier(0.22, 1, 0.36, 1)` everywhere; spring only for the menu highlight.
- **Animate only `transform` and `opacity`.** No width/height except the bars that grow once. Never `filter` on page wrappers.
- **Hover lift:** cards rise 3px, product cards 4px; photos zoom 5% over 0.7s.
- **Lists:** children stagger in at 35ms.
- **Reduced motion:**
  - wrap the app in `<MotionConfig reducedMotion="user">`;
  - the CSS rule that sets transition/animation durations to 0.01ms;
  - **plus an explicit `animation: none`** on any infinite animation (the glows), or it flickers.
- **Phones:** no `backdrop-blur` on glass cards, still glows, smaller blur.

---

## 8. Files changed in Koko (for reference)

| File | What |
|---|---|
| `src/index.css` | `.card` hairline, `.panel`, `.glass`, `.tile-ink`, chips, `.ambient`, reduced-motion rule, sign-in third glow |
| `src/components/Layout.jsx` | Ambient glow, header `z-30`, gliding menu highlight, page transition timing |
| `src/ui/kit.jsx` | PageHeader icon, StatCard (`panel`, icon square, `dark`), EmptyState icon, Modal backdrop |
| `src/pages/Dashboard.jsx` | Greeting + to-dos, Metric tiles with sparklines, dark sales chart, status ring, aging bar |
| `src/pages/Login.jsx` | Glass form card, dark modules tile, glass caption |
| `src/pages/catalogue/Catalogue.jsx` | Insights (dark units chart, selling now), product card stats and badges |
| `src/pages/customers/Customers.jsx`, `GlobeMap.jsx`, `places.js` (new) | Insights (dark globe tile, new customers); `cobe` added to package.json |
| `src/pages/finance/Overview.jsx` | Trend (dark), Where the money goes, dark Bank and cash |
| `src/pages/courier/CourierOverview.jsx`, `resellers/ResellerDashboard.jsx`, `inventory/Inventory.jsx` | One `StatCard dark` each |
| `src/pages/Orders.jsx`, `resellers/Statements.jsx` | Hand-made boxes → `.card` |
| `lib/dashboard.js` | `collected` per day/month in the series |
| `lib/catalog.js`, `lib/customers.js`, `lib/finance/notes.js`, `lib/router.js` | The three read-only insight additions and routes |
| `src/data/storage.js` | `getCatalogueInsights`, `getCustomerInsights` |

No database migration: everything reads existing tables.

---

## 9. Order to apply in ATELIQ

1. Agree the four brand colours with the client (§2 table) and check contrast.
2. Add the tokens, `brand.js` and the CSS (§2–3). Check light and dark mode on one page.
3. App shell (§4), then shared components (§5). Every page now has the look.
4. Dashboard and sign-in (§6.1–6.2), with the client's own copy on the sign-in caption.
5. Catalogue, customers (with the client's country map), finance (§6.3–6.5), with their API additions.
6. Test:
   - light and dark mode, phone width, and reduce motion turned on;
   - that pop-ups and dropdowns open above cards (the bell, pickers);
   - that the printed reports still print in light colours.
