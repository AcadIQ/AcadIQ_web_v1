# Module 1 (Identity, Roles and Ownership) contract

Extends `docs/auth-provisioning/CONTRACT.md` and `docs/module1-overview/CONTRACT.md`. Where they differ, this file wins.
Every name, status and code below is normative.

## 0. Decisions

- Two roles are assignable: `admin`, `owner`. The enum `public.app_role` keeps all five values; existing `reviewer`, `viewer`, `guest` accounts keep working but cannot be newly assigned.
- An `admin` may verify any value, including their own. A `reviewer` (dormant) may not verify a value they edited last.
- One college per database. "Today" is always the date in `Asia/Kolkata`.
- Error envelope is unchanged: `{"error": code, "message": text}`. Every response has header `X-Request-Id` (short reference code), exposed through CORS.
- Zero-leak rule: passwords, one-time passwords, reset tokens and reset links never appear in responses, logs, `audit_log` or errors.

## 1. Database: `db/0003_module1_access.sql` (needs only 0001)

Additive and idempotent. No psql meta-commands. Runs in the Supabase SQL Editor. All functions pin `search_path` and are executable only by `ssdf_app` (plus trigger functions).

- `users.role` default becomes `'owner'`. New column `users.sessions_valid_after timestamptz NULL`; grant `UPDATE (sessions_valid_after)` to `ssdf_app`.
- Indexes: drop `login_events_user_id_idx`, add `login_events_user_at_idx (user_id, at DESC) WHERE user_id IS NOT NULL`; drop `users_role_active_idx`.
- `app.audit_user_changes()`: an UPDATE that changes only `last_login_at` and/or `updated_at` writes no audit row. `sessions_valid_after` is not secret.
- Trigger `trg_users_guard_admin_fields` BEFORE INSERT OR UPDATE on `users`, function `app.guard_user_admin_fields()` SECURITY INVOKER. Applies only when `current_user = 'ssdf_app'` (so SECURITY DEFINER functions such as `bootstrap_first_admin` are exempt):
  - INSERT: caller must be an active admin, role must be `admin` or `owner`.
  - UPDATE changing `role`, `active`, `full_name`, `username` or `email`: caller must be an active admin; a changed role must be `admin` or `owner`.
  - UPDATE changing any other column except `last_login_at`/`updated_at`: caller must be that user or an active admin.
  - Violations raise SQLSTATE `42501`.
- `app.get_access_state(p_user uuid) RETURNS TABLE (user_exists boolean, active boolean, must_change_password boolean, temp_expired boolean, role text, sessions_valid_after timestamptz)`; always exactly one row (all false / NULL when missing). `get_gate_state` stays.
- Table `public.password_reset_tokens (id uuid pk, user_id uuid fk users ON DELETE CASCADE, token_hash text UNIQUE (64 hex chars, sha256), expires_at timestamptz, used_at timestamptz NULL, requested_ip inet NULL, created_at timestamptz)`; RLS enabled, zero grants and zero policies for `ssdf_app`, `anon`, `authenticated`.
- `app.create_password_reset(p_email text, p_token_hash text, p_ip inet, p_ttl interval, p_max_per_hour integer) RETURNS TABLE (user_id uuid, email text, full_name text)`. Zero rows (and nothing stored) if the account is missing, inactive, still has `must_change_password`, or already has `p_max_per_hour` tokens in the last hour. Serialises per user. Audits `user.password_reset_requested` when a token is stored.
- `app.claim_password_reset(p_token_hash text) RETURNS TABLE (user_id uuid, email text, username text)`. Locks the token row, returns zero rows if unknown, used, expired or the user is inactive; otherwise marks it and all other open tokens of that user used. The caller rolls back to un-claim.
- `app.complete_password_reset(p_user uuid) RETURNS void`: sets `must_change_password=false`, `temp_password_expires_at=NULL`, `invite_status='accepted'`, `sessions_valid_after = date_trunc('second', now() - interval '2 seconds')`; audits `user.password_reset` with the user as actor.

`db/0001`: change `v_do_reset` default to `false`. `db/0002`: change `v_seed_sample_data` default to `false`. Test runner toggles both on where it needs them.

