-- =============================================================================
-- Module 2: every rule of contract 3.3 with its error code, and activity_log (3.4).
-- data_items rules are in 13. Rolled back.
-- =============================================================================
\ir 10_module2_helpers.sql

BEGIN;
SELECT t.make_people() \g (format=unaligned tuples_only=on)
SELECT t.make_dictionary() \g (format=unaligned tuples_only=on)

-- 1. Admin only: every function refuses everyone else
DO $$
DECLARE who text; q text;
BEGIN
    PERFORM t.act(t.u('a'));
    PERFORM t.assign_code('ATTR_X1', 'c', NULL, 0, NULL);
    FOREACH who IN ARRAY ARRAY['c', 'f', '3', NULL] LOOP
        PERFORM t.act(t.u(who));
        FOREACH q IN ARRAY ARRAY[
            $q$app.dict_save_college_profile('Other', NULL, NULL, 'other')$q$,
            $q$app.dict_save_unit(NULL, 'widgets', false, true)$q$,
            $q$app.dict_save_group(NULL, 'New group', 1, true)$q$,
            $q$app.dict_create_attribute('NEW_ATTR', t.adef('New'))$q$,
            $q$app.dict_add_attribute_version(t.aid('ATTR_X1'), 1, t.adef('New'))$q$,
            $q$app.dict_rename_attribute_code(t.aid('ATTR_X1'), 'RENAMED')$q$,
            $q$app.dict_set_attribute_active(t.aid('ATTR_X1'), false)$q$,
            $q$app.dict_save_derived(NULL, 'NEW_DER', NULL, t.ddef('New'), '[]')$q$,
            $q$app.dict_set_derived_active(t.did('DER_ONE'), false)$q$,
            $q$app.dict_save_format(NULL, 'NEW_F', 'New', true)$q$,
            $q$app.dict_create_format_version(t.fid('TEST_A'), '2026', 'university', NULL)$q$,
            $q$app.dict_save_node(t.ver('TEST_A'), NULL, t.node(NULL, 1, 'P9'))$q$,
            $q$app.dict_delete_draft_node(t.nid(t.ver('TEST_A'), 'P2'))$q$,
            $q$app.dict_save_mappings(t.ver('TEST_A'), '[]')$q$,
            $q$app.dict_publish_format_version(t.ver('TEST_A'), true)$q$,
            $q$app.dict_retire_format_version(t.ver('TEST_A'))$q$,
            $q$app.dict_save_formula(t.ver('TEST_A'), NULL, 'NEW_FORM', NULL, t.fdef('New'), '[]')$q$,
            $q$app.dict_set_formula_active(t.fmlid('FORM_ONE'), false)$q$,
            $q$app.dict_map_item(t.itm('RP-PU', 'NIRF'), t.aid('ATTR_X1'))$q$
        ] LOOP
            PERFORM t.err('SELECT ' || q, 'P0403', 'forbidden', 'as ' || COALESCE(who, 'nobody'));
        END LOOP;
    END LOOP;
END $$;

