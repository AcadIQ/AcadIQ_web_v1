-- =============================================================================
-- AcadIQ Single-University 3-Table PostgreSQL RLS, Privilege & Contract Tests
-- Fails fast with RAISE EXCEPTION on any assertion violation.
-- =============================================================================

\set ON_ERROR_STOP on

-- -----------------------------------------------------------------------------
-- 1. Schema Shape, Seed Fixtures & Bootstrap Idempotency / Conflict Guard
-- -----------------------------------------------------------------------------
DO $$
DECLARE
    v_tbl_cnt         bigint;
    v_enum_cnt        bigint;
    v_admin_a         uuid := '11111111-1111-1111-1111-111111111101';
    v_admin_a2        uuid := '11111111-1111-1111-1111-111111111102';
    v_owner_a         uuid := '11111111-1111-1111-1111-111111111103';
    v_reviewer_a      uuid := '11111111-1111-1111-1111-111111111104';
    v_viewer_a        uuid := '11111111-1111-1111-1111-111111111105';
    v_inactive_a      uuid := '11111111-1111-1111-1111-111111111106';
    v_pending_unexp_a uuid := '11111111-1111-1111-1111-111111111107';
    v_pending_exp_a   uuid := '11111111-1111-1111-1111-111111111108';
    v_caught          boolean;
BEGIN
    -- Verify exact 3 tables and 2 enums in public
    SELECT count(*) INTO v_tbl_cnt
      FROM pg_tables
     WHERE schemaname = 'public';
    IF v_tbl_cnt <> 3 THEN
        RAISE EXCEPTION 'Expected exactly 3 tables in public, got %', v_tbl_cnt;
    END IF;

    SELECT count(*) INTO v_enum_cnt
      FROM pg_type t
      JOIN pg_namespace n ON n.oid = t.typnamespace
     WHERE n.nspname = 'public' AND t.typtype = 'e';
    IF v_enum_cnt <> 2 THEN
        RAISE EXCEPTION 'Expected exactly 2 enums in public, got %', v_enum_cnt;
    END IF;

    -- Populate auth.users
    INSERT INTO auth.users (id, email) VALUES
        (v_admin_a,         'admin@acadiq.edu'),
        (v_admin_a2,        'admin2@acadiq.edu'),
        (v_owner_a,         'owner@acadiq.edu'),
        (v_reviewer_a,      'reviewer@acadiq.edu'),
        (v_viewer_a,        'viewer@acadiq.edu'),
        (v_inactive_a,      'inactive@acadiq.edu'),
        (v_pending_unexp_a, 'unexpired@acadiq.edu'),
        (v_pending_exp_a,   'expired@acadiq.edu')
    ON CONFLICT (id) DO NOTHING;

    -- Bootstrap initial admin via ssdf_app
    SET LOCAL ROLE ssdf_app;
    PERFORM app.bootstrap_first_admin(v_admin_a, 'Apex Admin', 'admin@acadiq.edu', 'apex.admin');
    -- Idempotent re-run for same user
    PERFORM app.bootstrap_first_admin(v_admin_a, 'Apex Admin', 'admin@acadiq.edu', 'apex.admin');

    -- Conflict when bootstrapping a different user while an active admin exists
    v_caught := false;
    BEGIN
        PERFORM app.bootstrap_first_admin(v_admin_a2, 'Second Admin', 'admin2@acadiq.edu', 'admin2');
    EXCEPTION WHEN SQLSTATE 'P0409' THEN
        v_caught := true;
    END;
    IF NOT v_caught THEN
        RAISE EXCEPTION 'Expected P0409 when bootstrapping a different active admin';
    END IF;

    -- Seed remaining users as ssdf_app (acting as admin_a)
    PERFORM set_config('app.user_id', v_admin_a::text, true);

    INSERT INTO public.users (id, full_name, username, email, role, active, must_change_password, temp_password_expires_at, invite_status, invite_seq, created_by)
    VALUES
        (v_owner_a,         'Owner User',     'owner.user',     'owner@acadiq.edu',     'owner',    true,  false, NULL, 'accepted', 1, v_admin_a),
        (v_reviewer_a,      'Reviewer User',  'reviewer.user',  'reviewer@acadiq.edu',  'reviewer', true,  false, NULL, 'accepted', 1, v_admin_a),
        (v_viewer_a,        'Viewer User',    'viewer.user',    'viewer@acadiq.edu',    'viewer',   true,  false, NULL, 'accepted', 1, v_admin_a),
        (v_inactive_a,      'Inactive User',  'inactive.user',  'inactive@acadiq.edu',  'viewer',   false, false, NULL, 'accepted', 1, v_admin_a),
        (v_pending_unexp_a, 'Unexpired User', 'unexpired.user', 'unexpired@acadiq.edu', 'viewer',   true,  true,  now() + interval '1 hour', 'sent', 1, v_admin_a),
        (v_pending_exp_a,   'Expired User',   'expired.user',   'expired@acadiq.edu',   'viewer',   true,  true,  now() - interval '1 minute', 'sent', 1, v_admin_a);

    -- Verify single active apex admin partial unique index
    v_caught := false;
    BEGIN
        INSERT INTO public.users (id, full_name, username, email, role, is_apex_admin, active, created_by)
        VALUES (v_admin_a2, 'Second Apex', 'admin2', 'admin2@acadiq.edu', 'admin', true, true, v_admin_a);
    EXCEPTION WHEN SQLSTATE '23505' THEN
        v_caught := true;
    END;
    IF NOT v_caught THEN
        RAISE EXCEPTION 'Expected 23505 from users_single_apex_admin_uniq on second active apex admin';
    END IF;

    PERFORM app.record_login_event(v_admin_a, 'admin@acadiq.edu', '198.51.100.10'::inet, 'success');

    RESET ROLE;
