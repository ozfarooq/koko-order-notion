# Discounts and the price list

How Koko Atelier's CRM records an outfit's actual price, what each order was actually charged, and the discount
between the two (friends and family, website sales, anything else), in the order screens and in the books.
Built in Koko CRM in December 2026. Written so the same change can be made in ATELIQ; the last section lists
what differs there.

## The problem it solves

Fashion brands discount all the time: friends and family (often 10%, but it varies), website sales (Shopify's
price drops while the compare-at price shows the original), discount codes, and one-off reductions. Before this
change an order kept only the price charged per line and the order total, so:

- a studio discount was visible only as "items total 14,500, order total 13,050" and a note;
- a website sale looked like a full-price sale, because the import took the already-discounted line price;
- the books posted the sale at the discounted amount, so discounting cost nothing anyone could see.

## The model

Three ideas, kept deliberately small:

1. **Actual price per outfit**: a price list, kept apart from the website price (which drops during a sale).
2. **Actual price per order line**, beside the price charged for it.
3. **The discount on an order is never stored as an amount.** It is always *actual total minus order total*,
   so it can never disagree with the money. The order stores only what kind of discount it is, the % when one
   was given, and a note.

### Database (Koko migration 034)

```sql
-- The outfit's actual price (Catalogue › Price list), apart from the website price
ALTER TABLE products ADD COLUMN list_price_pkr NUMERIC(12,2) CHECK (list_price_pkr >= 0);
-- Start from the website: during a sale the compare-at price is the actual one
UPDATE products SET list_price_pkr = CASE WHEN compare_at_pkr > price_pkr THEN compare_at_pkr ELSE price_pkr END;

-- Each order line's actual price when it was ordered; unit_price_pkr stays what the customer is charged for it
ALTER TABLE order_items ADD COLUMN list_price_pkr NUMERIC(12,2) CHECK (list_price_pkr >= 0);

-- The order's discount: its kind, the % when given as one, a note. The amount is derived, never stored.
ALTER TABLE orders
  ADD COLUMN discount_type TEXT CHECK (discount_type IN ('friends_family', 'website_sale', 'other')),
  ADD COLUMN discount_pct  NUMERIC(5,2) CHECK (discount_pct > 0 AND discount_pct <= 100),
  ADD COLUMN discount_note TEXT;
```

A line with no `list_price_pkr` counts as charged at its actual price (`COALESCE(list_price_pkr, unit_price_pkr)`),
so every order that existed before keeps its meaning.

### Two places a discount can sit

| Where | Example | How it shows |
| --- | --- | --- |
| On a line: charged below its actual price | A website sale: actual 13,500, charged 12,015 | `unit_price` < `list_price` on the line |
| On the order: taken off the lines' total | Friends and family 10% on a 14,500 outfit | order total 13,050 < the lines' 14,500 |

Both add up in the same formula: **discount = Σ(actual price × qty) − order total.**

### Pieces that are not discounts

A piece sold from damaged stock, or a shoot sample, at a lower asking price is **not** a discount: its price is
the piece's own, and the books send it to 4500 *Sale of damaged / sample pieces*. Those lines are left out of the
discount (see the posting rule). Without this, a damaged piece listed at 15,130 and sold at 7,500 would show a
7,630 "discount".

## Screens

### Catalogue › Price list (new)

`/catalogue/prices`, in the menu under Customers & products. One table per collection:

| Column | What it is |
| --- | --- |
| Outfit | photo and name, linked to the product page |
| Actual price | editable (catalogue-edit permission); what orders start from |
| Website now | Shopify's current price, read-only |
| Website sale | "On sale, 11% off" when the website price is below the actual price |

Changed prices are highlighted; a save bar saves them all at once (`POST /catalogue/prices { prices: [{ id, listPricePkr }] }`).
Viewing needs `products:read`; saving needs `catalog:write`.

Shopify catalogue imports and syncs **never overwrite** an actual price already set in the CRM. A new outfit
takes its actual price from Shopify (compare-at during a sale, else the price); an outfit with none takes it on
the next sync.

### Order form

- The Items section's hint reads: *"Prices come from the price list (Catalogue › Price list); adjust per line if
  needed."*
