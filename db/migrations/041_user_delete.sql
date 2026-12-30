-- 041: deleting a login (Users › Edit › Delete). The row stays so history keeps saying who made each order, payment,
-- stock move and journal (about 45 columns point at users, posted journals can't change); it is marked deleted, can't
-- sign in, its username is freed for reuse, and it leaves the Users list.

ALTER TABLE users ADD COLUMN deleted_at TIMESTAMPTZ;
