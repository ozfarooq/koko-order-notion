-- 034: actual prices and discounts.
--   products.list_price_pkr    the outfit's actual price (Catalogue › Price list), kept apart from the website price,
--                              which drops during a sale (Shopify's compare-at price is the actual one then)
--   order_items.list_price_pkr the actual price of that line when it was ordered; unit_price_pkr stays what the
--                              customer is charged for it (a website sale price, or the actual price in the studio)
--   orders.discount_*          what kind of discount the order carries (friends and family, a website sale, other),
--                              the % when it was given as one, and a note. The amount is never stored: it is the
--                              actual total less the order total, so it can't disagree with the money.
ALTER TABLE products ADD COLUMN list_price_pkr NUMERIC(12,2) CHECK (list_price_pkr >= 0);
UPDATE products SET list_price_pkr = CASE WHEN compare_at_pkr > price_pkr THEN compare_at_pkr ELSE price_pkr END;

ALTER TABLE order_items ADD COLUMN list_price_pkr NUMERIC(12,2) CHECK (list_price_pkr >= 0);

ALTER TABLE orders
  ADD COLUMN discount_type TEXT CHECK (discount_type IN ('friends_family', 'website_sale', 'other')),
  ADD COLUMN discount_pct  NUMERIC(5,2) CHECK (discount_pct > 0 AND discount_pct <= 100),
  ADD COLUMN discount_note TEXT;
