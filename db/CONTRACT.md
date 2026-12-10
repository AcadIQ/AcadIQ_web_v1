# Module 1 Identity, Tenancy & Access Control — Database Contract (`db/CONTRACT.md`)

**Status:** Phase B Canonical Contract (Frozen for Phase C Builders)  
**Target Migration:** `db/migrations/0001_module1_identity.sql` (assembled from `db/parts/10_tables.sql`, `db/parts/20_security.sql`, `db/parts/30_seed.sql`)  
**PostgreSQL Target:** PostgreSQL 15+ / Supabase Cloud (Standard, Dedicated, Private tiers)

All Phase C artifacts (`10_tables.sql`, `20_security.sql`, `30_seed.sql`, `db/tests/*.sql`, `db/README.md`) **must** match every identifier, column name, type, constraint, SQLSTATE, role, grant, and RLS policy name in this document verbatim.

---

## 1. Schemas & Conventions

| Schema | Purpose | Owner |
| :--- | :--- | :--- |
| `public` | Business/identity tables (`7`), enums (`7`), and `public.custom_access_token_hook(jsonb)` | Migration role (`postgres` / `supabase_admin`; **never** `ssdf_app`) |
| `app` | Tenant/user context helpers, ownership helper, and trigger functions | Migration role (**never** `ssdf_app`) |
| `auth` | Supabase Auth schema (`auth.users`, `auth.uid()`, `auth.jwt()`) | Supabase managed (stubbed prior to migration in vanilla Postgres tests) |

**Migration Rules:**
- Zero `psql` meta-commands (`\c`, `\i`, `\dt`, `\echo`, etc.) — must run cleanly in a single paste in the Supabase SQL Editor.
- Idempotent DDL throughout (`CREATE SCHEMA IF NOT EXISTS`, `CREATE TABLE IF NOT EXISTS`, `CREATE INDEX IF NOT EXISTS`, `CREATE OR REPLACE FUNCTION`, `DROP TRIGGER IF EXISTS ...; CREATE TRIGGER ...`, `DROP POLICY IF EXISTS ...; CREATE POLICY ...`, `DO $$ ... EXCEPTION WHEN duplicate_object THEN NULL; END $$;`).
- Never embed real secrets; `ssdf_app` password placeholder is `CHANGE_ME`.

---

## 2. Enums (in `public`)

| Enum Name | Exact Values (in order) |
| :--- | :--- |
| `public.app_role` | `'admin'`, `'owner'`, `'reviewer'`, `'viewer'`, `'guest'` |
| `public.tenant_tier` | `'standard'`, `'dedicated'`, `'private'` |
| `public.tenant_status` | `'provisioning'`, `'active'`, `'suspended'`, `'closed'` |
| `public.ownership_kind` | `'owner'`, `'deputy'` |
| `public.login_result` | `'success'`, `'failure'`, `'locked'`, `'disabled'` |
| `public.permission_action` | `'read'`, `'write'`, `'verify'`, `'publish'`, `'manage'` |
| `public.permission_resource` | `'element'`, `'record'`, `'import'`, `'finding'`, `'snapshot'`, `'report'`, `'user'`, `'ownership'`, `'audit'` |

---

## 3. Tables, Constraints, and Indexes

### 3.1 `public.tenants`

Control-plane table; holds no institutional data.

| Column | Type | Nullability & Default | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `uuid` | `NOT NULL DEFAULT gen_random_uuid()` | Primary key |
| `name` | `text` | `NOT NULL` | Display name |
| `slug` | `text` | `NOT NULL` | Unique lowercase slug matching `^[a-z0-9-]{2,40}$` |
| `tier` | `public.tenant_tier` | `NOT NULL DEFAULT 'standard'` | Deployment tier |
| `status` | `public.tenant_status` | `NOT NULL DEFAULT 'provisioning'` | Lifecycle status |
| `created_at` | `timestamptz` | `NOT NULL DEFAULT now()` | Creation timestamp |

- **Constraints:**
  - `CONSTRAINT tenants_pkey PRIMARY KEY (id)`
  - `CONSTRAINT tenants_slug_uniq UNIQUE (slug)`
  - `CONSTRAINT tenants_slug_format_chk CHECK (slug ~ '^[a-z0-9-]{2,40}$')`
  - `CONSTRAINT tenants_name_nonempty_chk CHECK (length(btrim(name)) > 0)`
- **Indexes:**
  - `tenants_status_idx` ON `public.tenants (status)`

---

### 3.2 `public.profiles`

| Column | Type | Nullability & Default | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `uuid` | `NOT NULL` | Matches `auth.users(id)` |
| `tenant_id` | `uuid` | `NOT NULL` | FK to `public.tenants(id)` |
| `full_name` | `text` | `NOT NULL` | Display name |
| `email` | `text` | `NOT NULL` | Tenant-unique email |
| `role` | `public.app_role` | `NOT NULL` | Primary tenant role |
| `active` | `boolean` | `NOT NULL DEFAULT true` | Account active flag |
| `created_at` | `timestamptz` | `NOT NULL DEFAULT now()` | Creation timestamp |
| `updated_at` | `timestamptz` | `NOT NULL DEFAULT now()` | Maintained by `trg_profiles_set_updated_at` |

