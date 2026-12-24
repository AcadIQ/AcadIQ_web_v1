-- =============================================================================
-- AcadIQ Module 1 - Access: role rules, sign-in state and password reset
-- Run AFTER db/0001_module1_supabase.sql. Does not need 0002.
-- Spec: docs/module1-identity/CONTRACT.md section 1
--
-- Safe to paste into the Supabase SQL Editor and safe to run again. One
-- transaction: it applies completely or not at all. Deletes no data.
-- If 0001 is ever run again, run this file again afterwards (0001 puts back its
-- own audit function, indexes and column grants).
-- =============================================================================

BEGIN;

-- Give up instead of queueing behind a long transaction and blocking sign-ins.
SET LOCAL lock_timeout = '10s';

DO $$
BEGIN
    IF to_regclass('public.users') IS NULL OR to_regprocedure('app.current_is_admin()') IS NULL THEN
        RAISE EXCEPTION 'Run db/0001_module1_supabase.sql first';
    END IF;
END $$;

-- -----------------------------------------------------------------------------
-- 1. users and login_events
-- -----------------------------------------------------------------------------
ALTER TABLE public.users ALTER COLUMN role SET DEFAULT 'owner'::public.app_role;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS sessions_valid_after timestamptz NULL;
COMMENT ON COLUMN public.users.sessions_valid_after IS 'Access tokens issued before this moment are refused.';
GRANT UPDATE (sessions_valid_after) ON public.users TO ssdf_app;

DROP INDEX IF EXISTS public.users_role_active_idx;
DROP INDEX IF EXISTS public.login_events_user_id_idx;
CREATE INDEX IF NOT EXISTS login_events_user_at_idx
    ON public.login_events (user_id, at DESC)
    WHERE user_id IS NOT NULL;

-- -----------------------------------------------------------------------------
-- 2. User audit: a sign-in alone (last_login_at) is not a change to the account
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.audit_user_changes()
RETURNS trigger
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_actor  uuid := app.current_user_id();
    v_detail jsonb;
    v_quiet  text[] := ARRAY['last_login_at', 'updated_at'];
BEGIN
    IF TG_OP = 'INSERT' THEN
        INSERT INTO public.audit_log (actor_id, action, target_type, target_id, detail)
        VALUES (v_actor, 'user.created', 'user', NEW.id::text, jsonb_build_object('new', to_jsonb(NEW)));
        RETURN NEW;
    ELSIF TG_OP = 'DELETE' THEN
        INSERT INTO public.audit_log (actor_id, action, target_type, target_id, detail)
        VALUES (v_actor, 'user.deleted', 'user', OLD.id::text, jsonb_build_object('old', to_jsonb(OLD)));
        RETURN OLD;
    END IF;

    IF (to_jsonb(NEW) - v_quiet) = (to_jsonb(OLD) - v_quiet) THEN
        RETURN NEW;
    END IF;

    v_detail := jsonb_build_object('old', to_jsonb(OLD), 'new', to_jsonb(NEW));
    IF NEW.role IS DISTINCT FROM OLD.role THEN
        INSERT INTO public.audit_log (actor_id, action, target_type, target_id, detail)
        VALUES (v_actor, 'user.role_changed', 'user', NEW.id::text, v_detail);
    END IF;
    IF NEW.active IS DISTINCT FROM OLD.active THEN
        INSERT INTO public.audit_log (actor_id, action, target_type, target_id, detail)
        VALUES (v_actor, 'user.active_changed', 'user', NEW.id::text, v_detail);
    END IF;
    IF NEW.role = OLD.role AND NEW.active = OLD.active THEN
        INSERT INTO public.audit_log (actor_id, action, target_type, target_id, detail)
        VALUES (v_actor, 'user.updated', 'user', NEW.id::text, v_detail);
    END IF;
    RETURN NEW;
END;
$$;

