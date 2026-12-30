-- =============================================================================
-- AcadIQ Module 1 - the whole database, in 3 tables
--
--   users         accounts. is_admin true = admin, false = other user
--   data_items    what is reported. Owners and entered values are inside each row
--   activity_log  sign-ins and every change, append-only
--
-- How to use: Supabase > SQL Editor > New query > paste this whole file > Run.
-- Works on an empty project and on one with the earlier Module 1 tables: accounts,
-- owners, values, sign-ins and changes are moved first, then the old tables are dropped.
-- What was in the dropped settings tables is kept as rows in activity_log.
-- One transaction: it applies completely or not at all. Safe to run again, also after
-- module2.sql: it never drops the app schema or anything that belongs to Module 2.
-- Spec: docs/module1-identity/CONTRACT.md
-- =============================================================================

BEGIN;

SET LOCAL lock_timeout = '10s';

-- Functions, views, triggers and policies are replaced below; no data lives in this schema.
CREATE SCHEMA IF NOT EXISTS app;
COMMENT ON SCHEMA app IS 'Rules of the application. Not reachable from the browser.';

-- The earlier Module 1 files defined some of these functions differently. Only while their
-- tables are still there (so before Module 2 can exist) are the old functions and views
-- removed, one by one. The setting is read again in section 2.
DO $$
DECLARE
    v_legacy boolean;
    v_drop   text[];
    v_sql    text;
BEGIN
    v_legacy := to_regclass('public.attributes') IS NULL AND (
        EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'role')
        OR EXISTS (SELECT 1 FROM unnest(ARRAY['audit_log', 'login_events', 'ownership_items', 'item_owners', 'submissions',
                       'password_reset_tokens', 'frameworks', 'institution_settings', 'control_state_extensions',
                       'executive_observations', 'platform_modules', 'validation_gates']) AS x (name)
                    WHERE to_regclass('public.' || x.name) IS NOT NULL));
    PERFORM set_config('module1.legacy', CASE WHEN v_legacy THEN 'on' ELSE 'off' END, true);
    IF NOT v_legacy THEN
        RETURN;
    END IF;

    SELECT array_agg(format('DROP VIEW IF EXISTS app.%I CASCADE', c.relname)) INTO v_drop
      FROM pg_class c WHERE c.relnamespace = 'app'::regnamespace AND c.relkind = 'v';
    FOREACH v_sql IN ARRAY COALESCE(v_drop, '{}') LOOP
        EXECUTE v_sql;
    END LOOP;
    SELECT array_agg(format('DROP FUNCTION IF EXISTS app.%I(%s) CASCADE', p.proname, pg_get_function_identity_arguments(p.oid)))
      INTO v_drop
      FROM pg_proc p WHERE p.pronamespace = 'app'::regnamespace AND p.prokind = 'f';
    FOREACH v_sql IN ARRAY COALESCE(v_drop, '{}') LOOP
        EXECUTE v_sql;
    END LOOP;
END $$;

DO $$
BEGIN
    CREATE ROLE ssdf_app WITH LOGIN PASSWORD 'CHANGE_ME' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- -----------------------------------------------------------------------------
-- 1. Tables
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.users (
    id                       uuid        NOT NULL,
    full_name                text        NOT NULL,
    username                 text        NULL,
    email                    text        NOT NULL,
    is_admin                 boolean     NOT NULL DEFAULT false,
    active                   boolean     NOT NULL DEFAULT true,
    must_change_password     boolean     NOT NULL DEFAULT true,
    temp_password_expires_at timestamptz NULL,
    invite_status            text        NOT NULL DEFAULT 'pending',
    invite_seq               integer     NOT NULL DEFAULT 0,
    last_login_at            timestamptz NULL,
    sessions_valid_after     timestamptz NULL,
    password_resets          jsonb       NOT NULL DEFAULT '[]',
    created_at               timestamptz NOT NULL DEFAULT now(),
    updated_at               timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT users_pkey                PRIMARY KEY (id),
    CONSTRAINT users_id_auth_users_fk    FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE,
    CONSTRAINT users_full_name_len_chk   CHECK (length(btrim(full_name)) BETWEEN 2 AND 120),
    CONSTRAINT users_username_format_chk CHECK (username IS NULL OR username ~ '^[a-z0-9_.-]{3,32}$'),
    CONSTRAINT users_email_nonempty_chk  CHECK (length(btrim(email)) > 0),
    CONSTRAINT users_invite_status_chk   CHECK (invite_status IN ('pending', 'sent', 'failed', 'accepted'))
);

CREATE TABLE IF NOT EXISTS public.data_items (
    id         uuid        NOT NULL DEFAULT gen_random_uuid(),
    framework  text        NOT NULL,
    code       text        NOT NULL,
    title      text        NOT NULL,
    unit       text        NOT NULL DEFAULT '',
    active     boolean     NOT NULL DEFAULT true,
    owners     jsonb       NOT NULL DEFAULT '[]',
    entries    jsonb       NOT NULL DEFAULT '[]',
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT data_items_pkey                PRIMARY KEY (id),
    CONSTRAINT data_items_framework_code_uniq UNIQUE (framework, code),
    CONSTRAINT data_items_nonempty_chk        CHECK (btrim(framework) <> '' AND btrim(code) <> '' AND btrim(title) <> '')
);

CREATE TABLE IF NOT EXISTS public.activity_log (
    id          bigint      GENERATED ALWAYS AS IDENTITY,
    at          timestamptz NOT NULL DEFAULT now(),
    actor_id    uuid        NULL,
    action      text        NOT NULL,
    target_type text        NOT NULL,
    target_id   text        NOT NULL,
    email       text        NULL,
    ip          inet        NULL,
    detail      jsonb       NOT NULL DEFAULT '{}',
    CONSTRAINT activity_log_pkey         PRIMARY KEY (id),
    CONSTRAINT activity_log_nonempty_chk CHECK (btrim(action) <> '' AND btrim(target_type) <> '' AND btrim(target_id) <> ''),
    CONSTRAINT activity_log_detail_chk   CHECK (jsonb_typeof(detail) = 'object')
);

-- -----------------------------------------------------------------------------
-- 2. Move the data of the earlier tables, then drop them
-- -----------------------------------------------------------------------------
ALTER TABLE public.users
    ADD COLUMN IF NOT EXISTS is_admin             boolean     NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS sessions_valid_after timestamptz NULL,
    ADD COLUMN IF NOT EXISTS password_resets      jsonb       NOT NULL DEFAULT '[]';

DO $$
DECLARE
    v_table text;
    v_rows  jsonb;
BEGIN
    IF current_setting('module1.legacy', true) IS DISTINCT FROM 'on' THEN
        RETURN;
    END IF;

    IF EXISTS (SELECT 1 FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'role') THEN
        UPDATE public.users SET is_admin = (role::text = 'admin');
        ALTER TABLE public.users DROP COLUMN role;
    END IF;

    IF to_regclass('public.audit_log') IS NOT NULL THEN
        INSERT INTO public.activity_log (at, actor_id, action, target_type, target_id, detail)
        SELECT a.at, a.actor_id, a.action, a.target_type, a.target_id, a.detail
          FROM public.audit_log a ORDER BY a.id;
    END IF;

    IF to_regclass('public.login_events') IS NOT NULL THEN
        INSERT INTO public.activity_log (at, actor_id, action, target_type, target_id, email, ip)
        SELECT l.at, l.user_id, 'login.' || l.result::text, 'user', COALESCE(l.user_id::text, 'unknown'), l.email, l.ip
          FROM public.login_events l ORDER BY l.id;
    END IF;

    IF to_regclass('public.ownership_items') IS NOT NULL THEN
        INSERT INTO public.data_items (id, framework, code, title, unit, active, created_at, updated_at)
        SELECT o.id, o.framework_code, o.element_code, o.title, o.unit, o.active, o.created_at, o.updated_at
          FROM public.ownership_items o;
    END IF;

    IF to_regclass('public.item_owners') IS NOT NULL THEN
        UPDATE public.data_items i
           SET owners = x.owners
          FROM (SELECT o.item_id, jsonb_agg(to_jsonb(o) - 'item_id' ORDER BY o.created_at, o.id) AS owners
                  FROM public.item_owners o GROUP BY o.item_id) x
         WHERE x.item_id = i.id;
    END IF;

    IF to_regclass('public.submissions') IS NOT NULL THEN
        INSERT INTO public.data_items (framework, code, title, unit)
        SELECT DISTINCT ON (s.framework_code, s.element_code)
               s.framework_code, s.element_code, s.metric_label, s.unit
          FROM public.submissions s
         ORDER BY s.framework_code, s.element_code, s.created_at DESC
        ON CONFLICT (framework, code) DO NOTHING;

        UPDATE public.data_items i
           SET entries = x.entries
          FROM (SELECT s.framework_code, s.element_code,
                       jsonb_agg(jsonb_build_object(
                           'id', s.id, 'period', s.reporting_period, 'value', s.metric_value,
                           'evidence', s.evidence_note, 'status', s.status, 'review_note', s.review_note,
                           'submitted_by', s.submitted_by, 'created_at', s.created_at, 'updated_at', s.updated_at,
                           'verified_by', s.verified_by, 'verified_at', s.verified_at) ORDER BY s.created_at, s.id) AS entries
                  FROM public.submissions s GROUP BY 1, 2) x
         WHERE x.framework_code = i.framework AND x.element_code = i.code;
    END IF;

    -- Settings that Module 1 does not use: kept as one activity_log row per table.
    FOREACH v_table IN ARRAY ARRAY['frameworks', 'institution_settings', 'control_state_extensions',
                                   'executive_observations', 'platform_modules', 'validation_gates'] LOOP
        CONTINUE WHEN to_regclass('public.' || v_table) IS NULL;
        EXECUTE format('SELECT jsonb_agg(to_jsonb(t)) FROM public.%I t', v_table) INTO v_rows;
        IF v_rows IS NOT NULL THEN
            INSERT INTO public.activity_log (action, target_type, target_id, detail)
            VALUES ('table.archived', 'table', v_table, jsonb_build_object('rows', v_rows));
        END IF;
    END LOOP;
