-- =============================================================================
-- Contract tests for db/0004_module1_ownership.sql. Everything is rolled back.
-- =============================================================================
\ir 00_helpers.sql

BEGIN;
SELECT t.make_people() \g (format=unaligned tuples_only=on)

-- 1. Shape, privileges, seed
DO $$
DECLARE v text; n bigint;
BEGIN
    PERFORM t.ok((SELECT count(*) = 17 FROM public.ownership_items
                   WHERE element_code IN ('2.4.2','2.2.2','3.1.1','3.4.3','5.2.1','TLR-FSR','RP-PU','GO-GPH','ENV-01','ENV-04','SOC-02',
                                          'AQ-1.1','AQ-6.5','IQ-01','IQ-02','GOV-01','GOV-03')), '17 definitions seeded');
    PERFORM t.ok(NOT EXISTS (SELECT 1 FROM public.submissions s WHERE NOT EXISTS (
                   SELECT 1 FROM public.ownership_items i WHERE i.framework_code = s.framework_code AND i.element_code = s.element_code)),
                 'every submitted element is an item');
    PERFORM t.ok(NOT EXISTS (SELECT 1 FROM public.item_owners), 'nobody owns anything after the migration');
    PERFORM t.ok((SELECT reloptions @> '{security_invoker=true}' FROM pg_class WHERE oid = 'public.v_ownership_items'::regclass), 'view is security_invoker');
    SELECT string_agg(attname, ',' ORDER BY attnum) INTO v FROM pg_attribute WHERE attrelid = 'public.v_ownership_items'::regclass AND attnum > 0;
    PERFORM t.ok(v = 'id,code,title,framework,unit,owner_id,owner_name,deputy_id,deputy_name,start_date,end_date,open_tasks,value_text,evidence_note,status,verified,last_edited_by,last_edited_at,submission_id',
                 'view columns: ' || v);
    PERFORM t.ok((SELECT polpermissive = false FROM pg_policy WHERE polname = 'submissions_ssdf_insert_item_guard'), 'item guard is restrictive');
    PERFORM t.ok(app.today() = (now() AT TIME ZONE 'Asia/Kolkata')::date, 'today is the date in India');

    FOREACH v IN ARRAY ARRAY['anon', 'authenticated'] LOOP
        PERFORM t.ok(NOT has_table_privilege(v, x, 'SELECT,INSERT,UPDATE,DELETE'), v || ' has nothing on ' || x)
           FROM unnest(ARRAY['public.ownership_items', 'public.item_owners', 'public.v_ownership_items']) x;
    END LOOP;
    SELECT count(*) INTO n FROM pg_proc p
     WHERE p.pronamespace = 'app'::regnamespace
       AND (has_function_privilege('anon', p.oid, 'EXECUTE') OR has_function_privilege('authenticated', p.oid, 'EXECUTE')
            OR NOT EXISTS (SELECT 1 FROM unnest(p.proconfig) c WHERE c LIKE 'search_path=%'));
    PERFORM t.ok(n = 0, 'app functions are closed and pinned');
    PERFORM t.ok(NOT has_function_privilege('ssdf_app', 'app.lock_ownership_item(uuid)', 'EXECUTE')
             AND NOT has_function_privilege('ssdf_app', 'app.assert_admin()', 'EXECUTE'), 'internal helpers are not callable');
END $$;

-- Items Z-1..Z-9 with fixed ids, and short helpers. All run as the current role.
INSERT INTO public.ownership_items (id, framework_code, element_code, title, unit)
SELECT ('bbbbbbbb-0000-4000-8000-00000000000' || g)::uuid, 'NAAC', 'Z-' || g, 'Item ' || g, 'u' FROM generate_series(1, 9) g;
CREATE FUNCTION t.i(p int) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT ('bbbbbbbb-0000-4000-8000-00000000000' || p)::uuid $$;
CREATE FUNCTION t.assign(p_items int[], p_owner text, p_deputy text, p_from int, p_to int) RETURNS int LANGUAGE sql AS $$
    SELECT app.assign_item_owners((SELECT array_agg(t.i(x)) FROM unnest(p_items) x), t.u(p_owner), t.u(p_deputy), app.today() + p_from, app.today() + p_to)
