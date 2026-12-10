---
name: verify-schema
description: Runnable 10-point verification checklist for Module 1 PostgreSQL schema, RLS isolation, triggers, hooks, and schema gate.
---

# Schema Verification Checklist

Execute against a real PostgreSQL instance (with Supabase `auth` stub if running outside Supabase CLI/Docker) using role switching (`SET LOCAL ROLE ssdf_app`, `SET LOCAL ROLE authenticated`, `SET LOCAL ROLE anon`) and `PERFORM set_config('app.tenant_id', ..., true)` inside transactions. Record every item as **PASS**, **FAIL**, or **NOT RUN** with the exact command/output.

1. **Idempotency**: Run `0001_module1_identity.sql` twice against the same database; verify second execution exits cleanly with 0 errors (or document any intentional restriction).
2. **Cross-tenant isolation (`ssdf_app`, Tenant A vs Tenant B)**: With two tenants A and B, users, and ownership rows; as `ssdf_app` with `app.tenant_id = A`:
   - `SELECT`, `UPDATE`, `DELETE` targeting B's rows affect 0 rows.
   - `INSERT` with B's `tenant_id` raises RLS violation (`42501`).
3. **Missing tenant context (`ssdf_app`, unset/empty `app.tenant_id`)**: Queries on all tenant tables return 0 rows (and inserts fail RLS).
4. **Browser role isolation (`authenticated` & `anon`)**:
   - As `authenticated` with `auth.uid()` = User A1: `SELECT` on `profiles` returns ONLY A1's row; `SELECT` on `tenants`, `element_owners`, `guest_grants`, `login_events`, `audit_log`, `role_permissions` is denied (`42501`).
   - As `anon`: zero access to all tables and helper/hook functions.
5. **Role immutability & least privilege (`ssdf_app`)**:
   - Cannot `INSERT`/`UPDATE`/`DELETE` `role_permissions`.
   - Cannot `UPDATE`/`DELETE` `audit_log`.
   - Cannot `SELECT` `auth.users`.
6. **Last-admin guard**:
   - Demoting, deactivating (`active = false`), or deleting the sole active admin of a tenant raises custom `SQLSTATE` (documented in `CONTRACT.md`, e.g. `P0409` / `23500`-free custom code mapped to HTTP 409).
   - With two active admins, demoting/deactivating one succeeds.
7. **Audit triggers**:
   - Creating a profile, changing `role`, or changing `active` automatically inserts an `audit_log` row with `actor_id = app.current_user_id()`.
8. **Custom Access Token Hook (`public.custom_access_token_hook`)**:
   - Active user returns JSON with `claims.app_metadata.tenant_id` and `claims.app_metadata.role`.
   - Inactive or missing profile returns `{"error": {"http_code": 403, "message": "Account is not active"}}`.
   - `authenticated` and `anon` cannot execute the hook (`42501`).
9. **Element ownership & temporal validity (`element_owners` + `app.is_owner_of`)**:
   - Second open-ended (`valid_to IS NULL`) `kind = 'owner'` for the same `(tenant_id, element_code)` fails (`23505`).
   - Adding a `deputy` alongside an active `owner` succeeds.
   - `app.is_owner_of(element_code)` returns `true` only within `[valid_from, valid_to]` (inclusive) in the current tenant, `false` outside or for other tenants.
10. **Schema gate query (`db/tests/99_schema_gate.sql`)**:
    - Verifies every table in `public` except `tenants` and `role_permissions` has a `tenant_id` column, `relrowsecurity = true`, and policies covering `SELECT`, `INSERT`, `UPDATE`, `DELETE` (or documented append-only exceptions for `audit_log` and `login_events`).