- Triggers `trg_users_end_access` and `trg_users_end_access_disabled`: setting `sessions_valid_after`, or disabling an account, also ends every open reset link; disabling sets `sessions_valid_after`. Resending an invitation sets it too.
- `app.count_recent_login_failures` ignores failures from before `sessions_valid_after`; `app.count_recent_login_failures_ip` counts an IPv6 /64 as one address. `login_events` is readable only for own rows, or by an admin.

`db/0001` restores its older versions of these objects, so always run `0003` again after it.

## 2. Database: `db/0004_module1_ownership.sql` (needs 0002 and 0003)

- Extension `btree_gist` in schema `extensions` (create the schema if missing). Enum `public.ownership_kind ('owner','deputy')`.
- `public.ownership_items (id uuid pk, framework_code text fk frameworks(code), element_code text, title text, unit text default '', active boolean default true, created_at, updated_at, UNIQUE (framework_code, element_code))`. Seeded (`ON CONFLICT DO NOTHING`) with the 17 framework/element/label/unit combinations of the 0002 sample block, definitions only, and with distinct combinations already in `submissions`.
- `public.item_owners (id uuid pk, item_id fk, user_id fk users ON DELETE RESTRICT, kind, starts_on date, ends_on date NULL (inclusive), revoked_at timestamptz NULL, created_by uuid NULL, created_at)`. CHECK `ends_on >= starts_on`. `EXCLUDE USING gist (item_id WITH =, kind WITH =, daterange(starts_on, ends_on, '[]') WITH &&) WHERE (revoked_at IS NULL)`. Index `(user_id) WHERE revoked_at IS NULL`.
- An assignment is **current** when `revoked_at IS NULL`, today is within the dates, and the user is active. **Upcoming**: not revoked, `starts_on > today`, user active.
- `ssdf_app`: SELECT only on `item_owners`; SELECT on `ownership_items` for active users, INSERT/UPDATE for admins. All assignment writes go through the functions below (SECURITY DEFINER, checking `app.current_is_admin()` or the item right themselves).
- `app.today() RETURNS date` (Asia/Kolkata).
- `app.can_edit_item(p_framework text, p_element text) RETURNS boolean`: active admin, or `role='owner'` with a current assignment (either kind).
- RESTRICTIVE insert policy `submissions_ssdf_insert_item_guard` on `submissions` requiring `app.can_edit_item(framework_code, element_code)`. (Restrictive so re-running 0002 cannot weaken it.)
- View `public.v_ownership_items` (`security_invoker = true`), one row per active item: `id, code (element_code), title, framework (framework_code), unit, owner_id, owner_name, deputy_id, deputy_name, start_date, end_date, open_tasks int, value_text, evidence_note, status text, verified boolean, last_edited_by uuid, last_edited_at timestamptz, submission_id uuid`.
  - owner/deputy: the current assignment, else the nearest upcoming one, else NULL. Dates come from the owner row, else the deputy row.
  - Value fields come from the latest submission (`created_at DESC, id DESC`) for the item in the current `institution_settings.reporting_cycle`; `''`/NULL/false when none. `last_edited_by = submitted_by`, `last_edited_at = updated_at`.
  - `open_tasks` = submissions of that item and cycle in `draft` or `needs_review`.
- `app.assign_item_owners(p_item_ids uuid[], p_owner uuid, p_deputy uuid, p_start date, p_end date) RETURNS integer`. For each kind: overlapping non-revoked rows that began before `p_start` are trimmed to end the day before; other overlapping ones are revoked. A NULL person means that kind ends now (its current and upcoming rows are revoked). All items or none.
- `app.end_item_ownership(p_item uuid) RETURNS void`: revokes current and upcoming owner and deputy rows.
- `app.handover_ownership(p_from uuid, p_to uuid) RETURNS integer` (distinct items moved): every current/upcoming row of `p_from` (also when `p_from` is disabled) is revoked and recreated for `p_to` with `starts_on = greatest(starts_on, today)` and the same end. If the successor would be owner and deputy of one item, keep owner and revoke deputy. All or nothing.
- `app.save_item_value(p_item uuid, p_value text, p_evidence text) RETURNS uuid` (submission id): if the latest submission of the cycle exists and is not `verified`, update it (value, evidence, `submitted_by`, status `submitted`, clear verification and review note); otherwise insert. Never changes a verified row.
- `app.verify_item_value(p_item uuid, p_seen timestamptz) RETURNS uuid` (`p_seen` is the `last_edited_at` the verifier saw; a different value is refused with `value_changed`): active admin any; reviewer not if last editor; sets status, `verified_by`, `verified_at`. Error if there is no value.
- `app.may_verify_item(p_item uuid) RETURNS boolean`: the four-eyes question for other modules.
- Audit (never raw tokens): `ownership.assigned`, `ownership.ended`, `ownership.handed_over`, `item.value_saved` (old and new value), `item.value_verified`.

