---
name: rls-pattern
description: PostgreSQL Row Level Security, database role boundaries and request context for SSDF (one college per installation).
---

# RLS and security pattern (SSDF)

One installation serves one college. There are no tenant tables and no `tenant_id`.

1. **Roles of people**: admin (`users.is_admin`) and owner. No others.
2. **Database roles**: the Go API connects as `ssdf_app` (`LOGIN NOBYPASSRLS`, owns nothing). `anon` and `authenticated` reach no business data; `authenticated` may read only its own `users` row.
3. **Request context**: Go sets `app.user_id` (plus client IP and request id) per transaction. `app.current_user_id()` falls back to `auth.uid()`.
4. **Reads**: RLS on every table in `public`. Wrap function calls in policies as `(select ...)`. An owner sees only what is assigned to them.
5. **Writes**: business tables give `ssdf_app` `SELECT` only. Changes go through `SECURITY DEFINER` functions with a pinned `search_path` that check the caller first. Revoke default execute rights before granting.
6. **Errors**: SQLSTATE `P0400`, `P0403`, `P0404` or `P0409`, the API code in `DETAIL`, a user-safe `MESSAGE`.
7. **Activity log**: append-only; never private data in dictionary entries.