$$;
-- Live rows as text: kind, person, start and end relative to today.
CREATE FUNCTION t.live(p_item int) RETURNS text LANGUAGE sql AS $$
    SELECT COALESCE(string_agg(kind || ' ' || right(user_id::text, 1) || ' ' || (starts_on - app.today()) || '..' || COALESCE((ends_on - app.today())::text, ''), ', '
                               ORDER BY kind, starts_on), '')
      FROM public.item_owners WHERE item_id = t.i(p_item) AND revoked_at IS NULL
$$;
CREATE FUNCTION t.seen(p int) RETURNS timestamptz LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
    SELECT s.updated_at FROM submissions s JOIN ownership_items i USING (framework_code, element_code)
     WHERE i.id = t.i(p) ORDER BY s.created_at DESC, s.id DESC LIMIT 1 $$;
CREATE FUNCTION t.day(p int) RETURNS text LANGUAGE sql AS $$ SELECT to_char(app.today() + p, 'YYYY-MM-DD') $$;
CREATE FUNCTION t.save(p_item int, p_value text) RETURNS uuid LANGUAGE sql AS $$ SELECT app.save_item_value(t.i(p_item), p_value, 'note ' || p_value) $$;

-- 2. Who may assign, end, hand over; no direct writes; items table rights
DO $$
DECLARE v text;
BEGIN
    FOREACH v IN ARRAY ARRAY['c', '1', '2', 'f', NULL] LOOP
        PERFORM t.act(t.u(v));
        PERFORM t.fails('SELECT t.assign(ARRAY[1], ''c'', NULL, 0, NULL)', 'P0403', 'forbidden', 'assign as ' || COALESCE(v, 'nobody'));
        PERFORM t.fails('SELECT app.end_item_ownership(t.i(1))', 'P0403', 'forbidden', 'end as ' || COALESCE(v, 'nobody'));
        PERFORM t.fails('SELECT app.handover_ownership(t.u(''c''), t.u(''d''))', 'P0403', 'forbidden', 'hand over as ' || COALESCE(v, 'nobody'));
        PERFORM t.fails('INSERT INTO public.ownership_items (framework_code, element_code, title) VALUES (''NAAC'', ''Z-X'', ''X'')', '42501', NULL, 'add an item');
        UPDATE public.ownership_items SET title = 'Hacked' WHERE id = t.i(1);
        PERFORM t.ok(NOT FOUND, 'rename an item');
    END LOOP;
    PERFORM t.act(NULL);
    PERFORM t.ok((SELECT count(*) = 0 FROM public.v_ownership_items) AND (SELECT count(*) = 0 FROM public.ownership_items), 'nobody sees nothing');

    PERFORM t.act(t.u('a'));
    FOREACH v IN ARRAY ARRAY[
        'INSERT INTO public.item_owners (item_id, user_id, kind, starts_on) VALUES (t.i(1), t.u(''c''), ''owner'', app.today())',
        'UPDATE public.item_owners SET ends_on = NULL', 'DELETE FROM public.item_owners', 'DELETE FROM public.ownership_items'
    ] LOOP
        PERFORM t.fails(v, '42501', NULL, 'direct write by an admin: ' || v);
    END LOOP;
    INSERT INTO public.ownership_items (framework_code, element_code, title) VALUES ('NAAC', 'Z-NEW', 'Added by admin');
    UPDATE public.ownership_items SET title = 'Renamed' WHERE element_code = 'Z-NEW';
    PERFORM t.ok(FOUND, 'an admin edits items');
END $$;

