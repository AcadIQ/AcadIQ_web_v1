-- =============================================================================
-- Two real sessions (dblink) doing the same thing at the same time.
-- Session one keeps its transaction open until session two is seen waiting for it.
-- Commits data, so it runs last. Needs psql variables HOST and PORT.
-- =============================================================================
\ir 00_helpers.sql
\getenv pgpassword PGPASSWORD
\if :{?pgpassword}
\else
\set pgpassword ''
\endif

CREATE EXTENSION IF NOT EXISTS dblink SCHEMA t;
SET search_path = public, t;
CREATE TABLE t.cfg AS
SELECT format('host=%s port=%s user=%s dbname=%s', :'HOST', :'PORT', current_user, current_database())
       || CASE WHEN :'pgpassword' <> '' THEN format(' password=''%s''', replace(replace(:'pgpassword', '\', '\\'), '''', '\''')) ELSE '' END AS conn;

SELECT t.make_people() \g (format=unaligned tuples_only=on)
INSERT INTO public.data_items (id, framework, code, title)
SELECT ('bbbbbbbb-0000-4000-8000-00000000000' || g)::uuid, 'NAAC', 'Z-' || g, 'Item ' || g FROM generate_series(1, 9) g;
CREATE FUNCTION t.i(p int) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT ('bbbbbbbb-0000-4000-8000-00000000000' || p)::uuid $$;
CREATE FUNCTION t.h(p text) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT encode(sha256(p::bytea), 'hex') $$;

-- Runs p_one and p_two (each one value) as ssdf_app; returns both results, the second
-- as SQLSTATE if it failed.
CREATE FUNCTION t.race(p_user_one uuid, p_one text, p_user_two uuid, p_two text, p_waits boolean, OUT one text, OUT two text)
LANGUAGE plpgsql AS $$
DECLARE
    v_conn text := (SELECT conn FROM t.cfg);
    v_pid  int;
BEGIN
    PERFORM dblink_connect('one', v_conn), dblink_connect('two', v_conn);
    PERFORM dblink_exec('one', 'BEGIN'), dblink_exec('two', 'BEGIN');
    PERFORM * FROM dblink('one', format('SELECT t.act(%L)::text', p_user_one)) AS x (v text);
    PERFORM * FROM dblink('two', format('SELECT t.act(%L)::text', p_user_two)) AS x (v text);
    SELECT v INTO v_pid FROM dblink('two', 'SELECT pg_backend_pid()') AS x (v int);

    SELECT v INTO one FROM dblink('one', format('SELECT (%s)::text', p_one)) AS x (v text);
    PERFORM dblink_send_query('two', format('SELECT (%s)::text', p_two));
    FOR n IN 1 .. 500 LOOP
        EXIT WHEN cardinality(pg_blocking_pids(v_pid)) > 0 OR (NOT p_waits AND n > 50);
        PERFORM pg_sleep(0.01);
    END LOOP;
    PERFORM t.ok((cardinality(pg_blocking_pids(v_pid)) > 0) = p_waits, 'whether the second session waits: ' || p_two);
    PERFORM dblink_exec('one', 'COMMIT');
    BEGIN
        SELECT v INTO two FROM dblink_get_result('two') AS x (v text);
        PERFORM * FROM dblink_get_result('two') AS x (v text);
        PERFORM dblink_exec('two', 'COMMIT');
    EXCEPTION WHEN OTHERS THEN
        two := SQLSTATE;
    END;
    PERFORM dblink_disconnect('one'), dblink_disconnect('two');
END $$;

-- Each DO is its own transaction, so it sees what the sessions committed.
DO $$
DECLARE r record;
BEGIN
    r := t.race(t.u('a'), 'SELECT app.assign_item_owners(ARRAY[t.i(1), t.i(2)], t.u(''c''), NULL, app.today(), NULL)',
                t.u('b'), 'SELECT app.assign_item_owners(ARRAY[t.i(2), t.i(1)], t.u(''d''), t.u(''c''), app.today(), NULL)', true);
    PERFORM t.ok(r.one = '2' AND r.two = '2', 'both assignments succeed: ' || r::text);
    PERFORM t.ok((SELECT count(*) = 2 AND bool_and(user_id = t.u('d')) FROM app.v_assignments WHERE kind = 'owner' AND revoked_at IS NULL), 'one owner each, the later one');
END $$;

DO $$
DECLARE r record;
BEGIN
    r := t.race(t.u('a'), 'SELECT app.handover_ownership(t.u(''d''), t.u(''e''))', t.u('b'), 'SELECT app.handover_ownership(t.u(''d''), t.u(''c''))', true);
    PERFORM t.ok(r.one = '2' AND r.two = '0', 'only one hand-over moves the items: ' || r::text);
    PERFORM t.ok((SELECT count(*) = 2 AND bool_and(user_id = t.u('e')) FROM app.v_assignments WHERE kind = 'owner' AND revoked_at IS NULL), 'they went to the first successor');
END $$;

DO $$
DECLARE r record;
BEGIN
    r := t.race(t.u('a'), 'SELECT app.assign_item_owners(ARRAY[t.i(3)], t.u(''e''), NULL, app.today(), NULL)',
                t.u('b'), 'SELECT app.handover_ownership(t.u(''e''), t.u(''d''))', true);
    PERFORM t.ok(r.one = '1' AND r.two = '3', 'a hand-over includes an assignment made just before it: ' || r::text);
END $$;

DO $$
DECLARE r record;
BEGIN
    r := t.race(t.u('d'), 'SELECT app.save_item_value(t.i(1), ''NOW'', ''first'', '''')', t.u('a'), 'SELECT app.save_item_value(t.i(1), ''NOW'', ''second'', '''')', true);
    PERFORM t.ok(r.one = r.two AND (SELECT count(*) = 1 AND min(value) = 'second' FROM app.v_entries WHERE code = 'Z-1'), 'two saves share one row: ' || r::text);
    r := t.race(t.u('a'), 'SELECT app.end_item_ownership(t.i(1))', t.u('d'), 'SELECT app.save_item_value(t.i(1), ''NOW'', ''late'', '''')', true);
    PERFORM t.ok(r.two = 'P0403', 'a save waiting for the end of ownership is refused: ' || r::text);
END $$;

DO $$
DECLARE r record;
BEGIN
    r := t.race(NULL, 'SELECT count(*) FROM app.create_password_reset(''person-c@test.example'', t.h(''k1''), NULL, ''30 minutes'', 1)',
                NULL, 'SELECT count(*) FROM app.create_password_reset(''person-c@test.example'', t.h(''k2''), NULL, ''30 minutes'', 1)', true);
    PERFORM t.ok(r.one = '1' AND r.two = '0', 'the hourly limit holds: ' || r::text);
    r := t.race(NULL, 'SELECT count(*) FROM app.claim_password_reset(t.h(''k1''))', NULL, 'SELECT count(*) FROM app.claim_password_reset(t.h(''k1''))', false);
    PERFORM t.ok(r.one = '1' AND r.two = '0', 'a link works once: ' || r::text);
END $$;
