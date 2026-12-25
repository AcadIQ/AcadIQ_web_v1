-- Everything that was there before the upgrade is still there, in three tables.
\ir 00_helpers.sql
DO $$
DECLARE v text;
BEGIN
    PERFORM t.ok((SELECT count(*) = 4 FROM t.old_users) AND (SELECT count(*) = 4 FROM public.users) AND NOT EXISTS (
        SELECT 1 FROM t.old_users o LEFT JOIN public.users u ON to_jsonb(u) - ARRAY['is_admin', 'password_resets'] = o.j
         WHERE u.id IS NULL OR u.is_admin <> (o.role = 'admin')), 'users kept, is_admin from the old role');
    PERFORM t.ok((SELECT count(*) = 2 FROM t.old_logins) AND NOT EXISTS (
        SELECT user_id, email, ip, 'login.' || result, at FROM t.old_logins EXCEPT
        SELECT actor_id, email, ip, action, at FROM public.activity_log), 'sign-ins kept');
    PERFORM t.ok((SELECT count(*) > 5 FROM t.old_audit) AND NOT EXISTS (
        SELECT * FROM t.old_audit EXCEPT SELECT actor_id, action, target_type, target_id, detail, at FROM public.activity_log), 'changes kept');
    PERFORM t.ok((SELECT count(*) FROM public.activity_log WHERE action NOT IN ('table.archived')) =
                 (SELECT count(*) FROM t.old_logins) + (SELECT count(*) FROM t.old_audit), 'nothing twice');
    PERFORM t.ok(NOT EXISTS (SELECT * FROM t.old_items EXCEPT SELECT id, framework, code, title, unit, active FROM public.data_items), 'items kept');
    PERFORM t.ok((SELECT count(*) = 2 FROM t.old_owners) AND NOT EXISTS (
        (SELECT id, item_id, user_id, kind, starts_on, ends_on, revoked_at, created_by, created_at FROM t.old_owners)
        EXCEPT SELECT id, item_id, user_id, kind, starts_on, ends_on, revoked_at, created_by, created_at FROM app.v_assignments), 'owners kept');
    PERFORM t.ok((SELECT count(*) = 3 FROM t.old_entries) AND (SELECT count(*) = 3 FROM app.v_entries) AND NOT EXISTS (
        SELECT * FROM t.old_entries EXCEPT SELECT id, framework, code, period, value, evidence, status, review_note, submitted_by, created_at, updated_at,
               verified_by, verified_at FROM app.v_entries), 'values kept');
    PERFORM t.ok((SELECT count(*) = 1 FROM public.data_items WHERE code = 'LOOSE'), 'an entry without an item gets one');
    PERFORM t.ok((SELECT detail::text LIKE '%Typed by a person%' FROM public.activity_log WHERE action = 'table.archived' AND target_id = 'executive_observations'), 'observations archived');
    PERFORM t.ok((SELECT count(*) = 6 FROM public.activity_log WHERE action = 'table.archived'), 'settings archived once');
    PERFORM t.act(t.l(2));
    PERFORM t.ok((SELECT owner_id = t.l(2) AND deputy_id = t.l(3) AND value_text = '79' AND status = 'submitted' FROM app.items('AY 2025-26') WHERE code = '2.4.2'), 'and it is usable');
    PERFORM app.save_item_value((SELECT id FROM public.data_items WHERE code = '2.4.2'), 'AY 2025-26', '80', '');
    RAISE EXCEPTION 'undo' USING ERRCODE = 'P0998';
EXCEPTION WHEN SQLSTATE 'P0998' THEN NULL;
END $$;
