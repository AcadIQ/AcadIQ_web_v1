-- =============================================================================
-- SSDF Module 1: Identity, RBAC, Ownership & Institutional Overview (3NF / ACID)
-- Single Combined Supabase SQL Editor Script (10-Table Humanized Schema)
-- Target: PostgreSQL 15+ / Supabase Cloud (Standard, Dedicated, Private tiers)
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Schemas & Extensions
-- -----------------------------------------------------------------------------
CREATE SCHEMA IF NOT EXISTS public;
CREATE SCHEMA IF NOT EXISTS app;
CREATE EXTENSION IF NOT EXISTS btree_gist;

COMMENT ON SCHEMA app IS 'Security context, ownership, login resolution, and ACID transaction helpers. Never owned by ssdf_app.';

-- -----------------------------------------------------------------------------
-- 2. Enums (public — 7 canonical enums)
-- -----------------------------------------------------------------------------
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE n.nspname = 'public' AND t.typname = 'app_role') THEN
        CREATE TYPE public.app_role AS ENUM ('admin', 'owner', 'reviewer', 'viewer', 'guest');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE n.nspname = 'public' AND t.typname = 'tenant_tier') THEN
        CREATE TYPE public.tenant_tier AS ENUM ('standard', 'dedicated', 'private');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE n.nspname = 'public' AND t.typname = 'tenant_status') THEN
        CREATE TYPE public.tenant_status AS ENUM ('provisioning', 'active', 'suspended', 'closed');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE n.nspname = 'public' AND t.typname = 'ownership_kind') THEN
        CREATE TYPE public.ownership_kind AS ENUM ('owner', 'deputy');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE n.nspname = 'public' AND t.typname = 'login_result') THEN
        CREATE TYPE public.login_result AS ENUM ('success', 'failure', 'locked', 'disabled');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE n.nspname = 'public' AND t.typname = 'permission_action') THEN
        CREATE TYPE public.permission_action AS ENUM ('read', 'write', 'verify', 'publish', 'manage');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE n.nspname = 'public' AND t.typname = 'permission_resource') THEN
        CREATE TYPE public.permission_resource AS ENUM ('element', 'record', 'import', 'finding', 'snapshot', 'report', 'user', 'ownership', 'audit');
    END IF;
END $$;

-- -----------------------------------------------------------------------------
-- 3. Core 10 Humanized Tables in public (Idempotent + Upgrade-Safe)
-- -----------------------------------------------------------------------------

-- 3.1 public.tenants — Colleges + 1:1 reporting cycle metadata
CREATE TABLE IF NOT EXISTS public.tenants (
    id                uuid                 NOT NULL DEFAULT gen_random_uuid(),
    name              text                 NOT NULL,
    slug              text                 NOT NULL,
    tier              public.tenant_tier   NOT NULL DEFAULT 'standard',
    status            public.tenant_status NOT NULL DEFAULT 'provisioning',
    created_at        timestamptz          NOT NULL DEFAULT now(),
    display_name      text                 NULL,
    brief_label       text                 NOT NULL DEFAULT 'Institutional Intelligence Platform — Confidential working brief',
    data_layer_status text                 NOT NULL DEFAULT 'Live Data Layer',
    reporting_cycle   text                 NOT NULL DEFAULT 'AY 2025-26 · Q4 Snapshot',
    auto_derive_kpis  boolean              NOT NULL DEFAULT true,
    updated_by        uuid                 NULL,
    updated_at        timestamptz          NOT NULL DEFAULT now(),
    CONSTRAINT tenants_pkey             PRIMARY KEY (id),
    CONSTRAINT tenants_slug_uniq        UNIQUE (slug),
    CONSTRAINT tenants_slug_format_chk  CHECK (slug ~ '^[a-z0-9-]{2,40}$'),
    CONSTRAINT tenants_name_nonempty_chk CHECK (length(btrim(name)) > 0)
);
ALTER TABLE public.tenants
    ADD COLUMN IF NOT EXISTS display_name      text        NULL,
    ADD COLUMN IF NOT EXISTS brief_label       text        NOT NULL DEFAULT 'Institutional Intelligence Platform — Confidential working brief',
    ADD COLUMN IF NOT EXISTS data_layer_status text        NOT NULL DEFAULT 'Live Data Layer',
    ADD COLUMN IF NOT EXISTS reporting_cycle   text        NOT NULL DEFAULT 'AY 2025-26 · Q4 Snapshot',
    ADD COLUMN IF NOT EXISTS auto_derive_kpis  boolean     NOT NULL DEFAULT true,
    ADD COLUMN IF NOT EXISTS updated_by        uuid        NULL,
    ADD COLUMN IF NOT EXISTS updated_at        timestamptz NOT NULL DEFAULT now();

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'tenants_brief_chk' AND conrelid = 'public.tenants'::regclass) THEN
        ALTER TABLE public.tenants ADD CONSTRAINT tenants_brief_chk CHECK (length(btrim(brief_label)) > 0);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'tenants_cycle_chk' AND conrelid = 'public.tenants'::regclass) THEN
        ALTER TABLE public.tenants ADD CONSTRAINT tenants_cycle_chk CHECK (length(btrim(reporting_cycle)) > 0);
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS tenants_status_idx ON public.tenants (status);
COMMENT ON TABLE public.tenants IS 'Control-plane tenant (college/university) registry and 1:1 reporting cycle metadata across Standard, Dedicated, and Private tiers.';

-- 3.2 public.profiles — Tenant-scoped user profiles with username & single active Apex Admin invariant
CREATE TABLE IF NOT EXISTS public.profiles (
    id            uuid            NOT NULL,
    tenant_id     uuid            NOT NULL,
    full_name     text            NOT NULL,
    username      text            NULL,
    email         text            NOT NULL,
    role          public.app_role NOT NULL,
    is_apex_admin boolean         NOT NULL DEFAULT false,
    active        boolean         NOT NULL DEFAULT true,
    created_at    timestamptz     NOT NULL DEFAULT now(),
    updated_at    timestamptz     NOT NULL DEFAULT now(),
    CONSTRAINT profiles_pkey                    PRIMARY KEY (id),
    CONSTRAINT profiles_id_auth_users_fk        FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE,
    CONSTRAINT profiles_tenant_id_fk            FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE,
    CONSTRAINT profiles_tenant_id_id_uniq       UNIQUE (tenant_id, id),
    CONSTRAINT profiles_tenant_id_email_uniq    UNIQUE (tenant_id, email),
    CONSTRAINT profiles_email_nonempty_chk      CHECK (length(btrim(email)) > 0),
    CONSTRAINT profiles_full_name_nonempty_chk  CHECK (length(btrim(full_name)) > 0)
);
ALTER TABLE public.profiles
    ADD COLUMN IF NOT EXISTS username      text    NULL,
    ADD COLUMN IF NOT EXISTS is_apex_admin boolean NOT NULL DEFAULT false;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'profiles_username_format_chk' AND conrelid = 'public.profiles'::regclass) THEN
        ALTER TABLE public.profiles ADD CONSTRAINT profiles_username_format_chk CHECK (username IS NULL OR username ~ '^[a-z0-9_.-]{3,32}$');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'profiles_apex_admin_role_chk' AND conrelid = 'public.profiles'::regclass) THEN
        ALTER TABLE public.profiles ADD CONSTRAINT profiles_apex_admin_role_chk CHECK (NOT is_apex_admin OR role = 'admin');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'tenants_updated_by_fk' AND conrelid = 'public.tenants'::regclass) THEN
        ALTER TABLE public.tenants
            ADD CONSTRAINT tenants_updated_by_fk
            FOREIGN KEY (id, updated_by) REFERENCES public.profiles(tenant_id, id) ON DELETE SET NULL (updated_by);
    END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS profiles_tenant_id_lower_email_uniq ON public.profiles (tenant_id, lower(email));
CREATE UNIQUE INDEX IF NOT EXISTS profiles_tenant_id_lower_username_uniq ON public.profiles (tenant_id, lower(username)) WHERE username IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS profiles_single_apex_admin_uniq ON public.profiles (tenant_id) WHERE is_apex_admin = true AND active = true;
CREATE INDEX IF NOT EXISTS profiles_tenant_role_active_idx ON public.profiles (tenant_id, role, active);
COMMENT ON TABLE public.profiles IS 'Tenant-scoped user profiles 1:1 with auth.users(id); enforces single active Apex Admin per tenant and optional unique username.';

-- 3.3 public.role_permissions — Global RBAC capability matrix
CREATE TABLE IF NOT EXISTS public.role_permissions (
    role     public.app_role            NOT NULL,
    action   public.permission_action   NOT NULL,
    resource public.permission_resource NOT NULL,
    CONSTRAINT role_permissions_pkey PRIMARY KEY (role, action, resource)
);
COMMENT ON TABLE public.role_permissions IS 'Global RBAC capability matrix (read-only to ssdf_app; reconcile defaults with SRS).';

