# Module 01 — Institutional Overview Contract

Status: **FROZEN** (Single Source of Truth for Phase 1–4 Workers)  
Scope: **Module 01 only** (`Institutional Overview`, `/dashboard`, `/api/v1/institutional/overview`, `/api/v1/submissions`, `/api/v1/admin/control-state`, `/api/v1/admin/observations`). Modules 02–15 remain untouched.

---

## 1. Security & Architecture Rules

- Single-university deployment (uses the 3-table auth core from `db/0001_module1_supabase.sql`: `public.users`, `public.login_events`, `public.audit_log`).
- All database access from the Go API uses `db.TxRunner.WithUserTx(ctx, userID, ...)` (`ssdf_app` role with RLS enabled and `app.user_id` set).
- No hardcoded sample strings (such as legacy mock university names) in backend repositories or frontend components; default institution name comes from `institution_settings.institution_name` / `INSTITUTION_NAME` (`AcadIQ University`).
- UI/UX must satisfy `.agent/skills/impeccable/reference/craft-floor.md`:
  - Minimum 4.5:1 text contrast; brand tokens `#011F7B`, `#154CB3`, `#FFBA09`, `#F8FAFC`, `#FFFFFF`, `#0F172A`, `#64748B`, `#E2E8F0`.
  - No one-sided accent bars (`border-l-*`) on rounded cards, no eyebrow/kicker labels above headings, no emoji icons, no gradient headings.
  - All numbers use `tabular-nums`. Every chart (`recharts`) has an accessible Data Table toggle. All async regions have Skeleton loading, Error + Retry, and Empty states.

---

## 2. Database Schema Contract (`db/0002_module1_overview.sql`)

Additive, idempotent migration applied **after** `db/0001_module1_supabase.sql`. Never drops or alters `auth.*`, `public.users`, `public.login_events`, or `public.audit_log` columns/constraints.

Guard the sample-data block with a top-level `v_seed_sample_data boolean := true;` inside a `DO $$ ... END $$;` block so it can be toggled off cleanly.

### 2.1 Enums (`public`)

1. `public.submission_status`: `'draft'`, `'submitted'`, `'verified'`, `'needs_review'`, `'rejected'`
2. `public.observation_severity`: `'critical'`, `'warning'`, `'info'`
3. `public.observation_status`: `'open'`, `'acknowledged'`, `'resolved'`
4. `public.framework_status`: `'on_track'`, `'watch'`, `'at_risk'`

### 2.2 Tables (`public`)

All tables have `ENABLE ROW LEVEL SECURITY`, `GRANT SELECT` (plus `INSERT`/`UPDATE`/`DELETE` where noted) to `ssdf_app`, explicit `REVOKES` from `PUBLIC`/`anon`, and `app.set_updated_at()` triggers where `updated_at` exists.

1. **`public.institution_settings`** (singleton row `id = 1 CHECK (id = 1)`)
   - `id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1)`
   - `institution_name text NOT NULL DEFAULT 'AcadIQ University'`
   - `brief_label text NOT NULL DEFAULT 'Executive Brief'`
   - `reporting_cycle text NOT NULL DEFAULT 'AY 2025-26'`
   - `data_layer_status text NOT NULL DEFAULT 'SSDF LIVE'`
   - `auto_derive_kpis boolean NOT NULL DEFAULT true`
   - `updated_by uuid NULL REFERENCES public.users(id) ON DELETE SET NULL`
   - `created_at timestamptz NOT NULL DEFAULT now()`
   - `updated_at timestamptz NOT NULL DEFAULT now()`

2. **`public.frameworks`**
   - `id uuid PRIMARY KEY DEFAULT gen_random_uuid()`
   - `code text NOT NULL UNIQUE` (canonical short code: `NAAC`, `NIRF`, `ESG`, `AQAR`, `IQAC`, `GOVERNANCE`)
   - `name text NOT NULL`
   - `owning_unit text NOT NULL DEFAULT ''`
   - `target_elements integer NOT NULL DEFAULT 1 CHECK (target_elements > 0)`
   - `weight_pct numeric(5,2) NOT NULL DEFAULT 20.00 CHECK (weight_pct >= 0 AND weight_pct <= 100)`
   - `is_active boolean NOT NULL DEFAULT true`
   - `display_order integer NOT NULL DEFAULT 0`
   - `last_synced_at timestamptz NULL`
   - `created_at timestamptz NOT NULL DEFAULT now()`
   - `updated_at timestamptz NOT NULL DEFAULT now()`

