# AcadIQ Auth & Identity Core — Database Guide

Canonical contract: [`db/CONTRACT.md`](./CONTRACT.md)  
Auth & provisioning contract: [`docs/auth-provisioning/CONTRACT.md`](../docs/auth-provisioning/CONTRACT.md)  
Module 01 overview contract: [`docs/module1-overview/CONTRACT.md`](../docs/module1-overview/CONTRACT.md)  
Target migrations:
1. [`db/0001_module1_supabase.sql`](./0001_module1_supabase.sql) (Auth & Identity Core — 3 tables, 2 enums)
2. [`db/0002_module1_overview.sql`](./0002_module1_overview.sql) (Module 01 Overview, Submissions & Control State — 7 tables, 4 enums, 3 views)
3. [`db/0003_module1_access.sql`](./0003_module1_access.sql) (role rules, session cut-off, password reset; needs only 0001)
4. [`db/0004_module1_ownership.sql`](./0004_module1_ownership.sql) (item owners and deputies; needs 0002 and 0003)

Contract for 0003 and 0004: [`docs/module1-identity/CONTRACT.md`](../docs/module1-identity/CONTRACT.md). See section 7 below.  
PostgreSQL target: **PostgreSQL 15+ / Supabase Cloud**

---

## 1. Architecture Overview (Single-University Auth & Security Core)

This migration establishes the single-university **3-table, 2-enum** Auth & Security core in `public`. Module 1 domain tables (such as accreditation frameworks, dashboard items, and institutional submissions) are omitted here and will be added in future migrations.

### Schema Layout (3 Tables, 2 Enums)
- **`public` (3 tables, 2 enums, 1 auth hook):**
  - **Tables (3):** `users`, `login_events`, `audit_log`.
    - `public.users` stores admin-provisioned single-university accounts 1:1 with `auth.users(id)`, including `must_change_password`, `temp_password_expires_at`, `invite_status` (`pending` | `sent` | `failed` | `accepted`), `invite_seq`, and `last_login_at`.
    - `public.login_events` records append-only authentication outcomes (`success`, `failure`, `locked`, `disabled`) for lockout and audit checks.
    - `public.audit_log` records append-only user lifecycle and security mutations with an unspoofable server timestamp.
  - **Enums (2):** `app_role` (`admin`, `owner`, `reviewer`, `viewer`, `guest`), `login_result` (`success`, `failure`, `locked`, `disabled`).
  - **Auth Hook:** `public.custom_access_token_hook(event jsonb)` (`SECURITY INVOKER`, `EXECUTE` granted exclusively to `supabase_auth_admin`).
- **`app` schema helpers & triggers (`SET search_path = public, pg_temp`, except `app.current_user_id` with `public, auth, pg_temp`):**
  - **Context helpers:** `app.current_user_id()`, `app.current_is_admin()`.
  - **Login, gate & bootstrap helpers (`SECURITY DEFINER`, `EXECUTE` only `ssdf_app`):** `app.resolve_login_email(text)`, `app.lookup_login_account(text)`, `app.count_recent_login_failures(text, interval)`, `app.count_recent_login_failures_ip(inet, interval)`, `app.record_login_event(uuid, text, inet, public.login_result)`, `app.touch_last_login(uuid)`, `app.get_gate_state(uuid)`, `app.bootstrap_first_admin(uuid, text, text, text)`.
  - **Trigger functions:** `app.guard_last_active_admin()`, `app.audit_user_changes()`, `app.enforce_audit_log_timestamp()`, `app.set_updated_at()`.
- **`auth`**: Supabase-managed Auth schema (`auth.users`, `auth.uid()`, `auth.jwt()`). Stubbed only in isolated local PostgreSQL verification runs.

### Key Invariants & Triggers
- **Idempotent, upgrade-safe SQL-Editor DDL**: Zero `psql` meta-commands (`\c`, `\i`, `\dt`, etc.); safe to paste directly into the Supabase SQL Editor. Top-of-script `v_do_reset` is `false`. Setting it to `true` drops every account and all old/legacy tables, functions, and enums before recreating the 3-table, 2-enum contract.
- **Last-Active-Admin Guard (`trg_users_guard_last_admin`)**: `BEFORE UPDATE OR DELETE ON public.users` runs `app.guard_last_active_admin()` under `pg_advisory_xact_lock` + `FOR UPDATE` row locking and raises `SQLSTATE 'P0409'` (mapped to HTTP `409 conflict`) if removing, demoting, or deactivating the last active `'admin'`.
- **Immutable Audit Trail**:
  - `trg_users_audit_changes` (`AFTER INSERT OR UPDATE OR DELETE ON public.users`) automatically emits `user.created`, `user.updated`, `user.role_changed`, `user.active_changed`, and `user.deleted` into `public.audit_log`.
  - `trg_audit_log_enforce_timestamp` (`BEFORE INSERT ON public.audit_log`) unconditionally sets `NEW.at := now()`.
  - `trg_users_set_updated_at` maintains `public.users.updated_at`.