-- 3.4 public.element_owners — Time-bounded owner/deputy assignments
CREATE TABLE IF NOT EXISTS public.element_owners (
    id           uuid                  NOT NULL DEFAULT gen_random_uuid(),
    tenant_id    uuid                  NOT NULL,
    element_code text                  NOT NULL,
    user_id      uuid                  NOT NULL,
    kind         public.ownership_kind NOT NULL,
    valid_from   date                  NOT NULL DEFAULT ((now() AT TIME ZONE 'UTC')::date),
    valid_to     date                  NULL,
    created_by   uuid                  NULL,
    created_at   timestamptz           NOT NULL DEFAULT now(),
    CONSTRAINT element_owners_pkey                    PRIMARY KEY (id),
    CONSTRAINT element_owners_tenant_id_fk            FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE,
    CONSTRAINT element_owners_tenant_user_fk          FOREIGN KEY (tenant_id, user_id) REFERENCES public.profiles(tenant_id, id) ON DELETE CASCADE,
    CONSTRAINT element_owners_created_by_fk           FOREIGN KEY (tenant_id, created_by) REFERENCES public.profiles(tenant_id, id) ON DELETE SET NULL (created_by),
    CONSTRAINT element_owners_element_code_nonempty_chk CHECK (length(btrim(element_code)) > 0),
    CONSTRAINT element_owners_valid_dates_chk         CHECK (valid_to IS NULL OR valid_to >= valid_from)
);
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'element_owners_primary_owner_no_overlap'
          AND conrelid = 'public.element_owners'::regclass
    ) THEN
        ALTER TABLE public.element_owners
            ADD CONSTRAINT element_owners_primary_owner_no_overlap
            EXCLUDE USING gist (
                tenant_id WITH =,
                element_code WITH =,
                daterange(valid_from, COALESCE(valid_to, 'infinity'::date), '[]') WITH &&
            ) WHERE (kind = 'owner');
    END IF;
EXCEPTION
    WHEN duplicate_object OR duplicate_table THEN NULL;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS element_owners_primary_owner_uniq ON public.element_owners (tenant_id, element_code) WHERE kind = 'owner' AND valid_to IS NULL;
CREATE INDEX IF NOT EXISTS element_owners_tenant_element_idx ON public.element_owners (tenant_id, element_code, kind, valid_from, valid_to);
CREATE INDEX IF NOT EXISTS element_owners_tenant_user_idx ON public.element_owners (tenant_id, user_id, element_code);
COMMENT ON TABLE public.element_owners IS 'Time-bounded owner and deputy assignments per tenant and accreditation element_code.';

-- 3.5 public.guest_grants — Time-limited snapshot access for external reviewers
CREATE TABLE IF NOT EXISTS public.guest_grants (
    id          uuid        NOT NULL DEFAULT gen_random_uuid(),
    tenant_id   uuid        NOT NULL,
    user_id     uuid        NOT NULL,
    snapshot_id uuid        NOT NULL,
    expires_at  timestamptz NOT NULL,
    created_by  uuid        NULL,
    created_at  timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT guest_grants_pkey           PRIMARY KEY (id),
    CONSTRAINT guest_grants_tenant_id_fk   FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE,
    CONSTRAINT guest_grants_tenant_user_fk FOREIGN KEY (tenant_id, user_id) REFERENCES public.profiles(tenant_id, id) ON DELETE CASCADE,
    CONSTRAINT guest_grants_created_by_fk  FOREIGN KEY (tenant_id, created_by) REFERENCES public.profiles(tenant_id, id) ON DELETE SET NULL (created_by)
);
CREATE INDEX IF NOT EXISTS guest_grants_tenant_user_snapshot_idx ON public.guest_grants (tenant_id, user_id, snapshot_id, expires_at);
CREATE INDEX IF NOT EXISTS guest_grants_tenant_snapshot_idx ON public.guest_grants (tenant_id, snapshot_id);
COMMENT ON TABLE public.guest_grants IS 'Time-limited guest read grants for specific published snapshots (Module 8).';

-- 3.6 public.login_events — Append-only authentication log
CREATE TABLE IF NOT EXISTS public.login_events (
    id        bigint              GENERATED ALWAYS AS IDENTITY,
    tenant_id uuid                NULL,
    user_id   uuid                NULL,
    email     text                NOT NULL,
    at        timestamptz         NOT NULL DEFAULT now(),
    ip        inet                NULL,
    result    public.login_result NOT NULL,
    CONSTRAINT login_events_pkey               PRIMARY KEY (id),
    CONSTRAINT login_events_tenant_id_fk       FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE SET NULL,
    CONSTRAINT login_events_tenant_user_fk     FOREIGN KEY (tenant_id, user_id) REFERENCES public.profiles(tenant_id, id) ON DELETE SET NULL (user_id),
    CONSTRAINT login_events_email_nonempty_chk CHECK (length(btrim(email)) > 0)
);
CREATE INDEX IF NOT EXISTS login_events_email_at_idx ON public.login_events (lower(email), at DESC);
CREATE INDEX IF NOT EXISTS login_events_tenant_at_idx ON public.login_events (tenant_id, at DESC);
COMMENT ON TABLE public.login_events IS 'Append-only authentication attempt log; tenant_id is nullable for unknown-account attempts.';

-- 3.7 public.audit_log — Append-only tenant audit trail
CREATE TABLE IF NOT EXISTS public.audit_log (
    id          bigint      GENERATED ALWAYS AS IDENTITY,
    tenant_id   uuid        NOT NULL,
    actor_id    uuid        NULL,
    action      text        NOT NULL,
    target_type text        NOT NULL,
    target_id   text        NOT NULL,
    detail      jsonb       NOT NULL DEFAULT '{}'::jsonb,
    at          timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT audit_log_pkey                     PRIMARY KEY (id),
    CONSTRAINT audit_log_tenant_id_fk             FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE,
    CONSTRAINT audit_log_action_nonempty_chk      CHECK (length(btrim(action)) > 0),
    CONSTRAINT audit_log_target_type_nonempty_chk CHECK (length(btrim(target_type)) > 0),
    CONSTRAINT audit_log_target_id_nonempty_chk   CHECK (length(btrim(target_id)) > 0),
    CONSTRAINT audit_log_detail_object_chk        CHECK (jsonb_typeof(detail) = 'object')
);
CREATE INDEX IF NOT EXISTS audit_log_tenant_at_idx ON public.audit_log (tenant_id, at DESC);
CREATE INDEX IF NOT EXISTS audit_log_tenant_actor_idx ON public.audit_log (tenant_id, actor_id, at DESC);
CREATE INDEX IF NOT EXISTS audit_log_tenant_target_idx ON public.audit_log (tenant_id, target_type, target_id);
COMMENT ON TABLE public.audit_log IS 'Append-only tenant audit trail for identity, role, ownership, submission, and control-center mutations.';

-- 3.8 public.frameworks — Accreditation & governance frameworks (NAAC, NIRF, ESG / SDG, AQAR / IQAC, Governance)
CREATE TABLE IF NOT EXISTS public.frameworks (
    tenant_id             uuid        NOT NULL,
    id                    text        NOT NULL,
    name                  text        NOT NULL,
    short_code            text        NOT NULL,
    score_pct             smallint    NOT NULL,
    status                text        GENERATED ALWAYS AS (
        CASE WHEN score_pct >= 80 THEN 'on_track'
             WHEN score_pct >= 60 THEN 'watch'
             ELSE 'at_risk'
        END
    ) STORED,
    shared_elements_count integer     NOT NULL DEFAULT 0,
    open_gaps_count       integer     NOT NULL DEFAULT 0,
    owning_unit           text        NOT NULL,
    last_synced_at        timestamptz NOT NULL DEFAULT now(),
    sort_order            smallint    NOT NULL DEFAULT 0,
    CONSTRAINT frameworks_pkey         PRIMARY KEY (tenant_id, id),
    CONSTRAINT frameworks_tenant_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE,
    CONSTRAINT frameworks_score_chk    CHECK (score_pct BETWEEN 0 AND 100),
    CONSTRAINT frameworks_counts_chk   CHECK (shared_elements_count >= 0 AND open_gaps_count >= 0)
);
CREATE INDEX IF NOT EXISTS frameworks_tenant_order_idx ON public.frameworks (tenant_id, sort_order, id);
COMMENT ON TABLE public.frameworks IS 'Accreditation & institutional framework readiness (NAAC, NIRF, ESG/SDG, AQAR/IQAC, Governance) with derived status.';