-- 2. Codes, units, versions of attributes
DO $$
DECLARE bad text; v uuid; n int;
BEGIN
    PERFORM t.act(t.u('a'));
    FOREACH bad IN ARRAY ARRAY['AB', 'abc_def', 'HAS-DASH', 'HAS SPACE', repeat('A', 33), ''] LOOP
        PERFORM t.err(format('SELECT t.mk_attr(%L)', bad), 'P0400', 'invalid_code', 'attribute code ' || bad);
        PERFORM t.err(format('SELECT app.dict_save_derived(NULL, %L, NULL, t.ddef(''x''), ''[]'')', bad), 'P0400', 'invalid_code', 'derived code ' || bad);
        PERFORM t.err(format('SELECT app.dict_save_formula(t.ver(''TEST_A''), NULL, %L, NULL, t.fdef(''x''), ''[]'')', bad), 'P0400', 'invalid_code', 'formula code ' || bad);
    END LOOP;
    PERFORM t.mk_attr('ABC'), t.mk_attr(repeat('B', 32)), t.mk_attr('A_1');

    PERFORM t.err('SELECT t.mk_attr(''ATTR_X1'')', 'P0409', 'duplicate_code', 'attribute code twice');
    PERFORM t.err('SELECT app.dict_save_derived(NULL, ''DER_ONE'', NULL, t.ddef(''x''), ''[]'')', 'P0409', 'duplicate_code', 'derived code twice');
    PERFORM t.err('SELECT app.dict_save_formula(t.ver(''TEST_A''), NULL, ''FORM_ONE'', NULL, t.fdef(''x''), ''[]'')', 'P0409', 'duplicate_code', 'formula code twice in a version');
    PERFORM t.err('SELECT app.dict_save_format(NULL, ''TEST_A'', ''Again'', true)', 'P0409', 'duplicate_code', 'format code twice');
    PERFORM t.err('SELECT app.dict_save_unit(NULL, ''count'', false, true)', 'P0409', 'duplicate_code', 'unit code twice');
    PERFORM t.err('SELECT app.dict_rename_attribute_code(t.aid(''ATTR_X2''), ''ATTR_X1'')', 'P0409', 'duplicate_code', 'rename onto a used code');
    PERFORM t.err('SELECT app.dict_rename_attribute_code(t.aid(''ATTR_X2''), ''bad'')', 'P0400', 'invalid_code', 'rename to a bad code');

    FOREACH bad IN ARRAY ARRAY['percent', 'ratio', 'rupees per student'] LOOP
        PERFORM t.err(format('SELECT t.mk_attr(''ATTR_PCT'', %L)', bad), 'P0400', 'unit_not_allowed', 'attribute in ' || bad);
        PERFORM t.err(format('SELECT app.dict_add_attribute_version(t.aid(''ATTR_X2''), 1, t.adef(''x'', %L))', bad), 'P0400', 'unit_not_allowed', 'new version in ' || bad);
    END LOOP;
    v := app.dict_save_unit(NULL, 'widgets', false, false);
    PERFORM t.err('SELECT t.mk_attr(''ATTR_OFF'', ''widgets'')', 'P0400', 'unit_not_allowed', 'attribute in a switched-off unit');

    PERFORM t.err('SELECT app.dict_create_attribute(''NEW_ONE'', t.adef(''x'', ''count'', ''{"surprise": 1}''))', 'P0400', 'bad_request', 'unknown key in definition');
    FOREACH bad IN ARRAY ARRAY['{"time_rule": "weekly"}', '{"source": "guess"}', '{"value_type": "ratio"}', '{"min_value": 5, "max_value": 1}', '{"name": "x"}'] LOOP
        PERFORM t.err(format('SELECT app.dict_create_attribute(''NEW_ONE'', t.adef(''Name'', ''count'', %L))', bad), NULL, NULL, 'bad definition ' || bad);
    END LOOP;

    -- stale edit
    n := app.dict_add_attribute_version(t.aid('ATTR_X2'), 1, t.adef('Second'));
    PERFORM t.chk(n = 2, 'add_attribute_version returns the new number');
    PERFORM t.err('SELECT app.dict_add_attribute_version(t.aid(''ATTR_X2''), 1, t.adef(''Third''))', 'P0409', 'version_conflict', 'stale attribute edit');
    PERFORM t.err('SELECT app.dict_add_attribute_version(gen_random_uuid(), 1, t.adef(''Third''))', 'P0404', 'not_found', 'version of an unknown attribute');
    PERFORM t.err('SELECT app.dict_set_attribute_active(gen_random_uuid(), false)', 'P0404', 'not_found', 'deactivate an unknown attribute');

    PERFORM t.err(format('SELECT app.dict_save_unit(%L, ''renamed'', false, true)', t.unit('count')), NULL, NULL, 'code of a used unit');
    PERFORM t.err(format('SELECT app.dict_save_unit(%L, ''count'', true, true)', t.unit('count')), NULL, NULL, 'derived_only of a used unit');
END $$;

-- 2b. 8a: units
DO $$
DECLARE bad text; u uuid;
BEGIN
    PERFORM t.act(t.u('a'));
    u := app.dict_save_unit(NULL, 'spare', false, true);
    PERFORM t.err(format('SELECT app.dict_save_unit(%L, ''spare'', true, true)', u), 'P0409', 'code_locked', 'derived_only of an unused unit');
    PERFORM t.err(format('SELECT app.dict_save_unit(%L, ''percent'', false, true)', t.unit('percent')), 'P0400', 'unit_not_allowed', 'percent made a plain unit');
    FOREACH bad IN ARRAY ARRAY['%', 'percent', 'percentage', 'ratio', 'rupees per student', 'Percent', ' RATIO '] LOOP
        PERFORM t.err(format('SELECT app.dict_save_unit(%L, %L, false, true)', u, bad), 'P0400', 'unit_not_allowed', 'rename a plain unit to ' || bad);
        IF btrim(bad) NOT IN ('percent', 'ratio', 'rupees per student') THEN
            PERFORM t.err(format('SELECT app.dict_save_unit(NULL, %L, false, true)', bad), 'P0400', 'unit_not_allowed', 'new plain unit ' || bad);
        END IF;
    END LOOP;
    RESET ROLE;
    PERFORM t.err(format('UPDATE public.units SET derived_only = true WHERE id = %L', u), 'P0409', 'code_locked', 'derived_only, direct');
    PERFORM t.err('UPDATE public.units SET derived_only = false WHERE code = ''ratio''', NULL, NULL, 'ratio made plain, direct');
    FOREACH bad IN ARRAY ARRAY['%', 'percentage', 'Ratio'] LOOP
        PERFORM t.err(format('INSERT INTO public.units (code, derived_only) VALUES (%L, false)', bad), 'P0400', 'unit_not_allowed', 'plain unit, direct ' || bad);
    END LOOP;
END $$;