-- -----------------------------------------------------------------------------
-- 3. Who may change what on users
--    SECURITY INVOKER on purpose: inside SECURITY DEFINER functions such as
--    app.bootstrap_first_admin and app.touch_last_login, current_user is the
--    function owner, so those are exempt.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.guard_user_admin_fields()
RETURNS trigger
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_free text[] := ARRAY['last_login_at', 'updated_at'];
BEGIN
    IF current_user <> 'ssdf_app' THEN
        RETURN NEW;
    END IF;

    IF TG_OP = 'INSERT' THEN
        IF NOT app.current_is_admin() THEN
            RAISE EXCEPTION 'Only an active admin may add users' USING ERRCODE = '42501';
        END IF;
        IF NEW.role NOT IN ('admin'::public.app_role, 'owner'::public.app_role) THEN
            RAISE EXCEPTION 'Only the roles admin and owner can be assigned' USING ERRCODE = '42501';
        END IF;
        RETURN NEW;
    END IF;

    IF (NEW.role, NEW.active, NEW.full_name, NEW.username, NEW.email)
       IS DISTINCT FROM (OLD.role, OLD.active, OLD.full_name, OLD.username, OLD.email)
    THEN
        IF NOT app.current_is_admin() THEN
            RAISE EXCEPTION 'Only an active admin may change role, status, name, username or email'
                USING ERRCODE = '42501';
        END IF;
        IF NEW.role IS DISTINCT FROM OLD.role
           AND NEW.role NOT IN ('admin'::public.app_role, 'owner'::public.app_role)
        THEN
            RAISE EXCEPTION 'Only the roles admin and owner can be assigned' USING ERRCODE = '42501';
        END IF;
    END IF;

    IF (to_jsonb(NEW) - v_free) IS DISTINCT FROM (to_jsonb(OLD) - v_free)
       AND app.current_user_id() IS DISTINCT FROM OLD.id
       AND NOT app.current_is_admin()
    THEN
        RAISE EXCEPTION 'Only the user or an active admin may change this account' USING ERRCODE = '42501';
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_users_guard_admin_fields ON public.users;
CREATE TRIGGER trg_users_guard_admin_fields
    BEFORE INSERT OR UPDATE ON public.users
    FOR EACH ROW EXECUTE FUNCTION app.guard_user_admin_fields();