- **Constraints:**
  - `CONSTRAINT profiles_pkey PRIMARY KEY (id)`
  - `CONSTRAINT profiles_id_auth_users_fk FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE`
  - `CONSTRAINT profiles_tenant_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE`
  - `CONSTRAINT profiles_tenant_id_id_uniq UNIQUE (tenant_id, id)`
  - `CONSTRAINT profiles_tenant_id_email_uniq UNIQUE (tenant_id, email)`
  - `CONSTRAINT profiles_email_nonempty_chk CHECK (length(btrim(email)) > 0)`
  - `CONSTRAINT profiles_full_name_nonempty_chk CHECK (length(btrim(full_name)) > 0)`
- **Indexes (tenant-leading):**
  - `profiles_tenant_id_lower_email_uniq` — `CREATE UNIQUE INDEX IF NOT EXISTS profiles_tenant_id_lower_email_uniq ON public.profiles (tenant_id, lower(email));`
  - `profiles_tenant_role_active_idx` ON `public.profiles (tenant_id, role, active)`

---

### 3.3 `public.role_permissions`

Global, non-tenant-scoped RBAC capability matrix. Read-only to `ssdf_app`; no access to `authenticated` or `anon`.

| Column | Type | Nullability & Default | Notes |
| :--- | :--- | :--- | :--- |
| `role` | `public.app_role` | `NOT NULL` | Role |
| `action` | `public.permission_action` | `NOT NULL` | Action |
| `resource` | `public.permission_resource` | `NOT NULL` | Target resource |

- **Constraints:**
  - `CONSTRAINT role_permissions_pkey PRIMARY KEY (role, action, resource)`

---

### 3.4 `public.element_owners`

| Column | Type | Nullability & Default | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `uuid` | `NOT NULL DEFAULT gen_random_uuid()` | Primary key |
| `tenant_id` | `uuid` | `NOT NULL` | FK to `public.tenants(id)` |
| `element_code` | `text` | `NOT NULL` | Element code (no FK yet; Module 2) |
| `user_id` | `uuid` | `NOT NULL` | Assigned user profile |
| `kind` | `public.ownership_kind` | `NOT NULL` | `'owner'` or `'deputy'` |
| `valid_from` | `date` | `NOT NULL DEFAULT ((now() AT TIME ZONE 'UTC')::date)` | Inclusive UTC start date |
| `valid_to` | `date` | `NULL` | Inclusive end date (`NULL` = open-ended) |
| `created_by` | `uuid` | `NULL` | Optional creator user ID |
| `created_at` | `timestamptz` | `NOT NULL DEFAULT now()` | Creation timestamp |

- **Constraints:**
  - `CONSTRAINT element_owners_pkey PRIMARY KEY (id)`
  - `CONSTRAINT element_owners_tenant_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE`
  - `CONSTRAINT element_owners_tenant_user_fk FOREIGN KEY (tenant_id, user_id) REFERENCES public.profiles(tenant_id, id) ON DELETE CASCADE`
  - `CONSTRAINT element_owners_created_by_fk FOREIGN KEY (tenant_id, created_by) REFERENCES public.profiles(tenant_id, id) ON DELETE SET NULL (created_by)` *(if Postgres <15 compatibility needed, use `REFERENCES public.profiles(tenant_id, id)` or check `ON DELETE SET NULL` behavior; to avoid multi-column `SET NULL` subtleties on `tenant_id`, use `FOREIGN KEY (tenant_id, created_by) REFERENCES public.profiles(tenant_id, id)` with `MATCH SIMPLE` — wait: `ON DELETE SET NULL (created_by)` is PostgreSQL 15+, which is valid, OR omit `created_by` FK cascade and enforce same-tenant via `FOREIGN KEY (tenant_id, created_by) REFERENCES public.profiles(tenant_id, id) ON DELETE NO ACTION` or `SET NULL (created_by)`. Use `ON DELETE SET NULL (created_by)` for PostgreSQL 15+!)*
  - `CONSTRAINT element_owners_element_code_nonempty_chk CHECK (length(btrim(element_code)) > 0)`
  - `CONSTRAINT element_owners_valid_dates_chk CHECK (valid_to IS NULL OR valid_to >= valid_from)`
  - `CONSTRAINT element_owners_primary_owner_no_overlap EXCLUDE USING gist (tenant_id WITH =, element_code WITH =, daterange(valid_from, COALESCE(valid_to, 'infinity'::date), '[]') WITH &&) WHERE (kind = 'owner')` *(requires `btree_gist` extension)*
- **Indexes (tenant-leading):**
  - `element_owners_primary_owner_uniq` — `CREATE UNIQUE INDEX IF NOT EXISTS element_owners_primary_owner_uniq ON public.element_owners (tenant_id, element_code) WHERE kind = 'owner' AND valid_to IS NULL;`
  - `element_owners_tenant_element_idx` ON `public.element_owners (tenant_id, element_code, kind, valid_from, valid_to)`
  - `element_owners_tenant_user_idx` ON `public.element_owners (tenant_id, user_id, element_code)`

---

### 3.5 `public.guest_grants`

| Column | Type | Nullability & Default | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `uuid` | `NOT NULL DEFAULT gen_random_uuid()` | Primary key |
| `tenant_id` | `uuid` | `NOT NULL` | FK to `public.tenants(id)` |
| `user_id` | `uuid` | `NOT NULL` | Guest profile ID |
| `snapshot_id` | `uuid` | `NOT NULL` | Snapshot UUID (no FK yet; Module 8) |
| `expires_at` | `timestamptz` | `NOT NULL` | Expiration timestamp |
| `created_by` | `uuid` | `NULL` | Optional granter user ID |
| `created_at` | `timestamptz` | `NOT NULL DEFAULT now()` | Creation timestamp |