-- 3.9 public.submissions — Normal user institutional data entries
CREATE TABLE IF NOT EXISTS public.submissions (
    id               uuid        NOT NULL DEFAULT gen_random_uuid(),
    tenant_id        uuid        NOT NULL,
    framework_code   text        NOT NULL,
    element_code     text        NOT NULL,
    metric_label     text        NOT NULL,
    metric_value     text        NOT NULL,
    unit             text        NULL,
    reporting_period text        NOT NULL,
    evidence_note    text        NOT NULL DEFAULT '',
    submitted_by     uuid        NOT NULL,
    status           text        NOT NULL DEFAULT 'submitted',
    created_at       timestamptz NOT NULL DEFAULT now(),
    updated_at       timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT submissions_pkey                       PRIMARY KEY (id),
    CONSTRAINT submissions_tenant_id_fk               FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE,
    CONSTRAINT submissions_submitted_by_fk            FOREIGN KEY (tenant_id, submitted_by) REFERENCES public.profiles(tenant_id, id) ON DELETE RESTRICT,
    CONSTRAINT submissions_framework_code_chk         CHECK (framework_code IN ('NAAC', 'NIRF', 'ESG', 'AQAR', 'IQAC', 'GOVERNANCE')),
    CONSTRAINT submissions_element_code_nonempty_chk  CHECK (length(btrim(element_code)) > 0),
    CONSTRAINT submissions_metric_label_nonempty_chk  CHECK (length(btrim(metric_label)) > 0),
    CONSTRAINT submissions_metric_value_nonempty_chk  CHECK (length(btrim(metric_value)) > 0),
    CONSTRAINT submissions_reporting_period_nonempty_chk CHECK (length(btrim(reporting_period)) > 0),
    CONSTRAINT submissions_status_chk                 CHECK (status IN ('submitted', 'verified', 'flagged'))
);
CREATE INDEX IF NOT EXISTS submissions_tenant_created_idx ON public.submissions (tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS submissions_tenant_framework_idx ON public.submissions (tenant_id, framework_code, element_code);
COMMENT ON TABLE public.submissions IS 'Institutional data entries submitted by department/unit users for verification under NAAC, NIRF, ESG, AQAR, IQAC, and Governance.';

-- 3.10 public.dashboard_items — Consolidated UI & control-center configuration lists
CREATE TABLE IF NOT EXISTS public.dashboard_items (
    tenant_id  uuid     NOT NULL,
    item_type  text     NOT NULL,
    item_key   text     NOT NULL,
    sort_order smallint NOT NULL DEFAULT 0,
    data       jsonb    NOT NULL,
    CONSTRAINT dashboard_items_pkey             PRIMARY KEY (tenant_id, item_type, item_key),
    CONSTRAINT dashboard_items_tenant_id_fk     FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE,
    CONSTRAINT dashboard_items_item_type_chk    CHECK (item_type IN ('kpi', 'observation', 'confidence', 'module', 'validation_gate', 'connector', 'domain_owner')),
    CONSTRAINT dashboard_items_item_key_chk     CHECK (length(btrim(item_key)) > 0),
    CONSTRAINT dashboard_items_data_object_chk  CHECK (jsonb_typeof(data) = 'object')
);
CREATE INDEX IF NOT EXISTS dashboard_items_tenant_type_order_idx ON public.dashboard_items (tenant_id, item_type, sort_order, item_key);
COMMENT ON TABLE public.dashboard_items IS 'Consolidated per-tenant dashboard & control-center lists (KPIs, observations, confidence mix, modules, validation gates, connectors, domain owners).';

-- -----------------------------------------------------------------------------
-- 4. Security Context, Ownership & Auth Helpers
-- -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION app.current_tenant_id()
RETURNS uuid
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public, auth, pg_temp
AS $$
DECLARE
    v_raw text;
BEGIN
    v_raw := nullif(btrim(current_setting('app.tenant_id', true)), '');
    IF v_raw IS NOT NULL THEN
        RETURN v_raw::uuid;
    END IF;
    v_raw := nullif(btrim(auth.jwt() -> 'app_metadata' ->> 'tenant_id'), '');
    RETURN v_raw::uuid;
EXCEPTION
    WHEN invalid_text_representation OR OTHERS THEN
        RETURN NULL;
END;
$$;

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

CREATE OR REPLACE FUNCTION app.is_owner_of(p_element_code text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, app, pg_temp
AS $$
    SELECT p_element_code IS NOT NULL AND EXISTS (
        SELECT 1
        FROM public.element_owners eo
        JOIN public.profiles p
          ON p.tenant_id = eo.tenant_id
         AND p.id = eo.user_id
         AND p.active = true
        WHERE eo.tenant_id = (SELECT app.current_tenant_id())
          AND eo.user_id = (SELECT app.current_user_id())
          AND eo.element_code = p_element_code
          AND eo.kind IN ('owner', 'deputy')
          AND (now() AT TIME ZONE 'UTC')::date >= eo.valid_from
          AND (eo.valid_to IS NULL OR (now() AT TIME ZONE 'UTC')::date <= eo.valid_to)
    );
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
            WHERE le.result IN ('failure', 'locked', 'disabled')
              AND lower(le.email) = lower(btrim(p_email))
              AND le.at >= now() - p_window
        )
    END;
$$;

-- Narrow login identifier lookup: resolves active email or (username, optional tenant_slug) for active tenants
CREATE OR REPLACE FUNCTION app.resolve_login_email(
    p_identifier  text,
    p_tenant_slug text DEFAULT NULL
)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_ident text := nullif(btrim(p_identifier), '');
    v_slug  text := nullif(lower(btrim(p_tenant_slug)), '');
    v_email text;
    v_cnt   bigint;
BEGIN
    IF v_ident IS NULL THEN
        RETURN NULL;
    END IF;

    IF position('@' IN v_ident) > 0 THEN
        SELECT count(*), min(p.email)
          INTO v_cnt, v_email
          FROM public.profiles p
          JOIN public.tenants t ON t.id = p.tenant_id
         WHERE p.active = true
           AND t.status = 'active'
           AND lower(p.email) = lower(v_ident)
           AND (v_slug IS NULL OR lower(t.slug) = v_slug);
    ELSE
        SELECT count(*), min(p.email)
          INTO v_cnt, v_email
          FROM public.profiles p
          JOIN public.tenants t ON t.id = p.tenant_id
         WHERE p.active = true
           AND t.status = 'active'
           AND p.username IS NOT NULL
           AND lower(p.username) = lower(v_ident)
           AND (v_slug IS NULL OR lower(t.slug) = v_slug);
    END IF;

    IF v_cnt = 1 THEN
        RETURN v_email;
    END IF;
    RETURN NULL;
END;
$$;

-- Narrow pre-auth tenant slug lookup for Go API signup only
CREATE OR REPLACE FUNCTION app.lookup_tenant_for_signup(p_tenant_slug text)
RETURNS TABLE (
    id     uuid,
    status text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT t.id, t.status::text
      FROM public.tenants t
     WHERE lower(t.slug) = nullif(lower(btrim(p_tenant_slug)), '')
     LIMIT 1;
$$;

-- -----------------------------------------------------------------------------
-- 5. Lifecycle, Audit & Timestamp Triggers
-- -----------------------------------------------------------------------------

-- Rule 1: Last-Active-Admin Guard (ACID serializable under READ COMMITTED & REPEATABLE READ)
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
        IF TG_OP = 'DELETE' AND NOT EXISTS (SELECT 1 FROM public.tenants t WHERE t.id = OLD.tenant_id) THEN
            RETURN OLD;
        ELSIF TG_OP = 'UPDATE' AND NOT (NEW.role <> 'admin' OR NEW.active = false OR NEW.tenant_id <> OLD.tenant_id) THEN
            RETURN NEW;
        END IF;

        PERFORM pg_advisory_xact_lock(hashtextextended(OLD.tenant_id::text, 0));
        PERFORM 1 FROM public.profiles p
         WHERE p.tenant_id = OLD.tenant_id AND p.role = 'admin' AND p.active = true AND p.id <> OLD.id
         ORDER BY p.id FOR UPDATE;

        SELECT count(*) INTO v_remaining FROM public.profiles p
         WHERE p.tenant_id = OLD.tenant_id AND p.role = 'admin' AND p.active = true AND p.id <> OLD.id;

        IF v_remaining = 0 THEN
            RAISE EXCEPTION 'Cannot remove, demote, deactivate, or move the last active admin of tenant %', OLD.tenant_id
                USING ERRCODE = 'P0409';
        END IF;
    END IF;
    RETURN COALESCE(NEW, OLD);
END;
$$;

DROP TRIGGER IF EXISTS trg_profiles_guard_last_admin ON public.profiles;
CREATE TRIGGER trg_profiles_guard_last_admin
    BEFORE UPDATE OR DELETE ON public.profiles
    FOR EACH ROW EXECUTE FUNCTION app.guard_last_active_admin();

-- Rule 2: Concise Profile Audit Trigger (INSERT, UPDATE, DELETE + cross-tenant move)
CREATE OR REPLACE FUNCTION app.audit_profile_changes()
RETURNS trigger
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, app, pg_temp
AS $$
DECLARE
    v_actor  uuid := app.current_user_id();
    v_detail jsonb;
BEGIN
    IF TG_OP = 'INSERT' THEN
        INSERT INTO public.audit_log (tenant_id, actor_id, action, target_type, target_id, detail)
        VALUES (NEW.tenant_id, v_actor, 'profile.created', 'profile', NEW.id::text, jsonb_build_object('new', to_jsonb(NEW)));
        RETURN NEW;
    ELSIF TG_OP = 'DELETE' THEN
        IF EXISTS (SELECT 1 FROM public.tenants t WHERE t.id = OLD.tenant_id) THEN
            INSERT INTO public.audit_log (tenant_id, actor_id, action, target_type, target_id, detail)
            VALUES (OLD.tenant_id, v_actor, 'profile.deleted', 'profile', OLD.id::text, jsonb_build_object('old', to_jsonb(OLD)));
        END IF;
        RETURN OLD;
    END IF;

    v_detail := jsonb_build_object('old', to_jsonb(OLD), 'new', to_jsonb(NEW));
    IF NEW.tenant_id IS DISTINCT FROM OLD.tenant_id THEN
        INSERT INTO public.audit_log (tenant_id, actor_id, action, target_type, target_id, detail) VALUES
            (OLD.tenant_id, v_actor, 'profile.tenant_moved_out', 'profile', NEW.id::text, v_detail),
            (NEW.tenant_id, v_actor, 'profile.tenant_moved_in',  'profile', NEW.id::text, v_detail);
    END IF;
    IF NEW.role IS DISTINCT FROM OLD.role THEN
        INSERT INTO public.audit_log (tenant_id, actor_id, action, target_type, target_id, detail)
        VALUES (NEW.tenant_id, v_actor, 'profile.role_changed', 'profile', NEW.id::text, v_detail);
    END IF;
    IF NEW.active IS DISTINCT FROM OLD.active THEN
        INSERT INTO public.audit_log (tenant_id, actor_id, action, target_type, target_id, detail)
        VALUES (NEW.tenant_id, v_actor, 'profile.active_changed', 'profile', NEW.id::text, v_detail);
    END IF;
    IF NEW IS DISTINCT FROM OLD AND NEW.tenant_id = OLD.tenant_id AND NEW.role = OLD.role AND NEW.active = OLD.active THEN
        INSERT INTO public.audit_log (tenant_id, actor_id, action, target_type, target_id, detail)
        VALUES (NEW.tenant_id, v_actor, 'profile.updated', 'profile', NEW.id::text, v_detail);
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_profiles_audit_changes ON public.profiles;
CREATE TRIGGER trg_profiles_audit_changes
    AFTER INSERT OR UPDATE OR DELETE ON public.profiles
    FOR EACH ROW EXECUTE FUNCTION app.audit_profile_changes();

-- Submission Audit Trigger (emits 'submission.created' & 'submission.status_changed')
CREATE OR REPLACE FUNCTION app.audit_submission_changes()
RETURNS trigger
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, app, pg_temp
AS $$
DECLARE
    v_actor uuid := app.current_user_id();
BEGIN
    IF TG_OP = 'INSERT' THEN
        INSERT INTO public.audit_log (tenant_id, actor_id, action, target_type, target_id, detail)
        VALUES (
            NEW.tenant_id,
            COALESCE(v_actor, NEW.submitted_by),
            'submission.created',
            'submission',
            NEW.id::text,
            jsonb_build_object('new', to_jsonb(NEW))
        );
        RETURN NEW;
    ELSIF TG_OP = 'UPDATE' AND NEW.status IS DISTINCT FROM OLD.status THEN
        INSERT INTO public.audit_log (tenant_id, actor_id, action, target_type, target_id, detail)
        VALUES (
            NEW.tenant_id,
            v_actor,
            'submission.status_changed',
            'submission',
            NEW.id::text,
            jsonb_build_object('old', to_jsonb(OLD), 'new', to_jsonb(NEW))
        );
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_submissions_audit_changes ON public.submissions;
CREATE TRIGGER trg_submissions_audit_changes
    AFTER INSERT OR UPDATE ON public.submissions
    FOR EACH ROW EXECUTE FUNCTION app.audit_submission_changes();

-- Audit log timestamp guard (closes top-level & ssdf_app pg_temp backdating)
CREATE OR REPLACE FUNCTION app.enforce_audit_log_timestamp()
RETURNS trigger
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
BEGIN
    IF current_user = 'ssdf_app' OR pg_trigger_depth() <= 1 THEN
        NEW.at := now();
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_log_enforce_timestamp ON public.audit_log;
CREATE TRIGGER trg_audit_log_enforce_timestamp
    BEFORE INSERT ON public.audit_log
    FOR EACH ROW EXECUTE FUNCTION app.enforce_audit_log_timestamp();

-- Rule 3: Updated-At Maintenance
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

DROP TRIGGER IF EXISTS trg_tenants_set_updated_at ON public.tenants;
CREATE TRIGGER trg_tenants_set_updated_at
    BEFORE UPDATE ON public.tenants
    FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

DROP TRIGGER IF EXISTS trg_profiles_set_updated_at ON public.profiles;
CREATE TRIGGER trg_profiles_set_updated_at
    BEFORE UPDATE ON public.profiles
    FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

DROP TRIGGER IF EXISTS trg_submissions_set_updated_at ON public.submissions;
CREATE TRIGGER trg_submissions_set_updated_at
    BEFORE UPDATE ON public.submissions
    FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

-- -----------------------------------------------------------------------------
-- 6. Single-Roundtrip ACID Helpers for 10-Table Module 1 Data (RLS-Enforced)
-- -----------------------------------------------------------------------------

-- Reads normalized Module 1 Overview from tenants + frameworks + dashboard_items (returns NULL if uninitialized)
CREATE OR REPLACE FUNCTION app.get_overview_json()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, app, pg_temp
AS $$
    SELECT jsonb_build_object(
        'institution_name', COALESCE(NULLIF(btrim(t.display_name), ''), t.name),
        'brief_label',       t.brief_label,
        'data_layer_status', t.data_layer_status,
        'reporting_cycle',   t.reporting_cycle,
        'last_updated',      to_char(t.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
        'kpis', COALESCE((
            SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
                'id', d.item_key,
                'label', d.data ->> 'label',
                'value', d.data -> 'value',
                'unit', d.data ->> 'unit',
                'subtext', d.data ->> 'subtext',
                'trend', d.data ->> 'trend',
                'delta', d.data ->> 'delta',
                'delta_tone', d.data ->> 'delta_tone',
                'accent', COALESCE(NULLIF(d.data ->> 'accent', ''), 'blue')
            )) ORDER BY d.sort_order, d.item_key)
            FROM public.dashboard_items d
            WHERE d.tenant_id = t.id AND d.item_type = 'kpi'
        ), '[]'::jsonb),
        'framework_readiness', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                'id', f.id,
                'name', f.name,
                'short_code', f.short_code,
                'score_pct', f.score_pct,
                'status', f.status,
                'shared_elements_count', f.shared_elements_count,
                'open_gaps_count', f.open_gaps_count,
                'owning_unit', f.owning_unit,
                'last_synced_at', to_char(f.last_synced_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
            ) ORDER BY f.sort_order, f.id)
            FROM public.frameworks f
            WHERE f.tenant_id = t.id
        ), '[]'::jsonb),
        'key_observations', COALESCE((
            SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
                'id', d.item_key,
                'severity', d.data ->> 'severity',
                'title', d.data ->> 'title',
                'description', d.data ->> 'description',
                'framework_tags', COALESCE(d.data -> 'framework_tags', '[]'::jsonb),
                'owning_unit', d.data ->> 'owning_unit'
            )) ORDER BY d.sort_order, d.item_key)
            FROM public.dashboard_items d
            WHERE d.tenant_id = t.id AND d.item_type = 'observation'
        ), '[]'::jsonb),
        'data_confidence_mix', COALESCE((
            WITH totals AS (
                SELECT COALESCE(NULLIF(SUM((d.data ->> 'element_count')::numeric), 0), 1) AS total_cnt
                FROM public.dashboard_items d
                WHERE d.tenant_id = t.id AND d.item_type = 'confidence'
            )
            SELECT jsonb_agg(jsonb_build_object(
                'id', d.item_key,
                'label', d.data ->> 'label',
                'percentage', round((((d.data ->> 'element_count')::numeric) * 100.0) / totals.total_cnt)::int,
                'color', CASE d.item_key WHEN 'verified' THEN '#011F7B' WHEN 'needs_review' THEN '#FFBA09' ELSE '#64748B' END,
                'element_count', (d.data ->> 'element_count')::int
            ) ORDER BY d.sort_order, d.item_key)
            FROM public.dashboard_items d
            CROSS JOIN totals
            WHERE d.tenant_id = t.id AND d.item_type = 'confidence'
        ), '[]'::jsonb)
    )
    FROM public.tenants t
    WHERE t.id = (SELECT app.current_tenant_id())
      AND (
          t.display_name IS NOT NULL
          OR t.updated_by IS NOT NULL
          OR EXISTS (SELECT 1 FROM public.frameworks f WHERE f.tenant_id = t.id)
          OR EXISTS (SELECT 1 FROM public.dashboard_items d WHERE d.tenant_id = t.id)
          OR EXISTS (SELECT 1 FROM public.audit_log al WHERE al.tenant_id = t.id AND al.action = 'control_state.updated')
      );
