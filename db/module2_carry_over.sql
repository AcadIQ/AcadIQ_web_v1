-- =============================================================================
-- Module 2 carry-over of the data_items that were there before the dictionary.
-- Run once, after module2.sql. Running it again changes nothing.
-- Nothing is deleted. Contract: docs/module2-contract.md, section 8.3.
--
-- To see the report alone, select and run only the first statement. The SQL Editor shows
-- the result of the last statement: what was done, per item.
--
--   no assignments ever and no entries   -> switched off (active = false)
--   unit %, percent or ratio             -> takes no new values (entries_frozen = true)
--   verified entries                     -> marked was_verified
--   everything else                      -> unchanged; an admin maps it (app.dict_map_item)
-- =============================================================================

-- 1. Report. Changes nothing.
SELECT i.framework, i.code, i.unit,
       jsonb_array_length(i.owners)  AS assignments,
       jsonb_array_length(i.entries) AS entries,
       concat_ws(', ',
           CASE WHEN i.owners = '[]' AND i.entries = '[]' AND i.active
                 AND COALESCE((SELECT l.action FROM public.activity_log l
                     WHERE l.target_type = 'data_item' AND l.target_id = i.id::text
                       AND l.action IN ('migration.item_deactivated', 'migration.item_restored')
                     ORDER BY l.id DESC LIMIT 1), '') <> 'migration.item_deactivated' THEN 'deactivate' END,
           CASE WHEN lower(btrim(i.unit)) IN ('%', 'percent', 'ratio') AND NOT i.entries_frozen THEN 'freeze' END,
           CASE WHEN EXISTS (SELECT 1 FROM jsonb_array_elements(i.entries) AS e (j)
                              WHERE e.j ->> 'status' = 'verified' AND e.j -> 'was_verified' IS NULL)
                THEN 'mark verified entries' END) AS planned_action
  FROM public.data_items i
 WHERE i.attribute_id IS NULL AND i.framework <> 'DICTIONARY'
 ORDER BY i.framework, i.code;

-- 2. Actions, each with its old value in activity_log.
BEGIN;

SET LOCAL lock_timeout = '10s';

DO $$
DECLARE
    r        public.data_items%ROWTYPE;
    v_marked jsonb;
BEGIN
    FOR r IN SELECT i.* FROM public.data_items i
              WHERE i.attribute_id IS NULL AND i.framework <> 'DICTIONARY'
              ORDER BY i.id FOR UPDATE
    LOOP
        IF r.owners = '[]' AND r.entries = '[]' AND r.active
           AND COALESCE((SELECT l.action FROM public.activity_log l
                     WHERE l.target_type = 'data_item' AND l.target_id = r.id::text
                       AND l.action IN ('migration.item_deactivated', 'migration.item_restored')
                     ORDER BY l.id DESC LIMIT 1), '') <> 'migration.item_deactivated' THEN
            UPDATE public.data_items i SET active = false WHERE i.id = r.id;
            INSERT INTO public.activity_log (action, target_type, target_id, detail)
            VALUES ('migration.item_deactivated', 'data_item', r.id::text, jsonb_build_object('old_active', true));
        END IF;

        IF lower(btrim(r.unit)) IN ('%', 'percent', 'ratio') AND NOT r.entries_frozen THEN
            UPDATE public.data_items i SET entries_frozen = true WHERE i.id = r.id;
            INSERT INTO public.activity_log (action, target_type, target_id, detail)
            VALUES ('migration.item_frozen', 'data_item', r.id::text, jsonb_build_object('old_entries_frozen', false));
        END IF;

        SELECT jsonb_agg(e.j -> 'id') INTO v_marked
          FROM jsonb_array_elements(r.entries) AS e (j)
         WHERE e.j ->> 'status' = 'verified' AND e.j -> 'was_verified' IS NULL;
        IF v_marked IS NOT NULL THEN
            UPDATE public.data_items i
               SET entries = (SELECT jsonb_agg(CASE WHEN e.j ->> 'status' = 'verified'
                                                    THEN e.j || '{"was_verified": true}' ELSE e.j END ORDER BY e.n)
                                FROM jsonb_array_elements(i.entries) WITH ORDINALITY AS e (j, n))
             WHERE i.id = r.id;
            INSERT INTO public.activity_log (action, target_type, target_id, detail)
            VALUES ('migration.entries_marked_verified', 'data_item', r.id::text, jsonb_build_object('entry_ids', v_marked));
        END IF;
    END LOOP;
END $$;

COMMIT;

-- 3. What was done.
SELECT i.framework, i.code, i.unit, l.action, l.detail, l.at
  FROM public.activity_log l
  JOIN public.data_items i ON i.id::text = l.target_id
 WHERE l.target_type = 'data_item' AND l.action LIKE 'migration.%'
 ORDER BY i.framework, i.code, l.id;