- **Constraints:**
  - `CONSTRAINT guest_grants_pkey PRIMARY KEY (id)`
  - `CONSTRAINT guest_grants_tenant_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE`
  - `CONSTRAINT guest_grants_tenant_user_fk FOREIGN KEY (tenant_id, user_id) REFERENCES public.profiles(tenant_id, id) ON DELETE CASCADE`
  - `CONSTRAINT guest_grants_created_by_fk FOREIGN KEY (tenant_id, created_by) REFERENCES public.profiles(tenant_id, id) ON DELETE SET NULL (created_by)`
- **Indexes (tenant-leading):**
  - `guest_grants_tenant_user_snapshot_idx` ON `public.guest_grants (tenant_id, user_id, snapshot_id, expires_at)`
  - `guest_grants_tenant_snapshot_idx` ON `public.guest_grants (tenant_id, snapshot_id)`

---

### 3.6 `public.login_events`

Append-only for `ssdf_app` (`SELECT`, `INSERT` only). `tenant_id` is nullable for unknown-account login attempts; `ssdf_app` INSERT allows `tenant_id IS NULL OR tenant_id = (select app.current_tenant_id())`, while `SELECT` requires `tenant_id = (select app.current_tenant_id())`.

| Column | Type | Nullability & Default | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `bigint` | `GENERATED ALWAYS AS IDENTITY` | Primary key |
| `tenant_id` | `uuid` | `NULL` | Nullable FK to `public.tenants(id) ON DELETE SET NULL` |
| `user_id` | `uuid` | `NULL` | Nullable matched user ID |
| `email` | `text` | `NOT NULL` | Attempted email address |
| `at` | `timestamptz` | `NOT NULL DEFAULT now()` | Event timestamp |
| `ip` | `inet` | `NULL` | Client IP address |
| `result` | `public.login_result` | `NOT NULL` | Outcome enum |

- **Constraints:**
  - `CONSTRAINT login_events_pkey PRIMARY KEY (id)`
  - `CONSTRAINT login_events_tenant_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE SET NULL`
  - `CONSTRAINT login_events_tenant_user_fk FOREIGN KEY (tenant_id, user_id) REFERENCES public.profiles(tenant_id, id) ON DELETE SET NULL (user_id)`
  - `CONSTRAINT login_events_email_nonempty_chk CHECK (length(btrim(email)) > 0)`
- **Indexes:**
  - `login_events_email_at_idx` ON `public.login_events (lower(email), at DESC)`
  - `login_events_tenant_at_idx` ON `public.login_events (tenant_id, at DESC)`

---

### 3.7 `public.audit_log`

Append-only for `ssdf_app` (`SELECT`, `INSERT` only; no `UPDATE` or `DELETE` grants or policies).

| Column | Type | Nullability & Default | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `bigint` | `GENERATED ALWAYS AS IDENTITY` | Primary key |
| `tenant_id` | `uuid` | `NOT NULL` | FK to `public.tenants(id)` |
| `actor_id` | `uuid` | `NULL` | Acting user (`app.current_user_id()`, nullable for bootstrap/system) |
| `action` | `text` | `NOT NULL` | Dotted action name (e.g. `'profile.created'`) |
| `target_type` | `text` | `NOT NULL` | Target resource type (e.g. `'profile'`) |
| `target_id` | `text` | `NOT NULL` | Target record ID / code |
| `detail` | `jsonb` | `NOT NULL DEFAULT '{}'::jsonb` | Structured change payload (`old`, `new`, context) |
| `at` | `timestamptz` | `NOT NULL DEFAULT now()` | Event timestamp |

- **Constraints:**
  - `CONSTRAINT audit_log_pkey PRIMARY KEY (id)`
  - `CONSTRAINT audit_log_tenant_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE`
  - `CONSTRAINT audit_log_action_nonempty_chk CHECK (length(btrim(action)) > 0)`
  - `CONSTRAINT audit_log_target_type_nonempty_chk CHECK (length(btrim(target_type)) > 0)`
  - `CONSTRAINT audit_log_target_id_nonempty_chk CHECK (length(btrim(target_id)) > 0)`
  - `CONSTRAINT audit_log_detail_object_chk CHECK (jsonb_typeof(detail) = 'object')`
- **Indexes (tenant-leading):**
  - `audit_log_tenant_at_idx` ON `public.audit_log (tenant_id, at DESC)`
  - `audit_log_tenant_actor_idx` ON `public.audit_log (tenant_id, actor_id, at DESC)`
  - `audit_log_tenant_target_idx` ON `public.audit_log (tenant_id, target_type, target_id)`

---

## 4. Functions, Triggers & Custom Error Codes (Rules 1–6)

### Summary Table

