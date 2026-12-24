-- =============================================================================
-- Contract tests for db/0003_module1_access.sql. Needs only 0001 + 0003.
-- Everything is rolled back.
-- =============================================================================
\ir 00_helpers.sql

BEGIN;
SELECT t.make_people() \g (format=unaligned tuples_only=on)

-- 1. Shape, privileges, search_path
DO $$
DECLARE v text;
BEGIN
    PERFORM t.ok(pg_get_expr(d.adbin, d.adrelid) LIKE '''owner''%', 'users.role defaults to owner')
       FROM pg_attrdef d JOIN pg_attribute a ON a.attrelid = d.adrelid AND a.attnum = d.adnum
      WHERE d.adrelid = 'public.users'::regclass AND a.attname = 'role';
    PERFORM t.ok(to_regclass('public.login_events_user_at_idx') IS NOT NULL, 'new login index');
    PERFORM t.ok(to_regclass('public.login_events_user_id_idx') IS NULL, 'old login index dropped');
    PERFORM t.ok(to_regclass('public.users_role_active_idx') IS NULL, 'users_role_active_idx dropped');
    PERFORM t.ok((SELECT relrowsecurity FROM pg_class WHERE oid = 'public.password_reset_tokens'::regclass), 'RLS on tokens');
    PERFORM t.ok(NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'password_reset_tokens'), 'no policies on tokens');

    FOREACH v IN ARRAY ARRAY['ssdf_app', 'anon', 'authenticated'] LOOP
        PERFORM t.ok(NOT has_table_privilege(v, 'public.password_reset_tokens', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
                 AND NOT has_any_column_privilege(v, 'public.password_reset_tokens', 'SELECT,INSERT,UPDATE,REFERENCES'),
                     v || ' has no privilege on tokens');
    END LOOP;

    -- Every function in schema app pins search_path and is closed to PUBLIC.
    SELECT string_agg(p.oid::regprocedure::text, ', ') INTO v
      FROM pg_proc p
     WHERE p.pronamespace = 'app'::regnamespace
       AND (NOT EXISTS (SELECT 1 FROM unnest(p.proconfig) c WHERE c LIKE 'search_path=%')
            OR has_function_privilege('anon', p.oid, 'EXECUTE')
            OR has_function_privilege('authenticated', p.oid, 'EXECUTE'));
    PERFORM t.ok(v IS NULL, 'open or unpinned functions: ' || COALESCE(v, ''));
    PERFORM t.ok(NOT has_function_privilege('ssdf_app', 'app.guard_user_admin_fields()', 'EXECUTE'), 'trigger function not callable');
END $$;

-- 2. Role and account rules, as ssdf_app
DO $$
DECLARE v text; n bigint;
BEGIN
    INSERT INTO auth.users (id, email) VALUES (t.u('8'), 'p8@test.example'), (t.u('9'), 'p9@test.example');

    -- Adding users
    PERFORM t.act(t.u('a'));
    INSERT INTO public.users (id, full_name, email) VALUES (t.u('8'), 'Default Role', 'p8@test.example');
    PERFORM t.ok((SELECT role = 'owner' FROM public.users WHERE id = t.u('8')), 'admin adds a user, role owner by default');
    FOREACH v IN ARRAY ARRAY['reviewer', 'viewer', 'guest'] LOOP
        PERFORM t.fails(format('INSERT INTO public.users (id, full_name, email, role) VALUES (%L, ''No Role'', ''p9@test.example'', %L)', t.u('9'), v),
                        '42501', NULL, 'insert with role ' || v);
        PERFORM t.fails(format('UPDATE public.users SET role = %L WHERE id = %L', v, t.u('c')), '42501', NULL, 'assign role ' || v);
    END LOOP;
    PERFORM t.act(t.u('c'));
    PERFORM t.fails(format('INSERT INTO public.users (id, full_name, email) VALUES (%L, ''By Owner'', ''p9@test.example'')', t.u('9')),
                    '42501', NULL, 'owner adds a user');

    -- Admin fields: refused for a non-admin (even on their own row), for nobody, for a disabled person
    FOREACH v IN ARRAY ARRAY['role = ''admin''', 'active = false', 'full_name = ''New Name''', 'username = ''new-name'''] LOOP
        PERFORM t.act(t.u('c'));
        PERFORM t.fails(format('UPDATE public.users SET %s WHERE id = %L', v, t.u('c')), '42501', NULL, 'owner sets own ' || v);
        PERFORM t.fails(format('UPDATE public.users SET %s WHERE id = %L', v, t.u('d')), '42501', NULL, 'owner sets other ' || v);
        PERFORM t.act(t.u('1'));
        PERFORM t.fails(format('UPDATE public.users SET %s WHERE id = %L', v, t.u('d')), '42501', NULL, 'reviewer sets ' || v);
        PERFORM t.act(NULL);
        PERFORM t.fails(format('UPDATE public.users SET %s WHERE id = %L', v, t.u('d')), '42501', NULL, 'nobody sets ' || v);
    END LOOP;
    PERFORM t.act(t.u('f'));
    PERFORM t.fails(format('UPDATE public.users SET active = true WHERE id = %L', t.u('f')), '42501', NULL, 'a disabled user re-enables themselves');

    -- Other columns: own row or admin
    PERFORM t.act(t.u('c'));
    PERFORM t.fails(format('UPDATE public.users SET must_change_password = false WHERE id = %L', t.u('3')), '42501', NULL, 'owner clears someone''s gate');
    PERFORM t.fails(format('UPDATE public.users SET sessions_valid_after = now() WHERE id = %L', t.u('d')), '42501', NULL, 'owner ends someone''s sessions');

    -- A user finishes their own password change
    PERFORM t.act(t.u('3'));
    UPDATE public.users SET must_change_password = false, temp_password_expires_at = NULL, invite_status = 'accepted', sessions_valid_after = now()
     WHERE id = t.u('3');
    GET DIAGNOSTICS n = ROW_COUNT;
    PERFORM t.ok(n = 1, 'own password change');

    -- Admin
    PERFORM t.act(t.u('a'));
    UPDATE public.users SET role = 'admin', active = false, full_name = 'Changed Name', username = 'changed' WHERE id = t.u('d');
    UPDATE public.users SET role = 'owner', active = true, invite_status = 'pending', invite_seq = 5, temp_password_expires_at = now() WHERE id = t.u('d');
    -- An existing reviewer keeps working while the admin edits something else, and can be moved to a valid role
    UPDATE public.users SET full_name = 'Reviewer Renamed', active = false WHERE id = t.u('1');
    UPDATE public.users SET active = true WHERE id = t.u('1');
    PERFORM t.ok((SELECT role = 'reviewer' FROM public.users WHERE id = t.u('1')), 'dormant role survives other edits');
    UPDATE public.users SET role = 'owner' WHERE id = t.u('2');
    -- email has no column grant at all
    PERFORM t.fails(format('UPDATE public.users SET email = ''x@test.example'' WHERE id = %L', t.u('d')), '42501', NULL, 'email update');
