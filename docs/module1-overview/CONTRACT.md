# Module 01 — Institutional Overview Contract

Scope: `/dashboard`, `GET /api/v1/institutional/overview`, `/api/v1/submissions`.
Database: `public.data_items`, see [`db/CONTRACT.md`](../../db/CONTRACT.md). There are no separate
submission, framework, observation or settings tables.

## 1. Rules

- One college per database. All queries use `db.TxRunner.WithUserTx` (role `ssdf_app`, row level security, `app.user_id` set).
- The college name comes from `INSTITUTION_NAME` and the reporting cycle from `REPORTING_CYCLE`, both backend settings.
- Every figure is computed from entered values. No sample figures are shown.
- Text contrast is at least 4.5:1, numbers use `tabular-nums`, every chart has a table view, and every loading area has loading, error with Retry, and empty states.

## 2. API

Errors use `{"error":"<code>","message":"<text>"}`. All routes need a signed-in, active person who has set their own password.

### 2.1 `GET /api/v1/institutional/overview` (`read:record`, `read:report` or `read:snapshot`)

Nine top-level keys: `institution_name`, `brief_label`, `data_layer_status`, `reporting_cycle`, `last_updated`, `kpis`, `framework_readiness`, `key_observations`, `data_confidence_mix`, plus optional `is_empty_workspace`.

- `kpis`: three cards, `overall-readiness`, `verified-records`, `pending-review`.
- `framework_readiness`: the six frameworks (`NAAC`, `NIRF`, `ESG`, `AQAR`, `IQAC`, `GOVERNANCE`). The list and the target counts are constants in `backend/internal/overview/repository.go`. Score = verified items / target. `on_track` from 80, `watch` from 60, else `at_risk`.
- `data_confidence_mix`: counts and percentages of `verified`, `submitted`, `needs_review` and `draft`; zeros when nothing is entered.
- `key_observations`: always empty. The key is kept so that the response shape does not change.

### 2.2 `GET /api/v1/submissions` (permission: `read:record`)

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

### 2.3 `POST /api/v1/submissions` (permission: `write:record`)

Accepts existing `CreateSubmissionRequest` (`framework_code`/`framework`, `element_code`, `metric_label`, `metric_value`/`value`, `unit`, `reporting_period`, `evidence_note`/`notes`, plus optional `status`: `'draft'|'submitted'`, default `'submitted'`).
- Adds an entry to the item in `public.data_items` with `app.submit_entry`, and an `activity_log` row `submission.created`.
- Returns `201 Created` with `SubmissionRecord`.

### 2.4 `PATCH /api/v1/submissions/{id}/status` (permission: `verify:record` or role `admin`)

Request JSON (strict single JSON object):
```json
{
  "status": "verified | needs_review | rejected | submitted",
  "review_note": "optional explanation <= 1000 chars"
}
```
Rules:
- Requires `verify:record`, which only an admin has. An admin may verify any entry, including their own.
- `verified` requires `seen_at`; see the identity contract.
- Requires non-empty `review_note` when `status` is `needs_review` or `rejected` (`400 bad_request`).
- Sets `verified_by` and `verified_at = now()` on `verified`/`needs_review`/`rejected`; clears `verified_by`/`verified_at` if reopened to `submitted`.
- Writes `activity_log` event `submission.status_changed` with old/new status.
- Returns `200 OK` with updated `SubmissionRecord`. Returns `404 not_found` if `{id}` doesn't exist.

## 3. Frontend Module 01 Contract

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
7. `controlStore.ts` holds browser-local defaults for the module previews. It does not call the API.