| Rule | Function Signature | Volatility | Security | `SET search_path` | Owner File |
| :--- | :--- | :--- | :--- | :--- | :--- |
| Rule 1 | `app.guard_last_active_admin() RETURNS trigger` | `VOLATILE` | `SECURITY DEFINER` | `public, pg_temp` | `10_tables.sql` |
| Rule 2 | `app.audit_profile_changes() RETURNS trigger` | `VOLATILE` | `SECURITY DEFINER` | `public, app, pg_temp` | `10_tables.sql` |
| Rule 3 | `app.set_updated_at() RETURNS trigger` | `VOLATILE` | `SECURITY INVOKER` | `public, pg_temp` | `10_tables.sql` |
| Rule 4 | `app.current_tenant_id() RETURNS uuid` | `STABLE` | `SECURITY INVOKER` | `public, auth, pg_temp` | `20_security.sql` |
| Rule 4 | `app.current_user_id() RETURNS uuid` | `STABLE` | `SECURITY INVOKER` | `public, auth, pg_temp` | `20_security.sql` |
| Rule 5 | `app.is_owner_of(p_element_code text) RETURNS boolean` | `STABLE` | `SECURITY INVOKER` | `public, app, pg_temp` | `20_security.sql` |
| Rule 6 | `public.custom_access_token_hook(event jsonb) RETURNS jsonb` | `STABLE` | `SECURITY INVOKER` | `public, pg_temp` | `20_security.sql` |
| Helper | `app.enforce_audit_log_timestamp() RETURNS trigger` | `VOLATILE` | `SECURITY INVOKER` | `public, pg_temp` | `10_tables.sql` |
| Helper | `app.count_recent_login_failures(p_email text, p_window interval) RETURNS bigint` | `STABLE` | `SECURITY DEFINER` | `public, pg_temp` | `20_security.sql` |

---

### Rule 1 — Last-Active-Admin Guard (`app.guard_last_active_admin()`)
- **Trigger:** `trg_profiles_guard_last_admin` (`BEFORE UPDATE OR DELETE ON public.profiles FOR EACH ROW`)
- **Trigger Condition:** Evaluates whenever `OLD.role = 'admin' AND OLD.active = true`, AND:
  - `TG_OP = 'DELETE'` (unless parent `public.tenants` row no longer exists due to cascading tenant deletion), OR
  - `TG_OP = 'UPDATE'` AND (`NEW.role <> 'admin'` OR `NEW.active = false` OR `NEW.tenant_id <> OLD.tenant_id`).
- **Concurrency:** Acquires `PERFORM pg_advisory_xact_lock(hashtextextended(OLD.tenant_id::text, 0));` AND locks remaining active admin rows (`SELECT 1 FROM public.profiles p WHERE p.tenant_id = OLD.tenant_id AND p.role = 'admin' AND p.active = true AND p.id <> OLD.id ORDER BY p.id FOR UPDATE`) so concurrent `REPEATABLE READ` demotions raise `40001` instead of bypassing the check.
- **Note (`auth.users` deletion):** Deleting a user from `auth.users` cascades to `public.profiles` and is intentionally blocked with `P0409` if that user is the sole active admin of an active tenant (promote another admin first).
- **Error Raised:** If remaining count is `0`:
  - **Custom `SQLSTATE`:** `'P0409'` (mapped to HTTP `409 Conflict` in Go API)
  - **Message:** `'Cannot remove, demote, deactivate, or move the last active admin of tenant %'`

### Rule 2 — Profile Audit Trigger (`app.audit_profile_changes()`)
- **Trigger:** `trg_profiles_audit_changes` (`AFTER INSERT OR UPDATE OR DELETE ON public.profiles FOR EACH ROW`)
- **Behavior:** Inserts into `public.audit_log (tenant_id, actor_id, action, target_type, target_id, detail)`:
  - `actor_id := app.current_user_id()`
  - `target_type := 'profile'`
  - `target_id := COALESCE(NEW.id, OLD.id)::text`
  - On `INSERT`: emits `action = 'profile.created'`, `detail = jsonb_build_object('new', to_jsonb(NEW))`.
  - On `UPDATE`:
    - If `NEW.tenant_id IS DISTINCT FROM OLD.tenant_id`: emits `'profile.tenant_moved_out'` in `OLD.tenant_id` and `'profile.tenant_moved_in'` in `NEW.tenant_id`.
    - If `NEW.role IS DISTINCT FROM OLD.role`: emits `action = 'profile.role_changed'`, `detail = jsonb_build_object('old', to_jsonb(OLD), 'new', to_jsonb(NEW))`.
    - If `NEW.active IS DISTINCT FROM OLD.active`: emits `action = 'profile.active_changed'`, `detail = jsonb_build_object('old', to_jsonb(OLD), 'new', to_jsonb(NEW))`.
    - If neither `role`, `active`, nor `tenant_id` changed (and `NEW IS DISTINCT FROM OLD`): emits `action = 'profile.updated'`, `detail = jsonb_build_object('old', to_jsonb(OLD), 'new', to_jsonb(NEW))`.
  - On `DELETE`: if parent `public.tenants` row still exists, emits `action = 'profile.deleted'` in `OLD.tenant_id` with `detail = jsonb_build_object('old', to_jsonb(OLD))`.
- **Audit Log Timestamp Guard (`app.enforce_audit_log_timestamp()`):** `BEFORE INSERT ON public.audit_log` sets `NEW.at := now()` when `pg_trigger_depth() <= 1` (top-level inserts) so `ssdf_app` cannot backdate `at`.

### Rule 3 — Updated-At Maintenance (`app.set_updated_at()`)
- **Trigger:** `trg_profiles_set_updated_at` (`BEFORE UPDATE ON public.profiles FOR EACH ROW`)
- **Behavior:** Sets `NEW.updated_at := now(); RETURN NEW;`.

### Rule 4 — Tenant & User Context Helpers
- **`app.current_tenant_id() RETURNS uuid`:**
  1. Reads `nullif(btrim(current_setting('app.tenant_id', true)), '')`. Casts to `uuid`; on `invalid_text_representation` (`22P02`), returns `NULL` safely.
  2. Falls back to `nullif(btrim(auth.jwt() -> 'app_metadata' ->> 'tenant_id'), '')`. Casts to `uuid`; on `invalid_text_representation` (`22P02`) or missing JWT, returns `NULL` safely.
