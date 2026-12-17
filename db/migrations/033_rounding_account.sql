-- 033: rounding off as its own account. A courier payout rounded to the rupee (Trax pays whole rupees) leaves a
-- few paisa between the invoice rows and the money received; they go here, not to courier charges.
INSERT INTO fin_accounts (code, name, type, system_key, is_control, is_tax, is_active, fs_line, is_current, cash_flow_class, description) VALUES
('6995', 'Rounding off', 'expense', 'rounding', false, false, true, 'Other expenses', NULL, 'operating',
   'Paisa left when a payout or a bill is rounded to the rupee (a debit when we receive less, a credit when more)')
ON CONFLICT (code) DO NOTHING;
