# Module 1 Identity, Tenancy & Access Control — Adversarial Security & Correctness Review

**Reviewer:** `adversarial-reviewer` (fresh-context review)  
**Scope:** `.claude/skills/tenant-rls-pattern/SKILL.md`, `.claude/skills/verify-schema/SKILL.md`, `db/CONTRACT.md`, `db/migrations/0001_module1_identity.sql`, `db/tests/00_supabase_stub.sql`, `db/tests/01_module1_tests.sql`, `db/tests/99_schema_gate.sql`  
**Verification Environment:** Static analysis + empirical execution against isolated PostgreSQL 18.3 (`C:\Program Files\PostgreSQL\18\bin`) with `00_supabase_stub.sql`, idempotent double-run of `0001_module1_identity.sql`, `01_module1_tests.sql`, `99_schema_gate.sql`, and custom exploit tests.

---

## Executive Summary

Baseline migration idempotency, `01_module1_tests.sql` (Checks 2–9), and `99_schema_gate.sql` all pass on PostgreSQL 18.3. Core cross-tenant RLS boundaries for `ssdf_app`, browser role isolation (`anon`, `authenticated`), `SECURITY DEFINER` `search_path` hygiene against `pg_temp` shadowing, and composite FK `created_by` checks held up under adversarial testing.

However, adversarial testing uncovered **2 High**, **5 Medium**, and **3 Low** severity security/correctness vulnerabilities:
- **High:** The last-active-admin guard can be completely bypassed under concurrent `REPEATABLE READ` transactions (leaving 0 active admins), and `public.custom_access_token_hook` issues valid JWTs for users belonging to `suspended`, `closed`, or `provisioning` tenants.
- **Medium:** `app.is_owner_of()` is vulnerable to session `TimeZone` manipulation (`CURRENT_DATE`) and grants ownership to deactivated users (`profiles.active = false`); `element_owners` permits multiple overlapping bounded primary `owner` rows; `DELETE` on `profiles` is completely unaudited while `ssdf_app` can spoof `audit_log` rows; `99_schema_gate.sql` misses permissive `PUBLIC` policies and function/schema grants; and `login_events` `tenant_id IS NULL` rows are write-only for `ssdf_app` while allowing arbitrary `user_id` values.

---

## Findings

### [HIGH-1] Last-Active-Admin Guard Bypassed Under Concurrent `REPEATABLE READ` Transactions

- **Location:** `db/migrations/0001_module1_identity.sql#L289-L350` (`app.guard_last_active_admin()`), `db/CONTRACT.md#L226-L235`
- **Root Cause:** `app.guard_last_active_admin()` uses `pg_advisory_xact_lock(hashtextextended(OLD.tenant_id::text, 0))` to serialize concurrent updates/deletes, then runs `SELECT count(*) ... FROM public.profiles`. In PostgreSQL, an advisory lock serializes *execution* but does **not** refresh the transaction snapshot of a `REPEATABLE READ` transaction. When a tenant has two active admins (`A1`, `A2`) and two `REPEATABLE READ` transactions start before either commits, Session 2 waits on the advisory lock until Session 1 commits, then evaluates `SELECT count(*)` against Session 2's frozen pre-Session-1 snapshot. Session 2 still sees `A1` as an active admin (`count = 1`) and commits—leaving **0 active admins**. (Unlike `SERIALIZABLE`, `REPEATABLE READ` does not detect write skew across disjoint rows.)
- **Reproducing SQL (empirically verified on PostgreSQL 18.3 → `remaining active admins = 0`):**
  ```sql
  -- Fixture: Tenant Alpha has two active admins A1 and A2.
  -- Session 1:
  BEGIN ISOLATION LEVEL REPEATABLE READ;
  SET LOCAL ROLE ssdf_app;
  SELECT set_config('app.tenant_id', 'a0000000-0000-4000-8000-000000000001', true);
  UPDATE public.profiles SET role = 'viewer' WHERE id = 'a1000000-0000-4000-8000-000000000001';
  SELECT pg_sleep(2); -- hold advisory lock while Session 2 begins and waits
  COMMIT;

  -- Session 2 (started while Session 1 is sleeping):
  BEGIN ISOLATION LEVEL REPEATABLE READ;
  SET LOCAL ROLE ssdf_app;
  SELECT set_config('app.tenant_id', 'a0000000-0000-4000-8000-000000000001', true);
  UPDATE public.profiles SET role = 'viewer' WHERE id = 'a2000000-0000-4000-8000-000000000002';
  COMMIT;

  -- Result after both COMMIT:
  SELECT count(*) FROM public.profiles
   WHERE tenant_id = 'a0000000-0000-4000-8000-000000000001'
     AND role = 'admin' AND active = true;
  -- Returns: 0
  ```
- **Remediation:** Before counting in `app.guard_last_active_admin()`, lock the remaining active admin rows with `FOR UPDATE` (in deterministic `id` order):
  ```sql
  PERFORM 1
    FROM public.profiles p
   WHERE p.tenant_id = OLD.tenant_id
     AND p.role = 'admin'
     AND p.active = true
     AND p.id <> OLD.id
   ORDER BY p.id
   FOR UPDATE;
  ```
  In `REPEATABLE READ`, locking a row modified by Session 1 raises `SQLSTATE 40001` (`could not serialize access due to concurrent update`), preventing the write skew. (Alternatively, raise an error if `current_setting('transaction_isolation') = 'repeatable read'`.)

