# AcadIQ Auth & Identity Core — Database Contract (`db/CONTRACT.md`)

**Status:** Canonical 3-Table, 2-Enum Contract (Single-University Auth & Security Core)  
**Target Migration:** `db/0001_module1_supabase.sql` (single combined Supabase SQL Editor script)  
**PostgreSQL Target:** PostgreSQL 15+ / Supabase Cloud  
**Auth & Provisioning Spec:** `docs/auth-provisioning/CONTRACT.md`

All verification tests and documentation **must** match every identifier, column name, type, constraint, SQLSTATE, role, grant, and RLS policy name in this document, `docs/auth-provisioning/CONTRACT.md` §2, and `db/0001_module1_supabase.sql` verbatim.

> **Note:** Module 1 domain tables (such as accreditation frameworks, overview items, and institutional submissions) are omitted from this baseline migration and will be added in future migrations.

---

## 1. Schemas & Conventions

| Schema | Purpose | Owner |
| :--- | :--- | :--- |
| `public` | Core identity & security tables (`3`), enums (`2`), and `public.custom_access_token_hook(jsonb)` | Migration role (`postgres` / `supabase_admin`; **never** `ssdf_app`) |
| `app` | User context helpers, login/gate/bootstrap helpers, and trigger functions | Migration role (**never** `ssdf_app`) |
| `auth` | Supabase Auth schema (`auth.users`, `auth.uid()`, `auth.jwt()`) | Supabase managed (stubbed prior to migration in isolated local PostgreSQL tests) |

**Migration Rules:**
- Zero `psql` meta-commands (`\c`, `\i`, `\dt`, `\echo`, etc.) — must run cleanly in a single paste in the Supabase SQL Editor.
- Top-of-script destructive reset block guarded by `v_do_reset boolean := true;` drops old/legacy `public` tables (`tenants`, `profiles`, `users`, `role_permissions`, `element_owners`, `guest_grants`, `login_events`, `audit_log`, `frameworks`, `submissions`, `dashboard_items`, `module1_control_states`, `tenant_cycle_settings`, `framework_readiness`, `overview_kpis`, `executive_observations`, `data_confidence_metrics`, `module_rollouts`, `validation_gates`, `data_connectors`, `domain_owners`) dynamically via `format('DROP TABLE IF EXISTS public.%I CASCADE', v_tbl)`, drops all functions in `app` dynamically via `pg_proc`, drops `public.custom_access_token_hook(jsonb)`, and drops old `public` enums (`app_role`, `tenant_tier`, `tenant_status`, `ownership_kind`, `login_result`, `permission_action`, `permission_resource`, `observation_severity`, `module_rollout_status`, `connector_status`, `validation_gate_mode`). Never touches schema `auth`.
- Everything outside the reset block is idempotent & upgrade-safe (`CREATE SCHEMA IF NOT EXISTS`, `CREATE TABLE IF NOT EXISTS`, `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`, `CREATE INDEX IF NOT EXISTS`, `CREATE OR REPLACE FUNCTION`, `DROP TRIGGER IF EXISTS ...; CREATE TRIGGER ...`, `DROP POLICY IF EXISTS ...; CREATE POLICY ...`).
- Never install extension `btree_gist`. Never embed real secrets; `ssdf_app` password placeholder is `CHANGE_ME`.

---

## 2. Enums (2 in `public`)

| Enum Name | Exact Values (in order) |
| :--- | :--- |
| `public.app_role` | `'admin'`, `'owner'`, `'reviewer'`, `'viewer'`, `'guest'` |
| `public.login_result` | `'success'`, `'failure'`, `'locked'`, `'disabled'` |

---

## 3. Tables, Constraints, and Indexes (3 Tables in `public`)

### 3.1 `public.users`

Single-university admin-provisioned user accounts 1:1 with `auth.users(id)`.

