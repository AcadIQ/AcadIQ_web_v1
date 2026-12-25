# Module 1 database contract

Source: [`module1.sql`](./module1.sql). Rules for the API are in
[`docs/module1-identity/CONTRACT.md`](../docs/module1-identity/CONTRACT.md).

## Tables (`public`)

**`users`**, one row per `auth.users` row: `id`, `full_name`, `username`, `email`, `is_admin boolean`,
`active boolean`, `must_change_password boolean`, `temp_password_expires_at`, `invite_status`
(`pending`, `sent`, `failed`, `accepted`), `invite_seq`, `last_login_at`, `sessions_valid_after`,
`password_resets jsonb`, `created_at`, `updated_at`.

- E-mail and username are unique, ignoring case.
- `password_resets`: reset links as SHA-256 hashes (`hash`, `ip`, `created_at`, `expires_at`, `used_at`). No application role can read the column.

**`data_items`**: `id`, `framework`, `code`, `title`, `unit`, `active`, `owners jsonb`, `entries jsonb`,
`created_at`, `updated_at`. `(framework, code)` is unique.

- `owners`: `id`, `user_id`, `kind` (`owner`, `deputy`), `starts_on`, `ends_on` (inclusive, null = open), `revoked_at`, `created_by`, `created_at`.
- `entries`: `id`, `period`, `value`, `evidence`, `status` (`draft`, `submitted`, `verified`, `needs_review`, `rejected`), `review_note`, `submitted_by`, `created_at`, `updated_at`, `verified_by`, `verified_at`.
- `app.owners_valid` and `app.entries_valid` are CHECK constraints on the two lists.
- Views `app.v_assignments` and `app.v_entries` show the lists as ordinary rows.

**`activity_log`**: `id`, `at`, `actor_id`, `action`, `target_type`, `target_id`, `email`, `ip`, `detail jsonb`.

- Sign-ins are `login.success`, `login.failure`, `login.locked`, `login.disabled`. Everything else is a change, such as `user.created` or `ownership.assigned`.
- `at` is always set by the server. Rows are never updated or deleted by the application.

## Who can do what

| Role | Access |
|---|---|
| `ssdf_app` (the backend) | `users`: select, insert, and update of listed columns, never `password_resets`, never delete. `data_items`: select only; all writes go through `app.*` functions. `activity_log`: select (admins all, others their own) and insert |
| `authenticated` | Its own `users` row, read only |
| `anon` | Nothing |
| `supabase_auth_admin` | `id`, `is_admin`, `active` of `users`, and `public.custom_access_token_hook` |

All three tables have row level security. The backend sets `app.user_id` for each transaction, and the
rules ask the database, not the token, who is an admin.

## Rules the database enforces

- Only an active admin can add people or change `is_admin`, `active`, name, username or e-mail.
- The last active admin cannot be removed, demoted or disabled (`P0409`).
- Disabling an account, or setting `sessions_valid_after`, ends its open reset links.
- Two owners (or two deputies) of one item on one day are impossible.
- Changes to one item wait for each other (row lock), so no entered value is lost when two people save together.
- Only an admin, or a current owner or deputy, can save a value. Only an admin can verify.
- "Today" is the date in `Asia/Kolkata`.
