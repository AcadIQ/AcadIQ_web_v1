-- =============================================================================
-- Module 2: shape (contract 2), grants (3.2), who reads (3.1). Rolled back.
-- =============================================================================
\ir 10_module2_helpers.sql

BEGIN;
SELECT t.make_people() \g (format=unaligned tuples_only=on)

CREATE TABLE t.tables (name text);
INSERT INTO t.tables SELECT unnest(string_to_array('college_profile,units,attribute_groups,attributes,attribute_versions,derived_values,derived_value_versions,derived_value_inputs,formats,format_versions,framework_nodes,format_mappings,formulas,formula_versions,formula_parameters', ','));
GRANT SELECT ON t.tables TO PUBLIC;

-- 1. Columns: name, type, null or not
DO $$
DECLARE r record;
BEGIN
    FOR r IN
        SELECT s.tab, split_part(c, ':', 1) AS col, split_part(c, ':', 2) AS typ, split_part(c, ':', 3) = 'N' AS nullable
          FROM (VALUES
            ('college_profile', 'id:boolean:,name:text:,aishe_code:text:N,address:text:N,category:text:N,updated_at:timestamptz:,updated_by:uuid:N'),
            ('units', 'id:uuid:,code:text:,derived_only:boolean:,active:boolean:'),
            ('attribute_groups', 'id:uuid:,name:text:,sort_order:int4:,active:boolean:'),
            ('attributes', 'id:uuid:,code:text:,active:boolean:,updated_at:timestamptz:'),
            ('attribute_versions', 'id:uuid:,attribute_id:uuid:,version_no:int4:,name:text:,definition:text:,group_id:uuid:,unit_id:uuid:,value_type:text:,min_value:numeric:N,max_value:numeric:N,time_rule:text:,source:text:,evidence_required:boolean:,not_confirmed_reason:text:N,change_note:text:'),
            ('derived_values', 'id:uuid:,code:text:,active:boolean:,updated_at:timestamptz:'),
            ('derived_value_versions', 'id:uuid:,derived_value_id:uuid:,version_no:int4:,name:text:,formula_text:text:,unit_id:uuid:,time_rule:text:,not_confirmed_reason:text:N,change_note:text:'),
            ('derived_value_inputs', 'id:uuid:,version_id:uuid:,symbol:text:,attribute_id:uuid:N,input_derived_id:uuid:N,time_rule:text:,sort_order:int4:'),
            ('formats', 'id:uuid:,code:text:,name:text:,active:boolean:'),
            ('format_versions', 'id:uuid:,format_id:uuid:,edition:text:,college_category:text:,revision:int4:,status:text:,is_current:boolean:,copied_from:uuid:N,published_at:timestamptz:N'),
            ('framework_nodes', 'id:uuid:,format_version_id:uuid:,parent_id:uuid:N,level:int2:,code:text:,title:text:,marks:numeric:N,weight:numeric:N,metric_type:text:N,sort_order:int4:,not_confirmed_reason:text:N'),
            ('format_mappings', 'id:uuid:,format_version_id:uuid:,attribute_id:uuid:N,derived_value_id:uuid:N,node_id:uuid:N,code:text:,note:text:'),
            ('formulas', 'id:uuid:,format_version_id:uuid:,code:text:,node_id:uuid:N,active:boolean:,updated_at:timestamptz:'),
            ('formula_versions', 'id:uuid:,formula_id:uuid:,version_no:int4:,name:text:,result_label:text:,description:text:,formula_text:text:,not_confirmed_reason:text:N,change_note:text:'),
            ('formula_parameters', 'id:uuid:,formula_version_id:uuid:,symbol:text:,attribute_id:uuid:N,derived_value_id:uuid:N,score_node_id:uuid:N,time_rule:text:,sort_order:int4:'),
            ('data_items', 'attribute_id:uuid:N,entries_frozen:boolean:')
          ) AS s (tab, cols)
         CROSS JOIN LATERAL unnest(string_to_array(s.cols || CASE WHEN s.tab = 'data_items' THEN '' ELSE ',created_at:timestamptz:' END, ',')) AS c
    LOOP
        PERFORM t.chk(EXISTS (SELECT 1 FROM information_schema.columns x WHERE x.table_schema = 'public' AND x.table_name = r.tab
                               AND x.column_name = r.col AND x.udt_name = CASE r.typ WHEN 'boolean' THEN 'bool' ELSE r.typ END
                               AND (x.is_nullable = 'YES') = r.nullable),
                      format('column %s.%s %s nullable=%s', r.tab, r.col, r.typ, r.nullable));
    END LOOP;
END $$;

