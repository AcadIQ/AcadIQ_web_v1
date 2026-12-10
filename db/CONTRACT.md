# Module 1 Identity, Tenancy & Access Control — Database Contract (`db/CONTRACT.md`)

**Status:** Canonical 10-Table Contract  
**Target Migration:** `db/0001_module1_supabase.sql` (single combined Supabase SQL Editor script)  
**PostgreSQL Target:** PostgreSQL 15+ / Supabase Cloud (Standard, Dedicated, Private tiers)

All verification tests and documentation (`db/README.md`) **must** match every identifier, column name, type, constraint, SQLSTATE, role, grant, and RLS policy name in this document and `db/0001_module1_supabase.sql` verbatim.

---

## 1. Schemas & Conventions

| Schema | Purpose | Owner |
| :--- | :--- | :--- |
| `public` | Business/identity/overview tables (`10`), enums (`7`), and `public.custom_access_token_hook(jsonb)` | Migration role (`postgres` / `supabase_admin`; **never** `ssdf_app`) |
| `app` | Tenant/user context helpers, ownership helper, login resolution helper, ACID state RPCs, and trigger functions | Migration role (**never** `ssdf_app`) |
| `auth` | Supabase Auth schema (`auth.users`, `auth.uid()`, `auth.jwt()`) | Supabase managed (stubbed prior to migration in isolated local PostgreSQL tests) |

**Migration Rules:**
- Zero `psql` meta-commands (`\c`, `\i`, `\dt`, `\echo`, etc.) — must run cleanly in a single paste in the Supabase SQL Editor.
- Idempotent & upgrade-safe DDL throughout (`CREATE SCHEMA IF NOT EXISTS`, `CREATE TABLE IF NOT EXISTS`, `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`, `CREATE INDEX IF NOT EXISTS`, `CREATE OR REPLACE FUNCTION`, `DROP TRIGGER IF EXISTS ...; CREATE TRIGGER ...`, `DROP POLICY IF EXISTS ...; CREATE POLICY ...`, `DO $$ ... EXCEPTION WHEN duplicate_object THEN NULL; END $$;`).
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

## 3. Tables, Constraints, and Indexes (10 Tables in `public`)

### 3.1 `public.tenants`

Colleges/institutions registry + 1:1 reporting cycle metadata.

| Column | Type | Nullability & Default | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `uuid` | `NOT NULL DEFAULT gen_random_uuid()` | Primary key |
| `name` | `text` | `NOT NULL` | Canonical institution name |
| `slug` | `text` | `NOT NULL` | Unique lowercase slug matching `^[a-z0-9-]{2,40}$` |
| `tier` | `public.tenant_tier` | `NOT NULL DEFAULT 'standard'` | Deployment tier |
| `status` | `public.tenant_status` | `NOT NULL DEFAULT 'provisioning'` | Lifecycle status |
| `created_at` | `timestamptz` | `NOT NULL DEFAULT now()` | Creation timestamp |
| `display_name` | `text` | `NULL` | Optional brief display override |
| `brief_label` | `text` | `NOT NULL DEFAULT 'Institutional Intelligence Platform — Confidential working brief'` | Overview header label |
| `data_layer_status` | `text` | `NOT NULL DEFAULT 'Live Data Layer'` | Data layer badge label |
| `reporting_cycle` | `text` | `NOT NULL DEFAULT 'AY 2025-26 · Q4 Snapshot'` | Active cycle snapshot label |
| `auto_derive_kpis` | `boolean` | `NOT NULL DEFAULT true` | KPI derivation mode |
| `updated_by` | `uuid` | `NULL` | Composite FK `(id, updated_by)` -> `public.profiles(tenant_id, id)` |
| `updated_at` | `timestamptz` | `NOT NULL DEFAULT now()` | Maintained by `trg_tenants_set_updated_at` |

- **Constraints:**
  - `CONSTRAINT tenants_pkey PRIMARY KEY (id)`
  - `CONSTRAINT tenants_slug_uniq UNIQUE (slug)`
  - `CONSTRAINT tenants_slug_format_chk CHECK (slug ~ '^[a-z0-9-]{2,40}$')`
  - `CONSTRAINT tenants_name_nonempty_chk CHECK (length(btrim(name)) > 0)`
  - `CONSTRAINT tenants_brief_chk CHECK (length(btrim(brief_label)) > 0)`
  - `CONSTRAINT tenants_cycle_chk CHECK (length(btrim(reporting_cycle)) > 0)`
  - `CONSTRAINT tenants_updated_by_fk FOREIGN KEY (id, updated_by) REFERENCES public.profiles(tenant_id, id) ON DELETE SET NULL (updated_by)`