---

### [HIGH-2] `custom_access_token_hook` Issues Valid Tokens for `suspended`, `closed`, and `provisioning` Tenants

- **Location:** `db/migrations/0001_module1_identity.sql#L640-L719`, `#L765-L767`, `db/CONTRACT.md#L271-L281`, `.claude/skills/tenant-rls-pattern/SKILL.md#L28`
- **Root Cause:** `public.tenants` defines lifecycle status (`'provisioning'`, `'active'`, `'suspended'`, `'closed'`), and `SKILL.md` notes granting `SELECT` + RLS on `public.tenants` to `supabase_auth_admin` "if checked". However, `public.custom_access_token_hook(jsonb)` only queries `public.profiles` (`p.active`) and never checks `public.tenants.status`. Nor do any `ssdf_app` RLS policies check tenant status. As a result, users belonging to a suspended or closed institution continue to authenticate and receive valid JWTs containing `app_metadata.tenant_id` and `app_metadata.role`.
- **Reproducing SQL (empirically verified on PostgreSQL 18.3):**
  ```sql
  -- Tenant Beta has status = 'suspended', user b1 has active = true:
  BEGIN;
  SET LOCAL ROLE supabase_auth_admin;
  SELECT public.custom_access_token_hook(
      jsonb_build_object('user_id', 'b1000000-0000-4000-8000-000000000001', 'claims', '{}'::jsonb)
  );
  -- Returns valid claims:
  -- {"claims": {"app_metadata": {"role": "admin", "tenant_id": "b0000000-0000-4000-8000-000000000002"}}, ...}
  ROLLBACK;
  ```
- **Remediation:**
  1. Grant `SELECT ON public.tenants TO supabase_auth_admin` and add RLS policy `tenants_supabase_auth_admin_select` (`FOR SELECT TO supabase_auth_admin USING (true)`).
  2. Join `public.tenants t ON t.id = p.tenant_id` inside `public.custom_access_token_hook` and reject login (HTTP 403) when `t.status <> 'active'`.

---

### [MEDIUM-1] `app.is_owner_of()` & `element_owners.valid_from` Depend on Session `TimeZone` (`CURRENT_DATE`) and Ignore `profiles.active`

- **Location:** `db/migrations/0001_module1_identity.sql#L180`, `#L608-L628`, `db/CONTRACT.md#L115`, `#L261-L269`
- **Root Cause:**
  1. Both `element_owners.valid_from` (`DEFAULT CURRENT_DATE`) and `app.is_owner_of()` (`CURRENT_DATE >= eo.valid_from AND (eo.valid_to IS NULL OR CURRENT_DATE <= eo.valid_to)`) use `CURRENT_DATE`, which depends on the PostgreSQL session's `TimeZone` GUC rather than UTC. Any session running with a non-UTC timezone (up to UTC−12 / UTC+14, a 26-hour span) evaluates ownership expiry/activation on a different calendar date than UTC.
  2. `app.is_owner_of()` does not join `public.profiles` to check `p.active = true`. A deactivated user (`active = false`) still evaluates to `true` as an element owner/deputy.
- **Reproducing SQL (empirically verified on PostgreSQL 18.3):**
  ```sql
  -- 1. Timezone revival of an expired ownership row:
  BEGIN;
  SET LOCAL ROLE ssdf_app;
  SELECT set_config('app.tenant_id', 'a0000000-0000-4000-8000-000000000001', true);
  SELECT set_config('app.user_id',   'a2000000-0000-4000-8000-000000000002', true);
  INSERT INTO public.element_owners (tenant_id, element_code, user_id, kind, valid_from, valid_to)
  VALUES ('a0000000-0000-4000-8000-000000000001', 'EL-EXP', 'a2000000-0000-4000-8000-000000000002', 'owner',
          (now() AT TIME ZONE 'UTC')::date - 5, (now() AT TIME ZONE 'UTC')::date - 1);

  SET LOCAL TIME ZONE 'UTC';
  SELECT app.is_owner_of('EL-EXP');        -- Returns: false (expired in UTC)

  SET LOCAL TIME ZONE 'Etc/GMT+12';
  SELECT app.is_owner_of('EL-EXP');        -- Returns: true (revived!)
  ROLLBACK;

  -- 2. Deactivated user still satisfies app.is_owner_of():
  BEGIN;
  UPDATE public.profiles SET active = false WHERE id = 'a2000000-0000-4000-8000-000000000002';
  SET LOCAL ROLE ssdf_app;
  SELECT set_config('app.tenant_id', 'a0000000-0000-4000-8000-000000000001', true);
  SELECT set_config('app.user_id',   'a2000000-0000-4000-8000-000000000002', true);
  INSERT INTO public.element_owners (tenant_id, element_code, user_id, kind)
  VALUES ('a0000000-0000-4000-8000-000000000001', 'EL-INACT', 'a2000000-0000-4000-8000-000000000002', 'owner');
  SELECT app.is_owner_of('EL-INACT');      -- Returns: true
  ROLLBACK;
  ```
