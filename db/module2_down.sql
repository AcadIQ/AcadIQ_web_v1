-- =============================================================================
-- Removes Module 2. Meant for before real use: the dictionary content is lost.
-- Stops, changing nothing, if any DICTIONARY item has entered values.
-- No data_items row and no entry is deleted. The module1.sql change stays.
-- One transaction. Safe to run again. Contract: docs/module2-contract.md, section 8.4.
-- =============================================================================

BEGIN;

SET LOCAL lock_timeout = '10s';

DO $$
DECLARE
    v_table    text;
    v_function text;
BEGIN
    IF to_regclass('public.attributes') IS NULL THEN
        RETURN;
    END IF;

    LOCK TABLE public.data_items IN ACCESS EXCLUSIVE MODE;
    IF EXISTS (SELECT 1 FROM public.data_items i WHERE i.framework = 'DICTIONARY' AND i.entries <> '[]') THEN
        RAISE EXCEPTION 'Values have been entered on dictionary items. Module 2 was not removed.';
    END IF;

    -- Switch back on what the carry-over switched off.
    WITH last AS (
        SELECT DISTINCT ON (l.target_id) l.target_id, l.action, l.detail
          FROM public.activity_log l
         WHERE l.target_type = 'data_item' AND l.action IN ('migration.item_deactivated', 'migration.item_restored')
         ORDER BY l.target_id, l.id DESC
    ),
    restored AS (
        UPDATE public.data_items i
           SET active = (last.detail ->> 'old_active')::boolean
          FROM last
         WHERE last.target_id = i.id::text AND last.action = 'migration.item_deactivated' AND NOT i.active
        RETURNING i.id
    )
    INSERT INTO public.activity_log (action, target_type, target_id)
    SELECT 'migration.item_restored', 'data_item', restored.id::text FROM restored;

    WITH off AS (
        UPDATE public.data_items i SET active = false WHERE i.framework = 'DICTIONARY' AND i.active
        RETURNING i.id
    )
    INSERT INTO public.activity_log (action, target_type, target_id, detail)
    SELECT 'migration.dictionary_item_deactivated', 'data_item', off.id::text, jsonb_build_object('old_active', true) FROM off;

    DROP TRIGGER IF EXISTS trg_data_items_dict_entries ON public.data_items;
    DROP TRIGGER IF EXISTS trg_data_items_dict_new_item ON public.data_items;
    ALTER TABLE public.data_items
        DROP COLUMN IF EXISTS attribute_id,
        DROP COLUMN IF EXISTS entries_frozen;
    COMMENT ON COLUMN public.data_items.entries IS 'Entered values: id, period, value, evidence, status, review_note, submitted_by, created_at, updated_at, verified_by, verified_at.';

    -- Referring tables first. The policies and table triggers go with them.
    FOREACH v_table IN ARRAY ARRAY['formula_parameters', 'formula_versions', 'formulas', 'format_mappings',
        'framework_nodes', 'format_versions', 'formats', 'derived_value_inputs', 'derived_value_versions',
        'derived_values', 'attribute_versions', 'attributes', 'attribute_groups', 'units', 'college_profile']
    LOOP
        EXECUTE format('DROP TABLE IF EXISTS public.%I', v_table);
    END LOOP;

    FOR v_function IN
        SELECT p.oid::regprocedure::text FROM pg_proc p
         WHERE p.pronamespace = 'app'::regnamespace AND p.proname LIKE 'dict\_%'
    LOOP
        EXECUTE format('DROP FUNCTION %s', v_function);
    END LOOP;
END $$;

COMMIT;

SELECT 'Module 2 is removed' AS result;