END $$;

DO $$
BEGIN
    IF current_setting('module1.legacy', true) IS DISTINCT FROM 'on' THEN
        RETURN;
    END IF;

    DROP VIEW IF EXISTS public.v_ownership_items, public.v_overview_kpis, public.v_data_confidence_mix, public.v_framework_readiness;
    DROP TABLE IF EXISTS
        public.password_reset_tokens, public.item_owners, public.ownership_items, public.submissions,
        public.executive_observations, public.control_state_extensions, public.institution_settings,
        public.platform_modules, public.validation_gates, public.frameworks,
        public.login_events, public.audit_log;
    DROP TYPE IF EXISTS
        public.app_role, public.login_result, public.submission_status, public.observation_severity,
        public.observation_status, public.framework_status, public.ownership_kind;
    BEGIN
        DROP EXTENSION IF EXISTS btree_gist;
    EXCEPTION WHEN OTHERS THEN NULL; -- something else uses it, or it is not ours to drop
    END;
END $$;

DROP INDEX IF EXISTS public.users_active_admins_idx;
CREATE UNIQUE INDEX IF NOT EXISTS users_lower_email_uniq ON public.users (lower(email));
CREATE UNIQUE INDEX IF NOT EXISTS users_lower_username_uniq ON public.users (lower(username)) WHERE username IS NOT NULL;
CREATE INDEX IF NOT EXISTS users_created_at_id_idx ON public.users (created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS users_password_resets_idx ON public.users USING gin (password_resets jsonb_path_ops);
CREATE INDEX IF NOT EXISTS activity_log_at_idx ON public.activity_log (at DESC);
CREATE INDEX IF NOT EXISTS activity_log_target_idx ON public.activity_log (target_type, target_id, at DESC);
CREATE INDEX IF NOT EXISTS activity_log_failed_email_idx ON public.activity_log (lower(email), at DESC)
    WHERE action IN ('login.failure', 'login.disabled');
CREATE INDEX IF NOT EXISTS activity_log_failed_ip_idx ON public.activity_log (ip, at DESC)
    WHERE action IN ('login.failure', 'login.disabled');

COMMENT ON TABLE  public.users IS 'Accounts, one per auth.users row. is_admin: true = admin, false = other user.';
COMMENT ON COLUMN public.users.sessions_valid_after IS 'Access tokens issued before this moment are refused.';
COMMENT ON COLUMN public.users.password_resets IS 'Reset links as SHA-256 hashes: hash, ip, created_at, expires_at, used_at. No application role can read it.';
COMMENT ON TABLE  public.data_items IS 'Reported data items. Written only by app.* functions.';
COMMENT ON COLUMN public.data_items.owners IS 'Assignments: id, user_id, kind (owner, deputy), starts_on, ends_on (inclusive, null = open), revoked_at, created_by, created_at.';
COMMENT ON COLUMN public.data_items.entries IS 'Entered values: id, period, value, evidence, status, review_note, submitted_by, created_at, updated_at, verified_by, verified_at.';
COMMENT ON TABLE  public.activity_log IS 'Append-only. Sign-ins are login.success, login.failure, login.locked, login.disabled; everything else is a change.';

-- -----------------------------------------------------------------------------
-- 3. Who is asking
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.current_user_id()
RETURNS uuid
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public, auth, pg_temp
AS $$
DECLARE
    v_raw text;
BEGIN
    v_raw := nullif(btrim(current_setting('app.user_id', true)), '');
    IF v_raw IS NOT NULL THEN
        RETURN v_raw::uuid;
    END IF;
    RETURN auth.uid();
EXCEPTION
    WHEN invalid_text_representation OR OTHERS THEN
        RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION app.current_is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.users u
        WHERE u.id = (SELECT app.current_user_id())
        AND u.active = true
        AND u.is_admin
    );
$$;

CREATE OR REPLACE FUNCTION app.current_is_active_user()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
    SELECT EXISTS (SELECT 1 FROM public.users u WHERE u.id = (SELECT app.current_user_id()) AND u.active);
$$;

CREATE OR REPLACE FUNCTION app.log_activity(p_action text, p_target_type text, p_target_id text, p_detail jsonb DEFAULT '{}')
RETURNS void
LANGUAGE sql
VOLATILE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
    INSERT INTO public.activity_log (actor_id, action, target_type, target_id, detail)
    VALUES (app.current_user_id(), p_action, p_target_type, p_target_id, p_detail);
$$;

-- -----------------------------------------------------------------------------
-- 4. Sign-in
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.lookup_login_account(
    p_identifier text
)
RETURNS TABLE (
    user_id   uuid,
    email     text,
    full_name text,
    role      text,
    is_admin  boolean,
    active    boolean
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_ident text := nullif(btrim(p_identifier), '');
BEGIN
    IF v_ident IS NULL THEN
        RETURN;
    END IF;

    IF position('@' IN v_ident) > 0 THEN
        RETURN QUERY
        SELECT u.id, u.email, u.full_name, CASE WHEN u.is_admin THEN 'admin' ELSE 'owner' END, u.is_admin, u.active
        FROM public.users u
        WHERE lower(u.email) = lower(v_ident);
    ELSE
        RETURN QUERY
        SELECT u.id, u.email, u.full_name, CASE WHEN u.is_admin THEN 'admin' ELSE 'owner' END, u.is_admin, u.active
        FROM public.users u
        WHERE u.username IS NOT NULL
        AND lower(u.username) = lower(v_ident);
    END IF;
END;
$$;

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
              FROM public.activity_log le
             WHERE le.action IN ('login.failure', 'login.disabled')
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
              FROM public.activity_log le
             WHERE le.action IN ('login.failure', 'login.disabled')
               AND le.ip <<= network(set_masklen(p_ip, 64))::inet
               AND le.at >= now() - p_window
        )
        ELSE (
            SELECT count(*)
              FROM public.activity_log le
             WHERE le.action IN ('login.failure', 'login.disabled')
               AND le.ip = p_ip
               AND le.at >= now() - p_window
        )
    END;
$$;

CREATE OR REPLACE FUNCTION app.record_login_event(p_user uuid, p_email text, p_ip inet, p_result text)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    IF p_result IS NULL OR p_result NOT IN ('success', 'failure', 'locked', 'disabled') THEN
        RAISE EXCEPTION 'Invalid sign-in result' USING ERRCODE = '22023';
    END IF;
    INSERT INTO public.activity_log (actor_id, action, target_type, target_id, email, ip)
    VALUES (p_user, 'login.' || p_result, 'user', COALESCE(p_user::text, 'unknown'), p_email, p_ip);
END;
$$;

CREATE OR REPLACE FUNCTION app.touch_last_login(p_user uuid)
RETURNS void
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    UPDATE public.users
    SET last_login_at = now()
    WHERE id = p_user;
$$;