- **Remediation:**
  - Replace `CURRENT_DATE` with `(now() AT TIME ZONE 'UTC')::date` in `element_owners.valid_from` default and `app.is_owner_of()`.
  - Join `public.profiles p ON p.tenant_id = eo.tenant_id AND p.id = eo.user_id AND p.active = true` inside `app.is_owner_of()`.

---

### [MEDIUM-2] `element_owners` Permits Multiple Overlapping Bounded Primary `owner` Rows

- **Location:** `db/migrations/0001_module1_identity.sql#L192-L194`, `db/CONTRACT.md#L128`
- **Root Cause:** `element_owners_primary_owner_uniq` only enforces uniqueness `WHERE kind = 'owner' AND valid_to IS NULL`. It does not prevent multiple overlapping `kind = 'owner'` rows that have a non-null `valid_to`, nor does it prevent a bounded `kind = 'owner'` row from overlapping an open-ended (`valid_to IS NULL`) `kind = 'owner'` row.
- **Reproducing SQL (empirically verified on PostgreSQL 18.3 → 3 simultaneous primary owners inserted):**
  ```sql
  BEGIN;
  SET LOCAL ROLE ssdf_app;
  SELECT set_config('app.tenant_id', 'a0000000-0000-4000-8000-000000000001', true);
  INSERT INTO public.element_owners (tenant_id, element_code, user_id, kind, valid_from, valid_to)
  VALUES
      ('a0000000-0000-4000-8000-000000000001', 'EL-OVERLAP', 'a1000000-0000-4000-8000-000000000001', 'owner', '2026-01-01', '2026-12-31'),
      ('a0000000-0000-4000-8000-000000000001', 'EL-OVERLAP', 'a2000000-0000-4000-8000-000000000002', 'owner', '2026-06-01', '2026-12-31'),
      ('a0000000-0000-4000-8000-000000000001', 'EL-OVERLAP', 'a1000000-0000-4000-8000-000000000001', 'owner', '2026-06-01', NULL);
  -- Succeeds (3 overlapping primary owners for the same element)!
  ROLLBACK;
  ```
- **Remediation:** Enable `btree_gist` (if available on target Supabase/PG tiers) and replace/supplement the partial unique index with an exclusion constraint:
  ```sql
  ALTER TABLE public.element_owners
      ADD CONSTRAINT element_owners_primary_owner_no_overlap
      EXCLUDE USING gist (
          tenant_id WITH =,
          element_code WITH =,
          daterange(valid_from, COALESCE(valid_to, 'infinity'::date), '[]') WITH &&
      )
      WHERE (kind = 'owner');
  ```
  (Also consider `UNIQUE` / exclusion for duplicate active `deputy` rows for the same `(tenant_id, element_code, user_id)`.)

---

### [MEDIUM-3] Unaudited `DELETE` on `public.profiles` & Unrestricted `audit_log` Direct `INSERT` Spoofing

- **Location:** `db/migrations/0001_module1_identity.sql#L354-L465`, `#L927-L932`, `db/CONTRACT.md#L181-L207`, `#L236-L248`
- **Root Cause:**
  1. `trg_profiles_audit_changes` is defined as `AFTER INSERT OR UPDATE ON public.profiles`. Although `ssdf_app` is granted `DELETE` on `public.profiles` (`profiles_ssdf_delete`), deleting a profile emits **no** row in `public.audit_log`.
  2. When a privileged role moves a profile across tenants (`UPDATE public.profiles SET tenant_id = ...`), `audit_profile_changes()` logs only to `NEW.tenant_id`, leaving the original tenant (`OLD.tenant_id`) with no audit record of the removal and placing `OLD` (prior tenant data) into `NEW.tenant_id`'s `audit_log`.
  3. `audit_log_ssdf_insert` only checks `WITH CHECK (tenant_id = (select app.current_tenant_id()))`. `ssdf_app` can insert forged `audit_log` rows with any `actor_id` (including cross-tenant UUIDs or non-existent UUIDs), any `at` timestamp (backdating), and trigger-reserved actions like `'profile.role_changed'`.
- **Reproducing SQL (empirically verified on PostgreSQL 18.3):**
  ```sql
  BEGIN;
  SET LOCAL ROLE ssdf_app;
  SELECT set_config('app.tenant_id', 'a0000000-0000-4000-8000-000000000001', true);
  SELECT set_config('app.user_id',   'a1000000-0000-4000-8000-000000000001', true);

  -- 1. Spoofed audit_log entry with Tenant B's user as actor_id & backdated timestamp:
  INSERT INTO public.audit_log (tenant_id, actor_id, action, target_type, target_id, detail, at)
  VALUES ('a0000000-0000-4000-8000-000000000001', 'b1000000-0000-4000-8000-000000000001',
          'profile.role_changed', 'profile', 'fake', '{"spoofed": true}'::jsonb, '2000-01-01T00:00:00Z');

  -- 2. Deleting a profile produces zero audit_log deletion records:
  DELETE FROM public.profiles WHERE id = 'a2000000-0000-4000-8000-000000000002';
  SELECT action, count(*) FROM public.audit_log
   WHERE target_id = 'a2000000-0000-4000-8000-000000000002' GROUP BY action;
  -- Returns only: profile.created | 1 (no deletion event recorded)
  ROLLBACK;
  ```