- **`app.current_user_id() RETURNS uuid`:**
  1. Reads `nullif(btrim(current_setting('app.user_id', true)), '')`. Casts to `uuid`; on `invalid_text_representation` (`22P02`), returns `NULL` safely.
  2. Falls back to `auth.uid()`; catches exceptions and returns `NULL` safely.

### Rule 5 — Element Ownership Helper (`app.is_owner_of(p_element_code text)`)
- Returns `true` iff an `element_owners` row joined with an active `public.profiles` row (`p.tenant_id = eo.tenant_id AND p.id = eo.user_id AND p.active = true`) exists where:
  - `eo.tenant_id = (SELECT app.current_tenant_id())`
  - `eo.user_id = (SELECT app.current_user_id())`
  - `eo.element_code = p_element_code`
  - `eo.kind IN ('owner', 'deputy')`
  - `(now() AT TIME ZONE 'UTC')::date >= eo.valid_from`
  - `(eo.valid_to IS NULL OR (now() AT TIME ZONE 'UTC')::date <= eo.valid_to)`
- Returns `false` otherwise (including when `p_element_code`, tenant, or user is `NULL`, or user is inactive).

### Rule 6 — Custom Access Token Hook (`public.custom_access_token_hook(event jsonb)`)
- **Input:** `event jsonb` containing `user_id` (text UUID) and `claims` (jsonb).
- **Behavior:**
  1. Safely parses `event ->> 'user_id'` to `uuid` (invalid/blank returns 403 error).
  2. Queries `public.profiles p JOIN public.tenants t ON t.id = p.tenant_id` for `p.id = v_user_id`.
  3. If row is missing OR `p.active IS NOT TRUE`:
     ```json
     {"error": {"http_code": 403, "message": "Account is not active"}}
     ```
  4. If `t.status <> 'active'`:
     ```json
     {"error": {"http_code": 403, "message": "Tenant is not active"}}
     ```
  5. If active user and active tenant: merges `tenant_id` (text) and `role` (text) into `event.claims.app_metadata` and returns the updated `event` jsonb.
- **Security Model:** `SECURITY INVOKER` + `SET search_path = public, pg_temp`, backed by explicit `GRANT SELECT ON public.profiles, public.tenants TO supabase_auth_admin` and RLS policies `profiles_supabase_auth_admin_select` and `tenants_supabase_auth_admin_select`. `GRANT EXECUTE` exclusively to `supabase_auth_admin` (revoked from `PUBLIC`, `anon`, `authenticated`, `ssdf_app`).

---

## 5. Roles, Privileges & RLS Policies

### 5.1 Database Roles
| Role | Attributes | Notes |
| :--- | :--- | :--- |
| `ssdf_app` | `LOGIN PASSWORD 'CHANGE_ME' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS` | Go backend runtime role. **Never** owns tables/schemas/functions. |
| `authenticated` | Supabase built-in | Browser authenticated JWT role. Read-only on own `profiles` row only. |
| `anon` | Supabase built-in | Anonymous browser role. Zero table/function/sequence access. |
| `supabase_auth_admin` | Supabase built-in | Executes `custom_access_token_hook` and reads `public.profiles`. |
| `service_role` | Supabase built-in | Supabase admin bypass role; **never** used for Go application queries. |

### 5.2 Privilege Boundaries
1. **Default Revocations:** `REVOKE ALL` on schema `app`, all tables/sequences/functions in `public`, and all functions in `app` from `PUBLIC`, `anon`, and `authenticated` (plus `REVOKE CREATE ON SCHEMA public FROM PUBLIC` and `ALTER DEFAULT PRIVILEGES` revocations).
2. **`ssdf_app`:**
   - `GRANT USAGE ON SCHEMA public, app TO ssdf_app;`
   - `GRANT SELECT ON public.tenants TO ssdf_app;`
   - `GRANT SELECT, INSERT, UPDATE, DELETE ON public.profiles, public.element_owners, public.guest_grants TO ssdf_app;`
   - `GRANT SELECT ON public.role_permissions TO ssdf_app;`
   - `GRANT SELECT, INSERT ON public.login_events, public.audit_log TO ssdf_app;`
   - `GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ssdf_app;`
   - `GRANT EXECUTE ON FUNCTION app.current_tenant_id(), app.current_user_id(), app.is_owner_of(text), app.count_recent_login_failures(text, interval) TO ssdf_app;`
   - `REVOKE EXECUTE ON FUNCTION public.custom_access_token_hook(jsonb) FROM PUBLIC, anon, authenticated, ssdf_app;`
3. **`authenticated`:**
   - `GRANT USAGE ON SCHEMA public TO authenticated;`
   - `GRANT SELECT ON public.profiles TO authenticated;`
4. **`anon`:** Zero grants.
5. **`supabase_auth_admin`:**
   - `GRANT USAGE ON SCHEMA public TO supabase_auth_admin;`
   - `GRANT SELECT ON public.profiles, public.tenants TO supabase_auth_admin;`
   - `GRANT EXECUTE ON FUNCTION public.custom_access_token_hook(jsonb) TO supabase_auth_admin;`

### 5.3 Exact RLS Policy Names