END $$;

-- -----------------------------------------------------------------------------
-- 2. Role Boundaries (authenticated own row only, anon zero grants)
-- -----------------------------------------------------------------------------
DO $$
DECLARE
    v_viewer_a uuid := '11111111-1111-1111-1111-111111111105';
    v_cnt      bigint;
    v_caught   boolean;
BEGIN
    -- authenticated role sees ONLY its own row in public.users
    SET LOCAL ROLE authenticated;
    PERFORM set_config('request.jwt.claim.sub', v_viewer_a::text, true);

    SELECT count(*) INTO v_cnt FROM public.users;
    IF v_cnt <> 1 OR NOT EXISTS (SELECT 1 FROM public.users WHERE id = v_viewer_a) THEN
        RAISE EXCEPTION 'authenticated role should see only own row, got %', v_cnt;
    END IF;

    v_caught := false;
    BEGIN
        UPDATE public.users SET full_name = 'Hacked' WHERE id = v_viewer_a;
    EXCEPTION WHEN SQLSTATE '42501' THEN
        v_caught := true;
    END;
    IF NOT v_caught THEN RAISE EXCEPTION 'authenticated must not update public.users'; END IF;

    v_caught := false;
    BEGIN
        PERFORM count(*) FROM public.login_events;
    EXCEPTION WHEN SQLSTATE '42501' THEN
        v_caught := true;
    END;
    IF NOT v_caught THEN RAISE EXCEPTION 'authenticated must not select from public.login_events'; END IF;

    v_caught := false;
    BEGIN
        PERFORM count(*) FROM public.audit_log;
    EXCEPTION WHEN SQLSTATE '42501' THEN
        v_caught := true;
    END;
    IF NOT v_caught THEN RAISE EXCEPTION 'authenticated must not select from public.audit_log'; END IF;

    v_caught := false;
    BEGIN
        PERFORM app.current_user_id();
    EXCEPTION WHEN SQLSTATE '42501' THEN
        v_caught := true;
    END;
    IF NOT v_caught THEN RAISE EXCEPTION 'authenticated must not execute app functions'; END IF;

    RESET ROLE;

    -- anon role has zero access
    SET LOCAL ROLE anon;

    v_caught := false;
    BEGIN
        PERFORM count(*) FROM public.users;
    EXCEPTION WHEN SQLSTATE '42501' THEN
        v_caught := true;
    END;
    IF NOT v_caught THEN RAISE EXCEPTION 'anon must not select from public.users'; END IF;

    v_caught := false;
    BEGIN
        PERFORM count(*) FROM public.login_events;
    EXCEPTION WHEN SQLSTATE '42501' THEN
        v_caught := true;
    END;
    IF NOT v_caught THEN RAISE EXCEPTION 'anon must not select from public.login_events'; END IF;

    v_caught := false;
    BEGIN
        PERFORM count(*) FROM public.audit_log;
    EXCEPTION WHEN SQLSTATE '42501' THEN
        v_caught := true;
    END;
    IF NOT v_caught THEN RAISE EXCEPTION 'anon must not select from public.audit_log'; END IF;

    v_caught := false;
    BEGIN
        PERFORM app.current_user_id();
    EXCEPTION WHEN SQLSTATE '42501' THEN
        v_caught := true;
    END;
    IF NOT v_caught THEN RAISE EXCEPTION 'anon must not execute app functions'; END IF;

    RESET ROLE;
