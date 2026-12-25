# Module 1 (Identity, Roles and Ownership) contract

Extends `docs/auth-provisioning/CONTRACT.md` and `docs/module1-overview/CONTRACT.md`. Where they differ, this file wins.
Every name, status and code below is normative.

## 0. Decisions

- Two kinds of account: admin and other user. In the database this is `users.is_admin` (true or false). The API and the token call them `admin` and `owner`. `reviewer`, `viewer` and `guest` stay in the backend permission table for later modules; no account can hold them.
- An admin may verify any value, including their own.
- One college per database. "Today" is always the date in `Asia/Kolkata`.
- Error envelope is unchanged: `{"error": code, "message": text}`. Every response has header `X-Request-Id` (short reference code), exposed through CORS.
- Zero-leak rule: passwords, one-time passwords, reset tokens and reset links never appear in responses, logs, `activity_log` or errors.

## 1. Database: `db/module1.sql`

Three tables, described in [`db/CONTRACT.md`](../../db/CONTRACT.md). One transaction, safe to run again, no psql commands. All functions pin `search_path` and only `ssdf_app` may execute them.

**Accounts**
- `app.get_access_state(user)`: always exactly one row (`user_exists`, `active`, `must_change_password`, `temp_expired`, `role`, `sessions_valid_after`), all false or NULL when missing.
- `app.create_password_reset(email, token_hash, ip, ttl, max_per_hour)`: zero rows and nothing stored if the account is missing, inactive, still has `must_change_password`, or has reached the hourly limit.
- `app.claim_password_reset(token_hash)`: zero rows if unknown, used, expired or inactive; otherwise uses up every open link of that person. The caller rolls back to un-claim.
- `app.complete_password_reset(user)`: clears the one-time password state and sets `sessions_valid_after`.
- Failed sign-ins from before `sessions_valid_after` do not count towards the lockout. An IPv6 /64 counts as one address.
- An update that changes only `last_login_at` or `updated_at` is not logged.

**Ownership and values**
- An assignment is **current** when it is not revoked, today is within its dates and the person is active; **upcoming** when `starts_on` is later than today.
- `app.items(period)`: one row per active item with its owner, deputy, dates, open tasks and latest value in that period. Owner and deputy are the current assignment, else the nearest upcoming one. Open tasks are entries in `draft` or `needs_review`.
- `app.assign_item_owners(items, owner, deputy, start, end)`: overlapping assignments that began earlier are trimmed to end the day before; others are revoked. No person given means that kind ends now. All items or none.
- `app.end_item_ownership(item)`, and `app.handover_ownership(from, to)`, which moves every current and upcoming assignment, all or nothing. If the successor would be both owner and deputy of an item, the owner row stays.
- `app.save_item_value(item, period, value, evidence)`: updates the latest entry of the period unless it is verified; then it adds a new one.
- `app.submit_entry(...)`: adds an entry from the submission panel. An admin who submits an unknown code also creates the item.
- `app.set_entry_status(entry, status, note, seen)` and `app.verify_item_value(item, period, seen)`: `seen` is the time of the version the verifier saw; a different one is refused with `value_changed`.
- The period of the ownership screens is `REPORTING_CYCLE` in the backend settings.
- Logged: `ownership.assigned`, `ownership.ended`, `ownership.handed_over`, `item.value_saved` (old and new value), `item.value_verified`, `submission.created`, `submission.status_changed`.

Function errors carry the API code in the PostgreSQL error DETAIL and a user-safe MESSAGE:

| SQLSTATE | HTTP | DETAIL codes |
|---|---|---|
| `P0400` | 400 | `invalid_dates`, `inactive_user` (disabled), `bad_request`, `handover_failed`, `no_value` |
| `P0403` | 403 | `forbidden`, `ownership_expired` |
| `P0404` | 404 | `not_found` |
| `P0409` | 409 | `overlapping_ownership` (owner equals deputy), `value_changed` |

`ownership_expired`: the caller had an assignment that has ended. Message: `Save refused: ownership for "<title>" ended on <YYYY-MM-DD>.` The date is the earlier of `ends_on` and the revocation date.

## 2. Backend: auth (`internal/auth`, `internal/mailer`)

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

## 3. Backend: users (`internal/users`)

- `IsValidRole` accepts only `admin`, `owner` (create, update, bulk).
- `ListUsers(ctx, actorID string, filter ListUsersFilter)`, `ListUsersFilter{Limit int; Cursor, Query, Role, Status string}`. `GET /admin/users?q=&role=&status=&limit=&cursor=`; `q` matches name, email or username (escaped ILIKE, max 200); `role` is `admin` or `owner`; `status` one of `active`, `disabled`, `pending` (active and `must_change_password`).
- `PATCH /admin/users/bulk` `{"user_ids": [1..100 uuids], "role"?, "active"?}` -> `200 {"updated": UserRecord[]}`. One transaction. Own id 400, unknown id 404, last admin 409. Repo: `BulkUpdateUsers(ctx, actorID string, ids []string, patch UpdateUserPatch) ([]UserRecord, error)`; handler `BulkUpdateUsers`.
- `type SignInEvent struct { ID, At, IP, Method, Result }` JSON `id` (string), `at`, `ip` (string, may be empty), `method` (`"password"`), `result` (`success`, `failure`, `delayed` for `locked`; `disabled` maps to `failure`). Repo: `ListRecentSignIns(ctx, actorID, userID string, limit int) ([]SignInEvent, error)`.

## 4. Backend: ownership (`internal/ownership`)

`Item` JSON is exactly the columns of `app.items` except the entry id; dates `YYYY-MM-DD` or null.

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

- `Person`: `id, full_name, email, role, active`; everyone, ordered by name.
- `NewHandler(HandlerOptions{Repo Repository, Users UserReader})`, `NewPGRepository(runner db.TxRunner, cycle string)`. `UserReader` is `GetUser` + `ListRecentSignIns` with the signatures in section 3.
- `PATCH /submissions/{id}/status` to `verified` requires `seen_at` (the `updated_at` the verifier saw); 409 `value_changed` when it differs.
- `submissions.Create`: an owner without a current assignment gets 403 (`ownership_expired` with the same message, or `forbidden`). When an admin submits an unknown element code, the item is added to `data_items` in the same transaction.

## 5. Frontend

- `lib/api/module1.ts` calls the real endpoints when `NEXT_PUBLIC_API_BASE_URL` is set; the mock stays for development without it. Guests and one-time link stay mock-only code and are not reachable from any menu.
- The mock follows the same two-role and admin-may-verify rules.