-- 3. Derived values and formulas: parameters, symbols, cycles, stale edits
DO $$
DECLARE d1 uuid; d2 uuid; f uuid; v uuid := t.ver('TEST_A');
BEGIN
    PERFORM t.act(t.u('a'));
    d1 := t.did('DER_ONE');
    d2 := app.dict_save_derived(NULL, 'DER_TWO', NULL, t.ddef('Two'), jsonb_build_array(t.inp('p', NULL, d1), t.inp('q', t.aid('ATTR_X2'))));
    PERFORM t.chk((SELECT string_agg(i.symbol, ',' ORDER BY i.sort_order) = 'p,q' FROM public.derived_value_inputs i
                     JOIN public.derived_value_versions x ON x.id = i.version_id WHERE x.derived_value_id = d2), 'input order stored as sort_order');

    PERFORM t.err(format('SELECT app.dict_save_derived(%L, NULL, 1, t.ddef(''x''), jsonb_build_array(t.inp(''a'', NULL, %L)))', d1, d2), 'P0400', 'circular_dependency', 'cycle through another derived value');
    PERFORM t.err(format('SELECT app.dict_save_derived(%L, NULL, 1, t.ddef(''x''), jsonb_build_array(t.inp(''a'', NULL, %L)))', d1, d1), 'P0400', 'circular_dependency', 'uses itself');
    PERFORM t.err(format('SELECT app.dict_save_derived(%L, NULL, 9, t.ddef(''x''), ''[]'')', d1), 'P0409', 'version_conflict', 'stale derived edit');
    PERFORM t.err(format('SELECT app.dict_save_derived(%L, ''DER_RENAMED'', 1, t.ddef(''x''), ''[]'')', d1), 'P0409', 'code_locked', 'change a derived code');
    PERFORM t.err('SELECT app.dict_save_derived(NULL, ''DER_BAD'', NULL, t.ddef(''x''), jsonb_build_array(t.inp(''a'', gen_random_uuid())))', 'P0400', 'unknown_parameter', 'unknown attribute input');
    PERFORM t.err('SELECT app.dict_save_derived(NULL, ''DER_BAD'', NULL, t.ddef(''x''), jsonb_build_array(t.inp(''a'', NULL, gen_random_uuid())))', 'P0400', 'unknown_parameter', 'unknown derived input');
    PERFORM t.err('SELECT app.dict_save_derived(NULL, ''DER_BAD'', NULL, t.ddef(''x''), jsonb_build_array(t.inp(''a'', t.aid(''ATTR_X1'')), t.inp(''a'', t.aid(''ATTR_X2''))))', 'P0400', 'duplicate_symbol', 'derived symbol twice');
    PERFORM t.err('SELECT app.dict_save_derived(NULL, ''DER_BAD'', NULL, t.ddef(''x''), jsonb_build_array(t.inp(''a'', t.aid(''ATTR_X1''), t.did(''DER_ONE''))))', 'P0400', NULL, 'input with two targets');
    PERFORM t.err('SELECT app.dict_save_derived(NULL, ''DER_BAD'', NULL, t.ddef(''x''), jsonb_build_array(t.inp(''a'', NULL)))', 'P0400', NULL, 'input with no target');
    PERFORM t.err('SELECT app.dict_save_derived(NULL, ''DER_BAD'', NULL, t.ddef(''x''), jsonb_build_array(t.inp(''1a'', t.aid(''ATTR_X1''))))', 'P0400', NULL, 'bad symbol');

    f := t.fmlid('FORM_ONE');
    PERFORM t.err(format('SELECT app.dict_save_formula(%L, NULL, ''FORM_BAD'', NULL, t.fdef(''x''), jsonb_build_array(t.par(''x'', gen_random_uuid())))', v), 'P0400', 'unknown_parameter', 'unknown formula parameter');
    PERFORM t.err(format('SELECT app.dict_save_formula(%L, NULL, ''FORM_BAD'', NULL, t.fdef(''x''), jsonb_build_array(t.par(''x'', t.aid(''ATTR_X1'')), t.par(''x'', t.aid(''ATTR_X2''))))', v), 'P0400', 'duplicate_symbol', 'formula symbol twice');
    PERFORM t.err(format('SELECT app.dict_save_formula(%L, NULL, ''FORM_BAD'', NULL, t.fdef(''x''), jsonb_build_array(t.par(''x'', t.aid(''ATTR_X1''), t.did(''DER_ONE''))))', v), 'P0400', NULL, 'parameter with two targets');
    PERFORM t.err(format('SELECT app.dict_save_formula(%L, %L, NULL, 7, t.fdef(''x''), ''[]'')', v, f), 'P0409', 'version_conflict', 'stale formula edit');
    PERFORM t.err(format('SELECT app.dict_save_formula(%L, %L, ''FORM_RENAMED'', 1, t.fdef(''x''), ''[]'')', v, f), 'P0409', 'code_locked', 'change a formula code');
    PERFORM t.err('SELECT app.dict_save_format(t.fid(''TEST_A''), ''TEST_RENAMED'', ''Test format'', true)', 'P0409', 'code_locked', 'change a format code');
    PERFORM t.err('SELECT app.dict_save_derived(NULL, ''DER_BAD'', NULL, t.ddef(''x''), ''[]'')', 'P0400', NULL, 'derived name of one character');
    PERFORM t.err(format('SELECT app.dict_save_derived(NULL, ''DER_BAD'', NULL, t.ddef(%L), ''[]'')', repeat('n', 201)), 'P0400', NULL, 'derived name too long');
    PERFORM t.err(format('SELECT app.dict_save_derived(NULL, ''DER_BAD'', NULL, t.ddef(''Name'') || jsonb_build_object(''change_note'', %L), ''[]'')', repeat('n', 501)), 'P0400', NULL, 'derived change note too long');
    PERFORM t.err(format('SELECT app.dict_save_formula(%L, NULL, ''FORM_BAD'', NULL, t.fdef(''x'') || jsonb_build_object(''change_note'', %L), ''[]'')', v, repeat('n', 501)), 'P0400', NULL, 'formula change note too long');
    PERFORM t.err(format('SELECT app.dict_create_attribute(''NEW_ONE'', t.adef(''Name'', ''count'', jsonb_build_object(''change_note'', %L)))', repeat('n', 501)), 'P0400', NULL, 'attribute change note too long');
    PERFORM t.err('SELECT app.dict_create_attribute(''NEW_ONE'', t.adef(''Name'', ''count'', ''{"unit_id": null}''))', 'P0400', 'bad_request', 'missing unit_id');
    PERFORM t.err('SELECT app.dict_create_attribute(''NEW_ONE'', t.adef(''Name'', ''count'', ''{"group_id": null}''))', 'P0400', 'bad_request', 'missing group_id');
    PERFORM t.err('SELECT app.dict_save_derived(NULL, ''DER_BAD'', NULL, t.ddef(''Name'') || ''{"unit_id": null}'', ''[]'')', 'P0400', 'bad_request', 'derived without unit_id');

    PERFORM app.dict_set_attribute_active(t.aid('ATTR_X3'), false);
    PERFORM t.err('SELECT app.dict_save_derived(NULL, ''DER_BAD'', NULL, t.ddef(''x''), jsonb_build_array(t.inp(''a'', t.aid(''ATTR_X3''))))', 'P0400', 'inactive_parameter', 'derived on a deactivated attribute');
    PERFORM t.err(format('SELECT app.dict_save_formula(%L, NULL, ''FORM_BAD'', NULL, t.fdef(''x''), jsonb_build_array(t.par(''x'', t.aid(''ATTR_X3''))))', v), 'P0400', 'inactive_parameter', 'formula on a deactivated attribute');
    PERFORM app.dict_set_derived_active(d2, false);
    PERFORM t.err(format('SELECT app.dict_save_formula(%L, NULL, ''FORM_BAD'', NULL, t.fdef(''x''), jsonb_build_array(t.par(''x'', NULL, %L)))', v, d2), 'P0400', 'inactive_parameter', 'formula on a deactivated derived value');

    -- a section score of the same version is a parameter; one of another version is not
    PERFORM app.dict_save_formula(v, NULL, 'FORM_SCORE', NULL, t.fdef('Overall'), jsonb_build_array(t.par('s', NULL, NULL, t.nid(v, 'P1')), t.par('d', NULL, d1)));
    PERFORM app.dict_save_format(NULL, 'TEST_B', 'Other format', true);
    PERFORM app.dict_create_format_version(t.fid('TEST_B'), '2025', 'university', NULL);
    PERFORM app.dict_save_node(t.ver('TEST_B'), NULL, t.node(NULL, 1, 'QQ'));
    PERFORM t.err(format('SELECT app.dict_save_formula(%L, NULL, ''FORM_BAD'', NULL, t.fdef(''x''), jsonb_build_array(t.par(''x'', NULL, NULL, %L)))', v, t.nid(t.ver('TEST_B'), 'QQ')), 'P0400', 'unknown_parameter', 'score node of another version');
    PERFORM t.err(format('SELECT app.dict_save_formula(%L, NULL, ''FORM_BAD'', NULL, t.fdef(''x'', %L), ''[]'')', v, t.nid(t.ver('TEST_B'), 'QQ')), 'P0404', 'not_found', 'formula node of another version');