END $$;

-- -----------------------------------------------------------------------------
-- 3. public.users Column-Level Grants, Append-Only Logs & Non-Admin Insert Denial
-- -----------------------------------------------------------------------------
DO $$
DECLARE
    v_admin_a    uuid := '11111111-1111-1111-1111-111111111101';
    v_owner_a    uuid := '11111111-1111-1111-1111-111111111103';
    v_reviewer_a uuid := '11111111-1111-1111-1111-111111111104';
    v_viewer_a   uuid := '11111111-1111-1111-1111-111111111105';
    v_non_admin  uuid;
    v_probe_id   uuid := '11111111-1111-1111-1111-111111111199';
    v_caught     boolean;
BEGIN
    INSERT INTO auth.users (id, email) VALUES (v_probe_id, 'probe@acadiq.edu') ON CONFLICT (id) DO NOTHING;

    SET LOCAL ROLE ssdf_app;
    PERFORM set_config('app.user_id', v_admin_a::text, true);

    -- Disallowed columns MUST raise 42501
    v_caught := false;
    BEGIN
        UPDATE public.users SET email = 'hacked@acadiq.edu' WHERE id = v_viewer_a;
    EXCEPTION WHEN SQLSTATE '42501' THEN v_caught := true; END;
    IF NOT v_caught THEN RAISE EXCEPTION 'Expected 42501 updating users.email'; END IF;

    v_caught := false;
    BEGIN
        UPDATE public.users SET id = v_probe_id WHERE id = v_viewer_a;
    EXCEPTION WHEN SQLSTATE '42501' THEN v_caught := true; END;
    IF NOT v_caught THEN RAISE EXCEPTION 'Expected 42501 updating users.id'; END IF;

    v_caught := false;
    BEGIN
        UPDATE public.users SET is_apex_admin = true WHERE id = v_viewer_a;
    EXCEPTION WHEN SQLSTATE '42501' THEN v_caught := true; END;
    IF NOT v_caught THEN RAISE EXCEPTION 'Expected 42501 updating users.is_apex_admin'; END IF;

    v_caught := false;
    BEGIN
        UPDATE public.users SET created_by = v_viewer_a WHERE id = v_viewer_a;
    EXCEPTION WHEN SQLSTATE '42501' THEN v_caught := true; END;
    IF NOT v_caught THEN RAISE EXCEPTION 'Expected 42501 updating users.created_by'; END IF;

    v_caught := false;
    BEGIN
        UPDATE public.users SET created_at = now() - interval '10 days' WHERE id = v_viewer_a;
    EXCEPTION WHEN SQLSTATE '42501' THEN v_caught := true; END;
    IF NOT v_caught THEN RAISE EXCEPTION 'Expected 42501 updating users.created_at'; END IF;

    -- DELETE on public.users MUST raise 42501 for ssdf_app
    v_caught := false;
    BEGIN
        DELETE FROM public.users WHERE id = v_viewer_a;
    EXCEPTION WHEN SQLSTATE '42501' THEN v_caught := true; END;
    IF NOT v_caught THEN RAISE EXCEPTION 'Expected 42501 deleting from public.users as ssdf_app'; END IF;

    -- UPDATE/DELETE on login_events and audit_log MUST raise 42501 for ssdf_app
    v_caught := false;
    BEGIN
        UPDATE public.login_events SET result = 'success';
    EXCEPTION WHEN SQLSTATE '42501' THEN v_caught := true; END;
    IF NOT v_caught THEN RAISE EXCEPTION 'Expected 42501 updating public.login_events as ssdf_app'; END IF;

    v_caught := false;
    BEGIN
        DELETE FROM public.login_events;
    EXCEPTION WHEN SQLSTATE '42501' THEN v_caught := true; END;
    IF NOT v_caught THEN RAISE EXCEPTION 'Expected 42501 deleting from public.login_events as ssdf_app'; END IF;

    v_caught := false;
    BEGIN
        UPDATE public.audit_log SET action = 'tampered';
    EXCEPTION WHEN SQLSTATE '42501' THEN v_caught := true; END;
    IF NOT v_caught THEN RAISE EXCEPTION 'Expected 42501 updating public.audit_log as ssdf_app'; END IF;

    v_caught := false;
    BEGIN
        DELETE FROM public.audit_log;
    EXCEPTION WHEN SQLSTATE '42501' THEN v_caught := true; END;
    IF NOT v_caught THEN RAISE EXCEPTION 'Expected 42501 deleting from public.audit_log as ssdf_app'; END IF;

    -- Allowed columns CAN be updated
    UPDATE public.users
       SET full_name                = 'Viewer User Updated',
           username                 = 'viewer.user.upd',
           role                     = 'owner',
           active                   = false,
           must_change_password     = true,
           temp_password_expires_at = now() + interval '24 hours',
           invite_status            = 'sent',
           invite_seq               = 2,
           password_changed_at      = now(),
           last_login_at            = now(),
           updated_at               = now()
     WHERE id = v_viewer_a;

    -- Restore viewer_a role/active for subsequent checks
    UPDATE public.users
       SET full_name                = 'Viewer User',
           username                 = 'viewer.user',
           role                     = 'viewer',
           active                   = true,
           must_change_password     = false,
           temp_password_expires_at = NULL,
           invite_status            = 'accepted',
           invite_seq               = 1
     WHERE id = v_viewer_a;

    -- users_ssdf_insert denied (42501) when app.user_id is unset or non-admin
    PERFORM set_config('app.user_id', '', true);
    v_caught := false;
    BEGIN
        INSERT INTO public.users (id, full_name, email, role)
        VALUES (v_probe_id, 'Probe User', 'probe@acadiq.edu', 'viewer');
    EXCEPTION WHEN SQLSTATE '42501' THEN
        v_caught := true;
    END;
    IF NOT v_caught THEN
        RAISE EXCEPTION 'Expected 42501 on users INSERT when app.user_id is unset';
    END IF;

    FOREACH v_non_admin IN ARRAY ARRAY[v_viewer_a, v_owner_a, v_reviewer_a] LOOP
        PERFORM set_config('app.user_id', v_non_admin::text, true);
        v_caught := false;
        BEGIN
            INSERT INTO public.users (id, full_name, email, role)
            VALUES (v_probe_id, 'Probe User', 'probe@acadiq.edu', 'viewer');
        EXCEPTION WHEN SQLSTATE '42501' THEN
            v_caught := true;
        END;
        IF NOT v_caught THEN
            RAISE EXCEPTION 'Expected 42501 on users INSERT when current_user_id = %', v_non_admin;
        END IF;
    END LOOP;

    -- audit_log actor_id spoofing denied (42501)
    PERFORM set_config('app.user_id', v_viewer_a::text, true);
    v_caught := false;
    BEGIN
        INSERT INTO public.audit_log (actor_id, action, target_type, target_id)
        VALUES (v_admin_a, 'spoof.actor', 'user', v_viewer_a::text);
    EXCEPTION WHEN SQLSTATE '42501' THEN
        v_caught := true;
    END;
    IF NOT v_caught THEN
        RAISE EXCEPTION 'Expected 42501 on audit_log INSERT with mismatched actor_id';
    END IF;

    RESET ROLE;
