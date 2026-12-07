-- Trax payouts read from the Sonic API (lib/traxManage.js), for the Trax › Payments screen.
-- One row per Trax payment ID (Sonic /invoice, type 2). Found automatically from the parcels the CRM knows
-- (Sonic /payments), or added by payment ID for older payouts. Trax's own figures, kept as read:
--   collection   cash Trax collected on the Delivered parcels in this payout
--   charges, gst Trax's charges and GST on them
--   net          Trax's total_invoice_amount: collection less charges, GST, WHT and COD SST
--   wht, sst     the 2% income tax (s6A) and 2% COD sales tax Trax withholds
--   ibft         Trax's bank transfer fee (PKR 100 a payout; not in the API, on its invoice)
--   payable      what reached the bank: net less IBFT (the Sonic "Total Payable")
--   bank, status the bank paid into and Sonic's status (Paid, Processed), from the Sonic Excel export
--   shipments    one entry per parcel: tracking, payment type (Arrival, Delivered, Return…), COD amount,
--                weight, charges, GST
-- Nothing here posts to the accounts: the settlement import (lib/finance/trax.js) still does that.
CREATE TABLE trax_payouts (
  payment_id     BIGINT PRIMARY KEY,
  paid_at        TIMESTAMPTZ,
  billing_method TEXT,
  collection     NUMERIC(14,2) NOT NULL DEFAULT 0,
  charges        NUMERIC(14,2) NOT NULL DEFAULT 0,
  gst            NUMERIC(14,2) NOT NULL DEFAULT 0,
  net            NUMERIC(14,2) NOT NULL DEFAULT 0,
  wht            NUMERIC(14,2) NOT NULL DEFAULT 0,
  sst            NUMERIC(14,2) NOT NULL DEFAULT 0,
  ibft           NUMERIC(14,2) NOT NULL DEFAULT 100,
  payable        NUMERIC(14,2) NOT NULL DEFAULT 0,
  bank           TEXT,
  status         TEXT,
  shipments      JSONB NOT NULL DEFAULT '[]',
  fetched_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  added_by       INTEGER REFERENCES users(id)
);
CREATE INDEX trax_payouts_paid_idx ON trax_payouts (paid_at DESC);
