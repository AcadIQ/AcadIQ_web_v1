-- =============================================================================
-- Sends db/module1_run_in_supabase.sql as ONE query, as the Supabase SQL Editor does
-- (psql -f would send it statement by statement).
-- Variables: FILE, DEPLOYER, HOST, PORT. Needs a database with 0001 and live_state_seed.sql.
-- =============================================================================
\set ON_ERROR_STOP on
CREATE EXTENSION IF NOT EXISTS dblink;
\lo_import :FILE
SELECT convert_from(lo_get(:LASTOID), 'UTF8') AS sql \gset
\lo_unlink :LASTOID

SELECT set_config('t.paste', :'sql', false) AS unused \gset
SELECT dblink_connect('editor', format('host=%s port=%s dbname=%s user=%s', :'HOST', :'PORT', current_database(), current_user));
SELECT dblink_exec('editor', format('SET ROLE %I', :'DEPLOYER'));

-- An error at the very end leaves nothing behind.
DO $$
DECLARE v_failed boolean := false;
BEGIN
    BEGIN
        PERFORM * FROM dblink('editor', regexp_replace(current_setting('t.paste'), '\nCOMMIT;\r?\n', E'\nSELECT 1/0;\nCOMMIT;\n'))
            AS r (result text, active_admins bigint, users bigint, ownership_items bigint);
    EXCEPTION WHEN division_by_zero THEN v_failed := true;
    END;
    PERFORM t.ok(v_failed, 'the broken paste fails');
END $$;
SELECT dblink_exec('editor', 'ROLLBACK');
SELECT t.ok(to_regclass('public.submissions') IS NULL AND to_regclass('public.password_reset_tokens') IS NULL
        AND to_regclass('public.ownership_items') IS NULL, 'a failed paste changes nothing');

-- The real paste, twice.
SELECT t.ok(result = 'Module 1 is installed', 'paste 1') FROM dblink('editor', current_setting('t.paste'))
    AS r (result text, active_admins bigint, users bigint, ownership_items bigint);
SELECT t.ok(result = 'Module 1 is installed', 'paste 2') FROM dblink('editor', current_setting('t.paste'))
    AS r (result text, active_admins bigint, users bigint, ownership_items bigint);
SELECT dblink_disconnect('editor');

SELECT t.ok((SELECT count(*) FROM public.ownership_items) = 17, '17 items'),
       t.ok((SELECT count(*) FROM public.submissions) = 0, 'no sample figures');