- **Indexes:**
  - `tenants_status_idx` ON `public.tenants (status)`

---

### 3.2 `public.profiles`

Tenant-scoped user profiles 1:1 with `auth.users(id)` with optional per-tenant `username` and single active Apex Admin constraint.

| Column | Type | Nullability & Default | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `uuid` | `NOT NULL` | Matches `auth.users(id)` |
| `tenant_id` | `uuid` | `NOT NULL` | FK to `public.tenants(id)` |
| `full_name` | `text` | `NOT NULL` | Display name |
| `username` | `text` | `NULL` | Optional handle matching `^[a-z0-9_.-]{3,32}$` |
| `email` | `text` | `NOT NULL` | Tenant-unique email |
| `role` | `public.app_role` | `NOT NULL` | Primary tenant role |
| `is_apex_admin` | `boolean` | `NOT NULL DEFAULT false` | True for at most one active `'admin'` per tenant |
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
  - `CONSTRAINT profiles_username_format_chk CHECK (username IS NULL OR username ~ '^[a-z0-9_.-]{3,32}$')`
  - `CONSTRAINT profiles_apex_admin_role_chk CHECK (NOT is_apex_admin OR role = 'admin')`
- **Indexes (tenant-leading):**
  - `profiles_tenant_id_lower_email_uniq` — `CREATE UNIQUE INDEX IF NOT EXISTS profiles_tenant_id_lower_email_uniq ON public.profiles (tenant_id, lower(email));`
  - `profiles_tenant_id_lower_username_uniq` — `CREATE UNIQUE INDEX IF NOT EXISTS profiles_tenant_id_lower_username_uniq ON public.profiles (tenant_id, lower(username)) WHERE username IS NOT NULL;`
  - `profiles_single_apex_admin_uniq` — `CREATE UNIQUE INDEX IF NOT EXISTS profiles_single_apex_admin_uniq ON public.profiles (tenant_id) WHERE is_apex_admin = true AND active = true;`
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
  - `CONSTRAINT element_owners_created_by_fk FOREIGN KEY (tenant_id, created_by) REFERENCES public.profiles(tenant_id, id) ON DELETE SET NULL (created_by)`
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

Append-only for `ssdf_app` (`SELECT`, `INSERT` only). `tenant_id` is nullable for unknown-account login attempts.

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
| `action` | `text` | `NOT NULL` | Dotted action name (e.g. `'profile.created'`, `'submission.created'`) |
| `target_type` | `text` | `NOT NULL` | Target resource type (e.g. `'profile'`, `'submission'`) |
| `target_id` | `text` | `NOT NULL` | Target record ID / code |
| `detail` | `jsonb` | `NOT NULL DEFAULT '{}'::jsonb` | Structured change payload (`old`, `new`, context) |
| `at` | `timestamptz` | `NOT NULL DEFAULT now()` | Event timestamp (enforced by `trg_audit_log_enforce_timestamp`) |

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

### 3.8 `public.frameworks`

Tracks `NAAC`, `NIRF`, `ESG / SDG`, `AQAR / IQAC`, and `Governance` readiness per tenant with deterministic derived status.

| Column | Type | Nullability & Default | Notes |
| :--- | :--- | :--- | :--- |
| `tenant_id` | `uuid` | `NOT NULL` | FK to `public.tenants(id)` |
| `id` | `text` | `NOT NULL` | Framework key (`naac`, `nirf`, etc.) |
| `name` | `text` | `NOT NULL` | Display name |
| `short_code` | `text` | `NOT NULL` | Short badge code |
| `score_pct` | `smallint` | `NOT NULL` | `0..100` |
| `status` | `text` | `GENERATED ALWAYS AS (...) STORED` | `'on_track'` (`>=80`), `'watch'` (`>=60`), `'at_risk'` (`<60`) |
| `shared_elements_count` | `integer` | `NOT NULL DEFAULT 0` | Count `>= 0` |
| `open_gaps_count` | `integer` | `NOT NULL DEFAULT 0` | Count `>= 0` |
| `owning_unit` | `text` | `NOT NULL` | Responsible institutional unit |
| `last_synced_at` | `timestamptz` | `NOT NULL DEFAULT now()` | Last sync timestamp |
| `sort_order` | `smallint` | `NOT NULL DEFAULT 0` | Display order |

