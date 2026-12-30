---
name: verify-schema
description: How to verify the SSDF PostgreSQL scripts, RLS, triggers and functions on a local database.
---

# Schema verification

Run `db/tests/run_tests.ps1` against a local PostgreSQL. It uses throwaway databases, pastes the scripts as a non-superuser, and drops everything afterwards. Never run tests against a remote database.

Check, and report each as PASS, FAIL or NOT RUN with the output:

1. Every script runs twice, and `module1.sql` again after later scripts, without losing objects or data.
2. An owner reads only what is assigned; a disabled user, a temporary-password user and nobody read nothing.
3. `ssdf_app`, `authenticated` and `anon` have no direct write on business tables.
4. Only an admin can call the admin functions; each refusal has the documented SQLSTATE and code.
5. The last active admin cannot be removed; an account with history cannot be deleted.
6. Every write reaches `activity_log`, which the app cannot change or delete.
7. The access token hook refuses inactive users and is not callable by browser roles.