-- 3. Assign: input rules, all or nothing
DO $$
BEGIN
    PERFORM t.act(t.u('a'));
    PERFORM t.fails('SELECT t.assign(ARRAY[1], ''c'', NULL, 0, -1)', 'P0400', 'invalid_dates', 'end before start');
    PERFORM t.fails('SELECT t.assign(ARRAY[1], ''c'', NULL, NULL, 5)', 'P0400', 'invalid_dates', 'no start');
    PERFORM t.fails('SELECT app.assign_item_owners(ARRAY[t.i(1)], t.u(''c''), NULL, ''-infinity'', NULL)', 'P0400', 'invalid_dates', 'infinite start');
    PERFORM t.fails('SELECT t.assign(ARRAY[1], ''c'', ''c'', 0, NULL)', 'P0409', 'overlapping_ownership', 'owner is deputy');
    PERFORM t.fails('SELECT t.assign(ARRAY[1], ''f'', NULL, 0, NULL)', 'P0400', 'inactive_user', 'disabled owner');
    PERFORM t.fails('SELECT t.assign(ARRAY[1], ''c'', ''f'', 0, NULL)', 'P0400', 'inactive_user', 'disabled deputy');
    PERFORM t.fails('SELECT t.assign(ARRAY[1], ''1'', NULL, 0, NULL)', 'P0400', 'inactive_user', 'reviewer as owner');
    PERFORM t.fails('SELECT t.assign(ARRAY[1], ''2'', NULL, 0, NULL)', 'P0400', 'inactive_user', 'viewer as owner');
    PERFORM t.fails('SELECT t.assign(ARRAY[1], ''7'', NULL, 0, NULL)', 'P0404', 'not_found', 'unknown person');
    PERFORM t.fails('SELECT t.assign(ARRAY[]::int[], ''c'', NULL, 0, NULL)', 'P0400', 'bad_request', 'no items');
    PERFORM t.fails('SELECT app.assign_item_owners(ARRAY[t.i(1), NULL], t.u(''c''), NULL, app.today(), NULL)', 'P0400', 'bad_request', 'NULL item');
    PERFORM t.fails('SELECT app.assign_item_owners(ARRAY[t.i(1), gen_random_uuid()], t.u(''c''), NULL, app.today(), NULL)', 'P0404', 'not_found', 'one unknown item');
    PERFORM t.fails('SELECT app.end_item_ownership(gen_random_uuid())', 'P0404', 'not_found', 'end an unknown item');
    PERFORM t.ok(t.live(1) = '', 'refused calls changed nothing');

    PERFORM t.ok(t.assign(ARRAY[1, 2, 2], 'c', 'd', 0, NULL) = 2, 'two distinct items');
    PERFORM t.ok(t.live(1) = 'owner c 0.., deputy d 0..' AND t.live(2) = t.live(1), 'both assigned');
    PERFORM t.ok((SELECT count(*) = 2 FROM public.audit_log WHERE action = 'ownership.assigned' AND actor_id = t.u('a')
                    AND target_id IN (t.i(1)::text, t.i(2)::text) AND detail ->> 'owner_id' = t.u('c')::text), 'assignment audited per item');
END $$;

-- 4. Trim, revoke, end one kind, end both
DO $$
BEGIN
    PERFORM t.act(t.u('a'));
    -- item 3: c since 30 days, d from day 40, then e for days 10..50
    PERFORM t.assign(ARRAY[3], 'c', NULL, -30, 39);
    PERFORM t.assign(ARRAY[3], 'd', NULL, 40, 60);
    PERFORM t.assign(ARRAY[3], 'e', NULL, 70, NULL);
    PERFORM t.assign(ARRAY[3], 'e', NULL, 10, 50);
    PERFORM t.ok(t.live(3) = 'owner c -30..9, owner e 10..50, owner e 70..', 'trimmed, revoked, later one kept: ' || t.live(3));
    -- the view shows the current one, then the nearest upcoming one
    PERFORM t.ok((SELECT owner_id = t.u('c') AND owner_name = 'Person c' AND start_date = app.today() - 30 AND end_date = app.today() + 9
                         AND deputy_id IS NULL FROM public.v_ownership_items WHERE id = t.i(3)), 'view: current owner');
    -- same start: the old row is revoked, not turned inside out
    PERFORM t.assign(ARRAY[3], 'd', 'c', 10, NULL);
    PERFORM t.ok(t.live(3) = 'owner c -30..9, owner d 10.., deputy c 10..', 'same start replaces: ' || t.live(3));
    -- a NULL person ends that kind now, upcoming rows included
    PERFORM t.assign(ARRAY[3], NULL, 'c', 0, NULL);
    PERFORM t.ok(t.live(3) = 'deputy c 0..', 'owner ended: ' || t.live(3));
    PERFORM t.ok((SELECT owner_id IS NULL AND deputy_id = t.u('c') AND start_date = app.today() FROM public.v_ownership_items WHERE id = t.i(3)),
                 'view: dates come from the deputy when there is no owner');
    PERFORM t.ok(t.assign(ARRAY[3], NULL, NULL, NULL, NULL) = 1 AND t.live(3) = '', 'both ended');
    PERFORM t.assign(ARRAY[3], 'e', NULL, 5, 6);
    PERFORM t.ok((SELECT owner_id = t.u('e') AND start_date = app.today() + 5 FROM public.v_ownership_items WHERE id = t.i(3)), 'view: upcoming owner');
    PERFORM t.ok(app.can_edit_item('NAAC', 'Z-3'), 'admin may edit without owning');
    PERFORM app.end_item_ownership(t.i(3));
    PERFORM t.ok(t.live(3) = '' AND (SELECT owner_id IS NULL AND start_date IS NULL AND end_date IS NULL FROM public.v_ownership_items WHERE id = t.i(3)), 'end_item_ownership');
    PERFORM t.ok(EXISTS (SELECT 1 FROM public.audit_log WHERE action = 'ownership.ended' AND target_id = t.i(3)::text AND detail ? 'ended'), 'end audited');
    -- the constraint itself
    RESET ROLE;
    PERFORM t.fails('INSERT INTO public.item_owners (item_id, user_id, kind, starts_on) VALUES (t.i(1), t.u(''e''), ''owner'', app.today() + 100)', '23P01', NULL, 'exclusion constraint');
    PERFORM t.fails('INSERT INTO public.item_owners (item_id, user_id, kind, starts_on, ends_on) VALUES (t.i(4), t.u(''e''), ''owner'', app.today(), app.today() - 1)', '23514', NULL, 'dates check');
    PERFORM t.ok((SELECT confdeltype = 'r' FROM pg_constraint WHERE conname = 'item_owners_user_id_fk'), 'a person with assignments cannot be deleted');
