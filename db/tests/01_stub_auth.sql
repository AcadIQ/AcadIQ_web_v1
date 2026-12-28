-- =============================================================================
-- Local PostgreSQL Supabase Auth Stub (for isolated DB integration tests)
-- Creates Supabase-managed roles, schema auth, auth.users, auth.uid(), auth.jwt()
-- =============================================================================

DO $$
BEGIN
    CREATE ROLE authenticated NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
    CREATE ROLE anon NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
    CREATE ROLE supabase_auth_admin NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
    CREATE ROLE service_role NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE BYPASSRLS;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE SCHEMA IF NOT EXISTS auth;

CREATE TABLE IF NOT EXISTS auth.users (
    id    uuid PRIMARY KEY,
    email text,
    encrypted_password text
);
ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS encrypted_password text;

CREATE OR REPLACE FUNCTION auth.jwt()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
    v_raw text;
BEGIN
    v_raw := nullif(btrim(current_setting('request.jwt.claims', true)), '');
    IF v_raw IS NULL THEN
        RETURN '{}'::jsonb;
    END IF;
    RETURN v_raw::jsonb;
EXCEPTION
    WHEN invalid_text_representation OR OTHERS THEN
        RETURN '{}'::jsonb;
END;
$$;

CREATE OR REPLACE FUNCTION auth.uid()
RETURNS uuid
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
    v_raw text;
BEGIN
    v_raw := nullif(btrim(current_setting('request.jwt.claim.sub', true)), '');
    IF v_raw IS NOT NULL THEN
        RETURN v_raw::uuid;
    END IF;
    v_raw := nullif(btrim(auth.jwt() ->> 'sub'), '');
    RETURN v_raw::uuid;
EXCEPTION
    WHEN invalid_text_representation OR OTHERS THEN
        RETURN NULL;
END;
$$;

GRANT USAGE ON SCHEMA auth TO PUBLIC;
GRANT EXECUTE ON FUNCTION auth.jwt(), auth.uid() TO PUBLIC;