- **Remediation:**
  - Extend `trg_profiles_audit_changes` to `AFTER INSERT OR UPDATE OR DELETE`, emitting `'profile.deleted'` on `DELETE` (skipping or handling gracefully when the parent `tenants` row is cascade-deleted) and recording a departure event in `OLD.tenant_id` if `NEW.tenant_id <> OLD.tenant_id`.
  - Constrain `audit_log_ssdf_insert` `WITH CHECK` to enforce `actor_id IS NULL OR actor_id = (select app.current_user_id())` (and consider a `DEFAULT now()` or trigger enforcing `at = now()` on non-migration inserts).

---

### [MEDIUM-4] `99_schema_gate.sql` Policy/Privilege Blind Spots & Incomplete Function Revocation in `20_security.sql`

- **Location:** `db/migrations/0001_module1_identity.sql#L729-L744`, `db/tests/99_schema_gate.sql#L97-L212`, `db/CONTRACT.md#L297`
- **Root Cause:**
  1. `CONTRACT.md` §5.2 item 1 requires `REVOKE ALL` on "all tables/sequences/functions in `public`" from `PUBLIC, anon, authenticated`. `0001_module1_identity.sql` revokes `ALL` on `ALL TABLES`/`ALL SEQUENCES` in `public`, and `ALL FUNCTIONS` in `app`, but **omits** `REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC, anon, authenticated;` (only revoking `custom_access_token_hook(jsonb)` individually). Any pre-existing or extension function in `public` remains executable by `PUBLIC`/`anon`/`authenticated`.
  2. `db/tests/99_schema_gate.sql` checks only whether `pg_policies.cmd` contains `'SELECT'`, `'INSERT'`, `'UPDATE'`, `'DELETE'`. It never checks `permissive`, `roles`, or `qual` / `with_check`. A permissive `TO PUBLIC USING (true)` policy passes the schema gate without error. It also does not verify `EXECUTE` revocations on `app.*` functions for `PUBLIC`/`anon`/`authenticated`, nor `SET search_path` (`proconfig`) on `SECURITY DEFINER` functions.
- **Reproducing SQL (empirically verified on PostgreSQL 18.3):**
  ```sql
  BEGIN;
  CREATE POLICY evil_leak_all ON public.profiles FOR SELECT TO PUBLIC USING (true);
  \i db/tests/99_schema_gate.sql
  -- Outputs: NOTICE: SCHEMA GATE PASSED: All Module 1 tables, RLS policies, and privilege boundaries verified.
  ROLLBACK;
  ```
- **Remediation:**
  - Add `REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC, anon, authenticated;` (and `REVOKE CREATE ON SCHEMA public FROM PUBLIC;` for defense-in-depth across PG versions) in `20_security.sql`.
  - Update `99_schema_gate.sql` to assert: (a) no policies apply to `PUBLIC` or `anon` (and `authenticated` only on `profiles` `SELECT` with `auth.uid()`), (b) no `USING (true)`/`WITH CHECK (true)` on tenant-scoped tables for `ssdf_app`, (c) `PUBLIC`/`anon`/`authenticated` have zero `EXECUTE` on any `app.*` or `public.*` functions, and (d) every `SECURITY DEFINER` function in `public`/`app` sets `search_path` without `pg_temp` precedence.

---

### [MEDIUM-5] `login_events` `tenant_id IS NULL` Rows Are Write-Only for `ssdf_app` and Permit Arbitrary `user_id`

- **Location:** `db/migrations/0001_module1_identity.sql#L231-L251`, `#L905-L918`, `db/CONTRACT.md#L157-L178`
- **Root Cause:**
  1. `login_events_ssdf_insert` allows `tenant_id IS NULL` with no restriction on `user_id` (and `user_id` has no FK). `ssdf_app` can insert `tenant_id = NULL` rows populated with any `user_id` (even when `app.tenant_id` is unset or belongs to another tenant).
  2. `login_events_ssdf_select` uses `USING (tenant_id = (select app.current_tenant_id()))`. Because `NULL = <uuid>` and `NULL = NULL` both evaluate to `UNKNOWN`, `ssdf_app` can **never** `SELECT` rows where `tenant_id IS NULL`—including unknown-account login failures (breaking any `ssdf_app` lockout/rate-limit query using `login_events_email_at_idx`) and events orphaned by tenant deletion (`ON DELETE SET NULL`).
- **Reproducing SQL (empirically verified on PostgreSQL 18.3):**
  ```sql
  BEGIN;
  SET LOCAL ROLE ssdf_app;
  SELECT set_config('app.tenant_id', '', true);
  INSERT INTO public.login_events (tenant_id, user_id, email, result)
  VALUES (NULL, 'b1000000-0000-4000-8000-000000000001', 'b1@beta.test', 'failure');

  SELECT count(*) FROM public.login_events WHERE email = 'b1@beta.test';
  -- Returns: 0 (ssdf_app cannot read back the failure event it just wrote)
  ROLLBACK;
  ```