3. **`public.submissions`**
   - `id uuid PRIMARY KEY DEFAULT gen_random_uuid()`
   - `submitted_by uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT`
   - `verified_by uuid NULL REFERENCES public.users(id) ON DELETE SET NULL`
   - `framework_code text NOT NULL REFERENCES public.frameworks(code) ON DELETE RESTRICT`
   - `element_code text NOT NULL`
   - `metric_label text NOT NULL`
   - `metric_value text NOT NULL`
   - `unit text NOT NULL DEFAULT ''`
   - `reporting_period text NOT NULL`
   - `evidence_note text NOT NULL DEFAULT ''`
   - `review_note text NOT NULL DEFAULT ''`
   - `status public.submission_status NOT NULL DEFAULT 'submitted'`
   - `verified_at timestamptz NULL`
   - `created_at timestamptz NOT NULL DEFAULT now()`
   - `updated_at timestamptz NOT NULL DEFAULT now()`
   - Partial/Composite Indexes:
     - `submissions_framework_status_created_idx (framework_code, status, created_at DESC)`
     - `submissions_submitted_by_created_idx (submitted_by, created_at DESC)`
     - `submissions_created_at_id_idx (created_at DESC, id DESC)`
   - Trigger: **`app.guard_submission_self_verification()`** BEFORE UPDATE — enforces 4-eyes integrity when changing `status` to `'verified'`: if `NEW.verified_by = OLD.submitted_by` and caller is not overriding via admin-only exception? Standard rule: **non-admin** cannot verify their own submission (`RAISE EXCEPTION USING ERRCODE = 'P0403', MESSAGE = 'cannot self-verify own submission'`); even better, enforce `verified_by <> submitted_by` unless caller is active `'admin'` **or** reject all self-verification consistently (Contract: only `reviewer` or `admin` can transition status to `verified`/`needs_review`/`rejected`; self-verification returns 403/409 unless disallowed — enforce cleanly: no user may set `status = 'verified'` on their own submission when there is another reviewer, OR simplest & clearest: disallow `NEW.verified_by = OLD.submitted_by` unconditionally in API + trigger when `status = 'verified'` except allow admin in single-admin bootstrap? Wait: let's enforce `reviewer`/`admin` can verify OTHER users' submissions; if `submitted_by == actor` and not `'admin'`, return 403; DB trigger rejects `status = 'verified'` when caller is neither `admin` nor `reviewer`). Wait—to keep E2E & single-admin demo simple: admins CAN verify any submission; `reviewer` CANNOT verify their own submission (`submitted_by = current_user_id()`). Enforce that exact rule!

4. **`public.executive_observations`**
   - `id uuid PRIMARY KEY DEFAULT gen_random_uuid()`
   - `severity public.observation_severity NOT NULL DEFAULT 'warning'`
   - `title text NOT NULL CHECK (length(btrim(title)) BETWEEN 2 AND 160)`
   - `description text NOT NULL DEFAULT ''`
   - `framework_tags text[] NOT NULL DEFAULT '{}'`
   - `owning_unit text NOT NULL DEFAULT ''`
   - `status public.observation_status NOT NULL DEFAULT 'open'`
   - `created_by uuid NULL REFERENCES public.users(id) ON DELETE SET NULL`
   - `resolved_by uuid NULL REFERENCES public.users(id) ON DELETE SET NULL`
   - `resolved_at timestamptz NULL`
   - `created_at timestamptz NOT NULL DEFAULT now()`
   - `updated_at timestamptz NOT NULL DEFAULT now()`
   - Index: `executive_observations_status_sev_idx (status, severity, created_at DESC)`

5. **`public.platform_modules`**
   - `id integer PRIMARY KEY` (`1..15`)
   - `code text NOT NULL UNIQUE` (`01..15`)
   - `slug text NOT NULL UNIQUE`
   - `title text NOT NULL`
   - `href text NOT NULL`
   - `status text NOT NULL CHECK (status IN ('live','queued','maintenance'))`
   - `owner text NOT NULL DEFAULT ''`
   - `notes text NOT NULL DEFAULT ''`
   - `updated_at timestamptz NOT NULL DEFAULT now()`

