-- =============================================================================
-- After module2.sql and module2_carry_over.sql. Variable: stage = what was run.
-- =============================================================================
\ir 10_module2_helpers.sql

BEGIN;
SELECT set_config('t.stage', :'stage', true) \g (format=unaligned tuples_only=on)
DO $$
DECLARE s text := current_setting('t.stage') || ': ';
BEGIN
    PERFORM t.chk((SELECT count(*) = 0 FROM t.old o WHERE NOT EXISTS (SELECT 1 FROM public.data_items i WHERE i.id = o.id)), s || 'no row deleted');
    PERFORM t.chk((SELECT count(*) = (SELECT count(*) FROM t.old) FROM public.data_items WHERE framework <> 'DICTIONARY'), s || 'row count unchanged');
    PERFORM t.chk((SELECT count(*) = 0 FROM t.old o JOIN public.data_items i USING (id)
                    WHERE t.sum(i.owners, i.entries) <> t.sum(o.owners, o.entries)
                       OR (i.framework, i.code, i.title, i.unit) IS DISTINCT FROM (o.framework, o.code, o.title, o.unit)),
                  s || 'owners, entries and texts unchanged (checksums)');
    PERFORM t.chk((SELECT count(*) = 0 FROM public.data_items i JOIN t.old o USING (id)
                    WHERE i.active <> (o.owners <> '[]' OR o.entries <> '[]')),
                  s || 'inactive exactly where there were never owners or values');
    PERFORM t.chk((SELECT count(*) = 0 FROM public.data_items i JOIN t.old o USING (id) WHERE i.entries_frozen <> (o.unit IN ('%', 'ratio'))),
                  s || 'frozen exactly the % and ratio rows');
    PERFORM t.chk((SELECT count(*) = 0 FROM public.data_items i JOIN t.old o USING (id) WHERE i.attribute_id IS NOT NULL), s || 'nothing mapped');
    PERFORM t.chk((SELECT count(*) = 2 FROM public.data_items i, jsonb_array_elements(i.entries) e
                    WHERE e ->> 'status' = 'verified' AND (e ->> 'was_verified')::boolean), s || 'verified entries are marked');
    PERFORM t.chk((SELECT count(*) = 0 FROM public.data_items i, jsonb_array_elements(i.entries) e
                    WHERE e ->> 'status' <> 'verified' AND (e ->> 'was_verified')::boolean), s || 'other entries are not marked');
    PERFORM t.chk((SELECT count(*) = 0 FROM public.data_items i, jsonb_array_elements(i.entries) e WHERE e ? 'attribute_version_id'),
                  s || 'old entries get no attribute_version_id');
    -- every change is logged with the old value
    PERFORM t.chk((SELECT count(*) = 0 FROM public.data_items i JOIN t.old o USING (id)
                    WHERE (i.active <> o.active OR i.entries_frozen)
                      AND NOT EXISTS (SELECT 1 FROM public.activity_log l WHERE l.action LIKE 'migration.%' AND l.target_id = i.id::text)),
                  s || 'a migration.* row for each changed item');
    PERFORM t.chk(NOT EXISTS (SELECT 1 FROM public.activity_log WHERE action LIKE 'migration.%' AND (detail::text LIKE '%@test.example%' OR email IS NOT NULL)),
                  s || 'no emails in migration rows');

    PERFORM t.act(t.u('a'));
    PERFORM t.err('SELECT app.save_item_value((SELECT id FROM public.data_items WHERE code = ''2.4.2''), ''P2'', ''81'', '''')', 'P0409', 'item_frozen', s || 'no value on a % row');
    PERFORM app.verify_item_value((SELECT id FROM public.data_items WHERE code = '2.4.2'), 'P2',
        (SELECT max(updated_at) FROM app.v_entries WHERE code = '2.4.2' AND period = 'P2'));
    RESET ROLE;
END $$;
SELECT t.done() \g (format=unaligned tuples_only=on)
ROLLBACK;