$$;

-- Reads full normalized AcadIQControlState in one query (returns NULL if tenant not yet initialized)
CREATE OR REPLACE FUNCTION app.get_control_state_json()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, app, pg_temp
AS $$
    SELECT jsonb_build_object(
        'version', 1,
        'autoDeriveKpis', t.auto_derive_kpis,
        'overview', jsonb_build_object(
            'institutionName', COALESCE(NULLIF(btrim(t.display_name), ''), t.name),
            'briefLabel',      t.brief_label,
            'dataLayerStatus', t.data_layer_status,
            'reportingCycle',  t.reporting_cycle,
            'lastUpdated',     to_char(t.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
            'kpis', COALESCE((
                SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
                    'id', d.item_key,
                    'label', d.data ->> 'label',
                    'value', d.data -> 'value',
                    'unit', d.data ->> 'unit',
                    'subtext', d.data ->> 'subtext',
                    'trend', d.data ->> 'trend',
                    'delta', d.data ->> 'delta',
                    'deltaTone', d.data ->> 'delta_tone',
                    'accent', COALESCE(NULLIF(d.data ->> 'accent', ''), 'blue')
                )) ORDER BY d.sort_order, d.item_key)
                FROM public.dashboard_items d
                WHERE d.tenant_id = t.id AND d.item_type = 'kpi'
            ), '[]'::jsonb),
            'frameworkReadiness', COALESCE((
                SELECT jsonb_agg(jsonb_build_object(
                    'id', f.id,
                    'name', f.name,
                    'shortCode', f.short_code,
                    'scorePct', f.score_pct,
                    'status', f.status,
                    'sharedElementsCount', f.shared_elements_count,
                    'openGapsCount', f.open_gaps_count,
                    'owningUnit', f.owning_unit,
                    'lastSyncedAt', to_char(f.last_synced_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
                ) ORDER BY f.sort_order, f.id)
                FROM public.frameworks f
                WHERE f.tenant_id = t.id
            ), '[]'::jsonb),
            'keyObservations', COALESCE((
                SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
                    'id', d.item_key,
                    'severity', d.data ->> 'severity',
                    'title', d.data ->> 'title',
                    'description', d.data ->> 'description',
                    'frameworkTags', COALESCE(d.data -> 'framework_tags', '[]'::jsonb),
                    'owningUnit', d.data ->> 'owning_unit'
                )) ORDER BY d.sort_order, d.item_key)
                FROM public.dashboard_items d
                WHERE d.tenant_id = t.id AND d.item_type = 'observation'
            ), '[]'::jsonb),
            'dataConfidenceMix', COALESCE((
                WITH totals AS (
                    SELECT COALESCE(NULLIF(SUM((d.data ->> 'element_count')::numeric), 0), 1) AS total_cnt
                    FROM public.dashboard_items d
                    WHERE d.tenant_id = t.id AND d.item_type = 'confidence'
                )
                SELECT jsonb_agg(jsonb_build_object(
                    'id', d.item_key,
                    'label', d.data ->> 'label',
                    'percentage', round((((d.data ->> 'element_count')::numeric) * 100.0) / totals.total_cnt)::int,
                    'color', CASE d.item_key WHEN 'verified' THEN '#011F7B' WHEN 'needs_review' THEN '#FFBA09' ELSE '#64748B' END,
                    'elementCount', (d.data ->> 'element_count')::int
                ) ORDER BY d.sort_order, d.item_key)
                FROM public.dashboard_items d
                CROSS JOIN totals
                WHERE d.tenant_id = t.id AND d.item_type = 'confidence'
            ), '[]'::jsonb)
        ),
        'modules', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                'id', (d.data ->> 'id')::smallint,
                'code', d.data ->> 'code',
                'slug', d.data ->> 'slug',
                'title', d.data ->> 'title',
                'href', d.data ->> 'href',
                'status', d.data ->> 'status',
                'owner', d.data ->> 'owner',
                'notes', COALESCE(d.data ->> 'notes', '')
            ) ORDER BY d.sort_order, d.item_key)
            FROM public.dashboard_items d
            WHERE d.tenant_id = t.id AND d.item_type = 'module'
        ), '[]'::jsonb),
        'validationGates', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                'level', (d.data ->> 'level')::smallint,
                'name', d.data ->> 'name',
                'costOrder', d.data ->> 'cost_order',
                'rule', d.data ->> 'rule',
                'example', d.data ->> 'example',
                'enabled', (d.data ->> 'enabled')::boolean,
                'mode', d.data ->> 'mode',
                'passRatePct', (d.data ->> 'pass_rate_pct')::numeric(5,2)
            ) ORDER BY d.sort_order, d.item_key)
            FROM public.dashboard_items d
            WHERE d.tenant_id = t.id AND d.item_type = 'validation_gate'
        ), '[]'::jsonb),
        'connectors', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                'id', d.item_key,
                'name', d.data ->> 'name',
                'channel', d.data ->> 'channel',
                'sourceSystem', d.data ->> 'source_system',
                'status', d.data ->> 'status',
                'autoSync', (d.data ->> 'auto_sync')::boolean,
                'lastSyncedAt', d.data ->> 'last_synced_at',
                'recordsSynced', (d.data ->> 'records_synced')::int
            ) ORDER BY d.sort_order, d.item_key)
            FROM public.dashboard_items d
            WHERE d.tenant_id = t.id AND d.item_type = 'connector'
        ), '[]'::jsonb),
        'domainOwners', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                'id', d.item_key,
                'domain', d.data ->> 'domain',
                'owner', d.data ->> 'owner',
                'channel', d.data ->> 'channel',
                'verified', (d.data ->> 'verified')::boolean
            ) ORDER BY d.sort_order, d.item_key)
            FROM public.dashboard_items d
            WHERE d.tenant_id = t.id AND d.item_type = 'domain_owner'
        ), '[]'::jsonb),
        'auditLog', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                'id', a.id::text,
                'timestamp', to_char(a.at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
                'actor', COALESCE(a.actor_name, a.actor_id::text, 'System'),
                'action', a.action,
                'target', a.target_type || ':' || a.target_id
            ) ORDER BY a.at DESC, a.id DESC)
            FROM (
                SELECT al.id, al.actor_id, pr.full_name AS actor_name, al.action, al.target_type, al.target_id, al.at
                FROM public.audit_log al
                LEFT JOIN public.profiles pr ON pr.tenant_id = al.tenant_id AND pr.id = al.actor_id
                WHERE al.tenant_id = t.id
                ORDER BY al.at DESC, al.id DESC
                LIMIT 25
            ) a
        ), '[]'::jsonb)
    )
    FROM public.tenants t
    WHERE t.id = (SELECT app.current_tenant_id())
      AND (
          t.display_name IS NOT NULL
          OR t.updated_by IS NOT NULL
          OR EXISTS (SELECT 1 FROM public.frameworks f WHERE f.tenant_id = t.id)
          OR EXISTS (SELECT 1 FROM public.dashboard_items d WHERE d.tenant_id = t.id)
          OR EXISTS (SELECT 1 FROM public.audit_log al WHERE al.tenant_id = t.id AND al.action = 'control_state.updated')
      );