- **Constraints:**
  - `CONSTRAINT frameworks_pkey PRIMARY KEY (tenant_id, id)`
  - `CONSTRAINT frameworks_tenant_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE`
  - `CONSTRAINT frameworks_score_chk CHECK (score_pct BETWEEN 0 AND 100)`
  - `CONSTRAINT frameworks_counts_chk CHECK (shared_elements_count >= 0 AND open_gaps_count >= 0)`
- **Indexes:**
  - `frameworks_tenant_order_idx` ON `public.frameworks (tenant_id, sort_order, id)`

---

### 3.9 `public.submissions`

Institutional data entries submitted by normal unit/department users for verification.

| Column | Type | Nullability & Default | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `uuid` | `NOT NULL DEFAULT gen_random_uuid()` | Primary key |
| `tenant_id` | `uuid` | `NOT NULL` | FK to `public.tenants(id)` |
| `framework_code` | `text` | `NOT NULL` | `'NAAC'`, `'NIRF'`, `'ESG'`, `'AQAR'`, `'IQAC'`, `'GOVERNANCE'` |
| `element_code` | `text` | `NOT NULL` | Accreditation element code |
| `metric_label` | `text` | `NOT NULL` | Human-readable metric title |
| `metric_value` | `text` | `NOT NULL` | Submitted metric value |
| `unit` | `text` | `NULL` | Optional measurement unit |
| `reporting_period` | `text` | `NOT NULL` | e.g. `'AY 2025-26 · Q4'` |
| `evidence_note` | `text` | `NOT NULL DEFAULT ''` | Supporting evidence note/reference |
| `submitted_by` | `uuid` | `NOT NULL` | Composite FK `(tenant_id, submitted_by)` -> `public.profiles(tenant_id, id) ON DELETE RESTRICT` |
| `status` | `text` | `NOT NULL DEFAULT 'submitted'` | `'submitted'`, `'verified'`, `'flagged'` |
| `created_at` | `timestamptz` | `NOT NULL DEFAULT now()` | Creation timestamp |
| `updated_at` | `timestamptz` | `NOT NULL DEFAULT now()` | Maintained by `trg_submissions_set_updated_at` |

- **Constraints:**
  - `CONSTRAINT submissions_pkey PRIMARY KEY (id)`
  - `CONSTRAINT submissions_tenant_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE`
  - `CONSTRAINT submissions_submitted_by_fk FOREIGN KEY (tenant_id, submitted_by) REFERENCES public.profiles(tenant_id, id) ON DELETE RESTRICT`
  - `CONSTRAINT submissions_framework_code_chk CHECK (framework_code IN ('NAAC', 'NIRF', 'ESG', 'AQAR', 'IQAC', 'GOVERNANCE'))`
  - `CONSTRAINT submissions_element_code_nonempty_chk CHECK (length(btrim(element_code)) > 0)`
  - `CONSTRAINT submissions_metric_label_nonempty_chk CHECK (length(btrim(metric_label)) > 0)`
  - `CONSTRAINT submissions_metric_value_nonempty_chk CHECK (length(btrim(metric_value)) > 0)`
  - `CONSTRAINT submissions_reporting_period_nonempty_chk CHECK (length(btrim(reporting_period)) > 0)`
  - `CONSTRAINT submissions_status_chk CHECK (status IN ('submitted', 'verified', 'flagged'))`
- **Indexes (tenant-leading):**
  - `submissions_tenant_created_idx` ON `public.submissions (tenant_id, created_at DESC)`
  - `submissions_tenant_framework_idx` ON `public.submissions (tenant_id, framework_code, element_code)`

---

### 3.10 `public.dashboard_items`

Consolidates the 7 UI/configuration lists (`kpi`, `observation`, `confidence`, `module`, `validation_gate`, `connector`, `domain_owner`).