END $$;

-- -----------------------------------------------------------------------------
-- 4. Last-Active-Admin Guard (P0409) in READ COMMITTED & REPEATABLE READ
-- -----------------------------------------------------------------------------
DO $$
DECLARE
    v_admin_a uuid := '11111111-1111-1111-1111-111111111101';
    v_caught  boolean;
BEGIN
    -- Demote via ssdf_app
    SET LOCAL ROLE ssdf_app;
    PERFORM set_config('app.user_id', v_admin_a::text, true);

    v_caught := false;
    BEGIN
        UPDATE public.users SET role = 'viewer' WHERE id = v_admin_a;
    EXCEPTION WHEN SQLSTATE 'P0409' THEN v_caught := true; END;
    IF NOT v_caught THEN RAISE EXCEPTION 'Expected P0409 when demoting last active admin'; END IF;

    -- Deactivate via ssdf_app
    v_caught := false;
    BEGIN
        UPDATE public.users SET active = false WHERE id = v_admin_a;
    EXCEPTION WHEN SQLSTATE 'P0409' THEN v_caught := true; END;
    IF NOT v_caught THEN RAISE EXCEPTION 'Expected P0409 when deactivating last active admin'; END IF;

    RESET ROLE;

    -- Delete via table owner (postgres)
    v_caught := false;
    BEGIN
        DELETE FROM public.users WHERE id = v_admin_a;
    EXCEPTION WHEN SQLSTATE 'P0409' THEN v_caught := true; END;
    IF NOT v_caught THEN RAISE EXCEPTION 'Expected P0409 when deleting last active admin'; END IF;