- **Remediation:**
  - Add `CHECK (tenant_id IS NOT NULL OR user_id IS NULL)` on `login_events` if `tenant_id IS NULL` is strictly for unknown accounts, or enforce `(tenant_id, user_id) REFERENCES profiles(tenant_id, id)` when both are non-null.
  - Provide a dedicated narrow `SECURITY DEFINER` function (e.g., `app.count_recent_login_failures(p_email text, p_window interval)`) for rate-limiting without exposing raw cross-tenant `login_events`, or explicitly document that lockout checks on `tenant_id IS NULL` rows cannot run as `ssdf_app`.

---

### [LOW-1] `profiles.email` Uniqueness Is Case-Sensitive

- **Location:** `db/migrations/0001_module1_identity.sql#L149`, `db/CONTRACT.md#L83`
- **Root Cause:** `CONSTRAINT profiles_tenant_id_email_uniq UNIQUE (tenant_id, email)` uses bytewise `text` comparison. `'Admin@College.edu'` and `'admin@college.edu'` are treated as distinct emails within the same tenant, creating account duplication and login-event lookup (`login_events_email_at_idx`) mismatches.
- **Reproducing SQL:**
  ```sql
  BEGIN;
  INSERT INTO auth.users (id, email) VALUES ('d1000000-0000-4000-8000-000000000001', 'A1@alpha.test');
  INSERT INTO public.profiles (id, tenant_id, full_name, email, role)
  VALUES ('d1000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'Dup', 'A1@alpha.test', 'viewer');
  -- Succeeds alongside existing 'a1@alpha.test' in the same tenant!
  ROLLBACK;
  ```
- **Remediation:** Add `CREATE UNIQUE INDEX IF NOT EXISTS profiles_tenant_id_lower_email_uniq ON public.profiles (tenant_id, lower(email));` (and similarly normalize or index `lower(email)` on `login_events`).

---

### [LOW-2] Deleting Sole Active Admin from `auth.users` Fails Cascade with `P0409`

- **Location:** `db/migrations/0001_module1_identity.sql#L146`, `#L300-L308`
- **Root Cause:** `profiles_id_auth_users_fk` specifies `ON DELETE CASCADE`, and `guard_last_active_admin()` only exempts cascade deletes when the parent `public.tenants` row is gone. If an administrator deletes a user in Supabase Auth (`auth.users`) who happens to be the sole active admin of an active tenant, `DELETE FROM auth.users` aborts with `SQLSTATE P0409`.
- **Reproducing SQL (empirically verified on PostgreSQL 18.3):**
  ```sql
  BEGIN;
  -- Assuming a1 is sole active admin of Tenant Alpha:
  DELETE FROM auth.users WHERE id = 'a1000000-0000-4000-8000-000000000001';
  -- ERROR: P0409: Cannot remove, demote, deactivate, or move the last active admin of tenant ...
  ROLLBACK;
  ```
- **Remediation:** Confirm whether blocking Supabase Auth user deletion for a sole active admin is desired behavior; if so, document it in `CONTRACT.md` and Go/admin runbooks (must promote another admin before deleting the user in Auth).

---

### [LOW-3] `app.current_tenant_id()` Silently Falls Back to `auth.jwt()` When `app.tenant_id` Is Blank (`''`)

- **Location:** `db/migrations/0001_module1_identity.sql#L534-L562`, `db/CONTRACT.md#L254-L256`
- **Root Cause:** When `app.tenant_id` is invalid (`'not-a-uuid'`), `app.current_tenant_id()` immediately returns `NULL`. However, when `app.tenant_id` is empty (`''`) or whitespace (`'   '`), `nullif(btrim(...), '')` becomes `NULL` and falls through to `auth.jwt() -> 'app_metadata' ->> 'tenant_id'`. On a pooled `ssdf_app` connection where a prior session accidentally leaked `request.jwt.claims` (non-local `set_config(..., false)`) and the current request clears `app.tenant_id` to `''`, `app.current_tenant_id()` would silently adopt the stale JWT's `tenant_id` instead of failing closed.
- **Remediation:** Always use `set_config(..., true)` (transaction-local) in Go middleware, and optionally return `NULL` when `current_setting('app.tenant_id', true) IS NOT NULL` (distinguishing "explicitly cleared to `''`" from "never set `NULL`", though note `SET LOCAL app.tenant_id = ''` vs `RESET` semantics in PostgreSQL).

---

## Verified-Safe Controls (No Vulnerability Found)

