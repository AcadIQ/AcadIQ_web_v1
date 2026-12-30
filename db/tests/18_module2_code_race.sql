-- =============================================================================
-- Module 2, contract 8b: one code space, safe against two writes at once. Two real
-- sessions (dblink). Commits data, so it runs last in its database. Needs HOST, PORT.
-- =============================================================================
\ir 10_module2_helpers.sql
\getenv pgpassword PGPASSWORD
\if :{?pgpassword}
\else
\set pgpassword ''
\endif
SET check_function_bodies = on;

CREATE EXTENSION IF NOT EXISTS dblink SCHEMA t;
SET search_path = public, t;
CREATE TABLE t.cfg AS
SELECT format('host=%s port=%s user=%s dbname=%s', :'HOST', :'PORT', current_user, current_database())
       || CASE WHEN :'pgpassword' <> '' THEN format(' password=''%s''', replace(replace(:'pgpassword', '\', '\\'), '''', '\''')) ELSE '' END AS conn;

-- One session writes p_one and stays open; the other writes p_two and must end in duplicate_code.
CREATE FUNCTION t.race(p_one text, p_two text, p_label text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
    v_conn text := (SELECT conn FROM t.cfg);
    v_pid  int;
    v_two  text := 'success';
BEGIN
    PERFORM dblink_connect('one', v_conn), dblink_connect('two', v_conn);
    PERFORM dblink_exec('one', 'BEGIN'), dblink_exec('two', 'BEGIN');
    SELECT v INTO v_pid FROM dblink('two', 'SELECT pg_backend_pid()') AS x (v int);
    PERFORM dblink_exec('one', p_one);
    PERFORM dblink_send_query('two', p_two);
    FOR n IN 1 .. 200 LOOP
        EXIT WHEN cardinality(pg_blocking_pids(v_pid)) > 0;
        PERFORM pg_sleep(0.01);
    END LOOP;
    PERFORM dblink_exec('one', 'COMMIT');
    BEGIN
        PERFORM * FROM dblink_get_result('two') AS x (v text);
        PERFORM * FROM dblink_get_result('two') AS x (v text);
        PERFORM dblink_exec('two', 'COMMIT');
    EXCEPTION WHEN OTHERS THEN
        v_two := SQLSTATE;
    END;
    PERFORM dblink_disconnect('one'), dblink_disconnect('two');
    PERFORM t.chk(v_two = 'P0409', format('%s: second session got %s, wanted P0409', p_label, v_two));
END $$;

DO $$
BEGIN
    PERFORM t.race('INSERT INTO public.attributes (code) VALUES (''RACE_ONE'')',
                   'INSERT INTO public.derived_values (code) VALUES (''RACE_ONE'')', 'attribute first');
    PERFORM t.race('INSERT INTO public.derived_values (code) VALUES (''RACE_TWO'')',
                   'INSERT INTO public.attributes (code) VALUES (''RACE_TWO'')', 'derived value first');
    PERFORM t.chk((SELECT count(*) = 2 FROM (SELECT code FROM public.attributes UNION ALL SELECT code FROM public.derived_values) x
                    WHERE code IN ('RACE_ONE', 'RACE_TWO')), 'each raced code exists once');
END $$;
SELECT t.done() \g (format=unaligned tuples_only=on)
