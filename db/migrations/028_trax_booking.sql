-- Trax (Sonic API) booking straight from an order (lib/trax.js).
--   trax_booked_at  when the CRM booked the parcel through the API (null for numbers typed in by hand)
--   trax_status     Trax's latest status text, e.g. 'Shipment - Delivered', and when it was read
--   trax_bookings   how many times the order was booked; Trax wants each order_id once, so a rebooking
--                   after a cancel goes out as SO-000231-2
ALTER TABLE orders
  ADD COLUMN trax_booked_at TIMESTAMPTZ,
  ADD COLUMN trax_status    TEXT,
  ADD COLUMN trax_status_at TIMESTAMPTZ,
  ADD COLUMN trax_bookings  INT NOT NULL DEFAULT 0;

-- The airway bill PDF, saved at booking: Trax stops giving it out once the rider has collected the parcel
-- ("Already Received"), and the team reprints it from the order.
ALTER TABLE orders ADD COLUMN trax_label_file_id BIGINT REFERENCES fin_files(id);