END $$;

-- 5. Edit right and the insert guard on submissions
CREATE FUNCTION t.submit(p_who text, p_element text, p_status text DEFAULT 'submitted') RETURNS void LANGUAGE sql AS $$
    INSERT INTO public.submissions (submitted_by, framework_code, element_code, metric_label, metric_value, reporting_period, status)
    VALUES (t.u(p_who), 'NAAC', p_element, 'L', '1', 'OTHER', p_status::public.submission_status)
$$;
DO $$
DECLARE v text;
BEGIN
    PERFORM t.act(t.u('a')); -- item 1 is still c / d; item 4: only from tomorrow; item 5: ended yesterday
    PERFORM t.assign(ARRAY[4], 'c', NULL, 1, NULL);
    PERFORM t.assign(ARRAY[5], 'c', NULL, -10, -1);
    PERFORM t.act(t.u('c'));
    PERFORM t.ok(app.can_edit_item('NAAC', 'Z-1') AND NOT app.can_edit_item('NAAC', 'Z-4') AND NOT app.can_edit_item('NAAC', 'Z-5')
             AND NOT app.can_edit_item('NAAC', 'Z-6') AND NOT app.can_edit_item('NIRF', 'Z-1') AND NOT app.can_edit_item(NULL, NULL), 'owner c');
    PERFORM t.submit('c', 'Z-1');
    PERFORM t.submit('c', 'Z-1', 'draft');
    FOREACH v IN ARRAY ARRAY['Z-4', 'Z-5', 'Z-6', 'NO-SUCH-ITEM'] LOOP
        PERFORM t.fails(format('SELECT t.submit(''c'', %L)', v), '42501', NULL, 'submission by a non-owner: ' || v);
    END LOOP;
    PERFORM t.fails('SELECT t.submit(''c'', ''Z-1'', ''verified'')', '42501', NULL, 'owner inserts a value that is already verified');
    PERFORM t.fails('SELECT t.submit(''d'', ''Z-1'')', '42501', NULL, 'policies of 0002 still apply');
    PERFORM t.act(t.u('d'));
    PERFORM t.submit('d', 'Z-1');
    PERFORM t.act(t.u('e'));
    PERFORM t.fails('SELECT t.submit(''e'', ''Z-1'')', '42501', NULL, 'submission by a stranger');
    PERFORM t.act(t.u('1'));
    PERFORM t.ok(NOT app.can_edit_item('NAAC', 'Z-1'), 'reviewer');
    PERFORM t.act(NULL);
    PERFORM t.ok(app.can_edit_item('NAAC', 'Z-1') = false, 'nobody');
    PERFORM t.act(t.u('b'));
    PERFORM t.submit('b', 'NO-SUCH-ITEM');
END $$;

