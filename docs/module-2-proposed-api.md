# Module 2 (Element Registry & Data Dictionary) — Proposed API & Schema Notes (for Surya)

> **Status:** `backend/` and `db/` were NOT modified. All endpoints below are **PROPOSED** and currently mocked in `frontend/src/lib/mock/module2MockServer.ts` (strictly disabled in production builds).

---

## 1. Security Issue Found in `backend/internal/auth/middleware.go`

- `canonicalRolePermissions` in `backend/internal/auth/middleware.go` currently grants `read` on `element` to **`admin`, `reviewer`, and `viewer`**, and **does NOT grant `read` on `element` to `owner`**.
- **Module 2 Requirement:** Only **`admin`** and **`owner`** may access Module 2 (`owner` has read-only access to assigned attributes); **`reviewer`, `viewer`, and `guest` must be refused**.
- **Action Required:** Before real attribute data is served, `middleware.go` must grant `owner` scoped `read` on `element` (for assigned attributes only) and deny `reviewer` and `viewer` access to Module 2 attribute endpoints. Hiding UI links alone does not enforce API authorization.

---

## 2. Database Schema Gaps (`db/CONTRACT.md` vs Module 2)

1. **`data_items` couples `framework` and `code` on the item itself:**
   - Currently `public.data_items` has `(id, framework, code, title, unit, active, owners, entries, created_at, updated_at)` with `UNIQUE (framework, code)`.
   - Module 2 stores each institutional **attribute** once (with no framework in its name) and maps it to multiple report formats (`NIRF 2025`, `NAAC`, etc.) with each format's own code/metric number.
2. **Missing attribute metadata columns:**
   - `plain_definition` (`text`), `group` (`text`), `value_type` (`text`), `allowed_range` (`text`), `time_rule` (`text`), `source` (`'college' | 'external'`), `evidence_required` (`boolean`).
3. **Missing versioning & format tables:**
   - No `attribute_versions` table/column (to preserve older definition versions without rewriting historical values).
   - No `report_formats` table (e.g., `NIRF 2025`, `NAAC`).
   - No `format_mappings` table linking `(attribute_id, format_id) -> mapped_code`.
4. **Field naming:**
   - `data_items` uses `title`; the frontend API uses `title` and renders it as **"Name"** on screen.

---

## 3. PROPOSED Endpoints

| Method & Path | Role | Purpose | Request / Query | Response |
| :--- | :--- | :--- | :--- | :--- |
| `GET /api/v1/elements` | `admin`, `owner` | **PROPOSED** — List & filter attributes (`owner` sees assigned only) | `?q=&group=&format=&owner=&active=` | `{ items: AttributeRecord[], formats: ReportFormatRecord[] }` |
| `GET /api/v1/elements/{id}` | `admin`, `owner` | **PROPOSED** — Attribute detail, owners, mappings, version history | Bearer token | `AttributeRecord` (`403` if owner not assigned) |
| `POST /api/v1/elements` | `admin` | **PROPOSED** — Create attribute | `{ code, title, plain_definition, group, unit, value_type, allowed_range, time_rule, source_period?, source, evidence_required }` | `201 AttributeRecord` (`409 duplicate_code`, `400 invalid_code`) |
| `PATCH /api/v1/elements/{id}` | `admin` | **PROPOSED** — Update attribute (`409 code_locked` if values exist) | Partial attribute fields | `200 AttributeRecord` |
| `POST /api/v1/elements/{id}/versions` | `admin` | **PROPOSED** — Save new definition version (keeps earlier versions) | Attribute fields + `{ change_note }` | `201 AttributeRecord` |
| `GET /api/v1/elements/{id}/compare` | `admin`, `owner` | **PROPOSED** — Compare two definition versions side by side | `?from=1&to=2` | `{ attribute_id, code, from_version, to_version, diffs }` |
| `POST /api/v1/elements/{id}/deactivate` | `admin` | **PROPOSED** — Deactivate attribute (no delete endpoint) | Bearer token | `200 AttributeRecord` |
| `GET /api/v1/formats` | `admin`, `owner` | **PROPOSED** — List report formats & versions | Bearer token | `ReportFormatRecord[]` |
| `POST /api/v1/formats` | `admin` | **PROPOSED** — Add report format & version | `{ name, version }` | `201 ReportFormatRecord` |
| `PUT /api/v1/formats/{id}/mappings` | `admin` | **PROPOSED** — Save format mapping codes without altering attributes | `{ mappings: { attribute_id, mapped_code, note? }[] }` | `{ updated_count }` |

---