| Column | Type | Nullability & Default | Notes |
| :--- | :--- | :--- | :--- |
| `tenant_id` | `uuid` | `NOT NULL` | FK to `public.tenants(id)` |
| `item_type` | `text` | `NOT NULL` | `'kpi'`, `'observation'`, `'confidence'`, `'module'`, `'validation_gate'`, `'connector'`, `'domain_owner'` |
| `item_key` | `text` | `NOT NULL` | Stable item identifier within `(tenant_id, item_type)` |
| `sort_order` | `smallint` | `NOT NULL DEFAULT 0` | Display order |
| `data` | `jsonb` | `NOT NULL` | Item attributes JSON object |

- **Constraints:**
  - `CONSTRAINT dashboard_items_pkey PRIMARY KEY (tenant_id, item_type, item_key)`
  - `CONSTRAINT dashboard_items_tenant_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE`
  - `CONSTRAINT dashboard_items_item_type_chk CHECK (item_type IN ('kpi', 'observation', 'confidence', 'module', 'validation_gate', 'connector', 'domain_owner'))`
  - `CONSTRAINT dashboard_items_item_key_chk CHECK (length(btrim(item_key)) > 0)`
  - `CONSTRAINT dashboard_items_data_object_chk CHECK (jsonb_typeof(data) = 'object')`
- **Indexes:**
  - `dashboard_items_tenant_type_order_idx` ON `public.dashboard_items (tenant_id, item_type, sort_order, item_key)`

---

## 4. Functions, Triggers & Custom Error Codes

### Summary Table

| Rule | Function Signature | Volatility | Security | `SET search_path` |
| :--- | :--- | :--- | :--- | :--- |
| Rule 1 | `app.guard_last_active_admin() RETURNS trigger` | `VOLATILE` | `SECURITY DEFINER` | `public, pg_temp` |
| Rule 2 | `app.audit_profile_changes() RETURNS trigger` | `VOLATILE` | `SECURITY DEFINER` | `public, app, pg_temp` |
| Rule 2b | `app.audit_submission_changes() RETURNS trigger` | `VOLATILE` | `SECURITY DEFINER` | `public, app, pg_temp` |
| Rule 3 | `app.set_updated_at() RETURNS trigger` | `VOLATILE` | `SECURITY INVOKER` | `public, pg_temp` |
| Rule 4 | `app.current_tenant_id() RETURNS uuid` | `STABLE` | `SECURITY INVOKER` | `public, auth, pg_temp` |
| Rule 4 | `app.current_user_id() RETURNS uuid` | `STABLE` | `SECURITY INVOKER` | `public, auth, pg_temp` |
| Rule 5 | `app.is_owner_of(p_element_code text) RETURNS boolean` | `STABLE` | `SECURITY INVOKER` | `public, app, pg_temp` |
| Rule 6 | `public.custom_access_token_hook(event jsonb) RETURNS jsonb` | `STABLE` | `SECURITY INVOKER` | `public, pg_temp` |
| Helper | `app.enforce_audit_log_timestamp() RETURNS trigger` | `VOLATILE` | `SECURITY INVOKER` | `public, pg_temp` |
| Helper | `app.count_recent_login_failures(p_email text, p_window interval) RETURNS bigint` | `STABLE` | `SECURITY DEFINER` | `public, pg_temp` |
| Helper | `app.resolve_login_email(p_identifier text, p_tenant_slug text DEFAULT NULL) RETURNS text` | `STABLE` | `SECURITY DEFINER` | `public, pg_temp` |
| RPC | `app.get_overview_json() RETURNS jsonb` | `STABLE` | `SECURITY INVOKER` | `public, app, pg_temp` |
| RPC | `app.get_control_state_json() RETURNS jsonb` | `STABLE` | `SECURITY INVOKER` | `public, app, pg_temp` |
| RPC | `app.save_module1_control_state(p_state jsonb, p_tenant_id uuid DEFAULT NULL, p_actor_id uuid DEFAULT NULL) RETURNS jsonb` | `VOLATILE` | `SECURITY INVOKER` | `public, app, pg_temp` |

---

### Rule 1 — Last-Active-Admin Guard (`app.guard_last_active_admin()`)
- **Trigger:** `trg_profiles_guard_last_admin` (`BEFORE UPDATE OR DELETE ON public.profiles FOR EACH ROW`)
- **Concurrency:** Acquires `pg_advisory_xact_lock(hashtextextended(OLD.tenant_id::text, 0))` and locks remaining active admin rows `FOR UPDATE`.
- **Error Raised:** If remaining active admin count is `0`, raises `SQLSTATE 'P0409'` (`Cannot remove, demote, deactivate, or move the last active admin of tenant %`).

