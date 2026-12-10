# AcadIQ Frontend Palette & Render/Caching Optimization Audit

**Target Workspace:** `c:\projects\AcadIQ_web_v1`  
**Primary Audit Scope:** `frontend/src/components/dashboard/**`, `frontend/src/components/ui/**`, `frontend/src/lib/admin/controlStore.ts`, `frontend/src/lib/api/overview.ts`, `frontend/src/app/dashboard/**`, `frontend/next.config.ts`  
**Audit Date:** 2026-12-10  
**Status:** Read-Only Audit (no frontend or backend source edits applied yet)

---

## 1. Canonical Brand Color Palette

Defined in [`frontend/src/app/globals.css`](file:///c:/projects/AcadIQ_web_v1/frontend/src/app/globals.css#L3-L24):

| Token | Hex | Role |
| :--- | :--- | :--- |
| `--brand-primary` | `#011F7B` | Primary Navy (sidebar, active controls, primary KPI values, headings/badges) |
| `--brand-blue` | `#154CB3` | Brand Blue (secondary accents, links, active nav highlight, focus rings) |
| `--brand-gold` | `#FFBA09` | Accent Gold (CTAs, active indicators, watch accents) |
| `--background` | `#F8FAFC` | Page canvas background |
| `--surface` | `#FFFFFF` | Card / header / input surfaces (`white`) |
| `--foreground` | `#0F172A` | Primary body / heading text |
| `--text-muted` | `#64748B` | Secondary / metadata text |
| `--border-subtle` | `#E2E8F0` | Card borders, dividers, track backgrounds |

Semantic status badges (`On Track` / `Watch` / `At Risk` and `emerald` / `amber` / `red` equivalents):
- `On Track` / `Growing` / `Improving` currently use brand navy/blue (`#154CB3` / `#011F7B`).
- `Watch` currently uses brand gold (`#FFBA09` / `#0F172A`).
- `At Risk` / `Declining` / `Critical` currently use Tailwind `rose-*` instead of a standardized `red-*` / semantic danger token (and mix `rose-600`, `rose-700`, and `rose-800` across components).

---

## 2. Color & Palette Deviations (`dashboard/**` & `ui/**`)

### 2.1 Off-Palette Colors & Inconsistent Semantic Danger Tokens

| File & Line | Current Token / Value | Context | Finding / Recommendation |
| :--- | :--- | :--- | :--- |
| [`StatusBadge.tsx:45-46`](file:///c:/projects/AcadIQ_web_v1/frontend/src/components/ui/StatusBadge.tsx#L45-L46) | `bg-rose-50 text-rose-800 border-rose-200`, `bg-rose-600` | `at_risk` badge pill and dot | Uses `rose-*` (`rose-800` text) instead of standardized semantic `red-*` (or `#DC2626` / `red-700` / `red-50` / `red-200`) token. |
| [`StatusBadge.tsx:50-51`](file:///c:/projects/AcadIQ_web_v1/frontend/src/components/ui/StatusBadge.tsx#L50-L51) | `bg-rose-50 text-rose-800 border-rose-200`, `bg-rose-600` | `declining` badge pill and dot | Same `rose-*` divergence as `at_risk`. |
| [`FrameworkReadinessCard.tsx:12`](file:///c:/projects/AcadIQ_web_v1/frontend/src/components/dashboard/overview/FrameworkReadinessCard.tsx#L12) | `bg-rose-600` | `PROGRESS_BAR_CLASSES.at_risk` | Uses `rose-600`; align with semantic `At Risk` / `red-*` danger token. |
| [`FrameworkReadinessCard.tsx:207`](file:///c:/projects/AcadIQ_web_v1/frontend/src/components/dashboard/overview/FrameworkReadinessCard.tsx#L207) | `bg-rose-600` | Legend dot (`At risk < 60%`) | Uses `rose-600`; align with semantic `At Risk` / `red-*` danger token. |
| [`KeyObservationsCard.tsx:44`](file:///c:/projects/AcadIQ_web_v1/frontend/src/components/dashboard/overview/KeyObservationsCard.tsx#L44) | `bg-rose-50 text-rose-700 border-rose-200` | `SEVERITY_BADGE_CONFIG.critical` | Uses `rose-700` (diverges from `rose-800` in `StatusBadge.tsx:45`) and `rose-*` instead of semantic `red-*`. |
| [`ObservationsTab.tsx:37`](file:///c:/projects/AcadIQ_web_v1/frontend/src/components/dashboard/admin/ObservationsTab.tsx#L37) | `bg-rose-50 text-rose-700 border-rose-200` | `SEVERITY_PILL.critical` | Duplicates `KeyObservationsCard.tsx:44` `rose-700` instead of sharing a semantic status token. |
| [`ObservationsTab.tsx:289`](file:///c:/projects/AcadIQ_web_v1/frontend/src/components/dashboard/admin/ObservationsTab.tsx#L289) | `hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700` | Delete observation button hover | Uses `rose-*` instead of semantic destructive `red-*` hover classes. |
| [`Card.tsx:28`](file:///c:/projects/AcadIQ_web_v1/frontend/src/components/ui/Card.tsx#L28) | `shadow-[0_1px_3px_rgba(15,23,42,0.04)]` | Base card elevation | Hardcoded `rgba(15,23,42,0.04)` literal (derived from `#0F172A`); extract to a CSS variable / Tailwind shadow utility. |
| [`InstitutionalOverviewView.tsx:49`](file:///c:/projects/AcadIQ_web_v1/frontend/src/components/dashboard/overview/InstitutionalOverviewView.tsx#L49) | `shadow-[0_1px_3px_rgba(15,23,42,0.04)]` | Top metadata strip | Duplicates raw `rgba(15,23,42,0.04)` literal outside `Card.tsx`. |
| [`AdminControlCenterView.tsx:94`](file:///c:/projects/AcadIQ_web_v1/frontend/src/components/dashboard/admin/AdminControlCenterView.tsx#L94) | `shadow-[0_1px_3px_rgba(15,23,42,0.04)]` | Top command bar | Duplicates raw `rgba(15,23,42,0.04)` literal outside `Card.tsx`. |

### 2.2 Unvalidated Dynamic Color Pass-Through & Test Fixtures

| File & Line | Current Token / Value | Context | Finding / Recommendation |
| :--- | :--- | :--- | :--- |
| [`DataConfidenceMixCard.tsx:107`](file:///c:/projects/AcadIQ_web_v1/frontend/src/components/dashboard/overview/DataConfidenceMixCard.tsx#L107) | `stroke={segment.color}` | Donut SVG `<circle>` stroke | Renders arbitrary `segment.color` from API/DTO with no palette allowlist or fallback. |
| [`DataConfidenceMixCard.tsx:184`](file:///c:/projects/AcadIQ_web_v1/frontend/src/components/dashboard/overview/DataConfidenceMixCard.tsx#L184) | `style={{ backgroundColor: segment.color }}` | Legend color dot | Same unvalidated pass-through of `segment.color`. |
| [`KpisReadinessTab.tsx:323, 340`](file:///c:/projects/AcadIQ_web_v1/frontend/src/components/dashboard/admin/KpisReadinessTab.tsx#L323) | `style={{ backgroundColor: seg.color }}` | Confidence distribution bar & dot | Same unvalidated pass-through; map `segment.id` (`verified` -> `#011F7B`, `needs_review` -> `#FFBA09`, `unverified` -> `#64748B`) or validate against brand palette. |
| [`overview.test.ts:100, 183`](file:///c:/projects/AcadIQ_web_v1/frontend/src/lib/api/overview.test.ts#L100) | `color: "#CBD5E1"` | Test fixture `unverified` segment | Uses off-palette Slate-300 (`#CBD5E1`) instead of `#64748B`. |

### 2.3 Arbitrary Brand-Alpha Modifiers & Backdrop Notes (`dashboard/**` & `ui/**`)

All remaining colors in `dashboard/**` and `ui/**` derive from the 8 canonical hexes or `white`, though several use non-standard Tailwind v4 opacity percentages (`bg-[#011F7B]/6`, `bg-[#011F7B]/8`, `bg-[#154CB3]/6`, `bg-[#154CB3]/8`, `bg-[#FFBA09]/18`, `bg-white/12`, `text-white/65`) and [`SidebarNav.tsx:202`](file:///c:/projects/AcadIQ_web_v1/frontend/src/components/dashboard/SidebarNav.tsx#L202) uses `bg-[#0F172A]/60 backdrop-blur-[1px]` on the mobile drawer backdrop (acceptable for modal scrim, not a wipeout curtain). Consolidating repeated tint/border combinations into CSS variables or `@theme` utility tokens will improve consistency.

### 2.4 Out-of-Scope Reference: Landing & Marketing Components

While outside `dashboard/**` and `ui/**`, [`frontend/src/app/page.tsx`](file:///c:/projects/AcadIQ_web_v1/frontend/src/app/page.tsx), [`Navbar.tsx`](file:///c:/projects/AcadIQ_web_v1/frontend/src/components/Navbar.tsx), [`HeroWorkedExample.tsx`](file:///c:/projects/AcadIQ_web_v1/frontend/src/components/HeroWorkedExample.tsx), [`FrameworkCrosswalk.tsx`](file:///c:/projects/AcadIQ_web_v1/frontend/src/components/FrameworkCrosswalk.tsx), [`ArchitectureAndValidation.tsx`](file:///c:/projects/AcadIQ_web_v1/frontend/src/components/ArchitectureAndValidation.tsx), [`EffortAndGovernance.tsx`](file:///c:/projects/AcadIQ_web_v1/frontend/src/components/EffortAndGovernance.tsx), [`ModulesGrid.tsx`](file:///c:/projects/AcadIQ_web_v1/frontend/src/components/ModulesGrid.tsx), and [`acadiqData.ts`](file:///c:/projects/AcadIQ_web_v1/frontend/src/data/acadiqData.ts) extensively use default Tailwind `slate-*`, `blue-*`, `indigo-*`, and `emerald-*` classes rather than the AcadIQ `#011F7B` / `#154CB3` / `#FFBA09` palette. Align those in a separate marketing-surface pass if full-app brand parity is required.

---

## 3. Render, Caching & Allocation Hotspots

### 3.1 Caching & Multi-Tenant Security Hotspots (High Priority)

1. **Cross-Tenant ISR Cache Bleed — [`frontend/src/lib/api/overview.ts:127-132`](file:///c:/projects/AcadIQ_web_v1/frontend/src/lib/api/overview.ts#L127-L132)**
   - `fetch(endpoint, { headers: { Accept: "application/json" }, next: { revalidate: 60 } })` shares a 60-second Next.js Data Cache entry across all users/tenants and omits `Authorization: Bearer <token>`.
   - Once wired to the authenticated Go API (`GET /api/v1/institutional/overview`), shared caching will leak Tenant A's institutional data to Tenant B and serve stale metrics for up to 60s after `PUT /api/v1/admin/control-state`.
   - **Fix:** Replace `next: { revalidate: 60 }` with `cache: "no-store"` and pass per-session `Authorization: Bearer <jwt>`.
2. **Silent Mock Fallback Masking Auth/Backend Failures — [`frontend/src/lib/api/overview.ts:134-146`](file:///c:/projects/AcadIQ_web_v1/frontend/src/lib/api/overview.ts#L134-L146)**
   - Both `!response.ok` (including `401`/`403`/`500`) and `catch` silently return `OVERVIEW_MOCK_DATA` even when `NEXT_PUBLIC_API_BASE_URL` is set, hiding authentication failures and backend outages.
   - **Fix:** Only use `OVERVIEW_MOCK_DATA` when `NEXT_PUBLIC_API_BASE_URL` is explicitly unset (or in explicit offline/demo mode); surface `401`/`403` and network failures explicitly.
3. **Global `cacheComponents: true` Interaction — [`frontend/next.config.ts:5-6`](file:///c:/projects/AcadIQ_web_v1/frontend/next.config.ts#L5-L6)**
   - `cacheComponents: true` and `partialPrefetching: true` require authenticated server routes (`/dashboard`, `/dashboard/admin`, `/dashboard/[module]`) to read request-scoped cookies/headers (or `connection()`) so Next.js does not prerender/cache tenant-specific shells globally.

### 3.2 State Store, Storage I/O & React Purity Hotspots (`controlStore.ts`)

1. **Impure Side Effects Inside React `setState` Updater — [`controlStore.ts:468-502`](file:///c:/projects/AcadIQ_web_v1/frontend/src/lib/admin/controlStore.ts#L468-L502)**
   - `commitState` calls `writeStoredControlState(nextState)` (`JSON.stringify` + `localStorage.setItem` + `window.dispatchEvent(new CustomEvent(...))`) **and** `setHasPersistedOverrides(true)` inside `setState((prev) => ...)`.
   - Under React 19 StrictMode double-invocation, updater side effects execute twice per interaction, triggering redundant `localStorage` serialization, duplicate `CustomEvent` broadcasts, and re-entrant `syncFromStorage` reads.
2. **Duplicate Hook State & Redundant `localStorage` + `JSON.parse` Fan-Out — [`controlStore.ts:429-461`](file:///c:/projects/AcadIQ_web_v1/frontend/src/lib/admin/controlStore.ts#L429-L461)**
   - `useAcadIQControlState()` is called independently by `DashboardShell` ([`DashboardShell.tsx:31`](file:///c:/projects/AcadIQ_web_v1/frontend/src/components/dashboard/DashboardShell.tsx#L31)), `InstitutionalOverviewView` (via `useSyncedOverviewData`, [`InstitutionalOverviewView.tsx:42`](file:///c:/projects/AcadIQ_web_v1/frontend/src/components/dashboard/overview/InstitutionalOverviewView.tsx#L42)), `ModuleWorkspaceView` ([`ModuleWorkspaceView.tsx:45`](file:///c:/projects/AcadIQ_web_v1/frontend/src/components/dashboard/ModuleWorkspaceView.tsx#L45)), and `AdminControlCenterView` ([`AdminControlCenterView.tsx:59`](file:///c:/projects/AcadIQ_web_v1/frontend/src/components/dashboard/admin/AdminControlCenterView.tsx#L59)).
   - Every mount allocates a full `createDefaultControlState()` clone, then immediately runs `readStoredControlState()` (`localStorage.getItem` + `JSON.parse` + a second `createDefaultControlState()` + `updateFrameworkStatuses()`). Every mutation dispatches `acadiq-control-state-changed`, causing every mounted consumer to re-read and re-parse `localStorage` from scratch.
   - **Fix:** Replace per-hook `useState` + `CustomEvent` fan-out with a shared `useSyncExternalStore` singleton store (or React Context provider in `DashboardShell`) with a single cached snapshot.
3. **Unconditional Default Clone on Every Read — [`controlStore.ts:341`](file:///c:/projects/AcadIQ_web_v1/frontend/src/lib/admin/controlStore.ts#L341)**
   - `readStoredControlState()` calls `createDefaultControlState()` unconditionally before checking whether `parsed` already supplies all arrays.
4. **Keystroke-Level Synchronous Recalculation & Serialization — [`controlStore.ts:463-504`](file:///c:/projects/AcadIQ_web_v1/frontend/src/lib/admin/controlStore.ts#L463-L504)**
   - Every single-character `<input>` change in Admin tabs triggers `updateFrameworkStatuses` + `normalizeConfidenceMix` + `recomputeDerivedKpis` + `JSON.stringify` + `localStorage.setItem`. When wired to `PUT /api/v1/admin/control-state`, writes must be debounced/batched rather than firing an HTTP `PUT` on every keystroke.
5. **Over-Broad Subscription in `useSyncedOverviewData` & `DashboardShell` — [`controlStore.ts:585-590`](file:///c:/projects/AcadIQ_web_v1/frontend/src/lib/admin/controlStore.ts#L585-L590), [`DashboardShell.tsx:31-38`](file:///c:/projects/AcadIQ_web_v1/frontend/src/components/dashboard/DashboardShell.tsx#L31-L38)**
   - `DashboardShell` subscribes to the full `AcadIQControlState` object only to read `institutionName` and `dataLayerStatus`, and `useSyncedOverviewData` subscribes to the full state (including `modules`, `validationGates`, `connectors`, `auditLog`) only to return `state.overview`.

### 3.3 Missing Memoization & Per-Render Allocations (`dashboard/**`)

| File & Lines | Hotspot | Impact | Recommended Fix |
| :--- | :--- | :--- | :--- |
| [`DataConfidenceMixCard.tsx:31-57`](file:///c:/projects/AcadIQ_web_v1/frontend/src/components/dashboard/overview/DataConfidenceMixCard.tsx#L31-L57) | Unmemoized `slices` SVG `dashLength`/`offset` reduction and segment lookups | Recomputes donut geometry on every `hoveredId` mouseenter/mouseleave/focus change | Wrap `slices` and `defaultSegment` in `useMemo([segments])`. |
| [`DataConfidenceMixCard.tsx:119-130, 164-172`](file:///c:/projects/AcadIQ_web_v1/frontend/src/components/dashboard/overview/DataConfidenceMixCard.tsx#L119-L130) | Inline per-segment event handler closures inside `.map()` | Allocates 14 new closure functions on every hover state change | Use `data-segment-id` or memoized handler factory (`useCallback`). |
| [`FrameworkReadinessCard.tsx:20-35`](file:///c:/projects/AcadIQ_web_v1/frontend/src/components/dashboard/overview/FrameworkReadinessCard.tsx#L20-L35) | `new Intl.DateTimeFormat(...)` inside `formatSyncedTimestamp()` | Instantiates a new ICU `DateTimeFormat` object per expanded row per render | Hoist a module-level `SYNC_TIMESTAMP_FORMATTER` singleton. |
| [`InstitutionalOverviewView.tsx:17-32`](file:///c:/projects/AcadIQ_web_v1/frontend/src/components/dashboard/overview/InstitutionalOverviewView.tsx#L17-L32) | `new Intl.DateTimeFormat(...)` inside `formatUpdatedTimestamp()` | Re-instantiates `DateTimeFormat` on every render | Hoist a module-level `UPDATED_TIMESTAMP_FORMATTER` singleton. |
| [`SystemCycleTab.tsx:40-53`](file:///c:/projects/AcadIQ_web_v1/frontend/src/components/dashboard/admin/SystemCycleTab.tsx#L40-L53) | `new Intl.DateTimeFormat(...)` inside `formatShortTime()` | Instantiates **15** `DateTimeFormat` objects (8 audit rows + 7 connectors) on every keystroke/render | Hoist a module-level `SHORT_TIME_FORMATTER` singleton. |
| [`SystemCycleTab.tsx:234`](file:///c:/projects/AcadIQ_web_v1/frontend/src/components/dashboard/admin/SystemCycleTab.tsx#L234) | Unmemoized `state.connectors.filter(...)` | Scans connectors on every render | Memoize with `useMemo([state.connectors])`. |
| [`KeyObservationsCard.tsx:60-63`](file:///c:/projects/AcadIQ_web_v1/frontend/src/components/dashboard/overview/KeyObservationsCard.tsx#L60-L63) | Unmemoized `observations.filter(...)` | Re-filters observations on every render | Wrap in `useMemo([observations, activeFilter])`. |
| [`AdminControlCenterView.tsx:82-89, 291`](file:///c:/projects/AcadIQ_web_v1/frontend/src/components/dashboard/admin/AdminControlCenterView.tsx#L82-L89) | Unmemoized KPI `.find()`, `liveModulesCount`, `activeGatesCount`, `ADMIN_TABS.find()` | Recomputes derived counts on every tab switch, reset confirm, or toast dismiss | Wrap derived counts in `useMemo`; use a lookup `Record<AdminTabId, string>` for tab labels. |
| [`AdminControlCenterView.tsx:295-515`](file:///c:/projects/AcadIQ_web_v1/frontend/src/components/dashboard/admin/AdminControlCenterView.tsx#L295-L515) | Inline arrow props passed to all 5 Admin tab components | Breaks referential equality of tab props on every parent render | Extract `useCallback` handlers or pass `commitState` + `React.memo` on tab components. |
| [`ModulesOwnersTab.tsx:55-64`](file:///c:/projects/AcadIQ_web_v1/frontend/src/components/dashboard/admin/ModulesOwnersTab.tsx#L55-L64) | Unmemoized `filteredModules` and `liveCount` | Re-filters all 15 modules on every parent update | Wrap in `useMemo([modules, normalizedQuery])` and `useMemo([modules])`. |
| [`KpiSummaryStrip.tsx:49-90`](file:///c:/projects/AcadIQ_web_v1/frontend/src/components/dashboard/overview/KpiSummaryStrip.tsx#L49-L90) | Unmemoized trend/subtext normalization inside `.map()` | Re-runs regex/trim comparisons per render | Memoize derived `KpiCardProps` list with `useMemo([kpis])`. |
