# AcadIQ Frontend (Next.js 16 + React 19)

Next.js 16 (App Router, React 19, TypeScript, Tailwind CSS v4) web application for the AcadIQ Institutional Intelligence Platform.

---

## Key Routes & Auth Flow

- `/login` (and `/`) — `AuthPortalView`: Single-university institutional sign-in portal backed by the 3-table auth model (`public.users`, `public.login_events`, `public.audit_log`), Cloudflare Turnstile widget (`TurnstileWidget`), and Go login proxy integration (`POST /api/v1/auth/login`). Public self-signup and self-service password reset are intentionally excluded.
- Forced First-Login Password Reset — When `must_change_password` is `true` (on `/login` or guarded routes inside `DashboardShell`), `ChangePasswordView` gates access and enforces the S2 password policy before calling `POST /api/v1/auth/change-password`.
- `/dashboard` — **Module 01: Institutional Overview** (`InstitutionalOverviewView`) + data submission panel (`DataSubmissionPanel`).
- `/dashboard/[module]` — Registered platform modules (`01–15`).
- `/dashboard/admin` — **Platform Control Center** (`AdminControlCenterView`), including institutional cycle settings, KPIs, framework readiness, observations, module rollouts, validation gates, and **Users** (`UsersTab`) for admin-provisioned onboarding and Resend invite management (`POST /api/v1/admin/users`, `PATCH /api/v1/admin/users/{id}`, `POST /api/v1/admin/users/{id}/resend-invite`).

---

## Environment Setup

Copy [`frontend/.env.example`](./.env.example) to `frontend/.env.local`:

- `NEXT_PUBLIC_API_BASE_URL` — Go backend base URL (e.g. `http://localhost:8080`)
- `NEXT_PUBLIC_SUPABASE_URL` — Supabase project URL
- `NEXT_PUBLIC_SUPABASE_ANON_KEY` — Browser-safe Supabase Anon / Publishable key (`public.users` RLS locks down `anon` with zero grants and restricts `authenticated` to reading its own row only)
- `NEXT_PUBLIC_TURNSTILE_SITE_KEY` — Cloudflare Turnstile site key (optional in local dev; required in staging/production)

Never place `SUPABASE_SERVICE_ROLE_KEY`, `RESEND_API_KEY`, `TURNSTILE_SECRET_KEY`, or `DATABASE_URL` in `NEXT_PUBLIC_*` variables.

---

## Development

```powershell
cd frontend
npm install
npm run dev
```

Open `http://localhost:3000/login` to authenticate or `http://localhost:3000/dashboard` for Module 01 (`Institutional Overview`).

---

## Verification

```powershell
cd frontend
npm test
npx tsc --noEmit
npm run lint
npm run build
```
