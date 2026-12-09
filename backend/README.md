# AcadIQ Go Backend

Reserved workspace for the **Go** backend service powering the AcadIQ Institutional Intelligence Platform.

## Planned Layout
- `cmd/server/` — HTTP server entrypoint, configuration, and router wiring
- `internal/overview/` — Module 01 Institutional Overview handlers, aggregation logic, and DTOs

## Planned API Contract (Phase 2)
- `GET /api/v1/institutional/overview` — Returns snake_case JSON matching `GoOverviewResponseDTO` defined in [`../frontend/src/types/institutional.ts`](../frontend/src/types/institutional.ts).
- Connect from the Next.js frontend by setting `NEXT_PUBLIC_API_BASE_URL` (e.g. `http://localhost:8080`).