1. **Cross-tenant `created_by` FKs (`element_owners_created_by_fk`, `guest_grants_created_by_fk`):** Composite FKs `(tenant_id, created_by) REFERENCES public.profiles(tenant_id, id) ON DELETE SET NULL (created_by)` rejected cross-tenant `created_by` inserts (`foreign_key_violation`), and parent `tenants` cascade deletion completed cleanly even with active admins and `created_by` references present.
2. **`SECURITY DEFINER` `search_path` / `pg_temp` shadowing:** Creating `pg_temp.current_user_id()` as `ssdf_app` did **not** hijack `app.audit_profile_changes()` (`actor_id` still resolved via `app.current_user_id()`).
3. **Function `EXECUTE` grants on existing functions:** Verified via `pg_proc` inspection on PG 18.3: `PUBLIC`, `anon`, and `authenticated` have `false` (`EXECUTE` denied) on all 6 `app.*` functions and on `public.custom_access_token_hook`; `ssdf_app` has `EXECUTE` only on `current_tenant_id()`, `current_user_id()`, and `is_owner_of(text)`; `supabase_auth_admin` has `EXECUTE` only on `custom_access_token_hook(jsonb)`.
4. **Malformed payloads in `custom_access_token_hook`:** JSON arrays (`'[]'::jsonb`), `claims: null`, and non-object `app_metadata` (`'"oops"'`) all behaved safely without unhandled exceptions.
5. **Single-statement multi-row `UPDATE`/`DELETE` on `profiles`:** Updating/deleting all active admins in one statement (`UPDATE public.profiles SET role = 'viewer' WHERE tenant_id = ...`) was **blocked** with `SQLSTATE P0409` on the last remaining admin row (PostgreSQL command visibility increments across trigger invocations).

---

## Loop 2 Verification Addendum

**Re-Audit Date:** 2026-12-10  
**Reviewer:** `adversarial-reviewer` (fresh-context re-audit)  
**Scope:** `db/CONTRACT.md`, `db/migrations/0001_module1_identity.sql`, `db/tests/01_module1_tests.sql`, `db/tests/99_schema_gate.sql`  
**Environment:** Isolated PostgreSQL 18.3 (`C:\Program Files\PostgreSQL\18\bin`, data dir `pg18_review2`, stopped after each run)  
**Baseline Suite Results:**
- `00_supabase_stub.sql`: PASS
- `0001_module1_identity.sql` (Run 1 & Run 2): PASS (0 errors, idempotent)
- `01_module1_tests.sql` (Checks 2–9): PASS
- `99_schema_gate.sql`: PASS (`SCHEMA GATE PASSED: All Module 1 tables, RLS policies, and privilege boundaries verified.`)

### Remediation Verification Summary

| Finding | Status | Verification Summary |
| :--- | :--- | :--- |
| `[HIGH-1]` Concurrent `REPEATABLE READ` admin demotion | **RESOLVED** | Blocks with `40001` across all tested `REPEATABLE READ` concurrency patterns (`remaining active admins = 1`). |
| `[HIGH-2]` `custom_access_token_hook` non-active tenants | **RESOLVED** | Rejects `suspended`, `provisioning`, and `closed` tenants with HTTP 403 `"Tenant is not active"`. |
| `[MEDIUM-1]` `is_owner_of()` TZ & `profiles.active` | **RESOLVED** | Uses `(now() AT TIME ZONE 'UTC')::date` and joins `public.profiles ... AND p.active = true`. |
| `[MEDIUM-2]` Overlapping primary owners & `btree_gist` ACLs | **RESOLVED** | `element_owners_primary_owner_no_overlap` rejects overlaps (`23P01`); `213/213` `public` procs non-executable by `PUBLIC`/`anon`/`authenticated`/`ssdf_app`; `ssdf_app` DML on `element_owners` works cleanly. |
| `[MEDIUM-3]` Profile `DELETE` audit & `audit_log` spoofing | **RESOLVED** *(with 1 new Low)* | `profile.deleted`, `profile.tenant_moved_out`/`in`, `actor_id` check, and top-level `at = now()` enforced; nested `pg_temp` trigger bypass noted as `[NEW-LOW-1]`. |
| `[MEDIUM-4]` `99_schema_gate.sql` & function revocations | **RESOLVED** | Gate rejects `PUBLIC`/`anon`/`authenticated` policy leaks, `USING (true)` on `ssdf_app`, and `app.*` grants; `REVOKE CREATE ON SCHEMA public FROM PUBLIC` & `REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public` applied. |
| `[MEDIUM-5]` `login_events` `NULL` tenant / `user_id` | **RESOLVED** | Enforces `(tenant_id IS NULL AND user_id IS NULL)`; `app.count_recent_login_failures()` counts recent failures safely as `ssdf_app`. |
| `[LOW-1]` Case-sensitive `profiles.email` | **RESOLVED** | `profiles_tenant_id_lower_email_uniq` rejects case-variant duplicates (`23505`). |
| `[LOW-2]` `auth.users` sole-admin cascade `P0409` | **ACKNOWLEDGED** | Documented intentionally in `db/CONTRACT.md#L237`. |
| `[LOW-3]` Blank `app.tenant_id` JWT fallback | **OPEN (Low)** | `app.current_tenant_id()` still falls back to `auth.jwt()` when `app.tenant_id` is `''`; mitigated by transaction-local `set_config(..., true)`. |

**Open High/Medium Findings:** **None (0 High, 0 Medium).**

---

### Detailed Empirical Checks

