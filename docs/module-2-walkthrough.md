# Module 2 (Element Registry & Data Dictionary) — Walkthrough

**Branch:** `m02-element-registry-bhargav`  
**Base Branch:** `main` (`backend/` and `db/` untouched; not pushed or merged)  
**Mock Safety:** Mock server (`module2MockServer.ts`) is strictly disabled in production builds (`NODE_ENV === "production"`), even if `NEXT_PUBLIC_API_BASE_URL` is unset.

---

## 1. Screens Built (with Screenshots)

1. **Attribute List (`/dashboard/elements`)** — [elements/page.tsx](file:///d:/bharagav.g/Projects/AcadIQ_web_v1/frontend/src/app/dashboard/elements/page.tsx):
   - Search by code, name, definition, or mapped format code; filters for `group`, `format` (`NIRF 2025`, `NAAC (version not confirmed)`), `owner` (Admin only), and `active` status.
   - Displays `Code`, `Name` (backed by `title` in the API), `Time Rule` (with `"Not confirmed"` + `source_period` where unclear), `Source` (`college` | `external`), and `Status` (`Active` | `Deactivated`).
   - Admin sees **Create Attribute** and **Report Formats**; Owner sees only assigned attributes in read-only mode.
   ![Admin Attribute List](C:/Users/Bharagv%20G/.gemini/antigravity/brain/8d73defb-77e4-4bcc-8c45-51c9fb38389d/m2_elements_list.png)
   ![Owner Read-Only List](C:/Users/Bharagv%20G/.gemini/antigravity/brain/8d73defb-77e4-4bcc-8c45-51c9fb38389d/m2_owner_list.png)

2. **Attribute Detail (`/dashboard/elements/[id]`)** — [elements/[id]/page.tsx](file:///d:/bharagav.g/Projects/AcadIQ_web_v1/frontend/src/app/dashboard/elements/%5Bid%5D/page.tsx):
   - Shows plain definition, unit, type, allowed range, time rule (`source_period`), source, evidence requirement, owners, mapped format codes (`"metric number not confirmed"` badge on NAAC), and version history.
   - Admin can edit (code field locked when values exist with clear explanation), **Save as New Definition Version**, or **Deactivate** via `ConfirmDialog` (no delete action anywhere).
   ![Attribute Detail](C:/Users/Bharagv%20G/.gemini/antigravity/brain/8d73defb-77e4-4bcc-8c45-51c9fb38389d/m2_element_detail.png)

3. **Compare Versions (`/dashboard/elements/[id]/compare`)** — [elements/[id]/compare/page.tsx](file:///d:/bharagav.g/Projects/AcadIQ_web_v1/frontend/src/app/dashboard/elements/%5Bid%5D/compare/page.tsx):
   - Side-by-side comparison of any two definition versions using non-color-only status badges (`Changed`, `Added`, `Unchanged` with icons + labels).
   ![Compare Versions](C:/Users/Bharagav%20G/.gemini/antigravity/brain/8d73defb-77e4-4bcc-8c45-51c9fb38389d/m2_compare_versions.png)

4. **Report Formats & Mappings (`/dashboard/elements/formats`)** — [elements/formats/page.tsx](file:///d:/bharagav.g/Projects/AcadIQ_web_v1/frontend/src/app/dashboard/elements/formats/page.tsx):
   - Admin-only screen to add a report format + version and map attributes without modifying master attribute definitions.
   ![Report Formats](C:/Users/Bharagv%20G/.gemini/antigravity/brain/8d73defb-77e4-4bcc-8c45-51c9fb38389d/m2_formats.png)

---

## 2. Files Added or Changed

### Added
- `frontend/src/config/module2Defaults.ts`
- `frontend/src/lib/mock/module2MockServer.ts`
- `frontend/src/lib/mock/module2MockServer.test.ts`
- `frontend/src/lib/api/module2.ts`
- `frontend/src/app/dashboard/elements/page.tsx`
- `frontend/src/app/dashboard/elements/[id]/page.tsx`
- `frontend/src/app/dashboard/elements/[id]/compare/page.tsx`
- `frontend/src/app/dashboard/elements/formats/page.tsx`
- `frontend/e2e/module2.spec.ts`
- `docs/module-2-proposed-api.md`
- `docs/module-2-walkthrough.md`

### Changed
- `frontend/src/components/dashboard/DashboardShell.tsx` (added `Element Registry` header link visible only to `admin` and `owner`)
- `frontend/src/app/page.test.tsx` (updated heading assertion to match simplified `Sign In` card)

---

## 3. How to Run with Mock Accounts

Start the dev server in mock mode (with `NEXT_PUBLIC_API_BASE_URL` unset):

```powershell
cd frontend
$env:NEXT_PUBLIC_API_BASE_URL=""
npm run dev
```

Open `http://localhost:3000/login` and sign in with password `AcadIQ!2026Pass`:
- **Admin:** `admin-a@christ.edu` — full access to all 25 attributes, create, edit, version, deactivate, and report format mapping.
- **Owner:** `owner-a@christ.edu` — read-only access to assigned attributes only.
- **Reviewer / Viewer / Guest:** `reviewer-a@christ.edu`, `viewer-a@christ.edu`, `guest-a@audit.org` — refused (`403` / `/access-denied`).

---

## 4. Test, Lint, and Build Results

- **Module 2 & Auth Vitest (`npx vitest run src/lib/mock/module2MockServer.test.ts src/app/page.test.tsx src/app/login/page.test.tsx`):** `3 passed (3)` files, `15 passed (15)` tests.
- **Full Vitest run before `page.test.tsx` fix:** `31 passed (33)` files, `194 passed (196)` tests (`useRequireSession.test.ts` had 1 pre-existing failure on `main`: `sends non-admin users to the access-denied page when requireAdmin is true` where `useRequireSession` sets `forbidden_admin` state rather than calling `router.replace`).
- **TypeScript (`npx tsc --noEmit`):** `0` errors.
- **ESLint (`npm run lint`):** `0` errors, `0` warnings.
- **Next.js Production Build (`npm run build`):** Passed (`41/41` routes built cleanly).
- **Playwright + `@axe-core/playwright` (`npx playwright test e2e/module2.spec.ts`):** `2 passed` (Chromium, WCAG 2.1 AA with `0` violations on `/dashboard/elements` and `/dashboard/elements/attr-01`).

---

## 5. Acceptance Checks

| # | Acceptance Check | Status | Backend | Notes |
|---|---|---|---|---|
| 1 | Admin creates an attribute and it appears in list and detail | **Passed** | Mock | Verified via Playwright & `module2MockServer.test.ts` |
| 2 | Owner cannot create/change attributes and sees only assigned ones | **Passed** | Mock | Verified via Playwright & `module2MockServer.test.ts` |
| 3 | Duplicate code refused; code with values is locked | **Passed** | Mock | Verified via `module2MockServer.test.ts` & detail edit UI |
| 4 | No way to delete an attribute | **Passed** | Mock | Only deactivate action exists (`ConfirmDialog`) |
| 5 | New version leaves older one unchanged; compare shows diff | **Passed** | Mock | Verified via `module2MockServer.test.ts` & `/compare` |
| 6 | New format can be added and mapped without changing attributes | **Passed** | Mock | Verified via `module2MockServer.test.ts` & `/formats` |
| 7 | Every attribute shows its time rule and source | **Passed** | Mock | Shows `Not confirmed` + `source_period` where unclear |
| 8 | Search and filters return the right results | **Passed** | Mock | Verified via Playwright & `module2MockServer.test.ts` |
| - | Database refusal, safe re-running of seed loader, activity logging | **Not Tested** | Backend | Backend checks — not testable by the frontend |

---

## 6. Proposed Endpoints, Security Notes & Open Questions for Surya

See [docs/module-2-proposed-api.md](file:///d:/bharagav.g/Projects/AcadIQ_web_v1/docs/module-2-proposed-api.md) for:
- All **PROPOSED** Module 2 endpoints
- Security gap in `backend/internal/auth/middleware.go` (`element:read` granted to `reviewer`/`viewer` and missing for `owner`)
- Database schema gaps in `db/CONTRACT.md` (`data_items` coupling `framework` and `code`, missing version/format/mapping tables)
- Open questions (time rules vs `source_period`, version storage, fixed unit list, default owner, college category, external items, NAAC version & metric numbers)

---

## 7. Update — Derived Values, Formulas & Attribute Usage

### New Screens & Updates (with Screenshots)
1. **Derived Values (`/dashboard/elements/derived`, Admin only)** — [derived/page.tsx](file:///d:/bharagav.g/Projects/AcadIQ_web_v1/frontend/src/app/dashboard/elements/derived/page.tsx):
   - Lists all **9 derived values** from Section 5 with plain-text formulas, inputs, units, time rules, `"Calculated only (cannot enter manually)"` badges, and `"Not confirmed"` flags where Section 5 and Section 6 differ (*Percentage of faculty with PhD*).
   - Add/Edit modal uses [ParameterPicker.tsx](file:///d:/bharagav.g/Projects/AcadIQ_web_v1/frontend/src/components/dashboard/elements/ParameterPicker.tsx) and blocks direct or transitive self-dependency (`400 circular_dependency`).
   ![Derived Values Screen](C:/Users/Bharagv%20G/.gemini/antigravity/brain/8d73defb-77e4-4bcc-8c45-51c9fb38389d/m2_derived_values.png)

2. **Report Formulas (`/dashboard/elements/formulas`, Admin only)** — [formulas/page.tsx](file:///d:/bharagav.g/Projects/AcadIQ_web_v1/frontend/src/app/dashboard/elements/formulas/page.tsx):
   - Lists all **18 NIRF 2025 formulas** (no NAAC formulas), filterable by report format & version.
   - Displays `"Not confirmed"` badges on `QP`, `GUE`, and `Overall`, and `"Uses a deactivated attribute"` on `NIRF 2025 FSR`.
   - Add/Edit modal uses `ParameterPicker` (excludes deactivated attributes for new formulas; refuses unknown parameters with `400 unknown_parameter` and deactivated attributes with `400 deactivated_attribute`). Formula text is stored and displayed as plain text only — never executed.
   ![Report Formulas Screen](C:/Users/Bharagv%20G/.gemini/antigravity/brain/8d73defb-77e4-4bcc-8c45-51c9fb38389d/m2_formulas.png)

3. **Attribute Detail "Used in" (`/dashboard/elements/[id]`)**:
   - Lists every derived value and formula using the attribute (directly or transitively via a derived value), with an empty state when none exist.
   - **Owner view:** Shows only the entry `name` and `format_label` with no edit actions or admin links. Owners are refused from `/dashboard/elements/derived` and `/dashboard/elements/formulas`.

### Updated Verification Results
- **Vitest (`src/lib/mock/module2MockServer.test.ts`):** `5 passed (5)` tests.
- **TypeScript (`npx tsc --noEmit`):** `0` errors.
- **ESLint (`npm run lint`):** `0` errors, `0` warnings.
- **Next.js Production Build (`npm run build`):** `43/43` routes built cleanly (including `/dashboard/elements/derived` and `/dashboard/elements/formulas`).
- **Playwright + `@axe-core/playwright` (`npx playwright test e2e/module2.spec.ts`):** `3 passed` (Chromium, WCAG 2.1 AA with `0` violations across list, detail, derived values, and formulas).

### New Acceptance Checks
| # | Acceptance Check | Status | Backend | Notes |
|---|---|---|---|---|
| 1 | A derived value cannot be entered by hand | **Passed** | Mock | Enforced via `can_enter_manually: false` & read-only/calculated UI |
| 2 | A formula with an unknown parameter is refused | **Passed** | Mock | Refused `400 unknown_parameter` (+ `400 deactivated_attribute` & `400 circular_dependency`) |
| 3 | Attribute page lists every formula that uses it (incl. via derived value) | **Passed** | Mock | Verified on `attr-01` -> `NIRF 2025 FSR`; Owners see name + format only |
| 4 | All 9 derived values and 18 NIRF formulas appear with their parameters | **Passed** | Mock | Verified via Vitest & Playwright |
| - | Loading from the seed file and activity logging | **Not Tested** | Backend | Backend checks — not testable by the frontend |

### Open Questions for Surya
See [docs/module-2-proposed-api.md](file:///d:/bharagav.g/Projects/AcadIQ_web_v1/docs/module-2-proposed-api.md#L70-L79) (including `QP`, `Percentage of faculty with PhD`, `GUE`, multi-component attributes, `NIRF 2025 Overall` section-score parameters `TLR, RP, GO, OI, PR`, and `PR` external `Survey` parameter).