- Adding an outfit fills the line at its **actual price** (not the website price).
- A line charged below its actual price says so: "Actual price 13,500, charged 12,015 (11% off)".
- **Discount** in the Payment box, a dropdown: **No Discount / Friends & Family / Website Sale / Other**
  (each word capitalised). Choosing a kind opens:
  - a **PKR / %** toggle beside the amount box. Give the toggle a fixed width (`flex-shrink-0`, each button at
    least 2.75rem) so "PKR" is never squeezed by the amount box;
  - the amount (any value; a % between 0 and 100);
  - a note, with the hint *"Reason or any detail about the discount (optional)"*.
- The summary shows **Actual Price → Discount (10%) → Order total**. Typing the order total directly works out
  the discount in rupees.
- Saving with a discount but no kind is refused ("Say what kind of discount this is"); a % above 100 is refused.
- "Sell this piece" from Inventory (a damaged piece or sample) sets the line's actual price to the asking price,
  so it is not counted as a discount.
- PR / gift orders carry no discount; their value uses the actual price.

### Order page

- Each line shows the price charged, with the actual price struck through when it was lower.
- Under the items: *Actual price*, the discount with its kind (**Friends & Family**, **Website Sale**, or
  **Discount** for other), its % and note, then *Order total*.

### Website import (Shopify)

Per line, the **price paid** is Shopify's discounted unit price (after the sale and any code), and the **actual
price** is the outfit's price-list price (else Shopify's original unit price), never below the price paid. When
the order's actual total is above what was paid, or a discount code was used, the order is marked
`website_sale` with the note "Website sale" or "Code SUMMER10".

GraphQL fields added to the order query: `discountCodes`, and per line `originalUnitPriceSet { shopMoney { amount } }`.

## The books (option B)

The sale is posted at **actual price**, and the discount on its own line to **4800 Sales returns and discounts**
(a contra-revenue account). Net sales are the same as before; the P&L now shows what discounting costs.

```
Friends & family 10% on a 14,500 outfit, paid 13,050
  Dr 2200 Customer advances                 13,050
  Dr 4800 Sales returns and discounts        1,450   SO-000246: friends and family discount 10%
  Cr 4100 Retail sales (studio)             14,500   SO-000246: at actual price

Website sale, actual 13,500, paid 12,015
  Dr 2200 Customer advances                 12,015
  Dr 4800 Sales returns and discounts        1,485   SO-000245: website sale
  Cr 4110 Retail sales (website)            13,500
```

With sales tax on (prices include tax), the tax is worked out on what was charged, and both the sale and the
discount are shown net of tax:

```
regularNet = amount − specialPart          (what the regular lines were charged)
t          = inside(regularNet)            (tax inside the charged amount)
off        = discount − inside(discount)   (the discount, net of its tax)
Cr sales   = regularNet − t + off
Dr 4800    = off
Cr 2300    = t (+ the special part's tax)
```

This balances exactly (tested: 13,050 paid at 18% → Cr sales 12,288.13, Dr 4800 1,228.81, Cr 2300 1,990.68).

### The discount the books use

```js
// lib/finance/sales.js: regular lines' actual prices less what is charged for them; damaged / sample pieces left out
listTotal   = Σ COALESCE(list_price, unit_price) × qty         (all lines)
special     = what the damaged / sample lines are charged       (already computed for 4500)
discount    = max(0, listTotal − special − (amount − min(special, amount)))
label       = "friends and family discount 10%" | "website sale" | "discount"
```

`revenueLines` (lib/finance/posting.js) takes `discount` and `discountLabel`. With no discount the entry is
exactly what it was, so **no existing order is re-posted** unless it actually has a discount. A returned or
cancelled order reverses its whole sale entry (gross and discount together).

## Past orders (one-off backfill)

`scripts/backfill-discounts.js` (dry run by default, `--apply` to change) looks at the last 60 days:

- a line charged below its outfit's actual price gets that actual price;
- the order gets its kind: a website order is `website_sale`; a note mentioning FNF / friends and family is
  `friends_family` (with its % when it comes out round); anything else is `other` with "Charged below the price
  list (11% off)";
- damaged / sample pieces are left alone (measured exactly as the books measure it);
- each order's books are brought in step (a Paid order re-posts its sale at actual price, less the discount).

