-- =============================================================================
-- The database before the upgrade: the four earlier files are applied and there is data.
-- 05_upgrade_check.sql compares against the copies made here.
-- =============================================================================
\set ON_ERROR_STOP on
CREATE SCHEMA IF NOT EXISTS t;
CREATE FUNCTION t.l(p int) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT ('cccccccc-0000-4000-8000-00000000000' || p)::uuid $$;
INSERT INTO auth.users (id, email) SELECT t.l(g), 'live-' || g || '@test.example' FROM generate_series(1, 4) g;
GRANT USAGE ON SCHEMA t TO PUBLIC;

BEGIN;
SET LOCAL ROLE ssdf_app;
DO $$
DECLARE v_item uuid;
BEGIN
    PERFORM app.bootstrap_first_admin(t.l(1), 'Live Admin', 'live-1@test.example', 'live.admin');
    PERFORM set_config('app.user_id', t.l(1)::text, true);
    INSERT INTO public.users (id, full_name, email, role, must_change_password, invite_status)
    SELECT t.l(g), 'Live ' || g, 'live-' || g || '@test.example', 'owner', false, 'accepted' FROM generate_series(2, 4) g;
    PERFORM app.touch_last_login(t.l(1)), app.record_login_event(t.l(1), 'live-1@test.example', '192.0.2.1', 'success'),
            app.record_login_event(NULL, 'stranger@test.example', '192.0.2.9', 'failure');
    SELECT id INTO v_item FROM public.ownership_items WHERE element_code = '2.4.2';
    PERFORM app.assign_item_owners(ARRAY[v_item], t.l(2), t.l(3), app.today(), NULL);
    PERFORM app.save_item_value(v_item, '78', 'first');
    PERFORM app.verify_item_value(v_item, (SELECT last_edited_at FROM public.v_ownership_items WHERE id = v_item));
    PERFORM app.save_item_value(v_item, '79', 'second');
    INSERT INTO public.executive_observations (title, created_by) VALUES ('Typed by a person', t.l(1));
END $$;
COMMIT;
-- An entry whose element is not in the item list, and a role that no longer exists
ALTER TABLE public.users DISABLE TRIGGER USER;
UPDATE public.users SET role = 'viewer' WHERE id = t.l(4);
ALTER TABLE public.users ENABLE TRIGGER USER;
INSERT INTO public.submissions (submitted_by, framework_code, element_code, metric_label, metric_value, reporting_period) VALUES (t.l(1), 'NAAC', 'LOOSE', 'Loose', '1', 'AY 2024-25');

CREATE TABLE t.old_users   AS SELECT to_jsonb(u) - 'role' AS j, u.role::text AS role FROM public.users u;
CREATE TABLE t.old_logins  AS SELECT user_id, email, ip, result::text AS result, at FROM public.login_events;
CREATE TABLE t.old_audit   AS SELECT actor_id, action, target_type, target_id, detail, at FROM public.audit_log;
CREATE TABLE t.old_items   AS SELECT id, framework_code, element_code, title, unit, active FROM public.ownership_items;
CREATE TABLE t.old_owners  AS SELECT id, item_id, user_id, kind::text AS kind, starts_on, ends_on, revoked_at, created_by, created_at FROM public.item_owners;
CREATE TABLE t.old_entries AS SELECT id, framework_code, element_code, reporting_period, metric_value, evidence_note, status::text AS status, review_note,
                                     submitted_by, created_at, updated_at, verified_by, verified_at FROM public.submissions;
