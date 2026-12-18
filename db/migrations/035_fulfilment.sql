-- 035: how an order reaches the customer, and when it did.
--   fulfilment       courier (Trax and the like), pickup (the customer collects from the studio) or hand_delivery
--                    (the studio's own rider or staff). Pickup and hand delivery never ask for a courier.
--   handed_over_on   the day the outfit was collected or hand-delivered (a courier order's delivery date comes from
--   handed_over_by   the courier); who collected it, or who took it.
-- Payment is its own step: an order handed over with money still owed is Payment Pending until it comes in.
ALTER TABLE orders
  ADD COLUMN fulfilment TEXT NOT NULL DEFAULT 'courier' CHECK (fulfilment IN ('courier', 'pickup', 'hand_delivery')),
  ADD COLUMN handed_over_on DATE,
  ADD COLUMN handed_over_by TEXT;

-- Studio and WhatsApp orders that never had a parcel were collected from the studio
UPDATE orders o SET fulfilment = 'pickup'
WHERE o.channel IN ('Studio', 'WhatsApp')
  AND NOT EXISTS (SELECT 1 FROM shipments s WHERE s.order_id = o.id)
  AND coalesce(o.tracking_number, '') = '';