6. **`public.validation_gates`**
   - `level integer PRIMARY KEY CHECK (level BETWEEN 1 AND 10)`
   - `name text NOT NULL`
   - `cost_order text NOT NULL DEFAULT ''`
   - `rule text NOT NULL DEFAULT ''`
   - `example text NOT NULL DEFAULT ''`
   - `enabled boolean NOT NULL DEFAULT true`
   - `mode text NOT NULL CHECK (mode IN ('blocking','advisory'))`
   - `pass_rate_pct numeric(5,2) NOT NULL DEFAULT 100.00 CHECK (pass_rate_pct >= 0 AND pass_rate_pct <= 100)`
   - `updated_at timestamptz NOT NULL DEFAULT now()`

7. **`public.control_state_extensions`**
   - Stores non-Module-01 admin control state cleanly (`connectors jsonb`, `domain_owners jsonb`, `kpis_override jsonb`, `framework_overrides jsonb`) keyed by `id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1)` so `GET/PUT /api/v1/admin/control-state` round-trips cleanly across restarts without losing any existing fields.

### 2.3 Empirical SQL Views (`public`, `security_invoker = true`)

1. **`public.v_framework_readiness`**
   - Aggregates `public.frameworks f` LEFT JOIN `public.submissions s` (excluding `'draft'` / `'rejected'` for active denominators as documented below):
     - `verified_count`: `count(s.id) FILTER (WHERE s.status = 'verified')`
     - `submitted_count`: `count(s.id) FILTER (WHERE s.status = 'submitted')`
     - `needs_review_count`: `count(s.id) FILTER (WHERE s.status = 'needs_review')`
     - `rejected_count`: `count(s.id) FILTER (WHERE s.status = 'rejected')`
     - `total_count`: `count(s.id)`
     - `open_gaps_count`: `GREATEST(0, f.target_elements - count(DISTINCT s.element_code) FILTER (WHERE s.status = 'verified'))`
     - `score_pct`: `ROUND(LEAST(100.0, ((count(DISTINCT s.element_code) FILTER (WHERE s.status = 'verified'))::numeric / GREATEST(1, f.target_elements)::numeric) * 100.0), 1)`
     - `status`: `'on_track'` if `score_pct >= 80`, `'watch'` if `score_pct >= 60`, else `'at_risk'`
     - `last_synced_at`: `COALESCE(MAX(COALESCE(s.verified_at, s.created_at)), f.last_synced_at)`

