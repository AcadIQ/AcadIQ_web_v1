---
name: tenant-rls-pattern
description: Multi-tenant PostgreSQL Row Level Security pattern, Supabase role boundaries, and transaction-local tenant/user context rules for SSDF.
---

# Tenant RLS & Security Pattern (SSDF)

Every schema and security agent must enforce these rules:

1. **Multi-tier parity**: The identical schema and migrations run in Standard (shared Supabase), Dedicated (per-college project), and Private (self-hosted) tiers. Every tenant data table in `public` (except `tenants` and `role_permissions`) MUST include `tenant_id uuid NOT NULL`.
2. **Composite keys**: Expose `UNIQUE (tenant_id, id)` on tenant parent tables (`profiles`) so child tables (`element_owners`, `guest_grants`) enforce cross-tenant integrity via composite foreign keys `(tenant_id, user_id)`.
3. **App role boundary**:
   - The Go API connects as `ssdf_app` (`LOGIN NOBYPASSRLS`, not the owner of any table in `public` or `app`).
   - Browser clients (`authenticated`, `anon`) never read/write business data directly.
   - `REVOKE ALL` default privileges on all `public` tables, views, functions, and sequences from `anon`, `authenticated`, and `PUBLIC` before granting the explicit minimum.
   - `authenticated` may ONLY `SELECT` its own row in `public.profiles` (`id = (select auth.uid())`). `anon` receives zero table/function privileges.
4. **Transaction-local session context**:
   - Go sets `set_config('app.tenant_id', <uuid>, true)` and `set_config('app.user_id', <uuid>, true)` per request transaction.
   - Helpers `app.current_tenant_id()` and `app.current_user_id()` read transaction settings first, falling back to `auth.jwt()` / `auth.uid()`, and return `NULL` safely on missing/blank/invalid UUID strings.
5. **Policy template & performance**:
   - Enable `ALTER TABLE public.<table> ENABLE ROW LEVEL SECURITY;` on every table in `public`.
   - Wrap function calls in `(select ...)` inside RLS policies (e.g., `tenant_id = (select app.current_tenant_id())`) so Postgres evaluates initPlans once per statement.
   - Avoid self-joins to the source table inside RLS policies.
   - Specify both `USING (...)` and `WITH CHECK (...)` on mutable policies.
   - `FORCE ROW LEVEL SECURITY` is NOT enabled unconditionally until tested against the Supabase SQL Editor `postgres` role (mark as "to test").
6. **Custom Access Token Hook (`public.custom_access_token_hook(event jsonb)`)**:
   - `GRANT EXECUTE` ONLY to `supabase_auth_admin`; `REVOKE EXECUTE` from `authenticated`, `anon`, and `PUBLIC`.
   - Grant `SELECT` + explicit RLS policies for `supabase_auth_admin` on tables the hook reads (`public.profiles`, `public.tenants` if checked).
   - Never rely on `service_role` for application data queries.
