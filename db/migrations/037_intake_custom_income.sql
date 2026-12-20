-- 037: Inbox kind "custom stitching income (no order)": money for walk-in custom stitching / tailoring that has no order
-- in the CRM. Approving books Dr bank (or studio cash), Cr 4300 Custom tailoring and alteration income.

ALTER TABLE fin_intake_items DROP CONSTRAINT IF EXISTS fin_intake_items_kind_check;
ALTER TABLE fin_intake_items ADD CONSTRAINT fin_intake_items_kind_check
  CHECK (kind IN ('owner_funding', 'director_payment', 'staff_payment', 'expense', 'customer_receipt', 'custom_income', 'reseller_payment', 'other'));