All 7 tables in `public` have `ALTER TABLE public.<table> ENABLE ROW LEVEL SECURITY;`. Every tenant-scoped policy wraps helper calls in `(select ...)` for initPlan caching.

| Table | Policy Name | Command | Role | Expression (`USING` / `WITH CHECK`) |
| :--- | :--- | :--- | :--- | :--- |
| `public.tenants` | `tenants_ssdf_select` | `SELECT` | `ssdf_app` | `USING (id = (select app.current_tenant_id()))` |
| `public.tenants` | `tenants_supabase_auth_admin_select` | `SELECT` | `supabase_auth_admin` | `USING (true)` |
| `public.profiles` | `profiles_ssdf_select` | `SELECT` | `ssdf_app` | `USING (tenant_id = (select app.current_tenant_id()))` |
| `public.profiles` | `profiles_ssdf_insert` | `INSERT` | `ssdf_app` | `WITH CHECK (tenant_id = (select app.current_tenant_id()))` |
| `public.profiles` | `profiles_ssdf_update` | `UPDATE` | `ssdf_app` | `USING (tenant_id = (select app.current_tenant_id())) WITH CHECK (tenant_id = (select app.current_tenant_id()))` |
| `public.profiles` | `profiles_ssdf_delete` | `DELETE` | `ssdf_app` | `USING (tenant_id = (select app.current_tenant_id()))` |
| `public.profiles` | `profiles_authenticated_select` | `SELECT` | `authenticated` | `USING (id = (select auth.uid()))` |
| `public.profiles` | `profiles_supabase_auth_admin_select` | `SELECT` | `supabase_auth_admin` | `USING (true)` |
| `public.role_permissions` | `role_permissions_ssdf_select` | `SELECT` | `ssdf_app` | `USING (true)` |
| `public.element_owners` | `element_owners_ssdf_select` | `SELECT` | `ssdf_app` | `USING (tenant_id = (select app.current_tenant_id()))` |
| `public.element_owners` | `element_owners_ssdf_insert` | `INSERT` | `ssdf_app` | `WITH CHECK (tenant_id = (select app.current_tenant_id()))` |
| `public.element_owners` | `element_owners_ssdf_update` | `UPDATE` | `ssdf_app` | `USING (tenant_id = (select app.current_tenant_id())) WITH CHECK (tenant_id = (select app.current_tenant_id()))` |
| `public.element_owners` | `element_owners_ssdf_delete` | `DELETE` | `ssdf_app` | `USING (tenant_id = (select app.current_tenant_id()))` |
| `public.guest_grants` | `guest_grants_ssdf_select` | `SELECT` | `ssdf_app` | `USING (tenant_id = (select app.current_tenant_id()))` |
| `public.guest_grants` | `guest_grants_ssdf_insert` | `INSERT` | `ssdf_app` | `WITH CHECK (tenant_id = (select app.current_tenant_id()))` |
| `public.guest_grants` | `guest_grants_ssdf_update` | `UPDATE` | `ssdf_app` | `USING (tenant_id = (select app.current_tenant_id())) WITH CHECK (tenant_id = (select app.current_tenant_id()))` |
| `public.guest_grants` | `guest_grants_ssdf_delete` | `DELETE` | `ssdf_app` | `USING (tenant_id = (select app.current_tenant_id()))` |
| `public.login_events` | `login_events_ssdf_select` | `SELECT` | `ssdf_app` | `USING (tenant_id = (select app.current_tenant_id()))` |
| `public.login_events` | `login_events_ssdf_insert` | `INSERT` | `ssdf_app` | `WITH CHECK ((tenant_id IS NULL AND user_id IS NULL) OR tenant_id = (select app.current_tenant_id()))` |
| `public.audit_log` | `audit_log_ssdf_select` | `SELECT` | `ssdf_app` | `USING (tenant_id = (select app.current_tenant_id()))` |
| `public.audit_log` | `audit_log_ssdf_insert` | `INSERT` | `ssdf_app` | `WITH CHECK (tenant_id = (select app.current_tenant_id()) AND (actor_id IS NULL OR actor_id = (select app.current_user_id())))` |

---

## 6. Default `role_permissions` Matrix Contract (for `30_seed.sql`)

Seeded idempotently with `INSERT INTO public.role_permissions (role, action, resource) VALUES (...) ON CONFLICT (role, action, resource) DO NOTHING;` and marked in SQL comments as a **default matrix to be reconciled with the requirements document**:

| Role | Seeded Permissions (`resource: actions`) |
| :--- | :--- |
| `admin` | `element`, `record`, `import`, `finding`, `snapshot`, `report`, `user`, `ownership`: `read`, `write`, `verify`, `publish`, `manage`; `audit`: `read` |
| `owner` | `record`: `read`, `write`; `import`: `read`, `write` *(writing limited to assigned elements, enforced by ownership, not this matrix)* |
| `reviewer` | `element`, `record`, `import`, `finding`, `snapshot`, `report`, `user`, `ownership`, `audit`: `read`; `record`: `verify`; `finding`: `write` |
| `viewer` | `element`, `record`, `snapshot`, `report`: `read` |
| `guest` | `snapshot`: `read` |

---

## 7. Local PostgreSQL Test Stub Requirements (Non-Supabase Environments)

