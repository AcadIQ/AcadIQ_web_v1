# Workspace Analysis Report (`db/notes/analysis.md`)

**Target Workspace:** `c:\projects\AcadIQ_web_v1`  
**Scope:** Existing repository structure, conflicts with Module 1 PostgreSQL/Supabase schema requirements (Sections 2 & 3), and integration risks.

---

## 1. Existing Repository Structure

- **Root**
  - `.gitignore` — Ignores Node/Next.js artifacts (`node_modules/`, `.next/`, `out/`, `build/`, `coverage/`), Go binaries/tests (`backend/bin/`, `*.exe`, `*.out`, `*.test`), **`.env*`** (line 32), and `.impeccable/` runtime files.
  - `README.md` — Documents the monorepo split into `frontend/` (Next.js 16) and `backend/` (Go `1.26+` reserved workspace).
  - `src/app/globals.css` — Leftover root CSS file predating the `frontend/` and `backend/` split (commit `6934925`); not referenced by `frontend/`.
- **`frontend/` (Next.js 16.4.6 / React 19.3.0 / TypeScript / Tailwind CSS v4 / Vitest)**
  - `next.config.ts` enables `cacheComponents: true` and `partialPrefetching: true`.
  - Implements the marketing landing page (`src/app/page.tsx`), **Module 01: Institutional Overview** (`src/app/dashboard/page.tsx`), and static placeholder pages for Modules `02–15` (`src/app/dashboard/[module]/page.tsx` driven by `src/data/modulesRegistry.ts`).
  - `src/lib/api/overview.ts` fetches `GET ${NEXT_PUBLIC_API_BASE_URL}/api/v1/institutional/overview` with `next: { revalidate: 60 }` and falls back to `OVERVIEW_MOCK_DATA` (`src/data/overviewMock.ts`) when `NEXT_PUBLIC_API_BASE_URL` is unset or the request fails.
  - **No Supabase SDK, auth middleware, login flow, or `.env*` files exist in `frontend/`.**
- **`backend/` (Go Scaffold)**
  - Contains only `backend/README.md`, `backend/cmd/server/.gitkeep`, and `backend/internal/overview/.gitkeep`.
  - **No `go.mod`, `.go` source files, SQL/migration files, or `.env*` files exist yet.**
  - `backend/README.md` defines the Phase 2 contract for `GET /api/v1/institutional/overview` returning snake_case JSON matching `GoOverviewResponseDTO` (`frontend/src/types/institutional.ts`).
- **`db/`**
  - **Does not exist yet.** No `.sql` migrations, schema parts, seeds, tests, or `CONTRACT.md` exist anywhere in the repository.
- **`.claude/` (currently untracked in git)**
  - Contains skills (`schema-conventions`, `tenant-rls-pattern`, `verify-schema`) and agent specs (`repo-analyst`, `schema-architect`, `rls-security-engineer`, `seed-engineer`, `test-engineer`, `docs-engineer`, `adversarial-reviewer`) defining Module 1 SSDF schema standards.
- **`.agent/` & `.agents/`**
  - `.agent/skills/impeccable/` (frontend UI/design skill pack) and `.agents/hooks.json` (PostToolUse/Stop hook calling `..\.agent\skills\impeccable\scripts\impeccable.cmd`).

---

## 2. Conflicts with Module 1 Schema Requirements (Sections 2 & 3)

| Area | Finding | Severity | Details |
| :--- | :--- | :--- | :--- |
| **`.gitignore` vs. `.env.example`** | `.gitignore` line 32 contains `.env*` with **no negation rule**. | **High** | Git will ignore `frontend/.env.example` and `backend/.env.example` created by `docs-engineer` unless `!.env.example` is added to `.gitignore` (or files are force-added). |
| **Next.js caching vs. multi-tenant auth** | `frontend/src/lib/api/overview.ts` uses `next: { revalidate: 60 }` without auth headers, and `next.config.ts` enables `cacheComponents: true`. | **Medium (Phase 2)** | Does not block SQL schema creation, but once Supabase Auth + Go API are wired, shared 60s ISR caching on authenticated tenant data would risk cross-tenant cache bleed. |
| **Supabase Auth role/schema assumptions** | Repo has zero Supabase config, `auth` schema, or JWT wiring yet. | **Low / Clean Slate** | No conflicting `public` tables or auth triggers exist. `custom_access_token_hook`, `ssdf_app` (`LOGIN NOBYPASSRLS`), `anon`/`authenticated` lock-downs, and `supabase_auth_admin` grants can be built cleanly. Local non-Supabase Postgres test runs will require an `auth` schema/function/role stub. |
| **Frontend domain-owner terminology** | `frontend/src/data/acadiqData.ts` (`DOMAIN_OWNERS`) and Module 12 copy reference generic unit names (`Registrar Office`, `Human Resources`, `IQAC Coordinator`). | **Info** | UI/mock copy only; no conflict with `profiles.role`, `role_permissions`, `element_owners`, or `guest_grants`, though `role_permissions` defaults should be reconciled with product requirements before Go RBAC wiring. |

---

## 3. Risks & Recommended Adjustments

1. **Update `.gitignore` for example env files (Required before committing docs):**
   - Add `!.env.example` immediately after `.env*` in `.gitignore` so `frontend/.env.example` and `backend/.env.example` are tracked without exposing real `.env` / `.env.local` files.
2. **Keep `anon` / `authenticated` locked down as frontend integrates Supabase:**
   - When adding `@supabase/supabase-js` / `@supabase/ssr` to `frontend/` in Phase 2, browser clients should only authenticate with Supabase Auth (receiving JWTs enriched by `public.custom_access_token_hook`) and optionally read their own `public.profiles` row (`id = (select auth.uid())`), sending Bearer tokens to the Go API rather than querying `public.*` business tables directly.
3. **Disable shared fetch caching on authenticated API calls in Phase 2:**
   - Replace `next: { revalidate: 60 }` in `frontend/src/lib/api/overview.ts` with uncached/per-session requests once `Authorization` JWTs and per-tenant context (`app.tenant_id`, `app.user_id`) are enforced in `backend/`.
4. **Go backend DB role & transaction context enforcement:**
   - When bootstrapping `backend/go.mod` and DB pools, connect strictly as `ssdf_app` (never `postgres` or `service_role` for tenant queries) and wrap every request in a transaction that executes `set_config('app.tenant_id', ..., true)` and `set_config('app.user_id', ..., true)`.
5. **Housekeeping notes (non-blocking):**
   - Root `src/app/globals.css` is a stale pre-split remnant; avoid placing new code under root `src/`.
   - `.agents/hooks.json` invokes `..\.agent\skills\impeccable\scripts\impeccable.cmd` (a relative path assuming `frontend/` as cwd); unrelated to `db/`.
   - All Module 1 database artifacts should live cleanly under `db/` (`db/CONTRACT.md`, `db/parts/*.sql`, `db/migrations/0001_module1_identity.sql`, `db/tests/*.sql`, `db/notes/*.md`, `db/README.md`).