| Column | Type | Nullability & Default | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `uuid` | `NOT NULL` | Matches `auth.users(id)` |
| `full_name` | `text` | `NOT NULL` | Display name (`2..120` trimmed chars) |
| `username` | `text` | `NULL` | Optional handle matching `^[a-z0-9_.-]{3,32}$` |
| `email` | `text` | `NOT NULL` | Case-insensitively unique email |
| `role` | `public.app_role` | `NOT NULL DEFAULT 'viewer'` | Primary role |
| `is_admin` | `boolean` | `GENERATED ALWAYS AS (role = 'admin') STORED` | Derived admin flag |
| `is_apex_admin` | `boolean` | `NOT NULL DEFAULT false` | True for at most one active `'admin'` |
| `active` | `boolean` | `NOT NULL DEFAULT true` | Account active flag |
| `must_change_password` | `boolean` | `NOT NULL DEFAULT true` | Onboarding password-change gate flag |
| `temp_password_expires_at` | `timestamptz` | `NULL` | Temporary password expiration timestamp |
| `invite_status` | `text` | `NOT NULL DEFAULT 'pending'` | `'pending'`, `'sent'`, `'failed'`, `'accepted'` |
| `invite_seq` | `integer` | `NOT NULL DEFAULT 0` | Monotonic invite/resend sequence counter |
| `password_changed_at` | `timestamptz` | `NULL` | Timestamp of last user password change |
| `last_login_at` | `timestamptz` | `NULL` | Timestamp of last successful login |
| `created_by` | `uuid` | `NULL` | FK -> `public.users(id) ON DELETE SET NULL` |
| `created_at` | `timestamptz` | `NOT NULL DEFAULT now()` | Creation timestamp |
| `updated_at` | `timestamptz` | `NOT NULL DEFAULT now()` | Maintained by `trg_users_set_updated_at` |

- **Constraints:**
  - `CONSTRAINT users_pkey PRIMARY KEY (id)`
  - `CONSTRAINT users_id_auth_users_fk FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE`
  - `CONSTRAINT users_created_by_fk FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL`
  - `CONSTRAINT users_full_name_len_chk CHECK (length(btrim(full_name)) BETWEEN 2 AND 120)`
  - `CONSTRAINT users_username_format_chk CHECK (username IS NULL OR username ~ '^[a-z0-9_.-]{3,32}$')`
  - `CONSTRAINT users_email_nonempty_chk CHECK (length(btrim(email)) > 0)`
  - `CONSTRAINT users_apex_admin_role_chk CHECK (NOT is_apex_admin OR role = 'admin')`
  - `CONSTRAINT users_invite_status_chk CHECK (invite_status IN ('pending', 'sent', 'failed', 'accepted'))`
- **Indexes:**
  - `users_lower_email_uniq` — `CREATE UNIQUE INDEX IF NOT EXISTS users_lower_email_uniq ON public.users (lower(email));`
  - `users_lower_username_uniq` — `CREATE UNIQUE INDEX IF NOT EXISTS users_lower_username_uniq ON public.users (lower(username)) WHERE username IS NOT NULL;`
  - `users_single_apex_admin_uniq` — `CREATE UNIQUE INDEX IF NOT EXISTS users_single_apex_admin_uniq ON public.users ((true)) WHERE is_apex_admin = true AND active = true;`
  - `users_role_active_idx` ON `public.users (role, active)`
  - `users_created_at_idx` ON `public.users (created_at DESC)`

---

### 3.2 `public.login_events`

Append-only for `ssdf_app` (`SELECT`, `INSERT` only). `user_id` is nullable for unknown-account login attempts.

| Column | Type | Nullability & Default | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `bigint` | `GENERATED ALWAYS AS IDENTITY` | Primary key |
| `user_id` | `uuid` | `NULL` | Nullable FK to `public.users(id) ON DELETE SET NULL` |
| `email` | `text` | `NOT NULL` | Attempted email or identifier |
| `at` | `timestamptz` | `NOT NULL DEFAULT now()` | Event timestamp |
| `ip` | `inet` | `NULL` | Client IP address |
| `result` | `public.login_result` | `NOT NULL` | Outcome enum |

- **Constraints:**
  - `CONSTRAINT login_events_pkey PRIMARY KEY (id)`
  - `CONSTRAINT login_events_user_id_fk FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE SET NULL`
  - `CONSTRAINT login_events_email_nonempty_chk CHECK (length(btrim(email)) > 0)`
