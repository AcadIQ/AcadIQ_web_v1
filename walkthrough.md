# Module 1 (Identity, Roles and Ownership) — Walkthrough

**Branch:** `module1` (no new branch created; `backend/` and `db/` untouched)  
**Mode:** Mock-backed in non-production when `NEXT_PUBLIC_API_BASE_URL` is unset; routes to Go API when `NEXT_PUBLIC_API_BASE_URL` is configured. Mock server and dev role switcher are disabled in production builds (`NODE_ENV === "production"`).

---

## 1. What Was Built (Screen by Screen)

### 1.1 Sign-In & Authentication Screens
- **Sign In (`/login`)** — [AuthPortalView.tsx](file:///d:/bharagav.g/Projects/AcadIQ_web_v1/frontend/src/components/auth/AuthPortalView.tsx): Supports `identifier` (email or username), `password`, and `turnstile_token` per `docs/auth-provisioning/CONTRACT.md`. Shows generic failure messages, a live countdown after 5 failed attempts in 10 minutes (and handles `429 too_many_attempts` with `retry_after_seconds`), and routes to `/dashboard/admin` (admin) or `/home` (all other roles). **PROPOSED** links (*Forgot password?* and *Use one-time link*) are shown only in mock mode and hidden when `NEXT_PUBLIC_API_BASE_URL` is set.
  ![Sign In Screen](C:/Users/Bharagv%20G/.gemini/antigravity/brain/8d73defb-77e4-4bcc-8c45-51c9fb38389d/m1_login.png)
- **First-Time Password Change** — [ChangePasswordView.tsx](file:///d:/bharagav.g/Projects/AcadIQ_web_v1/frontend/src/components/auth/ChangePasswordView.tsx): Enforced when `must_change_password` is true, using `changePasswordModule1` (`POST /api/v1/auth/change-password`).
- **One-Time Email Link (`/auth/magic-link`)** — [page.tsx](file:///d:/bharagav.g/Projects/AcadIQ_web_v1/frontend/src/app/auth/magic-link/page.tsx) *(PROPOSED, mocked only)*.
- **Forgot Password (`/auth/forgot-password`) & Reset Password (`/auth/reset-password`)** — [forgot-password/page.tsx](file:///d:/bharagav.g/Projects/AcadIQ_web_v1/frontend/src/app/auth/forgot-password/page.tsx), [reset-password/page.tsx](file:///d:/bharagav.g/Projects/AcadIQ_web_v1/frontend/src/app/auth/reset-password/page.tsx) *(PROPOSED, mocked only)*.
- **Access Denied (`/access-denied`)** — [access-denied/page.tsx](file:///d:/bharagav.g/Projects/AcadIQ_web_v1/frontend/src/app/access-denied/page.tsx): Target for `403` / unauthorized role redirects.

### 1.2 Role Workspaces & Profile
- **Role Home (`/home`)** — [home/page.tsx](file:///d:/bharagav.g/Projects/AcadIQ_web_v1/frontend/src/app/home/page.tsx): Role-scoped workspace:
  - **Owner:** Edits and saves values (`useSessionDraft` preserves non-secret drafts per `userId` on session expiry); expired ownership blocks saving with item title and end date.
  - **Reviewer:** Verifies values; blocked from verifying their own most recent edit; user/ownership admin screens are hidden.
  - **Viewer / Guest:** Read-only scoped view.
  ![Reviewer Home](C:/Users/Bharagv%20G/.gemini/antigravity/brain/8d73defb-77e4-4bcc-8c45-51c9fb38389d/m1_reviewer_home.png)
- **My Profile (`/profile`)** — [profile/page.tsx](file:///d:/bharagav.g/Projects/AcadIQ_web_v1/frontend/src/app/profile/page.tsx): Displays user identity, role, college, assigned ownership items, and Sign Out.
  ![Profile Screen](C:/Users/Bharagav%20G/.gemini/antigravity/brain/8d73defb-77e4-4bcc-8c45-51c9fb38389d/m1_profile.png)

### 1.3 Admin Screens (`/dashboard/admin/*`)
- **Users & Invites (`/dashboard/admin`)** — [UsersTab.tsx](file:///d:/bharagav.g/Projects/AcadIQ_web_v1/frontend/src/components/dashboard/admin/UsersTab.tsx): Search, role/status filters, invite user, resend invite, `ConfirmDialog` on disable and role change, bulk enable/disable/role actions, last-admin protection, and links to user detail.
  ![Admin Users Screen](C:/Users/Bharagv%20G/.gemini/antigravity/brain/8d73defb-77e4-4bcc-8c45-51c9fb38389d/m1_admin_users.png)
- **User Detail (`/dashboard/admin/users/[id]`)** — [users/[id]/page.tsx](file:///d:/bharagav.g/Projects/AcadIQ_web_v1/frontend/src/app/dashboard/admin/users/%5Bid%5D/page.tsx): Role, status, owned items, and recent sign-in events.
- **Ownership Matrix (`/dashboard/admin/ownership`)** — [ownership/page.tsx](file:///d:/bharagav.g/Projects/AcadIQ_web_v1/frontend/src/app/dashboard/admin/ownership/page.tsx): Assign 1 primary owner + 1 deputy per item, set start/end dates, bulk assign, and `ConfirmDialog` on ending ownership.
  ![Ownership Matrix](C:/Users/Bharagav%20G/.gemini/antigravity/brain/8d73defb-77e4-4bcc-8c45-51c9fb38389d/m1_admin_ownership.png)
- **Atomic Hand-Over (`/dashboard/admin/handover`)** — [handover/page.tsx](file:///d:/bharagav.g/Projects/AcadIQ_web_v1/frontend/src/app/dashboard/admin/handover/page.tsx): Preview leaving user -> successor items & open tasks, confirm via `ConfirmDialog`, execute atomically.
  ![Hand-Over Screen](C:/Users/Bharagav%20G/.gemini/antigravity/brain/8d73defb-77e4-4bcc-8c45-51c9fb38389d/m1_admin_handover.png)
- **Unowned Items (`/dashboard/admin/unowned`)** — [unowned/page.tsx](file:///d:/bharagav.g/Projects/AcadIQ_web_v1/frontend/src/app/dashboard/admin/unowned/page.tsx): Queue of items with no active owner for quick assignment.
- **Guest Access (`/dashboard/admin/guests`)** — [guests/page.tsx](file:///d:/bharagav.g/Projects/AcadIQ_web_v1/frontend/src/app/dashboard/admin/guests/page.tsx): Create guest scoped to 1 published year (14 days default, 90 days max, no 14-day minimum) and end access early via `ConfirmDialog`.
  ![Guest Access Screen](C:/Users/Bharagv%20G/.gemini/antigravity/brain/8d73defb-77e4-4bcc-8c45-51c9fb38389d/m1_admin_guests.png)

---

## 2. Files Added or Changed

### Added
- `frontend/src/config/module1Defaults.ts`
- `frontend/src/components/ui/AlertMessage.tsx`
- `frontend/src/components/ui/ConfirmDialog.tsx`
- `frontend/src/components/ui/FormField.tsx`
- `frontend/src/components/ui/DataTable.tsx`
- `frontend/src/components/dashboard/admin/Module1AdminNav.tsx`
- `frontend/src/lib/mock/module1MockServer.ts`
- `frontend/src/lib/mock/module1MockServer.test.ts`
- `frontend/src/lib/api/module1.ts`
- `frontend/src/lib/session/useSessionDraft.ts`
- `frontend/src/lib/session/useSessionDraft.test.ts`
- `frontend/src/app/auth/magic-link/page.tsx`
- `frontend/src/app/auth/forgot-password/page.tsx`
- `frontend/src/app/auth/reset-password/page.tsx`
- `frontend/src/app/access-denied/page.tsx`
- `frontend/src/app/profile/page.tsx`
- `frontend/src/app/home/page.tsx`
- `frontend/src/app/dashboard/admin/users/[id]/page.tsx`
- `frontend/src/app/dashboard/admin/ownership/page.tsx`
- `frontend/src/app/dashboard/admin/handover/page.tsx`
- `frontend/src/app/dashboard/admin/unowned/page.tsx`
- `frontend/src/app/dashboard/admin/guests/page.tsx`
- `frontend/playwright.config.ts`
- `frontend/e2e/module1.spec.ts`
- `docs/module-1-proposed-api.md`
- `walkthrough.md`

### Changed
- `frontend/next.config.ts` (`output: "standalone"`)
- `frontend/package.json` (`@playwright/test`, `@axe-core/playwright`)
- `frontend/vitest.config.ts` (exclude `e2e/**`)
- `frontend/src/lib/session/useRequireSession.ts` (mock session support + role guard)
- `frontend/src/components/auth/AuthPortalView.tsx`
- `frontend/src/components/auth/ChangePasswordView.tsx`
- `frontend/src/components/dashboard/DashboardShell.tsx` (re-enabled route guard + dev-only role switcher)
- `frontend/src/components/dashboard/admin/UsersTab.tsx`
- `frontend/src/app/dashboard/admin/page.tsx` (`requireAdmin`)
- Updated tests: `useRequireSession.test.ts`, `login/page.test.tsx`, `ChangePasswordView.test.tsx`, `UsersTab.test.tsx`

---

## 3. How to Run & Mock Test Accounts

```powershell
cd frontend
npm run dev
```

Open `http://localhost:3000/login` (with `NEXT_PUBLIC_API_BASE_URL` unset).  
**Mock Password for all seeded accounts:** `AcadIQ!2026Pass`

| College | Role | Email | Notes |
| :--- | :--- | :--- | :--- |
| College A | Admin | `admin-a@christ.edu` | Active admin; cannot verify values |
| College A | Owner | `owner-a@christ.edu` | Owns active & expired items |
| College A | Reviewer | `reviewer-a@christ.edu` | Can verify others' edits, not own last edit |
| College A | Viewer | `viewer-a@christ.edu` | Read-only |
| College A | Guest | `guest-a@audit.org` | Read-only, 2024-25 |
| College A | Disabled | `disabled-a@christ.edu` | Blocked on sign-in (`account_inactive`) |
| College B | Admin | `admin-b@xaviers.edu` | Isolated College B tenant |

---

## 4. Test, Lint, and Build Results

- **Vitest (`npm test`):** `25 passed (25)` files, `123 passed (123)` tests.
- **TypeScript (`npx tsc --noEmit`):** Passed with `0` errors.
- **ESLint (`npm run lint`):** `0` errors (`1` pre-existing `react-hooks/exhaustive-deps` warning on `useRequireSession.ts`).
- **Next.js Production Build (`npm run build`):** Passed with `output: "standalone"` (all `33` routes built).
- **Playwright + `@axe-core/playwright` (`npx playwright test`):** `5 passed` (Chromium, WCAG 2.1 AA tags `wcag2a`, `wcag2aa`, `wcag21aa` with `0` violations on `/login`, `/dashboard/admin`, `/dashboard/admin/ownership`, `/dashboard/admin/guests`).

---

## 5. Acceptance Checks Summary

| # | Acceptance Check | Status | Backend | Notes |
| :--- | :--- | :--- | :--- | :--- |
| 1 | Unauthenticated redirect to `/login` | **Passed** | Mock | Verified via Playwright & `useRequireSession.test.ts` |
| 2 | Generic login error + 5-failure delay & recovery | **Passed** | Mock | Verified via Vitest & Playwright; real backend `429` handled via `retry_after_seconds` |
| 3 | Invited user forced password change | **Passed** | Mock & Real (mocked fetch) | `ChangePasswordView` verified via Vitest |
| 4 | Role boundaries (Admin no verify; Reviewer no admin screens & no self-edit verify) | **Passed** | Mock | **Security gap logged** in `backend/internal/auth/middleware.go` for real backend |
| 5 | Last active admin cannot be disabled/demoted | **Passed** | Mock & Real (mocked fetch) | Verified in `UsersTab.test.tsx` and `module1MockServer.test.ts` |
| 6 | Disabled user blocked at sign-in & ownership assignment | **Passed** | Mock | Verified in `module1MockServer.test.ts` |
| 7 | Ownership matrix (1 owner + 1 deputy, dates, bulk, confirm end) | **Passed** | Mock | Verified in `ownership/page.tsx` & `module1MockServer.test.ts` |
| 8 | Expired ownership save refused with item name & end date | **Passed** | Mock | Verified in Playwright & `module1MockServer.test.ts` |
| 9 | Atomic hand-over preview + confirm + execute | **Passed** | Mock | Verified in `handover/page.tsx` & `module1MockServer.test.ts` |
| 10 | Guest access (14d default, 90d max, early revoke) | **Passed** | Mock | Verified in `guests/page.tsx` & `module1MockServer.test.ts` |
| 11 | Two-college isolation (College A vs College B) | **Passed (Mock) / Not Testable (Real)** | Mock | Real backend is single-university (`db/CONTRACT.md`) |

---

## 6. Proposed Endpoints & Open Questions for Surya

See [docs/module-1-proposed-api.md](file:///d:/bharagav.g/Projects/AcadIQ_web_v1/docs/module-1-proposed-api.md) for the full table of **PROPOSED** endpoints, `backend/internal/auth/middleware.go` RBAC security findings, and open questions (including 7-day invite link vs 24-hour temporary password, `POST /api/v1/auth/logout`, and `GET /api/v1/published-years`).