END $$;

-- 4. Tree, mappings, publish, copy, current
DO $$
DECLARE v1 uuid := t.ver('TEST_A'); v2 uuid; b uuid := t.ver('TEST_B'); p uuid; s uuid; n int; nodes1 int; maps1 int;
BEGIN
    PERFORM t.act(t.u('a'));
    -- published is frozen
    PERFORM t.err(format('SELECT app.dict_save_node(%L, NULL, t.node(NULL, 1, ''P9''))', v1), 'P0409', 'format_version_locked', 'new node in a published version');
    PERFORM t.err(format('SELECT app.dict_save_node(%L, %L, t.node(NULL, 1, ''P2'', ''{"title": "Changed"}''))', v1, t.nid(v1, 'P2')), 'P0409', 'format_version_locked', 'edit a published node');
    PERFORM t.err(format('SELECT app.dict_delete_draft_node(%L)', t.nid(v1, 'P2')), 'P0409', NULL, 'delete a published node');
    PERFORM t.err(format('SELECT app.dict_save_mappings(%L, ''[]'')', v1), 'P0409', 'format_version_locked', 'replace published mappings');

    -- level rules, in the draft TEST_B
    p := t.nid(b, 'QQ');
    s := app.dict_save_node(b, NULL, t.node(p, 2, 'SS'));
    PERFORM t.err(format('SELECT app.dict_save_node(%L, NULL, t.node(%L, 1, ''Z1''))', b, p), 'P0400', 'invalid_tree', 'level 1 with a parent');
    PERFORM t.err(format('SELECT app.dict_save_node(%L, NULL, t.node(NULL, 2, ''Z2''))', b), 'P0400', 'invalid_tree', 'level 2 without a parent');
    PERFORM t.err(format('SELECT app.dict_save_node(%L, NULL, t.node(%L, 3, ''Z3''))', b, p), 'P0400', 'invalid_tree', 'level 3 under level 1');
    PERFORM t.err(format('SELECT app.dict_save_node(%L, NULL, t.node(%L, 2, ''Z4''))', b, s), 'P0400', 'invalid_tree', 'level 2 under level 2');
    PERFORM t.err(format('SELECT app.dict_save_node(%L, NULL, t.node(%L, 2, ''Z5''))', b, t.nid(v1, 'P1')), 'P0404', 'not_found', 'parent from another version');
    PERFORM t.err(format('SELECT app.dict_save_node(%L, NULL, t.node(NULL, 1, ''Z6'', ''{"marks": null}''))', b), 'P0400', NULL, 'level 1 without marks');
    PERFORM t.err(format('SELECT app.dict_save_node(%L, NULL, t.node(%L, 2, ''Z7'', ''{"marks": null}''))', b, p), 'P0400', NULL, 'level 2 without marks');
    PERFORM t.err(format('SELECT app.dict_save_node(%L, NULL, t.node(%L, 3, ''Z8'', ''{"metric_type": null}''))', b, s), 'P0400', NULL, 'level 3 without a metric type');
    PERFORM t.err(format('SELECT app.dict_save_node(%L, NULL, t.node(NULL, 1, ''Z9'', ''{"marks": -1}''))', b), 'P0400', NULL, 'negative marks');
    PERFORM t.err(format('SELECT app.dict_save_node(%L, NULL, t.node(%L, 2, ''ZA'', ''{"weight": 0.5}''))', b, p), 'P0400', NULL, 'weight below level 1');
    PERFORM t.err(format('SELECT app.dict_save_node(%L, NULL, t.node(NULL, 1, ''QQ''))', b), 'P0409', 'duplicate_code', 'node code twice');
    PERFORM t.err(format('SELECT app.dict_save_node(%L, NULL, t.node(NULL, 1, ''ZB'', ''{"extra": 1}''))', b), 'P0400', 'bad_request', 'unknown node key');

    -- mappings of a draft: the list is replaced
    n := app.dict_save_mappings(b, jsonb_build_array(t.map(t.aid('ATTR_X1'), NULL, s, 'C1'), t.map(t.aid('ATTR_X1'), NULL, s, 'C2'), t.map(t.aid('ATTR_X2'), NULL, NULL, 'C1')));
    PERFORM t.chk(n = 3 AND (SELECT count(*) = 3 FROM public.format_mappings WHERE format_version_id = b), 'one attribute several codes, one code several attributes');
    PERFORM t.err(format('SELECT app.dict_save_mappings(%L, jsonb_build_array(t.map(t.aid(''ATTR_X1''), NULL, NULL, ''C1''), t.map(t.aid(''ATTR_X1''), NULL, NULL, ''C1'')))', b), 'P0409', 'duplicate_mapping', 'same code and attribute twice');
    PERFORM t.err(format('SELECT app.dict_save_mappings(%L, jsonb_build_array(t.map(NULL, t.did(''DER_ONE''), NULL, ''C1''), t.map(NULL, t.did(''DER_ONE''), NULL, ''C1'')))', b), 'P0409', 'duplicate_mapping', 'same code and derived value twice');
    PERFORM t.err(format('SELECT app.dict_save_mappings(%L, jsonb_build_array(t.map(t.aid(''ATTR_X1''), t.did(''DER_ONE''), NULL, ''C1'')))', b), 'P0400', NULL, 'mapping with two targets');
    PERFORM t.err(format('SELECT app.dict_save_mappings(%L, jsonb_build_array(t.map(NULL, NULL, NULL, ''C1'')))', b), 'P0400', NULL, 'mapping with no target');
    PERFORM t.err(format('SELECT app.dict_save_mappings(%L, jsonb_build_array(t.map(t.aid(''ATTR_X1''), NULL, %L, ''C1'')))', b, t.nid(v1, 'M1')), 'P0404', 'not_found', 'mapping to a node of another version');
    n := app.dict_save_mappings(b, jsonb_build_array(t.map(t.aid('ATTR_X2'), NULL, s, 'C9')));
    PERFORM t.chk(n = 1 AND (SELECT string_agg(code, ',') = 'C9' FROM public.format_mappings WHERE format_version_id = b), 'save_mappings replaces');

    -- draft deletes are allowed
    PERFORM app.dict_save_node(b, NULL, t.node(NULL, 1, 'TMP'));
    PERFORM app.dict_delete_draft_node(t.nid(b, 'TMP'));
    PERFORM t.chk(t.nid(b, 'TMP') IS NULL, 'a draft node can be deleted');

    -- copy to the next revision
    SELECT count(*) INTO nodes1 FROM public.framework_nodes WHERE format_version_id = v1;
    SELECT count(*) INTO maps1 FROM public.format_mappings WHERE format_version_id = v1;
    v2 := app.dict_create_format_version(t.fid('TEST_A'), '2025', 'university', v1);
    PERFORM t.chk((SELECT revision = 2 AND status = 'draft' AND NOT is_current AND copied_from = v1 FROM public.format_versions WHERE id = v2), 'copy is a draft of revision 2');
    PERFORM t.chk((SELECT count(*) = nodes1 FROM public.framework_nodes WHERE format_version_id = v2)
              AND (SELECT count(*) = maps1 FROM public.format_mappings WHERE format_version_id = v2), 'copy has the tree and mappings');
    PERFORM t.chk(NOT EXISTS (SELECT 1 FROM public.framework_nodes c JOIN public.framework_nodes o ON o.id = c.parent_id
                               WHERE c.format_version_id = v2 AND o.format_version_id <> v2), 'copied parents point inside the copy');
    PERFORM app.dict_save_node(v2, t.nid(v2, 'P2'), t.node(NULL, 1, 'P2', '{"title": "Changed"}'));
    PERFORM t.chk((SELECT title = 'Node P2' FROM public.framework_nodes WHERE id = t.nid(v1, 'P2')), 'editing the copy leaves the published tree');
    PERFORM t.err(format('SELECT app.dict_publish_format_version(%L, true)', gen_random_uuid()), 'P0404', 'not_found', 'publish an unknown version');

    PERFORM app.dict_publish_format_version(v2, true);
    PERFORM t.chk((SELECT status = 'published' AND is_current AND published_at IS NOT NULL FROM public.format_versions WHERE id = v2)
              AND (SELECT NOT is_current FROM public.format_versions WHERE id = v1), 'only one current per format and category');
    PERFORM app.dict_retire_format_version(v2);
    PERFORM t.chk((SELECT status = 'retired' AND NOT is_current FROM public.format_versions WHERE id = v2), 'retired is not current');
    PERFORM t.err(format('SELECT app.dict_save_formula(%L, NULL, ''FORM_LATE'', NULL, t.fdef(''Late''), ''[]'')', v2), 'P0409', 'format_version_locked', 'formula in a retired version');
    PERFORM t.err(format('SELECT app.dict_create_format_version(t.fid(''TEST_B''), ''2027'', ''university'', %L)', v1), 'P0404', 'not_found', 'copy_from of another format');
    PERFORM app.dict_publish_format_version(b, false);
    PERFORM t.chk((SELECT status = 'published' AND NOT is_current FROM public.format_versions WHERE id = b), 'publish without making current');

    RESET ROLE;
    UPDATE public.format_versions SET is_current = true WHERE id = v1;
    PERFORM t.err(format('UPDATE public.format_versions SET status = ''published'', is_current = true WHERE id = %L', v2), NULL, NULL, 'two current versions (index)');
