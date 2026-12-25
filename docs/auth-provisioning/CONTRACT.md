# AcadIQ Auth & Admin-Provisioned User Onboarding Contract (Single-University 3-Table Schema)

> **Database changed.** Module 1 now has three tables: `users` (with `is_admin`), `data_items` and `activity_log`. Where this document names `login_events`, `audit_log`, `password_reset_tokens`, `app_role`, `db/0001` or `/admin/control-state`, read [`db/CONTRACT.md`](../../db/CONTRACT.md) instead.

**Canonical Spec:** `docs/auth-provisioning/CONTRACT.md`  
**Status:** Active (Single-University / Users + Auth Security Core)  
**Target Stack:** PostgreSQL 15+ / Supabase Auth (`db/0001_module1_supabase.sql`), Go 1.26+ (`chi`, `pgx`), Next.js 16 + React 19 + Tailwind CSS v4.

Every SQL identifier, JSON field, HTTP status, error code, and state transition in this document is normative.

---

## 1. Error Envelope & Canonical Error Codes

All non-2xx JSON responses use:

```json
{
  "error": "<code>",
  "message": "<human-safe text>"
}
```

- `weak_password` (`400`) includes `"reasons": string[]`.
- `too_many_attempts` (`429`) includes `"retry_after_seconds": number`.

Error codes:
`invalid_credentials` (`401`), `unauthorized` (`401`), `bad_request` (`400`), `weak_password` (`400`), `human_verification_failed` (`403`), `temp_password_expired` (`403`), `password_change_required` (`403`), `account_inactive` (`403`), `forbidden` (`403`), `not_found` (`404`), `conflict` (`409`), `payload_too_large` (`413`), `too_many_attempts` (`429`), `upstream_error` (`502`), `service_unavailable` (`503`).

Non-fatal warning value in `warnings`: `"email_delivery_failed"`.

**Zero-Leak Rule:** Passwords, temporary passwords, `RESEND_API_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` MUST NEVER appear in any HTTP response, log line, error message, `audit_log.detail`, or test snapshot.

---

## 2. Database Schema & Functions (`db/0001_module1_supabase.sql`)

Single-university Auth & Security core: **3 tables**, **2 enums** in `public` (Module 1 domain tables such as `frameworks`, `dashboard_items`, `submissions` and multi-tenant `tenants` are omitted until Module 1 data persistence is added).

### 2.1 Destructive Reset Guard
Top of `db/0001_module1_supabase.sql` runs a `DO $$ ... $$` block guarded by `v_do_reset boolean := true;` that drops (`IF EXISTS ... CASCADE` in `public`):
- Tables: `tenants`, `profiles`, `users`, `role_permissions`, `element_owners`, `guest_grants`, `login_events`, `audit_log`, `frameworks`, `submissions`, `dashboard_items`, plus legacy tables (`module1_control_states`, `tenant_cycle_settings`, `framework_readiness`, `overview_kpis`, `executive_observations`, `data_confidence_metrics`, `module_rollouts`, `validation_gates`, `data_connectors`, `domain_owners`).
- All functions in schema `app` and `public.custom_access_token_hook(jsonb)`.
- Old enums in `public`: `app_role`, `tenant_tier`, `tenant_status`, `ownership_kind`, `login_result`, `permission_action`, `permission_resource`, `observation_severity`, `module_rollout_status`, `connector_status`, `validation_gate_mode`.
- Never touches schema `auth`. Zero `psql` meta-commands. Everything outside the reset block is idempotent.

### 2.2 Enums (2)
- `public.app_role`: `'admin'`, `'owner'`, `'reviewer'`, `'viewer'`, `'guest'`
- `public.login_result`: `'success'`, `'failure'`, `'locked'`, `'disabled'`

