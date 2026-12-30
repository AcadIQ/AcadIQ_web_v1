-- =============================================================================
-- Module 2: data_items (contract 2.7, the entry rules of 3.3, verified values,
-- dict_map_item). Rolled back.
-- =============================================================================
\ir 10_module2_helpers.sql

BEGIN;
SELECT t.make_people() \g (format=unaligned tuples_only=on)

CREATE FUNCTION t.entries(p uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT entries FROM public.data_items WHERE id = p $$;
CREATE FUNCTION t.entry(p_item uuid, p_entry uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT e FROM public.data_items i, jsonb_array_elements(i.entries) e WHERE i.id = p_item AND e ->> 'id' = p_entry::text $$;
CREATE FUNCTION t.seen(p_item uuid, p_entry uuid) RETURNS timestamptz LANGUAGE sql AS $$ SELECT (t.entry(p_item, p_entry) ->> 'updated_at')::timestamptz $$;
CREATE FUNCTION t.av(p_code text, p_no int) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT v.id::text FROM public.attribute_versions v WHERE v.attribute_id = t.aid(p_code) AND v.version_no = p_no $$;

-- 1. A new attribute creates its item; a new version updates title and unit
DO $$
DECLARE i uuid; e1 uuid; e2 uuid; e3 uuid;
BEGIN
    PERFORM t.act(t.u('a'));
    PERFORM t.mk_attr('ATTR_E1');
    i := t.itm('ATTR_E1');
    PERFORM t.chk((SELECT attribute_id = t.aid('ATTR_E1') AND title = 'Attribute ATTR_E1' AND unit = 'count' AND active AND NOT entries_frozen
                          AND owners = '[]' AND entries = '[]' FROM public.data_items WHERE id = i), 'item of a new attribute');
    PERFORM t.assign_code('ATTR_E1', 'c', NULL, 0, NULL);

    PERFORM t.act(t.u('c'));
    e1 := app.save_item_value(i, 'NOW', '10', '');
    PERFORM t.chk(t.entry(i, e1) ->> 'attribute_version_id' = t.av('ATTR_E1', 1), 'entry stamped with version 1');

    PERFORM t.act(t.u('a'));
    PERFORM t.err('SELECT app.dict_add_attribute_version(t.aid(''ATTR_E1''), 1, t.adef(''x'', ''years''))', 'P0409', 'unit_locked', 'unit change once values exist');
    PERFORM t.err('SELECT app.dict_add_attribute_version(t.aid(''ATTR_E1''), 1, t.adef(''x'', ''count'', ''{"value_type": "amount"}''))', 'P0409', 'unit_locked', 'type change once values exist');
    RESET ROLE;
    PERFORM t.err('INSERT INTO public.attribute_versions (attribute_id, version_no, name, definition, group_id, unit_id, value_type, time_rule, source)
                   VALUES (t.aid(''ATTR_E1''), 2, ''Direct'', ''d'', t.grp(''Faculty''), t.unit(''years''), ''count'', ''current'', ''college'')',
                  'P0409', 'unit_locked', 'unit change once values exist, direct');
    PERFORM t.err('INSERT INTO public.attribute_versions (attribute_id, version_no, name, definition, group_id, unit_id, value_type, time_rule, source)
                   VALUES (t.aid(''ATTR_E1''), 2, ''Direct'', ''d'', t.grp(''Faculty''), t.unit(''count''), ''amount'', ''current'', ''college'')',
                  'P0409', 'unit_locked', 'type change once values exist, direct');
    PERFORM t.act(t.u('a'));
    PERFORM app.dict_add_attribute_version(t.aid('ATTR_E1'), 1, t.adef('Renamed attribute'));
    PERFORM t.chk((SELECT title = 'Renamed attribute' AND unit = 'count' FROM public.data_items WHERE id = i), 'item follows the new version');
    PERFORM t.chk(t.entry(i, e1) ->> 'attribute_version_id' = t.av('ATTR_E1', 1), 'the old entry keeps its version');

    PERFORM t.act(t.u('c'));
    e2 := app.save_item_value(i, 'NOW', '11', '');
    PERFORM t.chk(e2 = e1 AND t.entry(i, e1) ->> 'attribute_version_id' = t.av('ATTR_E1', 2), 'a changed value is stamped again');

    PERFORM t.act(t.u('a'));
    PERFORM app.dict_add_attribute_version(t.aid('ATTR_E1'), 2, t.adef('Third'));
    PERFORM app.set_entry_status(e1, 'verified', '', t.seen(i, e1));
    PERFORM t.chk(t.entry(i, e1) ->> 'attribute_version_id' = t.av('ATTR_E1', 2), 'a status change keeps the version');
    PERFORM t.chk((t.entry(i, e1) ->> 'was_verified')::boolean, 'verified entry is marked was_verified');

    -- unit and type may change before any value, and the DICTIONARY item follows
    PERFORM t.mk_attr('ATTR_UNIT');
    PERFORM app.dict_add_attribute_version(t.aid('ATTR_UNIT'), 1, t.adef('In years', 'years', '{"value_type": "amount"}'));
    PERFORM t.chk((SELECT title = 'In years' AND unit = 'years' FROM public.data_items WHERE id = t.itm('ATTR_UNIT')), 'unit change before values');

    -- never set by the client
    RESET ROLE;
    UPDATE public.data_items SET entries = entries || jsonb_build_array(app.new_entry(entries, 'LATER', '5', '', 'submitted')
        || jsonb_build_object('attribute_version_id', gen_random_uuid())) WHERE id = i;
    PERFORM t.chk((SELECT e ->> 'attribute_version_id' = t.av('ATTR_E1', 3) FROM jsonb_array_elements(t.entries(i)) e WHERE e ->> 'period' = 'LATER'),
                  'a client-supplied attribute_version_id is replaced');

    -- verified values
    PERFORM t.err(format('UPDATE public.data_items SET entries = (SELECT jsonb_agg(CASE WHEN e ->> ''id'' = %L THEN e || ''{"value": "99"}'' ELSE e END) FROM jsonb_array_elements(entries) e) WHERE id = %L', e1, i),
                  'P0409', 'verified_value_locked', 'change a verified value, direct');
    PERFORM t.act(t.u('a'));
    PERFORM t.err(format('SELECT app.set_entry_status(%L, ''submitted'', '''', NULL)', e1), 'P0409', 'verified_value_locked', 'reopen a verified value');
    PERFORM app.set_entry_status(e1, 'needs_review', 'look again', NULL);
    PERFORM t.chk(t.entry(i, e1) ->> 'status' = 'needs_review' AND (t.entry(i, e1) ->> 'was_verified')::boolean, 'verified may move to needs_review');
    PERFORM t.err(format('SELECT app.set_entry_status(%L, ''submitted'', '''', NULL)', e1), 'P0409', 'verified_value_locked', 'reopen after needs_review');

    PERFORM t.act(t.u('c'));
    e3 := app.save_item_value(i, 'NOW', '12', '');
    PERFORM t.chk(e3 <> e1 AND t.entry(i, e1) ->> 'value' = '11' AND t.entry(i, e3) ->> 'value' = '12', 'saving after needs_review on a was_verified value adds an entry');
    PERFORM t.chk(t.entry(i, e3) ->> 'attribute_version_id' = t.av('ATTR_E1', 3), 'the added entry is stamped');
    PERFORM t.act(t.u('a'));
    PERFORM app.set_entry_status(e3, 'verified', '', t.seen(i, e3));
    PERFORM app.set_entry_status(e3, 'rejected', 'no', NULL);
    PERFORM t.chk(t.entry(i, e3) ->> 'status' = 'rejected', 'verified may move to rejected');
    PERFORM t.act(t.u('c'));
    PERFORM t.chk(app.save_item_value(i, 'NOW', '13', '') <> e3 AND t.entry(i, e3) ->> 'value' = '12', 'saving after rejected on a was_verified value adds an entry');
END $$;

-- 2. Frozen and inactive items: verify or reject what is there, nothing new
DO $$
DECLARE kind text; code text; i uuid; e1 uuid; e2 uuid;
BEGIN
    FOREACH kind IN ARRAY ARRAY['item_frozen', 'item_inactive'] LOOP
        code := 'ATTR_' || upper(substr(kind, 6));
        PERFORM t.act(t.u('a'));
        PERFORM t.mk_attr(code);
        i := t.itm(code);
        PERFORM t.assign_code(code, 'c', NULL, 0, NULL);
        PERFORM t.act(t.u('c'));
        e1 := app.save_item_value(i, 'NOW', '1', '');
        e2 := app.save_item_value(i, 'OTHER', '2', '');
        RESET ROLE;
        IF kind = 'item_frozen' THEN UPDATE public.data_items SET entries_frozen = true WHERE id = i;
        ELSE UPDATE public.data_items SET active = false WHERE id = i; END IF;

        PERFORM t.act(t.u('a'));
        PERFORM t.err(format('SELECT app.submit_entry(''DICTIONARY'', %L, ''t'', ''u'', ''NEW'', ''3'', '''', ''submitted'')', code), 'P0409', kind, 'submit on ' || kind);
        -- save_item_value of Module 1 already says not_found for an inactive item
        PERFORM t.err(format('SELECT app.save_item_value(%L, ''NOW'', ''4'', '''')', i),
                      CASE kind WHEN 'item_frozen' THEN 'P0409' ELSE NULL END, CASE kind WHEN 'item_frozen' THEN kind END, 'change on ' || kind);
        PERFORM t.err(format('SELECT app.save_item_value(%L, ''NEWP'', ''4'', '''')', i), NULL, NULL, 'new period on ' || kind);
        PERFORM app.set_entry_status(e1, 'verified', '', t.seen(i, e1));
        PERFORM app.set_entry_status(e2, 'rejected', 'no', NULL);
        PERFORM t.chk(t.entry(i, e1) ->> 'status' = 'verified' AND t.entry(i, e2) ->> 'status' = 'rejected', 'verify and reject on ' || kind);
        PERFORM t.err(format('SELECT app.set_entry_status(%L, ''submitted'', '''', NULL)', e2), 'P0409', kind, 'reopen on ' || kind);
        RESET ROLE;
        PERFORM t.err(format('UPDATE public.data_items SET entries = entries || jsonb_build_array(app.new_entry(entries, ''X'', ''9'', '''', ''draft'')) WHERE id = %L', i), 'P0409', kind, 'direct new entry on ' || kind);
        PERFORM t.err(format('UPDATE public.data_items SET entries = (SELECT jsonb_agg(e || ''{"value": "77"}'') FROM jsonb_array_elements(entries) e) WHERE id = %L', i), 'P0409', NULL, 'direct value change on ' || kind);
    END LOOP;
END $$;

-- 3. No new item without an attribute
DO $$
DECLARE n bigint;
BEGIN
    PERFORM t.act(t.u('a'));
    SELECT count(*) INTO n FROM public.data_items;
    PERFORM t.err('SELECT app.submit_entry(''NAAC'', ''NOPE-1'', ''t'', ''u'', ''NOW'', ''1'', '''', ''submitted'')', 'P0404', 'unknown_item', 'submission creates no item');
    -- an existing item still takes a submission, although Module 1 inserts ON CONFLICT DO NOTHING
    PERFORM app.submit_entry('GOVERNANCE', 'GOV-03', 'other title', 'x', 'NOW', '5', '', 'draft');
    PERFORM t.chk((SELECT count(*) = n FROM public.data_items), 'no item added');
    PERFORM t.act(t.u('c'));
    PERFORM t.err('SELECT app.submit_entry(''NAAC'', ''NOPE-1'', ''t'', ''u'', ''NOW'', ''1'', '''', ''submitted'')', NULL, NULL, 'an owner cannot create an item');
    RESET ROLE;
    PERFORM t.err('INSERT INTO public.data_items (framework, code, title) VALUES (''NAAC'', ''NOPE-2'', ''t'')', 'P0404', 'unknown_item', 'direct new item');
END $$;

-- 4. dict_map_item
DO $$
DECLARE legacy uuid; own uuid; e uuid;
BEGIN
    PERFORM t.act(t.u('a'));
    legacy := t.itm('RP-PU', 'NIRF');
    PERFORM t.assign_code('ATTR_E1', NULL, NULL, 0, NULL);
    PERFORM t.mk_attr('ATTR_MAP');
    own := t.itm('ATTR_MAP');
    RESET ROLE;
    UPDATE public.data_items SET unit = 'count' WHERE id = legacy;   -- units must match to map (8b)
    PERFORM t.act(t.u('a'));
    PERFORM app.dict_map_item(legacy, t.aid('ATTR_MAP'));
    PERFORM t.chk((SELECT attribute_id = t.aid('ATTR_MAP') FROM public.data_items WHERE id = legacy), 'link moved to the existing item');
    PERFORM t.chk((SELECT attribute_id IS NULL FROM public.data_items WHERE id = own), 'the empty DICTIONARY item is unlinked, not deleted');
    PERFORM t.chk(EXISTS (SELECT 1 FROM public.activity_log WHERE action LIKE 'dictionary.%' AND (target_id = legacy::text OR detail::text LIKE '%' || legacy || '%' OR target_id = t.aid('ATTR_MAP')::text)
                            AND action NOT IN ('dictionary.attribute.created')), 'mapping is logged');
    e := app.save_item_value(legacy, 'NOW', '3', '');
    PERFORM t.chk(t.entry(legacy, e) ->> 'attribute_version_id' = t.av('ATTR_MAP', 1), 'values on a mapped item are stamped');

    PERFORM t.mk_attr('ATTR_BUSY');
    PERFORM t.assign_code('ATTR_BUSY', 'c', NULL, 0, NULL);
    PERFORM t.err('SELECT app.dict_map_item(t.itm(''GO-GPH'', ''NIRF''), t.aid(''ATTR_BUSY''))', 'P0409', 'item_already_linked', 'attribute whose item has owners');
    PERFORM t.err('SELECT app.dict_map_item(t.itm(''GO-GPH'', ''NIRF''), t.aid(''ATTR_E1''))', 'P0409', 'item_already_linked', 'attribute whose item has values');
    PERFORM t.err('SELECT app.dict_map_item(t.itm(''GO-GPH'', ''NIRF''), t.aid(''ATTR_MAP''))', 'P0409', 'item_already_linked', 'attribute already mapped to a used item');
    PERFORM t.err('SELECT app.dict_map_item(gen_random_uuid(), t.aid(''ATTR_BUSY''))', 'P0404', 'not_found', 'unknown item');
    PERFORM t.err('SELECT app.dict_map_item(t.itm(''GO-GPH'', ''NIRF''), gen_random_uuid())', 'P0404', 'not_found', 'unknown attribute');
    RESET ROLE;
    PERFORM t.err(format('UPDATE public.data_items SET attribute_id = %L WHERE id = t.itm(''GO-GPH'', ''NIRF'')', t.aid('ATTR_MAP')), '23505', NULL, 'one item per attribute');
END $$;

-- 5. 8a: an entry is stamped again when it goes back to draft or submitted
DO $$
DECLARE i uuid; e1 uuid;
BEGIN
    PERFORM t.act(t.u('a'));
    PERFORM t.mk_attr('ATTR_STAMP');
    i := t.itm('ATTR_STAMP');
    e1 := app.save_item_value(i, 'NOW', '1', '');
    PERFORM app.dict_add_attribute_version(t.aid('ATTR_STAMP'), 1, t.adef('Second'));
    PERFORM app.set_entry_status(e1, 'needs_review', 'again', NULL);
    PERFORM t.chk(t.entry(i, e1) ->> 'attribute_version_id' = t.av('ATTR_STAMP', 1), 'needs_review keeps the stamp');
    PERFORM app.set_entry_status(e1, 'submitted', '', NULL);
    PERFORM t.chk(t.entry(i, e1) ->> 'attribute_version_id' = t.av('ATTR_STAMP', 2), 'back to submitted stamps the current definition');
    PERFORM app.dict_add_attribute_version(t.aid('ATTR_STAMP'), 2, t.adef('Third'));
    RESET ROLE;
    UPDATE public.data_items SET entries = (SELECT jsonb_agg(e || '{"status": "draft"}') FROM jsonb_array_elements(entries) e) WHERE id = i;
    PERFORM t.chk(t.entry(i, e1) ->> 'attribute_version_id' = t.av('ATTR_STAMP', 3), 'back to draft stamps the current definition');
END $$;

-- 6. 8a: old % and ratio items are frozen although no carry-over has run
DO $$
DECLARE r record; i uuid; e1 uuid; e2 uuid;
BEGIN
    FOR r IN SELECT * FROM (VALUES ('ESG', 'ENV-01', '%'), ('ESG', 'ENV-04', 'percent'), ('NIRF', 'TLR-FSR', 'ratio')) AS x (framework, code, unit) LOOP
        RESET ROLE;
        i := t.itm(r.code, r.framework);
        e1 := gen_random_uuid(); e2 := gen_random_uuid();
        -- values from before Module 2: written with the triggers off
        SET LOCAL session_replication_role = replica;
        UPDATE public.data_items SET unit = r.unit, entries = jsonb_build_array(
            app.new_entry('[]', 'NOW', '50', '', 'submitted') || jsonb_build_object('id', e1),
            app.new_entry('[]', 'OTHER', '60', '', 'submitted') || jsonb_build_object('id', e2)) WHERE id = i;
        SET LOCAL session_replication_role = origin;
        PERFORM t.chk((SELECT NOT entries_frozen FROM public.data_items WHERE id = i), 'not carried over: ' || r.unit);

        PERFORM t.act(t.u('a'));
        PERFORM t.err(format('SELECT app.save_item_value(%L, ''NOW'', ''51'', '''')', i), 'P0409', 'item_frozen', 'change on a ' || r.unit || ' item');
        PERFORM t.err(format('SELECT app.save_item_value(%L, ''NEW'', ''51'', '''')', i), 'P0409', 'item_frozen', 'new value on a ' || r.unit || ' item');
        PERFORM t.err(format('SELECT app.submit_entry(%L, %L, ''t'', ''u'', ''NEW'', ''1'', '''', ''draft'')', r.framework, r.code), 'P0409', 'item_frozen', 'submit on a ' || r.unit || ' item');
        PERFORM app.set_entry_status(e1, 'verified', '', t.seen(i, e1));
        PERFORM app.set_entry_status(e2, 'rejected', 'no', NULL);
        PERFORM t.chk(t.entry(i, e1) ->> 'status' = 'verified' AND t.entry(i, e2) ->> 'status' = 'rejected', 'verify and reject on a ' || r.unit || ' item');
        PERFORM t.err(format('SELECT app.set_entry_status(%L, ''submitted'', '''', NULL)', e2), 'P0409', 'item_frozen', 'reopen on a ' || r.unit || ' item');
        RESET ROLE;
        PERFORM t.err(format('UPDATE public.data_items SET entries = entries || jsonb_build_array(app.new_entry(entries, ''X'', ''9'', '''', ''draft'')) WHERE id = %L', i), 'P0409', 'item_frozen', 'direct new entry on a ' || r.unit || ' item');
    END LOOP;
END $$;

-- 7. 8a: mapping old items: units must match where there are values; % and ratio never;
--    a new version leaves a mapped item's title and unit alone
DO $$
DECLARE papers uuid; gph uuid; e uuid; q text;
BEGIN
    PERFORM t.act(t.u('a'));
    PERFORM app.dict_save_unit(NULL, 'papers', false, true);
    PERFORM t.mk_attr('ATTR_COUNT'), t.mk_attr('ATTR_PAPERS', 'papers');
    papers := t.itm('RP-PU', 'NIRF');
    -- RP-PU got a mapping above; a second papers item with a value for this block
    gph := t.itm('GO-GPH', 'NIRF');
    e := app.save_item_value(gph, 'NOW', '7', '');
    PERFORM t.err(format('SELECT app.dict_map_item(%L, t.aid(''ATTR_COUNT''))', gph), 'P0409', 'unit_mismatch', 'values in INR LPA, attribute in count');
    PERFORM t.err(format('SELECT app.dict_map_item(%L, t.aid(''ATTR_PAPERS''))', gph), 'P0409', 'unit_mismatch', 'values in INR LPA, attribute in papers');

    FOREACH q IN ARRAY ARRAY['ENV-01', 'ENV-04', 'TLR-FSR', 'SOC-02'] LOOP
        PERFORM t.err(format('SELECT app.dict_map_item((SELECT id FROM public.data_items WHERE code = %L), t.aid(''ATTR_COUNT''))', q), 'P0409', 'item_frozen', 'map the old item ' || q);
    END LOOP;
    PERFORM t.err('SELECT app.dict_map_item(t.itm(''ATTR_PAPERS''), t.aid(''ATTR_COUNT''))', NULL, NULL, 'map a DICTIONARY item');

    PERFORM app.dict_save_unit(NULL, 'INR LPA', false, true);
    PERFORM t.mk_attr('ATTR_LPA', 'INR LPA');
    PERFORM app.dict_map_item(gph, t.aid('ATTR_LPA'));
    PERFORM t.chk((SELECT attribute_id = t.aid('ATTR_LPA') FROM public.data_items WHERE id = gph), 'matching unit maps');
    PERFORM t.chk((SELECT title = 'Graduating students median salary' AND unit = 'INR LPA' FROM public.data_items WHERE id = gph), 'mapping keeps title and unit');
    PERFORM app.dict_add_attribute_version(t.aid('ATTR_LPA'), 1, t.adef('Other name', 'INR LPA'));
    PERFORM t.chk((SELECT title = 'Graduating students median salary' AND unit = 'INR LPA' FROM public.data_items WHERE id = gph), 'a new version does not rename a mapped item');

    -- 8b: without values a different unit is refused too
    PERFORM t.mk_attr('ATTR_NOTCYC');
    PERFORM t.err('SELECT app.dict_map_item(t.itm(''AQ-6.5'', ''AQAR''), t.aid(''ATTR_NOTCYC''))', 'P0409', 'unit_mismatch', 'no values, different unit');
    PERFORM app.dict_save_unit(NULL, 'cycles', false, true);
    PERFORM t.mk_attr('ATTR_CYC', 'cycles');
    PERFORM app.dict_map_item(t.itm('AQ-6.5', 'AQAR'), t.aid('ATTR_CYC'));
    PERFORM app.dict_add_attribute_version(t.aid('ATTR_CYC'), 1, t.adef('Cycles in years', 'years'));
    PERFORM t.chk((SELECT title = 'IQAC quality audit cycles completed' AND unit = 'cycles' AND attribute_id = t.aid('ATTR_CYC')
                     FROM public.data_items WHERE id = t.itm('AQ-6.5', 'AQAR')), 'a new version does not re-unit a mapped item');
END $$;

SELECT t.done() \g (format=unaligned tuples_only=on)
ROLLBACK;
