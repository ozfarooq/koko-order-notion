-- Couriers as their own layer (lib/couriers/*, lib/shipments.js): any courier, not only Trax.
--
-- couriers: the courier companies this business can use, set up in Admin › Couriers. Names, descriptions and
-- settings live here, not in the code; the code only holds a connector for each courier whose API it speaks
-- (lib/couriers/<code>.js). A courier switched on without a connector can still be used by typing its
-- tracking numbers on orders.
--   enabled      offered when booking or typing a tracking number
--   is_default   preselected (one at most)
--   settings     the account's own details, e.g. Trax's pickup address; API keys stay in the server's
--                environment (TRAX_API_KEY…), never here
CREATE TABLE couriers (
  code        TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  description TEXT,
  website     TEXT,
  enabled     BOOLEAN NOT NULL DEFAULT false,
  is_default  BOOLEAN NOT NULL DEFAULT false,
  settings    JSONB NOT NULL DEFAULT '{}',
  sort        INT NOT NULL DEFAULT 0,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by  INTEGER REFERENCES users(id)
);
CREATE UNIQUE INDEX couriers_one_default ON couriers (is_default) WHERE is_default;
INSERT INTO couriers (code, name, description, website, enabled, is_default, settings, sort) VALUES
  ('trax', 'Trax', 'A leading tech-enabled logistics provider in Pakistan specialising in nationwide Cash on Delivery (COD) e-commerce fulfilment, warehousing and express delivery via its Sonic portal.',
    'https://sonic.pk', true, true, '{"pickupAddressId": 468603, "service": "Rush", "instructions": "Call before delivery"}', 1),
  ('tcs', 'TCS', 'One of Pakistan''s largest and longest-running courier networks for domestic express, international shipping and e-commerce.', 'https://www.tcsexpress.com', false, false, '{}', 2),
  ('leopards', 'Leopards Courier Services', 'Nationwide express and economy delivery, Cash on Delivery (COD), packaging and international shipping.', 'https://www.leopardscourier.com', false, false, '{}', 3),
  ('mnp', 'M&P', 'Express logistics provider with hundreds of centres nationwide, handling overnight and same-day delivery, COD, and corporate and retail shipments.', 'https://www.mulphilog.com', false, false, '{}', 4),
  ('postex', 'PostEx', 'Combines fintech and logistics: COD settlements, same-day and 24-hour delivery, and e-commerce shipping.', 'https://postex.pk', false, false, '{}', 5);

-- shipments: one row per parcel booked (or tracking number typed in), whichever courier. The order's live
-- parcel is the one not cancelled; orders.tracking_number stays as a copy of its tracking number, because
-- Shopify sync, reports and the books' settlement import read it.
--   courier         connector code: 'trax', later 'tcs', 'leopards'…
--   courier_ref     the order ID the courier was given (SO-000231, SO-000231-2 on a rebooking)
--   booked_at/by    null when the number was typed in rather than booked from the CRM
--   status/status_at, stage   the courier's latest status text, and its stage in the CRM's terms
--   booked_weight / courier_weight   what the studio entered, and what the courier weighed
--   cod_amount      what the courier collects (0 = prepaid)
--   charges         the courier's charges for the parcel (weight, fuel, GST, total…), payment_status its payout status
--   label_file_id   the airway bill PDF, kept at booking
--   cancelled_at    set when cancelled or replaced; never deleted
CREATE TABLE shipments (
  id              BIGSERIAL PRIMARY KEY,
  order_id        UUID NOT NULL REFERENCES orders(id),
  courier         TEXT NOT NULL REFERENCES couriers(code),
  tracking_number TEXT NOT NULL,
  courier_ref     TEXT,
  booked_at       TIMESTAMPTZ,
  booked_by       INTEGER REFERENCES users(id),
  booked_weight   NUMERIC(8,2),
  cod_amount      NUMERIC(14,2),
  status          TEXT,
  status_at       TIMESTAMPTZ,
  stage           TEXT,
  courier_weight  NUMERIC(8,2),
  charges         JSONB,
  payment_status  TEXT,
  label_file_id   BIGINT REFERENCES fin_files(id),
  synced_at       TIMESTAMPTZ,
  cancelled_at    TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (courier, tracking_number)
);
CREATE UNIQUE INDEX shipments_one_live ON shipments (order_id) WHERE cancelled_at IS NULL;
CREATE INDEX shipments_order_idx ON shipments (order_id);

-- Every parcel the orders carry today is a Trax parcel: copied over with what was kept on the order
-- (who booked it and the COD sent come from the booking's audit record). Orders themselves are not changed;
-- their old trax_* columns stay until a later clean-up.
INSERT INTO shipments (order_id, courier, tracking_number, courier_ref, booked_at, booked_by, booked_weight, cod_amount, status, status_at, stage,
  courier_weight, charges, payment_status, label_file_id, synced_at, created_at)
SELECT o.id, 'trax', o.tracking_number, coalesce(a.changes->>'traxOrderId', o.order_number), o.trax_booked_at, a.user_id, o.trax_booked_weight,
  CASE WHEN a.changes ? 'amount' THEN (a.changes->>'amount')::numeric END, o.trax_status, o.trax_status_at,
  CASE
    WHEN o.trax_status IS NULL THEN 'Not tracked'
    WHEN o.trax_status ~* 'cancel' THEN 'Cancelled'
    WHEN o.trax_status ~* 'return|rto|refus' THEN 'Returned'
    WHEN o.trax_status ~* 'unsuccess|failed|attempt|hold|not deliver|not\s*avail|not\s*respond|reschedul' THEN 'Delivery problem'
    WHEN o.trax_status ~* 'delivered' THEN 'Delivered'
    WHEN o.trax_status ~* 'booked' THEN 'Awaiting pickup'
    ELSE 'In transit' END,
  o.trax_weight, o.trax_charges, o.trax_payment_status, o.trax_label_file_id, o.trax_synced_at, coalesce(o.trax_booked_at, o.updated_at, now())
FROM orders o
LEFT JOIN LATERAL (SELECT user_id, changes FROM audit_log WHERE action = 'order.trax_book' AND entity_id = o.id::text AND changes->>'trackingNumber' = o.tracking_number ORDER BY at DESC LIMIT 1) a ON true
WHERE coalesce(o.tracking_number, '') <> '';

-- Payouts for any courier (migration 030's Trax payouts, unchanged, now marked as Trax's)
ALTER TABLE trax_payouts RENAME TO courier_payouts;
ALTER TABLE courier_payouts ADD COLUMN courier TEXT NOT NULL DEFAULT 'trax' REFERENCES couriers(code);
ALTER TABLE courier_payouts DROP CONSTRAINT trax_payouts_pkey;
ALTER TABLE courier_payouts ADD PRIMARY KEY (courier, payment_id);
ALTER INDEX trax_payouts_paid_idx RENAME TO courier_payouts_paid_idx;