-- 6. Save
DO $$
DECLARE v1 uuid; v2 uuid; v3 uuid; r record;
BEGIN
    PERFORM t.act(t.u('c'));
    PERFORM t.ok((SELECT value_text = '' AND evidence_note = '' AND status = '' AND NOT verified AND last_edited_by IS NULL
                         AND last_edited_at IS NULL AND submission_id IS NULL AND open_tasks = 0
                    FROM public.v_ownership_items WHERE id = t.i(2)), 'an item without a value');
    v1 := t.save(2, '10');
    SELECT * INTO r FROM public.v_ownership_items WHERE id = t.i(2);
    PERFORM t.ok(r.value_text = '10' AND r.evidence_note = 'note 10' AND r.status = 'submitted' AND NOT r.verified AND r.last_edited_by = t.u('c')
             AND r.last_edited_at IS NOT NULL AND r.submission_id = v1 AND r.unit = 'u', 'first save');
    PERFORM t.ok((SELECT metric_label = 'Item 2' AND unit = 'u' AND reporting_period = (SELECT reporting_cycle FROM public.institution_settings)
                    FROM public.submissions WHERE id = v1), 'the row describes the item and cycle');
    PERFORM t.act(t.u('d'));
    PERFORM t.ok(t.save(2, '11') = v1, 'the deputy updates the open row');
    PERFORM t.ok((SELECT last_edited_by = t.u('d') AND value_text = '11' FROM public.v_ownership_items WHERE id = t.i(2)), 'last editor');
    PERFORM t.ok((SELECT detail -> 'old' ->> 'value_text' = '10' AND detail -> 'new' ->> 'value_text' = '11' FROM public.audit_log
                   WHERE action = 'item.value_saved' AND actor_id = t.u('d')), 'old and new value audited');

    -- Sent back, then saved again: review note is cleared, task is closed
    PERFORM t.act(t.u('a'));
    UPDATE public.submissions SET status = 'needs_review', review_note = 'Why?', verified_by = t.u('a'), verified_at = now() WHERE id = v1;
    PERFORM t.ok((SELECT open_tasks = 1 AND status = 'needs_review' FROM public.v_ownership_items WHERE id = t.i(2)), 'one open task');
    PERFORM t.act(t.u('c'));
    PERFORM t.save(2, '12');
    PERFORM t.ok((SELECT status = 'submitted' AND review_note = '' AND verified_by IS NULL AND verified_at IS NULL FROM public.submissions WHERE id = v1), 'review cleared');
    PERFORM t.ok((SELECT open_tasks = 0 FROM public.v_ownership_items WHERE id = t.i(2)), 'no open task');

    -- A verified row is never changed
    PERFORM t.act(t.u('b'));
    PERFORM t.ok(app.verify_item_value(t.i(2), t.seen(2)) = v1, 'verified');
    PERFORM t.act(t.u('c'));
    v2 := t.save(2, '13');
    PERFORM t.ok(v2 <> v1 AND (SELECT status = 'verified' AND metric_value = '12' AND verified_by = t.u('b') AND submitted_by = t.u('c') FROM public.submissions WHERE id = v1),
                 'verified row untouched');
    PERFORM t.ok((SELECT value_text = '13' AND NOT verified AND submission_id = v2 FROM public.v_ownership_items WHERE id = t.i(2)), 'the new value is the latest');
    v3 := t.save(2, '14');
    PERFORM t.ok(v3 = v2, 'and is itself updated');

    -- Input and refusals
    PERFORM t.fails('SELECT t.save(2, ''  '')', 'P0400', 'bad_request', 'blank value');
    PERFORM t.fails('SELECT app.save_item_value(t.i(2), NULL, NULL)', 'P0400', 'bad_request', 'NULL value');
    PERFORM t.fails('SELECT app.save_item_value(t.i(2), repeat(''x'', 501), '''')', 'P0400', 'bad_request', 'long value');
    PERFORM t.fails('SELECT app.save_item_value(t.i(2), ''1'', repeat(''x'', 2001))', 'P0400', 'bad_request', 'long note');
    PERFORM t.ok(app.save_item_value(t.i(2), repeat('x', 500), NULL) = v2, 'limits are inclusive');
    PERFORM t.fails('SELECT app.save_item_value(gen_random_uuid(), ''1'', '''')', 'P0404', 'not_found', 'unknown item');
    PERFORM t.fails('SELECT t.save(6, ''1'')', 'P0403', 'forbidden', 'never owned');
    PERFORM t.fails('SELECT t.save(4, ''1'')', 'P0403', 'forbidden', 'starts tomorrow');
    PERFORM t.act(t.u('1'));
    PERFORM t.fails('SELECT t.save(2, ''1'')', 'P0403', 'forbidden', 'reviewer saves');
    PERFORM t.act(NULL);
    PERFORM t.fails('SELECT t.save(2, ''1'')', 'P0403', 'forbidden', 'nobody saves');
    PERFORM t.act(t.u('b'));
    PERFORM t.save(6, 'by admin');

    -- Only the current cycle counts
    UPDATE public.institution_settings SET reporting_cycle = 'AY 2099-00';
    PERFORM t.ok((SELECT value_text = '' AND submission_id IS NULL FROM public.v_ownership_items WHERE id = t.i(2)), 'a new cycle starts empty');
    PERFORM t.fails('SELECT app.verify_item_value(t.i(2), t.seen(2))', 'P0400', 'no_value', 'nothing to verify in the new cycle');
    UPDATE public.institution_settings SET reporting_cycle = 'AY 2025-26';