-- Access state for each request (always exactly one row).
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
        CASE WHEN u.is_admin THEN 'admin' WHEN u.id IS NOT NULL THEN 'owner' END,
        u.sessions_valid_after
    FROM (SELECT 1) AS one
    LEFT JOIN public.users u ON u.id = p_user;
$$;

CREATE OR REPLACE FUNCTION app.bootstrap_first_admin(
    p_user      uuid,
    p_full_name text,
    p_email     text,
    p_username  text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_full_name text := nullif(btrim(p_full_name), '');
    v_email     text := nullif(btrim(p_email), '');
    v_username  text := nullif(lower(btrim(p_username)), '');
BEGIN
    IF p_user IS NULL OR v_full_name IS NULL OR v_email IS NULL THEN
        RAISE EXCEPTION 'Missing required bootstrap_first_admin argument' USING ERRCODE = '22023';
    END IF;

    PERFORM pg_advisory_xact_lock(hashtextextended('public.users.admin_guard', 0));

    IF EXISTS (
        SELECT 1
        FROM public.users u
        WHERE u.is_admin
        AND u.active = true
        AND u.id <> p_user
    ) THEN
        RAISE EXCEPTION 'A different active admin already exists'
            USING ERRCODE = 'P0409';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.users u
        WHERE u.id = p_user
        AND u.is_admin
        AND u.active = true
    ) THEN
        RETURN;
    END IF;

    INSERT INTO public.users (
        id, full_name, username, email,
        is_admin, active,
        must_change_password, temp_password_expires_at,
        invite_status, invite_seq
    ) VALUES (
        p_user, v_full_name, v_username, v_email,
        true, true,
        false, NULL,
        'accepted', 0
    )
    ON CONFLICT (id) DO UPDATE
        SET full_name                = EXCLUDED.full_name,
            username                 = COALESCE(EXCLUDED.username, public.users.username),
            email                    = EXCLUDED.email,
            is_admin                 = true,
            active                   = true,
            must_change_password     = false,
            temp_password_expires_at = NULL,
            invite_status            = 'accepted';
END;
$$;

-- -----------------------------------------------------------------------------
-- 5. Password reset links (users.password_resets)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.use_up_resets(p_resets jsonb)
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $$
    SELECT COALESCE(jsonb_agg(CASE WHEN r.j ->> 'used_at' IS NULL
                                   THEN r.j || jsonb_build_object('used_at', now()) ELSE r.j END ORDER BY r.n), '[]')
      FROM jsonb_array_elements(p_resets) WITH ORDINALITY AS r (j, n);
$$;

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
          FROM jsonb_array_elements(v_user.password_resets) AS r (j)
         WHERE (r.j ->> 'created_at')::timestamptz > now() - interval '1 hour') >= p_max_per_hour
    THEN
        RETURN;
    END IF;

    -- Entries that are over and no longer count towards the hourly limit are removed here.
    UPDATE public.users u
       SET password_resets = COALESCE((
               SELECT jsonb_agg(r.j ORDER BY r.n)
                 FROM jsonb_array_elements(u.password_resets) WITH ORDINALITY AS r (j, n)
                WHERE (r.j ->> 'created_at')::timestamptz > now() - interval '1 hour'
                   OR (r.j ->> 'used_at' IS NULL AND (r.j ->> 'expires_at')::timestamptz > now())
           ), '[]') || jsonb_build_array(jsonb_build_object(
               'hash', p_token_hash, 'ip', p_ip, 'created_at', now(), 'expires_at', v_expires, 'used_at', NULL))
     WHERE u.id = v_user.id;

    -- No actor: whoever asked is not signed in.
    INSERT INTO public.activity_log (actor_id, action, target_type, target_id, detail)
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
    v_user public.users%ROWTYPE;
BEGIN
    IF p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$' THEN
        RETURN;
    END IF;

    -- A second use of the same link while the first is still being processed is
    -- refused at once instead of holding a database connection until that ends.
    IF NOT pg_try_advisory_xact_lock(hashtextextended('password_reset:' || p_token_hash, 0)) THEN
        RETURN;
    END IF;

    SELECT u.* INTO v_user
      FROM public.users u
     WHERE u.password_resets @> jsonb_build_array(jsonb_build_object('hash', p_token_hash))
       FOR NO KEY UPDATE;

    -- clock_timestamp(): the wait above may have outlasted the token.
    IF NOT FOUND OR NOT v_user.active OR NOT EXISTS (
        SELECT 1
          FROM jsonb_array_elements(v_user.password_resets) AS r (j)
         WHERE r.j ->> 'hash' = p_token_hash
           AND r.j ->> 'used_at' IS NULL
           AND (r.j ->> 'expires_at')::timestamptz > clock_timestamp()
    ) THEN
        RETURN;
    END IF;

    UPDATE public.users u SET password_resets = app.use_up_resets(u.password_resets) WHERE u.id = v_user.id;

    RETURN QUERY SELECT v_user.id, v_user.email, COALESCE(v_user.username, '');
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

    INSERT INTO public.activity_log (actor_id, action, target_type, target_id, detail)
    VALUES (p_user, 'user.password_reset', 'user', p_user::text, '{}'::jsonb);

    PERFORM set_config('app.user_id', v_previous, true);
END;
$$;

-- -----------------------------------------------------------------------------
-- 6. Rules on users
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.guard_last_active_admin()
RETURNS trigger
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_remaining bigint;
BEGIN
    IF OLD.is_admin AND OLD.active THEN
        IF TG_OP = 'UPDATE' AND NOT (NOT NEW.is_admin OR NOT NEW.active) THEN
            RETURN NEW;
        END IF;

        PERFORM pg_advisory_xact_lock(hashtextextended('public.users.admin_guard', 0));
        PERFORM 1 FROM public.users u
        WHERE u.is_admin AND u.active AND u.id <> OLD.id
        ORDER BY u.id FOR UPDATE;

        SELECT count(*) INTO v_remaining FROM public.users u
        WHERE u.is_admin AND u.active AND u.id <> OLD.id;

        IF v_remaining = 0 THEN
            RAISE EXCEPTION 'Cannot remove, demote, or deactivate the last active admin'
                USING ERRCODE = 'P0409';
        END IF;
    END IF;
    RETURN COALESCE(NEW, OLD);
END;
$$;

-- SECURITY INVOKER on purpose: inside SECURITY DEFINER functions current_user is the
-- function owner, so bootstrap, sign-in and password reset are exempt.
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
        RETURN NEW;
    END IF;

    IF (NEW.is_admin, NEW.active, NEW.full_name, NEW.username, NEW.email)
       IS DISTINCT FROM (OLD.is_admin, OLD.active, OLD.full_name, OLD.username, OLD.email)
    THEN
        IF NOT app.current_is_admin() THEN
            RAISE EXCEPTION 'Only an active admin may change role, status, name, username or email'
                USING ERRCODE = '42501';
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
    v_quiet  text[] := ARRAY['last_login_at', 'updated_at', 'password_resets'];
BEGIN
    IF TG_OP = 'INSERT' THEN
        INSERT INTO public.activity_log (actor_id, action, target_type, target_id, detail)
        VALUES (v_actor, 'user.created', 'user', NEW.id::text, jsonb_build_object('new', to_jsonb(NEW) - 'password_resets'));
        RETURN NEW;
    ELSIF TG_OP = 'DELETE' THEN
        INSERT INTO public.activity_log (actor_id, action, target_type, target_id, detail)
        VALUES (v_actor, 'user.deleted', 'user', OLD.id::text, jsonb_build_object('old', to_jsonb(OLD) - 'password_resets'));
        RETURN OLD;
    END IF;

    IF (to_jsonb(NEW) - v_quiet) = (to_jsonb(OLD) - v_quiet) THEN
        RETURN NEW;
    END IF;

    v_detail := jsonb_build_object('old', to_jsonb(OLD) - 'password_resets', 'new', to_jsonb(NEW) - 'password_resets');
    IF NEW.is_admin IS DISTINCT FROM OLD.is_admin THEN
        INSERT INTO public.activity_log (actor_id, action, target_type, target_id, detail)
        VALUES (v_actor, 'user.role_changed', 'user', NEW.id::text, v_detail);
    END IF;
    IF NEW.active IS DISTINCT FROM OLD.active THEN
        INSERT INTO public.activity_log (actor_id, action, target_type, target_id, detail)
        VALUES (v_actor, 'user.active_changed', 'user', NEW.id::text, v_detail);
    END IF;
    IF NEW.is_admin = OLD.is_admin AND NEW.active = OLD.active THEN
        INSERT INTO public.activity_log (actor_id, action, target_type, target_id, detail)
        VALUES (v_actor, 'user.updated', 'user', NEW.id::text, v_detail);
    END IF;
    RETURN NEW;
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
    NEW.password_resets := app.use_up_resets(NEW.password_resets);
    RETURN NEW;