-- Seeded lists
DO $$
BEGIN
    PERFORM t.chk((SELECT count(*) = 11 FROM public.units WHERE NOT derived_only AND active
                    AND code = ANY (string_to_array('count,rupees,years,hours,kWh,litres,kg,tCO2e,yes/no,text,date', ','))), 'plain units seeded');
    PERFORM t.chk((SELECT count(*) = 3 FROM public.units WHERE derived_only AND code IN ('percent', 'ratio', 'rupees per student')), 'derived-only units seeded');
    PERFORM t.chk((SELECT count(*) = 7 FROM public.attribute_groups WHERE name IN ('Students', 'Faculty', 'Finance', 'Curriculum', 'Outcomes', 'Research', 'Institution')), 'groups seeded');
END $$;

-- 2. Privileges, RLS, search_path
DO $$
DECLARE r record; v_role text; v text;
BEGIN
    FOR r IN SELECT name FROM t.tables LOOP
        PERFORM t.chk((SELECT relrowsecurity FROM pg_class WHERE oid = to_regclass('public.' || r.name)), 'RLS on ' || r.name);
        FOREACH v_role IN ARRAY ARRAY['ssdf_app', 'anon', 'authenticated', 'service_role'] LOOP
            PERFORM t.chk(NOT has_any_column_privilege(v_role, 'public.' || r.name, 'INSERT,UPDATE')
                      AND NOT has_table_privilege(v_role, 'public.' || r.name, 'DELETE,TRUNCATE'), v_role || ' cannot write ' || r.name);
        END LOOP;
        FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
            PERFORM t.chk(NOT has_any_column_privilege(v_role, 'public.' || r.name, 'SELECT'), v_role || ' cannot read ' || r.name);
        END LOOP;
    END LOOP;
    PERFORM t.chk(NOT has_table_privilege('ssdf_app', 'public.data_items', 'INSERT,UPDATE,DELETE'), 'backend still cannot write data_items');

    SELECT string_agg(p.oid::regprocedure::text, ', ') INTO v FROM pg_proc p
     WHERE p.pronamespace = 'app'::regnamespace
       AND (NOT EXISTS (SELECT 1 FROM unnest(p.proconfig) c WHERE c LIKE 'search_path=%')
            OR has_function_privilege('anon', p.oid, 'EXECUTE') OR has_function_privilege('authenticated', p.oid, 'EXECUTE'));
    PERFORM t.chk(v IS NULL, 'open or unpinned functions: ' || COALESCE(v, ''));

    FOR r IN SELECT x FROM unnest(string_to_array('dict_save_college_profile,dict_save_unit,dict_save_group,dict_create_attribute,dict_add_attribute_version,dict_rename_attribute_code,dict_set_attribute_active,dict_save_derived,dict_set_derived_active,dict_save_format,dict_create_format_version,dict_save_node,dict_delete_draft_node,dict_save_mappings,dict_publish_format_version,dict_retire_format_version,dict_save_formula,dict_set_formula_active,dict_map_item,dict_can_read_attribute,dict_used_in', ',')) x LOOP
        PERFORM t.chk((SELECT count(*) = 1 AND bool_and(has_function_privilege('ssdf_app', p.oid, 'EXECUTE')
                                     AND (p.prosecdef OR r.x IN ('dict_can_read_attribute', 'dict_used_in')))
                         FROM pg_proc p WHERE p.pronamespace = 'app'::regnamespace AND p.proname = r.x),
                      'function app.' || r.x || ': exists once, callable by the backend, SECURITY DEFINER');
    END LOOP;
END $$;

-- 3. Who reads
SELECT t.make_dictionary() \g (format=unaligned tuples_only=on)
DO $$
BEGIN
    PERFORM t.act(t.u('a'));
    PERFORM t.assign_code('ATTR_X1', 'c', '2', 0, NULL);      -- c current; 2 will be disabled
    PERFORM t.assign_code('ATTR_X2', 'd', '3', 5, NULL);      -- d from a later date; 3 has a one-time password
    PERFORM t.assign_code('ATTR_X3', 'e', NULL, -10, -1);     -- ended yesterday
    PERFORM t.assign_code('ATTR_X4', '1', NULL, 0, NULL);
    PERFORM app.end_item_ownership(t.itm('ATTR_X4'));         -- revoked
    RESET ROLE;
    UPDATE public.users SET active = false WHERE id = t.u('2');
END $$;