END $$;

-- Explicit REPEATABLE READ transaction test for last-active-admin guard
BEGIN ISOLATION LEVEL REPEATABLE READ;
DO $$
DECLARE
    v_admin_a uuid := '11111111-1111-1111-1111-111111111101';
    v_caught  boolean;
BEGIN
    SET LOCAL ROLE ssdf_app;
    PERFORM set_config('app.user_id', v_admin_a::text, true);

    v_caught := false;
    BEGIN
        UPDATE public.users SET role = 'viewer' WHERE id = v_admin_a;
    EXCEPTION WHEN SQLSTATE 'P0409' THEN v_caught := true; END;
    IF NOT v_caught THEN RAISE EXCEPTION 'REPEATABLE READ: expected P0409 on demote'; END IF;

    v_caught := false;
    BEGIN
        UPDATE public.users SET active = false WHERE id = v_admin_a;
    EXCEPTION WHEN SQLSTATE 'P0409' THEN v_caught := true; END;
    IF NOT v_caught THEN RAISE EXCEPTION 'REPEATABLE READ: expected P0409 on deactivate'; END IF;

    RESET ROLE;

    v_caught := false;
    BEGIN
        DELETE FROM public.users WHERE id = v_admin_a;
    EXCEPTION WHEN SQLSTATE 'P0409' THEN v_caught := true; END;
    IF NOT v_caught THEN RAISE EXCEPTION 'REPEATABLE READ: expected P0409 on delete'; END IF;
END $$;
COMMIT;

-- -----------------------------------------------------------------------------
-- 5. public.custom_access_token_hook(jsonb) Contract
-- -----------------------------------------------------------------------------
DO $$
DECLARE
    v_admin_a    uuid := '11111111-1111-1111-1111-111111111101';
    v_viewer_a   uuid := '11111111-1111-1111-1111-111111111105';
    v_inactive_a uuid := '11111111-1111-1111-1111-111111111106';
    v_missing    uuid := '99999999-9999-9999-9999-999999999999';
    v_res        jsonb;
    v_caught     boolean;
