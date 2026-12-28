# Module 1 database

One file, [`module1.sql`](./module1.sql), and three tables. Contract: [`CONTRACT.md`](./CONTRACT.md).
PostgreSQL 15+ / Supabase.

| Table | Holds |
|---|---|
| `users` | Accounts. `is_admin`: `true` = admin, `false` = other user |
| `data_items` | What is reported. The owners and the entered values are inside each row |
| `activity_log` | Sign-ins and every change. Rows are only ever added |

## Setup

### 1. Run the SQL

Supabase > SQL Editor > New query > paste the whole of `module1.sql` > Run. The result row shows
`tables_in_public = 3` and the number of active admins.

- It works on an empty project and on one with the earlier Module 1 tables. Accounts, owners, values, sign-ins and changes are moved first; then the old tables are dropped. The old settings tables are kept as `table.archived` rows in `activity_log`.
- It is one transaction, so it applies completely or not at all. It is safe to run again.
- **The backend must match.** A backend from before this file stops working once it has run, and this backend does not work without it. Run the SQL, then restart the backend straight away.

Then paste the whole of [`module1_rules.sql`](./module1_rules.sql) and run it. The result reads
"Module 1 rules are installed". **Run it again after every later run of `module1.sql`**, which
otherwise puts the earlier, looser rules back.

### 2 — Rotate `ssdf_app` Password & Configure Pooler `DATABASE_URL`
`db/module1.sql` creates `ssdf_app` with placeholder password `'CHANGE_ME'` (never commit real passwords).

Immediately rotate the `ssdf_app` password in the Supabase SQL Editor:

```sql
ALTER ROLE ssdf_app WITH PASSWORD 'CHANGE_ME_STRONG_GENERATED_PASSWORD';
```

Configure `DATABASE_URL` in `backend/.env` to connect as `ssdf_app` through the Supabase Supavisor transaction-mode pooler on **port `6543`**:

```text
DATABASE_URL=postgres://ssdf_app:CHANGE_ME@YOUR_POOLER_HOST:6543/postgres?sslmode=require
```

### 3 — Bootstrap the First Active Apex Admin (`cmd/bootstrap-admin`)
Use the Go bootstrap CLI ([`backend/cmd/bootstrap-admin`](../backend/cmd/bootstrap-admin)) instead of manual SQL inserts. It provisions the Supabase Auth user via the Admin API and invokes `app.bootstrap_first_admin(...)` inside `public.users`.

Set placeholder-substituted environment variables in your shell (never commit real emails or passwords) and run:

```powershell
cd backend
$env:DATABASE_URL = "postgres://ssdf_app:CHANGE_ME@YOUR_POOLER_HOST:6543/postgres?sslmode=require"
$env:SUPABASE_URL = "https://YOUR_PROJECT_REF.supabase.co"
$env:SUPABASE_SERVICE_ROLE_KEY = "CHANGE_ME_SERVICE_ROLE_KEY"
$env:BOOTSTRAP_ADMIN_EMAIL = "admin@example.edu"
$env:BOOTSTRAP_ADMIN_PASSWORD = "CHANGE_ME_STRONG_ADMIN_PASSWORD"
$env:BOOTSTRAP_ADMIN_FULL_NAME = "Initial Administrator"
$env:BOOTSTRAP_ADMIN_USERNAME = "apex.admin"

go run ./cmd/bootstrap-admin
```

Notes:
- `BOOTSTRAP_ADMIN_PASSWORD` must be at least 8 characters; if shorter than 12 characters, `bootstrap-admin` emits a warning—**rotate any seed password shorter than 12 characters immediately after bootstrap** (either via `POST /api/v1/auth/change-password` or `go run ./cmd/bootstrap-admin --reset-password`).
- Re-running `go run ./cmd/bootstrap-admin` is idempotent for the same admin user; pass `--reset-password` to rotate an existing bootstrap admin's password.

---

## Required Supabase Dashboard Settings

Configure the following in the Supabase Dashboard before staging or production use:

1. **Authentication > Providers > Email:**
   - **DISABLE** `"Allow new users to sign up"` (self-registration is permanently disabled; all non-bootstrap users are provisioned by admins via `POST /api/v1/admin/users`).
   - Disable **Magic Link / Email OTP** and **Phone** providers.
2. **Authentication > Hooks:**
   - Enable **Customize Access Token (JWT) Claims Hook** -> **Postgres Function** -> schema **`public`**, function **`custom_access_token_hook`**.
   - Confirm that missing/inactive users (`active = false`) receive `403` from the hook and active users receive `app_metadata.role` (`admin` or `owner`).
3. **Authentication > Attack Protection:**
   - Keep Supabase's default Auth rate limits enabled. Leave its CAPTCHA protection off: the app has no CAPTCHA, so turning it on would block every sign-in.
   - **RESIDUAL RISK (`R1`):** Because `NEXT_PUBLIC_SUPABASE_ANON_KEY` is intentionally public in browser bundles, a caller can invoke Supabase's password grant (`POST /auth/v1/token?grant_type=password`) directly, bypassing the Go API's `LOGIN_MAX_FAILURES` lockout, and the sign-in log. This is mitigated by:
     1. Supabase Auth rate limits at the Supabase edge;
     2. `public.custom_access_token_hook` rejecting missing/inactive users at token minting;
     3. Go server-side `RequirePasswordChanged` middleware enforcing `must_change_password` and `temp_password_expires_at` (`403 password_change_required` / `403 temp_password_expired`) on every API route; and
     4. `anon` having zero grants and `authenticated` restricted to `SELECT` on its own `public.users` row (`id = auth.uid()`).
4. **Password Recovery Policy:**
   - Self-service password reset goes through the Go API and reset links stored as hashes in `public.users.password_resets`, not through Supabase recovery emails.
   - For pending or expired onboarding invites, admins use **Resend Invite** (`POST /api/v1/admin/users/{id}/resend-invite`), which generates a fresh 16-character temporary password and resets `temp_password_expires_at`. For the initial apex admin, operators use `go run ./cmd/bootstrap-admin --reset-password`.

---

## Tests

```powershell
powershell -ExecutionPolicy Bypass -File db\tests\run_tests.ps1
```

Uses two throwaway databases on a local PostgreSQL and drops them afterwards: one new project, and
one upgraded from the earlier tables with data in them. The file is pasted as a single query, twice,
by a role that is not a superuser, as in the Supabase SQL Editor. `tests/legacy/` holds the earlier
migrations, only so that the upgrade can be tested. Do not run them on a real project.