$$;

-- Atomically saves normalized AcadIQControlState across tenants, frameworks, and dashboard_items in one ACID transaction
CREATE OR REPLACE FUNCTION app.save_module1_control_state(
    p_state      jsonb,
    p_tenant_id  uuid DEFAULT NULL,
    p_actor_id   uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
SET search_path = public, app, pg_temp
AS $$
DECLARE
    v_tenant_id uuid := COALESCE(p_tenant_id, app.current_tenant_id());
    v_actor_id  uuid := COALESCE(p_actor_id, app.current_user_id());
    v_overview  jsonb := COALESCE(p_state -> 'overview', '{}'::jsonb);
BEGIN
    IF v_tenant_id IS NULL THEN
        RAISE EXCEPTION 'Missing tenant context' USING ERRCODE = '42501';
    END IF;
    IF p_state IS NULL OR jsonb_typeof(p_state) <> 'object' THEN
        RAISE EXCEPTION 'Control state must be a JSON object' USING ERRCODE = '22023';
    END IF;

    UPDATE public.tenants
       SET display_name      = COALESCE(NULLIF(btrim(v_overview ->> 'institutionName'), ''), display_name),
           brief_label       = COALESCE(NULLIF(btrim(v_overview ->> 'briefLabel'), ''), 'Institutional Intelligence Platform — Confidential working brief'),
           data_layer_status = COALESCE(NULLIF(btrim(v_overview ->> 'dataLayerStatus'), ''), 'Live Data Layer'),
           reporting_cycle   = COALESCE(NULLIF(btrim(v_overview ->> 'reportingCycle'), ''), 'AY 2025-26 · Q4 Snapshot'),
           auto_derive_kpis  = COALESCE((p_state ->> 'autoDeriveKpis')::boolean, true),
           updated_by        = v_actor_id
     WHERE id = v_tenant_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Tenant % not found or not accessible', v_tenant_id USING ERRCODE = '42501';
    END IF;

    -- Replace frameworks
    DELETE FROM public.frameworks WHERE tenant_id = v_tenant_id;
    INSERT INTO public.frameworks (
        tenant_id, id, name, short_code, score_pct,
        shared_elements_count, open_gaps_count, owning_unit, last_synced_at, sort_order
    )
    SELECT
        v_tenant_id,
        elem.val ->> 'id',
        elem.val ->> 'name',
        elem.val ->> 'shortCode',
        (elem.val ->> 'scorePct')::smallint,
        COALESCE((elem.val ->> 'sharedElementsCount')::int, 0),
        COALESCE((elem.val ->> 'openGapsCount')::int, 0),
        elem.val ->> 'owningUnit',
        COALESCE(NULLIF(elem.val ->> 'lastSyncedAt', '')::timestamptz, now()),
        (elem.ord - 1)::smallint
    FROM jsonb_array_elements(COALESCE(v_overview -> 'frameworkReadiness', '[]'::jsonb)) WITH ORDINALITY AS elem(val, ord);

    -- Replace consolidated dashboard_items atomically
    DELETE FROM public.dashboard_items WHERE tenant_id = v_tenant_id;

    -- 1. KPIs
    INSERT INTO public.dashboard_items (tenant_id, item_type, item_key, sort_order, data)
    SELECT
        v_tenant_id,
        'kpi',
        elem.val ->> 'id',
        (elem.ord - 1)::smallint,
        jsonb_strip_nulls(jsonb_build_object(
            'label', elem.val ->> 'label',
            'value', COALESCE(elem.val -> 'value', '""'::jsonb),
            'unit', NULLIF(elem.val ->> 'unit', ''),
            'subtext', NULLIF(elem.val ->> 'subtext', ''),
            'trend', NULLIF(elem.val ->> 'trend', ''),
            'delta', NULLIF(elem.val ->> 'delta', ''),
            'delta_tone', CASE
                WHEN NULLIF(elem.val ->> 'deltaTone', '') IS NULL THEN NULL
                WHEN (elem.val ->> 'deltaTone') IN ('positive', 'negative', 'neutral') THEN elem.val ->> 'deltaTone'
                ELSE NULL
            END,
            'accent', CASE
                WHEN (elem.val ->> 'accent') IN ('primary', 'blue', 'gold') THEN elem.val ->> 'accent'
                ELSE 'blue'
            END
        ))
    FROM jsonb_array_elements(COALESCE(v_overview -> 'kpis', '[]'::jsonb)) WITH ORDINALITY AS elem(val, ord);

    -- 2. Executive observations
    INSERT INTO public.dashboard_items (tenant_id, item_type, item_key, sort_order, data)
    SELECT
        v_tenant_id,
        'observation',
        elem.val ->> 'id',
        (elem.ord - 1)::smallint,
        jsonb_strip_nulls(jsonb_build_object(
            'severity', CASE
                WHEN (elem.val ->> 'severity') IN ('positive', 'warning', 'critical') THEN elem.val ->> 'severity'
                ELSE 'warning'
            END,
            'title', elem.val ->> 'title',
            'description', elem.val ->> 'description',
            'framework_tags', COALESCE(elem.val -> 'frameworkTags', '[]'::jsonb),
            'owning_unit', NULLIF(elem.val ->> 'owningUnit', '')
        ))
    FROM jsonb_array_elements(COALESCE(v_overview -> 'keyObservations', '[]'::jsonb)) WITH ORDINALITY AS elem(val, ord);

    -- 3. Data confidence mix
    INSERT INTO public.dashboard_items (tenant_id, item_type, item_key, sort_order, data)
    SELECT
        v_tenant_id,
        'confidence',
        elem.val ->> 'id',
        (elem.ord - 1)::smallint,
        jsonb_build_object(
            'label', elem.val ->> 'label',
            'element_count', GREATEST(0, COALESCE((elem.val ->> 'elementCount')::int, (elem.val ->> 'percentage')::int, 0))
        )
    FROM jsonb_array_elements(COALESCE(v_overview -> 'dataConfidenceMix', '[]'::jsonb)) WITH ORDINALITY AS elem(val, ord);

    -- 4. Modules (01-15)
    INSERT INTO public.dashboard_items (tenant_id, item_type, item_key, sort_order, data)
    SELECT
        v_tenant_id,
        'module',
        (elem.val ->> 'id'),
        (elem.val ->> 'id')::smallint,
        jsonb_build_object(
            'id', (elem.val ->> 'id')::smallint,
            'code', elem.val ->> 'code',
            'slug', elem.val ->> 'slug',
            'title', elem.val ->> 'title',
            'href', elem.val ->> 'href',
            'status', CASE
                WHEN (elem.val ->> 'status') IN ('live', 'queued', 'maintenance') THEN elem.val ->> 'status'
                ELSE 'queued'
            END,
            'owner', elem.val ->> 'owner',
            'notes', COALESCE(elem.val ->> 'notes', '')
        )
    FROM jsonb_array_elements(COALESCE(p_state -> 'modules', '[]'::jsonb)) AS elem(val);

    -- 5. Validation gates (levels 1-5)
    INSERT INTO public.dashboard_items (tenant_id, item_type, item_key, sort_order, data)
    SELECT
        v_tenant_id,
        'validation_gate',
        (elem.val ->> 'level'),
        (elem.val ->> 'level')::smallint,
        jsonb_build_object(
            'level', (elem.val ->> 'level')::smallint,
            'name', elem.val ->> 'name',
            'cost_order', elem.val ->> 'costOrder',
            'rule', elem.val ->> 'rule',
            'example', elem.val ->> 'example',
            'enabled', COALESCE((elem.val ->> 'enabled')::boolean, true),
            'mode', CASE
                WHEN (elem.val ->> 'mode') IN ('blocking', 'advisory') THEN elem.val ->> 'mode'
                ELSE 'blocking'
            END,
            'pass_rate_pct', LEAST(100.00, GREATEST(0.00, COALESCE((elem.val ->> 'passRatePct')::numeric(5,2), 100.00)))
        )
    FROM jsonb_array_elements(COALESCE(p_state -> 'validationGates', '[]'::jsonb)) AS elem(val);

    -- 6. Connectors
    INSERT INTO public.dashboard_items (tenant_id, item_type, item_key, sort_order, data)
    SELECT
        v_tenant_id,
        'connector',
        elem.val ->> 'id',
        (elem.ord - 1)::smallint,
        jsonb_build_object(
            'name', elem.val ->> 'name',
            'channel', elem.val ->> 'channel',
            'source_system', elem.val ->> 'sourceSystem',
            'status', CASE
                WHEN (elem.val ->> 'status') IN ('connected', 'syncing', 'attention') THEN elem.val ->> 'status'
                ELSE 'connected'
            END,
            'auto_sync', COALESCE((elem.val ->> 'autoSync')::boolean, true),
            'last_synced_at', to_char(COALESCE(NULLIF(elem.val ->> 'lastSyncedAt', '')::timestamptz, now()) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
            'records_synced', GREATEST(0, COALESCE((elem.val ->> 'recordsSynced')::int, 0))
        )
    FROM jsonb_array_elements(COALESCE(p_state -> 'connectors', '[]'::jsonb)) WITH ORDINALITY AS elem(val, ord);

    -- 7. Domain owners
    INSERT INTO public.dashboard_items (tenant_id, item_type, item_key, sort_order, data)
    SELECT
        v_tenant_id,
        'domain_owner',
        elem.val ->> 'id',
        (elem.ord - 1)::smallint,
        jsonb_build_object(
            'domain', elem.val ->> 'domain',
            'owner', elem.val ->> 'owner',
            'channel', elem.val ->> 'channel',
            'verified', COALESCE((elem.val ->> 'verified')::boolean, false)
        )
    FROM jsonb_array_elements(COALESCE(p_state -> 'domainOwners', '[]'::jsonb)) WITH ORDINALITY AS elem(val, ord);

    INSERT INTO public.audit_log (tenant_id, actor_id, action, target_type, target_id, detail)
    VALUES (
        v_tenant_id,
        v_actor_id,
        'control_state.updated',
        'module1_control_state',
        v_tenant_id::text,
        jsonb_build_object(
            'reporting_cycle', v_overview ->> 'reportingCycle',
            'auto_derive_kpis', COALESCE((p_state ->> 'autoDeriveKpis')::boolean, true)
        )
    );

    RETURN app.get_control_state_json();
END;
$$;

-- -----------------------------------------------------------------------------
-- 7. Custom Access Token Hook (Rule 6)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.custom_access_token_hook(event jsonb)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_user_id       uuid;
    v_tenant_id     uuid;
    v_role          public.app_role;
    v_active        boolean;
    v_tenant_status public.tenant_status;
    v_claims        jsonb;
    v_app_meta      jsonb;
BEGIN
    BEGIN
        v_user_id := nullif(btrim(event ->> 'user_id'), '')::uuid;
    EXCEPTION WHEN invalid_text_representation OR OTHERS THEN
        RETURN jsonb_build_object('error', jsonb_build_object('http_code', 403, 'message', 'Account is not active'));
    END;

    IF v_user_id IS NULL THEN
        RETURN jsonb_build_object('error', jsonb_build_object('http_code', 403, 'message', 'Account is not active'));
    END IF;

    SELECT p.tenant_id, p.role, p.active, t.status
      INTO v_tenant_id, v_role, v_active, v_tenant_status
      FROM public.profiles p
      JOIN public.tenants t ON t.id = p.tenant_id
     WHERE p.id = v_user_id;

    IF NOT FOUND OR v_active IS NOT TRUE THEN
        RETURN jsonb_build_object('error', jsonb_build_object('http_code', 403, 'message', 'Account is not active'));
    END IF;
    IF v_tenant_status <> 'active' THEN
        RETURN jsonb_build_object('error', jsonb_build_object('http_code', 403, 'message', 'Tenant is not active'));
    END IF;

    v_claims := CASE WHEN jsonb_typeof(event -> 'claims') = 'object' THEN event -> 'claims' ELSE '{}'::jsonb END;
    v_app_meta := CASE WHEN jsonb_typeof(v_claims -> 'app_metadata') = 'object' THEN v_claims -> 'app_metadata' ELSE '{}'::jsonb END;
    v_app_meta := v_app_meta || jsonb_build_object('tenant_id', v_tenant_id::text, 'role', v_role::text);
    v_claims := jsonb_set(v_claims, '{app_metadata}', v_app_meta, true);
    RETURN jsonb_set(event, '{claims}', v_claims, true);
END;
$$;

-- -----------------------------------------------------------------------------
-- 8. Seamless Upgrade Migration from Prior Layouts (16-Table or Legacy JSONB)
-- -----------------------------------------------------------------------------
DO $$
DECLARE
    r RECORD;
BEGIN
    -- A. Legacy JSONB blob table (if present)
    IF to_regclass('public.module1_control_states') IS NOT NULL THEN
        FOR r IN SELECT tenant_id, state, updated_by FROM public.module1_control_states LOOP
            PERFORM app.save_module1_control_state(r.state, r.tenant_id, r.updated_by);
        END LOOP;
    END IF;

    -- B. Previous 16-table normalized layout (if present)
    IF to_regclass('public.tenant_cycle_settings') IS NOT NULL THEN
        UPDATE public.tenants t
           SET display_name      = COALESCE(s.display_name, t.display_name),
               brief_label       = s.brief_label,
               data_layer_status = s.data_layer_status,
               reporting_cycle   = s.reporting_cycle,
               auto_derive_kpis  = s.auto_derive_kpis,
               updated_by        = COALESCE(s.updated_by, t.updated_by),
               updated_at        = GREATEST(s.updated_at, t.updated_at)
          FROM public.tenant_cycle_settings s
         WHERE s.tenant_id = t.id;
    END IF;

    IF to_regclass('public.framework_readiness') IS NOT NULL THEN
        INSERT INTO public.frameworks (
            tenant_id, id, name, short_code, score_pct,
            shared_elements_count, open_gaps_count, owning_unit, last_synced_at, sort_order
        )
        SELECT
            f.tenant_id, f.id, f.name, f.short_code, f.score_pct,
            f.shared_elements_count, f.open_gaps_count, f.owning_unit, f.last_synced_at, f.sort_order
          FROM public.framework_readiness f
        ON CONFLICT (tenant_id, id) DO NOTHING;
    END IF;

    IF to_regclass('public.overview_kpis') IS NOT NULL THEN
        INSERT INTO public.dashboard_items (tenant_id, item_type, item_key, sort_order, data)
        SELECT
            k.tenant_id,
            'kpi',
            k.id,
            k.sort_order,
            jsonb_strip_nulls(jsonb_build_object(
                'label', k.label,
                'value', to_jsonb(k.value),
                'unit', k.unit,
                'subtext', k.subtext,
                'trend', k.trend,
                'delta', k.delta,
                'delta_tone', k.delta_tone,
                'accent', k.accent
            ))
          FROM public.overview_kpis k
        ON CONFLICT (tenant_id, item_type, item_key) DO NOTHING;
    END IF;

    IF to_regclass('public.executive_observations') IS NOT NULL THEN
        INSERT INTO public.dashboard_items (tenant_id, item_type, item_key, sort_order, data)
        SELECT
            o.tenant_id,
            'observation',
            o.id,
            o.sort_order,
            jsonb_strip_nulls(jsonb_build_object(
                'severity', o.severity::text,
                'title', o.title,
                'description', o.description,
                'framework_tags', to_jsonb(o.framework_tags),
                'owning_unit', o.owning_unit
            ))
          FROM public.executive_observations o
        ON CONFLICT (tenant_id, item_type, item_key) DO NOTHING;
    END IF;

    IF to_regclass('public.data_confidence_metrics') IS NOT NULL THEN
        INSERT INTO public.dashboard_items (tenant_id, item_type, item_key, sort_order, data)
        SELECT
            m.tenant_id,
            'confidence',
            m.segment_id,
            m.sort_order,
            jsonb_build_object(
                'label', m.label,
                'element_count', m.element_count
            )
          FROM public.data_confidence_metrics m
        ON CONFLICT (tenant_id, item_type, item_key) DO NOTHING;
    END IF;

    IF to_regclass('public.module_rollouts') IS NOT NULL THEN
        INSERT INTO public.dashboard_items (tenant_id, item_type, item_key, sort_order, data)
        SELECT
            m.tenant_id,
            'module',
            m.module_id::text,
            m.module_id,
            jsonb_build_object(
                'id', m.module_id,
                'code', m.code,
                'slug', m.slug,
                'title', m.title,
                'href', m.href,
                'status', m.status::text,
                'owner', m.owner_unit,
                'notes', m.notes
            )
          FROM public.module_rollouts m
        ON CONFLICT (tenant_id, item_type, item_key) DO NOTHING;
    END IF;

    IF to_regclass('public.validation_gates') IS NOT NULL THEN
        INSERT INTO public.dashboard_items (tenant_id, item_type, item_key, sort_order, data)
        SELECT
            g.tenant_id,
            'validation_gate',
            g.level::text,
            g.level,
            jsonb_build_object(
                'level', g.level,
                'name', g.name,
                'cost_order', g.cost_order,
                'rule', g.rule_text,
                'example', g.example_text,
                'enabled', g.enabled,
                'mode', g.mode::text,
                'pass_rate_pct', g.pass_rate_pct
            )
          FROM public.validation_gates g
        ON CONFLICT (tenant_id, item_type, item_key) DO NOTHING;
    END IF;

    IF to_regclass('public.data_connectors') IS NOT NULL THEN
        INSERT INTO public.dashboard_items (tenant_id, item_type, item_key, sort_order, data)
        SELECT
            c.tenant_id,
            'connector',
            c.id,
            c.sort_order,
            jsonb_build_object(
                'name', c.name,
                'channel', c.channel,
                'source_system', c.source_system,
                'status', c.status::text,
                'auto_sync', c.auto_sync,
                'last_synced_at', to_char(c.last_synced_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
                'records_synced', c.records_synced
            )
          FROM public.data_connectors c
        ON CONFLICT (tenant_id, item_type, item_key) DO NOTHING;
    END IF;

    IF to_regclass('public.domain_owners') IS NOT NULL THEN
        INSERT INTO public.dashboard_items (tenant_id, item_type, item_key, sort_order, data)
        SELECT
            d.tenant_id,
            'domain_owner',
            d.id,
            d.sort_order,
            jsonb_build_object(
                'domain', d.domain,
                'owner', d.owner,
                'channel', d.channel,
                'verified', d.verified
            )
          FROM public.domain_owners d
        ON CONFLICT (tenant_id, item_type, item_key) DO NOTHING;
    END IF;

    -- Drop all 10 legacy/redundant tables so ONLY the 10 clean humanized tables remain in public
    DROP TABLE IF EXISTS
        public.module1_control_states,
        public.tenant_cycle_settings,
        public.framework_readiness,
        public.overview_kpis,
        public.executive_observations,
        public.data_confidence_metrics,
        public.module_rollouts,
        public.validation_gates,
        public.data_connectors,
        public.domain_owners
    CASCADE;

    DROP FUNCTION IF EXISTS app.audit_module1_control_state();

    DROP TYPE IF EXISTS
        public.observation_severity,
        public.module_rollout_status,
        public.connector_status,
        public.validation_gate_mode;
END $$;

-- -----------------------------------------------------------------------------
-- 9. Roles, Revocations, Least-Privilege Grants & RLS Policies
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
REVOKE ALL ON FUNCTION app.resolve_login_email(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app.lookup_tenant_for_signup(text) FROM PUBLIC, anon, authenticated;

ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA app REVOKE ALL ON FUNCTIONS FROM PUBLIC, anon, authenticated;

-- Minimum grants for ssdf_app
GRANT USAGE ON SCHEMA public, app TO ssdf_app;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.tenants FROM ssdf_app;
GRANT SELECT ON public.tenants, public.role_permissions TO ssdf_app;
GRANT UPDATE (
    display_name, brief_label, data_layer_status, reporting_cycle,
    auto_derive_kpis, updated_by, updated_at
) ON public.tenants TO ssdf_app;
GRANT SELECT, INSERT ON public.login_events, public.audit_log TO ssdf_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON
    public.profiles,
    public.element_owners,
    public.guest_grants,
    public.frameworks,
    public.submissions,
    public.dashboard_items
TO ssdf_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ssdf_app;
GRANT EXECUTE ON FUNCTION
    app.current_tenant_id(),
    app.current_user_id(),
    app.is_owner_of(text),
    app.count_recent_login_failures(text, interval),
    app.resolve_login_email(text, text),
    app.lookup_tenant_for_signup(text),
    app.get_overview_json(),
    app.get_control_state_json(),
    app.save_module1_control_state(jsonb, uuid, uuid)
TO ssdf_app;

-- Browser & Auth Hook minimum grants
GRANT USAGE ON SCHEMA public TO authenticated, supabase_auth_admin;
GRANT SELECT ON public.profiles TO authenticated;
GRANT SELECT ON public.profiles, public.tenants TO supabase_auth_admin;
GRANT EXECUTE ON FUNCTION public.custom_access_token_hook(jsonb) TO supabase_auth_admin;

-- Enable RLS across every public table and generate standard tenant-scoped policies cleanly
DO $$
DECLARE
    v_tbl text;
    v_crud_tables text[] := ARRAY[
        'profiles', 'element_owners', 'guest_grants',
        'frameworks', 'submissions', 'dashboard_items'
    ];
BEGIN
    FOREACH v_tbl IN ARRAY v_crud_tables LOOP
        EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_tbl);
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', v_tbl || '_ssdf_select', v_tbl);
        EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT TO ssdf_app USING (tenant_id = (select app.current_tenant_id()))', v_tbl || '_ssdf_select', v_tbl);
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', v_tbl || '_ssdf_insert', v_tbl);
        EXECUTE format('CREATE POLICY %I ON public.%I FOR INSERT TO ssdf_app WITH CHECK (tenant_id = (select app.current_tenant_id()))', v_tbl || '_ssdf_insert', v_tbl);
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', v_tbl || '_ssdf_update', v_tbl);
        EXECUTE format('CREATE POLICY %I ON public.%I FOR UPDATE TO ssdf_app USING (tenant_id = (select app.current_tenant_id())) WITH CHECK (tenant_id = (select app.current_tenant_id()))', v_tbl || '_ssdf_update', v_tbl);
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', v_tbl || '_ssdf_delete', v_tbl);
        EXECUTE format('CREATE POLICY %I ON public.%I FOR DELETE TO ssdf_app USING (tenant_id = (select app.current_tenant_id()))', v_tbl || '_ssdf_delete', v_tbl);
    END LOOP;
END $$;

ALTER TABLE public.tenants ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenants_ssdf_select ON public.tenants;
CREATE POLICY tenants_ssdf_select ON public.tenants FOR SELECT TO ssdf_app USING (id = (select app.current_tenant_id()));
DROP POLICY IF EXISTS tenants_ssdf_update ON public.tenants;
CREATE POLICY tenants_ssdf_update ON public.tenants FOR UPDATE TO ssdf_app
    USING (id = (select app.current_tenant_id()))
    WITH CHECK (id = (select app.current_tenant_id()));
DROP POLICY IF EXISTS tenants_supabase_auth_admin_select ON public.tenants;
CREATE POLICY tenants_supabase_auth_admin_select ON public.tenants FOR SELECT TO supabase_auth_admin USING (true);

DROP POLICY IF EXISTS profiles_authenticated_select ON public.profiles;
CREATE POLICY profiles_authenticated_select ON public.profiles FOR SELECT TO authenticated USING (id = (select auth.uid()));
DROP POLICY IF EXISTS profiles_supabase_auth_admin_select ON public.profiles;
CREATE POLICY profiles_supabase_auth_admin_select ON public.profiles FOR SELECT TO supabase_auth_admin USING (true);

ALTER TABLE public.role_permissions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS role_permissions_ssdf_select ON public.role_permissions;
CREATE POLICY role_permissions_ssdf_select ON public.role_permissions FOR SELECT TO ssdf_app USING (true);

ALTER TABLE public.login_events ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS login_events_ssdf_select ON public.login_events;
CREATE POLICY login_events_ssdf_select ON public.login_events FOR SELECT TO ssdf_app USING (tenant_id = (select app.current_tenant_id()));
DROP POLICY IF EXISTS login_events_ssdf_insert ON public.login_events;
CREATE POLICY login_events_ssdf_insert ON public.login_events FOR INSERT TO ssdf_app WITH CHECK ((tenant_id IS NULL AND user_id IS NULL) OR tenant_id = (select app.current_tenant_id()));

ALTER TABLE public.audit_log ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS audit_log_ssdf_select ON public.audit_log;
CREATE POLICY audit_log_ssdf_select ON public.audit_log FOR SELECT TO ssdf_app USING (tenant_id = (select app.current_tenant_id()));
DROP POLICY IF EXISTS audit_log_ssdf_insert ON public.audit_log;
CREATE POLICY audit_log_ssdf_insert ON public.audit_log FOR INSERT TO ssdf_app WITH CHECK (tenant_id = (select app.current_tenant_id()) AND (actor_id IS NULL OR actor_id = (select app.current_user_id())));

-- -----------------------------------------------------------------------------
-- 10. Default RBAC Seed Matrix (Reconcile with Requirements Document)
-- -----------------------------------------------------------------------------
INSERT INTO public.role_permissions (role, action, resource)
VALUES
    ('admin','read','element'),('admin','write','element'),('admin','verify','element'),('admin','publish','element'),('admin','manage','element'),
    ('admin','read','record'),('admin','write','record'),('admin','verify','record'),('admin','publish','record'),('admin','manage','record'),
    ('admin','read','import'),('admin','write','import'),('admin','verify','import'),('admin','publish','import'),('admin','manage','import'),
    ('admin','read','finding'),('admin','write','finding'),('admin','verify','finding'),('admin','publish','finding'),('admin','manage','finding'),
    ('admin','read','snapshot'),('admin','write','snapshot'),('admin','verify','snapshot'),('admin','publish','snapshot'),('admin','manage','snapshot'),
    ('admin','read','report'),('admin','write','report'),('admin','verify','report'),('admin','publish','report'),('admin','manage','report'),
    ('admin','read','user'),('admin','write','user'),('admin','verify','user'),('admin','publish','user'),('admin','manage','user'),
    ('admin','read','ownership'),('admin','write','ownership'),('admin','verify','ownership'),('admin','publish','ownership'),('admin','manage','ownership'),
    ('admin','read','audit'),
    ('owner','read','record'),('owner','write','record'),('owner','read','import'),('owner','write','import'),
    ('reviewer','read','element'),('reviewer','read','record'),('reviewer','verify','record'),('reviewer','read','import'),
    ('reviewer','read','finding'),('reviewer','write','finding'),('reviewer','read','snapshot'),('reviewer','read','report'),
    ('reviewer','read','user'),('reviewer','read','ownership'),('reviewer','read','audit'),
    ('viewer','read','element'),('viewer','read','record'),('viewer','read','snapshot'),('viewer','read','report'),
    ('guest','read','snapshot')
ON CONFLICT (role, action, resource) DO NOTHING;

-- =============================================================================
-- MANUAL POST-MIGRATION SETUP (COMMENTED OUT — DO NOT AUTO-RUN)
-- =============================================================================
-- 1. Rotate ssdf_app password:
--    ALTER ROLE ssdf_app WITH PASSWORD '<STRONG_GENERATED_PASSWORD>';
-- 2. Enable Hook in Supabase Dashboard -> Authentication -> Hooks:
--    Customize Access Token (JWT) Claims -> Postgres Function -> public.custom_access_token_hook
-- 3. Create first Auth user in Authentication -> Users, then run bootstrap:
/*
BEGIN;
SELECT set_config('app.user_id', '00000000-0000-0000-0000-000000000000', true);

WITH first_tenant AS (
    INSERT INTO public.tenants (name, slug, tier, status)
    VALUES ('CHRIST (Deemed to be University), Bengaluru', 'christ-blr', 'standard', 'active')
    ON CONFLICT (slug) DO UPDATE SET name = EXCLUDED.name
    RETURNING id
)
INSERT INTO public.profiles (id, tenant_id, full_name, username, email, role, is_apex_admin, active)
SELECT
    '00000000-0000-0000-0000-000000000000'::uuid,
    first_tenant.id,
    'Initial Administrator',
    'apex.admin',
    'admin@example.edu',
    'admin'::public.app_role,
    true,
    true
FROM first_tenant
ON CONFLICT (id) DO NOTHING;

COMMIT;
*/
