# Module 1 Identity, Tenancy & Access Control — Database Guide

Canonical contract: [`db/CONTRACT.md`](./CONTRACT.md)  
Target migration: [`db/0001_module1_supabase.sql`](./0001_module1_supabase.sql) (single combined Supabase-SQL-Editor-ready script)  
PostgreSQL target: **PostgreSQL 15+ / Supabase Cloud**

---

## 1. Architecture Overview (Deployment Tiers)

All three deployment tiers share the **exact same migration** ([`db/0001_module1_supabase.sql`](./0001_module1_supabase.sql)) and identical schema/RLS guarantees:

| Tier (`public.tenant_tier`) | Tenancy Model | How `0001_module1_supabase.sql` Applies |
| :--- | :--- | :--- |
| **`standard`** | Multi-tenant shared Supabase project & PostgreSQL database | Shared tables isolated by `tenant_id` RLS policies using `app.current_tenant_id()`. |
| **`dedicated`** | Single-tenant dedicated Supabase project / database instance | Same schema & RLS enforced for defense-in-depth (`tenant_id` still required on all tenant rows). |
| **`private`** | Customer-isolated / self-hosted / VPC PostgreSQL 15+ | Same schema & RLS; `auth` schema provided by Supabase self-hosted Auth or stubbed in isolated test environments. |

### Schema Layout
- **`public`**: 8 tables (`tenants`, `profiles`, `role_permissions`, `element_owners`, `guest_grants`, `login_events`, `audit_log`, `module1_control_states`), 7 enums (`app_role`, `tenant_tier`, `tenant_status`, `ownership_kind`, `login_result`, `permission_action`, `permission_resource`), and `public.custom_access_token_hook(jsonb)`.
- **`app`**: Tenant/user context helpers (`app.current_tenant_id()`, `app.current_user_id()`), ownership helper (`app.is_owner_of(text)`), failure counter (`app.count_recent_login_failures(text, interval)`), and trigger functions (`app.guard_last_active_admin()`, `app.audit_profile_changes()`, `app.enforce_audit_log_timestamp()`, `app.set_updated_at()`, `app.audit_module1_control_state()`).
- **`auth`**: Supabase-managed Auth schema (`auth.users`, `auth.uid()`, `auth.jwt()`). Stubbed only in isolated local PostgreSQL verification runs.

### Key Invariants
- **Idempotent, SQL-Editor safe DDL**: Zero `psql` meta-commands (`\c`, `\i`, `\dt`, etc.); safe to paste directly into the Supabase SQL Editor and re-run cleanly.
- **Last-active-admin guard**: Deleting, demoting, deactivating, or moving the last active `'admin'` of a tenant raises custom `SQLSTATE 'P0409'` (mapped to HTTP `409 Conflict` in the Go API) under an advisory transaction lock and `FOR UPDATE` row lock.
- **Audit trails**:
  - `INSERT`, `UPDATE`, and `DELETE` operations on `public.profiles` automatically emit rows into `public.audit_log` (`profile.created`, `profile.role_changed`, `profile.active_changed`, `profile.updated`, `profile.tenant_moved_out`/`in`, `profile.deleted`).
  - `INSERT` and `UPDATE` operations on `public.module1_control_states` automatically maintain `updated_at` (`trg_module1_control_states_set_updated_at`) and emit `control_state.created` / `control_state.updated` rows in `public.audit_log` (`trg_module1_control_states_audit`).
- **Per-tenant Module 1 control state (`public.module1_control_states`)**: Stores the serialized `AcadIQControlState` JSON object keyed by `tenant_id` (`SELECT, INSERT, UPDATE` only for `ssdf_app`; `DELETE` denied; `updated_by` constrained to `(tenant_id, updated_by)` in `public.profiles`).

---

## 2. Role Boundaries & Least Privilege

| Role | Attributes | Allowed Access | Explicitly Forbidden |
| :--- | :--- | :--- | :--- |
| **`ssdf_app`** | `LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS` | Go backend runtime role. `SELECT` on `tenants` and `role_permissions`; `SELECT, INSERT, UPDATE, DELETE` on `profiles`, `element_owners`, `guest_grants`; `SELECT, INSERT, UPDATE` on `module1_control_states`; `SELECT, INSERT` (append-only) on `login_events`, `audit_log`; `EXECUTE` on `app.current_tenant_id()`, `app.current_user_id()`, `app.is_owner_of(text)`, `app.count_recent_login_failures(text, interval)`. | **Never** owns tables/schemas/functions. Cannot bypass RLS (`NOBYPASSRLS`). Cannot mutate `role_permissions` or `tenants`, cannot `UPDATE`/`DELETE` `audit_log` or `login_events`, and cannot `DELETE` `module1_control_states`. Cannot `SELECT` `auth.users` or execute `public.custom_access_token_hook(jsonb)`. |
| **`authenticated`** | Supabase built-in | `SELECT` on own row only in `public.profiles` (`id = (select auth.uid())`). | Zero access to `tenants`, `role_permissions`, `element_owners`, `guest_grants`, `login_events`, `audit_log`, `module1_control_states`, schema `app`, or `custom_access_token_hook`. |
| **`anon`** | Supabase built-in | **Zero** table, sequence, or function grants. | All `public.*` tables, `app.*` functions, and `custom_access_token_hook`. |
| **`supabase_auth_admin`** | Supabase built-in | `SELECT` on `public.profiles` and `public.tenants` (via `profiles_supabase_auth_admin_select` and `tenants_supabase_auth_admin_select`) and `EXECUTE` on `public.custom_access_token_hook(jsonb)`. | Business writes or unrelated tables. |
| **`service_role`** | Supabase built-in | Supabase admin bypass role only. | **Never** used by Go API runtime queries or browser clients. |