- **Indexes:**
  - `login_events_email_at_idx` ON `public.login_events (lower(email), at DESC)`
  - `login_events_ip_at_idx` ON `public.login_events (ip, at DESC)`
  - `login_events_at_idx` ON `public.login_events (at DESC)`

---

### 3.3 `public.audit_log`

Append-only for `ssdf_app` (`SELECT`, `INSERT` only; no `UPDATE` or `DELETE` grants or policies).

| Column | Type | Nullability & Default | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `bigint` | `GENERATED ALWAYS AS IDENTITY` | Primary key |
| `actor_id` | `uuid` | `NULL` | Acting user (`app.current_user_id()`, nullable for bootstrap/system) |
| `action` | `text` | `NOT NULL` | Dotted action name (e.g. `'user.created'`, `'user.password_changed'`) |
| `target_type` | `text` | `NOT NULL` | Target resource type (e.g. `'user'`) |
| `target_id` | `text` | `NOT NULL` | Target record ID / code |
| `detail` | `jsonb` | `NOT NULL DEFAULT '{}'::jsonb` | Structured change payload (`old`, `new`, context) |
| `at` | `timestamptz` | `NOT NULL DEFAULT now()` | Event timestamp (unconditionally set by `trg_audit_log_enforce_timestamp`) |

- **Constraints:**
  - `CONSTRAINT audit_log_pkey PRIMARY KEY (id)`
  - `CONSTRAINT audit_log_action_nonempty_chk CHECK (length(btrim(action)) > 0)`
  - `CONSTRAINT audit_log_target_type_nonempty_chk CHECK (length(btrim(target_type)) > 0)`
  - `CONSTRAINT audit_log_target_id_nonempty_chk CHECK (length(btrim(target_id)) > 0)`
  - `CONSTRAINT audit_log_detail_object_chk CHECK (jsonb_typeof(detail) = 'object')`
- **Indexes:**
  - `audit_log_at_idx` ON `public.audit_log (at DESC)`
  - `audit_log_actor_idx` ON `public.audit_log (actor_id, at DESC)`
  - `audit_log_target_idx` ON `public.audit_log (target_type, target_id)`

---

## 4. Functions, Triggers & Custom Error Codes

### Summary Table

| Function Signature | Volatility | Security | `SET search_path` |
| :--- | :--- | :--- | :--- |
| `app.current_user_id() RETURNS uuid` | `STABLE` | `SECURITY INVOKER` | `public, auth, pg_temp` |
| `app.current_is_admin() RETURNS boolean` | `STABLE` | `SECURITY INVOKER` | `public, pg_temp` |
| `app.resolve_login_email(p_identifier text) RETURNS text` | `STABLE` | `SECURITY DEFINER` | `public, pg_temp` |
| `app.lookup_login_account(p_identifier text) RETURNS TABLE (user_id uuid, email text, full_name text, role text, is_admin boolean, active boolean)` | `STABLE` | `SECURITY DEFINER` | `public, pg_temp` |
| `app.count_recent_login_failures(p_email text, p_window interval DEFAULT interval '15 minutes') RETURNS bigint` | `STABLE` | `SECURITY DEFINER` | `public, pg_temp` |
| `app.count_recent_login_failures_ip(p_ip inet, p_window interval DEFAULT interval '15 minutes') RETURNS bigint` | `STABLE` | `SECURITY DEFINER` | `public, pg_temp` |
| `app.record_login_event(p_user uuid, p_email text, p_ip inet, p_result public.login_result) RETURNS void` | `VOLATILE` | `SECURITY DEFINER` | `public, pg_temp` |
| `app.touch_last_login(p_user uuid) RETURNS void` | `VOLATILE` | `SECURITY DEFINER` | `public, pg_temp` |
| `app.get_gate_state(p_user uuid) RETURNS TABLE (user_exists boolean, active boolean, must_change_password boolean, temp_expired boolean)` | `STABLE` | `SECURITY DEFINER` | `public, pg_temp` |
| `app.bootstrap_first_admin(p_user uuid, p_full_name text, p_email text, p_username text DEFAULT NULL) RETURNS void` | `VOLATILE` | `SECURITY DEFINER` | `public, pg_temp` |
| `app.guard_last_active_admin() RETURNS trigger` | `VOLATILE` | `SECURITY DEFINER` | `public, pg_temp` |
| `app.audit_user_changes() RETURNS trigger` | `VOLATILE` | `SECURITY DEFINER` | `public, pg_temp` |
| `app.enforce_audit_log_timestamp() RETURNS trigger` | `VOLATILE` | `SECURITY INVOKER` | `public, pg_temp` |
| `app.set_updated_at() RETURNS trigger` | `VOLATILE` | `SECURITY INVOKER` | `public, pg_temp` |
| `public.custom_access_token_hook(event jsonb) RETURNS jsonb` | `STABLE` | `SECURITY INVOKER` | `public, pg_temp` |