2. **`public.v_data_confidence_mix`**
   - Computes live segment percentages across all non-rejected `public.submissions` (excluding `'rejected'` or counting all submissions cleanly — let's count all submissions partitioned into 4 mutually exclusive empirical buckets):
     - `verified`: `status = 'verified'` (`color = '#10B981'`, label `'Verified Data'`)
     - `submitted`: `status = 'submitted'` (`color = '#154CB3'`, label `'Submitted Pending Review'`)
     - `needs_review`: `status = 'needs_review'` (`color = '#F59E0B'`, label `'Needs Review'`)
     - `draft`: `status = 'draft'` (`color = '#64748B'`, label `'Draft / Unsubmitted'`)
     - When `total_submissions = 0`, returns percentages `0` and `element_count = 0` cleanly (never divides by zero).

3. **`public.v_overview_kpis`**
   - Computes real single-row summary metrics:
     - `overall_readiness_pct`: weighted average (or simple mean over `is_active = true` frameworks from `v_framework_readiness`)
     - `verified_submissions`: count of `submissions` with `status = 'verified'`
     - `total_submissions`: count of non-draft/all `submissions`
     - `pending_review_count`: count of `submissions` where `status IN ('submitted','needs_review')`
     - `open_observations_count`: count of `executive_observations` where `status = 'open'`
     - `critical_observations_count`: count of `executive_observations` where `status = 'open' AND severity = 'critical'`
     - `active_frameworks_count`: count of `frameworks` where `is_active = true`

---

## 3. Go Backend API Contract

Common rules:
- All errors use `{"error":"<code>","message":"<text>"}`.
- All handlers require authenticated active session passing `RequirePasswordChanged`.

### 3.1 `GET /api/v1/institutional/overview` (existing permission: `read:record | read:report | read:snapshot`)

Returns `overview.GoOverviewResponseDTO` (additive fields use `omitempty` so existing tests expecting the 9 original top-level keys when optional slices/flags aren't needed OR — IMPORTANT check `backend/internal/overview/handler_test.go` line 56!).
**CRITICAL COMPATIBILITY FINDING from `handler_test.go:56`:**
`TestDefaultOverviewToDTOContract` asserts `len(top) == 9` on `DefaultOverview().ToDTO()` (`institution_name`, `brief_label`, `data_layer_status`, `reporting_cycle`, `last_updated`, `kpis`, `framework_readiness`, `key_observations`, `data_confidence_mix`).
Therefore:
- Keep those exact **9** top-level JSON keys on `GoOverviewResponseDTO` (or omit empty optional keys ONLY if omitted in `DefaultOverview()`, wait: `len(top) == 9` passes if optional keys have `omitempty` and are unset on `DefaultOverview()`, OR keep all provenance inside existing fields / `FrameworkReadiness` optional fields `verified_count`, `submitted_count`, `needs_review_count`, `total_count`, `target_elements` AND `KeyObservation` optional `status`, `created_at`!).
- Even better: let's add optional `omitempty` provenance fields to `GoFrameworkReadinessDTO` (`target_elements`, `verified_count`, `pending_count`) and `GoKeyObservationDTO` (`status`, `created_at`) while keeping `DefaultOverview().ToDTO()` top-level keys = 9 (`institution_name`, `brief_label`, `data_layer_status`, `reporting_cycle`, `last_updated`, `kpis`, `framework_readiness`, `key_observations`, `data_confidence_mix`), and only add top-level `is_empty_workspace *bool` with `omitempty` if nil in `DefaultOverview()` (safe!).
- When `auto_derive_kpis = true` (default), `overview.PGRepository.GetOverview` queries PostgreSQL views `v_overview_kpis`, `v_framework_readiness`, `v_data_confidence_mix`, `executive_observations` (`status IN ('open','acknowledged')`), and `institution_settings`.
- All 4 KPI cards (`overall-readiness`, `verified-records`, `pending-review`, `open-observations`) are computed empirically from live DB rows.

### 3.2 `GET /api/v1/submissions` (permission: `read:record`)

Supports optional query params (backward compatible when omitted):
- `?framework=NAAC` (filter by `framework_code`)
- `?status=submitted` (filter by `status`: `draft|submitted|verified|needs_review|rejected`)
- `?q=<search>` (case-insensitive substring match against `element_code`, `metric_label`, `evidence_note`)
- `?limit=50` (1..200, default 50)
- `?cursor=<rfc3339nano>|<uuid>` (optional keyset pagination; returns `next_cursor` when more exist)

Response `200`:
```json
{
  "submissions": [
    {
      "id": "uuid",
      "submitted_by": "uuid",
      "submitted_by_name": "string",
      "submitted_by_username": "string?",
      "verified_by": "uuid?",
      "verified_by_name": "string?",
      "framework_code": "NAAC",
      "element_code": "2.2.2",
      "metric_label": "string",
      "metric_value": "string",
      "unit": "string",
      "reporting_period": "2025-26",
      "evidence_note": "string",
      "review_note": "string?",
      "status": "submitted|verified|needs_review|draft|rejected",
      "verified_at": "RFC3339?",
      "created_at": "RFC3339",
      "updated_at": "RFC3339?"
    }
  ],
  "total": 12,
  "next_cursor": "string?"
}
```
Note: Preserve non-nil slice `[]SubmissionRecord{}` when empty.

### 3.3 `POST /api/v1/submissions` (permission: `write:record`)

Accepts existing `CreateSubmissionRequest` (`framework_code`/`framework`, `element_code`, `metric_label`, `metric_value`/`value`, `unit`, `reporting_period`, `evidence_note`/`notes`, plus optional `status`: `'draft'|'submitted'`, default `'submitted'`).
- Persists row into `public.submissions` in `WithUserTx` and writes an `audit_log` entry `submission.created`.
- Returns `201 Created` with `SubmissionRecord`.

### 3.4 `PATCH /api/v1/submissions/{id}/status` (permission: `verify:record` or role `admin`)

Request JSON (strict single JSON object):
```json
{
  "status": "verified | needs_review | rejected | submitted",
  "review_note": "optional explanation <= 1000 chars"
}
```
Rules:
- Requires `verify:record` permission (held by `reviewer` and `admin`).
- 4-eyes guard: a `reviewer` who is NOT `admin` cannot set `status = "verified"` on their own submission (`403 forbidden`).
- Requires non-empty `review_note` when `status` is `needs_review` or `rejected` (`400 bad_request`).
- Sets `verified_by` and `verified_at = now()` on `verified`/`needs_review`/`rejected`; clears `verified_by`/`verified_at` if reopened to `submitted`.
- Writes `audit_log` event `submission.status_changed` with old/new status.
- Returns `200 OK` with updated `SubmissionRecord`. Returns `404 not_found` if `{id}` doesn't exist.

### 3.5 `GET /api/v1/admin/control-state` & `PUT /api/v1/admin/control-state`

- `GET`: returns `AcadIQControlState` hydrated from PostgreSQL (`institution_settings`, live `overview` from DB views/tables, `platform_modules`, `validation_gates`, `control_state_extensions`, and top 25 `audit_log` entries formatted as `AdminAuditEntry`).
- `PUT` (requires `admin` + `manage:user`): validates payload via `DecodeAndValidateControlState`, persists `institution_settings`, `platform_modules`, `validation_gates`, `control_state_extensions` cleanly inside `WithUserTx`, and writes an `audit_log` entry `control_state.updated`.

### 3.6 `POST / PATCH / DELETE /api/v1/admin/observations` (requires `admin` + `manage:user`)

- `POST /api/v1/admin/observations`: creates row in `public.executive_observations` + `audit_log` (`observation.created`) -> `201`.
- `PATCH /api/v1/admin/observations/{id}`: updates `severity`, `title`, `description`, `framework_tags`, `owning_unit`, or `status` (`open|acknowledged|resolved`, setting `resolved_by`/`resolved_at` when `resolved`) + `audit_log` -> `200`.
- `DELETE /api/v1/admin/observations/{id}`: deletes row + `audit_log` -> `204`.

---

## 4. Frontend Module 01 Contract

1. Remove runtime fallbacks to `OVERVIEW_MOCK_DATA` from `frontend/src/lib/api/overview.ts` and `frontend/src/app/dashboard/page.tsx`.
2. Remove `DEFAULT_PREVIEW_SUBMISSIONS` & localStorage fake arrays from `frontend/src/lib/api/submissions.ts`.
3. `DashboardShell.tsx`: replace hardcoded `"CHRIST (Deemed to be University), Bengaluru"` fallback and sidebar abbreviation special-case with generic dynamic fallback (`AcadIQ University`).
4. `InstitutionalOverviewView.tsx`:
   - Fetch live overview (`fetchInstitutionalOverview`) and live submissions (`listSubmissions`).
   - Show crisp skeleton cards during initial load; show clear error banner with Retry on failure; show guided empty state when `total_submissions === 0` or `framework_readiness` has 0 verified items.
   - Support Framework drill-down modal/drawer or inline detail panel showing exact numerator/denominator (`verified / target_elements`), open gaps, owning unit, and filtered submissions for that framework.
   - Include a live Refresh action and automatically refresh overview + submissions after creating or updating a submission's status.
5. Visualizations (`recharts` + Craft Floor compliance):
   - `DataConfidenceMixCard.tsx`: render `recharts` responsive stacked/donut or horizontal confidence visualization + toggle button (`Chart view` / `Table view`) showing counts and percentages with `tabular-nums`.
   - `FrameworkReadinessCard.tsx`: render `recharts` responsive bar chart + toggle button (`Chart view` / `Table view` / interactive framework rows) with drill-down inspection.
6. `DataSubmissionPanel.tsx`:
   - Add search (`q`), framework filter, status filter, CSV export button, and reviewer/admin inline status actions (`Verify`, `Flag Needs Review` with reason note) calling `PATCH /api/v1/submissions/{id}/status`.
   - Respect permissions cleanly (`write:record` for submit, `verify:record` for verify/flag, read-only banner for viewers/guests).
7. `controlStore.ts`: sync cleanly with `/api/v1/admin/control-state`, eliminate client-side override of live overview when server returns canonical `autoDeriveKpis` data, and preserve explicit loading/sync status.