END $$;

-- 7. Ended ownership: code, message and date
DO $$
BEGIN
    PERFORM t.act(t.u('c'));
    PERFORM t.fails('SELECT t.save(5, ''1'')', 'P0403', 'ownership_expired', 'expired', format('Save refused: ownership for "Item 5" ended on %s.', t.day(-1)));
    PERFORM t.fails('SELECT app.assert_can_edit_item(''NAAC'', ''Z-5'')', 'P0403', 'ownership_expired', 'the same answer for submissions',
                    format('Save refused: ownership for "Item 5" ended on %s.', t.day(-1)));

    PERFORM t.act(t.u('a'));
    PERFORM t.assign(ARRAY[7], 'c', NULL, -5, 20);
    PERFORM app.end_item_ownership(t.i(7));                 -- revoked today, ends_on later
    PERFORM t.assign(ARRAY[8], 'c', NULL, 3, 20);
    PERFORM app.end_item_ownership(t.i(8));                 -- cancelled before it began
    PERFORM t.assign(ARRAY[9], 'c', NULL, -20, NULL);
    PERFORM t.assign(ARRAY[9], 'd', NULL, -7, NULL);        -- replaced: c trimmed to day -8
    RESET ROLE;
    UPDATE public.item_owners SET revoked_at = now() WHERE item_id = t.i(5); -- revoked after it had ended

    PERFORM t.act(t.u('c'));
    PERFORM t.fails('SELECT t.save(7, ''1'')', 'P0403', 'ownership_expired', 'revoked', format('Save refused: ownership for "Item 7" ended on %s.', t.day(0)));
    PERFORM t.fails('SELECT t.save(5, ''1'')', 'P0403', 'ownership_expired', 'ends_on is earlier', format('Save refused: ownership for "Item 5" ended on %s.', t.day(-1)));
    PERFORM t.fails('SELECT t.save(9, ''1'')', 'P0403', 'ownership_expired', 'replaced', format('Save refused: ownership for "Item 9" ended on %s.', t.day(-8)));
    PERFORM t.fails('SELECT t.save(8, ''1'')', 'P0403', 'forbidden', 'cancelled before it began');
    PERFORM t.fails('SELECT t.submit(''c'', ''Z-7'')', '42501', NULL, 'submission after the end');

    -- Last day is inclusive
    PERFORM t.act(t.u('a'));
    PERFORM t.assign(ARRAY[7], 'c', NULL, -5, 0);
    PERFORM t.act(t.u('c'));
    PERFORM t.save(7, 'last day');
END $$;

