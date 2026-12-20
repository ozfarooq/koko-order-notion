-- 036: Inbox, round 3.
--   Paid for a director: Koko pays someone for a director's own account (Usman's personal stitching paid to the master).
--   It goes to the director's current account (Dr 2410), not Koko's costs, and cancels when he pays Koko back.
--   Studio security gets its own account (6130); the studio's note words for rent, bills, security and fusing.

ALTER TABLE fin_intake_items DROP CONSTRAINT IF EXISTS fin_intake_items_kind_check;
ALTER TABLE fin_intake_items ADD CONSTRAINT fin_intake_items_kind_check
  CHECK (kind IN ('owner_funding', 'director_payment', 'staff_payment', 'expense', 'customer_receipt', 'reseller_payment', 'other'));

INSERT INTO fin_accounts (code, name, type, system_key, is_control, is_tax, is_active, fs_line, is_current, cash_flow_class, description) VALUES
('6130', 'Studio security', 'expense', 'security', false, false, true, 'Administrative expenses', NULL, 'operating',
   'The studio''s security (the guard); on transfer notes as "Maintenance" or "Security"')
ON CONFLICT (code) DO NOTHING;

-- "Rent" = studio rent; "Electricity" / "LESCO" / "Internet" = utilities; "Maintenance" / "Security" = studio security;
-- "Fusing" = part of the fabric cost, like "Fabric"
INSERT INTO fin_intake_labels (label, kind, account_id)
SELECT v.label, 'expense', a.id FROM (VALUES
  ('Rent', 'rent'), ('Electricity', 'utilities'), ('LESCO', 'utilities'), ('Internet', 'utilities'),
  ('Maintenance', 'security'), ('Security', 'security'), ('Fusing', 'cogs_materials')
) AS v(label, key) JOIN fin_accounts a ON a.system_key = v.key
ON CONFLICT DO NOTHING;
