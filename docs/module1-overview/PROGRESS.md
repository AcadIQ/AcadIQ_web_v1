# Module 01 — Institutional Overview Progress Board

| Phase | Task / Agent | Owned Paths | Status | Notes |
| --- | --- | --- | --- | --- |
| 0 | Orchestrator: Contract & Progress Freeze | `docs/module1-overview/CONTRACT.md`, `docs/module1-overview/PROGRESS.md` | DONE | Frozen against existing `overview`, `submissions`, `admin`, and `auth` contracts |
| 1 | `db-module1-architect` | `db/0002_module1_overview.sql`, `db/tests/03_module1_overview_contracts.sql`, `db/tests/run_tests.ps1`, `db/README.md` | DONE | Schema, 3 views, 4-eyes trigger, RLS, seed block; all DB contract tests pass |
| 2A | `go-overview-dev` | `backend/internal/overview/**` | DONE | Empirical `PGRepository` reading DB views & settings; `internal/overview` tests pass |
| 2B | `go-submissions-dev` | `backend/internal/submissions/**` | DONE | `PGRepository`, filters, keyset cursor, `UpdateStatus` + 4-eyes check; tests pass |
| 2C | `go-admin-dev` | `backend/internal/admin/**` | DONE | PG control-state repo + observation CRUD + audit_log writes; `internal/admin` tests pass |
| 3A | `ui-primitives-dev` | `frontend/src/components/ui/**` | DONE | `EmptyState`, `SkeletonCard`, `ChartTableToggle`, `ErrorBanner`, craft-floor polish (12 tests pass) |
| 3B | `frontend-overview-dev` | `frontend/src/types/institutional.ts`, `frontend/src/lib/api/{overview,submissions}.ts`, `frontend/src/components/dashboard/overview/**`, `frontend/src/app/dashboard/**` | DONE | Removed mocks, added Recharts + Table toggles, drill-down, filters, CSV export, verify/flag (41 tests pass) |
| 3C | `frontend-control-dev` | `frontend/src/lib/admin/controlStore.ts`, `frontend/src/lib/admin/controlStore.test.ts`, `frontend/src/components/dashboard/DashboardShell.tsx` | DONE | Server-synced store, empirical preservation, removed hardcoded university name (17 tests pass) |
| 4 | Orchestrator: Integration & E2E Verification | `backend/cmd/server/main.go`, `backend/cmd/server/main_test.go`, `backend/e2e/**` | DONE | Wired PG repos, new routes, CORS DELETE; all DB/Go/Frontend checks pass |