### 2.3 Tables (3)
1. `public.users`:
   - `id uuid NOT NULL` (`users_pkey PRIMARY KEY (id)`, FK `users_id_auth_users_fk` -> `auth.users(id) ON DELETE CASCADE`)
   - `full_name text NOT NULL CHECK (length(btrim(full_name)) BETWEEN 2 AND 120)`
   - `username text NULL CHECK (username IS NULL OR username ~ '^[a-z0-9_.-]{3,32}$')`
   - `email text NOT NULL CHECK (length(btrim(email)) > 0)`
   - `role public.app_role NOT NULL DEFAULT 'viewer'`
   - `is_admin boolean GENERATED ALWAYS AS (role = 'admin') STORED`
   - `is_apex_admin boolean NOT NULL DEFAULT false` (`CHECK (NOT is_apex_admin OR role = 'admin')`)
   - `active boolean NOT NULL DEFAULT true`
   - `must_change_password boolean NOT NULL DEFAULT true`
   - `temp_password_expires_at timestamptz NULL`
   - `invite_status text NOT NULL DEFAULT 'pending' CHECK (invite_status IN ('pending','sent','failed','accepted'))`
   - `invite_seq integer NOT NULL DEFAULT 0`
   - `password_changed_at timestamptz NULL`
   - `last_login_at timestamptz NULL`
   - `created_by uuid NULL` (`users_created_by_fk` -> `public.users(id) ON DELETE SET NULL`)
   - `created_at timestamptz NOT NULL DEFAULT now()`
   - `updated_at timestamptz NOT NULL DEFAULT now()`
   - Indexes:
     - `users_lower_email_uniq` UNIQUE ON `(lower(email))`
     - `users_lower_username_uniq` UNIQUE ON `(lower(username)) WHERE username IS NOT NULL`
     - `users_single_apex_admin_uniq` UNIQUE ON `((true)) WHERE is_apex_admin = true AND active = true`
     - `users_role_active_idx` ON `(role, active)`
     - `users_created_at_idx` ON `(created_at DESC)`
2. `public.login_events`:
   - `id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY`
   - `user_id uuid NULL` (`login_events_user_id_fk` -> `public.users(id) ON DELETE SET NULL`)
   - `email text NOT NULL CHECK (length(btrim(email)) > 0)`
   - `at timestamptz NOT NULL DEFAULT now()`
   - `ip inet NULL`
   - `result public.login_result NOT NULL`
   - Indexes: `login_events_email_at_idx (lower(email), at DESC)`, `login_events_ip_at_idx (ip, at DESC)`, `login_events_at_idx (at DESC)`
3. `public.audit_log`:
   - `id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY`
   - `actor_id uuid NULL`
   - `action text NOT NULL CHECK (length(btrim(action)) > 0)`
   - `target_type text NOT NULL CHECK (length(btrim(target_type)) > 0)`
   - `target_id text NOT NULL CHECK (length(btrim(target_id)) > 0)`
   - `detail jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(detail) = 'object')`
   - `at timestamptz NOT NULL DEFAULT now()`
   - Indexes: `audit_log_at_idx (at DESC)`, `audit_log_actor_idx (actor_id, at DESC)`, `audit_log_target_idx (target_type, target_id)`

