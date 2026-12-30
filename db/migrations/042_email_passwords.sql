-- 042: passwords by email. A new login gets a temporary password by email (no password typed by the owner) and must
-- choose its own at the first sign-in; "Forgot password?" emails a one-time link. Email becomes required on users
-- (enforced in lib/auth.js; existing logins without one are asked for it when next edited) and unique among the
-- logins that aren't deleted, so a reset by email finds exactly one person.

ALTER TABLE users
  ADD COLUMN must_change_password      BOOLEAN NOT NULL DEFAULT false,   -- signed in with a temporary password
  ADD COLUMN temp_password_expires_at  TIMESTAMPTZ;                      -- the temporary password stops working after this

CREATE UNIQUE INDEX users_email_key ON users (lower(email)) WHERE email IS NOT NULL AND deleted_at IS NULL;

-- Only a hash of the link's token is stored, so a database leak can't be used to reset a password
CREATE TABLE password_resets (
  id          BIGSERIAL PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash  TEXT NOT NULL UNIQUE,
  expires_at  TIMESTAMPTZ NOT NULL,
  used_at     TIMESTAMPTZ,
  ip          TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX password_resets_user_idx ON password_resets (user_id, created_at DESC);