## 4. Open Questions for Surya

1. **Roles:** Confirm that `reviewer`, `viewer`, and `guest` should be refused from Module 2 (`element:read` in `middleware.go` adjusted accordingly for `owner` vs `reviewer`/`viewer`).
2. **Time rules:** `"previous year"`, `"current"`, and `"3 years"` in the 25-attribute seed table do not all match the three allowed rules (`one_year`, `3_year_average`, `last_5_years`). Unclear items currently show `"Not confirmed"` with original text preserved in `source_period`. How should `"previous year"`, `"current"`, and `"3 years"` be stored?
3. **Definition versions:** How should definition versions be stored in PostgreSQL (`data_items` currently has no version column/table)?
4. **Unit field:** Should `unit` remain a fixed config list or become free text?
5. **Default owner:** Confirm default owner for newly created attributes is nobody (unassigned).
6. **College category:** What is the college category (since NIRF rules differ by category)?
7. **External items:** Do external items (publications/citations, patents) belong in Module 2 or only in imports?
8. **NAAC version & metric numbers:** Confirm NAAC format version (currently labeled `"NAAC (version not confirmed)"`) and exact metric numbers (currently `"metric number not confirmed"`).

---

## 5. PROPOSED Derived Values, Formulas & Usage Endpoints (Module 2 Update)

| Method & Path | Role | Purpose | Request / Query | Response |
| :--- | :--- | :--- | :--- | :--- |
| `GET /api/v1/elements/{id}/used-in` | `admin`, `owner` | **PROPOSED** — List every derived value and formula using this attribute (directly or via a derived value). Owners receive `name` and `format_label` only. | Bearer token | `AttributeUsageEntry[]` |
| `GET /api/v1/derived-values` | `admin` | **PROPOSED** — List calculated derived values | Bearer token | `DerivedValueRecord[]` |
| `POST /api/v1/derived-values` | `admin` | **PROPOSED** — Create derived value (blocks self/circular dependency `400 circular_dependency`) | `{ name, formula_text, inputs, unit, time_rule }` | `201 DerivedValueRecord` |
| `PATCH /api/v1/derived-values/{id}` | `admin` | **PROPOSED** — Update derived value (blocks cycles) | Partial derived value fields | `200 DerivedValueRecord` |
| `GET /api/v1/formulas` | `admin` | **PROPOSED** — List report formulas (filterable by `?format_id=`) | `?format_id=` | `{ items: FormulaRecord[], formats: ReportFormatRecord[] }` |
| `POST /api/v1/formulas` | `admin` | **PROPOSED** — Create formula (refuses unknown parameters `400 unknown_parameter` and deactivated attributes `400 deactivated_attribute`) | `{ name, format_id, result, plain_description, formula_text, parameters }` | `201 FormulaRecord` |
| `PATCH /api/v1/formulas/{id}` | `admin` | **PROPOSED** — Update formula (same parameter checks) | Partial formula fields | `200 FormulaRecord` |

---

## 6. Checklist Discrepancies & Open Questions for Surya (Module 2 Update)

1. **`QP` formula mismatch:** Section 5 has `20 × f(CC ÷ FRQ) + 15 × f(TOP25P ÷ P) − 7.5 × f(Cret)`, while Section 6 has `20 × ... + 20 × ... − 5 × ...`. Loaded Section 5 and labeled **Not confirmed**.
2. **`Percentage of faculty with PhD` denominator mismatch:** Section 5 divides by full-time faculty (`F`); Section 6 (`FRA`) divides by required or actual faculty, whichever is higher. Labeled **Not confirmed**.
3. **Multi-component attributes:** Attributes such as *Students from other states and countries*, *Publications, citations and retractions*, *Patents published and granted*, and *Faculty experience bands* hold multiple numbers in one attribute while formulas need individual components. Kept unsplit with component notes on parameters — confirm whether to split or store sub-fields.
4. **`GUE` unit/type mismatch:** `GUE` expects a percentage of students passing, but *Students passing university exams within programme time* is a number and no derived value converts it. Labeled **Not confirmed**.
5. **`NIRF 2025 Overall` & `PR` parameters:** `Overall` takes `TLR, RP, GO, OI, PR` (section score outputs rather than base attributes or the 9 derived values), and `PR` mentions an external `Survey` score in Section 6 not listed in Section 5's parameter column. Flagged `Overall` as **Not confirmed** without inventing attributes.
6. **NAAC metric numbers:** Section 6 lists metric numbers while Section 4 still states they are unconfirmed; kept existing `"metric number not confirmed"` labels.