BEGIN
    -- ssdf_app must NOT have EXECUTE on custom_access_token_hook
    SET LOCAL ROLE ssdf_app;
    v_caught := false;
    BEGIN
        PERFORM public.custom_access_token_hook(jsonb_build_object('user_id', v_admin_a::text));
    EXCEPTION WHEN SQLSTATE '42501' THEN v_caught := true; END;
    IF NOT v_caught THEN RAISE EXCEPTION 'ssdf_app must not execute custom_access_token_hook'; END IF;
    RESET ROLE;

    SET LOCAL ROLE supabase_auth_admin;

    -- Missing user
    v_res := public.custom_access_token_hook(jsonb_build_object('user_id', v_missing::text, 'claims', '{}'::jsonb));
    IF (v_res -> 'error' ->> 'http_code')::int <> 403 OR (v_res -> 'error' ->> 'message') <> 'Account is not active' THEN
        RAISE EXCEPTION 'Unexpected hook response for missing user: %', v_res;
    END IF;

    -- Malformed user_id
    v_res := public.custom_access_token_hook(jsonb_build_object('user_id', 'not-a-uuid', 'claims', '{}'::jsonb));
    IF (v_res -> 'error' ->> 'http_code')::int <> 403 OR (v_res -> 'error' ->> 'message') <> 'Account is not active' THEN
        RAISE EXCEPTION 'Unexpected hook response for malformed user_id: %', v_res;
    END IF;

    -- Inactive user
    v_res := public.custom_access_token_hook(jsonb_build_object('user_id', v_inactive_a::text, 'claims', '{}'::jsonb));
    IF (v_res -> 'error' ->> 'http_code')::int <> 403 OR (v_res -> 'error' ->> 'message') <> 'Account is not active' THEN
        RAISE EXCEPTION 'Unexpected hook response for inactive user: %', v_res;
    END IF;

    -- Writes claims.app_metadata.role from DB, overwriting spoofed role while preserving provider
    v_res := public.custom_access_token_hook(jsonb_build_object(
        'user_id', v_viewer_a::text,
        'claims', jsonb_build_object(
            'sub', v_viewer_a::text,
            'app_metadata', jsonb_build_object(
                'role', 'admin',
                'provider', 'email'
            )
        )
    ));
    IF v_res ? 'error' THEN
        RAISE EXCEPTION 'Hook unexpectedly errored for active viewer: %', v_res;
    END IF;
    IF (v_res -> 'claims' -> 'app_metadata' ->> 'role') <> 'viewer'
       OR (v_res -> 'claims' -> 'app_metadata' ->> 'provider') <> 'email' THEN
        RAISE EXCEPTION 'Hook failed to overwrite spoofed app_metadata.role: %', v_res;
    END IF;

    RESET ROLE;
END $$;

-- -----------------------------------------------------------------------------
-- 6. app.get_gate_state(uuid) Matrix
-- -----------------------------------------------------------------------------
DO $$
DECLARE
    v_viewer_a        uuid := '11111111-1111-1111-1111-111111111105';
    v_inactive_a      uuid := '11111111-1111-1111-1111-111111111106';
    v_pending_unexp_a uuid := '11111111-1111-1111-1111-111111111107';
    v_pending_exp_a   uuid := '11111111-1111-1111-1111-111111111108';
    v_missing         uuid := '99999999-9999-9999-9999-999999999999';
    v_row             record;
BEGIN
    SET LOCAL ROLE ssdf_app;

    -- Missing user
    SELECT * INTO v_row FROM app.get_gate_state(v_missing);
    IF v_row.user_exists OR v_row.active OR v_row.must_change_password OR v_row.temp_expired THEN
        RAISE EXCEPTION 'Gate state mismatch for missing user: %', v_row;
    END IF;

    -- NULL user
    SELECT * INTO v_row FROM app.get_gate_state(NULL);
    IF v_row.user_exists OR v_row.active OR v_row.must_change_password OR v_row.temp_expired THEN
        RAISE EXCEPTION 'Gate state mismatch for NULL user: %', v_row;
    END IF;

    -- Inactive user
    SELECT * INTO v_row FROM app.get_gate_state(v_inactive_a);
    IF NOT v_row.user_exists OR v_row.active THEN
        RAISE EXCEPTION 'Gate state mismatch for inactive user: %', v_row;
    END IF;

    -- must_change_password=true + unexpired
    SELECT * INTO v_row FROM app.get_gate_state(v_pending_unexp_a);
    IF NOT v_row.user_exists OR NOT v_row.active
       OR NOT v_row.must_change_password OR v_row.temp_expired THEN
        RAISE EXCEPTION 'Gate state mismatch for unexpired pending user: %', v_row;
    END IF;

    -- must_change_password=true + expired
    SELECT * INTO v_row FROM app.get_gate_state(v_pending_exp_a);
    IF NOT v_row.user_exists OR NOT v_row.active
       OR NOT v_row.must_change_password OR NOT v_row.temp_expired THEN
        RAISE EXCEPTION 'Gate state mismatch for expired pending user: %', v_row;
    END IF;

    -- must_change_password=false
    SELECT * INTO v_row FROM app.get_gate_state(v_viewer_a);
    IF NOT v_row.user_exists OR NOT v_row.active
       OR v_row.must_change_password OR v_row.temp_expired THEN
        RAISE EXCEPTION 'Gate state mismatch for accepted user: %', v_row;
    END IF;

    RESET ROLE;
