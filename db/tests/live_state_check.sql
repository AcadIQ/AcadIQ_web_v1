-- No row that existed before the migrations was changed, removed or added to.
\set ON_ERROR_STOP on
DO $$
BEGIN
    PERFORM t.ok((SELECT count(*) = 4 FROM t.live_users) AND NOT EXISTS (
        (SELECT j FROM t.live_users EXCEPT SELECT to_jsonb(u) - 'sessions_valid_after' FROM public.users u)
        UNION ALL (SELECT to_jsonb(u) - 'sessions_valid_after' FROM public.users u EXCEPT SELECT j FROM t.live_users)), 'users unchanged');
    PERFORM t.ok(NOT EXISTS (SELECT 1 FROM public.users WHERE sessions_valid_after IS NOT NULL), 'nobody is signed out by the migration');
    PERFORM t.ok(NOT EXISTS (
        (SELECT j FROM t.live_logins EXCEPT SELECT to_jsonb(l) FROM public.login_events l)
        UNION ALL (SELECT to_jsonb(l) FROM public.login_events l EXCEPT SELECT j FROM t.live_logins)), 'login_events unchanged');
    PERFORM t.ok(NOT EXISTS (
        (SELECT j FROM t.live_audit EXCEPT SELECT to_jsonb(a) FROM public.audit_log a)
        UNION ALL (SELECT to_jsonb(a) FROM public.audit_log a EXCEPT SELECT j FROM t.live_audit)), 'audit_log unchanged');
END $$;