When `db/tests/*.sql` executes against a plain local PostgreSQL instance (outside Supabase CLI/Cloud), a test preamble must stub the following Supabase-managed objects before sourcing `0001_module1_identity.sql`:
- Roles: `authenticated`, `anon`, `supabase_auth_admin`, `service_role`
- Schema & Table: `auth` schema and `auth.users (id uuid PRIMARY KEY, email text)`
- Functions: `auth.uid() RETURNS uuid` and `auth.jwt() RETURNS jsonb` (reading GUC settings such as `request.jwt.claim.sub` / `request.jwt.claims` or returning `NULL`)

---

## 8. Unverified Items Marked `to test`

1. **`FORCE ROW LEVEL SECURITY` compatibility (`to test`):** Whether `FORCE ROW LEVEL SECURITY` is safe with the Supabase SQL Editor `postgres` role and `SECURITY DEFINER` triggers (`app.guard_last_active_admin`, `app.audit_profile_changes`). Intentionally omitted until verified in Supabase SQL Editor.
2. **Supavisor transaction-mode pooler + `set_config(..., true)` (`to test`):** Behaviour of transaction-local `set_config('app.tenant_id', ..., true)` and `set_config('app.user_id', ..., true)` through the project's transaction-mode pooler (port `6543`, noting prepared statements are unsupported).
3. **JWT signing method of the user's Supabase project (`to test`):** Asymmetric JWKS vs HS256 JWT verification in the Go backend and live Auth Hook (`public.custom_access_token_hook`) token enrichment in Supabase Cloud.
4. **Default `role_permissions` matrix reconciliation (`to test`):** Reconcile the seeded default `role_permissions` matrix in `30_seed.sql` against the finalized requirements document.

---

## 9. Module 1 Control State Persistence & Go REST Contract

> **Combined Supabase Deliverable:** `db/0001_module1_supabase.sql` will be the single combined SQL file in `db/`, assembling the Module 1 identity/tenancy schema (`public.tenants`, `public.profiles`, `public.role_permissions`, `public.element_owners`, `public.guest_grants`, `public.login_events`, `public.audit_log`) together with `public.module1_control_states`, its trigger/audit functions, grants, RLS policies, and seed matrix for single-paste execution in the Supabase SQL Editor.

### 9.1 Normalized 3NF Module 1 Overview & Control Center Tables

> **3NF Upgrade Note:** Replaces the earlier un-normalized `public.module1_control_states` JSONB blob. Running `db/0001_module1_supabase.sql` automatically migrates any existing `module1_control_states` rows into these 3NF tables and drops `public.module1_control_states`.

- `public.tenant_cycle_settings` (`tenant_id` PK/FK, `display_name`, `brief_label`, `data_layer_status`, `reporting_cycle`, `auto_derive_kpis`, `updated_by` composite FK, `updated_at`)
- `public.overview_kpis` (`(tenant_id, id)` PK, `label`, `value`, `unit`, `subtext`, `trend`, `delta`, `delta_tone`, `accent`, `sort_order`)
- `public.framework_readiness` (`(tenant_id, id)` PK, `name`, `short_code`, `score_pct`, `status` `GENERATED ALWAYS AS ... STORED`, `shared_elements_count`, `open_gaps_count`, `owning_unit`, `last_synced_at`, `sort_order`)
- `public.executive_observations` (`(tenant_id, id)` PK, `severity`, `title`, `description`, `framework_tags`, `owning_unit`, `sort_order`, `created_at`)
- `public.data_confidence_metrics` (`(tenant_id, segment_id)` PK, `label`, `element_count`, `sort_order`)
- `public.module_rollouts` (`(tenant_id, module_id)` PK, `code`, `slug`, `title`, `href`, `status`, `owner_unit`, `notes`)
- `public.validation_gates` (`(tenant_id, level)` PK, `name`, `cost_order`, `rule_text`, `example_text`, `enabled`, `mode`, `pass_rate_pct`)
- `public.data_connectors` (`(tenant_id, id)` PK, `name`, `channel`, `source_system`, `status`, `auto_sync`, `last_synced_at`, `records_synced`, `sort_order`)
- `public.domain_owners` (`(tenant_id, id)` PK, `domain`, `owner`, `channel`, `verified`, `sort_order`)
- **Single-Roundtrip ACID SQL Helpers (`SECURITY INVOKER`, RLS-enforced, `EXECUTE` granted only to `ssdf_app`):**
  - `app.get_overview_json() RETURNS jsonb` (`STABLE`)
  - `app.get_control_state_json() RETURNS jsonb` (`STABLE`)
  - `app.save_module1_control_state(p_state jsonb, p_tenant_id uuid DEFAULT NULL, p_actor_id uuid DEFAULT NULL) RETURNS jsonb` (`VOLATILE`) — atomically updates all 9 3NF tables and writes `'control_state.updated'` to `public.audit_log`.

---

### 9.2 Go REST JSON API Contract

All `/api/v1/*` routes require `Authorization: Bearer <Supabase JWT>` verified by the Go middleware, which resolves `tenant_id` and `user_id` from the token/profile, opens a `ssdf_app` database transaction, and executes `SELECT set_config('app.tenant_id', $1, true), set_config('app.user_id', $2, true)` before any query. Database `SQLSTATE P0409` maps to HTTP `409 Conflict`.

#### 1. `GET /healthz`
- **Auth:** Public (unauthenticated liveness/readiness probe).
- **Responses:**
  - `200 OK`: `{"status":"ok","db":"ok"}`
  - `503 Service Unavailable`: `{"status":"degraded","db":"error"}`

