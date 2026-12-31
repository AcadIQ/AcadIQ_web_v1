-- =============================================================================
-- Module 2, contract 8b: entered values are checked, one code space, calculated
-- values, and the order of refusals when mapping. Rolled back.
-- =============================================================================
\ir 10_module2_helpers.sql

BEGIN;
SELECT t.make_people() \g (format=unaligned tuples_only=on)

CREATE FUNCTION t.entry(p_item uuid, p_period text) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT e FROM public.data_items i, jsonb_array_elements(i.entries) e WHERE i.id = p_item AND e ->> 'period' = p_period
     ORDER BY e ->> 'created_at' DESC LIMIT 1 $$;
CREATE FUNCTION t.eid(p_item uuid, p_period text) RETURNS uuid LANGUAGE sql AS $$ SELECT (t.entry(p_item, p_period) ->> 'id')::uuid $$;
-- p_sql must succeed; a failure is recorded and the file goes on.
CREATE FUNCTION t.succeeds(p_sql text, p_label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    BEGIN
        EXECUTE p_sql;
    EXCEPTION WHEN OTHERS THEN
        PERFORM t.chk(false, format('%s: %s %s from: %s', p_label, SQLSTATE, SQLERRM, p_sql));
    END;
END $$;
CREATE FUNCTION t.save(p_item uuid, p_period text, p_value text, p_note text DEFAULT '') RETURNS text LANGUAGE sql AS $$
    SELECT format('SELECT app.save_item_value(%L, %L, %L, %L)', p_item, p_period, p_value, p_note) $$;
CREATE FUNCTION t.status(p_item uuid, p_period text, p_status text) RETURNS text LANGUAGE sql AS $$
    SELECT format('SELECT app.set_entry_status(%L, %L, ''n'', (SELECT (t.entry(%L, %L) ->> ''updated_at'')::timestamptz))',
                  t.eid(p_item, p_period), p_status, p_item, p_period) $$;
-- An attribute of one value type with its item.
CREATE FUNCTION t.typed(p_code text, p_type text, p_unit text, p_over jsonb DEFAULT '{}') RETURNS uuid LANGUAGE plpgsql AS $$
BEGIN
    PERFORM app.dict_create_attribute(p_code, t.adef('Attribute ' || p_code, p_unit, jsonb_build_object('value_type', p_type) || p_over));
    RETURN t.itm(p_code);
END $$;
-- A direct write, as if from any other path: one more entry.
CREATE FUNCTION t.direct(p_item uuid, p_period text, p_value text, p_status text DEFAULT 'submitted', p_note text DEFAULT '') RETURNS text LANGUAGE sql AS $$
    SELECT format('UPDATE public.data_items SET entries = entries || jsonb_build_array(app.new_entry(entries, %L, %L, %L, %L)) WHERE id = %L',
                  p_period, p_value, p_note, p_status, p_item) $$;

-- 1. Value types
DO $$
DECLARE r record; i uuid; v text; n int; tag text;
BEGIN
    PERFORM t.act(t.u('a'));
    FOR r IN SELECT * FROM (VALUES
        ('count', 'count', ARRAY['0', '7', '007', '123456789012'],
                  ARRAY['-1', '+5', '1.5', '1,000', '1 000', '1e3', ' 5', '5 ', E'5\n', 'abc', 'five']),
        ('amount', 'rupees', ARRAY['0', '-3', '100', '12.50', '-0.5'],
                  ARRAY['1,000', '1 000', '1e3', '.5', '5.', '+5', '--1', ' 5', '5 ', E'5\n', 'NaN', 'Infinity', 'abc']),
        ('boolean', 'yes/no', ARRAY['yes', 'no', 'YES', 'No'], ARRAY['true', 'false', 'y', '1', '0', ' yes', 'yes ', 'maybe']),
        ('text', 'text', ARRAY['a', '  padded  ', '123', '-'], ARRAY[E'\t', E'\n', E' \r\n\t ']),
        ('date', 'date', ARRAY['2024-02-29', '2000-12-31', '1999-01-01'],
                  ARRAY['2023-02-29', '2024-13-01', '2024-00-10', '2024-04-31', '2024-01-00', '24-01-01', '2024/01/01', '2024-1-1',
                        '01-01-2024', ' 2024-01-01', '2024-01-01 ', '2024-01-01T00:00', 'today', 'infinity'])
    ) AS x (vtype, unit, good, bad) LOOP
        i := t.typed('T_' || upper(r.vtype), r.vtype, r.unit);
        n := 0;
        FOREACH v IN ARRAY r.good LOOP
            n := n + 1;
            PERFORM t.succeeds(t.save(i, 'G' || n, v), format('%s accepts %L', r.vtype, v));
        END LOOP;
        FOREACH v IN ARRAY r.bad LOOP
            PERFORM t.err(t.save(i, 'BAD', v), 'P0400', 'invalid_value', format('%s refuses %L', r.vtype, v));
        END LOOP;
        v := r.bad[1];
        PERFORM t.err(format('SELECT app.submit_entry(''DICTIONARY'', %L, ''t'', ''u'', ''BAD'', %L, '''', ''draft'')', 'T_' || upper(r.vtype), v),
                      'P0400', 'invalid_value', r.vtype || ': a bad draft through submit_entry');
        RESET ROLE;
        PERFORM t.err(t.direct(i, 'BAD', v), 'P0400', 'invalid_value', r.vtype || ': a bad value written directly');
        PERFORM t.err(format('UPDATE public.data_items SET entries = (SELECT jsonb_agg(e || jsonb_build_object(''value'', %L::text)) FROM jsonb_array_elements(entries) e) WHERE id = %L', v, i),
                      'P0400', 'invalid_value', r.vtype || ': a value changed to a bad one directly');
        PERFORM t.act(t.u('a'));
    END LOOP;

    -- only items with an attribute are checked
    PERFORM t.succeeds('SELECT app.submit_entry(''GOVERNANCE'', ''GOV-03'', ''t'', ''u'', ''P'', ''about 1,000'', '''', ''submitted'')', 'an item without an attribute takes any text');
END $$;

-- 2. min and max are inclusive
DO $$
DECLARE r record; i uuid; v text; n int := 0;
BEGIN
    PERFORM t.act(t.u('a'));
    FOR r IN SELECT * FROM (VALUES
        ('R_COUNT', 'count', 'count', '{"min_value": 10, "max_value": 20}'::jsonb, ARRAY['10', '15', '20'], ARRAY['9', '21', '0']),
        ('R_AMOUNT', 'amount', 'rupees', '{"min_value": -1.5, "max_value": 2.5}', ARRAY['-1.5', '-1.50', '0', '2.5'], ARRAY['-1.51', '2.51', '3']),
        ('R_MIN', 'count', 'count', '{"min_value": 5}', ARRAY['5', '1000000'], ARRAY['4']),
        ('R_MAX', 'amount', 'rupees', '{"max_value": 5}', ARRAY['5', '-1000000'], ARRAY['5.01']),
        ('R_SAME', 'count', 'count', '{"min_value": 3, "max_value": 3}', ARRAY['3'], ARRAY['2', '4'])
    ) AS x (code, vtype, unit, lim, good, bad) LOOP
        i := t.typed(r.code, r.vtype, r.unit, r.lim);
        FOREACH v IN ARRAY r.good LOOP
            n := n + 1;
            PERFORM t.succeeds(t.save(i, 'G' || n, v), format('%s %s accepts %s', r.code, r.lim, v));
        END LOOP;
        FOREACH v IN ARRAY r.bad LOOP
            PERFORM t.err(t.save(i, 'BAD', v), 'P0400', 'invalid_value', format('%s %s refuses %s', r.code, r.lim, v));
        END LOOP;
    END LOOP;
END $$;

-- 3. An old value that no longer fits: verify and reject work, nothing is rewritten, it cannot be resubmitted
DO $$
DECLARE i uuid; p text;
BEGIN
    PERFORM t.act(t.u('a'));
    i := t.typed('OLD_BAD', 'count', 'count');
    FOREACH p IN ARRAY ARRAY['V', 'J', 'N', 'D'] LOOP
        PERFORM app.save_item_value(i, p, '5', '');
    END LOOP;
    PERFORM app.dict_add_attribute_version(t.aid('OLD_BAD'), 1, t.adef('Narrower', 'count', '{"min_value": 10}'));
    PERFORM t.succeeds(t.status(i, 'V', 'verified'), 'verify an old value outside the new range');
    PERFORM t.succeeds(t.status(i, 'J', 'rejected'), 'reject an old value outside the new range');
    PERFORM t.succeeds(t.status(i, 'N', 'needs_review'), 'send back an old value outside the new range');
    PERFORM t.chk(t.entry(i, 'V') ->> 'status' = 'verified' AND t.entry(i, 'J') ->> 'status' = 'rejected'
              AND t.entry(i, 'V') ->> 'value' = '5' AND t.entry(i, 'J') ->> 'value' = '5', 'old values are kept');
    PERFORM t.err(t.status(i, 'J', 'submitted'), 'P0400', 'invalid_value', 'resubmit a rejected bad value');
    PERFORM t.err(t.status(i, 'N', 'submitted'), 'P0400', 'invalid_value', 'resubmit a sent-back bad value');
    PERFORM t.err(t.save(i, 'N', '5'), 'P0400', 'invalid_value', 'save the old bad value again');
    PERFORM t.succeeds(t.save(i, 'NEW', '11'), 'a good value beside old bad ones');
    PERFORM t.succeeds(t.save(i, 'D', '12'), 'replace a bad value with a good one');
    RESET ROLE;
    PERFORM t.err(format('UPDATE public.data_items SET entries = (SELECT jsonb_agg(CASE WHEN e ->> ''period'' = ''N'' THEN e || ''{"status": "draft"}'' ELSE e END) FROM jsonb_array_elements(entries) e) WHERE id = %L', i),
                  'P0400', 'invalid_value', 'a bad value moves to draft');

    -- a value of the wrong kind from before the check
    PERFORM t.act(t.u('a'));
    i := t.typed('OLD_WORD', 'count', 'count');
    RESET ROLE;
    SET LOCAL session_replication_role = replica;
    EXECUTE t.direct(i, 'V', 'about ten');
    EXECUTE t.direct(i, 'J', '1,000');
    SET LOCAL session_replication_role = origin;
    PERFORM t.act(t.u('a'));
    PERFORM t.succeeds(t.status(i, 'V', 'verified'), 'verify an old word in a count');
    PERFORM t.succeeds(t.status(i, 'J', 'rejected'), 'reject an old 1,000 in a count');
    PERFORM t.succeeds(t.save(i, 'NEW', '1'), 'a good value beside old words');
    PERFORM t.chk(t.entry(i, 'V') ->> 'value' = 'about ten' AND t.entry(i, 'J') ->> 'value' = '1,000', 'old words are not rewritten');
END $$;

-- 3b. Review fix: a note-only or submitter-only change of a value that no longer fits is refused
DO $$
DECLARE i uuid; p text;
BEGIN
    PERFORM t.act(t.u('a'));
    i := t.typed('NOTE_ONLY', 'count', 'count', '{"max_value": 100}');
    FOREACH p IN ARRAY ARRAY['S', 'V', 'J'] LOOP
        PERFORM app.save_item_value(i, p, '50', 'first note');
    END LOOP;
    PERFORM app.dict_add_attribute_version(t.aid('NOTE_ONLY'), 1, t.adef('Lower', 'count', '{"max_value": 10}'));
    PERFORM t.err(t.save(i, 'S', '50', 'another note'), 'P0400', 'invalid_value', 'note-only change of an old value');
    RESET ROLE;
    PERFORM t.err(format('UPDATE public.data_items SET entries = (SELECT jsonb_agg(CASE WHEN e ->> ''period'' = ''S'' THEN e || ''{"evidence": "edited"}'' ELSE e END) FROM jsonb_array_elements(entries) e) WHERE id = %L', i),
                  'P0400', 'invalid_value', 'note-only change, direct');
    PERFORM t.err(format('UPDATE public.data_items SET entries = (SELECT jsonb_agg(CASE WHEN e ->> ''period'' = ''S'' THEN e || jsonb_build_object(''submitted_by'', t.u(''b'')) ELSE e END) FROM jsonb_array_elements(entries) e) WHERE id = %L', i),
                  'P0400', 'invalid_value', 'submitter-only change, direct');
    PERFORM t.act(t.u('b'));
    PERFORM t.err(t.save(i, 'S', '50', 'first note'), 'P0400', 'invalid_value', 'another person saves the same old value');
    PERFORM t.act(t.u('a'));
    PERFORM t.succeeds(t.status(i, 'V', 'verified'), 'verify the old value over the new maximum');
    PERFORM t.succeeds(t.status(i, 'J', 'rejected'), 'reject the old value over the new maximum');
    PERFORM t.chk(t.entry(i, 'V') ->> 'status' = 'verified' AND t.entry(i, 'J') ->> 'status' = 'rejected' AND t.entry(i, 'S') ->> 'status' = 'submitted'
              AND t.entry(i, 'S') ->> 'evidence' = 'first note' AND t.entry(i, 'V') ->> 'value' = '50', 'old entries as expected');
END $$;

-- 3c. Review fix: a huge number is invalid_value, not a numeric overflow
DO $$
DECLARE r record; i uuid;
BEGIN
    FOR r IN SELECT * FROM (VALUES ('HUGE_FREE', '{}'::jsonb), ('HUGE_RANGE', '{"min_value": 0, "max_value": 100}')) AS x (code, lim) LOOP
        PERFORM t.act(t.u('a'));
        i := t.typed(r.code, 'amount', 'rupees', r.lim);
        PERFORM t.err(format('SELECT app.submit_entry(''DICTIONARY'', %L, ''t'', ''u'', ''NOW'', repeat(''9'', 200000), '''', ''submitted'')', r.code),
                      'P0400', 'invalid_value', '200000 digits, ' || r.code);
        PERFORM t.err(format('SELECT app.submit_entry(''DICTIONARY'', %L, ''t'', ''u'', ''NOW'', ''-'' || repeat(''9'', 200000) || ''.5'', '''', ''draft'')', r.code),
                      'P0400', 'invalid_value', 'negative 200000 digits, ' || r.code);
        RESET ROLE;
        PERFORM t.err(format('UPDATE public.data_items SET entries = entries || jsonb_build_array(app.new_entry(entries, ''NOW'', repeat(''9'', 200000), '''', ''submitted'')) WHERE id = %L', i),
                      'P0400', 'invalid_value', '200000 digits written directly, ' || r.code);
    END LOOP;
END $$;

-- 4. Evidence: submitted needs it; draft and the admin decisions do not
DO $$
DECLARE i uuid; p text;
BEGIN
    PERFORM t.act(t.u('a'));
    i := t.typed('EVID', 'count', 'count', '{"evidence_required": true}');
    PERFORM t.err(t.save(i, 'S', '1', ''), 'P0400', 'evidence_required', 'submitted without a note');
    PERFORM t.err(t.save(i, 'S', '1', '   '), 'P0400', 'evidence_required', 'submitted with a blank note');
    PERFORM t.err(t.save(i, 'S', '1', E'\n\t'), 'P0400', 'evidence_required', 'submitted with a white-space note');
    PERFORM t.succeeds(t.save(i, 'S', '1', 'ledger'), 'submitted with a note');
    PERFORM t.err('SELECT app.submit_entry(''DICTIONARY'', ''EVID'', ''t'', ''u'', ''X'', ''1'', '''', ''submitted'')', 'P0400', 'evidence_required', 'submit_entry submitted without a note');
    PERFORM t.succeeds('SELECT app.submit_entry(''DICTIONARY'', ''EVID'', ''t'', ''u'', ''D'', ''1'', '''', ''draft'')', 'a draft needs no note');
    PERFORM t.err(t.status(i, 'D', 'submitted'), 'P0400', 'evidence_required', 'a draft without a note is submitted');
    PERFORM t.err(t.save(i, 'D', '2', ''), 'P0400', 'evidence_required', 'a draft is saved as submitted without a note');
    PERFORM t.err(t.save(i, 'S', '1', ''), 'P0400', 'evidence_required', 'the note of a submitted value is removed');
    RESET ROLE;
    PERFORM t.succeeds(t.direct(i, 'E1', '1', 'verified'), 'a verified entry needs no note');
    PERFORM t.succeeds(t.direct(i, 'E2', '1', 'rejected'), 'a rejected entry needs no note');
    PERFORM t.succeeds(t.direct(i, 'E3', '1', 'needs_review'), 'a needs_review entry needs no note');
    PERFORM t.succeeds(t.direct(i, 'E4', '1', 'draft'), 'a draft entry needs no note');
    PERFORM t.err(t.direct(i, 'E5', '1', 'submitted'), 'P0400', 'evidence_required', 'a submitted entry written directly');

    -- values saved before evidence was required
    PERFORM t.act(t.u('a'));
    i := t.typed('EVID_LATE', 'count', 'count');
    FOREACH p IN ARRAY ARRAY['V', 'J', 'N'] LOOP
        PERFORM app.save_item_value(i, p, '1', '');
    END LOOP;
    PERFORM app.dict_add_attribute_version(t.aid('EVID_LATE'), 1, t.adef('Now with evidence', 'count', '{"evidence_required": true}'));
    PERFORM t.succeeds(t.status(i, 'V', 'verified'), 'verify without a note');
    PERFORM t.succeeds(t.status(i, 'J', 'rejected'), 'reject without a note');
    PERFORM t.succeeds(t.status(i, 'N', 'needs_review'), 'send back without a note');
    PERFORM t.err(t.status(i, 'N', 'submitted'), 'P0400', 'evidence_required', 'resubmit without a note');
END $$;

-- 5. Order of refusals: item_inactive, item_frozen, verified_value_locked, invalid_value, evidence_required
DO $$
DECLARE i uuid; bad text; bad2 text; v uuid; n uuid;
BEGIN
    PERFORM t.act(t.u('a'));
    i := t.typed('ORDER_ALL', 'count', 'count', '{"evidence_required": true}');
    PERFORM app.save_item_value(i, 'V', '1', 'note');
    EXECUTE t.status(i, 'V', 'verified');
    PERFORM app.save_item_value(i, 'N', '1', 'note');
    v := t.eid(i, 'V'); n := t.eid(i, 'N');
    -- entry v / n changed to a bad value, submitted, without a note
    bad := format('UPDATE public.data_items SET entries = (SELECT jsonb_agg(CASE WHEN e ->> ''id'' = %L THEN e || ''{"value": "x", "evidence": "", "status": "submitted"}'' ELSE e END) FROM jsonb_array_elements(entries) e) WHERE id = %L', v, i);
    bad2 := replace(bad, v::text, n::text);
    RESET ROLE;
    UPDATE public.data_items SET active = false, entries_frozen = true WHERE id = i;
    PERFORM t.err(bad, 'P0409', 'item_inactive', 'order: inactive before everything');
    PERFORM t.act(t.u('a'));
    PERFORM t.err('SELECT app.submit_entry(''DICTIONARY'', ''ORDER_ALL'', ''t'', ''u'', ''X'', ''x'', '''', ''submitted'')', 'P0409', 'item_inactive', 'order: submit on an inactive frozen item');
    RESET ROLE;
    UPDATE public.data_items SET active = true WHERE id = i;
    PERFORM t.err(bad, 'P0409', 'item_frozen', 'order: frozen before verified, value and evidence');
    PERFORM t.act(t.u('a'));
    PERFORM t.err(t.save(i, 'N', 'x', ''), 'P0409', 'item_frozen', 'order: save on a frozen item');
    RESET ROLE;
    UPDATE public.data_items SET entries_frozen = false WHERE id = i;
    PERFORM t.err(bad, 'P0409', 'verified_value_locked', 'order: verified before value and evidence');
    PERFORM t.err(bad2, 'P0400', 'invalid_value', 'order: value before evidence');
    PERFORM t.act(t.u('a'));
    PERFORM t.err(t.save(i, 'N', 'x', ''), 'P0400', 'invalid_value', 'order: value before evidence, save');
    PERFORM t.err(t.save(i, 'N', '2', ''), 'P0400', 'evidence_required', 'order: evidence last');
END $$;

-- 6. One code space
DO $$
BEGIN
    PERFORM t.act(t.u('a'));
    PERFORM t.mk_attr('SPACE_ATTR'), t.mk_attr('SPACE_OTHER');
    PERFORM app.dict_save_derived(NULL, 'SPACE_DER', NULL, t.ddef('Space'), '[]');
    PERFORM t.err('SELECT t.mk_attr(''SPACE_DER'')', 'P0409', 'duplicate_code', 'attribute with a derived code');
    PERFORM t.err('SELECT app.dict_save_derived(NULL, ''SPACE_ATTR'', NULL, t.ddef(''x y''), ''[]'')', 'P0409', 'duplicate_code', 'derived value with an attribute code');
    PERFORM t.err('SELECT app.dict_rename_attribute_code(t.aid(''SPACE_OTHER''), ''SPACE_DER'')', 'P0409', 'duplicate_code', 'rename onto a derived code');
    PERFORM app.dict_set_derived_active(t.did('SPACE_DER'), false);
    PERFORM app.dict_set_attribute_active(t.aid('SPACE_ATTR'), false);
    PERFORM t.err('SELECT t.mk_attr(''SPACE_DER'')', 'P0409', 'duplicate_code', 'a deactivated derived value keeps its code');
    PERFORM t.err('SELECT app.dict_save_derived(NULL, ''SPACE_ATTR'', NULL, t.ddef(''x y''), ''[]'')', 'P0409', 'duplicate_code', 'a deactivated attribute keeps its code');
    PERFORM app.dict_rename_attribute_code(t.aid('SPACE_OTHER'), 'SPACE_RENAMED');
    PERFORM t.err('SELECT app.dict_save_derived(NULL, ''SPACE_RENAMED'', NULL, t.ddef(''x y''), ''[]'')', 'P0409', 'duplicate_code', 'derived value with a renamed code');
    PERFORM t.succeeds('SELECT app.dict_save_derived(NULL, ''SPACE_OTHER'', NULL, t.ddef(''Freed''), ''[]'')', 'a code freed by a rename');
    RESET ROLE;
    PERFORM t.err('INSERT INTO public.attributes (code) VALUES (''SPACE_DER'')', 'P0409', 'duplicate_code', 'direct attribute with a derived code');
    PERFORM t.err('INSERT INTO public.derived_values (code) VALUES (''SPACE_ATTR'')', 'P0409', 'duplicate_code', 'direct derived value with an attribute code');
    PERFORM t.err('UPDATE public.attributes SET code = ''SPACE_DER'' WHERE code = ''SPACE_RENAMED''', 'P0409', 'duplicate_code', 'direct rename onto a derived code');
END $$;

-- 7. Typing a calculated value
CREATE FUNCTION t.typing(p_framework text, p_code text) RETURNS text LANGUAGE sql AS $$
    SELECT format('SELECT app.submit_entry(%L, %L, ''t'', ''u'', ''NOW'', ''1'', '''', ''submitted'')', p_framework, p_code) $$;
CREATE FUNCTION t.typed_is(p_framework text, p_code text, p_detail text, p_label text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE s text := CASE p_detail WHEN 'calculated_value' THEN 'P0409' ELSE 'P0404' END;
BEGIN
    PERFORM t.act(t.u('a'));
    PERFORM t.err(t.typing(p_framework, p_code), s, p_detail, p_label);
    RESET ROLE;
    PERFORM t.err(format('INSERT INTO public.data_items (framework, code, title) VALUES (%L, %L, ''t'')', p_framework, p_code), s, p_detail, p_label || ', direct');
END $$;
DO $$
DECLARE d uuid; fa uuid; v uuid; v2 uuid; fc text;
BEGIN
    PERFORM t.act(t.u('a'));
    PERFORM app.dict_save_college_profile('College', NULL, NULL, 'university');
    d := app.dict_save_derived(NULL, 'CALC_DER', NULL, t.ddef('Calculated'), '[]');
    PERFORM t.mk_attr('CALC_ATTR');
    FOREACH fc IN ARRAY ARRAY['FMT_CUR', 'FMT_DRAFT', 'FMT_OLD', 'FMT_RET', 'GOVERNANCE'] LOOP
        fa := app.dict_save_format(NULL, fc, fc, true);
        v := app.dict_create_format_version(fa, '2025', 'university', NULL);
        PERFORM app.dict_save_mappings(v, jsonb_build_array(
            t.map(NULL, d, NULL, fc || '.D'), t.map(t.aid('CALC_ATTR'), NULL, NULL, fc || '.A'),
            t.map(NULL, d, NULL, 'GOV-03')));
        IF fc <> 'FMT_DRAFT' THEN
            PERFORM app.dict_publish_format_version(v, fc <> 'FMT_OLD');
        END IF;
        IF fc = 'FMT_RET' THEN
            PERFORM app.dict_retire_format_version(v);
        END IF;
    END LOOP;
    RESET ROLE;

    PERFORM t.typed_is('NAAC', 'CALC_DER', 'calculated_value', 'a derived value code');
    PERFORM t.typed_is('DICTIONARY', 'CALC_DER', 'calculated_value', 'a derived value code as a DICTIONARY item');
    PERFORM t.typed_is('FMT_CUR', 'FMT_CUR.D', 'calculated_value', 'a code mapped to a derived value');
    PERFORM t.typed_is('NAAC', 'FMT_CUR.D', 'unknown_item', 'the mapped code under another framework');
    PERFORM t.typed_is('FMT_CUR', 'FMT_CUR.A', 'unknown_item', 'a code mapped to an attribute');
    PERFORM t.typed_is('FMT_CUR', 'NO-SUCH', 'unknown_item', 'an unknown code');
    PERFORM t.typed_is('FMT_DRAFT', 'FMT_DRAFT.D', 'unknown_item', 'mapped in a draft only');
    PERFORM t.typed_is('FMT_OLD', 'FMT_OLD.D', 'unknown_item', 'mapped in a published version that is not current');
    PERFORM t.typed_is('FMT_RET', 'FMT_RET.D', 'unknown_item', 'mapped in a retired version');

    PERFORM t.act(t.u('a'));
    PERFORM t.succeeds(t.typing('GOVERNANCE', 'GOV-03'), 'an existing item still takes values although its code is mapped to a derived value');
END $$;

-- 8. Mapping an old item: item_already_linked before unit_mismatch
DO $$
DECLARE free uuid; linked uuid;
BEGIN
    PERFORM t.act(t.u('a'));
    free := t.itm('AQ-6.5', 'AQAR');        -- unit cycles
    linked := t.itm('GOV-03', 'GOVERNANCE'); -- unit meetings, has values
    PERFORM app.dict_save_unit(NULL, 'meetings', false, true);
    PERFORM t.mk_attr('MAP_MEET', 'meetings'), t.mk_attr('MAP_COUNT');
    PERFORM t.err(format('SELECT app.dict_map_item(%L, t.aid(''MAP_COUNT''))', free), 'P0409', 'unit_mismatch', 'free item, different unit, no values');
    -- GOV-03 still holds the submitted 'about 1,000' of section 1: rejecting it unblocks the mapping
    PERFORM t.err(format('SELECT app.dict_map_item(%L, t.aid(''MAP_MEET''))', linked), 'P0409', 'values_do_not_fit', 'a word waiting on an item mapped to a count');
    EXECUTE t.status(linked, 'P', 'rejected');
    PERFORM app.dict_map_item(linked, t.aid('MAP_MEET'));
    PERFORM t.chk(t.entry(linked, 'P') ->> 'value' = 'about 1,000', 'the rejected value is kept as it was');
    PERFORM t.err(format('SELECT app.dict_map_item(%L, t.aid(''MAP_COUNT''))', linked), 'P0409', 'item_already_linked', 'item already linked, and units differ');
    PERFORM t.err(format('SELECT app.dict_map_item(%L, t.aid(''MAP_MEET''))', free), 'P0409', 'item_already_linked', 'attribute already has a used item, and units differ');
END $$;

-- 9. Mapping checks the values already there (values_do_not_fit), after unit_mismatch
RESET ROLE;
-- p_sql must succeed; what it did is undone.
CREATE FUNCTION t.would(p_sql text, p_label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    BEGIN
        EXECUTE p_sql;
        RAISE EXCEPTION 'undo' USING ERRCODE = 'P0998';
    EXCEPTION
        WHEN SQLSTATE 'P0998' THEN NULL;
        WHEN OTHERS THEN PERFORM t.chk(false, format('%s: %s %s', p_label, SQLSTATE, SQLERRM));
    END;
END $$;
-- Replaces the entries of an item with values from before it had an attribute (triggers off).
-- Each is {"value", "status"} and optionally {"was_verified"}. Call as the table owner.
CREATE FUNCTION t.hold(p_item uuid, p_entries jsonb) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    SET LOCAL session_replication_role = replica;
    UPDATE public.data_items SET entries = (
        SELECT jsonb_agg(app.new_entry('[]', 'P' || e.n, e.j ->> 'value', '', e.j ->> 'status')
                         || (e.j - 'value' - 'status') ORDER BY e.n)
          FROM jsonb_array_elements(p_entries) WITH ORDINALITY AS e (j, n)) WHERE id = p_item;
    SET LOCAL session_replication_role = origin;
END $$;

DO $$
DECLARE i uuid; q text; wrong text; st text; v text; r record; before jsonb;
BEGIN
    PERFORM t.act(t.u('a'));
    i := t.itm('AQ-6.5', 'AQAR');        -- unit cycles, not linked
    PERFORM app.dict_save_unit(NULL, 'cycles', false, true);
    PERFORM app.dict_create_attribute('FIT_COUNT', t.adef('Fit', 'cycles', '{"min_value": 2, "max_value": 100, "evidence_required": true}'));
    -- the current version counts, not the first one
    PERFORM app.dict_add_attribute_version(t.aid('FIT_COUNT'), 1, t.adef('Fit', 'cycles', '{"min_value": 2, "max_value": 10, "evidence_required": true}'));
    q := format('SELECT app.dict_map_item(%L, t.aid(''FIT_COUNT''))', i);

    FOREACH v IN ARRAY ARRAY['about five', '1,000', '2.5', '1', '50'] LOOP
        FOREACH st IN ARRAY ARRAY['submitted', 'draft', 'needs_review'] LOOP
            RESET ROLE;
            PERFORM t.hold(i, jsonb_build_array(jsonb_build_object('value', v, 'status', st)));
            PERFORM t.act(t.u('a'));
            PERFORM t.err(q, 'P0409', 'values_do_not_fit', format('%s value %s blocks mapping', st, v));
        END LOOP;
        FOR r IN SELECT * FROM (VALUES ('rejected', '{"status": "rejected"}'::jsonb), ('verified', '{"status": "verified"}'),
                                       ('verified, marked', '{"status": "verified", "was_verified": true}'),
                                       ('needs_review, was verified', '{"status": "needs_review", "was_verified": true}'),
                                       ('rejected, was verified', '{"status": "rejected", "was_verified": true}')) AS x (label, j) LOOP
            RESET ROLE;
            PERFORM t.hold(i, jsonb_build_array(r.j || jsonb_build_object('value', v)));
            PERFORM t.act(t.u('a'));
            PERFORM t.would(q, format('%s value %s does not block', r.label, v));
        END LOOP;
    END LOOP;

    -- values that fit never block, in any status, and evidence notes are not looked at
    RESET ROLE;
    PERFORM t.hold(i, '[{"value": "2", "status": "submitted"}, {"value": "10", "status": "draft"}, {"value": "5", "status": "needs_review"}]');
    PERFORM t.act(t.u('a'));
    PERFORM t.would(q, 'fitting values without evidence notes');
    -- one bad value among good and ignored ones is enough
    RESET ROLE;
    PERFORM t.hold(i, '[{"value": "5", "status": "submitted"}, {"value": "x", "status": "rejected"}, {"value": "y", "status": "verified"}, {"value": "11", "status": "draft"}]');
    PERFORM t.act(t.u('a'));
    PERFORM t.err(q, 'P0409', 'values_do_not_fit', 'one bad value among others');

    -- order: unit_mismatch and item_already_linked come first
    PERFORM t.mk_attr('FIT_OTHER', 'count');
    PERFORM t.err(format('SELECT app.dict_map_item(%L, t.aid(''FIT_OTHER''))', i), 'P0409', 'unit_mismatch', 'order: unit before values');
    PERFORM t.err(format('SELECT app.dict_map_item(%L, t.aid(''MAP_MEET''))', i), 'P0409', 'item_already_linked', 'order: linked before unit and values');

    -- rejecting through the application unblocks
    wrong := 'SELECT app.submit_entry(''AQAR'', ''AQ-6.5'', ''t'', ''u'', ''NOW'', ''many'', '''', ''submitted'')';
    RESET ROLE;
    PERFORM t.hold(i, '[{"value": "3", "status": "submitted"}]');
    PERFORM t.act(t.u('a'));
    EXECUTE wrong;
    PERFORM t.err(q, 'P0409', 'values_do_not_fit', 'a new bad value blocks');
    EXECUTE t.status(i, 'NOW', 'needs_review');
    PERFORM t.err(q, 'P0409', 'values_do_not_fit', 'sending it back does not unblock');
    EXECUTE t.status(i, 'NOW', 'rejected');
    PERFORM t.would(q, 'rejecting it unblocks');

    -- correcting through the application unblocks
    EXECUTE wrong;
    PERFORM t.err(q, 'P0409', 'values_do_not_fit', 'another bad value blocks');
    PERFORM app.save_item_value(i, 'NOW', '4', '');
    before := (SELECT entries FROM public.data_items WHERE id = i);
    PERFORM t.succeeds(q, 'correcting it unblocks');
    PERFORM t.chk((SELECT attribute_id = t.aid('FIT_COUNT') AND entries = before FROM public.data_items WHERE id = i),
                  'mapped, and no entry rewritten');
END $$;

SELECT t.done() \g (format=unaligned tuples_only=on)
ROLLBACK;
