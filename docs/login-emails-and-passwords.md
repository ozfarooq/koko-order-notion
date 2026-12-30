# Login emails and passwords

Functional spec for ATELIQ. Built in Koko CRM on 2026-12-31 (migration 042, `lib/mail.js`); Koko's version is the
reference, not code to copy. Goes with [roles-and-access.mdx](roles-and-access.mdx).

## 1. What changes

| Before | After |
|---|---|
| The owner types a password for each new login and passes it on | The app makes a temporary password and emails it with the username |
| Email optional | Email required on every login, and unique among logins that aren't deleted |
| A forgotten password: ask the owner to type a new one | "Forgot password?" on the sign-in page emails a one-time link |
| A new login keeps the owner's password until it changes it | The first sign-in with the temporary password must choose its own before anything else opens |

## 2. Flows

### Adding a login

1. Owner: Users › Add user. Fields: full name, username, phone, **email (required)**, role (and the reseller,
   for a reseller login). There is no password field. The button reads "Add and email".
2. The app creates the login with a **temporary password**: 12 letters and digits in three groups (`Kx7m-Qp4r-Zt9w`),
   without look-alike characters (0/O, 1/l/I). It works for **72 hours**.
3. The app emails it (section 4, "Your login is ready"): username, temporary password, a Sign in button.
4. The owner sees "Temporary password emailed to name@…". If email isn't set up or the send fails, the owner instead
   sees the username and temporary password **once**, with a Copy button and the reason, to pass on themselves.
   Adding a login never depends on email working.
5. In the users list the login shows **Invited** (amber) until its first sign-in is complete.

### First sign-in

1. The person signs in with the username and temporary password.
2. Instead of the app, the sign-in card shows **Choose your password**: new password, type it again, with the
   password rules under it. The temporary password is carried over from the sign-in form; after a page reload it is
   asked for again. A Sign out link leads back.
3. Until the password is chosen, the server refuses every API call except "who am I" and "change my password"
   (403 "Choose your own password first"). Typing a URL can't get around it.
4. After saving: the temporary password stops working, other sessions end, and the person lands on their home page
   (the first area their role can open).
5. After 72 hours an unused temporary password is refused at sign-in: "This temporary password has expired. Ask the
   owner to email you a new one."

### Forgot password

1. Sign-in page › **Forgot password?** › username or email › "Email me a link".
2. The page always answers the same way: "If that login has an email address, a link is on its way. It works once,
   for an hour." It never says whether the login exists.
3. The email (section 4, "Reset your password") has a button to `APP_URL/reset-password?token=…`.
4. That page: new password, type it again, Save password. Then "Password changed: sign in with your new password",
   and every session of that login is ended (signed out on every device).
5. The link works **once**, for **60 minutes**. Using it also cancels any older links. An expired or used link
   shows "This link has expired or was already used" with a "Send a new link" button.
6. A reset also clears a lock from wrong passwords and any pending temporary password.

### Owner sends a new temporary password

Users › edit a login › **Email a new temporary password** (confirm first). For a lost or expired invite, or a person
who can't use their email link. The current password stops working at once, the person is signed out everywhere,
and the next sign-in must choose a new password. Same email and same fallback as adding a login. Not offered on the
owner's own login (they use Change password under their name).

The owner can no longer type a password for someone else: the person always chooses their own.

## 3. Rules

| Rule | Value |
|---|---|
| Temporary password lifetime | 72 hours |
| Reset link lifetime | 60 minutes, single use |
| Reset emails per login | 3 per hour; more requests get the same answer but no email |
| Reset requests per network address | 10 per 15 minutes, then "Too many reset requests, wait 15 minutes" |
| Password rules (chosen passwords) | At least 10 characters, not a common password, not containing the username |
| Email | Required, valid format, unique (case-insensitive) among logins that aren't deleted |
| Existing logins without an email | Keep working; the users list says "No email: add one" and saving them asks for it |
| Deleted logins | Their email is cleared, so it can be used again |

Security points to keep:

- Only a **hash** of each reset token is stored. A database leak can't be used to reset a password.
- Links are built from the configured **APP_URL**, never from the request's Host header (stops "reset link
  poisoning", where a forged host sends the victim a link to the attacker's site).
- Forgot password reveals nothing about which usernames or emails exist.
- Temporary passwords are never stored in plain text and never written to the audit log.
- Audit actions: `user.create`, `user.temp_password`, `auth.reset_sent`, `auth.password_reset`,
  `auth.password_change`.

