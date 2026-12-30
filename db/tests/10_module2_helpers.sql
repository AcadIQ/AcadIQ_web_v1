-- =============================================================================
-- Helpers for the Module 2 tests (11..15), written from docs/module2-contract.md.
-- Checks do not stop at the first failure: each prints a WARNING and t.done()
-- fails the file at the end. Included with \ir.
-- =============================================================================
\ir 00_helpers.sql
SET client_min_messages = warning;
SET check_function_bodies = off;

CREATE OR REPLACE FUNCTION t.chk(p_pass boolean, p_label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF p_pass IS NOT TRUE THEN
        RAISE WARNING 'FAILED: %', p_label;
        PERFORM set_config('t.failures', (COALESCE(nullif(current_setting('t.failures', true), ''), '0')::int + 1)::text, false);
    END IF;
END $$;

CREATE OR REPLACE FUNCTION t.done() RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF COALESCE(nullif(current_setting('t.failures', true), ''), '0') <> '0' THEN
        RAISE EXCEPTION '% check(s) FAILED, see the warnings above', current_setting('t.failures');
    END IF;
END $$;

-- p_sql must fail with this SQLSTATE and DETAIL (NULL = any). Whatever it did is undone.
CREATE OR REPLACE FUNCTION t.err(p_sql text, p_state text, p_detail text, p_label text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
    v_state text; v_detail text; v_message text;
BEGIN
    BEGIN
        EXECUTE p_sql;
        RAISE EXCEPTION 'undo' USING ERRCODE = 'P0998';
    EXCEPTION WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_detail = PG_EXCEPTION_DETAIL, v_message = MESSAGE_TEXT;
    END;
    PERFORM t.chk(v_state <> 'P0998' AND (p_state IS NULL OR v_state = p_state) AND (p_detail IS NULL OR v_detail = p_detail),
        format('%s: wanted %s %s, got %s %s (%s) from: %s', p_label, COALESCE(p_state, 'any error'), COALESCE(p_detail, ''),
               CASE WHEN v_state = 'P0998' THEN 'success' ELSE v_state END, v_detail,
               CASE WHEN v_state = 'P0998' THEN '' ELSE v_message END, p_sql));
END $$;

-- p_sql must succeed and write at least one dictionary.* row naming the acting admin.
CREATE OR REPLACE FUNCTION t.logged(p_sql text, p_label text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
    v_before bigint; v_after bigint;
BEGIN
    SELECT count(*) INTO v_before FROM public.activity_log WHERE action LIKE 'dictionary.%' AND actor_id = app.current_user_id();
    EXECUTE p_sql;
    SELECT count(*) INTO v_after FROM public.activity_log WHERE action LIKE 'dictionary.%' AND actor_id = app.current_user_id();
    PERFORM t.chk(v_after > v_before, 'activity_log row for ' || p_label);
END $$;

-- Lookups that work whatever role is acting.
CREATE OR REPLACE FUNCTION t.aid(p_code text) RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT id FROM public.attributes WHERE code = p_code $$;
CREATE OR REPLACE FUNCTION t.did(p_code text) RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT id FROM public.derived_values WHERE code = p_code $$;
CREATE OR REPLACE FUNCTION t.fmlid(p_code text) RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT id FROM public.formulas WHERE code = p_code ORDER BY created_at LIMIT 1 $$;
CREATE OR REPLACE FUNCTION t.unit(p_code text) RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT id FROM public.units WHERE code = p_code $$;
CREATE OR REPLACE FUNCTION t.grp(p_name text) RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT id FROM public.attribute_groups WHERE name = p_name $$;
CREATE OR REPLACE FUNCTION t.fid(p_code text) RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT id FROM public.formats WHERE code = p_code $$;
CREATE OR REPLACE FUNCTION t.ver(p_format text, p_revision int DEFAULT 1) RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT v.id FROM public.format_versions v JOIN public.formats f ON f.id = v.format_id
     WHERE f.code = p_format AND v.revision = p_revision AND v.college_category = 'university' $$;
CREATE OR REPLACE FUNCTION t.nid(p_version uuid, p_code text) RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT id FROM public.framework_nodes WHERE format_version_id = p_version AND code = p_code $$;
CREATE OR REPLACE FUNCTION t.itm(p_code text, p_framework text DEFAULT 'DICTIONARY') RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT id FROM public.data_items WHERE framework = p_framework AND code = p_code $$;

-- JSON arguments with exactly the keys of contract 4.1. p_over replaces or adds keys.
CREATE OR REPLACE FUNCTION t.adef(p_name text, p_unit text DEFAULT 'count', p_over jsonb DEFAULT '{}') RETURNS jsonb LANGUAGE sql AS $$
    SELECT jsonb_build_object('name', p_name, 'definition', 'Definition of ' || p_name, 'group_id', t.grp('Faculty'),
        'unit_id', t.unit(p_unit), 'value_type', 'count', 'min_value', NULL, 'max_value', NULL, 'time_rule', 'current',
        'source', 'college', 'evidence_required', false, 'not_confirmed_reason', NULL, 'change_note', '') || p_over $$;
CREATE OR REPLACE FUNCTION t.ddef(p_name text, p_unit text DEFAULT 'percent') RETURNS jsonb LANGUAGE sql AS $$
    SELECT jsonb_build_object('name', p_name, 'formula_text', 'a / b', 'unit_id', t.unit(p_unit), 'time_rule', 'current',
        'not_confirmed_reason', NULL, 'change_note', '') $$;
CREATE OR REPLACE FUNCTION t.inp(p_symbol text, p_attr uuid, p_derived uuid DEFAULT NULL) RETURNS jsonb LANGUAGE sql AS $$
    SELECT jsonb_build_object('symbol', p_symbol, 'attribute_id', p_attr, 'input_derived_id', p_derived, 'time_rule', 'current') $$;
CREATE OR REPLACE FUNCTION t.node(p_parent uuid, p_level int, p_code text, p_over jsonb DEFAULT '{}') RETURNS jsonb LANGUAGE sql AS $$
    SELECT jsonb_build_object('parent_id', p_parent, 'level', p_level, 'code', p_code, 'title', 'Node ' || p_code,
        'marks', CASE WHEN p_level < 3 THEN 100 END, 'weight', CASE WHEN p_level = 1 THEN 0.30 END,
        'metric_type', CASE WHEN p_level = 3 THEN 'quantitative' END, 'sort_order', 1, 'not_confirmed_reason', NULL) || p_over $$;
CREATE OR REPLACE FUNCTION t.map(p_attr uuid, p_derived uuid, p_node uuid, p_code text) RETURNS jsonb LANGUAGE sql AS $$
    SELECT jsonb_build_object('attribute_id', p_attr, 'derived_value_id', p_derived, 'node_id', p_node, 'code', p_code, 'note', '') $$;
CREATE OR REPLACE FUNCTION t.fdef(p_name text, p_node uuid DEFAULT NULL) RETURNS jsonb LANGUAGE sql AS $$
    SELECT jsonb_build_object('node_id', p_node, 'name', p_name, 'result_label', 'Score', 'description', '',
        'formula_text', 'x * 2', 'not_confirmed_reason', NULL, 'change_note', '') $$;
CREATE OR REPLACE FUNCTION t.par(p_symbol text, p_attr uuid, p_derived uuid DEFAULT NULL, p_node uuid DEFAULT NULL) RETURNS jsonb LANGUAGE sql AS $$
    SELECT jsonb_build_object('symbol', p_symbol, 'attribute_id', p_attr, 'derived_value_id', p_derived, 'score_node_id', p_node, 'time_rule', 'current') $$;

CREATE OR REPLACE FUNCTION t.mk_attr(p_code text, p_unit text DEFAULT 'count') RETURNS uuid LANGUAGE sql AS $$
    SELECT app.dict_create_attribute(p_code, t.adef('Attribute ' || p_code, p_unit)) $$;
CREATE OR REPLACE FUNCTION t.assign_code(p_code text, p_owner text, p_deputy text, p_from int, p_to int) RETURNS int LANGUAGE sql AS $$
    SELECT app.assign_item_owners(ARRAY[t.itm(p_code)], t.u(p_owner), t.u(p_deputy), app.today() + p_from, app.today() + p_to) $$;

-- A small dictionary, made as admin a: attributes X1..X4, a tree in TEST_A/university
-- (P1 > S1 > M1, M2; P2), mappings, derived DER_ONE (on X1), formula FORM_ONE (on X1), published.
CREATE OR REPLACE FUNCTION t.make_dictionary() RETURNS void LANGUAGE plpgsql AS $$
DECLARE v uuid; p uuid; s uuid; m1 uuid; m2 uuid;
BEGIN
    PERFORM set_config('app.user_id', t.u('a')::text, true);
    PERFORM app.dict_save_college_profile('Test College', 'C-1', 'Somewhere', 'university');
    PERFORM t.mk_attr('ATTR_X1'), t.mk_attr('ATTR_X2'), t.mk_attr('ATTR_X3'), t.mk_attr('ATTR_X4');
    PERFORM app.dict_save_format(NULL, 'TEST_A', 'Test format', true);
    v := app.dict_create_format_version(t.fid('TEST_A'), '2025', 'university', NULL);
    p := app.dict_save_node(v, NULL, t.node(NULL, 1, 'P1'));
    PERFORM app.dict_save_node(v, NULL, t.node(NULL, 1, 'P2'));
    s := app.dict_save_node(v, NULL, t.node(p, 2, 'S1'));
    m1 := app.dict_save_node(v, NULL, t.node(s, 3, 'M1'));
    m2 := app.dict_save_node(v, NULL, t.node(s, 3, 'M2'));
    PERFORM app.dict_save_derived(NULL, 'DER_ONE', NULL, t.ddef('Derived one'), jsonb_build_array(t.inp('a', t.aid('ATTR_X1'))));
    PERFORM app.dict_save_mappings(v, jsonb_build_array(
        t.map(t.aid('ATTR_X1'), NULL, m1, '1.1.1'),
        t.map(t.aid('ATTR_X2'), NULL, m2, '1.1.2'),
        t.map(NULL, t.did('DER_ONE'), s, 'D.1')));
    PERFORM app.dict_save_formula(v, NULL, 'FORM_ONE', NULL, t.fdef('Formula one', s),
        jsonb_build_array(t.par('x', t.aid('ATTR_X1'))));
    PERFORM app.dict_publish_format_version(v, true);
END $$;