On Koko this found four orders (SO-000232, SO-000234, SO-000245, SO-000246); none was Paid yet, so no posted
entry changed.

## Tests worth having

- Friends & family 10%: sale at actual price, Dr 4800 the discount, customer pays the rest; balanced.
- Website sale on a line: Cr 4110 at actual price, Dr 4800.
- No discount: the entry is unchanged from before.
- Sales tax on: balanced to the paisa.
- A damaged piece at its asking price: no discount, 4500 as before.
- Cancelling a discounted paid order reverses the whole entry.
- An unknown discount type, or more than 100%, is refused.

## Going live: the order matters

The new code reads columns that only the migration adds, so on any database:

1. **Run the migration first** (`node scripts/migrate.js`). It only adds columns and copies each outfit's actual
   price from the website (the compare-at price during a sale).
2. **Dry-run the backfill** (`node scripts/backfill-discounts.js`) and read the list it prints, then apply it
   (`--apply`).
3. **Then deploy the code.** Deploying before the migration breaks every order page (the order query selects
   `discount_type`, `discount_pct`, `discount_note` and `list_price_pkr`).

On Koko this ran on 18 December 2026: migration 034, four orders marked, then commits f17d924, 6153aa5 and 9904c12.

## Files changed in Koko

| File | What changed |
| --- | --- |
| `db/migrations/034_pricing_discounts.sql` | the columns above |
| `lib/db.js` | order query returns `listTotal`, `discount`, `discountType`, `discountPct`, `discountNote`, each line's `listPrice` and `productPrice`; create and update take the discount fields (validated); lines save `list_price_pkr`; product list returns `listPricePkr` |
| `lib/catalog.js` | `priceList()`, `savePrices()`; product detail and update take `listPricePkr`; Shopify import and sync set the actual price for new outfits and never overwrite one already set |
| `lib/router.js` | `GET /catalogue/prices` (`products:read`), `POST /catalogue/prices` (`catalog:write`, audited) |
| `lib/shopify.js` | order query adds `discountCodes` and `originalUnitPriceSet`; each line takes its actual price; the order is marked a website sale |
| `lib/finance/posting.js` | `revenueLines` posts the sale at actual price and the discount to 4800 |
| `lib/finance/sales.js` | `discountPaisa()` (damaged / sample pieces left out) and the discount label, passed to `revenueLines` |
| `src/pages/catalogue/PriceList.jsx` | the Price list screen (new) |
| `src/pages/OrderForm.jsx` | actual price per line, the Discount box, the summary, the Items hint |
| `src/pages/OrderDetail.jsx` | struck-through actual prices, the discount under the items |
| `src/data/storage.js`, `src/App.jsx`, `src/app/nav.js` | the price list's API calls, route and menu item (Customers & products › Price list) |
| `scripts/backfill-discounts.js` | the one-off for past orders |

## Applying it in ATELIQ

The same design fits; these are the differences to allow for:

| Koko | ATELIQ |
| --- | --- |
| Columns named `*_pkr` | ATELIQ is multi-currency per brand: keep the existing column names, but label everything in the brand's currency (`curSym()`, `formatMoney`) |
| Website channel is `Shopify` | Use the brand's channel marked `isWebsite` (`getBrand().channels`) |
| Studio has one brand | `discount_type` values are generic; consider letting a brand rename them in Brand settings (e.g. "Staff discount") |
| Revenue when Paid | ATELIQ books a sale when **booked**: the same rule applies at booking. A discount changed after booking is review finding FIN2-002 (it rewrites the original month); post a later discount as its own 4800 entry on the day it is given |
| `syncOrder` / `revenueLines` (Koko) | ATELIQ's versions take `receivable` and split advances; add `discount` to `saleParts`, keeping the receivable at what the customer owes (the charged amount) |
| Account 4800 by key `sales_returns` | Same key in ATELIQ |
| Sales tax off | ATELIQ has tax switches: the tax formula above already handles tax-inclusive prices |
| Shopify import in `lib/shopify.js` | Same fields; ATELIQ's import lives in the brand's integrations, so add `discountCodes` and `originalUnitPriceSet` there |

Also worth adding in ATELIQ (not built in Koko yet): a **Discounts** report in Reports › Sales (gross sales,
discounts by kind, net sales, by month and channel), and a permission for who may give a discount.