### Per-Request Tenant Context (Go Backend)
The Go API connects as `ssdf_app` and sets transaction-local context at the start of every request transaction:

```sql
SELECT
  set_config('app.tenant_id', $1, true),
  set_config('app.user_id',   $2, true);
```

`app.current_tenant_id()` and `app.current_user_id()` read `app.tenant_id` / `app.user_id` first and fall back to `auth.jwt()` / `auth.uid()` when invoked via Supabase PostgREST.

---

## 3. Supabase Cloud Deployment Steps

### Step 1 — Run the Migration in Supabase SQL Editor
1. Open your Supabase project dashboard -> **SQL Editor**.
2. Paste the entire contents of [`db/0001_module1_supabase.sql`](./0001_module1_supabase.sql).
3. Click **Run**. Verify it completes with zero errors. (Re-running the script is safe due to idempotent DDL.)

### Step 2 — Set a Strong Password for `ssdf_app`
`db/0001_module1_supabase.sql` creates `ssdf_app` with placeholder password `'CHANGE_ME'` (never commit real passwords).

Immediately rotate the `ssdf_app` password in the Supabase SQL Editor:

```sql
ALTER ROLE ssdf_app WITH PASSWORD 'REPLACE_WITH_STRONG_GENERATED_PASSWORD';
```

Store that password only in your Go backend secret manager / `backend/.env` (`DATABASE_URL`).

### Step 3 — Create the First Auth User
1. Go to **Authentication > Users** in the Supabase Dashboard.
2. Click **Add user > Create new user** (or invite the first institutional administrator).
3. Copy the newly created user's **User UID** (`auth.users.id`) and **Email**.

### Step 4 — Bootstrap the First Tenant & Active Admin Profile
Run the commented bootstrap SQL block at the bottom of [`db/0001_module1_supabase.sql`](./0001_module1_supabase.sql) in the Supabase SQL Editor, substituting your tenant details and the `auth.users.id` UUID from Step 3:

```sql
BEGIN;

WITH new_tenant AS (
  INSERT INTO public.tenants (name, slug, tier, status)
  VALUES ('Example University', 'example-university', 'standard', 'active')
  RETURNING id
)
INSERT INTO public.profiles (id, tenant_id, full_name, email, role, active)
SELECT
  '00000000-0000-0000-0000-000000000000'::uuid, -- auth.users(id) UUID from Step 3
  new_tenant.id,
  'Initial Admin',
  'admin@example.edu',
  'admin'::public.app_role,
  true
FROM new_tenant;

COMMIT;
```

Notes:
- `slug` must match `^[a-z0-9-]{2,40}$`.
- Inserting into `public.profiles` automatically fires `trg_profiles_audit_changes` and records a `'profile.created'` row in `public.audit_log`.
- Seeding `public.module1_control_states` is optional at bootstrap; the Go API initializes baseline `AcadIQControlState` automatically per tenant on demand, or persists updates via `PUT /api/v1/admin/control-state`.

### Step 5 — Enable the Custom Access Token Auth Hook
1. In the Supabase Dashboard, navigate to **Authentication > Hooks**.
2. Under **Customize Access Token (JWT) Claims Hook**, select **Postgres function**.
3. Choose schema **`public`** and function **`custom_access_token_hook`**.
4. Save/Enable the hook.
5. Sign in as the bootstrapped admin user and decode the access token to confirm `claims.app_metadata.tenant_id` and `claims.app_metadata.role` are populated (or `403` `"Account is not active"` / `"Tenant is not active"` is returned for inactive/missing profiles or non-active tenants).

---

## 4. Unverified Items (`to test`)

Per Section 8 of [`db/CONTRACT.md`](./CONTRACT.md), the following items require live verification in the target environment:

1. **`FORCE ROW LEVEL SECURITY` compatibility (`to test`)**: Whether enabling `FORCE ROW LEVEL SECURITY` is safe alongside the Supabase SQL Editor `postgres` role and `SECURITY DEFINER` triggers (`app.guard_last_active_admin`, `app.audit_profile_changes`, `app.audit_module1_control_state`). Intentionally omitted until verified in the Supabase SQL Editor.
2. **Supavisor transaction-mode pooler + `set_config(..., true)` (`to test`)**: Behavior of transaction-local `set_config('app.tenant_id', ..., true)` and `set_config('app.user_id', ..., true)` through Supabase's transaction-mode pooler (port `6543`, where prepared statements are unsupported and `pgx` simple protocol is required).
3. **JWT signing method of the target Supabase project (`to test`)**: Asymmetric JWKS (`SUPABASE_JWKS_URL`) vs HS256 JWT verification in the Go backend, plus live `public.custom_access_token_hook` claim enrichment in Supabase Cloud.
4. **Default `role_permissions` matrix reconciliation (`to test`)**: Reconcile the seeded default `public.role_permissions` rows in [`db/0001_module1_supabase.sql`](./0001_module1_supabase.sql) against the finalized product requirements document before wiring Go RBAC checks.