---

### Trigger & Helper Specifications

- **Last-Active-Admin Guard (`app.guard_last_active_admin()`):**
  - Trigger: `trg_users_guard_last_admin` (`BEFORE UPDATE OR DELETE ON public.users FOR EACH ROW`).
  - Concurrency: Acquires `pg_advisory_xact_lock(hashtextextended('public.users.admin_guard', 0))` and locks remaining active admin rows `FOR UPDATE`.
  - Error Raised: If remaining active admin count is `0`, raises `SQLSTATE 'P0409'` (`Cannot remove, demote, or deactivate the last active admin`).
- **User & Audit Log Triggers:**
  - `trg_users_audit_changes` (`AFTER INSERT OR UPDATE OR DELETE ON public.users`): emits `'user.created'`, `'user.updated'`, `'user.role_changed'`, `'user.active_changed'`, `'user.deleted'`.
  - `trg_audit_log_enforce_timestamp` (`BEFORE INSERT ON public.audit_log`): unconditionally sets `NEW.at := now()`.
- **Updated-At Maintenance (`app.set_updated_at()`):**
  - Applied via `trg_users_set_updated_at` (`BEFORE UPDATE ON public.users`).
- **Login, Gate & Bootstrap Helpers (`SECURITY DEFINER`, `EXECUTE` granted only to `ssdf_app`):**
  - `app.resolve_login_email`: resolves email for active users only (`NULL` if missing/inactive).
  - `app.lookup_login_account`: resolves user by email or username regardless of `active` so `POST /api/v1/auth/login` can verify the password with Supabase first before evaluating `active` / `temp_expired` (`0` rows if missing).
  - `app.count_recent_login_failures` / `app.count_recent_login_failures_ip`: count `'failure'` and `'disabled'` events in `p_window` (excluding `'locked'` and `'success'` rows so lockout-rejected attempts do not slide the window or poison victim emails).
  - `app.record_login_event`: appends a row to `public.login_events`.
  - `app.touch_last_login`: sets `last_login_at = now()` on `public.users`.
  - `app.get_gate_state`: always returns 1 row (`user_exists`, `active`, `must_change_password`, `temp_expired`).
  - `app.bootstrap_first_admin`: creates active admin (`is_apex_admin = true`, `must_change_password = false`, `invite_status = 'accepted'`); idempotent if same `p_user` is already active admin; raises `SQLSTATE 'P0409'` if a different active admin already exists.
- **Custom Access Token Hook (`public.custom_access_token_hook(event jsonb)`):**
  - Reads `public.users`; returns `{"error": {"http_code": 403, "message": "Account is not active"}}` on missing/inactive user; writes `claims.app_metadata.role` from DB.

---

## 5. Roles, Privileges & RLS Policies

### 5.1 Database Roles

| Role | Attributes | Notes |
| :--- | :--- | :--- |
| `ssdf_app` | `LOGIN PASSWORD 'CHANGE_ME' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS` | Go backend runtime role. **Never** owns tables/schemas/functions. |
| `authenticated` | Supabase built-in | Browser authenticated JWT role. Read-only on own `public.users` row only. |
| `anon` | Supabase built-in | Anonymous browser role. Zero table/function/sequence access. |
| `supabase_auth_admin` | Supabase built-in | Executes `public.custom_access_token_hook` and reads `public.users`. |
| `service_role` | Supabase built-in | Supabase admin bypass role; **never** used for Go application queries. |