Function errors carry the API code in the PostgreSQL error DETAIL and a user-safe MESSAGE:

| SQLSTATE | HTTP | DETAIL codes |
|---|---|---|
| `P0400` | 400 | `invalid_dates`, `inactive_user` (inactive or role not admin/owner), `bad_request`, `handover_failed`, `no_value` |
| `P0403` | 403 | `forbidden`, `self_verification_forbidden`, `ownership_expired` |
| `P0404` | 404 | `not_found` |
| `P0409` | 409 | `overlapping_ownership` (owner equals deputy), `value_changed` |

`ownership_expired`: the caller had an assignment that has ended. Message: `Save refused: ownership for "<title>" ended on <YYYY-MM-DD>.` The date is the earlier of `ends_on` and the revocation date.

## 3. Backend: auth (`internal/auth`, `internal/mailer`)

- `Claims` gains `IssuedAt time.Time` (`json:"-"`), from `iat`.
- `GateState` gains `Role string`, `SessionsValidAfter *time.Time`. `PGRepository.GetGateState` uses `app.get_access_state`.
- `RequirePasswordChanged`: if `SessionsValidAfter` is set and `IssuedAt` is before it, respond 401 `unauthorized`. When `Role` is non-empty, replace `claims.Role` in the context with it, and store the state in the context. `PGPermissionChecker` uses the state from the context when present, with no second query.
- The change-password transaction locks the user, checks the account state again, updates Supabase, and `sessions_valid_after = date_trunc('second', now() - interval '2 seconds')`. (The screen signs in again right after.)
- New passwords are limited to 72 bytes (`max_length_72`), the limit of Supabase Auth.
- `HandlerOptions.MaxFailuresIP int` (default 50) limits per IP; `MaxFailures` stays per email. Default window 10 minutes.
- `RecordDenials(recorder DenialRecorder) func(http.Handler) http.Handler`: after a 403 with claims present, records audit `access.denied`, target type `route`, target id `METHOD path`, detail `{"request_id": ...}` using a detached 2 s context; failure is logged only. `type DenialRecorder interface { RecordDenial(ctx context.Context, userID, route, requestID string) error }`, implemented by `PGRepository`.
- `POST /api/v1/auth/forgot-password` `{"email","turnstile_token"?}` -> always `202 {"message": "..."}` for a well-formed request that passes human verification, whatever happens after. Token: 32 random bytes, base64url; SHA-256 hex stored. The link is `<reset page>#token=...`: a fragment never reaches server logs. Lookup, storing and mailing all run in the background with their own timeout, so timing reveals nothing.
- `POST /api/v1/auth/reset-password` `{"token","new_password"}` -> `204`. Errors: `400 invalid_reset_token`, `400 weak_password` with `reasons`. In one transaction: claim, validate the policy, update the Supabase password, complete. Any failure rolls back, so the link stays usable. After commit, sign in with the new password and revoke every other Supabase session, best effort.
- Handler methods: `ForgotPassword`, `ResetPassword`. New options: `ResetMailer` (`SendPasswordReset(ctx, PasswordResetMessage) error`), `ResetURL string`, `ResetTTL time.Duration` (30 m), `ResetMaxPerHour int` (3), `Logger *slog.Logger`.
- `mailer.Mailer` gains `SendPasswordReset(ctx, mailer.PasswordResetEmail) error` with fields `ToEmail, FullName, InstitutionName, ResetURL, IdempotencyKey string, ExpiresAt time.Time`. The invite email calls the credential a "one-time password".