### Rule 2 — Audit Triggers (`app.audit_profile_changes()`, `app.audit_submission_changes()`)
- `trg_profiles_audit_changes`: emits `'profile.created'`, `'profile.deleted'`, `'profile.tenant_moved_out'`, `'profile.tenant_moved_in'`, `'profile.role_changed'`, `'profile.active_changed'`, `'profile.updated'`.
- `trg_submissions_audit_changes`: emits `'submission.created'` on `INSERT` and `'submission.status_changed'` when `status` changes on `UPDATE`.
- `trg_audit_log_enforce_timestamp`: `BEFORE INSERT ON public.audit_log` enforces `NEW.at := now()` for `ssdf_app` or top-level inserts (`pg_trigger_depth() <= 1`).

### Rule 3 — Updated-At Maintenance (`app.set_updated_at()`)
- Applied via `trg_tenants_set_updated_at`, `trg_profiles_set_updated_at`, and `trg_submissions_set_updated_at`.

### Rule 4 & 5 — Context, Ownership & Login Identifier Helpers
- `app.current_tenant_id()`, `app.current_user_id()`, `app.is_owner_of(text)`
- `app.resolve_login_email(p_identifier text, p_tenant_slug text DEFAULT NULL) RETURNS text`: `STABLE SECURITY DEFINER SET search_path = public, pg_temp`, `EXECUTE` granted **only** to `ssdf_app`. Resolves active `profiles.email` from email or `(username, optional tenant_slug)` for active users in active tenants (`NULL` if not found or ambiguous across tenants).

### Rule 6 — Custom Access Token Hook (`public.custom_access_token_hook(event jsonb)`)
- Enriches `claims.app_metadata` with `tenant_id` and `role` for active profiles in active tenants; returns `{"error": {"http_code": 403, "message": "..."}}` otherwise.

---

## 5. Roles, Privileges & RLS Policies

### 5.1 Database Roles
| Role | Attributes | Notes |
| :--- | :--- | :--- |
| `ssdf_app` | `LOGIN PASSWORD 'CHANGE_ME' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS` | Go backend runtime role. **Never** owns tables/schemas/functions. |
| `authenticated` | Supabase built-in | Browser authenticated JWT role. Read-only on own `profiles` row only. |
| `anon` | Supabase built-in | Anonymous browser role. Zero table/function/sequence access. |
| `supabase_auth_admin` | Supabase built-in | Executes `custom_access_token_hook` and reads `public.profiles`, `public.tenants`. |
| `service_role` | Supabase built-in | Supabase admin bypass role; **never** used for Go application queries. |

### 5.2 Privilege Boundaries
1. **Default Revocations:** `REVOKE ALL` on schema `app`, all tables/sequences/functions in `public`, and all functions in `app` from `PUBLIC`, `anon`, and `authenticated`.
2. **`ssdf_app`:**
   - `GRANT USAGE ON SCHEMA public, app TO ssdf_app;`
   - `GRANT SELECT ON public.tenants, public.role_permissions TO ssdf_app;`
   - `GRANT UPDATE (display_name, brief_label, data_layer_status, reporting_cycle, auto_derive_kpis, updated_by, updated_at) ON public.tenants TO ssdf_app;`
   - `GRANT SELECT, INSERT, UPDATE, DELETE ON public.profiles, public.element_owners, public.guest_grants, public.frameworks, public.submissions, public.dashboard_items TO ssdf_app;`
   - `GRANT SELECT, INSERT ON public.login_events, public.audit_log TO ssdf_app;`
   - `GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ssdf_app;`
   - `GRANT EXECUTE ON FUNCTION app.current_tenant_id(), app.current_user_id(), app.is_owner_of(text), app.count_recent_login_failures(text, interval), app.resolve_login_email(text, text), app.get_overview_json(), app.get_control_state_json(), app.save_module1_control_state(jsonb, uuid, uuid) TO ssdf_app;`
   - `REVOKE ALL ON FUNCTION public.custom_access_token_hook(jsonb) FROM PUBLIC, anon, authenticated, ssdf_app;`
3. **`authenticated`:** `GRANT USAGE ON SCHEMA public`, `GRANT SELECT ON public.profiles`.
4. **`anon`:** Zero grants.
5. **`supabase_auth_admin`:** `GRANT USAGE ON SCHEMA public`, `GRANT SELECT ON public.profiles, public.tenants`, `GRANT EXECUTE ON FUNCTION public.custom_access_token_hook(jsonb)`.