## 4. Emails

Plain branded layout: brand name at the top, a title, short paragraphs, one button, and a footer line "If you
weren't expecting this, you can ignore it". Every email has a plain-text version too.

**Your login is ready** (subject: "Your {brand} login")
> Hello {name}, a login has been made for you on the {brand} CRM. Username: **{username}**. Temporary password:
> **{temp}**. The temporary password works for 72 hours. When you sign in you'll choose your own password.
> [Sign in]

**Reset your password** (subject: "Reset your {brand} password")
> Hello {name}, someone asked to reset the password for your {brand} CRM login. The link works once, for 60
> minutes. If you didn't ask for this, ignore this email: your password stays the same. [Choose a new password]

## 5. Sending email

Koko uses **Resend** (resend.com) through its HTTP API: no mail library, one `fetch`.

| Setting | Koko | ATELIQ |
|---|---|---|
| API key | `RESEND_API_KEY` (Vercel env) | One ATELIQ key on the platform |
| From | `Koko Atelier <no-reply@kokoatelier.com>` (domain verified in Resend; `MAIL_FROM` overrides) | Default `{Brand} via ATELIQ <no-reply@getateliq.com>`; a brand can verify its own domain later (premium) |
| Links | `APP_URL`, default `https://crm.kokoatelier.com` | The brand's app address, e.g. `https://brand.getateliq.com` |
| Brand name and colour in emails | Fixed (Koko, wine #7B2D45) | From the brand's settings (name, logo, accent colour) |
| Reply-to | none (no-reply) | The brand's contact email, so replies reach the brand, not ATELIQ |

Verify the sending domain in Resend (SPF and DKIM records in DNS) before going live, or mail lands in spam.

## 6. Data

```sql
ALTER TABLE users
  ADD COLUMN must_change_password      BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN temp_password_expires_at  TIMESTAMPTZ;
CREATE UNIQUE INDEX users_email_key ON users (lower(email)) WHERE email IS NOT NULL AND deleted_at IS NULL;

CREATE TABLE password_resets (
  id          BIGSERIAL PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash  TEXT NOT NULL UNIQUE,      -- SHA-256 of the token in the link
  expires_at  TIMESTAMPTZ NOT NULL,
  used_at     TIMESTAMPTZ,
  ip          TEXT,                      -- for the per-network limit
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

In ATELIQ with shared databases, add `tenant_id` to `password_resets`, and make the email index unique per tenant
(one person may work for two brands).

## 7. API

| Method | Path | Who | Does |
|---|---|---|---|
| POST | `/auth/forgot` | anyone | Body `identifier` (username or email). Always `{ ok: true }` |
| POST | `/auth/reset` | anyone with a link | Body `token`, `password`. Sets it, ends sessions, uses up the link |
| POST | `/auth/password` | signed in | Body `currentPassword`, `newPassword`; clears the temporary-password state |
| POST | `/users` | owner | Creates the login and emails the temporary password. Response: the user plus `invite: { emailed: true, to }` or `invite: { emailed: false, tempPassword, reason }` |
| POST | `/users/:id/temp-password` | owner | New temporary password, same response |
| GET | `/auth/me` | signed in | Includes `mustChangePassword` |

While `mustChangePassword` is true, every other route answers 403.

## 8. Screens

- **Sign-in card** has five states: Sign in (with "Forgot password?" under the password), Forgot password, Check
  your email, Choose your password (first sign-in), and Choose a new password (from the link), followed by
  Password changed. Same page and layout; `/reset-password` opens on "Choose a new password".
- **Users › Add user**: no password field; email required with "A temporary password is emailed here"; the button
  reads "Add and email". When email didn't go, the window turns into the sign-in details panel with Copy and Done.
- **Users › Edit**: a box "Waiting for their first sign-in" (if invited) or "Forgotten password? …" with
  "Email a new temporary password".
- **Users list**: status Active / Invited / Disabled; "No email: add one" under logins without an email.

## 9. Tests to keep

- Email required, invalid format refused, duplicate refused (any letter case).
- New login: temporary password shown when email isn't configured; emailed when it is.
- Sign-in with the temporary password: every route but "me" and "change password" refused until it's changed.
  Afterwards the temporary password no longer works.
- Expired temporary password refused, with the expiry message.
- Forgot password: same answer for an unknown login; works by username or email; weak password refused; sessions
  end; the link works once; the new password signs in.
- Owner's new temporary password: sessions end, must change at next sign-in; not offered for the owner's own login.