END $$;

-- 5. The database refuses these even to the table owner
DO $$
DECLARE r record; v1 uuid := t.ver('TEST_A'); col text;
BEGIN
    RESET ROLE;
    FOR r IN SELECT * FROM (VALUES ('attribute_versions', 'name'), ('derived_value_versions', 'name'), ('derived_value_inputs', 'symbol'),
                                   ('formula_versions', 'name'), ('formula_parameters', 'symbol')) AS x (tab, col) LOOP
        PERFORM t.err(format('UPDATE public.%I SET %I = %I || ''z''', r.tab, r.col, r.col), NULL, NULL, 'versions are immutable: update ' || r.tab);
        PERFORM t.err(format('DELETE FROM public.%I', r.tab), 'P0409', 'delete_not_allowed', 'delete from ' || r.tab);
    END LOOP;
    PERFORM t.err('DELETE FROM public.attributes WHERE code = ''ATTR_X4''', 'P0409', 'delete_not_allowed', 'delete an attribute');
    PERFORM t.err('DELETE FROM public.derived_values WHERE code = ''DER_TWO''', 'P0409', 'delete_not_allowed', 'delete a derived value');
    PERFORM t.err('DELETE FROM public.formats WHERE code = ''TEST_A''', NULL, NULL, 'delete a format');
    PERFORM t.err(format('DELETE FROM public.format_versions WHERE id = %L', v1), NULL, NULL, 'delete a published format version');
    PERFORM t.err('DELETE FROM public.formulas WHERE code = ''FORM_ONE''', 'P0409', 'delete_not_allowed', 'delete a published formula');
    PERFORM t.err('UPDATE public.derived_values SET code = ''OTHER_CODE'' WHERE code = ''DER_ONE''', 'P0409', 'code_locked', 'derived code is fixed');
    PERFORM t.err('UPDATE public.formulas SET code = ''OTHER_CODE'' WHERE code = ''FORM_ONE''', 'P0409', 'code_locked', 'formula code is fixed');
    PERFORM t.err(format('UPDATE public.framework_nodes SET title = ''Hacked'' WHERE format_version_id = %L', v1), 'P0409', 'format_version_locked', 'published tree, direct');
    PERFORM t.err(format('UPDATE public.format_mappings SET code = code || ''z'' WHERE format_version_id = %L', v1), 'P0409', 'format_version_locked', 'published mappings, direct');
    PERFORM t.err(format('DELETE FROM public.format_mappings WHERE format_version_id = %L', v1), 'P0409', NULL, 'delete published mappings, direct');
    PERFORM t.err(format('DELETE FROM public.framework_nodes WHERE format_version_id = %L AND code = ''P2''', v1), 'P0409', NULL, 'delete a published node, direct');
    PERFORM t.err('INSERT INTO public.attribute_versions (attribute_id, version_no, name, definition, group_id, unit_id, value_type, time_rule, source)
                   VALUES (t.aid(''ATTR_X4''), 2, ''Pct'', ''d'', t.grp(''Faculty''), t.unit(''percent''), ''count'', ''current'', ''college'')',
                  'P0400', 'unit_not_allowed', 'percent attribute, direct');
    PERFORM t.err('INSERT INTO public.attributes (code) VALUES (''bad-code'')', NULL, NULL, 'code pattern, direct');
    PERFORM t.err('INSERT INTO public.attributes (code) VALUES (''ATTR_X1'')', '23505', NULL, 'unique code, direct');
    PERFORM t.err('INSERT INTO public.college_profile (id, name) VALUES (false, ''Second'')', NULL, NULL, 'only one college profile');

    -- code lock once values exist
    PERFORM t.act(t.u('a'));
    PERFORM app.dict_rename_attribute_code(t.aid('ATTR_X4'), 'ATTR_X4B');
    PERFORM t.chk(t.aid('ATTR_X4B') IS NOT NULL, 'a code without values can change');
    PERFORM app.save_item_value(t.itm((SELECT code FROM public.data_items WHERE attribute_id = t.aid('ATTR_X1'))), 'NOW', '987654', 'secret evidence');
    PERFORM t.err('SELECT app.dict_rename_attribute_code(t.aid(''ATTR_X1''), ''ATTR_NEW'')', 'P0409', 'code_locked', 'rename with values');
    RESET ROLE;
    PERFORM t.err('UPDATE public.attributes SET code = ''ATTR_NEW'' WHERE code = ''ATTR_X1''', 'P0409', 'code_locked', 'rename with values, direct');