### 5.3 Exact RLS Policy Names

All 10 tables in `public` have `ENABLE ROW LEVEL SECURITY`. Every tenant-scoped policy wraps helper calls in `(select ...)` for initPlan caching.

| Table | Policy Name | Command | Role | Expression (`USING` / `WITH CHECK`) |
| :--- | :--- | :--- | :--- | :--- |
| `public.tenants` | `tenants_ssdf_select` | `SELECT` | `ssdf_app` | `USING (id = (select app.current_tenant_id()))` |
| `public.tenants` | `tenants_ssdf_update` | `UPDATE` | `ssdf_app` | `USING (id = (select app.current_tenant_id())) WITH CHECK (id = (select app.current_tenant_id()))` |
| `public.tenants` | `tenants_supabase_auth_admin_select` | `SELECT` | `supabase_auth_admin` | `USING (true)` |
| `public.profiles` | `profiles_ssdf_select/insert/update/delete` | `SELECT/INSERT/UPDATE/DELETE` | `ssdf_app` | `tenant_id = (select app.current_tenant_id())` |
| `public.profiles` | `profiles_authenticated_select` | `SELECT` | `authenticated` | `USING (id = (select auth.uid()))` |
| `public.profiles` | `profiles_supabase_auth_admin_select` | `SELECT` | `supabase_auth_admin` | `USING (true)` |
| `public.role_permissions` | `role_permissions_ssdf_select` | `SELECT` | `ssdf_app` | `USING (true)` |
| `public.element_owners` | `element_owners_ssdf_select/insert/update/delete` | `SELECT/INSERT/UPDATE/DELETE` | `ssdf_app` | `tenant_id = (select app.current_tenant_id())` |
| `public.guest_grants` | `guest_grants_ssdf_select/insert/update/delete` | `SELECT/INSERT/UPDATE/DELETE` | `ssdf_app` | `tenant_id = (select app.current_tenant_id())` |
| `public.frameworks` | `frameworks_ssdf_select/insert/update/delete` | `SELECT/INSERT/UPDATE/DELETE` | `ssdf_app` | `tenant_id = (select app.current_tenant_id())` |
| `public.submissions` | `submissions_ssdf_select/insert/update/delete` | `SELECT/INSERT/UPDATE/DELETE` | `ssdf_app` | `tenant_id = (select app.current_tenant_id())` |
| `public.dashboard_items` | `dashboard_items_ssdf_select/insert/update/delete` | `SELECT/INSERT/UPDATE/DELETE` | `ssdf_app` | `tenant_id = (select app.current_tenant_id())` |
| `public.login_events` | `login_events_ssdf_select` | `SELECT` | `ssdf_app` | `USING (tenant_id = (select app.current_tenant_id()))` |
| `public.login_events` | `login_events_ssdf_insert` | `INSERT` | `ssdf_app` | `WITH CHECK ((tenant_id IS NULL AND user_id IS NULL) OR tenant_id = (select app.current_tenant_id()))` |
| `public.audit_log` | `audit_log_ssdf_select` | `SELECT` | `ssdf_app` | `USING (tenant_id = (select app.current_tenant_id()))` |
| `public.audit_log` | `audit_log_ssdf_insert` | `INSERT` | `ssdf_app` | `WITH CHECK (tenant_id = (select app.current_tenant_id()) AND (actor_id IS NULL OR actor_id = (select app.current_user_id())))` |

---

## 6. Default `role_permissions` Matrix Contract

Seeded idempotently with `INSERT INTO public.role_permissions (role, action, resource) VALUES (...) ON CONFLICT (role, action, resource) DO NOTHING;`:

| Role | Seeded Permissions (`resource: actions`) |
| :--- | :--- |
| `admin` | `element`, `record`, `import`, `finding`, `snapshot`, `report`, `user`, `ownership`: `read`, `write`, `verify`, `publish`, `manage`; `audit`: `read` |
| `owner` | `record`: `read`, `write`; `import`: `read`, `write` *(writing limited to assigned elements, enforced by ownership)* |
| `reviewer` | `element`, `record`, `import`, `finding`, `snapshot`, `report`, `user`, `ownership`, `audit`: `read`; `record`: `verify`; `finding`: `write` |
| `viewer` | `element`, `record`, `snapshot`, `report`: `read` |
| `guest` | `snapshot`: `read` |