END $$;

-- 3. The guard also covers email if a column grant is ever added
DO $$
BEGIN
    RESET ROLE;
    GRANT UPDATE (email) ON public.users TO ssdf_app;
    PERFORM t.act(t.u('c'));
    PERFORM t.fails(format('UPDATE public.users SET email = ''x@test.example'' WHERE id = %L', t.u('c')), '42501', NULL, 'owner changes own email');
    RESET ROLE;
    REVOKE UPDATE (email) ON public.users FROM ssdf_app;
END $$;

-- 4. Functions of 0001 still work: sign-in, gate, last admin, bootstrap
DO $$
DECLARE n bigint; m bigint;
BEGIN
    RESET ROLE;
    SELECT count(*) INTO n FROM public.audit_log;
    PERFORM t.act(NULL);
    PERFORM app.touch_last_login(t.u('c'));
    PERFORM app.record_login_event(t.u('c'), 'person-c@test.example', '192.0.2.1', 'success');
    PERFORM t.act(t.u('d'));
    UPDATE public.users SET last_login_at = now() WHERE id = t.u('c');
    SELECT count(*) INTO m FROM public.audit_log;
    PERFORM t.ok((SELECT last_login_at IS NOT NULL FROM public.users WHERE id = t.u('c')), 'last_login_at set');
    PERFORM t.ok(n = m, 'a sign-in writes no audit row');

    PERFORM t.act(t.u('c'));
    UPDATE public.users SET last_login_at = now(), sessions_valid_after = '2020-01-01' WHERE id = t.u('c');
    PERFORM t.ok((SELECT count(*) = 1 FROM public.audit_log
                   WHERE action = 'user.updated' AND actor_id = t.u('c') AND target_id = t.u('c')::text
                     AND detail -> 'new' ->> 'sessions_valid_after' LIKE '2020-01-01%'), 'any other change is audited once');
    PERFORM t.ok((SELECT NOT g.must_change_password AND g.active FROM app.get_gate_state(t.u('c')) g), 'get_gate_state stays');

    -- bootstrap is exempt from the guard, last admin protection still raises P0409
    RESET ROLE;
    UPDATE public.users SET role = 'owner' WHERE role = 'admin' AND id NOT IN (t.u('a'), t.u('b'));
    PERFORM t.act(t.u('a'));
    UPDATE public.users SET role = 'owner' WHERE id = t.u('b');
    PERFORM t.fails(format('UPDATE public.users SET role = ''owner'' WHERE id = %L', t.u('a')), 'P0409', NULL, 'demote the last admin');
    PERFORM t.fails(format('UPDATE public.users SET active = false WHERE id = %L', t.u('a')), 'P0409', NULL, 'disable the last admin');
    PERFORM t.fails(format('SELECT app.bootstrap_first_admin(%L, ''Other Admin'', ''p9@test.example'')', t.u('9')), 'P0409', NULL, 'second bootstrap');
    RESET ROLE;
    SET LOCAL session_replication_role = replica;
    UPDATE public.users SET active = false WHERE id = t.u('a');
    SET LOCAL session_replication_role = origin;
    PERFORM t.act(NULL);
    PERFORM app.bootstrap_first_admin(t.u('9'), 'First Admin', 'p9@test.example', 'first.admin');
    PERFORM t.ok((SELECT role = 'admin' AND active FROM public.users WHERE id = t.u('9')), 'bootstrap as ssdf_app with no user');
    PERFORM t.act(t.u('9'));
    UPDATE public.users SET active = true WHERE id = t.u('a');
    UPDATE public.users SET role = 'admin' WHERE id = t.u('b');