-- -----------------------------------------------------------------------------
-- 4. Access state for each request (always exactly one row)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.get_access_state(p_user uuid)
RETURNS TABLE (
    user_exists          boolean,
    active               boolean,
    must_change_password boolean,
    temp_expired         boolean,
    role                 text,
    sessions_valid_after timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT
        u.id IS NOT NULL,
        COALESCE(u.active, false),
        COALESCE(u.must_change_password, false),
        COALESCE(u.must_change_password AND u.temp_password_expires_at <= now(), false),
        u.role::text,
        u.sessions_valid_after
    FROM (SELECT 1) AS one
    LEFT JOIN public.users u ON u.id = p_user;
$$;

-- -----------------------------------------------------------------------------
-- 5. Password reset
--    The table holds only SHA-256 hashes and is reachable only through the
--    functions below.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.password_reset_tokens (
    id           uuid        NOT NULL DEFAULT gen_random_uuid(),
    user_id      uuid        NOT NULL,
    token_hash   text        NOT NULL,
    expires_at   timestamptz NOT NULL,
    used_at      timestamptz NULL,
    requested_ip inet        NULL,
    created_at   timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT password_reset_tokens_pkey            PRIMARY KEY (id),
    CONSTRAINT password_reset_tokens_user_id_fk      FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE,
    CONSTRAINT password_reset_tokens_token_hash_uniq UNIQUE (token_hash),
    CONSTRAINT password_reset_tokens_token_hash_chk  CHECK (token_hash ~ '^[0-9a-f]{64}$')
);
CREATE INDEX IF NOT EXISTS password_reset_tokens_user_created_idx
    ON public.password_reset_tokens (user_id, created_at DESC);
COMMENT ON TABLE public.password_reset_tokens IS 'SHA-256 hashes of password reset tokens. No direct access for any application role.';

ALTER TABLE public.password_reset_tokens ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.password_reset_tokens FROM PUBLIC, anon, authenticated, ssdf_app;

-- Stores a token and returns the recipient, or returns no row and stores nothing.
CREATE OR REPLACE FUNCTION app.create_password_reset(
    p_email        text,
    p_token_hash   text,
    p_ip           inet,
    p_ttl          interval,
    p_max_per_hour integer
)
RETURNS TABLE (user_id uuid, email text, full_name text)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_user    public.users%ROWTYPE;
    v_expires timestamptz := now() + p_ttl;
BEGIN
    IF p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$'
       OR p_ttl IS NULL OR p_ttl <= interval '0' OR p_max_per_hour IS NULL
    THEN
        RAISE EXCEPTION 'Invalid create_password_reset argument' USING ERRCODE = '22023';
    END IF;

    -- The row lock serialises requests for one user, so the hourly limit holds.
    SELECT u.* INTO v_user
      FROM public.users u
     WHERE lower(u.email) = lower(btrim(p_email))
       FOR NO KEY UPDATE;

    IF NOT FOUND OR NOT v_user.active OR v_user.must_change_password THEN
        RETURN;
    END IF;

    IF (SELECT count(*)
          FROM public.password_reset_tokens t
         WHERE t.user_id = v_user.id
           AND t.created_at > now() - interval '1 hour') >= p_max_per_hour
    THEN
        RETURN;
    END IF;

    INSERT INTO public.password_reset_tokens (user_id, token_hash, expires_at, requested_ip)
    VALUES (v_user.id, p_token_hash, v_expires, p_ip);

    -- No actor: whoever asked is not signed in.
    INSERT INTO public.audit_log (actor_id, action, target_type, target_id, detail)
    VALUES (NULL, 'user.password_reset_requested', 'user', v_user.id::text,
            jsonb_build_object('expires_at', v_expires));

    RETURN QUERY SELECT v_user.id, v_user.email, v_user.full_name;
END;
$$;

-- Uses up a token. Rolling back the caller's transaction makes it usable again.
CREATE OR REPLACE FUNCTION app.claim_password_reset(p_token_hash text)
RETURNS TABLE (user_id uuid, email text, username text)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_user uuid;
BEGIN
    SELECT t.user_id INTO v_user
      FROM public.password_reset_tokens t
     WHERE t.token_hash = p_token_hash;
    IF NOT FOUND THEN
        RETURN;
    END IF;

    -- A second use of the same link while the first is still being processed is
    -- refused at once instead of holding a database connection until that ends.
    IF NOT pg_try_advisory_xact_lock(hashtextextended('password_reset:' || p_token_hash, 0)) THEN
        RETURN;
    END IF;

    -- Every path locks the user first and that user's tokens second.
    PERFORM 1 FROM public.users u WHERE u.id = v_user FOR NO KEY UPDATE;
    PERFORM 1
       FROM public.password_reset_tokens t
      WHERE t.user_id = v_user AND t.used_at IS NULL
      ORDER BY t.id
        FOR UPDATE;

    -- clock_timestamp(): the wait above may have outlasted the token.
    UPDATE public.password_reset_tokens t
       SET used_at = now()
     WHERE t.token_hash = p_token_hash
       AND t.used_at IS NULL
       AND t.expires_at > clock_timestamp()
       AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = t.user_id AND u.active);
    IF NOT FOUND THEN
        RETURN;
    END IF;

    UPDATE public.password_reset_tokens t
       SET used_at = now()
     WHERE t.user_id = v_user AND t.used_at IS NULL;

    RETURN QUERY
    SELECT u.id, u.email, COALESCE(u.username, '')
      FROM public.users u
     WHERE u.id = v_user;
END;
$$;

CREATE OR REPLACE FUNCTION app.complete_password_reset(p_user uuid)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_previous text := COALESCE(current_setting('app.user_id', true), '');
BEGIN
    -- Nobody is signed in here; the audit rows must still name the user as actor.
    PERFORM set_config('app.user_id', COALESCE(p_user::text, ''), true);

    UPDATE public.users u
       SET must_change_password     = false,
           temp_password_expires_at = NULL,
           invite_status            = 'accepted',
           sessions_valid_after     = date_trunc('second', now() - interval '2 seconds')
     WHERE u.id = p_user;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'The account was not found.' USING ERRCODE = 'P0404', DETAIL = 'not_found';
    END IF;

    INSERT INTO public.audit_log (actor_id, action, target_type, target_id, detail)
    VALUES (p_user, 'user.password_reset', 'user', p_user::text, '{}'::jsonb);

    PERFORM set_config('app.user_id', v_previous, true);
