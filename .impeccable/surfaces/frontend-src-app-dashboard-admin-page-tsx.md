---
version: 1
slug: "frontend-src-app-dashboard-admin-page-tsx"
primary_target: "frontend/src/app/dashboard/admin/page.tsx"
related_targets: []
---

# Surface Brief: Admin Control Center (`/dashboard/admin`)

- **Mode:** Operate
- **Audience & Job:** University IQAC coordinators and platform administrators controlling institutional metadata, overview KPIs, framework readiness scores, data confidence counts, key observations, module rollout states (01–15), domain owners, 5-level validation gates, and intake connectors in one place.
- **Persistence:** Live browser `localStorage` (`acadiq_control_state_v1`) synced across `/dashboard`, `/dashboard/[module]`, and `/dashboard/admin` with baseline reset and JSON export.

## Direction contract

- **THESIS:** Unified command-and-configuration surface where every institutional metric, validation gate, connector, and module status edited by an admin propagates immediately to the live Overview Dashboard and module pages. Refuses disconnected settings forms that do nothing.
- **OWN-WORLD:** Inherited AcadIQ Brand Color Palette — `#011F7B` Primary Blue rail/headers/active pills, `#154CB3` Brand Blue links/icons/secondary buttons, `#FFBA09` Accent Gold CTAs/attention badges/highlights, `#F8FAFC` canvas, `#FFFFFF` cards, `#0F172A` primary text, `#64748B` muted metadata, `#E2E8F0` hairlines, IBM Plex Sans + JetBrains Mono `tabular-nums`.
- **STORY:** Admin inspects live platform posture at a glance, switches across five focused operational tabs (System & Cycle, KPIs & Readiness, Observations & Signals, Modules & Owners, 5-Level Validation), adjusts values or triggers a sync sweep, sees immediate audit feedback, and jumps to `/dashboard` to see changes live.
- **FIRST VIEWPORT:** Inside `DashboardShell`, a command strip (`Run Validation & Sync` gold CTA, `Export Config`, `View Live Overview`, `Reset to Baseline`) sits above a 4-stat live posture bar and a 5-tab control workspace opening directly on `System & Cycle` controls and active connectors.
- **FORM:** Tabbed Command Center inside `DashboardShell` (position 1 on Operate control surfaces; `seed:45363a86b13a1f14`).
- **FINISH:** unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance.