### 5.2 Privilege Boundaries

1. **Default Revocations:** `REVOKE ALL` on schema `app`, all tables/sequences/functions in `public`, and all functions in `app` from `PUBLIC`, `anon`, and `authenticated`.
2. **`ssdf_app`:**
   - `GRANT USAGE ON SCHEMA public, app TO ssdf_app;`
   - `GRANT SELECT, INSERT ON public.users TO ssdf_app;`
   - `GRANT UPDATE (full_name, username, role, active, must_change_password, temp_password_expires_at, invite_status, invite_seq, password_changed_at, last_login_at, updated_at) ON public.users TO ssdf_app;` (NO `DELETE`.)
   - `GRANT SELECT, INSERT ON public.login_events, public.audit_log TO ssdf_app;`
   - `GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ssdf_app;`
   - `GRANT EXECUTE` on `app.current_user_id()`, `app.current_is_admin()`, `app.resolve_login_email(text)`, `app.lookup_login_account(text)`, `app.count_recent_login_failures(text, interval)`, `app.count_recent_login_failures_ip(inet, interval)`, `app.record_login_event(uuid, text, inet, public.login_result)`, `app.touch_last_login(uuid)`, `app.get_gate_state(uuid)`, `app.bootstrap_first_admin(uuid, text, text, text)` to `ssdf_app`.
   - `REVOKE ALL ON FUNCTION public.custom_access_token_hook(jsonb) FROM PUBLIC, anon, authenticated, ssdf_app;`
3. **`authenticated`:** `GRANT USAGE ON SCHEMA public`, `GRANT SELECT ON public.users`.
4. **`anon`:** Zero grants.
5. **`supabase_auth_admin`:** `GRANT USAGE ON SCHEMA public`, `GRANT SELECT ON public.users`, `GRANT EXECUTE ON FUNCTION public.custom_access_token_hook(jsonb)`.

### 5.3 Exact RLS Policy Names

All 3 tables in `public` have `ENABLE ROW LEVEL SECURITY`. Helper calls are wrapped in `(select ...)` for initPlan caching.

| Table | Policy Name | Command | Role | Expression (`USING` / `WITH CHECK`) |
| :--- | :--- | :--- | :--- | :--- |
| `public.users` | `users_ssdf_select` | `SELECT` | `ssdf_app` | `USING (true)` |
| `public.users` | `users_ssdf_insert` | `INSERT` | `ssdf_app` | `WITH CHECK ((select app.current_is_admin()))` |
| `public.users` | `users_ssdf_update` | `UPDATE` | `ssdf_app` | `USING (true) WITH CHECK (true)` |
| `public.users` | `users_authenticated_select` | `SELECT` | `authenticated` | `USING (id = (select auth.uid()))` |
| `public.users` | `users_supabase_auth_admin_select` | `SELECT` | `supabase_auth_admin` | `USING (true)` |
| `public.login_events` | `login_events_ssdf_select` | `SELECT` | `ssdf_app` | `USING (true)` |
| `public.login_events` | `login_events_ssdf_insert` | `INSERT` | `ssdf_app` | `WITH CHECK (true)` |
| `public.audit_log` | `audit_log_ssdf_select` | `SELECT` | `ssdf_app` | `USING (true)` |
| `public.audit_log` | `audit_log_ssdf_insert` | `INSERT` | `ssdf_app` | `WITH CHECK (actor_id IS NULL OR actor_id = (select app.current_user_id()))` |

---

## 6. Local PostgreSQL Test Stub Requirements (Non-Supabase Environments)

Before running `db/0001_module1_supabase.sql` against a plain local PostgreSQL instance:
- Roles: `authenticated`, `anon`, `supabase_auth_admin`, `service_role`
- Schema & Table: `auth` schema and `auth.users (id uuid PRIMARY KEY, email text)`
- Functions: `auth.uid() RETURNS uuid` and `auth.jwt() RETURNS jsonb`
