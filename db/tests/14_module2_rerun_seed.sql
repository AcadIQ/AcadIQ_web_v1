-- =============================================================================
-- Committed data in a Module 2 database, then a copy of its state. The runner
-- re-runs the scripts and 14_module2_rerun_check.sql compares.
-- =============================================================================
\ir 10_module2_helpers.sql

BEGIN;
SELECT t.make_people() \g (format=unaligned tuples_only=on)
SELECT t.make_dictionary() \g (format=unaligned tuples_only=on)
DO $$
BEGIN
    PERFORM t.act(t.u('a'));
    PERFORM t.assign_code('ATTR_X1', 'c', '3', 0, NULL);
    PERFORM app.save_item_value(t.itm('ATTR_X1'), 'NOW', '42', '');
    PERFORM app.verify_item_value(t.itm('ATTR_X1'), 'NOW', (SELECT (entries -> 0 ->> 'updated_at')::timestamptz FROM public.data_items WHERE id = t.itm('ATTR_X1')));
    PERFORM app.save_item_value(t.itm('ATTR_X1'), 'LATER', '43', '');
    RESET ROLE;
END $$;
COMMIT;

-- Everything that must survive: rows of every table, triggers, policies, Module 2 functions and grants.
CREATE VIEW t.state AS
    SELECT 'rows ' || c.relname AS what,
           (xpath('/row/h/text()', query_to_xml(format('SELECT md5(COALESCE(string_agg(to_jsonb(x)::text, '''' ORDER BY to_jsonb(x)::text), '''')) || '':'' || count(*) AS h FROM public.%I x', c.relname), false, true, '')))[1]::text AS v
      FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' AND c.relname <> 'activity_log'
    UNION ALL SELECT 'trigger ' || tgrelid::regclass || '.' || tgname, pg_get_triggerdef(oid) FROM pg_trigger WHERE NOT tgisinternal
    UNION ALL SELECT 'policy ' || tablename || '.' || policyname, concat_ws(' ', cmd, roles::text, qual, with_check) FROM pg_policies WHERE schemaname = 'public'
    UNION ALL SELECT 'function ' || oid::regprocedure, md5(prosrc) || ' ' || COALESCE(proacl::text, '') FROM pg_proc WHERE pronamespace = 'app'::regnamespace
    UNION ALL SELECT 'column ' || table_name || '.' || column_name, data_type || is_nullable FROM information_schema.columns WHERE table_schema = 'public'
    UNION ALL SELECT 'grant ' || table_name || ' ' || grantee, string_agg(privilege_type, ',' ORDER BY privilege_type) FROM information_schema.role_table_grants
               WHERE table_schema = 'public' GROUP BY table_name, grantee;
CREATE TABLE t.before AS SELECT * FROM t.state;
CREATE TABLE t.log_count AS SELECT count(*) AS n, max(id) AS last FROM public.activity_log;
