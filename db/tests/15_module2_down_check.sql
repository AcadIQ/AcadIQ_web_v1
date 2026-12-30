-- =============================================================================
-- After module2_down.sql (contract 8.4).
-- =============================================================================
\ir 10_module2_helpers.sql

BEGIN;
DO $$
BEGIN
    PERFORM t.chk((SELECT string_agg(relname, ',' ORDER BY relname) = 'activity_log,data_items,users' FROM pg_class
                    WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r', 'v', 'm', 'p')), 'down: only the three Module 1 tables');
    PERFORM t.chk(NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'data_items' AND column_name IN ('attribute_id', 'entries_frozen')), 'down: columns dropped');
    PERFORM t.chk(NOT EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace = 'app'::regnamespace AND proname LIKE 'dict%'), 'down: dict_ functions dropped');
    PERFORM t.chk((SELECT count(*) = 0 FROM t.old o WHERE NOT EXISTS (SELECT 1 FROM public.data_items i WHERE i.id = o.id)), 'down: no old row deleted');
    PERFORM t.chk((SELECT count(*) = 2 AND bool_and(NOT active) FROM public.data_items WHERE framework = 'DICTIONARY'), 'down: DICTIONARY items kept and deactivated');
    PERFORM t.chk((SELECT count(*) = 0 FROM t.old o JOIN public.data_items i USING (id) WHERE i.active <> o.active), 'down: active restored');
    PERFORM t.chk((SELECT count(*) = 0 FROM t.old o JOIN public.data_items i USING (id)
                    WHERE t.sum(i.owners, i.entries - 'attribute_version_id') <> t.sum(o.owners, o.entries)), 'down: owners and entries unchanged');
    -- Module 1 works again
    PERFORM t.act(t.u('a'));
    PERFORM app.save_item_value((SELECT id FROM public.data_items WHERE code = '2.4.2'), 'P2', '81', '');
    PERFORM app.submit_entry('NAAC', 'AFTER-DOWN', 't', 'u', 'P1', '1', '', 'draft');
    RESET ROLE;
END $$;
SELECT t.done() \g (format=unaligned tuples_only=on)
ROLLBACK;