END $$;

-- -----------------------------------------------------------------------------
-- 7. app.resolve_login_email & app.lookup_login_account
-- -----------------------------------------------------------------------------
DO $$
DECLARE
    v_cnt   bigint;
    v_email text;
    v_row   record;
BEGIN
    SET LOCAL ROLE ssdf_app;

    -- Active user by email (case-insensitive) & username
    v_email := app.resolve_login_email('VIEWER@ACScale.edu');
    IF v_email IS NOT NULL THEN
        RAISE EXCEPTION 'Expected NULL for unknown email, got %', v_email;
    END IF;

    v_email := app.resolve_login_email('VIEWER@ACADIQ.EDU');
    IF v_email <> 'viewer@acadiq.edu' THEN
        RAISE EXCEPTION 'Expected viewer@acadiq.edu by email, got %', v_email;
    END IF;

    v_email := app.resolve_login_email('Viewer.User');
    IF v_email <> 'viewer@acadiq.edu' THEN
        RAISE EXCEPTION 'Expected viewer@acadiq.edu by username, got %', v_email;
    END IF;

    SELECT * INTO v_row FROM app.lookup_login_account('apex.admin');
    IF v_row.user_id IS NULL OR v_row.email <> 'admin@acadiq.edu' OR v_row.role <> 'admin' OR NOT v_row.is_admin OR NOT v_row.active THEN
        RAISE EXCEPTION 'lookup_login_account mismatch for apex.admin: %', v_row;
    END IF;

    SELECT * INTO v_row FROM app.lookup_login_account('viewer@acadiq.edu');
    IF v_row.user_id IS NULL OR v_row.role <> 'viewer' OR v_row.is_admin OR NOT v_row.active THEN
        RAISE EXCEPTION 'lookup_login_account mismatch for viewer: %', v_row;
    END IF;

    -- Inactive user: resolve_login_email -> NULL; lookup_login_account -> active=false
    v_email := app.resolve_login_email('inactive@acadiq.edu');
    IF v_email IS NOT NULL THEN
        RAISE EXCEPTION 'resolve_login_email must return NULL for inactive user';
    END IF;
    v_email := app.resolve_login_email('inactive.user');
    IF v_email IS NOT NULL THEN
        RAISE EXCEPTION 'resolve_login_email must return NULL for inactive username';
    END IF;

    SELECT * INTO v_row FROM app.lookup_login_account('inactive.user');
    IF v_row.user_id IS NULL OR v_row.active IS DISTINCT FROM false THEN
        RAISE EXCEPTION 'lookup_login_account mismatch for inactive user: %', v_row;
    END IF;

    -- Missing user
    SELECT count(*) INTO v_cnt FROM app.lookup_login_account('nonexistent@acadiq.edu');
    IF v_cnt <> 0 THEN
        RAISE EXCEPTION 'Expected 0 rows from lookup_login_account for missing user';
    END IF;

    RESET ROLE;
END $$;

-- -----------------------------------------------------------------------------
-- 8. Audit Trigger Events, Updated-At & Unspoofable Audit Log Timestamp
-- -----------------------------------------------------------------------------
DO $$
DECLARE
    v_admin_a uuid := '11111111-1111-1111-1111-111111111101';
    v_audit_u uuid := '11111111-1111-1111-1111-111111111188';
    v_cnt     bigint;
    v_at      timestamptz;