END $$;

-- 6. College profile: a category change keeps values
DO $$
DECLARE before text; after text;
BEGIN
    PERFORM t.act(t.u('a'));
    SELECT string_agg(id::text || entries::text || owners::text, '' ORDER BY id) INTO before FROM public.data_items;
    PERFORM app.dict_save_college_profile('Test College', NULL, NULL, 'other');
    PERFORM app.dict_save_college_profile('Test College', NULL, NULL, NULL);
    SELECT string_agg(id::text || entries::text || owners::text, '' ORDER BY id) INTO after FROM public.data_items;
    PERFORM t.chk(before = after, 'a category change keeps entered values');
    PERFORM t.chk((SELECT count(*) = 1 AND bool_and(category IS NULL AND updated_by = t.u('a')) FROM public.college_profile), 'one profile row, updated_by set');
    PERFORM t.err('SELECT app.dict_save_college_profile(''Test College'', NULL, NULL, ''school'')', 'P0400', NULL, 'unknown category');
    PERFORM t.err('SELECT app.dict_save_college_profile(''X'', NULL, NULL, NULL)', 'P0400', NULL, 'name too short');
    PERFORM t.err(format('SELECT app.dict_save_college_profile(''Name'', %L, NULL, NULL)', repeat('1', 21)), 'P0400', NULL, 'AISHE code too long');