-- What one person sees: number of rows per table, as ssdf_app.
CREATE FUNCTION t.sees(p_user uuid) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE r record; n bigint; v jsonb := '{}';
BEGIN
    PERFORM set_config('app.user_id', COALESCE(p_user::text, ''), true);
    FOR r IN SELECT name FROM t.tables LOOP
        BEGIN
            EXECUTE format('SELECT count(*) FROM public.%I', r.name) INTO n;
        EXCEPTION WHEN insufficient_privilege THEN n := 0;
        END;
        v := v || jsonb_build_object(r.name, n);
    END LOOP;
    RETURN v;
END $$;

DO $$
DECLARE
    v_all jsonb; v jsonb; r record; who text;
BEGIN
    RESET ROLE;
    SELECT jsonb_object_agg(x.name, (xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM public.%I', x.name), false, true, '')))[1]::text::bigint)
      INTO v_all FROM t.tables x;

    PERFORM set_config('role', 'ssdf_app', true);
    FOREACH who IN ARRAY ARRAY['a', 'b'] LOOP
        v := t.sees(t.u(who));
        PERFORM t.chk(v = v_all, format('admin %s reads everything: %s wanted %s', who, v, v_all));
    END LOOP;

    -- owner c (current), owner d (upcoming): one attribute each, its mapping, its node and the ancestors
    FOR r IN SELECT * FROM (VALUES ('c', 'ATTR_X1', '1.1.1', 'M1,P1,S1'), ('d', 'ATTR_X2', '1.1.2', 'M2,P1,S1')) AS o (who, attr, code, nodes) LOOP
        v := t.sees(t.u(r.who));
        PERFORM t.chk((SELECT string_agg(code, ',') = r.attr FROM public.attributes), format('owner %s reads only %s', r.who, r.attr));
        PERFORM t.chk((SELECT count(*) = 1 AND bool_and(attribute_id = t.aid(r.attr)) FROM public.attribute_versions), format('owner %s: versions of %s only', r.who, r.attr));
        PERFORM t.chk((SELECT string_agg(code, ',') = r.code FROM public.format_mappings), format('owner %s: only the mapping of %s', r.who, r.attr));
        PERFORM t.chk((SELECT string_agg(code, ',' ORDER BY code) = r.nodes FROM public.framework_nodes), format('owner %s: nodes are exactly %s', r.who, r.nodes));
        PERFORM t.chk((v ->> 'derived_values')::int + (v ->> 'derived_value_versions')::int + (v ->> 'derived_value_inputs')::int
                    + (v ->> 'formulas')::int + (v ->> 'formula_versions')::int + (v ->> 'formula_parameters')::int = 0,
                      format('owner %s: no derived values or formulas: %s', r.who, v));
        PERFORM t.chk(v -> 'units' = v_all -> 'units' AND v -> 'attribute_groups' = v_all -> 'attribute_groups' AND v -> 'formats' = v_all -> 'formats'
                  AND v -> 'format_versions' = v_all -> 'format_versions' AND v -> 'college_profile' = v_all -> 'college_profile',
                      format('owner %s reads the lists, formats and college profile: %s', r.who, v));
        PERFORM t.chk(app.dict_can_read_attribute(t.aid(r.attr)) AND NOT app.dict_can_read_attribute(t.aid('ATTR_X3')), format('can_read for %s', r.who));
    END LOOP;

    -- expired (e) and revoked (1): the lists, but no attribute
    FOREACH who IN ARRAY ARRAY['e', '1'] LOOP
        v := t.sees(t.u(who));
        PERFORM t.chk((v ->> 'attributes')::int + (v ->> 'attribute_versions')::int + (v ->> 'format_mappings')::int + (v ->> 'framework_nodes')::int = 0,
                      format('user %s (expired / revoked) reads no attribute: %s', who, v));
        PERFORM t.chk(NOT app.dict_can_read_attribute(t.aid(CASE who WHEN 'e' THEN 'ATTR_X3' ELSE 'ATTR_X4' END)), 'can_read after the end for ' || who);
    END LOOP;

    -- disabled (2, f), one-time password (3), nobody, unknown: nothing at all
    FOR r IN SELECT * FROM (VALUES ('disabled owner', t.u('2')), ('disabled user', t.u('f')), ('one-time password', t.u('3')),
                                   ('nobody', NULL::uuid), ('unknown id', gen_random_uuid())) AS o (label, id) LOOP
        v := t.sees(r.id);
        PERFORM t.chk(NOT EXISTS (SELECT 1 FROM jsonb_each_text(v) e WHERE e.value <> '0'), format('%s reads nothing: %s', r.label, v));
        PERFORM t.chk(NOT app.dict_can_read_attribute(t.aid('ATTR_X1')) AND NOT app.dict_can_read_attribute(t.aid('ATTR_X2')), 'can_read: ' || r.label);
    END LOOP;
END $$;

-- 8a: non-admins never see draft versions, their nodes or mappings
RESET ROLE;
DO $$
DECLARE d uuid; n uuid; who text; before text; after text;
BEGIN
    PERFORM t.act(t.u('c'));
    SELECT COALESCE(string_agg(to_jsonb(u)::text, ' ' ORDER BY u.kind, u.id), '') INTO before FROM app.dict_used_in(t.aid('ATTR_X1')) u;
    PERFORM t.act(t.u('a'));
    PERFORM app.dict_save_format(NULL, 'TEST_D', 'Draft only format', true);
    d := app.dict_create_format_version(t.fid('TEST_D'), '2031', 'university', NULL);
    n := app.dict_save_node(d, NULL, t.node(NULL, 1, 'DR1'));
    PERFORM app.dict_save_mappings(d, jsonb_build_array(t.map(t.aid('ATTR_X1'), NULL, n, 'DRAFT.1'), t.map(t.aid('ATTR_X2'), NULL, n, 'DRAFT.2')));
    PERFORM t.chk((SELECT count(*) = 1 FROM public.format_versions WHERE id = d) AND (SELECT count(*) = 1 FROM public.framework_nodes WHERE id = n)
              AND (SELECT count(*) = 2 FROM public.format_mappings WHERE format_version_id = d), 'an admin sees the draft');
    FOREACH who IN ARRAY ARRAY['c', 'd', 'e'] LOOP
        PERFORM t.act(t.u(who));
        PERFORM t.chk(NOT EXISTS (SELECT 1 FROM public.format_versions WHERE status = 'draft' OR id = d), who || ' sees no draft version');
        PERFORM t.chk(NOT EXISTS (SELECT 1 FROM public.framework_nodes WHERE format_version_id = d), who || ' sees no draft node');
        PERFORM t.chk(NOT EXISTS (SELECT 1 FROM public.format_mappings WHERE format_version_id = d), who || ' sees no draft mapping');
    END LOOP;
    PERFORM t.act(t.u('c'));
    SELECT COALESCE(string_agg(to_jsonb(u)::text, ' ' ORDER BY u.kind, u.id), '') INTO after FROM app.dict_used_in(t.aid('ATTR_X1')) u;
    PERFORM t.chk(before = after, format('used_in shows an owner nothing of a draft: %s -> %s', before, after));
END $$;

-- dict_used_in: names and format labels, scoped
RESET ROLE;
CREATE FUNCTION t.used(p_attr text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
    RETURN (SELECT COALESCE(string_agg(to_jsonb(u)::text, ' '), '') FROM app.dict_used_in(t.aid(p_attr)) u);
EXCEPTION WHEN SQLSTATE 'P0404' OR SQLSTATE 'P0403' THEN RETURN '';
END $$;
DO $$
DECLARE who text; v text;
BEGIN
    FOREACH who IN ARRAY ARRAY['a', 'c'] LOOP
        PERFORM t.act(t.u(who));
        v := t.used('ATTR_X1');
        PERFORM t.chk(position(t.did('DER_ONE')::text IN v) > 0 AND position(t.fmlid('FORM_ONE')::text IN v) > 0
                  AND position('Derived one' IN v) > 0 AND position('Formula one' IN v) > 0, format('used_in as %s: %s', who, v));
    END LOOP;
    FOREACH who IN ARRAY ARRAY['e', '1', 'f', '2', '3'] LOOP
        PERFORM t.act(t.u(who));
        PERFORM t.chk(t.used('ATTR_X1') = '', 'used_in is scoped for ' || who);
    END LOOP;
    PERFORM t.act(t.u('d'));
    PERFORM t.chk(t.used('ATTR_X1') = '', 'used_in of another owner''s attribute');
    PERFORM t.act(NULL);
    PERFORM t.chk(t.used('ATTR_X1') = '', 'used_in for nobody');
END $$;

-- 4. Direct writes are refused, also for an admin
DO $$
DECLARE r record;
BEGIN
    PERFORM t.act(t.u('a'));
    FOR r IN SELECT name FROM t.tables LOOP
        PERFORM t.err(format('DELETE FROM public.%I', r.name), '42501', NULL, 'admin deletes directly from ' || r.name);
        PERFORM t.err(format('UPDATE public.%I SET created_at = now()', r.name), '42501', NULL, 'admin updates directly ' || r.name);
        PERFORM t.err(format('INSERT INTO public.%I DEFAULT VALUES', r.name), '42501', NULL, 'admin inserts directly into ' || r.name);
    END LOOP;
END $$;

SELECT t.done() \g (format=unaligned tuples_only=on)
ROLLBACK;