END $$;

-- 5. get_access_state: always one row
DO $$
DECLARE r record; n bigint;
BEGIN
    PERFORM t.act(NULL);
    FOR r IN SELECT x AS id FROM unnest(ARRAY[NULL, gen_random_uuid()]) x LOOP
        SELECT count(*) INTO n FROM app.get_access_state(r.id) s
         WHERE NOT s.user_exists AND NOT s.active AND NOT s.must_change_password AND NOT s.temp_expired
           AND s.role IS NULL AND s.sessions_valid_after IS NULL;
        PERFORM t.ok(n = 1, 'missing user gives one all-false row');
    END LOOP;
    PERFORM t.ok((SELECT s.user_exists AND s.active AND s.role = 'owner' AND s.sessions_valid_after = '2020-01-01'
                         AND NOT s.must_change_password AND NOT s.temp_expired FROM app.get_access_state(t.u('c')) s), 'state of an owner');
    PERFORM t.ok((SELECT s.user_exists AND NOT s.active FROM app.get_access_state(t.u('f')) s), 'state of a disabled user');
    PERFORM t.act(t.u('a'));
    UPDATE public.users SET must_change_password = true, temp_password_expires_at = now() - interval '1 second' WHERE id = t.u('e');
    PERFORM t.ok((SELECT s.must_change_password AND s.temp_expired FROM app.get_access_state(t.u('e')) s), 'expired one-time password');
    UPDATE public.users SET temp_password_expires_at = now() + interval '1 hour' WHERE id = t.u('e');
    PERFORM t.ok((SELECT s.must_change_password AND NOT s.temp_expired FROM app.get_access_state(t.u('e')) s), 'valid one-time password');
END $$;

-- 6. Password reset
RESET ROLE;
CREATE FUNCTION t.h(p text) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT encode(sha256(p::bytea), 'hex') $$;
CREATE FUNCTION t.request(p_who text, p_token text, p_max int DEFAULT 3) RETURNS bigint LANGUAGE sql AS $$
    SELECT count(*) FROM app.create_password_reset('PERSON-' || p_who || '@Test.example ', t.h(p_token), '192.0.2.7', interval '30 minutes', p_max)