END;
$$;

-- owners and entries name people without a foreign key, so this keeps those people.
CREATE OR REPLACE FUNCTION app.guard_user_delete()
RETURNS trigger
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM public.data_items i
         WHERE i.owners @> jsonb_build_array(jsonb_build_object('user_id', OLD.id))
            OR i.entries @> jsonb_build_array(jsonb_build_object('submitted_by', OLD.id))
    ) THEN
        RAISE EXCEPTION 'This person owns items or entered values. Disable the account instead.' USING ERRCODE = '23503';
    END IF;
    RETURN OLD;
END;
$$;

CREATE OR REPLACE FUNCTION app.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
BEGIN
    NEW.updated_at := now();
    RETURN NEW;
END;
$$;

-- The application cannot backdate an entry.
CREATE OR REPLACE FUNCTION app.enforce_activity_timestamp()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
BEGIN
    IF current_user = 'ssdf_app' THEN
        NEW.at := now();
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_users_guard_last_admin ON public.users;
CREATE TRIGGER trg_users_guard_last_admin
    BEFORE UPDATE OR DELETE ON public.users
    FOR EACH ROW EXECUTE FUNCTION app.guard_last_active_admin();
DROP TRIGGER IF EXISTS trg_users_guard_admin_fields ON public.users;
CREATE TRIGGER trg_users_guard_admin_fields
    BEFORE INSERT OR UPDATE ON public.users
    FOR EACH ROW EXECUTE FUNCTION app.guard_user_admin_fields();
DROP TRIGGER IF EXISTS trg_users_guard_delete ON public.users;
CREATE TRIGGER trg_users_guard_delete
    BEFORE DELETE ON public.users
    FOR EACH ROW EXECUTE FUNCTION app.guard_user_delete();
DROP TRIGGER IF EXISTS trg_users_end_access ON public.users;
CREATE TRIGGER trg_users_end_access
    BEFORE UPDATE OF sessions_valid_after ON public.users
    FOR EACH ROW EXECUTE FUNCTION app.end_user_access();
DROP TRIGGER IF EXISTS trg_users_end_access_disabled ON public.users;
CREATE TRIGGER trg_users_end_access_disabled
    BEFORE UPDATE OF active ON public.users
    FOR EACH ROW WHEN (OLD.active AND NOT NEW.active)
    EXECUTE FUNCTION app.end_user_access();
DROP TRIGGER IF EXISTS trg_users_set_updated_at ON public.users;
CREATE TRIGGER trg_users_set_updated_at
    BEFORE UPDATE ON public.users
    FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
DROP TRIGGER IF EXISTS trg_users_audit_changes ON public.users;
CREATE TRIGGER trg_users_audit_changes
    AFTER INSERT OR UPDATE OR DELETE ON public.users
    FOR EACH ROW EXECUTE FUNCTION app.audit_user_changes();
DROP TRIGGER IF EXISTS trg_data_items_set_updated_at ON public.data_items;
CREATE TRIGGER trg_data_items_set_updated_at
    BEFORE UPDATE ON public.data_items
    FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
DROP TRIGGER IF EXISTS trg_activity_log_enforce_timestamp ON public.activity_log;
CREATE TRIGGER trg_activity_log_enforce_timestamp
    BEFORE INSERT ON public.activity_log
    FOR EACH ROW EXECUTE FUNCTION app.enforce_activity_timestamp();

-- -----------------------------------------------------------------------------
-- 7. Supabase sign-in hook: puts is_admin and the role name into the access token
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.custom_access_token_hook(event jsonb)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_user_id  uuid;
    v_is_admin boolean;
    v_active   boolean;
    v_claims   jsonb;
    v_app_meta jsonb;
BEGIN
    BEGIN
        v_user_id := nullif(btrim(event ->> 'user_id'), '')::uuid;
    EXCEPTION WHEN invalid_text_representation OR OTHERS THEN
        RETURN jsonb_build_object('error', jsonb_build_object('http_code', 403, 'message', 'Account is not active'));
    END;

    IF v_user_id IS NULL THEN
        RETURN jsonb_build_object('error', jsonb_build_object('http_code', 403, 'message', 'Account is not active'));
    END IF;

    SELECT u.is_admin, u.active
    INTO v_is_admin, v_active
    FROM public.users u
    WHERE u.id = v_user_id;

    IF NOT FOUND OR v_active IS NOT TRUE THEN
        RETURN jsonb_build_object('error', jsonb_build_object('http_code', 403, 'message', 'Account is not active'));
    END IF;

    v_claims := CASE WHEN jsonb_typeof(event -> 'claims') = 'object' THEN event -> 'claims' ELSE '{}'::jsonb END;
    v_app_meta := CASE WHEN jsonb_typeof(v_claims -> 'app_metadata') = 'object' THEN v_claims -> 'app_metadata' ELSE '{}'::jsonb END;
    v_app_meta := v_app_meta || jsonb_build_object('is_admin', v_is_admin, 'role', CASE WHEN v_is_admin THEN 'admin' ELSE 'owner' END);
    v_claims := jsonb_set(v_claims, '{app_metadata}', v_app_meta, true);
    RETURN jsonb_set(event, '{claims}', v_claims, true);
END;
$$;

-- -----------------------------------------------------------------------------
-- 8. Reading data_items: one row per assignment, one row per entered value
-- -----------------------------------------------------------------------------
CREATE OR REPLACE VIEW app.v_assignments WITH (security_invoker = true) AS
SELECT i.id AS item_id, a.*
  FROM public.data_items i
 CROSS JOIN LATERAL jsonb_to_recordset(i.owners) AS a (
       id uuid, user_id uuid, kind text, starts_on date, ends_on date,
       revoked_at timestamptz, created_by uuid, created_at timestamptz);

CREATE OR REPLACE VIEW app.v_entries WITH (security_invoker = true) AS
SELECT i.id AS item_id, i.framework, i.code, i.title, i.unit, e.*
  FROM public.data_items i
 CROSS JOIN LATERAL jsonb_to_recordset(i.entries) AS e (
       id uuid, period text, value text, evidence text, status text, review_note text,
       submitted_by uuid, created_at timestamptz, updated_at timestamptz,
       verified_by uuid, verified_at timestamptz);

-- Keeps the combined columns well-formed whoever writes them.
CREATE OR REPLACE FUNCTION app.owners_valid(p_owners jsonb)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = public, pg_temp
SET datestyle = 'ISO, YMD'
AS $$
    WITH a AS (
        SELECT x.n, x.j ->> 'kind' AS kind, x.j ->> 'user_id' AS user_id, x.j ->> 'revoked_at' AS revoked_at,
               (x.j ->> 'starts_on')::date AS starts_on, (x.j ->> 'ends_on')::date AS ends_on
          FROM jsonb_array_elements(p_owners) WITH ORDINALITY AS x (j, n)
    )
    SELECT NOT EXISTS (
               SELECT 1 FROM a WHERE a.kind IS NULL OR a.kind NOT IN ('owner', 'deputy')
                   OR a.user_id IS NULL OR a.starts_on IS NULL OR a.ends_on < a.starts_on)
       AND NOT EXISTS (
               SELECT 1 FROM a JOIN a b ON b.n > a.n AND b.kind = a.kind
                WHERE a.revoked_at IS NULL AND b.revoked_at IS NULL
                  AND daterange(a.starts_on, a.ends_on, '[]') && daterange(b.starts_on, b.ends_on, '[]'));
$$;

CREATE OR REPLACE FUNCTION app.entries_valid(p_entries jsonb)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
    SELECT NOT EXISTS (
        SELECT 1 FROM jsonb_array_elements(p_entries) AS e (j)
         WHERE e.j ->> 'id' IS NULL OR e.j ->> 'submitted_by' IS NULL OR e.j ->> 'created_at' IS NULL
            OR btrim(COALESCE(e.j ->> 'value', '')) = '' OR btrim(COALESCE(e.j ->> 'period', '')) = ''
            OR COALESCE(e.j ->> 'status', '') NOT IN ('draft', 'submitted', 'verified', 'needs_review', 'rejected'));
$$;

ALTER TABLE public.data_items
    DROP CONSTRAINT IF EXISTS data_items_owners_chk,
    DROP CONSTRAINT IF EXISTS data_items_entries_chk;