END;
$$;

-- Whatever ends a person's sessions also ends their unused reset links, and disabling
-- an account ends its sessions, so nothing old works if it is enabled again.
CREATE OR REPLACE FUNCTION app.end_user_access()
RETURNS trigger
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    IF OLD.active AND NOT NEW.active THEN
        NEW.sessions_valid_after := date_trunc('second', now());
    END IF;
    UPDATE public.password_reset_tokens t
       SET used_at = now()
     WHERE t.user_id = NEW.id AND t.used_at IS NULL;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_users_end_access ON public.users;
CREATE TRIGGER trg_users_end_access
    BEFORE UPDATE OF sessions_valid_after ON public.users
    FOR EACH ROW EXECUTE FUNCTION app.end_user_access();

DROP TRIGGER IF EXISTS trg_users_end_access_disabled ON public.users;
CREATE TRIGGER trg_users_end_access_disabled
    BEFORE UPDATE OF active ON public.users
    FOR EACH ROW WHEN (OLD.active AND NOT NEW.active)
    EXECUTE FUNCTION app.end_user_access();

-- -----------------------------------------------------------------------------
-- 6. Sign-in history and failure counts
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS login_events_ssdf_select ON public.login_events;
CREATE POLICY login_events_ssdf_select ON public.login_events FOR SELECT TO ssdf_app
    USING (user_id = (SELECT app.current_user_id()) OR (SELECT app.current_is_admin()));

-- Failures from before a completed password change or reset no longer count.
CREATE OR REPLACE FUNCTION app.count_recent_login_failures(
    p_email  text,
    p_window interval DEFAULT interval '15 minutes'
)
RETURNS bigint
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT CASE
        WHEN p_email IS NULL OR btrim(p_email) = '' OR p_window IS NULL OR p_window <= interval '0' THEN 0::bigint
        ELSE (
            SELECT count(*)
              FROM public.login_events le
             WHERE le.result IN ('failure', 'disabled')
               AND lower(le.email) = lower(btrim(p_email))
               AND le.at >= greatest(
                       now() - p_window,
                       (SELECT max(u.sessions_valid_after) FROM public.users u WHERE lower(u.email) = lower(btrim(p_email))))
        )
    END;
$$;

-- One IPv6 customer normally holds a whole /64, so those addresses count as one.
CREATE OR REPLACE FUNCTION app.count_recent_login_failures_ip(
    p_ip     inet,
    p_window interval DEFAULT interval '15 minutes'
)
RETURNS bigint
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT CASE
        WHEN p_ip IS NULL OR p_window IS NULL OR p_window <= interval '0' THEN 0::bigint
        WHEN family(p_ip) = 6 AND NOT p_ip <<= inet '::ffff:0:0/96' THEN (
            SELECT count(*)
              FROM public.login_events le
             WHERE le.result IN ('failure', 'disabled')
               AND le.ip <<= network(set_masklen(p_ip, 64))::inet
               AND le.at >= now() - p_window
        )
        ELSE (
            SELECT count(*)
              FROM public.login_events le
             WHERE le.result IN ('failure', 'disabled')
               AND le.ip = p_ip
               AND le.at >= now() - p_window
        )
    END;
$$;

-- -----------------------------------------------------------------------------
-- 7. Function privileges
-- -----------------------------------------------------------------------------
REVOKE ALL ON FUNCTION
    app.audit_user_changes(),
    app.guard_user_admin_fields(),
    app.end_user_access(),
    app.get_access_state(uuid),
    app.create_password_reset(text, text, inet, interval, integer),
    app.claim_password_reset(text),
    app.complete_password_reset(uuid)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION
    app.get_access_state(uuid),
    app.create_password_reset(text, text, inet, interval, integer),
    app.claim_password_reset(text),
    app.complete_password_reset(uuid)
TO ssdf_app;

COMMIT;
