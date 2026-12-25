# AcadIQ Go Backend

Go (`1.26+`, `chi`, `pgx`) REST API and operator CLI powering single-university authentication, admin-provisioned user onboarding, RBAC/RLS isolation, institutional overview, ownership, and submissions.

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
- `internal/admin/` — Current session context (`GET /api/v1/auth/me`)
- `internal/submissions/` — Institutional submissions endpoints (`GET`/`POST /api/v1/submissions`, baseline in-memory repository)
- `internal/httpx/` — Strict JSON decoder (32 KiB cap, single object) and canonical error envelope writer

---

## HTTP Endpoints

- **Public:**
  - `GET /healthz`
  - `POST /api/v1/auth/login` — Turnstile + trusted-proxy IP lockout + Supabase password proxy + anti-enumeration + `activity_log` record
- **Authenticated (`Authenticate` -> `RequirePasswordChanged`):**
  - `GET /api/v1/auth/me` *(allowlisted while `must_change_password = true`)*
  - `POST /api/v1/auth/change-password` *(allowlisted while `must_change_password = true`; revokes other sessions via `logout?scope=others`)*
  - `GET /api/v1/institutional/overview`
  - `GET /api/v1/admin/users`, `POST /api/v1/admin/users`, `PATCH /api/v1/admin/users/{id}`, `POST /api/v1/admin/users/{id}/resend-invite`
  - `GET /api/v1/submissions`, `POST /api/v1/submissions`

---

## Deploying on Vercel

[`vercel.json`](./vercel.json) selects Vercel's Go server preset and runs it in Tokyo (`hnd1`), next to the database. In the Vercel project:

1. **Root Directory** `backend`, and a **Production Branch** that contains this code.
2. Add the settings from `.env.example`, except `ENV` (production is the default). `TURNSTILE_SECRET_KEY` is required, and `ALLOWED_ORIGIN` must start with `https://`.
3. Keep "Automatically expose System Environment Variables" on. The server uses `VERCEL=1` to read the client address from `X-Vercel-Forwarded-For`, and to finish the password reset email before it replies.
4. After changing a setting, redeploy, then open `/healthz`; it should show `"status":"ok"`.

## Environment Setup

Copy [`backend/.env.example`](./.env.example) to `backend/.env` and replace placeholder values (never commit `.env` or real secrets):

- **`DATABASE_URL`**: Connect as least-privilege role `ssdf_app` via Supavisor transaction-mode pooler (port `6543`).
- **`ENV`**: `development` | `staging` | `production`. When `ENV != "development"`, `TURNSTILE_SECRET_KEY` is required (fail-closed) and wildcard `*` in `ALLOWED_ORIGIN` is rejected.
- **`TRUSTED_PROXY_CIDRS`**: Comma-separated trusted proxy CIDRs for `X-Forwarded-For` parsing; leave empty to use `RemoteAddr` only. Not used on Vercel (see below).
- **`RESEND_API_KEY` & `RESEND_FROM_EMAIL`**: Used for invite emails. **Caveat:** Before custom domain SPF/DKIM/DMARC verification in Resend, `onboarding@resend.dev` only delivers to the Resend account owner's own verified email address; non-owner recipients fail delivery non-fatally (`invite_status = 'failed'`, `"warnings": ["email_delivery_failed"]`) until domain verification is complete and the admin triggers `resend-invite`.

### Optional settings

Set one only to change its default.

| Setting | Default |
|---|---|
| `PORT` | `8080` (Vercel sets its own) |
| `INSTITUTION_NAME` | `AcadIQ University` |
| `REPORTING_CYCLE` | `AY 2025-26`; the cycle values are shown and saved for |
| `APP_LOGIN_URL` | `/login` on the first `ALLOWED_ORIGIN` |
| `APP_RESET_URL` | `/auth/reset-password` on the `APP_LOGIN_URL` site |
| `SUPABASE_JWKS_URL` | worked out from `SUPABASE_URL` |
| `SUPABASE_JWT_SECRET` | empty; only for projects that still sign with HS256 |
| `TEMP_PASSWORD_TTL` | `24h` |
| `LOGIN_MAX_FAILURES` / `LOGIN_MAX_FAILURES_IP` | `5` per email / `50` per address |
| `LOGIN_LOCKOUT_WINDOW` | `10m` |
| `DB_QUERY_TIMEOUT` | `5s` |
| `TRUSTED_PROXY_CIDRS` | empty; for hosting behind your own proxy, not Vercel |
| `BOOTSTRAP_ADMIN_*` | only for `go run ./cmd/bootstrap-admin`; pass them when you run it |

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
