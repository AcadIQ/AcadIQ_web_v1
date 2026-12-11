# AcadIQ Go Backend

Go (`1.26+`, `chi`, `pgx`) REST API and operator CLI powering single-university authentication, admin-provisioned user onboarding, RBAC/RLS isolation, institutional overview, control state, and submissions.

Canonical specification:
- [`../docs/auth-provisioning/CONTRACT.md`](../docs/auth-provisioning/CONTRACT.md)

---

## Package Layout

- `cmd/server/` — HTTP server entrypoint, security headers, CORS allowlist, `ClientIPMiddleware`, router wiring, and `/healthz`
- `cmd/bootstrap-admin/` — Operator CLI for provisioning the initial active Apex Admin (supports `--reset-password`, 10s context timeout, warns if password < 12 chars)
- `internal/config/` — Strict environment variable loading and production fail-closed checks
- `internal/db/` — `pgxpool` setup (`QueryExecModeSimpleProtocol` for Supavisor port `6543`) and `WithUserTx` transaction-local GUC helper
- `internal/auth/` — Login proxy (`POST /api/v1/auth/login`), Turnstile verifier, trusted-proxy client IP extraction (`TRUSTED_PROXY_CIDRS`), brute-force lockout, JWT verifier (JWKS + HS256), `RequirePasswordChanged` gate, S2 password policy (`commonpw.go`, `password.go`), `POST /api/v1/auth/change-password`, and `PGPermissionChecker` (live `public.users` + canonical Go RBAC matrix)
- `internal/users/` — Admin user provisioning (`POST /api/v1/admin/users`), keyset pagination (`GET /api/v1/admin/users`), user updates (`PATCH /api/v1/admin/users/{id}`), invite resend (`POST /api/v1/admin/users/{id}/resend-invite`), and 16-char CSPRNG temp password generator (`tempgen.go`)
- `internal/mailer/` — Resend transactional email client (`POST https://api.resend.com/emails`, 5s timeout, 0 retries, `Idempotency-Key`, HTML escaping, zero-leak error handling)
- `internal/overview/` — Module 01 Institutional Overview handler (`GET /api/v1/institutional/overview`, baseline in-memory repository)
- `internal/admin/` — Current session context (`GET /api/v1/auth/me`) and baseline in-memory control state (`GET`/`PUT /api/v1/admin/control-state`)
- `internal/submissions/` — Institutional submissions endpoints (`GET`/`POST /api/v1/submissions`, baseline in-memory repository)
- `internal/httpx/` — Strict JSON decoder (32 KiB cap, single object) and canonical error envelope writer

---

## HTTP Endpoints

- **Public:**
  - `GET /healthz`
  - `POST /api/v1/auth/login` — Turnstile + trusted-proxy IP lockout + Supabase password proxy + anti-enumeration + `login_events` audit
- **Authenticated (`Authenticate` -> `RequirePasswordChanged`):**
  - `GET /api/v1/auth/me` *(allowlisted while `must_change_password = true`)*
  - `POST /api/v1/auth/change-password` *(allowlisted while `must_change_password = true`; revokes other sessions via `logout?scope=others`)*
  - `GET /api/v1/institutional/overview`
  - `GET /api/v1/admin/control-state`, `PUT /api/v1/admin/control-state`
  - `GET /api/v1/admin/users`, `POST /api/v1/admin/users`, `PATCH /api/v1/admin/users/{id}`, `POST /api/v1/admin/users/{id}/resend-invite`
  - `GET /api/v1/submissions`, `POST /api/v1/submissions`

---

## Environment Setup

Copy [`backend/.env.example`](./.env.example) to `backend/.env` and replace placeholder values (never commit `.env` or real secrets):

- **`DATABASE_URL`**: Connect as least-privilege role `ssdf_app` via Supavisor transaction-mode pooler (port `6543`).
- **`ENV`**: `development` | `staging` | `production`. When `ENV != "development"`, `TURNSTILE_SECRET_KEY` is required (fail-closed) and wildcard `*` in `ALLOWED_ORIGIN` is rejected.
- **`TRUSTED_PROXY_CIDRS`**: Comma-separated trusted proxy CIDRs for `X-Forwarded-For` parsing; leave empty to use `RemoteAddr` only.
- **`RESEND_API_KEY` & `RESEND_FROM_EMAIL`**: Used for invite emails. **Caveat:** Before custom domain SPF/DKIM/DMARC verification in Resend, `onboarding@resend.dev` only delivers to the Resend account owner's own verified email address; non-owner recipients fail delivery non-fatally (`invite_status = 'failed'`, `"warnings": ["email_delivery_failed"]`) until domain verification is complete and the admin triggers `resend-invite`.

---

## Bootstrap & Run

1. Bootstrap the active apex admin (use real values in your shell, never commit them):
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
2. Start the HTTP API server:
   ```powershell
   cd backend
   go run ./cmd/server
   ```

---

## Verification

```powershell
cd backend
go test ./...
go vet ./...
```