---

## 7. Local PostgreSQL Test Stub Requirements (Non-Supabase Environments)

Before running `db/0001_module1_supabase.sql` against a plain local PostgreSQL instance:
- Roles: `authenticated`, `anon`, `supabase_auth_admin`, `service_role`
- Schema & Table: `auth` schema and `auth.users (id uuid PRIMARY KEY, email text)`
- Functions: `auth.uid() RETURNS uuid` and `auth.jwt() RETURNS jsonb`

---

## 8. Unverified Items Marked `to test`

1. **`FORCE ROW LEVEL SECURITY` compatibility (`to test`)** in live Supabase SQL Editor with `SECURITY DEFINER` triggers.
2. **Supavisor transaction-mode pooler + `set_config(..., true)` (`to test`)** on port `6543`.
3. **JWT signing method (`to test`)** (JWKS vs HS256) and live `public.custom_access_token_hook` execution in Supabase Cloud.
4. **Default `role_permissions` matrix reconciliation (`to test`)** against finalized SRS.

---

## 9. Module 1 Control State Persistence & Go REST Contract

### 9.1 10-Table Persistence Mapping & Upgrade Migration

> **Seamless Upgrade Note:** Running `db/0001_module1_supabase.sql` automatically upgrades both the legacy `module1_control_states` JSONB blob and the earlier 16-table normalized layout (`tenant_cycle_settings`, `framework_readiness`, `overview_kpis`, `executive_observations`, `data_confidence_metrics`, `module_rollouts`, `validation_gates`, `data_connectors`, `domain_owners`) into `public.tenants` + `public.frameworks` + `public.dashboard_items`, and drops all 10 superseded tables (`CASCADE`) plus the 4 superseded UI enums so only the 10 clean humanized tables remain.

- **`public.tenants`:** Holds college identity plus 1:1 cycle metadata (`display_name`, `brief_label`, `data_layer_status`, `reporting_cycle`, `auto_derive_kpis`, `updated_by`, `updated_at`).
- **`public.frameworks`:** Holds per-framework readiness rows (`NAAC`, `NIRF`, `ESG / SDG`, `AQAR / IQAC`, `Governance`) with `status GENERATED ALWAYS AS (...) STORED`.
- **`public.dashboard_items`:** Consolidates the 7 UI/config lists (`kpi`, `observation`, `confidence`, `module`, `validation_gate`, `connector`, `domain_owner`).
- **Single-Roundtrip ACID SQL Helpers (`SECURITY INVOKER`, RLS-enforced, `EXECUTE` granted only to `ssdf_app`):**
  - `app.get_overview_json() RETURNS jsonb` (`STABLE`)
  - `app.get_control_state_json() RETURNS jsonb` (`STABLE`)
  - `app.save_module1_control_state(p_state jsonb, p_tenant_id uuid DEFAULT NULL, p_actor_id uuid DEFAULT NULL) RETURNS jsonb` (`VOLATILE`) — atomically updates `public.tenants`, `public.frameworks`, and `public.dashboard_items`, and writes `'control_state.updated'` to `public.audit_log`.

### 9.2 Go REST JSON API Contract

All `/api/v1/*` routes execute inside an `ssdf_app` transaction with `SELECT set_config('app.tenant_id', $1, true), set_config('app.user_id', $2, true)`. Database `SQLSTATE P0409` maps to HTTP `409 Conflict`.

- `GET /healthz` -> `200 OK` (`{"status":"ok","db":"ok"}`) / `503`
- `GET /api/v1/auth/me` -> `MeResponse` (`user_id`, `tenant_id`, `tenant_name`, `tenant_slug`, `tenant_tier`, `tenant_status`, `full_name`, `email`, `role`, `active`, `permissions`)
- `GET /api/v1/institutional/overview` -> calls `SELECT app.get_overview_json()` (returning snake_case `GoOverviewResponseDTO`, or `DefaultOverview()` when uninitialized)
- `GET /api/v1/admin/control-state` -> calls `SELECT app.get_control_state_json()` (returning camelCase `AcadIQControlState`, or `DefaultControlState()` when uninitialized)
- `PUT /api/v1/admin/control-state` -> strictly requires `role = 'admin'`; persists atomically via `SELECT app.save_module1_control_state($1::jsonb)`