- **Bootstrap Helper (`app.bootstrap_first_admin`)**: Provisions the initial active admin (`role = 'admin'`, `must_change_password = false`, `invite_status = 'accepted'`). Idempotent for the same `p_user` UUID; raises `SQLSTATE 'P0409'` if a different active admin already exists.

---

## 2. Role Boundaries & Least Privilege

| Role | Attributes | Allowed Access | Explicitly Forbidden |
| :--- | :--- | :--- | :--- |
| **`ssdf_app`** | `LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS` | Go backend runtime role. `SELECT, INSERT` and column-level `UPDATE` (`full_name, username, role, active, must_change_password, temp_password_expires_at, invite_status, invite_seq, last_login_at, updated_at`) on `public.users`; `SELECT, INSERT` (append-only) on `public.login_events`, `public.audit_log`; `EXECUTE` on the 10 granted `app.*` functions. | **Never** owns tables/schemas/functions. Cannot bypass RLS (`NOBYPASSRLS`). **No `DELETE` on `public.users`**; cannot mutate `users.id`, `users.email`, or `users.created_at`. Cannot `UPDATE`/`DELETE` `audit_log` or `login_events`, cannot insert `users` unless `app.current_is_admin()` is true, cannot read `auth.users` or call `public.custom_access_token_hook(jsonb)`. |
| **`authenticated`** | Supabase built-in | `SELECT` on own row only in `public.users` (`users_authenticated_select`: `id = (select auth.uid())`). | Zero access to `login_events`, `audit_log`, schema `app`, or `public.custom_access_token_hook`. |
| **`anon`** | Supabase built-in | **Zero** table, sequence, or function grants. | All `public.*` tables, `app.*` functions, and `custom_access_token_hook`. |
| **`supabase_auth_admin`** | Supabase built-in | `SELECT` on `public.users` (`users_supabase_auth_admin_select`) and `EXECUTE` on `public.custom_access_token_hook(jsonb)`. | Business writes or unrelated tables. |
| **`service_role`** | Supabase built-in | Supabase admin bypass role only. | **Never** used by Go API runtime SQL queries or browser clients. |

### Per-Request Actor Context (Go Backend)
The Go API connects as `ssdf_app` via the Supavisor transaction-mode pooler (port `6543`, `pgx` simple protocol) and sets transaction-local actor context at the start of authenticated transactions:

```sql
SELECT set_config('app.user_id', $1, true);
```

---

## 3. Deployment, Password Rotation & Initial Admin Bootstrap

### Step 1 — Run the Migration in Supabase SQL Editor
1. Open your Supabase project dashboard -> **SQL Editor**.
2. Paste the entire contents of [`db/0001_module1_supabase.sql`](./0001_module1_supabase.sql).
3. Click **Run** and confirm it completes with zero errors.
   *(Re-running is safe while `v_do_reset` is `false`, its default. `true` deletes all accounts and data. After re-running 0001, run 0003 again.)*

### Step 2 — Rotate `ssdf_app` Password & Configure Pooler `DATABASE_URL`
`db/0001_module1_supabase.sql` initializes `ssdf_app` with placeholder password `'CHANGE_ME'` (never commit real passwords).

Immediately rotate the `ssdf_app` password in the Supabase SQL Editor:

```sql
ALTER ROLE ssdf_app WITH PASSWORD 'CHANGE_ME_STRONG_GENERATED_PASSWORD';
```

Configure `DATABASE_URL` in `backend/.env` to connect as `ssdf_app` through the Supabase Supavisor transaction-mode pooler on **port `6543`**:

```text
DATABASE_URL=postgres://ssdf_app:CHANGE_ME@YOUR_POOLER_HOST:6543/postgres?sslmode=require
```

### Step 3 — Bootstrap the First Active Apex Admin (`cmd/bootstrap-admin`)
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

## 4. Required Supabase Dashboard Settings

Configure the following in the Supabase Dashboard before staging or production use:

1. **Authentication > Providers > Email:**
   - **DISABLE** `"Allow new users to sign up"` (self-registration is permanently disabled; all non-bootstrap users are provisioned by admins via `POST /api/v1/admin/users`).
   - Disable **Magic Link / Email OTP** and **Phone** providers.
2. **Authentication > Hooks:**
   - Enable **Customize Access Token (JWT) Claims Hook** -> **Postgres Function** -> schema **`public`**, function **`custom_access_token_hook`**.
   - Confirm that missing/inactive users (`active = false`) receive `403` from the hook and active users receive `app_metadata.role`.
3. **Authentication > Attack Protection:**
   - Enable **CAPTCHA protection (Cloudflare Turnstile)** if available on your plan, and keep Supabase's default Auth rate limits enabled.
   - **RESIDUAL RISK (`R1`):** Because `NEXT_PUBLIC_SUPABASE_ANON_KEY` is intentionally public in browser bundles, a caller can invoke Supabase's password grant (`POST /auth/v1/token?grant_type=password`) directly, bypassing the Go API's Turnstile check, `LOGIN_MAX_FAILURES` lockout, and `login_events` recording. This is mitigated by:
     1. Supabase Auth rate limits and Turnstile CAPTCHA at the Supabase edge;
     2. `public.custom_access_token_hook` rejecting missing/inactive users at token minting;
     3. Go server-side `RequirePasswordChanged` middleware enforcing `must_change_password` and `temp_password_expires_at` (`403 password_change_required` / `403 temp_password_expired`) on every API route; and
     4. `anon` having zero grants and `authenticated` restricted to `SELECT` on its own `public.users` row (`id = auth.uid()`).
4. **Password Recovery Policy:**
   - Self-service password reset goes through the Go API and `public.password_reset_tokens` (0003), not through Supabase recovery emails.
   - For pending or expired onboarding invites, admins use **Resend Invite** (`POST /api/v1/admin/users/{id}/resend-invite`), which generates a fresh 16-character temporary password and resets `temp_password_expires_at`. For the initial apex admin, operators use `go run ./cmd/bootstrap-admin --reset-password`.

---

## 5. Automated Database Contract & RLS Tests

Run the local PostgreSQL contract test suite ([`db/tests/run_tests.ps1`](./tests/run_tests.ps1)), which uses three throwaway databases and drops them afterwards. The first applies everything from scratch (0001 with the reset on, 0002 with sample data on, then each file again). The second imitates the live project: only 0001 plus data, then 0003, 0002 and 0004, all run by a role that is not a superuser, with a check that no existing row changed. The third is the same live state with `module1_run_in_supabase.sql` sent as one query, the way the SQL Editor does it. `06_module1_concurrency.sql` uses the `dblink` extension for two real sessions:

```powershell
powershell -ExecutionPolicy Bypass -File db\tests\run_tests.ps1
```

(Uses `PGUSER` default `postgres`, `PGHOST` default `localhost`, `PGPORT` default `5432`, and requires `psql` on `PATH` or at `C:\Program Files\PostgreSQL\18\bin\psql.exe`.)

---

## 6. Module 01 Overview, Submissions & Control State (`db/0002_module1_overview.sql`)

Applied **after** `db/0001_module1_supabase.sql` (`docs/module1-overview/CONTRACT.md` §2). Additive, idempotent, and zero `psql` meta-commands.

### Schema Layout (7 Tables, 4 Enums, 3 Views)
- **Enums (`public` — 4):** `submission_status` (`draft`, `submitted`, `verified`, `needs_review`, `rejected`), `observation_severity` (`critical`, `warning`, `info`), `observation_status` (`open`, `acknowledged`, `resolved`), `framework_status` (`on_track`, `watch`, `at_risk`).
- **Tables (`public` — 7, all RLS-enabled):**
  - `institution_settings` (singleton `id = 1`, defaults to `AcadIQ University`, `auto_derive_kpis = true`).
  - `frameworks` (6 canonical frameworks: `NAAC`, `NIRF`, `ESG`, `AQAR`, `IQAC`, `GOVERNANCE`).
  - `submissions` (metric submissions with `REFERENCES public.users(id)`, composite/partial indexes, and 4-eyes `trg_submissions_guard_self_verification`).
  - `executive_observations` (executive brief findings with `open` / `acknowledged` / `resolved` lifecycle).
  - `platform_modules` (`01..15` AcadIQ modules).
  - `validation_gates` (`Level 1..5` blocking/advisory quality gates).
  - `control_state_extensions` (singleton `id = 1` persisting `connectors`, `domain_owners`, `kpis_override`, `framework_overrides`).
