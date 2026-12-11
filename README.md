# AcadIQ Institutional Intelligence Platform

Monorepo organized into three primary directories:

- [`frontend/`](./frontend) — Next.js 16 (App Router, React 19, TypeScript, Tailwind CSS v4) web interface implementing the institutional sign-in portal (`/login`, `/`), forced first-login password change flow, **Module 01: Institutional Overview** (`/dashboard`), Platform Control Center & User Provisioning (`/dashboard/admin`), and navigation shell for Modules `01–15`.
- [`backend/`](./backend) — Go (`1.26+`, `chi`, `pgx`) REST API and `bootstrap-admin` CLI powering authentication proxying, Turnstile human verification, brute-force lockout, forced first-login password reset, admin user provisioning + Resend invite delivery, RBAC/RLS enforcement, institutional overview, control state, and submissions.
- [`db/`](./db) — PostgreSQL 15+ / Supabase Cloud schema (`db/0001_module1_supabase.sql`), database contract (`db/CONTRACT.md`), and RLS/contract test suite (`db/tests/run_tests.ps1`).

Canonical contracts:
- [`docs/auth-provisioning/CONTRACT.md`](./docs/auth-provisioning/CONTRACT.md) — Auth, login proxy, password policy, admin provisioning, mailer, and env contract
- [`docs/auth-provisioning/SECURITY.md`](./docs/auth-provisioning/SECURITY.md) — STRIDE threat model, S1–S12 controls, and residual risk mitigations
- [`db/CONTRACT.md`](./db/CONTRACT.md) — Single-university 3-table, 2-enum PostgreSQL schema (`public.users`, `public.login_events`, `public.audit_log`), grants, triggers, and RLS policy contract

---

## Architecture & Authentication Flow

1. **Admin-Provisioned Onboarding (No Self-Signup):**
   - Public self-registration is disabled. Initial apex admin setup runs via the operator CLI (`go run ./cmd/bootstrap-admin` in `backend/`).
   - Admins create institutional users via `POST /api/v1/admin/users` (gated by `RequireRole("admin")` and `RequirePermission("manage", "user")`).
   - The backend generates a 16-character CSPRNG temporary password (`crypto/rand`, TTL configured via `TEMP_PASSWORD_TTL`, default `24h`), provisions the user in Supabase Auth and `public.users`, and sends an invite email via Resend (`Idempotency-Key: invite-<user_id>-<invite_seq>`).
   - **Resend Sender Caveat:** Before verifying custom domain SPF/DKIM/DMARC records in Resend, Resend's sandbox sender (`onboarding@resend.dev`) only delivers to the Resend account owner's own verified email address. Email delivery failure is non-fatal (`invite_status = 'failed'`, `"warnings": ["email_delivery_failed"]`), temp passwords are never displayed in UI/API responses, and admins can re-issue invites via `POST /api/v1/admin/users/{id}/resend-invite` while `must_change_password = true` and `active = true`.
2. **Go Login Proxy, Turnstile & Lockout (`POST /api/v1/auth/login`):**
   - Validates Cloudflare Turnstile token using the client IP extracted under `TRUSTED_PROXY_CIDRS` (`RemoteAddr` only when empty; rightmost untrusted `X-Forwarded-For` hop when peer is in a trusted CIDR).
   - Enforces sliding-window lockout (`LOGIN_MAX_FAILURES=5`, `LOGIN_LOCKOUT_WINDOW=15m`) across both identifier and client IP before calling Supabase, and performs constant-work anti-enumeration for unknown identifiers.
   - Proxies password verification to Supabase Auth, checks `app.get_gate_state` (`active`, `temp_expired`), and logs every outcome (`success`, `failure`, `locked`, `disabled`) to `public.login_events`.
3. **Forced First-Login Password Reset (`RequirePasswordChanged`):**
   - Authenticated routes run `Authenticate` -> `RequirePasswordChanged` -> `RequireRole` / `RequirePermission`.
   - Users with `must_change_password = true` are gated to `GET /api/v1/auth/me` and `POST /api/v1/auth/change-password` (`403 password_change_required` elsewhere; `403 temp_password_expired` on all routes if TTL elapsed).
   - `POST /api/v1/auth/change-password` enforces the S2 password policy (12–128 chars, no control chars, excludes email local-part/username and common passwords, must differ from current), clears `must_change_password`, writes `user.password_changed` to `public.audit_log`, and revokes other sessions via `POST /auth/v1/logout?scope=others`.
4. **RBAC & PostgreSQL RLS:**
   - `PGPermissionChecker` verifies live DB `active` status and role in `public.users` against the Go RBAC matrix (`admin`, `owner`, `reviewer`, `viewer`, `guest`).
   - All user/audit queries execute inside `db.WithUserTx` as least-privilege role `ssdf_app` (`NOBYPASSRLS`, column-level `UPDATE`, no `DELETE` on `public.users`) with transaction-local `app.user_id` GUC; Module 1 overview/control-state/submissions routes currently serve baseline/in-memory defaults until Module 1 domain tables are added.

---

## Environment Setup

1. **Database:** Apply [`db/0001_module1_supabase.sql`](./db/0001_module1_supabase.sql), rotate the `ssdf_app` password, configure Supabase Auth settings per [`db/README.md`](./db/README.md), and bootstrap your first admin with `backend/cmd/bootstrap-admin`.
2. **Backend (`backend/.env`):** Copy [`backend/.env.example`](./backend/.env.example) to `backend/.env` and populate placeholders (`INSTITUTION_NAME`, `DATABASE_URL` via Supavisor pooler port `6543`, `SUPABASE_*`, `TURNSTILE_SECRET_KEY`, `TRUSTED_PROXY_CIDRS`, `RESEND_API_KEY`, `RESEND_FROM_EMAIL`, `APP_LOGIN_URL`).
3. **Frontend (`frontend/.env.local`):** Copy [`frontend/.env.example`](./frontend/.env.example) to `frontend/.env.local` and set `NEXT_PUBLIC_API_BASE_URL`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, and `NEXT_PUBLIC_TURNSTILE_SITE_KEY`.

---

## Quick Start

```powershell
# 1. Start Go API (from backend/)
cd backend
go run ./cmd/server

# 2. Start Next.js UI (from frontend/)
cd frontend
npm install
npm run dev
```

Open `http://localhost:3000/login` to sign in, or `http://localhost:3000/dashboard` for Module 01 (`Institutional Overview`).

---

## Verification Commands

### Backend (`backend/`)
```powershell
cd backend
go test ./...
go vet ./...
```

### Frontend (`frontend/`)
```powershell
cd frontend
npm test
npx tsc --noEmit
npm run lint
npm run build
```

### Database (`db/`)
```powershell
pwsh -File db/tests/run_tests.ps1
```
