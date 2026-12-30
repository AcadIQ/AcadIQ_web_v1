-- =============================================================================
-- Module 2, contract 3.4 and 8b: in-place changes and deletes record old and new,
-- only the changed fields, never entries or created/updated columns. Rolled back.
-- =============================================================================
\ir 10_module2_helpers.sql

BEGIN;
SELECT t.make_people() \g (format=unaligned tuples_only=on)

CREATE TABLE t.mark (id bigint);
INSERT INTO t.mark SELECT COALESCE(max(id), 0) FROM public.activity_log;
CREATE TABLE t.first AS TABLE t.mark;
GRANT SELECT, UPDATE ON t.mark TO PUBLIC;
CREATE FUNCTION t.since() RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
    UPDATE t.mark SET id = (SELECT COALESCE(max(id), 0) FROM public.activity_log) $$;
-- Some dictionary row written since t.since() has old containing p_old and new containing p_new.
CREATE FUNCTION t.was(p_old jsonb, p_new jsonb, p_label text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
    PERFORM t.chk(EXISTS (SELECT 1 FROM public.activity_log l, t.mark m WHERE l.id > m.id AND l.action LIKE 'dictionary.%'
                           AND l.detail -> 'old' @> p_old AND (p_new IS NULL OR l.detail -> 'new' @> p_new)),
        format('%s: wanted old %s new %s, got %s', p_label, p_old, p_new,
               (SELECT string_agg(l.action || ' ' || l.detail::text, ' ; ' ORDER BY l.id) FROM public.activity_log l, t.mark m WHERE l.id > m.id)));
END $$;
CREATE FUNCTION t.profile_name() RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$ SELECT name FROM public.college_profile $$;

DO $$
DECLARE u uuid; g uuid; f uuid; v uuid; n1 uuid; n2 uuid; fm uuid; i uuid; own uuid; legacy uuid; aid uuid; d jsonb;
BEGIN
    PERFORM t.act(t.u('a'));
    PERFORM app.dict_save_college_profile('College One', 'C-1', 'Road 1', 'university');
    PERFORM t.since();
    PERFORM app.dict_save_college_profile('College Two', 'C-1', 'Road 1', 'other');
    PERFORM t.was('{"name": "College One", "category": "university"}', '{"name": "College Two", "category": "other"}', 'college profile');
    PERFORM app.dict_save_college_profile('College Two', 'C-1', 'Road 1', 'university');

    u := app.dict_save_unit(NULL, 'widgets', false, true);
    PERFORM t.since();
    PERFORM app.dict_save_unit(u, 'gizmos', false, false);
    PERFORM t.was('{"code": "widgets", "active": true}', '{"code": "gizmos", "active": false}', 'unit');

    g := app.dict_save_group(NULL, 'Group one', 1, true);
    PERFORM t.since();
    PERFORM app.dict_save_group(g, 'Group two', 1, true);
    PERFORM t.was('{"name": "Group one"}', '{"name": "Group two"}', 'group rename');
    PERFORM t.since();
    PERFORM app.dict_save_group(g, 'Group two', 7, false);
    PERFORM t.was('{"sort_order": 1, "active": true}', '{"sort_order": 7, "active": false}', 'group order and flag');

    aid := app.dict_create_attribute('LOG_ONE', t.adef('Log one'));
    i := t.itm('LOG_ONE');
    PERFORM t.since();
    PERFORM app.dict_add_attribute_version(aid, 1, t.adef('Log one renamed', 'years'));
    PERFORM t.was('{"title": "Log one", "unit": "count"}', '{"title": "Log one renamed", "unit": "years"}', 'item title and unit on a new version');
    PERFORM t.since();
    PERFORM app.dict_set_attribute_active(aid, false);
    PERFORM t.was('{"active": true}', '{"active": false}', 'attribute deactivated');
    PERFORM t.since();
    PERFORM app.dict_set_attribute_active(aid, true);
    PERFORM t.was('{"active": false}', '{"active": true}', 'attribute reactivated');
    PERFORM t.since();
    PERFORM app.dict_rename_attribute_code(aid, 'LOG_UNO');
    PERFORM t.was('{"code": "LOG_ONE"}', '{"code": "LOG_UNO"}', 'attribute code');

    PERFORM app.dict_save_derived(NULL, 'LOG_DER', NULL, t.ddef('Logged'), '[]');
    PERFORM t.since();
    PERFORM app.dict_set_derived_active(t.did('LOG_DER'), false);
    PERFORM t.was('{"active": true}', '{"active": false}', 'derived value flag');

    f := app.dict_save_format(NULL, 'LOG_F', 'Format one', true);
    PERFORM t.since();
    PERFORM app.dict_save_format(f, NULL, 'Format two', false);
    PERFORM t.was('{"name": "Format one", "active": true}', '{"name": "Format two", "active": false}', 'format');
    PERFORM app.dict_save_format(f, NULL, 'Format two', true);

    v := app.dict_create_format_version(f, '2025', 'university', NULL);
    n1 := app.dict_save_node(v, NULL, t.node(NULL, 1, 'N1'));
    n2 := app.dict_save_node(v, NULL, t.node(NULL, 1, 'N2'));
    PERFORM t.since();
    PERFORM app.dict_save_node(v, n1, t.node(NULL, 1, 'N1', '{"title": "Changed title", "marks": 50}'));
    PERFORM t.was('{"title": "Node N1", "marks": 100}', '{"title": "Changed title", "marks": 50}', 'draft node');
    PERFORM t.since();
    PERFORM app.dict_delete_draft_node(n2);
    PERFORM t.was('{"code": "N2", "title": "Node N2"}', NULL, 'deleted node');

    PERFORM app.dict_save_mappings(v, jsonb_build_array(t.map(aid, NULL, n1, 'MAP.OLD')));
    PERFORM t.since();
    PERFORM app.dict_save_mappings(v, jsonb_build_array(t.map(aid, NULL, n1, 'MAP.NEW')));
    PERFORM t.was('{"code": "MAP.OLD"}', NULL, 'removed or changed mapping');
    PERFORM t.since();
    PERFORM app.dict_save_mappings(v, '[]');
    PERFORM t.was('{"code": "MAP.NEW"}', NULL, 'deleted mapping');

    fm := app.dict_save_formula(v, NULL, 'LOG_FORM', NULL, t.fdef('Logged'), '[]');
    PERFORM t.since();
    PERFORM app.dict_save_formula(v, fm, NULL, 1, t.fdef('Logged', n1), '[]');
    PERFORM t.was('{"node_id": null}', jsonb_build_object('node_id', n1), 'formula node');
    PERFORM t.since();
    PERFORM app.dict_set_formula_active(fm, false);
    PERFORM t.was('{"active": true}', '{"active": false}', 'formula flag');

    PERFORM t.since();
    PERFORM app.dict_publish_format_version(v, true);
    PERFORM t.was('{"status": "draft", "is_current": false}', '{"status": "published", "is_current": true}', 'publish');
    PERFORM t.since();
    PERFORM app.dict_retire_format_version(v);
    PERFORM t.was('{"status": "published", "is_current": true}', '{"status": "retired", "is_current": false}', 'retire');

    -- mapping an old item with values: both items' changed columns, never the values
    legacy := t.itm('GOV-03', 'GOVERNANCE');
    PERFORM app.submit_entry('GOVERNANCE', 'GOV-03', 't', 'u', 'NOW', '4815162342', 'very private note', 'submitted');
    PERFORM app.dict_save_unit(NULL, 'meetings', false, true);
    aid := app.dict_create_attribute('LOG_MEET', t.adef('Meetings', 'meetings'));
    own := t.itm('LOG_MEET');
    PERFORM t.since();
    PERFORM app.dict_map_item(legacy, aid);
    PERFORM t.was('{"attribute_id": null}', jsonb_build_object('attribute_id', aid), 'mapped item gets the link');
    PERFORM t.was(jsonb_build_object('attribute_id', aid, 'active', true), '{"attribute_id": null, "active": false}', 'empty item loses the link and is switched off');

    -- over everything written above
    RESET ROLE;
    PERFORM t.chk(NOT EXISTS (SELECT 1 FROM public.activity_log l, t.first m,
                    LATERAL (VALUES (l.detail -> 'old'), (l.detail -> 'new')) AS x (j)
                   WHERE l.id > m.id AND l.action LIKE 'dictionary.%'
                     AND x.j ?| ARRAY['entries', 'created_at', 'created_by', 'updated_at', 'updated_by']),
                  'old and new never hold entries or created/updated columns');
    PERFORM t.chk(NOT EXISTS (SELECT 1 FROM public.activity_log l, t.first m WHERE l.id > m.id AND l.action LIKE 'dictionary.%'
                     AND (l.detail::text LIKE '%4815162342%' OR l.detail::text LIKE '%very private note%' OR l.detail::text LIKE '%@test.example%')),
                  'no entered values or emails');
    -- only the fields that changed: an in-place change has the same keys in old and new, each with another value
    SELECT jsonb_agg(jsonb_build_object('action', l.action, 'old', l.detail -> 'old', 'new', l.detail -> 'new')) INTO d
      FROM public.activity_log l, t.first m
     WHERE l.id > m.id AND l.action LIKE 'dictionary.%' AND l.detail ? 'old' AND l.detail ? 'new'
       AND ((SELECT COALESCE(array_agg(k ORDER BY k), '{}') FROM jsonb_object_keys(l.detail -> 'old') k)
            IS DISTINCT FROM (SELECT COALESCE(array_agg(k ORDER BY k), '{}') FROM jsonb_object_keys(l.detail -> 'new') k)
            OR EXISTS (SELECT 1 FROM jsonb_each(l.detail -> 'old') o WHERE l.detail -> 'new' -> o.key = o.value));
    PERFORM t.chk(d IS NULL, 'unchanged or one-sided fields in old/new: ' || COALESCE(d::text, ''));
    PERFORM t.chk(NOT EXISTS (SELECT 1 FROM public.activity_log l, t.first m WHERE l.id > m.id AND l.action = 'dictionary.college.category_changed'
                     AND (l.detail -> 'old' ? 'aishe_code' OR l.detail -> 'old' ? 'address')), 'college profile: unchanged fields left out');
END $$;

SELECT t.done() \g (format=unaligned tuples_only=on)
ROLLBACK;