### 2.4 Functions & Triggers (all `SET search_path = public, pg_temp`, except `app.current_user_id` with `public, auth, pg_temp`)
- `app.current_user_id() RETURNS uuid` (`STABLE`, `SECURITY INVOKER`)
- `app.current_is_admin() RETURNS boolean` (`STABLE`, `SECURITY INVOKER`): `EXISTS (SELECT 1 FROM public.users u WHERE u.id = app.current_user_id() AND u.active = true AND u.role = 'admin')`
- `app.guard_last_active_admin() RETURNS trigger` (`VOLATILE`, `SECURITY DEFINER`; trigger `trg_users_guard_last_admin` BEFORE UPDATE OR DELETE on `public.users`; raises `SQLSTATE 'P0409'`)
- `app.audit_user_changes() RETURNS trigger` (`VOLATILE`, `SECURITY DEFINER`; trigger `trg_users_audit_changes` AFTER INSERT OR UPDATE OR DELETE on `public.users`; emits `user.created`, `user.updated`, `user.role_changed`, `user.active_changed`, `user.deleted`)
- `app.enforce_audit_log_timestamp() RETURNS trigger` (`VOLATILE`, `SECURITY INVOKER`; unconditional `NEW.at := now()`)
- `app.set_updated_at() RETURNS trigger` (`VOLATILE`, `SECURITY INVOKER`) on `public.users`
- `app.resolve_login_email(p_identifier text) RETURNS text` (`STABLE`, `SECURITY DEFINER`, `EXECUTE` only `ssdf_app`): resolves active email or username for active users (`NULL` if missing/inactive)
- `app.lookup_login_account(p_identifier text) RETURNS TABLE (user_id uuid, email text, full_name text, role text, is_admin boolean, active boolean)` (`STABLE`, `SECURITY DEFINER`, `EXECUTE` only `ssdf_app`): resolves user by email or username regardless of `active` so `POST /auth/login` verifies password FIRST before evaluating `active` / `temp_expired`
- `app.count_recent_login_failures(p_email text, p_window interval DEFAULT interval '15 minutes') RETURNS bigint` (`STABLE`, `SECURITY DEFINER`, `EXECUTE` only `ssdf_app`; counts `'failure'`, `'disabled'`)
- `app.count_recent_login_failures_ip(p_ip inet, p_window interval DEFAULT interval '15 minutes') RETURNS bigint` (`STABLE`, `SECURITY DEFINER`, `EXECUTE` only `ssdf_app`; counts `'failure'`, `'disabled'`)
- `app.record_login_event(p_user uuid, p_email text, p_ip inet, p_result public.login_result) RETURNS void` (`VOLATILE`, `SECURITY DEFINER`, `EXECUTE` only `ssdf_app`)
- `app.touch_last_login(p_user uuid) RETURNS void` (`VOLATILE`, `SECURITY DEFINER`, `EXECUTE` only `ssdf_app`)
- `app.get_gate_state(p_user uuid) RETURNS TABLE (user_exists boolean, active boolean, must_change_password boolean, temp_expired boolean)` (`STABLE`, `SECURITY DEFINER`, `EXECUTE` only `ssdf_app`)
- `app.bootstrap_first_admin(p_user uuid, p_full_name text, p_email text, p_username text DEFAULT NULL) RETURNS void` (`VOLATILE`, `SECURITY DEFINER`, `EXECUTE` only `ssdf_app`): creates active admin (`is_apex_admin=true`, `must_change_password=false`, `invite_status='accepted'`); idempotent for same `p_user`; raises `P0409` if a different active admin already exists.
- `public.custom_access_token_hook(event jsonb) RETURNS jsonb` (`STABLE`, `SECURITY INVOKER`, `EXECUTE` only `supabase_auth_admin`): rejects (`403 "Account is not active"`) when missing/inactive; sets `claims.app_metadata.role` from DB.

### 2.5 Grants & RLS Policies
- `ssdf_app` on `public.users`: `SELECT`, `INSERT`, column-scoped `UPDATE (full_name, username, role, active, must_change_password, temp_password_expires_at, invite_status, invite_seq, password_changed_at, last_login_at, updated_at)`; NO `DELETE`.
- `ssdf_app` on `public.login_events`, `public.audit_log`: `SELECT`, `INSERT`.
- RLS policies on `public.users`:
  - `users_ssdf_select`: `FOR SELECT TO ssdf_app USING (true)`
  - `users_ssdf_insert`: `FOR INSERT TO ssdf_app WITH CHECK ((select app.current_is_admin()))`
  - `users_ssdf_update`: `FOR UPDATE TO ssdf_app USING (true) WITH CHECK (true)`
  - `users_authenticated_select`: `FOR SELECT TO authenticated USING (id = (select auth.uid()))`
  - `users_supabase_auth_admin_select`: `FOR SELECT TO supabase_auth_admin USING (true)`
- `authenticated`: `SELECT` on `public.users` only. `anon`: zero grants.

---

## 3. HTTP Endpoints & Middleware

### 3.1 Middleware & Headers
- Trusted-proxy client IP extraction (`TRUSTED_PROXY_CIDRS`).
- Security headers: `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Cache-Control: no-store` on `/api/v1/auth/*`.
- CORS: allow-list (`ALLOWED_ORIGIN`, wildcard `*` rejected when `ENV != "development"`), methods `GET, PUT, POST, PATCH, OPTIONS`.
- Authed chain: `Authenticate` -> `RequirePasswordChanged` -> per-route `RequireRole` / `RequirePermission`.

### 3.2 `POST /api/v1/auth/login` (public)
Request (strict JSON, 32 KiB cap): `{"identifier":"email-or-username","password":"...","turnstile_token":"..."}`  
Response `200`:
```json
{
  "access_token": "...",
  "refresh_token": "...",
  "expires_in": 3600,
  "token_type": "bearer",
  "must_change_password": true,
  "user": {
    "id": "uuid",
    "email": "alice@example.edu",
    "full_name": "Alice Doe",
    "role": "viewer",
    "is_admin": false
  }
}
```

