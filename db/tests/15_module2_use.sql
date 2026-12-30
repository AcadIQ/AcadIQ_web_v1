-- Some dictionary use before module2_down.sql: an attribute, its empty item, a mapped old item.
\ir 10_module2_helpers.sql
BEGIN;
SELECT set_config('app.user_id', t.u('a')::text, true) \g (format=unaligned tuples_only=on)
DO $$
BEGIN
    PERFORM t.act(t.u('a'));
    PERFORM app.dict_save_unit(NULL, 'papers', false, true);
    PERFORM t.mk_attr('ATTR_DOWN'), t.mk_attr('ATTR_DOWN2', 'papers');
    PERFORM app.dict_map_item((SELECT id FROM public.data_items WHERE code = 'RP-PU'), t.aid('ATTR_DOWN2'));
    RESET ROLE;
END $$;
COMMIT;
