-- =============================================================================
-- After re-running scripts. Variable: after = what was run.
-- =============================================================================
\ir 10_module2_helpers.sql

BEGIN;
SELECT set_config('t.after', :'after', true) \g (format=unaligned tuples_only=on)
DO $$
DECLARE v_who text; r record; v_after text := current_setting('t.after'); n bigint;
BEGIN
    FOR r IN
        SELECT COALESCE(b.what, a.what) AS what, b.v AS was, a.v AS now
          FROM t.before b FULL JOIN t.state a ON a.what = b.what
         WHERE b.v IS DISTINCT FROM a.v AND COALESCE(b.what, a.what) NOT LIKE '% t.%'
           -- module1.sql alone takes the Module 1 functions and one policy back to before module1_rules.sql
           AND NOT (v_after = 'module1.sql alone' AND (COALESCE(b.what, a.what) = 'policy data_items.data_items_ssdf_select'
                    OR (COALESCE(b.what, a.what) LIKE 'function %' AND COALESCE(b.what, a.what) NOT LIKE 'function app.dict%' AND b.v IS NOT NULL AND a.v IS NOT NULL)))
    LOOP
        PERFORM t.chk(false, format('after %s: %s changed (%s -> %s)', v_after, r.what,
                      CASE WHEN r.was IS NULL THEN 'absent' ELSE 'present' END, CASE WHEN r.now IS NULL THEN 'GONE' ELSE 'different' END));
    END LOOP;

    SELECT count(*) INTO n FROM public.activity_log WHERE id > (SELECT l.last FROM t.log_count l) AND action LIKE 'dictionary.%';
    PERFORM t.chk(n = 0, format('after %s: re-running writes no dictionary rows (%s)', v_after, n));
    PERFORM t.chk((SELECT count(*) >= (SELECT l.n FROM t.log_count l) FROM public.activity_log), 'the log keeps its rows');

    -- the rules still hold
    PERFORM t.err('INSERT INTO public.data_items (framework, code, title) VALUES (''NAAC'', ''NOPE'', ''t'')', 'P0404', 'unknown_item', 'after ' || v_after || ': new item');
    PERFORM t.err('UPDATE public.attributes SET code = ''OTHER'' WHERE code = ''ATTR_X1''', 'P0409', 'code_locked', 'after ' || v_after || ': code lock');
    PERFORM t.act(t.u('c'));
    PERFORM t.chk((SELECT string_agg(code, ',') = 'ATTR_X1' FROM public.attributes), 'after ' || v_after || ': owner scope');
    PERFORM t.act(t.u('f'));
    PERFORM t.chk((SELECT count(*) = 0 FROM public.attributes) AND (SELECT count(*) = 0 FROM public.units), 'after ' || v_after || ': disabled user reads nothing');
    PERFORM t.act(t.u('3'));
    PERFORM t.chk((SELECT count(*) = 0 FROM public.attributes) AND (SELECT count(*) = 0 FROM public.units),
                  'after ' || v_after || ': a one-time password reads nothing from the dictionary');
    PERFORM t.act(t.u('a'));
    PERFORM t.chk((SELECT count(*) = 4 FROM public.attributes), 'after ' || v_after || ': admin reads');

    -- 8a: the writers do not loosen, whatever was re-run
    RESET ROLE;
    UPDATE public.users SET must_change_password = true, temp_password_expires_at = now() + interval '1 day' WHERE id = t.u('b');
    FOREACH v_who IN ARRAY ARRAY['b', 'c', 'f', '3'] LOOP
        PERFORM t.act(t.u(v_who));
        PERFORM t.err('SELECT app.dict_save_group(NULL, ''Sneaked'', 1, true)', 'P0403', 'forbidden', format('after %s: write by %s', v_after, v_who));
        PERFORM t.err('SELECT t.mk_attr(''SNEAKED'')', 'P0403', 'forbidden', format('after %s: attribute by %s', v_after, v_who));
    END LOOP;
    PERFORM t.act(t.u('b'));
    PERFORM t.chk((SELECT count(*) = 0 FROM public.attributes) AND (SELECT count(*) = 0 FROM public.units),
                  'after ' || v_after || ': an admin with a one-time password reads nothing from the dictionary');
END $$;
SELECT t.done() \g (format=unaligned tuples_only=on)
ROLLBACK;