- **Empirical SQL Views (`public`, `security_invoker = true` — 3):**
  - `v_framework_readiness` — per-framework counts, `open_gaps_count`, `score_pct`, and derived `status` (`on_track` / `watch` / `at_risk`).
  - `v_data_confidence_mix` — always returns the 4 ordered segments (`verified`, `submitted`, `needs_review`, `draft`) with safe `0.0%` handling when `submissions` is empty.
  - `v_overview_kpis` — single-row live KPI summary (`overall_readiness_pct`, `verified_submissions`, `total_submissions`, `pending_review_count`, `open_observations_count`, `critical_observations_count`, `active_frameworks_count`).

### Key Invariants & Least Privilege
- **4-Eyes Self-Verification Guard (`app.guard_submission_self_verification`):** Only active `admin` or `reviewer` users can update a submission to `status = 'verified'` (`SQLSTATE '42501'` otherwise). A `reviewer` cannot verify their own submission (`SQLSTATE 'P0403'`); an `admin` may verify any submission.
- **RLS & Role Isolation:** `PUBLIC`, `anon`, and `authenticated` have zero grants on the 7 new tables and 3 views. `ssdf_app` policies use `(SELECT app.current_is_active_user())`, `(SELECT app.current_user_role())`, and `(SELECT app.current_is_admin())` for InitPlan caching.
- **Starter Sample Data:** Seeded inside a guarded `DO $$ ... END $$;` block (off by default, `v_seed_sample_data boolean := false;`). If `public.users` has no active users yet (fresh DB before `bootstrap-admin`), starter `submissions` are skipped gracefully without error.

### Applying `db/0002_module1_overview.sql` in Supabase SQL Editor
1. Ensure [`db/0001_module1_supabase.sql`](./0001_module1_supabase.sql) has already been applied.
2. Open your Supabase project dashboard -> **SQL Editor** -> **New query**.
3. Paste the entire contents of [`db/0002_module1_overview.sql`](./0002_module1_overview.sql).
   - *(Optional, demo only)* To add starter `submissions` and `executive_observations` sample rows, change `v_seed_sample_data` to `true` in Section 7 before running.
4. Click **Run** and confirm it completes with zero errors.
5. Re-running the script is safe and idempotent (`IF NOT EXISTS`, `ON CONFLICT DO NOTHING`); if you have not yet run `bootstrap-admin`, run it afterwards and optionally run `0002` again (or submit records via `/dashboard`) to populate submissions.

---

## 7. Access and Ownership (`0003`, `0004`)

### Applying them to the live project (only 0001 applied so far)
Paste the whole of [`db/module1_run_in_supabase.sql`](./module1_run_in_supabase.sql) into one SQL Editor query and run it. It is 0002, 0003 and 0004 as a single transaction, so it applies completely or not at all, and it is safe to run again. The result row shows the number of active admins. The file is generated: after changing 0002, 0003 or 0004, run `db/build_supabase_file.ps1` (the tests fail if it is out of date).

To apply the files separately instead, use one file per query, in this order: `0003`, `0002`, `0004` (or `0002`, `0003`, `0004`). Each of 0003 and 0004 is one transaction and safe to run again. They delete no data. Apply 0003 before deploying the backend that uses it.

Running an older file again:
- **0001** puts back its own audit function, indexes and column grants, so run 0003 again right after it.
- **0002** changes nothing about 0004: the item guard on `submissions` is a restrictive policy.
- **0001 with `v_do_reset := true`** deletes the tables of every file, so run 0002, 0003 and 0004 again after it.

### What to know
- Only `admin` and `owner` can be assigned. `trg_users_guard_admin_fields` enforces this for `ssdf_app`; SECURITY DEFINER functions and the SQL Editor are not affected.
- `password_reset_tokens` holds SHA-256 hashes and can be reached only through `app.create_password_reset`, `app.claim_password_reset` and `app.complete_password_reset`.
- Assignments are written only by `app.assign_item_owners`, `app.end_item_ownership` and `app.handover_ownership`. An exclusion constraint makes two owners (or two deputies) of one item on one day impossible.
- `app.assert_can_edit_item(framework, element)` raises the exact refusal (`ownership_expired` with the date, or `forbidden`) for code that writes `submissions` directly.
- "Today" is the date in India (`app.today()`); an end date is inclusive.