-- 8. Verify
DO $$
DECLARE v uuid;
BEGIN
    PERFORM t.act(t.u('a'));
    PERFORM t.fails('SELECT app.verify_item_value(t.i(4), t.seen(4))', 'P0400', 'no_value', 'no value');
    PERFORM t.fails('SELECT app.verify_item_value(gen_random_uuid(), now())', 'P0404', 'not_found', 'unknown item');
    PERFORM t.save(1, 'mine');
    PERFORM t.ok(app.may_verify_item(t.i(1)) AND NOT app.may_verify_item(gen_random_uuid()), 'admin may verify');
    PERFORM t.fails('SELECT app.verify_item_value(t.i(1), t.seen(1) - interval ''1 microsecond'')', 'P0409', 'value_changed', 'the value is not the one that was seen');
    PERFORM t.fails('SELECT app.verify_item_value(t.i(1), NULL)', 'P0409', 'value_changed', 'nothing was seen');
    v := app.verify_item_value(t.i(1), t.seen(1));
    PERFORM t.ok((SELECT verified AND submission_id = v FROM public.v_ownership_items WHERE id = t.i(1))
             AND (SELECT verified_by = t.u('a') AND verified_at IS NOT NULL FROM public.submissions WHERE id = v), 'an admin verifies their own value');
    PERFORM t.ok((SELECT count(*) = 1 FROM public.audit_log WHERE action = 'item.value_verified' AND target_id = t.i(1)::text), 'verification audited');
    PERFORM t.act(t.u('b'));
    PERFORM t.ok(app.verify_item_value(t.i(1), t.seen(1)) = v AND (SELECT verified_by = t.u('a') FROM public.submissions WHERE id = v), 'verifying twice keeps the first verifier');

    PERFORM t.act(t.u('c'));
    PERFORM t.save(1, 'by owner');
    PERFORM t.ok(NOT app.may_verify_item(t.i(1)), 'an owner may not verify');
    PERFORM t.fails('SELECT app.verify_item_value(t.i(1), t.seen(1))', 'P0403', 'forbidden', 'owner verifies');
    PERFORM t.act(t.u('2'));
    PERFORM t.fails('SELECT app.verify_item_value(t.i(1), t.seen(1))', 'P0403', 'forbidden', 'viewer verifies');
    PERFORM t.act(t.u('1'));
    PERFORM t.ok(app.may_verify_item(t.i(1)), 'a reviewer may verify someone else''s value');
    PERFORM t.fails('UPDATE public.submissions SET submitted_by = t.u(''c'') WHERE element_code = ''Z-1'' AND status <> ''verified''', '42501', NULL, 'a reviewer rewrites an entry');
    RESET ROLE;
    PERFORM set_config('app.user_id', '', false);
    UPDATE public.submissions SET submitted_by = t.u('1') WHERE element_code = 'Z-1' AND metric_value = 'by owner';
    PERFORM t.act(t.u('1'));
    PERFORM t.ok(NOT app.may_verify_item(t.i(1)), 'but not their own');
    PERFORM t.fails('SELECT app.verify_item_value(t.i(1), t.seen(1))', 'P0403', 'self_verification_forbidden', 'reviewer verifies own value');
    PERFORM t.act(t.u('d'));
    PERFORM t.save(1, 'by deputy');
    PERFORM t.act(t.u('1'));
    PERFORM t.ok(app.verify_item_value(t.i(1), t.seen(1)) IS NOT NULL, 'the last editor counts, not the first');
END $$;

