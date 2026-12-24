-- =============================================================================
-- Helpers for 04..06 (schema t, scratch databases only). Included with \ir.
-- =============================================================================
\set ON_ERROR_STOP on

CREATE SCHEMA IF NOT EXISTS t;
GRANT USAGE ON SCHEMA t TO PUBLIC;

-- Continue this transaction as the API does: role ssdf_app, app.user_id = p_user.
CREATE OR REPLACE FUNCTION t.act(p_user uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    PERFORM set_config('role', 'ssdf_app', true), set_config('app.user_id', COALESCE(p_user::text, ''), true);
END $$;

CREATE OR REPLACE FUNCTION t.ok(p_pass boolean, p_label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF p_pass IS NOT TRUE THEN
        RAISE EXCEPTION 'FAILED: %', p_label USING ERRCODE = 'P0999';
    END IF;
END $$;

-- p_sql must fail with exactly this SQLSTATE (and DETAIL / MESSAGE when given).
CREATE OR REPLACE FUNCTION t.fails(p_sql text, p_state text, p_detail text, p_label text, p_message text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
    v_state text; v_detail text; v_message text;
BEGIN
    BEGIN
        EXECUTE p_sql;
    EXCEPTION WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_detail = PG_EXCEPTION_DETAIL, v_message = MESSAGE_TEXT;
    END;
    IF v_state IS DISTINCT FROM p_state
       OR (p_detail IS NOT NULL AND v_detail IS DISTINCT FROM p_detail)
       OR (p_message IS NOT NULL AND v_message IS DISTINCT FROM p_message)
    THEN
        RAISE EXCEPTION 'FAILED: %: wanted % %, got % % (%)', p_label, p_state, p_detail,
            COALESCE(v_state, 'success'), v_detail, v_message USING ERRCODE = 'P0999';
    END IF;
END $$;

-- Test people, created as the table owner. Letters: a,b admin; c,d,e owner; f inactive
-- owner; 1 reviewer; 2 viewer; 3 owner who still has a one-time password.
CREATE OR REPLACE FUNCTION t.u(p_letter text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
    SELECT ('aaaaaaaa-0000-4000-8000-00000000000' || p_letter)::uuid;
$$;

CREATE OR REPLACE FUNCTION t.make_people() RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO auth.users (id, email)
    SELECT t.u(x), 'person-' || x || '@test.example' FROM unnest(string_to_array('a,b,c,d,e,f,1,2,3', ',')) x;
    INSERT INTO public.users (id, full_name, username, email, role, active, must_change_password, temp_password_expires_at, invite_status)
    SELECT t.u(x), 'Person ' || x, 'person-' || x, 'person-' || x || '@test.example', r::public.app_role, x <> 'f', x = '3',
           CASE WHEN x = '3' THEN now() + interval '1 day' END, CASE WHEN x = '3' THEN 'sent' ELSE 'accepted' END
      FROM (VALUES ('a','admin'),('b','admin'),('c','owner'),('d','owner'),('e','owner'),('f','owner'),
                   ('1','reviewer'),('2','viewer'),('3','owner')) p (x, r);
END $$;