1. **`[HIGH-1]` Concurrent `REPEATABLE READ` Last-Admin Guard (`app.guard_last_active_admin()`, `0001_module1_identity.sql#L320-L384`):**
   - **Verified Fixed.** After acquiring `pg_advisory_xact_lock(hashtextextended(OLD.tenant_id::text, 0))`, the trigger locks remaining active admin rows (`ORDER BY p.id FOR UPDATE`).
   - **Empirical Results (2 active admins `A1`, `A2`, parallel `psql` sessions):**
     - *Scenario 1 (`REPEATABLE READ` + `REPEATABLE READ`, Session 1 updates `A1` -> `'viewer'` and sleeps 2s; Session 2 updates `A2` -> `'viewer'`):* Session 1 committed; Session 2 failed with `ERROR: 40001: could not serialize access due to concurrent update` at `ExecLockRows`. Remaining active admins: `1`.
     - *Scenario 2 (`REPEATABLE READ` + `REPEATABLE READ`, Session 1 freezes snapshot via `SELECT count(*)`, sleeps 2s while Session 2 updates `A2` -> `'viewer'` and commits, then Session 1 updates `A1` -> `'viewer'`):* Session 2 committed; Session 1 failed with `ERROR: 40001: could not serialize access due to concurrent update`. Remaining active admins: `1`.
     - *Scenario 3 (`REPEATABLE READ` + `REPEATABLE READ`, Session 1 runs `DELETE` on `A1`, sleeps 2s; Session 2 updates `A2` `active = false`):* Session 1 committed; Session 2 failed with `ERROR: 40001: could not serialize access due to concurrent update`. Remaining active admins: `1`.
     - *Scenario 4 (`READ COMMITTED` + `READ COMMITTED`, concurrent demotion):* Session 1 committed; Session 2 failed with `ERROR: P0409: Cannot remove, demote, deactivate, or move the last active admin of tenant ...`. Remaining active admins: `1`.
     - *Operational Note (Deadlock under pre-locked rows):* If two concurrent `READ COMMITTED` transactions lock separate admin rows (`UPDATE ... SET full_name = ...`) *before* demoting them, row-lock vs. advisory-lock inversion triggers `ERROR: 40P01: deadlock detected` on one session while preserving `1` active admin (no security bypass).

2. **`[HIGH-2]` `public.custom_access_token_hook(jsonb)` (`0001_module1_identity.sql#L807-L897`, `#L945-L948`, `#L974-L978`):**
   - **Verified Fixed.** `supabase_auth_admin` has `SELECT` on `public.tenants` via `tenants_supabase_auth_admin_select` (`USING (true)`), and `custom_access_token_hook` joins `public.tenants` and checks `v_tenant_status <> 'active'`.
   - **Empirical Results:** Tested `'suspended'` (`01_module1_tests.sql` Check 8f), `'provisioning'`, and `'closed'` tenants as `supabase_auth_admin` — all returned `{"error": {"message": "Tenant is not active", "http_code": 403}}`. `supabase_auth_admin` has zero `INSERT`/`UPDATE`/`DELETE` grants and zero access to `app.*` functions.

3. **`[MEDIUM-1]` UTC Dates & `profiles.active` in `app.is_owner_of()` (`0001_module1_identity.sql#L189`, `#L743-L767`):**
   - **Verified Fixed.** `element_owners.valid_from` defaults to `((now() AT TIME ZONE 'UTC')::date)` and `app.is_owner_of(text)` joins `public.profiles` requiring `p.active = true` while comparing `(now() AT TIME ZONE 'UTC')::date`. Verified in `01_module1_tests.sql` Check 9f under `SET LOCAL TIME ZONE 'Etc/GMT+12'` and deactivated user `A3`.

4. **`[MEDIUM-2]` `element_owners` Exclusion Constraint & `btree_gist` Privilege Check (`0001_module1_identity.sql#L21`, `#L201-L220`, `#L911`):**
   - **Verified Fixed.**
   - **Empirical Privilege Inspection (`pg_proc` across `public` and `app`):**
     - `public` contains `213` functions (`212` from `btree_gist` + `custom_access_token_hook`). `REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC, anon, authenticated;` left `0` functions executable by `PUBLIC`, `anon`, `authenticated`, or `ssdf_app` (`custom_access_token_hook` is executable only by `supabase_auth_admin`).
     - `app` functions are executable only by `ssdf_app` (`current_tenant_id`, `current_user_id`, `is_owner_of`, `count_recent_login_failures`) and denied (`false`) to `PUBLIC`, `anon`, and `authenticated`.
   - **Empirical `ssdf_app` DML Check:** As `ssdf_app`, `INSERT`, `UPDATE`, and `DELETE` on `public.element_owners` succeeded cleanly without any `btree_gist` permission errors, while overlapping bounded->owner updates (`deputy` -> `owner`) and boundary-touching open-ended inserts both raised `SQLSTATE 23P01` (`exclusion_violation`).

