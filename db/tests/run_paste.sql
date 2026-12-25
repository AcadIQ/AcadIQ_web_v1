-- Sends db/module1.sql as ONE query, as the Supabase SQL Editor does. Variables: FILE, DEPLOYER, HOST, PORT.
-- First a copy that fails at the very end (nothing may change), then the real one twice.
\set ON_ERROR_STOP on
\pset format unaligned
\pset tuples_only on
CREATE SCHEMA IF NOT EXISTS t;
CREATE EXTENSION IF NOT EXISTS dblink SCHEMA t;
SET search_path = public, t;
\lo_import :FILE
SELECT convert_from(lo_get(:LASTOID), 'UTF8') AS sql \gset
\lo_unlink :LASTOID
SELECT set_config('t.paste', :'sql', false) AS unused \gset
SELECT dblink_connect('editor', format('host=%s port=%s dbname=%s user=%s', :'HOST', :'PORT', current_database(), current_user));
SELECT dblink_exec('editor', format('SET ROLE %I', :'DEPLOYER'));
DO $$
DECLARE
    v_shape  text := $q$SELECT string_agg(relname, ',' ORDER BY relname) FROM pg_class WHERE relnamespace = 'public'::regnamespace$q$;
    v_before text; v_after text; v_failed boolean := false; r record;
BEGIN
    EXECUTE v_shape INTO v_before;
    BEGIN
        PERFORM * FROM dblink('editor', regexp_replace(current_setting('t.paste'), '\nCOMMIT;\r?\n', E'\nSELECT 1/0;\nCOMMIT;\n'))
            AS x (result text, tables_in_public bigint, active_admins bigint, users bigint, data_items bigint);
    EXCEPTION WHEN division_by_zero THEN v_failed := true;
    END;
    PERFORM dblink_exec('editor', 'ROLLBACK');
    EXECUTE v_shape INTO v_after;
    IF NOT v_failed OR v_before IS DISTINCT FROM v_after THEN RAISE EXCEPTION 'FAILED: a broken paste must change nothing'; END IF;
    FOR n IN 1 .. 2 LOOP
        SELECT * INTO r FROM dblink('editor', current_setting('t.paste'))
            AS x (result text, tables_in_public bigint, active_admins bigint, users bigint, data_items bigint);
        IF r.result <> 'Module 1 is installed' OR r.tables_in_public <> 3 THEN RAISE EXCEPTION 'FAILED: paste %: %', n, r; END IF;
    END LOOP;
END $$;
SELECT dblink_disconnect('editor');