ALTER TABLE public.data_items
    ADD CONSTRAINT data_items_owners_chk  CHECK (app.owners_valid(owners)),
    ADD CONSTRAINT data_items_entries_chk CHECK (app.entries_valid(entries));

CREATE OR REPLACE FUNCTION app.today()
RETURNS date
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
    SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date;
$$;

CREATE OR REPLACE FUNCTION app.can_edit_item(p_framework text, p_element text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT EXISTS (
        SELECT 1
          FROM public.users u
         WHERE u.id = (SELECT app.current_user_id())
           AND u.active
           AND (u.is_admin OR EXISTS (
                   SELECT 1
                     FROM public.data_items i
                     JOIN app.v_assignments a ON a.item_id = i.id
                    WHERE i.framework = p_framework
                      AND i.code = p_element
                      AND i.active
                      AND a.user_id = u.id
                      AND a.revoked_at IS NULL
                      AND a.starts_on <= app.today()
                      AND (a.ends_on IS NULL OR a.ends_on >= app.today())))
    );
$$;

-- Raises the precise refusal (ownership_expired or forbidden) when the caller may
-- not edit the item; does nothing when they may.
CREATE OR REPLACE FUNCTION app.assert_can_edit_item(p_framework text, p_element text)
RETURNS void
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_title text;
    v_ended date;
BEGIN
    IF app.can_edit_item(p_framework, p_element) THEN
        RETURN;
    END IF;

    -- Assignments cancelled before they started never gave a right, so they do not count.
    SELECT i.title, e.ended_on
      INTO v_title, v_ended
      FROM public.data_items i
      JOIN app.v_assignments io ON io.item_id = i.id
      JOIN public.users u ON u.id = io.user_id AND u.active
     CROSS JOIN LATERAL (
           SELECT least(io.ends_on, (io.revoked_at AT TIME ZONE 'Asia/Kolkata')::date) AS ended_on
     ) e
     WHERE i.framework = p_framework
       AND i.code = p_element
       AND i.active
       AND io.user_id = app.current_user_id()
       AND (io.revoked_at IS NOT NULL OR io.ends_on < app.today())
       AND e.ended_on >= io.starts_on
     ORDER BY e.ended_on DESC
     LIMIT 1;

    IF FOUND THEN
        RAISE EXCEPTION USING
            ERRCODE = 'P0403',
            MESSAGE = format('Save refused: ownership for "%s" ended on %s.', v_title, to_char(v_ended, 'YYYY-MM-DD')),
            DETAIL  = 'ownership_expired';
    END IF;

    RAISE EXCEPTION USING
        ERRCODE = 'P0403',
        MESSAGE = 'You are not the owner or deputy of this item.',
        DETAIL  = 'forbidden';
END;
$$;

-- One row per active item, with its current (or next) people and the latest value of one period.
CREATE OR REPLACE FUNCTION app.items(p_period text)
RETURNS TABLE (
    id uuid, code text, title text, framework text, unit text,
    owner_id uuid, owner_name text, deputy_id uuid, deputy_name text, start_date date, end_date date,
    open_tasks integer, value_text text, evidence_note text, status text, verified boolean,
    last_edited_by uuid, last_edited_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
    WITH people AS (
        -- Assignments of one kind never overlap, so the earliest one that has not ended is
        -- the current one or, if there is none, the nearest upcoming one.
        SELECT DISTINCT ON (a.item_id, a.kind) a.item_id, a.kind, a.user_id, u.full_name, a.starts_on, a.ends_on
          FROM app.v_assignments a
          JOIN public.users u ON u.id = a.user_id AND u.active
         WHERE a.revoked_at IS NULL AND (a.ends_on IS NULL OR a.ends_on >= app.today())
         ORDER BY a.item_id, a.kind, a.starts_on
    ),
    latest AS (
        SELECT DISTINCT ON (e.item_id) e.*
          FROM app.v_entries e WHERE e.period = p_period
         ORDER BY e.item_id, e.created_at DESC, e.id DESC
    )
    SELECT i.id, i.code, i.title, i.framework, i.unit,
           o.user_id, o.full_name, d.user_id, d.full_name,
           CASE WHEN o.user_id IS NOT NULL THEN o.starts_on ELSE d.starts_on END,
           CASE WHEN o.user_id IS NOT NULL THEN o.ends_on   ELSE d.ends_on   END,
           (SELECT count(*)::integer FROM app.v_entries t
             WHERE t.item_id = i.id AND t.period = p_period AND t.status IN ('draft', 'needs_review')),
           COALESCE(v.value, ''), COALESCE(v.evidence, ''), COALESCE(v.status, ''),
           COALESCE(v.status = 'verified', false), v.submitted_by, v.updated_at
      FROM public.data_items i
      LEFT JOIN people o ON o.item_id = i.id AND o.kind = 'owner'
      LEFT JOIN people d ON d.item_id = i.id AND d.kind = 'deputy'
      LEFT JOIN latest v ON v.item_id = i.id
     WHERE i.active;
$$;

-- -----------------------------------------------------------------------------
-- 9. Assignments (admin only)
--    Errors for the API: SQLSTATE P0400/P0403/P0404/P0409, the API code in DETAIL, a
--    user-safe text in MESSAGE. Lock order everywhere: admin guard, users, data_items.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.assert_admin()
RETURNS void
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    IF NOT app.current_is_admin() THEN
        RAISE EXCEPTION USING
            ERRCODE = 'P0403',
            MESSAGE = 'Only an administrator can do this.',
            DETAIL  = 'forbidden';
    END IF;
END;
$$;

CREATE OR REPLACE FUNCTION app.new_assignment(p_user uuid, p_kind text, p_start date, p_end date)
RETURNS jsonb
LANGUAGE sql
VOLATILE
SET search_path = public, pg_temp
AS $$
    SELECT jsonb_build_object('id', gen_random_uuid(), 'user_id', p_user, 'kind', p_kind, 'starts_on', p_start,
        'ends_on', p_end, 'revoked_at', NULL, 'created_by', app.current_user_id(), 'created_at', now());
$$;

CREATE OR REPLACE FUNCTION app.assign_item_owners(
    p_item_ids uuid[],
    p_owner    uuid,
    p_deputy   uuid,
    p_start    date,
    p_end      date
)
RETURNS integer
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_items uuid[];
    v_count integer;
    v_kind  text;
    v_user  uuid;
BEGIN
    PERFORM app.assert_admin();
    -- Same first lock as every role or status change, so the two cannot deadlock.
    PERFORM pg_advisory_xact_lock(hashtextextended('public.users.admin_guard', 0));

    IF COALESCE(cardinality(p_item_ids), 0) = 0 OR array_position(p_item_ids, NULL) IS NOT NULL THEN
        RAISE EXCEPTION USING
            ERRCODE = 'P0400', MESSAGE = 'Select at least one item.', DETAIL = 'bad_request';
    END IF;
    IF p_owner = p_deputy THEN
        RAISE EXCEPTION USING
            ERRCODE = 'P0409', MESSAGE = 'Owner and deputy must be different people.', DETAIL = 'overlapping_ownership';
    END IF;
    IF p_end < p_start
       OR (p_start IS NULL AND (p_owner IS NOT NULL OR p_deputy IS NOT NULL))
       OR NOT isfinite(COALESCE(p_start, current_date)) OR NOT isfinite(COALESCE(p_end, current_date))
    THEN
        RAISE EXCEPTION USING
            ERRCODE = 'P0400',
            MESSAGE = 'Enter a start date and an end date that is not before it.',
            DETAIL  = 'invalid_dates';
    END IF;

    PERFORM 1 FROM public.users u WHERE u.id IN (p_owner, p_deputy) ORDER BY u.id FOR SHARE;
    IF EXISTS (
        SELECT 1
          FROM unnest(ARRAY[p_owner, p_deputy]) AS p (id)
          LEFT JOIN public.users u ON u.id = p.id
         WHERE p.id IS NOT NULL AND u.id IS NULL
    ) THEN
        RAISE EXCEPTION USING
            ERRCODE = 'P0404', MESSAGE = 'The selected person was not found.', DETAIL = 'not_found';
    END IF;
    IF EXISTS (
        SELECT 1
          FROM public.users u
         WHERE u.id IN (p_owner, p_deputy)
           AND NOT u.active
    ) THEN
        RAISE EXCEPTION USING
            ERRCODE = 'P0400',
            MESSAGE = 'The selected person is disabled.',
            DETAIL  = 'inactive_user';
    END IF;

    SELECT array_agg(DISTINCT x) INTO v_items FROM unnest(p_item_ids) AS x;
    PERFORM 1 FROM public.data_items i
      WHERE i.id = ANY (v_items) AND i.active
      ORDER BY i.id FOR UPDATE;
    GET DIAGNOSTICS v_count = ROW_COUNT;
    IF v_count <> cardinality(v_items) THEN
        RAISE EXCEPTION USING
            ERRCODE = 'P0404', MESSAGE = 'An item was not found. Nothing was changed.', DETAIL = 'not_found';
    END IF;

    FOREACH v_kind IN ARRAY ARRAY['owner', 'deputy'] LOOP
        v_user := CASE v_kind WHEN 'owner' THEN p_owner ELSE p_deputy END;

        UPDATE public.data_items i
           SET owners = COALESCE((
                   SELECT jsonb_agg(CASE
                              WHEN a.j ->> 'kind' <> v_kind OR a.j ->> 'revoked_at' IS NOT NULL THEN a.j
                              WHEN v_user IS NULL THEN
                                  CASE WHEN COALESCE((a.j ->> 'ends_on')::date, 'infinity') >= app.today()
                                       THEN a.j || jsonb_build_object('revoked_at', now()) ELSE a.j END
                              WHEN (a.j ->> 'starts_on')::date < p_start THEN
                                  CASE WHEN COALESCE((a.j ->> 'ends_on')::date, 'infinity') >= p_start
                                       THEN a.j || jsonb_build_object('ends_on', p_start - 1) ELSE a.j END
                              WHEN p_end IS NULL OR (a.j ->> 'starts_on')::date <= p_end
                                  THEN a.j || jsonb_build_object('revoked_at', now())
                              ELSE a.j END ORDER BY a.n)
                     FROM jsonb_array_elements(i.owners) WITH ORDINALITY AS a (j, n)
               ), '[]') || CASE WHEN v_user IS NULL THEN '[]' ELSE jsonb_build_array(
                   app.new_assignment(v_user, v_kind, p_start, p_end)) END
         WHERE i.id = ANY (v_items);
    END LOOP;

    INSERT INTO public.activity_log (actor_id, action, target_type, target_id, detail)
    SELECT app.current_user_id(),
           CASE WHEN p_owner IS NULL AND p_deputy IS NULL THEN 'ownership.ended' ELSE 'ownership.assigned' END,
           'data_item',
           x::text,
           jsonb_build_object('owner_id', p_owner, 'deputy_id', p_deputy, 'start_date', p_start, 'end_date', p_end)
      FROM unnest(v_items) AS x;

    RETURN v_count;
END;
$$;

CREATE OR REPLACE FUNCTION app.end_item_ownership(p_item uuid)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_ended jsonb;
BEGIN
    PERFORM app.assert_admin();

    PERFORM 1 FROM public.data_items i WHERE i.id = p_item FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION USING
            ERRCODE = 'P0404', MESSAGE = 'The item was not found.', DETAIL = 'not_found';
    END IF;

    SELECT jsonb_agg(jsonb_build_object('user_id', a.user_id, 'kind', a.kind, 'starts_on', a.starts_on, 'ends_on', a.ends_on))
      INTO v_ended
      FROM app.v_assignments a
     WHERE a.item_id = p_item AND a.revoked_at IS NULL AND (a.ends_on IS NULL OR a.ends_on >= app.today());
    IF v_ended IS NULL THEN
        RETURN;
    END IF;

    UPDATE public.data_items i
       SET owners = (
               SELECT jsonb_agg(CASE
                          WHEN a.j ->> 'revoked_at' IS NULL AND COALESCE((a.j ->> 'ends_on')::date, 'infinity') >= app.today()
                          THEN a.j || jsonb_build_object('revoked_at', now()) ELSE a.j END ORDER BY a.n)
                 FROM jsonb_array_elements(i.owners) WITH ORDINALITY AS a (j, n))
     WHERE i.id = p_item;

    PERFORM app.log_activity('ownership.ended', 'data_item', p_item::text, jsonb_build_object('ended', v_ended));
END;
$$;

CREATE OR REPLACE FUNCTION app.handover_ownership(p_from uuid, p_to uuid)
RETURNS integer
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_to    public.users%ROWTYPE;
    v_items uuid[];
BEGIN
    PERFORM app.assert_admin();
    -- Same first lock as every role or status change, so the two cannot deadlock.
    PERFORM pg_advisory_xact_lock(hashtextextended('public.users.admin_guard', 0));

    IF p_from IS NULL OR p_to IS NULL OR p_from = p_to THEN
        RAISE EXCEPTION USING
            ERRCODE = 'P0400', MESSAGE = 'Choose two different people.', DETAIL = 'bad_request';
    END IF;

    -- Conflicts with the FOR SHARE in assign_item_owners: an assignment to either
    -- person is either fully visible below or starts after this hand-over.
    PERFORM 1 FROM public.users u WHERE u.id IN (p_from, p_to) ORDER BY u.id FOR NO KEY UPDATE;
    SELECT u.* INTO v_to FROM public.users u WHERE u.id = p_to;
    IF NOT FOUND OR NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_from) THEN
        RAISE EXCEPTION USING
            ERRCODE = 'P0404', MESSAGE = 'The selected person was not found.', DETAIL = 'not_found';
    END IF;
    IF NOT v_to.active THEN
        RAISE EXCEPTION USING
            ERRCODE = 'P0400',
            MESSAGE = 'The successor is disabled. Nothing was changed.',
            DETAIL  = 'inactive_user';
    END IF;

    PERFORM 1 FROM public.data_items i
      WHERE i.owners @> jsonb_build_array(jsonb_build_object('user_id', p_from))
      ORDER BY i.id FOR UPDATE;

    SELECT array_agg(DISTINCT a.item_id) INTO v_items
      FROM app.v_assignments a
     WHERE a.user_id = p_from AND a.revoked_at IS NULL AND (a.ends_on IS NULL OR a.ends_on >= app.today());
    IF v_items IS NULL THEN
        RETURN 0;
    END IF;

    WITH live AS (
        SELECT a.*, bool_or(a.kind = 'owner') OVER (PARTITION BY a.item_id) AS will_own
          FROM app.v_assignments a
         WHERE a.item_id = ANY (v_items) AND a.user_id IN (p_from, p_to)
           AND a.revoked_at IS NULL AND (a.ends_on IS NULL OR a.ends_on >= app.today())
    ),
    added AS (
        -- Where the successor will be the owner they cannot be deputy as well.
        SELECT l.item_id, jsonb_agg(app.new_assignment(p_to, l.kind, greatest(l.starts_on, app.today()), l.ends_on)) AS rows
          FROM live l
         WHERE l.user_id = p_from AND NOT (l.kind = 'deputy' AND l.will_own)
         GROUP BY l.item_id
    )
    UPDATE public.data_items i
       SET owners = (
               SELECT jsonb_agg(CASE WHEN EXISTS (
                              SELECT 1 FROM live l
                               WHERE l.item_id = i.id AND l.id = (a.j ->> 'id')::uuid
                                 AND (l.user_id = p_from OR (l.kind = 'deputy' AND l.will_own)))
                          THEN a.j || jsonb_build_object('revoked_at', now()) ELSE a.j END ORDER BY a.n)
                 FROM jsonb_array_elements(i.owners) WITH ORDINALITY AS a (j, n)
           ) || COALESCE((SELECT added.rows FROM added WHERE added.item_id = i.id), '[]')
     WHERE i.id = ANY (v_items);

    INSERT INTO public.activity_log (actor_id, action, target_type, target_id, detail)
    VALUES (app.current_user_id(), 'ownership.handed_over', 'user', p_from::text,
            jsonb_build_object('from_user_id', p_from, 'to_user_id', p_to, 'item_ids', to_jsonb(v_items)));

    RETURN cardinality(v_items);
EXCEPTION
    WHEN check_violation THEN
        RAISE EXCEPTION USING
            ERRCODE = 'P0400',
            MESSAGE = 'The hand-over could not be completed. Nothing was changed.',
            DETAIL  = 'handover_failed';
END;
$$;

-- -----------------------------------------------------------------------------
-- 10. Values
-- -----------------------------------------------------------------------------

-- Locks an active item and returns it; not_found otherwise.
CREATE OR REPLACE FUNCTION app.lock_item(p_item uuid)
RETURNS public.data_items
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_item public.data_items%ROWTYPE;
BEGIN
    SELECT i.* INTO v_item
      FROM public.data_items i
     WHERE i.id = p_item AND i.active
       FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION USING
            ERRCODE = 'P0404', MESSAGE = 'The item was not found.', DETAIL = 'not_found';
    END IF;
    RETURN v_item;
END;
$$;

-- Replaces the entry with the same id, or adds it.
CREATE OR REPLACE FUNCTION app.put_entry(p_item uuid, p_entry jsonb)
RETURNS void
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    UPDATE public.data_items i
       SET entries = CASE
               WHEN i.entries @> jsonb_build_array(jsonb_build_object('id', p_entry -> 'id')) THEN (
                   SELECT jsonb_agg(CASE WHEN e.j -> 'id' = p_entry -> 'id' THEN p_entry ELSE e.j END ORDER BY e.n)
                     FROM jsonb_array_elements(i.entries) WITH ORDINALITY AS e (j, n))
               ELSE i.entries || jsonb_build_array(p_entry) END
     WHERE i.id = p_item;
$$;

-- The latest entry of an item in one period, or NULL.
CREATE OR REPLACE FUNCTION app.latest_entry(p_entries jsonb, p_period text)
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $$
    SELECT e.j FROM jsonb_array_elements(p_entries) AS e (j)
     WHERE e.j ->> 'period' = p_period
     ORDER BY (e.j ->> 'created_at')::timestamptz DESC, (e.j ->> 'id')::uuid DESC
     LIMIT 1;
$$;

-- Always later than the newest entry of the item, so it is the latest one.
CREATE OR REPLACE FUNCTION app.new_entry(p_entries jsonb, p_period text, p_value text, p_evidence text, p_status text)
RETURNS jsonb
LANGUAGE sql
VOLATILE
SET search_path = public, pg_temp
AS $$
    SELECT jsonb_build_object('id', gen_random_uuid(), 'period', p_period, 'value', p_value, 'evidence', p_evidence,
        'status', p_status, 'review_note', '', 'submitted_by', app.current_user_id(),
        'created_at', t.at, 'updated_at', t.at, 'verified_by', NULL, 'verified_at', NULL)
      FROM (SELECT greatest(clock_timestamp(), (
                SELECT max((e.j ->> 'created_at')::timestamptz) + interval '1 microsecond'
                  FROM jsonb_array_elements(p_entries) AS e (j))) AS at) t;
$$;

CREATE OR REPLACE FUNCTION app.save_item_value(p_item uuid, p_period text, p_value text, p_evidence text)
RETURNS uuid
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_evidence text := COALESCE(p_evidence, '');
    v_item     public.data_items%ROWTYPE;
    v_last     jsonb;
    v_entry    jsonb;
BEGIN
    -- The item lock makes a save wait for a running save or reassignment, so the
    -- right is checked against what is true when the save goes through.
    v_item := app.lock_item(p_item);
    PERFORM app.assert_can_edit_item(v_item.framework, v_item.code);

    IF p_value IS NULL OR length(btrim(p_value)) = 0 OR length(p_value) > 500 OR length(v_evidence) > 2000 THEN
        RAISE EXCEPTION USING
            ERRCODE = 'P0400',
            MESSAGE = 'Enter a value of up to 500 characters and an evidence note of up to 2000.',
            DETAIL  = 'bad_request';
    END IF;
    IF p_period IS NULL OR btrim(p_period) = '' THEN
        RAISE EXCEPTION USING
            ERRCODE = 'P0400', MESSAGE = 'No reporting cycle is set.', DETAIL = 'bad_request';
    END IF;

    -- A value that is or once was verified is never changed: a new entry is added after it.
    v_last := app.latest_entry(v_item.entries, p_period);
    IF v_last ->> 'status' <> 'verified' AND NOT COALESCE((v_last ->> 'was_verified')::boolean, false) THEN
        v_entry := v_last || jsonb_build_object('value', p_value, 'evidence', v_evidence, 'status', 'submitted',
            'review_note', '', 'submitted_by', app.current_user_id(), 'updated_at', clock_timestamp(),
            'verified_by', NULL, 'verified_at', NULL);
    ELSE
        v_entry := app.new_entry(v_item.entries, p_period, p_value, v_evidence, 'submitted');
    END IF;
    PERFORM app.put_entry(p_item, v_entry);

    PERFORM app.log_activity('item.value_saved', 'data_item', p_item::text, jsonb_build_object(
        'entry_id', v_entry ->> 'id',
        'old', CASE WHEN v_last IS NULL THEN NULL ELSE jsonb_build_object(
                   'value_text', v_last ->> 'value', 'evidence_note', v_last ->> 'evidence', 'status', v_last ->> 'status') END,
        'new', jsonb_build_object('value_text', p_value, 'evidence_note', v_evidence, 'status', 'submitted')));
    RETURN (v_entry ->> 'id')::uuid;
END;
$$;

-- Adds an entry by framework and code. An admin may name an item that does not exist yet.
CREATE OR REPLACE FUNCTION app.submit_entry(
    p_framework text, p_code text, p_title text, p_unit text,
    p_period text, p_value text, p_evidence text, p_status text
)
RETURNS uuid
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_item  public.data_items%ROWTYPE;
    v_entry jsonb;
BEGIN
    IF p_status IS NULL OR p_status NOT IN ('draft', 'submitted') THEN
        RAISE EXCEPTION USING
            ERRCODE = 'P0400', MESSAGE = 'A new entry is a draft or submitted.', DETAIL = 'bad_request';
    END IF;
    IF app.current_is_admin() THEN
        INSERT INTO public.data_items (framework, code, title, unit)
        VALUES (p_framework, p_code, p_title, COALESCE(p_unit, ''))
        ON CONFLICT (framework, code) DO NOTHING;
    END IF;

    SELECT i.* INTO v_item FROM public.data_items i
     WHERE i.framework = p_framework AND i.code = p_code FOR UPDATE;
    PERFORM app.assert_can_edit_item(p_framework, p_code);

    v_entry := app.new_entry(v_item.entries, p_period, p_value, COALESCE(p_evidence, ''), p_status);
    PERFORM app.put_entry(v_item.id, v_entry);
    PERFORM app.log_activity('submission.created', 'data_item', v_item.id::text, jsonb_build_object(
        'entry_id', v_entry ->> 'id', 'value_text', p_value, 'period', p_period, 'status', p_status));
    RETURN (v_entry ->> 'id')::uuid;
END;
$$;

-- Admin decision on one entry. p_seen is the updated_at the admin was looking at: a value
-- that changed in the meantime is never verified unseen. NULL skips that check.
CREATE OR REPLACE FUNCTION app.set_entry_status(p_entry uuid, p_status text, p_note text, p_seen timestamptz)
RETURNS uuid
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_item  public.data_items%ROWTYPE;
    v_entry jsonb;
    v_open  boolean := p_status = 'submitted';
BEGIN
    PERFORM app.assert_admin();
    IF p_status IS NULL OR p_status NOT IN ('submitted', 'verified', 'needs_review', 'rejected')
       OR (p_status = 'verified' AND p_seen IS NULL)
    THEN
        RAISE EXCEPTION USING
            ERRCODE = 'P0400', MESSAGE = 'This status cannot be set.', DETAIL = 'bad_request';
    END IF;

    SELECT i.* INTO v_item FROM public.data_items i
     WHERE i.entries @> jsonb_build_array(jsonb_build_object('id', p_entry)) FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION USING
            ERRCODE = 'P0404', MESSAGE = 'The entry was not found.', DETAIL = 'not_found';
    END IF;
    SELECT e.j INTO v_entry FROM jsonb_array_elements(v_item.entries) AS e (j) WHERE e.j ->> 'id' = p_entry::text;

    IF p_seen IS DISTINCT FROM (v_entry ->> 'updated_at')::timestamptz AND p_seen IS NOT NULL THEN
        RAISE EXCEPTION USING
            ERRCODE = 'P0409',
            MESSAGE = 'The value changed after you opened it. Check the new value, then verify it.',
            DETAIL  = 'value_changed';
    END IF;

    PERFORM app.put_entry(v_item.id, v_entry || jsonb_build_object(
        'status', p_status, 'review_note', COALESCE(p_note, ''), 'updated_at', clock_timestamp(),
        'verified_by', CASE WHEN v_open THEN NULL ELSE app.current_user_id() END,
        'verified_at', CASE WHEN v_open THEN NULL ELSE now() END));
    PERFORM app.log_activity(
        CASE WHEN p_status = 'verified' THEN 'item.value_verified' ELSE 'submission.status_changed' END,
        'data_item', v_item.id::text, jsonb_build_object(
            'entry_id', p_entry, 'value_text', v_entry ->> 'value', 'edited_by', v_entry ->> 'submitted_by',
            'old_status', v_entry ->> 'status', 'new_status', p_status, 'review_note', COALESCE(p_note, '')));
    RETURN p_entry;
END;
$$;

-- Verifies the latest value of an item.
CREATE OR REPLACE FUNCTION app.verify_item_value(p_item uuid, p_period text, p_seen timestamptz)
RETURNS uuid
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_last jsonb;
BEGIN
    PERFORM app.assert_admin();
    v_last := app.latest_entry((app.lock_item(p_item)).entries, p_period);
    IF v_last IS NULL THEN
        RAISE EXCEPTION USING
            ERRCODE = 'P0400', MESSAGE = 'There is no value to verify.', DETAIL = 'no_value';
    END IF;
    -- Already verified: keep who verified it first.
    IF v_last ->> 'status' = 'verified' THEN
        RETURN (v_last ->> 'id')::uuid;
    END IF;
    RETURN app.set_entry_status((v_last ->> 'id')::uuid, 'verified', '', COALESCE(p_seen, '-infinity'));
END;
$$;

-- -----------------------------------------------------------------------------
-- 11. The items Module 1 starts with (no values, no people)
-- -----------------------------------------------------------------------------
-- Only for a new database. Not once Module 2 is installed, where items come from the dictionary.
DO $$
BEGIN
    IF to_regclass('public.attributes') IS NOT NULL OR EXISTS (SELECT 1 FROM public.data_items) THEN
        RETURN;
    END IF;
    INSERT INTO public.data_items (framework, code, title, unit) VALUES
        ('NAAC',       '2.4.2',   'Full-time teachers with PhD',                     '%'),
        ('NAAC',       '2.2.2',   'Student-Full-time teacher ratio',                 'ratio'),
        ('NAAC',       '3.1.1',   'Extramural research funding received',            'INR Cr'),
        ('NAAC',       '3.4.3',   'Extension and outreach programmes conducted',     'count'),
        ('NAAC',       '5.2.1',   'Graduating students placed or progressed',        '%'),
        ('NIRF',       'TLR-FSR', 'Faculty-Student Ratio score input',               'ratio'),
        ('NIRF',       'RP-PU',   'Indexed publications (Scopus / WoS)',             'papers'),
        ('NIRF',       'GO-GPH',  'Graduating students median salary',               'INR LPA'),
        ('ESG',        'ENV-01',  'Renewable energy share of campus demand',         '%'),
        ('ESG',        'ENV-04',  'Treated wastewater recycled on campus',           '%'),
        ('ESG',        'SOC-02',  'First-generation learner scholarship coverage',   '%'),
        ('AQAR',       'AQ-1.1',  'Curriculum revision coverage across programmes',  '%'),
        ('AQAR',       'AQ-6.5',  'IQAC quality audit cycles completed',             'cycles'),
        ('IQAC',       'IQ-01',   'Departmental quality leads onboarded',            '%'),
        ('IQAC',       'IQ-02',   'Student feedback synthesis completion',           '%'),
        ('GOVERNANCE', 'GOV-01',  'DPDP 2023 data minimisation audit sign-off',      '%'),
        ('GOVERNANCE', 'GOV-03',  'Statutory committee meeting minutes archived',    'meetings');
END $$;

-- -----------------------------------------------------------------------------
-- 12. Privileges and row level security
--     ssdf_app is the backend. The browser roles reach nothing except their own users row.
-- -----------------------------------------------------------------------------
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
REVOKE ALL ON TABLE public.users, public.data_items, public.activity_log
    FROM PUBLIC, anon, authenticated, ssdf_app;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC, anon, authenticated;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA app FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.custom_access_token_hook(jsonb) FROM PUBLIC, anon, authenticated, ssdf_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM PUBLIC, anon, authenticated;

GRANT USAGE ON SCHEMA public, app TO ssdf_app;
GRANT USAGE ON SCHEMA public TO authenticated, supabase_auth_admin;

-- Every column of users except password_resets.
GRANT SELECT (id, full_name, username, email, is_admin, active, must_change_password, temp_password_expires_at,
              invite_status, invite_seq, last_login_at, sessions_valid_after, created_at, updated_at)
    ON public.users TO ssdf_app, authenticated;
GRANT INSERT (id, full_name, username, email, is_admin, active, must_change_password, temp_password_expires_at,
              invite_status, invite_seq)
    ON public.users TO ssdf_app;
GRANT UPDATE (full_name, username, is_admin, active, must_change_password, temp_password_expires_at,
              invite_status, invite_seq, last_login_at, sessions_valid_after, updated_at)
    ON public.users TO ssdf_app;
REVOKE ALL ON TABLE public.users FROM supabase_auth_admin;
GRANT SELECT (id, is_admin, active) ON public.users TO supabase_auth_admin;
GRANT EXECUTE ON FUNCTION public.custom_access_token_hook(jsonb) TO supabase_auth_admin;

GRANT SELECT ON public.data_items, app.v_assignments, app.v_entries TO ssdf_app;
GRANT SELECT, INSERT ON public.activity_log TO ssdf_app;

GRANT EXECUTE ON FUNCTION
    app.current_user_id(),
    app.current_is_admin(),
    app.current_is_active_user(),
    app.log_activity(text, text, text, jsonb),
    app.lookup_login_account(text),
    app.count_recent_login_failures(text, interval),
    app.count_recent_login_failures_ip(inet, interval),
    app.record_login_event(uuid, text, inet, text),
    app.touch_last_login(uuid),
    app.get_access_state(uuid),
    app.bootstrap_first_admin(uuid, text, text, text),
    app.create_password_reset(text, text, inet, interval, integer),
    app.claim_password_reset(text),
    app.complete_password_reset(uuid),
    app.today(),
    app.can_edit_item(text, text),
    app.items(text),
    app.assign_item_owners(uuid[], uuid, uuid, date, date),
    app.end_item_ownership(uuid),
    app.handover_ownership(uuid, uuid),
    app.save_item_value(uuid, text, text, text),
    app.submit_entry(text, text, text, text, text, text, text, text),
    app.set_entry_status(uuid, text, text, timestamptz),
    app.verify_item_value(uuid, text, timestamptz)
TO ssdf_app;

ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS users_ssdf_select ON public.users;
CREATE POLICY users_ssdf_select ON public.users FOR SELECT TO ssdf_app USING (true);
DROP POLICY IF EXISTS users_ssdf_insert ON public.users;
CREATE POLICY users_ssdf_insert ON public.users FOR INSERT TO ssdf_app
    WITH CHECK ((SELECT app.current_is_admin()));
-- Which fields may change is decided by app.guard_user_admin_fields.
DROP POLICY IF EXISTS users_ssdf_update ON public.users;
CREATE POLICY users_ssdf_update ON public.users FOR UPDATE TO ssdf_app USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS users_authenticated_select ON public.users;
CREATE POLICY users_authenticated_select ON public.users FOR SELECT TO authenticated
    USING (id = (SELECT auth.uid()));
DROP POLICY IF EXISTS users_supabase_auth_admin_select ON public.users;
CREATE POLICY users_supabase_auth_admin_select ON public.users FOR SELECT TO supabase_auth_admin USING (true);

ALTER TABLE public.data_items ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS data_items_ssdf_select ON public.data_items;
CREATE POLICY data_items_ssdf_select ON public.data_items FOR SELECT TO ssdf_app
    USING ((SELECT app.current_is_active_user()));

ALTER TABLE public.activity_log ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS activity_log_ssdf_select ON public.activity_log;
CREATE POLICY activity_log_ssdf_select ON public.activity_log FOR SELECT TO ssdf_app
    USING ((SELECT app.current_is_admin())
           OR (action LIKE 'login.%' AND target_type = 'user' AND target_id = (SELECT app.current_user_id())::text));
-- Sign-ins are written only by app.record_login_event.
DROP POLICY IF EXISTS activity_log_ssdf_insert ON public.activity_log;
CREATE POLICY activity_log_ssdf_insert ON public.activity_log FOR INSERT TO ssdf_app
    WITH CHECK ((actor_id IS NULL OR actor_id = (SELECT app.current_user_id())) AND action NOT LIKE 'login.%');

COMMIT;

SELECT 'Module 1 is installed' AS result,
       (SELECT count(*) FROM information_schema.tables
         WHERE table_schema = 'public' AND table_type = 'BASE TABLE') AS tables_in_public,
       (SELECT count(*) FROM public.users WHERE is_admin AND active) AS active_admins,
       (SELECT count(*) FROM public.users) AS users,
       (SELECT count(*) FROM public.data_items) AS data_items;