5. **`[MEDIUM-3]` Audit Triggers & `audit_log` Anti-Spoofing (`0001_module1_identity.sql#L396-L598`, `#L1116-L1120`):**
   - **Verified Fixed for `DELETE` & cross-tenant moves:** `DELETE` on `public.profiles` emits `'profile.deleted'` (and skips cleanly on parent tenant cascade delete); cross-tenant `UPDATE public.profiles SET tenant_id = ...` emits `'profile.tenant_moved_out'` in `OLD.tenant_id` and `'profile.tenant_moved_in'` in `NEW.tenant_id`; `audit_log_ssdf_insert` enforces `actor_id IS NULL OR actor_id = (select app.current_user_id())`.
   - **New Low Finding (`[NEW-LOW-1]`): `app.enforce_audit_log_timestamp()` Bypass via `pg_temp` Trigger:**
     - **Root Cause:** `app.enforce_audit_log_timestamp()` (`0001_module1_identity.sql#L585-L587`) only forces `NEW.at := now()` when `pg_trigger_depth() <= 1`. Because PostgreSQL grants `TEMP` database privilege to `PUBLIC` by default, `ssdf_app` can create a `pg_temp` table with a `BEFORE INSERT` trigger that inserts into `public.audit_log`. Inside that nested insert, `pg_trigger_depth()` evaluates to `2`, bypassing timestamp enforcement.
     - **Reproducing SQL (empirically verified on PostgreSQL 18.3 → `at = 2000-01-01 05:30:00+05:30` persisted):**
       ```sql
       BEGIN;
       SET LOCAL ROLE ssdf_app;
       SELECT set_config('app.tenant_id', 'a0000000-0000-4000-8000-000000000001', true);
       SELECT set_config('app.user_id',   'a1000000-0000-4000-8000-000000000001', true);
       CREATE TEMP TABLE spoof_trigger_src (x int);
       CREATE FUNCTION pg_temp.spoof_audit_fn() RETURNS trigger LANGUAGE plpgsql AS $$
       BEGIN
           INSERT INTO public.audit_log (tenant_id, actor_id, action, target_type, target_id, detail, at)
           VALUES ('a0000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000001',
                   'profile.role_changed', 'profile', 'spoof-temp', '{"spoof":true}'::jsonb, '2000-01-01T00:00:00Z'::timestamptz);
           RETURN NEW;
       END $$;
       CREATE TRIGGER trg_spoof BEFORE INSERT ON pg_temp.spoof_trigger_src
           FOR EACH ROW EXECUTE FUNCTION pg_temp.spoof_audit_fn();
       INSERT INTO pg_temp.spoof_trigger_src VALUES (1);
       SELECT action, target_id, at FROM public.audit_log WHERE target_id = 'spoof-temp';
       ROLLBACK;
       ```
     - **Severity:** **Low** (requires executing DDL + DML as the trusted backend role `ssdf_app`; `tenant_id` and `actor_id` RLS constraints still hold).
     - **Remediation:** Unconditionally set `NEW.at := now()` in `app.enforce_audit_log_timestamp()` (since `app.audit_profile_changes()` also records `now()`), or enforce `NEW.at := now()` whenever `current_user = 'ssdf_app'`.

6. **`[MEDIUM-4]` `99_schema_gate.sql` & `20_security.sql` Revocations (`0001_module1_identity.sql#L907-L923`, `db/tests/99_schema_gate.sql#L234-L347`):**
   - **Verified Fixed.** `REVOKE CREATE ON SCHEMA public FROM PUBLIC` (`has_schema_privilege('public','public','CREATE') = false`) and `REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public` + `ALTER DEFAULT PRIVILEGES` are applied. Empirically verified that `99_schema_gate.sql` rejects: `TO PUBLIC USING (true)`, `TO ssdf_app USING (true)`, and `GRANT EXECUTE ON FUNCTION app.current_tenant_id() TO authenticated`.
   - **Minor Gate Note (Low/Info):** Check 5g in `99_schema_gate.sql#L297-L313` scans `WHERE n.nspname = 'app'` only. If a future migration creates a non-hook function in `public` under a different role (bypassing the migration role's `ALTER DEFAULT PRIVILEGES`) and grants `EXECUTE` to `PUBLIC`/`anon`/`authenticated`, 5g would not flag it unless `n.nspname = 'public'` is also checked.

7. **`[MEDIUM-5]` `login_events` `NULL` Tenant / `user_id` & Failure Counter (`0001_module1_identity.sql#L775-L795`, `#L1101-L1105`):**
   - **Verified Fixed.** `login_events_ssdf_insert` enforces `(tenant_id IS NULL AND user_id IS NULL) OR tenant_id = (select app.current_tenant_id())`, rejecting `(NULL, <uuid>)` with `42501`. `app.count_recent_login_failures(text, interval)` is `SECURITY DEFINER` with `SET search_path = public, pg_temp`, executable only by `ssdf_app`, and returns `0` for `NULL`, blank email, or non-positive intervals (note: extreme intervals such as `'1000000 years'` raise `22008: timestamp out of range`).

8. **`[LOW-1]` Case-Insensitive `profiles.email` (`0001_module1_identity.sql#L160-L161`):**
   - **Verified Fixed.** `profiles_tenant_id_lower_email_uniq` rejects `'A1@alpha.test'` alongside `'a1@alpha.test'` with `SQLSTATE 23505`.