-- 9. Hand-over
DO $$
DECLARE v text;
BEGIN
    RESET ROLE;
    UPDATE public.item_owners SET revoked_at = now() WHERE revoked_at IS NULL;
    PERFORM t.act(t.u('a'));
    PERFORM t.assign(ARRAY[1], 'c', 'e', -30, 30);   -- plain
    PERFORM t.assign(ARRAY[2], 'c', 'd', 0, NULL);   -- successor is deputy: owner stays, deputy goes
    PERFORM t.assign(ARRAY[3], 'd', 'c', 0, NULL);   -- successor is owner: deputy goes
    PERFORM t.assign(ARRAY[4], 'e', 'c', 10, 20);    -- upcoming, as deputy
    PERFORM t.assign(ARRAY[5], 'c', NULL, -10, -1);  -- ended: stays history
    PERFORM t.assign(ARRAY[6], 'e', NULL, 0, NULL);  -- unrelated

    PERFORM t.fails('SELECT app.handover_ownership(t.u(''c''), t.u(''c''))', 'P0400', 'bad_request', 'to the same person');
    PERFORM t.fails('SELECT app.handover_ownership(t.u(''c''), NULL)', 'P0400', 'bad_request', 'to nobody');
    PERFORM t.fails('SELECT app.handover_ownership(t.u(''c''), t.u(''f''))', 'P0400', 'inactive_user', 'to a disabled person');
    PERFORM t.fails('SELECT app.handover_ownership(t.u(''c''), t.u(''1''))', 'P0400', 'inactive_user', 'to a reviewer');
    PERFORM t.fails('SELECT app.handover_ownership(t.u(''c''), t.u(''7''))', 'P0404', 'not_found', 'to an unknown person');
    PERFORM t.fails('SELECT app.handover_ownership(t.u(''7''), t.u(''c''))', 'P0404', 'not_found', 'from an unknown person');

    -- All or nothing: a failure on one of several items leaves every item as it was
    RESET ROLE;
    CREATE FUNCTION t.break_item_4() RETURNS trigger LANGUAGE plpgsql AS $f$
    BEGIN IF NEW.item_id = t.i(4) THEN RAISE EXCEPTION 'broken' USING ERRCODE = '23P01'; END IF; RETURN NEW; END $f$;
    CREATE TRIGGER zz_break BEFORE INSERT ON public.item_owners FOR EACH ROW EXECUTE FUNCTION t.break_item_4();
    SELECT string_agg(io::text, '|' ORDER BY id) INTO v FROM public.item_owners io;
    PERFORM t.act(t.u('a'));
    PERFORM t.fails('SELECT app.handover_ownership(t.u(''c''), t.u(''d''))', 'P0400', 'handover_failed', 'failure half way');
    PERFORM t.fails('SELECT t.assign(ARRAY[1, 4], ''e'', NULL, 0, NULL)', '23P01', NULL, 'assignment failure half way');
    PERFORM t.ok((SELECT string_agg(io::text, '|' ORDER BY id) = v FROM public.item_owners io), 'nothing moved');
    RESET ROLE;
    DROP TRIGGER zz_break ON public.item_owners;

    -- From a disabled person
    PERFORM t.act(t.u('a'));
    UPDATE public.users SET active = false WHERE id = t.u('c');
    PERFORM t.ok((SELECT owner_id IS NULL AND owner_name IS NULL AND deputy_id = t.u('e') FROM public.v_ownership_items WHERE id = t.i(1)), 'a disabled owner is shown as no owner');
    PERFORM t.act(t.u('c'));
    PERFORM t.ok(NOT app.can_edit_item('NAAC', 'Z-1'), 'a disabled owner has no right');
    PERFORM t.act(t.u('a'));
    PERFORM t.ok(app.handover_ownership(t.u('c'), t.u('d')) = 4, 'four items moved');
    PERFORM t.ok(t.live(1) = 'owner d 0..30, deputy e -30..30', 'starts today, same end: ' || t.live(1));
    PERFORM t.ok(t.live(2) = 'owner d 0..', 'successor stops being deputy: ' || t.live(2));
    PERFORM t.ok(t.live(3) = 'owner d 0..', 'successor stays owner only: ' || t.live(3));
    PERFORM t.ok(t.live(4) = 'owner e 10..20, deputy d 10..20', 'upcoming keeps its dates: ' || t.live(4));
    PERFORM t.ok(t.live(5) = 'owner c -10..-1' AND t.live(6) = 'owner e 0..', 'history and other items untouched');
    PERFORM t.ok((SELECT count(*) = 1 FROM public.audit_log WHERE action = 'ownership.handed_over' AND target_id = t.u('c')::text
                    AND detail ->> 'to_user_id' = t.u('d')::text AND jsonb_array_length(detail -> 'item_ids') = 4), 'hand-over audited');
    PERFORM t.ok(app.handover_ownership(t.u('c'), t.u('d')) = 0, 'nothing left to hand over');
    UPDATE public.users SET active = true WHERE id = t.u('c');
    PERFORM t.act(t.u('d'));
    PERFORM t.save(1, 'by successor');
END $$;

-- 10. Retired items disappear; a disabled current owner lets the nearest upcoming one show
DO $$
BEGIN
    PERFORM t.act(t.u('a'));
    PERFORM t.assign(ARRAY[7], 'c', NULL, 0, 5);
    PERFORM t.assign(ARRAY[7], 'd', NULL, 6, NULL);
    UPDATE public.users SET active = false WHERE id = t.u('c');
    PERFORM t.ok((SELECT owner_id = t.u('d') AND start_date = app.today() + 6 FROM public.v_ownership_items WHERE id = t.i(7)), 'upcoming owner shown');
    UPDATE public.ownership_items SET active = false WHERE id = t.i(6);
    PERFORM t.ok(NOT EXISTS (SELECT 1 FROM public.v_ownership_items WHERE id = t.i(6)), 'retired item not listed');
    PERFORM t.fails('SELECT t.save(6, ''1'')', 'P0404', 'not_found', 'save to a retired item');
    PERFORM t.fails('SELECT t.assign(ARRAY[6], ''d'', NULL, 0, NULL)', 'P0404', 'not_found', 'assign a retired item');
    PERFORM t.act(t.u('e'));
    PERFORM t.ok(NOT app.can_edit_item('NAAC', 'Z-6'), 'no right on a retired item');
END $$;

ROLLBACK;
