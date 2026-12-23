# Module 1 — Proposed API & Security Notes (for Surya)

> **Status:** `backend/` and `db/` were NOT modified. Existing endpoints follow `docs/auth-provisioning/CONTRACT.md` verbatim. Every endpoint below marked **PROPOSED** is currently mocked in `frontend/src/lib/mock/module1MockServer.ts` (non-production only) and must be implemented on the Go backend before enabling in production.

---

## 1. Existing Endpoints Used (per `docs/auth-provisioning/CONTRACT.md`)

- `POST /api/v1/auth/login` (`identifier`, `password`, `turnstile_token`; `429 too_many_attempts` with `retry_after_seconds`)
- `POST /api/v1/auth/change-password`
- `GET /api/v1/auth/me`
- `GET /api/v1/admin/users`
- `POST /api/v1/admin/users`
- `PATCH /api/v1/admin/users/{id}`
- `POST /api/v1/admin/users/{id}/resend-invite`

---

## 2. Security Issues Found in `backend/` (Action Required)

1. **`backend/internal/auth/middleware.go` — `canonicalRolePermissions`:**
   - Currently grants **`admin`** the `verify` permission. Per Module 1 requirements, **Admin cannot verify submitted values**.
   - Currently grants **`reviewer`** `read` permission on `user`, `ownership`, and `audit`. Per Module 1 requirements, **Reviewers get no user or ownership admin screens**.
   - **Frontend note:** The frontend hides Admin verify buttons and hides User/Ownership admin screens from Reviewers, **but hiding UI buttons does not fix API authorization**. `middleware.go` must remove `verify` from `admin` and remove `user`/`ownership` read from `reviewer`.
2. **Reviewer Self-Edit Verification:**
   - Verification endpoints must enforce server-side that a Reviewer cannot verify an item whose most recent edit was made by that same Reviewer.
3. **Single-University Backend vs Two-College Isolation:**
   - `backend/` and `db/CONTRACT.md` are currently single-university. The frontend does **not** send a college ID and does **not** alter existing contract response shapes. Two colleges (`college-a`, `college-b`) exist in mock data only to verify that UI screens do not mix college data; **real multi-college backend isolation is not verified**.

---

## 3. PROPOSED Endpoints

> Note: When `NEXT_PUBLIC_API_BASE_URL` is configured (real backend), the UI hides **One-time email link** and **Forgot password** until the backend supports them.

| Method & Path | Purpose | Request / Query | Response |
| :--- | :--- | :--- | :--- |
| `POST /api/v1/auth/logout` | **PROPOSED** — Sign out & revoke session | Bearer token | `204 No Content` |
| `POST /api/v1/auth/magic-link` | **PROPOSED** — Request 1-time email sign-in link | `{ email }` | `202 Accepted` |
| `POST /api/v1/auth/magic-link/verify` | **PROPOSED** — Exchange 1-time token for session | `{ token }` | Same as `LoginResponse` |
| `POST /api/v1/auth/forgot-password` | **PROPOSED** — Request password reset link | `{ email }` | `202 Accepted` |
| `POST /api/v1/auth/reset-password` | **PROPOSED** — Complete password reset | `{ token, new_password }` | `204 No Content` |
| `GET /api/v1/profile/me` | **PROPOSED** — Profile + owned items | Bearer token | `{ user, owned_items }` |
| `GET /api/v1/published-years` | **PROPOSED** — Published years for guest grants | Bearer token | `{ years: string[] }` |
| `GET /api/v1/admin/users/{id}` | **PROPOSED** — User detail, owned items, recent sign-ins | Bearer token | `{ user, owned_items, recent_sign_ins }` |
| `PATCH /api/v1/admin/users/bulk` | **PROPOSED** — Bulk enable/disable/role update | `{ user_ids, active?, role? }` | `{ updated: AdminUserRecord[] }` |
| `GET /api/v1/admin/ownership` | **PROPOSED** — Ownership matrix (`?unowned=true` filter) | Bearer token | `{ items: OwnershipItemRecord[] }` |
| `POST /api/v1/admin/ownership/assign` | **PROPOSED** — Assign 1 owner + 1 deputy + dates | `{ item_ids, owner_id, deputy_id, start_date, end_date }` | `{ items }` |
| `POST /api/v1/admin/ownership/{id}/end` | **PROPOSED** — End item ownership | `{ end_date }` | `{ item }` |
| `POST /api/v1/admin/handover/preview` | **PROPOSED** — Preview atomic hand-over | `{ from_user_id, to_user_id }` | `{ from_user, to_user, items, open_tasks }` |
| `POST /api/v1/admin/handover/execute` | **PROPOSED** — Execute atomic hand-over | `{ from_user_id, to_user_id }` | `{ transferred_count }` |
| `GET /api/v1/admin/guests` | **PROPOSED** — List guest access grants | Bearer token | `{ guests: GuestGrantRecord[] }` |
| `POST /api/v1/admin/guests` | **PROPOSED** — Create guest (14d default, 90d max) | `{ full_name, email, published_year, expires_on }` | `{ guest }` |
| `DELETE /api/v1/admin/guests/{id}` | **PROPOSED** — End guest access early | Bearer token | `204 No Content` |
| `GET /api/v1/workspace/items` | **PROPOSED** — Role-scoped workspace items | Bearer token | `{ items }` |
| `PUT /api/v1/workspace/items/{id}` | **PROPOSED** — Owner save value (blocks expired ownership) | `{ value }` | `{ item }` or `403 ownership_expired` |
| `POST /api/v1/workspace/items/{id}/verify` | **PROPOSED** — Reviewer verify (blocks admin & self-edit) | Bearer token | `{ item }` or `403 self_verification_forbidden` |

---

## 4. Open Questions for Surya

1. **7-Day Invite Link vs 24-Hour Temp Password:** `CONTRACT.md` currently uses a 24-hour temporary password and forced change via `POST /api/v1/auth/change-password`. Do we plan to add a 7-day single-use `/auth/accept-invite` link endpoint later?
2. **Server-Side Sign-Out (`POST /api/v1/auth/logout`):** Should sign-out explicitly invalidate the refresh/access session on the Go backend in addition to clearing the client session?
3. **Published Years Endpoint:** Confirm the exact path and response shape for `GET /api/v1/published-years` needed when creating guest access grants.
4. **RBAC Enforcement in `middleware.go`:** Confirm timeline for removing `verify` from `admin`, removing `user`/`ownership` read from `reviewer`, and enforcing `last_edited_by != current_user` on verify.
