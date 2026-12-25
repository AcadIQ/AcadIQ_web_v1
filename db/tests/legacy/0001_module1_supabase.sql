    -- =============================================================================
    -- AcadIQ Identity, RBAC & Auth Provisioning (Single-University 3-Table Schema)
    -- Single Combined Supabase SQL Editor Script (3 Tables, 2 Enums)
    -- Target: PostgreSQL 15+ / Supabase Cloud
    -- Canonical Spec: docs/auth-provisioning/CONTRACT.md §2
    -- =============================================================================

    -- -----------------------------------------------------------------------------
    -- 0. DESTRUCTIVE RESET GUARD
    --    v_do_reset := true DROPS ALL ACCOUNTS AND DATA. Leave it false on any live database.
    --    Never touches schema auth. Zero psql meta-commands.
    -- -----------------------------------------------------------------------------
    DO $$
    DECLARE
        v_do_reset boolean := false;
        v_tbl      text;
        v_enum     text;
        v_fn       record;
        v_tables   text[] := ARRAY[
            'tenants',
            'profiles',
            'users',
            'role_permissions',
            'element_owners',
            'guest_grants',
            'login_events',
            'audit_log',
            'frameworks',
            'submissions',
            'dashboard_items',
            'module1_control_states',
            'tenant_cycle_settings',
            'framework_readiness',
            'overview_kpis',
            'executive_observations',
            'data_confidence_metrics',
            'module_rollouts',
            'validation_gates',
            'data_connectors',
            'domain_owners',
            'institution_settings',
            'platform_modules',
            'control_state_extensions',
            'item_owners',
            'ownership_items',
            'password_reset_tokens'
        ];
        v_enums    text[] := ARRAY[
            'app_role',
            'tenant_tier',
            'tenant_status',
            'ownership_kind',
            'login_result',
            'permission_action',
            'permission_resource',
            'observation_severity',
            'module_rollout_status',
            'connector_status',
            'validation_gate_mode'
        ];
    BEGIN
        IF v_do_reset THEN
            FOREACH v_tbl IN ARRAY v_tables LOOP
                EXECUTE format('DROP TABLE IF EXISTS public.%I CASCADE', v_tbl);
            END LOOP;

            IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'app') THEN
                FOR v_fn IN
                    SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS args
                    FROM pg_proc p
                    JOIN pg_namespace n ON n.oid = p.pronamespace
                    WHERE n.nspname = 'app'
                    AND p.prokind IN ('f', 'w')
                LOOP
                    EXECUTE format('DROP FUNCTION IF EXISTS app.%I(%s) CASCADE', v_fn.proname, v_fn.args);
                END LOOP;
            END IF;

            DROP FUNCTION IF EXISTS public.custom_access_token_hook(jsonb) CASCADE;

            FOREACH v_enum IN ARRAY v_enums LOOP
                EXECUTE format('DROP TYPE IF EXISTS public.%I CASCADE', v_enum);
            END LOOP;
        END IF;
    END $$;

    -- -----------------------------------------------------------------------------
    -- 1. Schemas
    -- -----------------------------------------------------------------------------
    CREATE SCHEMA IF NOT EXISTS public;
    CREATE SCHEMA IF NOT EXISTS app;

    COMMENT ON SCHEMA app IS 'Security context, auth/provisioning helpers, and trigger functions. Never owned by ssdf_app.';

    -- -----------------------------------------------------------------------------
    -- 2. Enums (public — 2 canonical enums)
    -- -----------------------------------------------------------------------------
    DO $$
    BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE n.nspname = 'public' AND t.typname = 'app_role') THEN
            CREATE TYPE public.app_role AS ENUM ('admin', 'owner', 'reviewer', 'viewer', 'guest');
        END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE n.nspname = 'public' AND t.typname = 'login_result') THEN
            CREATE TYPE public.login_result AS ENUM ('success', 'failure', 'locked', 'disabled');
        END IF;
    END $$;

    -- -----------------------------------------------------------------------------
    -- 3. Core 3 Tables in public (Idempotent + Upgrade-Safe)
    -- -----------------------------------------------------------------------------

    -- 3.1 public.users — Single-university user accounts 1:1 with auth.users(id)
    CREATE TABLE IF NOT EXISTS public.users (
        id                       uuid            NOT NULL,
        full_name                text            NOT NULL,
        username                 text            NULL,
        email                    text            NOT NULL,
        role                     public.app_role NOT NULL DEFAULT 'viewer',
        active                   boolean         NOT NULL DEFAULT true,
        must_change_password     boolean         NOT NULL DEFAULT true,
        temp_password_expires_at timestamptz     NULL,
        invite_status            text            NOT NULL DEFAULT 'pending',
        invite_seq               integer         NOT NULL DEFAULT 0,
        last_login_at            timestamptz     NULL,
        created_at               timestamptz     NOT NULL DEFAULT now(),
        updated_at               timestamptz     NOT NULL DEFAULT now(),
        CONSTRAINT users_pkey                    PRIMARY KEY (id),
        CONSTRAINT users_id_auth_users_fk        FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE,
        CONSTRAINT users_full_name_len_chk       CHECK (length(btrim(full_name)) BETWEEN 2 AND 120),
        CONSTRAINT users_username_format_chk     CHECK (username IS NULL OR username ~ '^[a-z0-9_.-]{3,32}$'),
        CONSTRAINT users_email_nonempty_chk      CHECK (length(btrim(email)) > 0),
        CONSTRAINT users_invite_status_chk       CHECK (invite_status IN ('pending', 'sent', 'failed', 'accepted'))
    );
    ALTER TABLE public.users
        ADD COLUMN IF NOT EXISTS username                 text        NULL,
        ADD COLUMN IF NOT EXISTS must_change_password     boolean     NOT NULL DEFAULT true,
        ADD COLUMN IF NOT EXISTS temp_password_expires_at timestamptz NULL,
        ADD COLUMN IF NOT EXISTS invite_status            text        NOT NULL DEFAULT 'pending',
        ADD COLUMN IF NOT EXISTS invite_seq               integer     NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS last_login_at            timestamptz NULL,
        DROP CONSTRAINT IF EXISTS users_created_by_fk,
        DROP CONSTRAINT IF EXISTS users_apex_admin_role_chk,
        DROP COLUMN IF EXISTS is_admin,
        DROP COLUMN IF EXISTS is_apex_admin,
        DROP COLUMN IF EXISTS password_changed_at,
        DROP COLUMN IF EXISTS created_by;

    DROP INDEX IF EXISTS public.users_created_at_idx;
    DROP INDEX IF EXISTS public.users_single_apex_admin_uniq;
    DROP INDEX IF EXISTS public.users_created_by_idx;
    CREATE UNIQUE INDEX IF NOT EXISTS users_lower_email_uniq ON public.users (lower(email));
    CREATE UNIQUE INDEX IF NOT EXISTS users_lower_username_uniq ON public.users (lower(username)) WHERE username IS NOT NULL;
    CREATE INDEX IF NOT EXISTS users_role_active_idx ON public.users (role, active);
    CREATE INDEX IF NOT EXISTS users_active_admins_idx ON public.users (id) WHERE role = 'admin' AND active = true;
    CREATE INDEX IF NOT EXISTS users_created_at_id_idx ON public.users (created_at DESC, id DESC);
    COMMENT ON TABLE public.users IS 'Single-university admin-provisioned users 1:1 with auth.users(id); tracks onboarding gate and invite state.';

    -- 3.2 public.login_events — Append-only authentication log
    CREATE TABLE IF NOT EXISTS public.login_events (
        id        bigint              GENERATED ALWAYS AS IDENTITY,
        user_id   uuid                NULL,
        email     text                NOT NULL,
        at        timestamptz         NOT NULL DEFAULT now(),
        ip        inet                NULL,
        result    public.login_result NOT NULL,
        CONSTRAINT login_events_pkey               PRIMARY KEY (id),
        CONSTRAINT login_events_user_id_fk         FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE SET NULL,
        CONSTRAINT login_events_email_nonempty_chk CHECK (length(btrim(email)) > 0)
    );
    DROP INDEX IF EXISTS public.login_events_email_at_idx;
    DROP INDEX IF EXISTS public.login_events_ip_at_idx;
    CREATE INDEX IF NOT EXISTS login_events_failures_email_at_idx ON public.login_events (lower(email), at DESC) WHERE result IN ('failure', 'disabled');
    CREATE INDEX IF NOT EXISTS login_events_failures_ip_at_idx ON public.login_events (ip, at DESC) WHERE ip IS NOT NULL AND result IN ('failure', 'disabled');
    CREATE INDEX IF NOT EXISTS login_events_user_id_idx ON public.login_events (user_id) WHERE user_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS login_events_at_idx ON public.login_events (at DESC);
    COMMENT ON TABLE public.login_events IS 'Append-only authentication attempt log; user_id is nullable for unknown-account attempts.';

    -- 3.3 public.audit_log — Append-only institutional audit trail
    CREATE TABLE IF NOT EXISTS public.audit_log (
        id          bigint      GENERATED ALWAYS AS IDENTITY,
        actor_id    uuid        NULL,
        action      text        NOT NULL,
        target_type text        NOT NULL,
        target_id   text        NOT NULL,
        detail      jsonb       NOT NULL DEFAULT '{}'::jsonb,
        at          timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT audit_log_pkey                     PRIMARY KEY (id),
        CONSTRAINT audit_log_action_nonempty_chk      CHECK (length(btrim(action)) > 0),
        CONSTRAINT audit_log_target_type_nonempty_chk CHECK (length(btrim(target_type)) > 0),
        CONSTRAINT audit_log_target_id_nonempty_chk   CHECK (length(btrim(target_id)) > 0),
        CONSTRAINT audit_log_detail_object_chk        CHECK (jsonb_typeof(detail) = 'object')
    );
    CREATE INDEX IF NOT EXISTS audit_log_at_idx ON public.audit_log (at DESC);
    CREATE INDEX IF NOT EXISTS audit_log_actor_idx ON public.audit_log (actor_id, at DESC);
    CREATE INDEX IF NOT EXISTS audit_log_target_idx ON public.audit_log (target_type, target_id);
    COMMENT ON TABLE public.audit_log IS 'Append-only audit trail for identity, role, and password mutations.';

    -- -----------------------------------------------------------------------------
    -- 4. Security Context, Login, Gate & Bootstrap Helpers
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
            AND u.role = 'admin'
        );
    $$;

    -- Resolves active email for active users only (NULL if missing/inactive)
    CREATE OR REPLACE FUNCTION app.resolve_login_email(
        p_identifier text
    )
    RETURNS text
    LANGUAGE plpgsql
    STABLE
    SECURITY DEFINER
    SET search_path = public, pg_temp
    AS $$
    DECLARE
        v_ident text := nullif(btrim(p_identifier), '');
        v_email text;
    BEGIN
        IF v_ident IS NULL THEN
            RETURN NULL;
        END IF;

        IF position('@' IN v_ident) > 0 THEN
            SELECT u.email
            INTO v_email
            FROM public.users u
            WHERE u.active = true
            AND lower(u.email) = lower(v_ident);
        ELSE
            SELECT u.email
            INTO v_email
            FROM public.users u
            WHERE u.active = true
            AND u.username IS NOT NULL
            AND lower(u.username) = lower(v_ident);
        END IF;

        RETURN v_email;
    END;
    $$;

    -- Resolves user by email or username regardless of active flag
    -- so POST /auth/login can verify password with Supabase before evaluating active / temp_expired.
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
            SELECT u.id, u.email, u.full_name, u.role::text, (u.role = 'admin'::public.app_role), u.active
            FROM public.users u
            WHERE lower(u.email) = lower(v_ident);
        ELSE
            RETURN QUERY
            SELECT u.id, u.email, u.full_name, u.role::text, (u.role = 'admin'::public.app_role), u.active
            FROM public.users u
            WHERE u.username IS NOT NULL
            AND lower(u.username) = lower(v_ident);
        END IF;
    END;
    $$;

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
                AND le.at >= now() - p_window
            )
        END;
    $$;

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
            ELSE (
                SELECT count(*)
                FROM public.login_events le
                WHERE le.result IN ('failure', 'disabled')
                AND le.ip = p_ip
                AND le.at >= now() - p_window
            )
        END;
    $$;

    CREATE OR REPLACE FUNCTION app.record_login_event(
        p_user   uuid,
        p_email  text,
        p_ip     inet,
        p_result public.login_result
    )
    RETURNS void
    LANGUAGE sql
    VOLATILE
    SECURITY DEFINER
    SET search_path = public, pg_temp
    AS $$
        INSERT INTO public.login_events (user_id, email, ip, result)
        VALUES (p_user, p_email, p_ip, p_result);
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

    CREATE OR REPLACE FUNCTION app.get_gate_state(p_user uuid)
    RETURNS TABLE (
        user_exists          boolean,
        active               boolean,
        must_change_password boolean,
        temp_expired         boolean
    )
    LANGUAGE plpgsql
    STABLE
    SECURITY DEFINER
    SET search_path = public, pg_temp
    AS $$
    BEGIN
        IF p_user IS NOT NULL THEN
            RETURN QUERY
            SELECT
                true,
                u.active,
                u.must_change_password,
                (u.must_change_password AND u.temp_password_expires_at IS NOT NULL AND u.temp_password_expires_at <= now())
            FROM public.users u
            WHERE u.id = p_user;

            IF FOUND THEN
                RETURN;
            END IF;
        END IF;

        RETURN QUERY SELECT false, false, false, false;
    END;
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
            WHERE u.role = 'admin'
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
            AND u.role = 'admin'
            AND u.active = true
        ) THEN
            RETURN;
        END IF;

        INSERT INTO public.users (
            id, full_name, username, email,
            role, active,
            must_change_password, temp_password_expires_at,
            invite_status, invite_seq
        ) VALUES (
            p_user, v_full_name, v_username, v_email,
            'admin'::public.app_role, true,
            false, NULL,
            'accepted', 0
        )
        ON CONFLICT (id) DO UPDATE
            SET full_name                = EXCLUDED.full_name,
                username                 = COALESCE(EXCLUDED.username, public.users.username),
                email                    = EXCLUDED.email,
                role                     = 'admin'::public.app_role,
                active                   = true,
                must_change_password     = false,
                temp_password_expires_at = NULL,
                invite_status            = 'accepted';
    END;
    $$;

    -- -----------------------------------------------------------------------------
    -- 5. Lifecycle, Audit & Timestamp Triggers
    -- -----------------------------------------------------------------------------

    -- Last-Active-Admin Guard (ACID serializable under READ COMMITTED & REPEATABLE READ)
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
        IF OLD.role = 'admin' AND OLD.active = true THEN
            IF TG_OP = 'UPDATE' AND NOT (NEW.role <> 'admin' OR NEW.active = false) THEN
                RETURN NEW;
            END IF;

            PERFORM pg_advisory_xact_lock(hashtextextended('public.users.admin_guard', 0));
            PERFORM 1 FROM public.users u
            WHERE u.role = 'admin' AND u.active = true AND u.id <> OLD.id
            ORDER BY u.id FOR UPDATE;

            SELECT count(*) INTO v_remaining FROM public.users u
            WHERE u.role = 'admin' AND u.active = true AND u.id <> OLD.id;

            IF v_remaining = 0 THEN
                RAISE EXCEPTION 'Cannot remove, demote, or deactivate the last active admin'
                    USING ERRCODE = 'P0409';
            END IF;
        END IF;
        RETURN COALESCE(NEW, OLD);
    END;
    $$;

    DROP TRIGGER IF EXISTS trg_users_guard_last_admin ON public.users;
    CREATE TRIGGER trg_users_guard_last_admin
        BEFORE UPDATE OR DELETE ON public.users
        FOR EACH ROW EXECUTE FUNCTION app.guard_last_active_admin();

    -- User Audit Trigger (INSERT, UPDATE, DELETE)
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

        v_detail := jsonb_build_object('old', to_jsonb(OLD), 'new', to_jsonb(NEW));
        IF NEW.role IS DISTINCT FROM OLD.role THEN
            INSERT INTO public.audit_log (actor_id, action, target_type, target_id, detail)
            VALUES (v_actor, 'user.role_changed', 'user', NEW.id::text, v_detail);
        END IF;
        IF NEW.active IS DISTINCT FROM OLD.active THEN
            INSERT INTO public.audit_log (actor_id, action, target_type, target_id, detail)
            VALUES (v_actor, 'user.active_changed', 'user', NEW.id::text, v_detail);
        END IF;
        IF NEW IS DISTINCT FROM OLD AND NEW.role = OLD.role AND NEW.active = OLD.active THEN
            INSERT INTO public.audit_log (actor_id, action, target_type, target_id, detail)
            VALUES (v_actor, 'user.updated', 'user', NEW.id::text, v_detail);
        END IF;
        RETURN NEW;
    END;
    $$;

    DROP TRIGGER IF EXISTS trg_users_audit_changes ON public.users;
    CREATE TRIGGER trg_users_audit_changes
        AFTER INSERT OR UPDATE OR DELETE ON public.users
        FOR EACH ROW EXECUTE FUNCTION app.audit_user_changes();

    -- Audit log timestamp guard (unconditional server timestamp)
    CREATE OR REPLACE FUNCTION app.enforce_audit_log_timestamp()
    RETURNS trigger
    LANGUAGE plpgsql
    VOLATILE
    SECURITY INVOKER
    SET search_path = public, pg_temp
    AS $$
    BEGIN
        NEW.at := now();
        RETURN NEW;
    END;
    $$;

    DROP TRIGGER IF EXISTS trg_audit_log_enforce_timestamp ON public.audit_log;
    CREATE TRIGGER trg_audit_log_enforce_timestamp
        BEFORE INSERT ON public.audit_log
        FOR EACH ROW EXECUTE FUNCTION app.enforce_audit_log_timestamp();

    -- Updated-At Maintenance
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

    DROP TRIGGER IF EXISTS trg_users_set_updated_at ON public.users;
    CREATE TRIGGER trg_users_set_updated_at
        BEFORE UPDATE ON public.users
        FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

    -- -----------------------------------------------------------------------------
    -- 6. Custom Access Token Hook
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
        v_role     public.app_role;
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

        SELECT u.role, u.active
        INTO v_role, v_active
        FROM public.users u
        WHERE u.id = v_user_id;

        IF NOT FOUND OR v_active IS NOT TRUE THEN
            RETURN jsonb_build_object('error', jsonb_build_object('http_code', 403, 'message', 'Account is not active'));
        END IF;

        v_claims := CASE WHEN jsonb_typeof(event -> 'claims') = 'object' THEN event -> 'claims' ELSE '{}'::jsonb END;
        v_app_meta := CASE WHEN jsonb_typeof(v_claims -> 'app_metadata') = 'object' THEN v_claims -> 'app_metadata' ELSE '{}'::jsonb END;
        v_app_meta := v_app_meta || jsonb_build_object('role', v_role::text);
        v_claims := jsonb_set(v_claims, '{app_metadata}', v_app_meta, true);
        RETURN jsonb_set(event, '{claims}', v_claims, true);
    END;
    $$;

    -- -----------------------------------------------------------------------------
    -- 7. Roles, Revocations, Least-Privilege Grants & RLS Policies
    -- -----------------------------------------------------------------------------
    DO $$
    BEGIN
        CREATE ROLE ssdf_app WITH LOGIN PASSWORD 'CHANGE_ME' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END $$;

    REVOKE CREATE ON SCHEMA public FROM PUBLIC;
    REVOKE ALL ON SCHEMA app FROM PUBLIC, anon, authenticated;
    REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, anon, authenticated;
    REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC, anon, authenticated;
    REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC, anon, authenticated;
    REVOKE ALL ON ALL FUNCTIONS IN SCHEMA app FROM PUBLIC, anon, authenticated;
    REVOKE ALL ON FUNCTION public.custom_access_token_hook(jsonb) FROM PUBLIC, anon, authenticated, ssdf_app;

    ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM PUBLIC, anon, authenticated;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM PUBLIC, anon, authenticated;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM PUBLIC, anon, authenticated;
    ALTER DEFAULT PRIVILEGES IN SCHEMA app REVOKE ALL ON FUNCTIONS FROM PUBLIC, anon, authenticated;

    -- Minimum grants for ssdf_app
    GRANT USAGE ON SCHEMA public, app TO ssdf_app;

    REVOKE ALL ON public.users FROM ssdf_app;
    GRANT SELECT, INSERT ON public.users TO ssdf_app;
    GRANT UPDATE (
        full_name, username, role, active,
        must_change_password, temp_password_expires_at,
        invite_status, invite_seq,
        last_login_at, updated_at
    ) ON public.users TO ssdf_app;

    GRANT SELECT, INSERT ON public.login_events, public.audit_log TO ssdf_app;
    GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ssdf_app;

    GRANT EXECUTE ON FUNCTION
        app.current_user_id(),
        app.current_is_admin(),
        app.resolve_login_email(text),
        app.lookup_login_account(text),
        app.count_recent_login_failures(text, interval),
        app.count_recent_login_failures_ip(inet, interval),
        app.record_login_event(uuid, text, inet, public.login_result),
        app.touch_last_login(uuid),
        app.get_gate_state(uuid),
        app.bootstrap_first_admin(uuid, text, text, text)
    TO ssdf_app;

    -- Browser & Auth Hook minimum grants
    GRANT USAGE ON SCHEMA public TO authenticated, supabase_auth_admin;
    GRANT SELECT ON public.users TO authenticated;
    GRANT SELECT ON public.users TO supabase_auth_admin;
    GRANT EXECUTE ON FUNCTION public.custom_access_token_hook(jsonb) TO supabase_auth_admin;

    -- Enable RLS across every public table and configure policies
    ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS users_ssdf_select ON public.users;
    CREATE POLICY users_ssdf_select ON public.users FOR SELECT TO ssdf_app
        USING (true);
    DROP POLICY IF EXISTS users_ssdf_insert ON public.users;
    CREATE POLICY users_ssdf_insert ON public.users FOR INSERT TO ssdf_app
        WITH CHECK ((select app.current_is_admin()));
    DROP POLICY IF EXISTS users_ssdf_update ON public.users;
    CREATE POLICY users_ssdf_update ON public.users FOR UPDATE TO ssdf_app
        USING (true)
        WITH CHECK (true);
    DROP POLICY IF EXISTS users_authenticated_select ON public.users;
    CREATE POLICY users_authenticated_select ON public.users FOR SELECT TO authenticated
        USING (id = (select auth.uid()));
    DROP POLICY IF EXISTS users_supabase_auth_admin_select ON public.users;
    CREATE POLICY users_supabase_auth_admin_select ON public.users FOR SELECT TO supabase_auth_admin
        USING (true);

    ALTER TABLE public.login_events ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS login_events_ssdf_select ON public.login_events;
    CREATE POLICY login_events_ssdf_select ON public.login_events FOR SELECT TO ssdf_app
        USING (true);
    DROP POLICY IF EXISTS login_events_ssdf_insert ON public.login_events;
    CREATE POLICY login_events_ssdf_insert ON public.login_events FOR INSERT TO ssdf_app
        WITH CHECK (true);

    ALTER TABLE public.audit_log ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS audit_log_ssdf_select ON public.audit_log;
    CREATE POLICY audit_log_ssdf_select ON public.audit_log FOR SELECT TO ssdf_app
        USING (true);
    DROP POLICY IF EXISTS audit_log_ssdf_insert ON public.audit_log;
    CREATE POLICY audit_log_ssdf_insert ON public.audit_log FOR INSERT TO ssdf_app
        WITH CHECK (actor_id IS NULL OR actor_id = (select app.current_user_id()));

    -- =============================================================================
    -- MANUAL POST-MIGRATION SETUP (COMMENTED OUT — DO NOT AUTO-RUN)
    -- =============================================================================
    -- 1. Rotate ssdf_app password:
    --    ALTER ROLE ssdf_app WITH PASSWORD '<STRONG_GENERATED_PASSWORD>';
    -- 2. Enable Hook in Supabase Dashboard -> Authentication -> Hooks:
    --    Customize Access Token (JWT) Claims -> Postgres Function -> public.custom_access_token_hook
    -- 3. Provision the initial Apex Admin via backend/cmd/bootstrap-admin
    --    (which calls Supabase Auth Admin API + app.bootstrap_first_admin(...)).