BEGIN
    INSERT INTO auth.users (id, email) VALUES (v_audit_u, 'audit.u@acadiq.edu') ON CONFLICT (id) DO NOTHING;

    SET LOCAL ROLE ssdf_app;
    PERFORM set_config('app.user_id', v_admin_a::text, true);

    -- user.created
    INSERT INTO public.users (id, full_name, email, role, created_by)
    VALUES (v_audit_u, 'Audit Target', 'audit.u@acadiq.edu', 'viewer', v_admin_a);

    -- user.updated (non-role, non-active)
    UPDATE public.users SET full_name = 'Audit Target 2' WHERE id = v_audit_u;

    -- user.role_changed
    UPDATE public.users SET role = 'reviewer' WHERE id = v_audit_u;

    -- user.active_changed
    UPDATE public.users SET active = false WHERE id = v_audit_u;

    -- touch_last_login
    PERFORM app.touch_last_login(v_audit_u);
    IF NOT EXISTS (SELECT 1 FROM public.users WHERE id = v_audit_u AND last_login_at IS NOT NULL) THEN
        RAISE EXCEPTION 'app.touch_last_login did not set last_login_at';
    END IF;

    -- Attempted backdated audit_log timestamp must be overwritten to now()
    INSERT INTO public.audit_log (actor_id, action, target_type, target_id, detail, at)
    VALUES (v_admin_a, 'manual.spoof_test', 'user', v_audit_u::text, '{}'::jsonb, '2000-01-01T00:00:00Z'::timestamptz)
    RETURNING at INTO v_at;

    IF v_at < now() - interval '1 minute' THEN
        RAISE EXCEPTION 'trg_audit_log_enforce_timestamp failed to overwrite backdated timestamp: %', v_at;
    END IF;

    RESET ROLE;

    -- user.deleted (executed as owner since ssdf_app has no DELETE grant)
    PERFORM set_config('app.user_id', v_admin_a::text, true);
    DELETE FROM public.users WHERE id = v_audit_u;

    SELECT count(DISTINCT action) INTO v_cnt
      FROM public.audit_log
     WHERE target_type = 'user'
       AND target_id = v_audit_u::text
       AND action IN ('user.created', 'user.updated', 'user.role_changed', 'user.active_changed', 'user.deleted');

    IF v_cnt <> 5 THEN
        RAISE EXCEPTION 'Expected all 5 audit actions for user %, got %', v_audit_u, v_cnt;
    END IF;
END $$;

-- -----------------------------------------------------------------------------
-- 9. Login Failure Counters Exclude 'locked' & 'success' Events
-- -----------------------------------------------------------------------------
DO $$
DECLARE
    v_viewer_a   uuid := '11111111-1111-1111-1111-111111111105';
    v_test_email text := 'lockout.check@acadiq.edu';
    v_test_ip    inet := '198.51.100.77'::inet;
    v_email_cnt  bigint;
    v_ip_cnt     bigint;
BEGIN
    SET LOCAL ROLE ssdf_app;
    PERFORM set_config('app.user_id', v_viewer_a::text, true);

    -- Record one of each login_result for the same email and IP
    PERFORM app.record_login_event(v_viewer_a, v_test_email, v_test_ip, 'failure');
    PERFORM app.record_login_event(v_viewer_a, v_test_email, v_test_ip, 'disabled');
    PERFORM app.record_login_event(v_viewer_a, v_test_email, v_test_ip, 'locked');
    PERFORM app.record_login_event(v_viewer_a, v_test_email, v_test_ip, 'locked');
    PERFORM app.record_login_event(v_viewer_a, v_test_email, v_test_ip, 'success');

    v_email_cnt := app.count_recent_login_failures(v_test_email, interval '15 minutes');
    v_ip_cnt    := app.count_recent_login_failures_ip(v_test_ip, interval '15 minutes');

    IF v_email_cnt <> 2 THEN
        RAISE EXCEPTION 'Expected count_recent_login_failures = 2 (failure + disabled, excluding locked/success), got %', v_email_cnt;
    END IF;
    IF v_ip_cnt <> 2 THEN
        RAISE EXCEPTION 'Expected count_recent_login_failures_ip = 2 (failure + disabled, excluding locked/success), got %', v_ip_cnt;
    END IF;

    RESET ROLE;
END $$;