### 3.3 `POST /api/v1/auth/change-password` (Bearer; allowed while gated)
Request (strict JSON, 32 KiB cap): `{"new_password":"..."}` -> `204 No Content`.

### 3.4 `GET /api/v1/auth/me` (Bearer; allowed while gated)
Response `200`:
```json
{
  "user_id": "uuid",
  "institution_name": "AcadIQ University",
  "full_name": "...",
  "username": "optional",
  "email": "...",
  "role": "viewer",
  "is_admin": false,
  "is_apex_admin": false,
  "active": true,
  "must_change_password": true,
  "temp_password_expires_at": "2026-12-12T14:00:00Z",
  "permissions": [{"action": "read", "resource": "record"}]
}
```

### 3.5 Admin User Provisioning (`/api/v1/admin/users`, gated + `RequireRole("admin")` + `RequirePermission("manage", "user")`)
- `POST /api/v1/admin/users` (`full_name`, `email`, `username?`, `role`, `is_admin?`) -> `201` `{"user": UserRecord, "invite": {"status": "sent|failed", "expires_at": "..."}, "warnings": ["email_delivery_failed"]?}`
- `GET /api/v1/admin/users?limit=50&cursor=...` -> `200` `{"items": UserRecord[], "next_cursor": "..."}`
- `PATCH /api/v1/admin/users/{id}` (`full_name?`, `role?`, `active?`) -> `200 UserRecord` (self role/active -> `400`, missing -> `404`, last-admin `P0409` -> `409`)
- `POST /api/v1/admin/users/{id}/resend-invite` -> `200` `{"invite": {"status": "sent|failed", "expires_at": "..."}, "warnings": ["email_delivery_failed"]?}`

### 3.6 Baseline Module 1 Routes (in-memory/defaults while Module 1 tables are omitted)
- `GET /api/v1/institutional/overview` -> `200` baseline/in-memory `GoOverviewResponseDTO`
- `GET /api/v1/admin/control-state` -> `200` baseline/in-memory `AcadIQControlState`
- `PUT /api/v1/admin/control-state` -> `200` persisted in-memory `AcadIQControlState`
- `GET /api/v1/submissions` / `POST /api/v1/submissions` -> `200` / `201` in-memory submissions

---

## 4. Temp Password, Mailer & Bootstrap CLI
- Temp password: 16 chars CSPRNG (`crypto/rand`), >=1 upper/lower/digit/symbol, excludes `0 O o 1 l I`.
- Mailer: Resend API, 5s timeout, 0 retries, `Idempotency-Key: invite-<user_id>-<invite_seq>`.
- Bootstrap CLI (`go run ./cmd/bootstrap-admin [--reset-password]`): uses `DATABASE_URL`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `BOOTSTRAP_ADMIN_EMAIL`, `BOOTSTRAP_ADMIN_PASSWORD`, `BOOTSTRAP_ADMIN_FULL_NAME`, `BOOTSTRAP_ADMIN_USERNAME`.

---

## 5. Environment Variables
Backend (`backend/.env.example`): `PORT`, `ENV`, `ALLOWED_ORIGIN`, `INSTITUTION_NAME`, `DATABASE_URL`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_JWKS_URL`, `SUPABASE_JWT_SECRET`, `SUPABASE_SERVICE_ROLE_KEY`, `TURNSTILE_SECRET_KEY`, `TRUSTED_PROXY_CIDRS`, `RESEND_API_KEY`, `RESEND_FROM_EMAIL`, `APP_LOGIN_URL`, `TEMP_PASSWORD_TTL=24h`, `LOGIN_MAX_FAILURES=5`, `LOGIN_LOCKOUT_WINDOW=15m`, `DB_QUERY_TIMEOUT=5s`, `BOOTSTRAP_ADMIN_EMAIL`, `BOOTSTRAP_ADMIN_PASSWORD`, `BOOTSTRAP_ADMIN_FULL_NAME`, `BOOTSTRAP_ADMIN_USERNAME`.

Frontend (`frontend/.env.example`): `NEXT_PUBLIC_API_BASE_URL`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `NEXT_PUBLIC_TURNSTILE_SITE_KEY`.