END $$;

-- 7. Every write is logged
DO $$
BEGIN
    PERFORM t.act(t.u('a'));
    PERFORM t.logged($q$SELECT app.dict_save_unit(NULL, 'gadgets', false, true)$q$, 'unit created');
    PERFORM t.logged($q$SELECT app.dict_save_unit(t.unit('gadgets'), 'gadgets', false, false)$q$, 'unit changed');
    PERFORM t.logged($q$SELECT app.dict_save_group(NULL, 'Logged group', 9, true)$q$, 'group created');
    PERFORM t.logged($q$SELECT app.dict_save_group(t.grp('Logged group'), 'Logged group', 8, false)$q$, 'group changed');
    PERFORM t.logged($q$SELECT t.mk_attr('LOG_ATTR')$q$, 'attribute created');
    PERFORM t.logged($q$SELECT app.dict_add_attribute_version(t.aid('LOG_ATTR'), 1, t.adef('Again'))$q$, 'attribute version');
    PERFORM t.logged($q$SELECT app.dict_set_attribute_active(t.aid('LOG_ATTR'), false)$q$, 'attribute deactivated');
    PERFORM t.logged($q$SELECT app.dict_set_attribute_active(t.aid('LOG_ATTR'), true)$q$, 'attribute reactivated');
    PERFORM t.logged($q$SELECT app.dict_rename_attribute_code(t.aid('LOG_ATTR'), 'LOG_ATTR2')$q$, 'attribute renamed');
    PERFORM t.logged($q$SELECT app.dict_save_derived(NULL, 'LOG_DER', NULL, t.ddef('Logged'), '[]')$q$, 'derived created');
    PERFORM t.logged($q$SELECT app.dict_save_derived(t.did('LOG_DER'), NULL, 1, t.ddef('Logged again'), '[]')$q$, 'derived version');
    PERFORM t.logged($q$SELECT app.dict_set_derived_active(t.did('LOG_DER'), false)$q$, 'derived deactivated');
    PERFORM t.logged($q$SELECT app.dict_save_format(NULL, 'LOG_F', 'Logged', true)$q$, 'format created');
    PERFORM t.logged($q$SELECT app.dict_create_format_version(t.fid('LOG_F'), '2025', 'university', NULL)$q$, 'format version created');
    PERFORM t.logged($q$SELECT app.dict_save_node(t.ver('LOG_F'), NULL, t.node(NULL, 1, 'L1'))$q$, 'node created');
    PERFORM t.logged($q$SELECT app.dict_save_node(t.ver('LOG_F'), t.nid(t.ver('LOG_F'), 'L1'), t.node(NULL, 1, 'L1', '{"title": "T"}'))$q$, 'node changed');
    PERFORM t.logged($q$SELECT app.dict_save_mappings(t.ver('LOG_F'), jsonb_build_array(t.map(t.aid('LOG_ATTR2'), NULL, NULL, 'L')))$q$, 'mappings saved');
    PERFORM t.logged($q$SELECT app.dict_save_mappings(t.ver('LOG_F'), '[]')$q$, 'draft mappings removed');
    PERFORM t.logged($q$SELECT app.dict_save_formula(t.ver('LOG_F'), NULL, 'LOG_FORM', NULL, t.fdef('Logged'), '[]')$q$, 'formula created');
    PERFORM t.logged($q$SELECT app.dict_save_formula(t.ver('LOG_F'), t.fmlid('LOG_FORM'), NULL, 1, t.fdef('Logged again'), '[]')$q$, 'formula version');
    PERFORM t.logged($q$SELECT app.dict_set_formula_active(t.fmlid('LOG_FORM'), false)$q$, 'formula deactivated');
    PERFORM t.logged($q$SELECT app.dict_save_node(t.ver('LOG_F'), NULL, t.node(NULL, 1, 'L2'))$q$, 'second node');
    PERFORM t.logged($q$SELECT app.dict_delete_draft_node(t.nid(t.ver('LOG_F'), 'L2'))$q$, 'draft node deleted');
    PERFORM t.logged($q$SELECT app.dict_publish_format_version(t.ver('LOG_F'), true)$q$, 'format published');
    PERFORM t.logged($q$SELECT app.dict_retire_format_version(t.ver('LOG_F'))$q$, 'format retired');
    PERFORM t.logged($q$SELECT app.dict_save_college_profile('Renamed College', NULL, NULL, 'university')$q$, 'college profile');

    -- the named actions, their targets and details
    PERFORM t.chk(EXISTS (SELECT 1 FROM public.activity_log WHERE action = 'dictionary.attribute.created' AND target_type = 'attribute'
                           AND target_id = t.aid('LOG_ATTR2')::text AND detail::text LIKE '%LOG_ATTR%' AND actor_id = t.u('a')), 'dictionary.attribute.created');
    PERFORM t.chk(EXISTS (SELECT 1 FROM public.activity_log WHERE action = 'dictionary.attribute.version_added' AND target_id = t.aid('LOG_ATTR2')::text), 'dictionary.attribute.version_added');
    PERFORM t.chk(EXISTS (SELECT 1 FROM public.activity_log WHERE action = 'dictionary.attribute.deactivated' AND target_id = t.aid('LOG_ATTR2')::text), 'dictionary.attribute.deactivated');
    PERFORM t.chk(EXISTS (SELECT 1 FROM public.activity_log WHERE action = 'dictionary.attribute.reactivated' AND target_id = t.aid('LOG_ATTR2')::text), 'dictionary.attribute.reactivated');
    PERFORM t.chk(EXISTS (SELECT 1 FROM public.activity_log WHERE action = 'dictionary.format.published'), 'dictionary.format.published');
    PERFORM t.chk(EXISTS (SELECT 1 FROM public.activity_log WHERE action = 'dictionary.college.category_changed' AND target_type = 'college'
                           AND detail::text LIKE '%other%'), 'dictionary.college.category_changed with old and new values');
    PERFORM t.chk(NOT EXISTS (SELECT 1 FROM public.activity_log WHERE action LIKE 'dictionary.%'
                               AND (detail::text LIKE '%@test.example%' OR detail::text LIKE '%Person %'
                                    OR detail::text LIKE '%987654%' OR detail::text LIKE '%secret evidence%' OR email IS NOT NULL)),
                  'no emails, names of people or entered values in dictionary rows');
END $$;

SELECT t.done() \g (format=unaligned tuples_only=on)
ROLLBACK;
