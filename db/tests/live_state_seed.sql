-- =============================================================================
-- Imitates the live project: only 0001 is applied and there is real data.
-- live_state_check.sql compares against the copies made here.
-- =============================================================================
\ir 00_helpers.sql

INSERT INTO auth.users (id, email)
SELECT ('cccccccc-0000-4000-8000-00000000000' || g)::uuid, 'live-' || g || '@test.example' FROM generate_series(1, 4) g;

BEGIN;
SET LOCAL ROLE ssdf_app;
DO $$
DECLARE v_admin uuid := 'cccccccc-0000-4000-8000-000000000001';
BEGIN
    PERFORM app.bootstrap_first_admin(v_admin, 'Live Admin', 'live-1@test.example', 'live.admin');
    PERFORM set_config('app.user_id', v_admin::text, true);
    INSERT INTO public.users (id, full_name, email, role, must_change_password, invite_status)
    SELECT ('cccccccc-0000-4000-8000-00000000000' || g)::uuid, 'Live ' || r, 'live-' || g || '@test.example', r::public.app_role, false, 'accepted'
      FROM (VALUES (2, 'owner'), (3, 'reviewer'), (4, 'viewer')) x (g, r);
    PERFORM app.touch_last_login(v_admin), app.record_login_event(v_admin, 'live-1@test.example', '192.0.2.1', 'success');
END $$;
COMMIT;

CREATE TABLE t.live_users  AS SELECT to_jsonb(u) AS j FROM public.users u;
CREATE TABLE t.live_logins AS SELECT to_jsonb(l) AS j FROM public.login_events l;
CREATE TABLE t.live_audit  AS SELECT to_jsonb(a) AS j FROM public.audit_log a;