## 4. Backend: users (`internal/users`)

- `IsValidRole` accepts only `admin`, `owner` (create, update, bulk).
- `ListUsers(ctx, actorID string, filter ListUsersFilter)`, `ListUsersFilter{Limit int; Cursor, Query, Role, Status string}`. `GET /admin/users?q=&role=&status=&limit=&cursor=`; `q` matches name, email or username (escaped ILIKE, max 200); `role` any of the five; `status` one of `active`, `disabled`, `pending` (active and `must_change_password`).
- `PATCH /admin/users/bulk` `{"user_ids": [1..100 uuids], "role"?, "active"?}` -> `200 {"updated": UserRecord[]}`. One transaction. Own id 400, unknown id 404, last admin 409. Repo: `BulkUpdateUsers(ctx, actorID string, ids []string, patch UpdateUserPatch) ([]UserRecord, error)`; handler `BulkUpdateUsers`.
- `type SignInEvent struct { ID, At, IP, Method, Result }` JSON `id` (string), `at`, `ip` (string, may be empty), `method` (`"password"`), `result` (`success`, `failure`, `delayed` for `locked`; `disabled` maps to `failure`). Repo: `ListRecentSignIns(ctx, actorID, userID string, limit int) ([]SignInEvent, error)`.

## 5. Backend: ownership (`internal/ownership`)

`Item` JSON is exactly the `v_ownership_items` columns except `submission_id`; dates `YYYY-MM-DD` or null.

| Endpoint | Handler | Permission | Request -> response |
|---|---|---|---|
| `GET /admin/ownership?unowned=true` | `ListOwnership` | manage ownership | -> `{"items": Item[], "people": Person[]}` |
| `POST /admin/ownership/assign` | `Assign` | manage ownership | `{"item_ids","owner_id"\|null,"deputy_id"\|null,"start_date","end_date"\|null}` -> `{"updated_count"}` |
| `POST /admin/ownership/{id}/end` | `End` | manage ownership | -> `{"item"}` |
| `POST /admin/handover/preview` | `PreviewHandover` | manage ownership | `{"from_user_id","to_user_id"}` -> `{"leaving_user_id","leaving_user_name","successor_user_id","successor_user_name","items","total_items","total_open_tasks"}` |
| `POST /admin/handover/execute` | `ExecuteHandover` | manage ownership | same request -> `{"moved_items"}` |
| `GET /admin/users/{id}` | `GetUserDetail` | manage user | -> `{"user": UserRecord,"owned_items": Item[],"recent_sign_ins": SignInEvent[]}` |
| `GET /profile/me` | `GetProfile` | signed in | same shape as above, for the caller |
| `GET /workspace/items` | `ListWorkspace` | read record or read snapshot | -> `{"items"}`; an owner gets only items they currently own or deputise, others get all |
| `PUT /workspace/items/{id}` | `SaveValue` | write record | `{"value_text" (1..500), "evidence_note" (0..2000)}` -> `{"item"}` |
| `POST /workspace/items/{id}/verify` | `VerifyValue` | verify record | `{"seen_at": last_edited_at}` -> `{"item"}`; 409 `value_changed` |

- `Person`: `id, full_name, email, role, active`; everyone with role admin/owner plus anyone holding a current or upcoming assignment, ordered by name.
- `NewHandler(HandlerOptions{Repo Repository, Users UserReader})`, `NewPGRepository(runner db.TxRunner)`. `UserReader` is `GetUser` + `ListRecentSignIns` with the signatures in section 4.
- `PATCH /submissions/{id}/status` to `verified` requires `seen_at` (the `updated_at` the verifier saw); 409 `value_changed` when it differs.
- `submissions.Create`: an owner without a current assignment gets 403 (`ownership_expired` with the same message, or `forbidden`). When an admin submits an unknown element code, the item is added to `ownership_items` in the same transaction.

## 6. Frontend

- `lib/api/module1.ts` calls the real endpoints when `NEXT_PUBLIC_API_BASE_URL` is set; the mock stays for development without it. Guests and one-time link stay mock-only code and are not reachable from any menu.
- The mock follows the same two-role and admin-may-verify rules.
