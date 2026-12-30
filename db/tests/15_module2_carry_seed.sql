-- =============================================================================
-- A Module 1 database in use, before module2.sql: the starter items, some with
-- owners and values. The copy t.old is what the carry-over must keep (8.3).
-- =============================================================================
\ir 10_module2_helpers.sql

BEGIN;
SELECT t.make_people() \g (format=unaligned tuples_only=on)
CREATE FUNCTION t.it(p_code text) RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT id FROM public.data_items WHERE code = p_code $$;
CREATE FUNCTION t.verify_code(p_code text, p_period text) RETURNS uuid LANGUAGE sql AS $$
    SELECT app.verify_item_value(t.it(p_code), p_period, (SELECT max(updated_at) FROM app.v_entries WHERE item_id = t.it(p_code) AND period = p_period)) $$;
DO $$
BEGIN
    PERFORM t.act(t.u('a'));
    -- % with owner and a verified and a submitted value
    PERFORM app.assign_item_owners(ARRAY[t.it('2.4.2')], t.u('c'), t.u('d'), app.today(), NULL);
    PERFORM app.save_item_value(t.it('2.4.2'), 'P1', '78', 'e');
    PERFORM t.verify_code('2.4.2', 'P1');
    PERFORM app.save_item_value(t.it('2.4.2'), 'P2', '80', 'e');
    -- ratio with an owner only
    PERFORM app.assign_item_owners(ARRAY[t.it('TLR-FSR')], t.u('c'), NULL, app.today(), NULL);
    -- other units: a verified value without owners; a revoked assignment only
    PERFORM app.save_item_value(t.it('RP-PU'), 'P1', '12', '');
    PERFORM t.verify_code('RP-PU', 'P1');
    PERFORM app.assign_item_owners(ARRAY[t.it('3.1.1')], t.u('e'), NULL, app.today(), NULL);
    PERFORM app.end_item_ownership(t.it('3.1.1'));
    RESET ROLE;
END $$;
COMMIT;

CREATE TABLE t.old AS SELECT id, framework, code, title, unit, active, owners, entries FROM public.data_items;
-- owners and entries without the one key the carry-over may add
CREATE FUNCTION t.sum(p_owners jsonb, p_entries jsonb) RETURNS text LANGUAGE sql IMMUTABLE AS $$
    SELECT md5(p_owners::text || COALESCE((SELECT jsonb_agg(e.j - 'was_verified' ORDER BY e.n) FROM jsonb_array_elements(p_entries) WITH ORDINALITY e (j, n))::text, '[]')) $$;
