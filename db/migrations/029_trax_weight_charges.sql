-- Trax's own figures kept on the order (lib/traxBooking.js details/refreshAll), so they're on record and
-- not only shown while the page is open:
--   trax_booked_weight   the weight the studio entered at booking (kg)
--   trax_weight          the weight Trax charged after weighing at pickup ("Weight Corrections" email)
--   trax_charges         Trax's charges for the parcel: weight, fuel, FAF, cash handling, GST, total
--   trax_payment_status  Trax's COD payout status, e.g. 'Payment - Processed'
--   trax_synced_at       when these were last read from Trax
ALTER TABLE orders
  ADD COLUMN trax_booked_weight  NUMERIC(8,2),
  ADD COLUMN trax_weight         NUMERIC(8,2),
  ADD COLUMN trax_charges        JSONB,
  ADD COLUMN trax_payment_status TEXT,
  ADD COLUMN trax_synced_at      TIMESTAMPTZ;

-- Parcels already booked from the CRM: the booked weight is in the booking's audit record
UPDATE orders o SET trax_booked_weight = a.weight
FROM (SELECT DISTINCT ON (entity_id) entity_id, (changes->>'weight')::numeric AS weight
      FROM audit_log WHERE action = 'order.trax_book' AND changes ? 'weight' ORDER BY entity_id, at DESC) a
WHERE a.entity_id = o.id::text AND o.trax_booked_at IS NOT NULL;