$$;
DO $$
DECLARE r record; v text; n bigint;
BEGIN
    PERFORM t.act(NULL);
    FOREACH v IN ARRAY ARRAY[
        'SELECT 1 FROM public.password_reset_tokens',
        'DELETE FROM public.password_reset_tokens',
        'UPDATE public.password_reset_tokens SET used_at = NULL',
        'INSERT INTO public.password_reset_tokens (user_id, token_hash, expires_at) VALUES (gen_random_uuid(), ''x'', now())'
    ] LOOP
        PERFORM t.fails(v, '42501', NULL, 'direct access to tokens: ' || v);
        PERFORM t.act(t.u('a'));
        PERFORM t.fails(v, '42501', NULL, 'direct access to tokens as admin: ' || v);
        PERFORM t.act(NULL);
    END LOOP;

    -- Refused silently: unknown, disabled, still on a one-time password (e)
    RESET ROLE; SELECT count(*) INTO n FROM public.audit_log; PERFORM t.act(NULL);
    PERFORM t.ok(t.request('x', 'u1') = 0 AND t.request('f', 'u2') = 0 AND t.request('e', 'u3') = 0 AND t.request('c', 'u4', 0) = 0,
                 'no row for unknown, disabled, pending and zero limit');
    PERFORM t.ok((SELECT count(*) = 0 FROM app.create_password_reset(NULL, t.h('n'), NULL, '1 minute', 3)), 'NULL email');
    RESET ROLE;
    PERFORM t.ok((SELECT count(*) FROM public.password_reset_tokens WHERE user_id IN (t.u('c'), t.u('e'), t.u('f'))) = 0
             AND (SELECT count(*) FROM public.audit_log) = n, 'nothing stored, nothing audited');
    PERFORM t.act(NULL);
    PERFORM t.fails('SELECT * FROM app.create_password_reset(''person-c@test.example'', ''raw-token'', NULL, ''1 minute'', 3)', '22023', NULL, 'a raw token is refused');
    PERFORM t.fails(format('SELECT * FROM app.create_password_reset(''person-c@test.example'', %L, NULL, ''0'', 3)', t.h('z')), '22023', NULL, 'zero lifetime');

    -- Stored, limited per user and hour
    SELECT * INTO r FROM app.create_password_reset('person-c@test.example', t.h('c1'), '192.0.2.7', '30 minutes', 3);
    PERFORM t.ok(r.user_id = t.u('c') AND r.email = 'person-c@test.example' AND r.full_name = 'Person c', 'recipient returned');
    PERFORM t.ok(t.request('c', 'c2') = 1 AND t.request('c', 'c3') = 1 AND t.request('c', 'c4') = 0, 'fourth request in an hour refused');
    PERFORM t.ok(t.request('d', 'd1') = 1, 'the limit is per user');
    RESET ROLE;
    PERFORM t.ok((SELECT count(*) = 3 AND bool_and(expires_at = now() + interval '30 minutes' AND requested_ip = '192.0.2.7' AND used_at IS NULL)
                    FROM public.password_reset_tokens WHERE user_id = t.u('c')), 'three tokens stored');
    PERFORM t.ok((SELECT count(*) = 3 AND bool_and(actor_id IS NULL) FROM public.audit_log
                   WHERE action = 'user.password_reset_requested' AND target_id = t.u('c')::text), 'requests audited');
    UPDATE public.password_reset_tokens SET created_at = now() - interval '61 minutes' WHERE token_hash = t.h('c1');
    PERFORM t.act(NULL);
    PERFORM t.ok(t.request('c', 'c5') = 1 AND t.request('c', 'c6') = 0, 'the hour slides');

    -- Claim: rollback un-claims, then single use, and all links of the user are used up
    PERFORM t.ok((SELECT count(*) = 0 FROM app.claim_password_reset(t.h('nope'))) AND (SELECT count(*) = 0 FROM app.claim_password_reset(NULL)), 'unknown token');
    BEGIN
        PERFORM t.ok((SELECT count(*) = 1 FROM app.claim_password_reset(t.h('c1'))), 'first claim');
        PERFORM t.ok((SELECT count(*) = 0 FROM app.claim_password_reset(t.h('c1'))), 'second claim in the same transaction');
        RAISE EXCEPTION 'undo' USING ERRCODE = 'P0998';
    EXCEPTION WHEN SQLSTATE 'P0998' THEN NULL;
    END;
    SELECT * INTO r FROM app.claim_password_reset(t.h('c1'));
    PERFORM t.ok(r.user_id = t.u('c') AND r.email = 'person-c@test.example' AND r.username = 'person-c', 'claim works again after a rollback');
    PERFORM t.ok((SELECT count(*) = 0 FROM app.claim_password_reset(t.h('c1')))
             AND (SELECT count(*) = 0 FROM app.claim_password_reset(t.h('c2')))
             AND (SELECT count(*) = 0 FROM app.claim_password_reset(t.h('c5'))), 'used token and its siblings are dead');
    RESET ROLE;
    PERFORM t.ok((SELECT used_at IS NULL FROM public.password_reset_tokens WHERE token_hash = t.h('d1')), 'other users keep their links');

    -- Expired token; disabled user
    UPDATE public.password_reset_tokens SET expires_at = now() WHERE token_hash = t.h('d1');
    PERFORM t.act(NULL);
    PERFORM t.ok((SELECT count(*) = 0 FROM app.claim_password_reset(t.h('d1'))), 'expired token');
    PERFORM t.ok(t.request('d', 'd2') = 1, 'new link');
    PERFORM t.act(t.u('a'));
    UPDATE public.users SET active = false WHERE id = t.u('d');
    PERFORM t.ok((SELECT count(*) = 0 FROM app.claim_password_reset(t.h('d2'))), 'disabled user cannot claim');
    UPDATE public.users SET active = true WHERE id = t.u('d');
    PERFORM t.ok((SELECT count(*) = 0 FROM app.claim_password_reset(t.h('d2'))), 'a link from before the account was disabled stays dead');
    PERFORM t.ok((SELECT sessions_valid_after = date_trunc('second', now()) FROM public.users WHERE id = t.u('d')), 'disabling ends sessions');

    -- A password change ends open links and forgives earlier failures
    PERFORM t.ok(t.request('b', 'e1') = 1, 'link before a password change');
    PERFORM app.record_login_event(t.u('b'), 'person-b@test.example', '2001:db8:1:2::1', 'failure');
    PERFORM t.ok(app.count_recent_login_failures('PERSON-B@test.example', '10 minutes') = 1, 'one failure counts');
    PERFORM t.ok(app.count_recent_login_failures_ip('2001:db8:1:2:ffff::9', '10 minutes') = 1, 'same IPv6 /64');
    PERFORM t.ok(app.count_recent_login_failures_ip('2001:db8:1:3::1', '10 minutes') = 0, 'another IPv6 /64');
    PERFORM t.act(t.u('b'));
    UPDATE public.users SET sessions_valid_after = now() + interval '1 second' WHERE id = t.u('b');
    PERFORM t.ok((SELECT count(*) = 0 FROM app.claim_password_reset(t.h('e1'))), 'a password change ends open links');
    PERFORM t.ok(app.count_recent_login_failures('person-b@test.example', '10 minutes') = 0, 'failures before the change no longer count');

    -- Sign-in history: own rows, or all for an admin
    PERFORM t.ok((SELECT count(*) = 1 FROM public.login_events WHERE user_id = t.u('b')), 'own history');
    PERFORM t.act(t.u('c'));
    PERFORM t.ok((SELECT count(*) = 0 FROM public.login_events WHERE user_id = t.u('b')), 'someone else''s history');
    PERFORM t.act(t.u('a'));
    PERFORM t.ok((SELECT count(*) = 1 FROM public.login_events WHERE user_id = t.u('b')), 'admin sees history');

    -- Complete
    UPDATE public.users SET must_change_password = true, temp_password_expires_at = now(), invite_status = 'sent' WHERE id = t.u('c');
    PERFORM t.act(NULL);
    PERFORM app.complete_password_reset(t.u('c'));
    PERFORM t.ok(current_setting('app.user_id') = '', 'caller context restored');
    PERFORM t.ok((SELECT NOT must_change_password AND temp_password_expires_at IS NULL AND invite_status = 'accepted'
                         AND sessions_valid_after = date_trunc('second', now() - interval '2 seconds')
                    FROM public.users WHERE id = t.u('c')), 'account state after a reset');
    PERFORM t.ok((SELECT count(*) = 1 FROM public.audit_log WHERE action = 'user.password_reset' AND actor_id = t.u('c') AND target_id = t.u('c')::text), 'reset audited');
    PERFORM t.fails(format('SELECT app.complete_password_reset(%L)', gen_random_uuid()), 'P0404', 'not_found', 'complete for an unknown user');
    PERFORM t.fails('SELECT app.complete_password_reset(NULL)', 'P0404', 'not_found', 'complete for NULL');

    PERFORM t.ok(NOT EXISTS (SELECT 1 FROM public.audit_log a, unnest(ARRAY['c1','c2','c3','c5','d1','d2']) k WHERE strpos(a.detail::text, t.h(k)) > 0),
                 'no token hash in the audit log');
END $$;

ROLLBACK;