#### 2. `GET /api/v1/auth/me`
- **Auth:** Authenticated Supabase JWT (`active` profile in an `active` tenant).
- **Responses:**
  - `200 OK`:
    ```json
    {
      "user_id": "uuid",
      "tenant_id": "uuid",
      "tenant_name": "string",
      "tenant_slug": "string",
      "tenant_tier": "standard | dedicated | private",
      "tenant_status": "active",
      "full_name": "string",
      "email": "string",
      "role": "admin | owner | reviewer | viewer | guest",
      "active": true,
      "permissions": [
        { "action": "read | write | verify | publish | manage", "resource": "element | record | import | finding | snapshot | report | user | ownership | audit" }
      ]
    }
    ```
  - `401 Unauthorized` (missing/invalid JWT), `403 Forbidden` (inactive profile or non-active tenant).

#### 3. `GET /api/v1/institutional/overview`
- **Auth:** Authenticated JWT; requires active tenant membership with `report:read` (or `snapshot:read` for scoped views).
- **Behavior:** Reads `public.module1_control_states.state -> 'overview'` for `(select app.current_tenant_id())` (falling back to tenant-seeded baseline overview if no row exists yet) and serializes **snake_case JSON matching `GoOverviewResponseDTO`** (`frontend/src/types/institutional.ts`):
  - `institution_name` (`string`)
  - `brief_label` (`string`)
  - `data_layer_status` (`string`)
  - `reporting_cycle` (`string`)
  - `last_updated` (`string`, ISO-8601 UTC)
  - `kpis`: `GoKpiMetricDTO[]` — `{ id, label, value, unit?, subtext?, trend?, delta?, delta_tone?: "positive" | "negative" | "neutral", accent: "primary" | "blue" | "gold" }`
  - `framework_readiness`: `GoFrameworkReadinessDTO[]` — `{ id, name, short_code, score_pct, status?: "on_track" | "watch" | "at_risk", shared_elements_count, open_gaps_count, owning_unit, last_synced_at }`
  - `key_observations`: `GoKeyObservationDTO[]` — `{ id, severity: "positive" | "warning" | "critical", title, description, framework_tags?: string[], owning_unit? }`
  - `data_confidence_mix`: `GoDataConfidenceSegmentDTO[]` — `{ id: "verified" | "needs_review" | "unverified", label, percentage, color, element_count? }`
- **Responses:** `200 OK` (`GoOverviewResponseDTO`), `401 Unauthorized`, `403 Forbidden`.

#### 4. `GET /api/v1/admin/control-state`
- **Auth:** Authenticated JWT (tenant member with `report:read` / `admin` access so shell/workspace/admin views share canonical state).
- **Behavior:** Reads `public.module1_control_states.state` for the current tenant (or returns a default-initialized `AcadIQControlState` if no row exists yet).
- **Response (`200 OK`):** JSON matching `AcadIQControlState` (`frontend/src/lib/admin/controlStore.ts`):
  ```json
  {
    "version": 1,
    "autoDeriveKpis": true,
    "overview": {
      "institutionName": "string",
      "briefLabel": "string",
      "dataLayerStatus": "string",
      "reportingCycle": "string",
      "lastUpdated": "ISO-8601 UTC string",
      "kpis": [],
      "frameworkReadiness": [],
      "keyObservations": [],
      "dataConfidenceMix": []
    },
    "modules": [
      { "id": 1, "code": "01", "slug": "overview", "title": "string", "href": "/dashboard", "status": "live | queued | maintenance", "owner": "string", "notes": "string" }
    ],
    "validationGates": [
      { "level": 1, "name": "string", "costOrder": "string", "rule": "string", "example": "string", "enabled": true, "mode": "blocking | advisory", "passRatePct": 99 }
    ],
    "connectors": [
      { "id": "string", "name": "string", "channel": "string", "sourceSystem": "string", "status": "connected | syncing | attention", "autoSync": true, "lastSyncedAt": "ISO-8601 UTC string", "recordsSynced": 0 }
    ],
    "domainOwners": [
      { "id": "string", "domain": "string", "owner": "string", "channel": "string", "verified": true }
    ],
    "auditLog": [
      { "id": "string", "timestamp": "ISO-8601 UTC string", "actor": "string", "action": "string", "target": "string" }
    ]
  }
  ```

#### 5. `PUT /api/v1/admin/control-state`
- **Auth:** Authenticated JWT; strictly requires `role = 'admin'` (or `manage` capability via `public.role_permissions`). Returns `403 Forbidden` for non-admin roles (`owner`, `reviewer`, `viewer`, `guest`).
- **Request Body:** Full `AcadIQControlState` JSON object (`version: 1`). Server validates JSON object structure, `version === 1`, required top-level keys (`overview`, `modules`, `validationGates`, `connectors`, `domainOwners`, `auditLog`), and valid enum/range values (`400 Bad Request` on validation failure).
- **Persistence:** Executes inside `ssdf_app` RLS transaction:
  ```sql
  INSERT INTO public.module1_control_states (tenant_id, state, updated_by)
  VALUES ((select app.current_tenant_id()), $1::jsonb, (select app.current_user_id()))
  ON CONFLICT (tenant_id) DO UPDATE
    SET state = EXCLUDED.state,
        updated_by = EXCLUDED.updated_by;
  ```
  (`trg_module1_control_states_set_updated_at` refreshes `updated_at`, and `trg_module1_control_states_audit` writes `control_state.created` / `control_state.updated` to `public.audit_log`).
- **Responses:** `200 OK` (persisted `AcadIQControlState`), `400 Bad Request`, `401 Unauthorized`, `403 Forbidden`.
