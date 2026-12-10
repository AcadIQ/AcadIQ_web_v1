-- =============================================================================
-- SSDF Module 1: Identity, RBAC, Ownership & Institutional Overview (3NF / ACID)
-- Single Combined Supabase SQL Editor Script (Idempotent + Upgrade-Safe)
-- Target: PostgreSQL 15+ / Supabase Cloud (Standard, Dedicated, Private tiers)
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Schemas & Extensions
-- -----------------------------------------------------------------------------
CREATE SCHEMA IF NOT EXISTS public;
CREATE SCHEMA IF NOT EXISTS app;
CREATE EXTENSION IF NOT EXISTS btree_gist;

COMMENT ON SCHEMA app IS 'Security context, ownership, and ACID transaction helpers. Never owned by ssdf_app.';

-- -----------------------------------------------------------------------------
-- 2. Enums (public)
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
    IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE n.nspname = 'public' AND t.typname = 'observation_severity') THEN
        CREATE TYPE public.observation_severity AS ENUM ('positive', 'warning', 'critical');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE n.nspname = 'public' AND t.typname = 'module_rollout_status') THEN
        CREATE TYPE public.module_rollout_status AS ENUM ('live', 'queued', 'maintenance');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE n.nspname = 'public' AND t.typname = 'connector_status') THEN
        CREATE TYPE public.connector_status AS ENUM ('connected', 'syncing', 'attention');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE n.nspname = 'public' AND t.typname = 'validation_gate_mode') THEN
        CREATE TYPE public.validation_gate_mode AS ENUM ('blocking', 'advisory');
    END IF;
END $$;

-- -----------------------------------------------------------------------------
-- 3. Core Identity, Tenancy & Access Control Tables (3NF)
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.tenants (
    id         uuid                 NOT NULL DEFAULT gen_random_uuid(),
    name       text                 NOT NULL,
    slug       text                 NOT NULL,
    tier       public.tenant_tier   NOT NULL DEFAULT 'standard',
    status     public.tenant_status NOT NULL DEFAULT 'provisioning',
    created_at timestamptz          NOT NULL DEFAULT now(),
    CONSTRAINT tenants_pkey             PRIMARY KEY (id),
    CONSTRAINT tenants_slug_uniq        UNIQUE (slug),
    CONSTRAINT tenants_slug_format_chk  CHECK (slug ~ '^[a-z0-9-]{2,40}$'),
    CONSTRAINT tenants_name_nonempty_chk CHECK (length(btrim(name)) > 0)
);
CREATE INDEX IF NOT EXISTS tenants_status_idx ON public.tenants (status);
COMMENT ON TABLE public.tenants IS 'Control-plane tenant registry across Standard, Dedicated, and Private tiers.';

CREATE TABLE IF NOT EXISTS public.profiles (
    id         uuid            NOT NULL,
    tenant_id  uuid            NOT NULL,
    full_name  text            NOT NULL,
    email      text            NOT NULL,
    role       public.app_role NOT NULL,
    active     boolean         NOT NULL DEFAULT true,
    created_at timestamptz     NOT NULL DEFAULT now(),
    updated_at timestamptz     NOT NULL DEFAULT now(),
    CONSTRAINT profiles_pkey                  PRIMARY KEY (id),
    CONSTRAINT profiles_id_auth_users_fk      FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE,
    CONSTRAINT profiles_tenant_id_fk          FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE,
    CONSTRAINT profiles_tenant_id_id_uniq     UNIQUE (tenant_id, id),
    CONSTRAINT profiles_tenant_id_email_uniq  UNIQUE (tenant_id, email),
    CONSTRAINT profiles_email_nonempty_chk    CHECK (length(btrim(email)) > 0),
    CONSTRAINT profiles_full_name_nonempty_chk CHECK (length(btrim(full_name)) > 0)
);
CREATE UNIQUE INDEX IF NOT EXISTS profiles_tenant_id_lower_email_uniq ON public.profiles (tenant_id, lower(email));
CREATE INDEX IF NOT EXISTS profiles_tenant_role_active_idx ON public.profiles (tenant_id, role, active);
COMMENT ON TABLE public.profiles IS 'Tenant-scoped user profiles 1:1 with auth.users(id); composite key (tenant_id, id) enforces tenant-safe child FKs.';

CREATE TABLE IF NOT EXISTS public.role_permissions (
    role     public.app_role            NOT NULL,
    action   public.permission_action   NOT NULL,
    resource public.permission_resource NOT NULL,
    CONSTRAINT role_permissions_pkey PRIMARY KEY (role, action, resource)
);
COMMENT ON TABLE public.role_permissions IS 'Global RBAC capability matrix (read-only to ssdf_app; reconcile defaults with SRS).';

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
COMMENT ON TABLE public.audit_log IS 'Append-only tenant audit trail for identity, role, ownership, and control-center mutations.';

-- -----------------------------------------------------------------------------
-- 4. Normalized Module 1 Overview & Control Center Tables (3NF / BCNF)
-- -----------------------------------------------------------------------------

-- 4.1 1:1 cycle & operational settings per tenant (institution name stays in public.tenants — 3NF)
CREATE TABLE IF NOT EXISTS public.tenant_cycle_settings (
    tenant_id         uuid        NOT NULL,
    display_name      text        NULL,
    brief_label       text        NOT NULL DEFAULT 'Institutional Intelligence Platform — Confidential working brief',
    data_layer_status text        NOT NULL DEFAULT 'Live Data Layer',
    reporting_cycle   text        NOT NULL DEFAULT 'AY 2025-26 · Q4 Snapshot',
    auto_derive_kpis  boolean     NOT NULL DEFAULT true,
    updated_by        uuid        NULL,
    updated_at        timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT tenant_cycle_settings_pkey          PRIMARY KEY (tenant_id),
    CONSTRAINT tenant_cycle_settings_tenant_id_fk  FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE,
    CONSTRAINT tenant_cycle_settings_updated_by_fk FOREIGN KEY (tenant_id, updated_by) REFERENCES public.profiles(tenant_id, id) ON DELETE SET NULL (updated_by),
    CONSTRAINT tenant_cycle_settings_brief_chk     CHECK (length(btrim(brief_label)) > 0),
    CONSTRAINT tenant_cycle_settings_cycle_chk     CHECK (length(btrim(reporting_cycle)) > 0)
);
COMMENT ON TABLE public.tenant_cycle_settings IS '3NF 1:1 tenant reporting cycle metadata and KPI derivation toggle.';

-- 4.2 Executive KPI rows (used when auto_derive_kpis = false or for custom KPI labels)
CREATE TABLE IF NOT EXISTS public.overview_kpis (
    tenant_id  uuid        NOT NULL,
    id         text        NOT NULL,
    label      text        NOT NULL,
    value      text        NOT NULL,
    unit       text        NULL,
    subtext    text        NULL,
    trend      text        NULL,
    delta      text        NULL,
    delta_tone text        NULL,
    accent     text        NOT NULL DEFAULT 'blue',
    sort_order smallint    NOT NULL DEFAULT 0,
    CONSTRAINT overview_kpis_pkey           PRIMARY KEY (tenant_id, id),
    CONSTRAINT overview_kpis_tenant_id_fk   FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE,
    CONSTRAINT overview_kpis_accent_chk     CHECK (accent IN ('primary', 'blue', 'gold')),
    CONSTRAINT overview_kpis_delta_tone_chk CHECK (delta_tone IS NULL OR delta_tone IN ('positive', 'negative', 'neutral'))
);
CREATE INDEX IF NOT EXISTS overview_kpis_tenant_order_idx ON public.overview_kpis (tenant_id, sort_order, id);
COMMENT ON TABLE public.overview_kpis IS 'Normalized executive KPI strip records per tenant.';

-- 4.3 Framework readiness (status derived via GENERATED column — 3NF eliminates transitive dependency)
CREATE TABLE IF NOT EXISTS public.framework_readiness (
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
    CONSTRAINT framework_readiness_pkey         PRIMARY KEY (tenant_id, id),
    CONSTRAINT framework_readiness_tenant_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE,
    CONSTRAINT framework_readiness_score_chk    CHECK (score_pct BETWEEN 0 AND 100),
    CONSTRAINT framework_readiness_counts_chk   CHECK (shared_elements_count >= 0 AND open_gaps_count >= 0)
);
CREATE INDEX IF NOT EXISTS framework_readiness_tenant_order_idx ON public.framework_readiness (tenant_id, sort_order, id);
COMMENT ON TABLE public.framework_readiness IS 'Normalized per-framework readiness metrics; status is derived deterministically from score_pct.';

-- 4.4 Executive observations
CREATE TABLE IF NOT EXISTS public.executive_observations (
    tenant_id      uuid                        NOT NULL,
    id             text                        NOT NULL,
    severity       public.observation_severity NOT NULL,
    title          text                        NOT NULL,
    description    text                        NOT NULL,
    framework_tags text[]                      NOT NULL DEFAULT '{}'::text[],
    owning_unit    text                        NULL,
    sort_order     smallint                    NOT NULL DEFAULT 0,
    created_at     timestamptz                 NOT NULL DEFAULT now(),
    CONSTRAINT executive_observations_pkey         PRIMARY KEY (tenant_id, id),
    CONSTRAINT executive_observations_tenant_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE,
    CONSTRAINT executive_observations_title_chk    CHECK (length(btrim(title)) > 0)
);
CREATE INDEX IF NOT EXISTS executive_observations_tenant_order_idx ON public.executive_observations (tenant_id, sort_order, id);
COMMENT ON TABLE public.executive_observations IS 'Normalized executive signals and gap observations per tenant.';

-- 4.5 Data confidence counts (percentages computed cleanly from element_count totals)
CREATE TABLE IF NOT EXISTS public.data_confidence_metrics (
    tenant_id     uuid     NOT NULL,
    segment_id    text     NOT NULL,
    label         text     NOT NULL,
    element_count integer  NOT NULL DEFAULT 0,
    sort_order    smallint NOT NULL DEFAULT 0,
    CONSTRAINT data_confidence_metrics_pkey         PRIMARY KEY (tenant_id, segment_id),
    CONSTRAINT data_confidence_metrics_tenant_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE,
    CONSTRAINT data_confidence_metrics_segment_chk  CHECK (segment_id IN ('verified', 'needs_review', 'unverified')),
    CONSTRAINT data_confidence_metrics_count_chk    CHECK (element_count >= 0)
);
CREATE INDEX IF NOT EXISTS data_confidence_metrics_tenant_order_idx ON public.data_confidence_metrics (tenant_id, sort_order);
COMMENT ON TABLE public.data_confidence_metrics IS 'Normalized verified/needs_review/unverified element counts per tenant.';

-- 4.6 Platform module rollout registry per tenant
CREATE TABLE IF NOT EXISTS public.module_rollouts (
    tenant_id  uuid                        NOT NULL,
    module_id  smallint                    NOT NULL,
    code       text                        NOT NULL,
    slug       text                        NOT NULL,
    title      text                        NOT NULL,
    href       text                        NOT NULL,
    status     public.module_rollout_status NOT NULL DEFAULT 'queued',
    owner_unit text                        NOT NULL,
    notes      text                        NOT NULL DEFAULT '',
    CONSTRAINT module_rollouts_pkey         PRIMARY KEY (tenant_id, module_id),
    CONSTRAINT module_rollouts_tenant_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE,
    CONSTRAINT module_rollouts_id_chk       CHECK (module_id BETWEEN 1 AND 15)
);
CREATE INDEX IF NOT EXISTS module_rollouts_tenant_status_idx ON public.module_rollouts (tenant_id, status, module_id);
COMMENT ON TABLE public.module_rollouts IS 'Per-tenant rollout state and unit ownership for Modules 01-15.';

-- 4.7 5-Level validation pipeline settings per tenant
CREATE TABLE IF NOT EXISTS public.validation_gates (
    tenant_id     uuid                       NOT NULL,
    level         smallint                   NOT NULL,
    name          text                       NOT NULL,
    cost_order    text                       NOT NULL,
    rule_text     text                       NOT NULL,
    example_text  text                       NOT NULL,
    enabled       boolean                    NOT NULL DEFAULT true,
    mode          public.validation_gate_mode NOT NULL DEFAULT 'blocking',
    pass_rate_pct numeric(5,2)               NOT NULL DEFAULT 100.00,
    CONSTRAINT validation_gates_pkey         PRIMARY KEY (tenant_id, level),
    CONSTRAINT validation_gates_tenant_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE,
    CONSTRAINT validation_gates_level_chk    CHECK (level BETWEEN 1 AND 5),
    CONSTRAINT validation_gates_rate_chk     CHECK (pass_rate_pct >= 0 AND pass_rate_pct <= 100)
);
COMMENT ON TABLE public.validation_gates IS 'Normalized 5-level sequential validation gate configuration per tenant.';

-- 4.8 Institutional source connectors per tenant
CREATE TABLE IF NOT EXISTS public.data_connectors (
    tenant_id      uuid                    NOT NULL,
    id             text                    NOT NULL,
    name           text                    NOT NULL,
    channel        text                    NOT NULL,
    source_system  text                    NOT NULL,
    status         public.connector_status NOT NULL DEFAULT 'connected',
    auto_sync      boolean                 NOT NULL DEFAULT true,
    last_synced_at timestamptz             NOT NULL DEFAULT now(),
    records_synced integer                 NOT NULL DEFAULT 0,
    sort_order     smallint                NOT NULL DEFAULT 0,
    CONSTRAINT data_connectors_pkey         PRIMARY KEY (tenant_id, id),
    CONSTRAINT data_connectors_tenant_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE,
    CONSTRAINT data_connectors_records_chk  CHECK (records_synced >= 0)
);
CREATE INDEX IF NOT EXISTS data_connectors_tenant_order_idx ON public.data_connectors (tenant_id, sort_order, id);
COMMENT ON TABLE public.data_connectors IS 'Normalized institutional data source connectors (SIS, HRMS, LMS, Finance, etc.).';

-- 4.9 Domain stewardship channels per tenant
CREATE TABLE IF NOT EXISTS public.domain_owners (
    tenant_id  uuid     NOT NULL,
    id         text     NOT NULL,
    domain     text     NOT NULL,
    owner      text     NOT NULL,
    channel    text     NOT NULL,
    verified   boolean  NOT NULL DEFAULT false,
    sort_order smallint NOT NULL DEFAULT 0,
    CONSTRAINT domain_owners_pkey         PRIMARY KEY (tenant_id, id),
    CONSTRAINT domain_owners_tenant_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS domain_owners_tenant_order_idx ON public.domain_owners (tenant_id, sort_order, id);
COMMENT ON TABLE public.domain_owners IS 'Normalized institutional domain owner accountability directory per tenant.';

-- -----------------------------------------------------------------------------
-- 5. Security Context & Ownership Helpers (Rules 4 & 5 + Pre-Auth Failure Counter)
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

-- -----------------------------------------------------------------------------
-- 6. Lifecycle, Audit & Timestamp Triggers (Rules 1-3)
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

DROP TRIGGER IF EXISTS trg_profiles_set_updated_at ON public.profiles;
CREATE TRIGGER trg_profiles_set_updated_at
    BEFORE UPDATE ON public.profiles
    FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

DROP TRIGGER IF EXISTS trg_tenant_cycle_settings_set_updated_at ON public.tenant_cycle_settings;
CREATE TRIGGER trg_tenant_cycle_settings_set_updated_at
    BEFORE UPDATE ON public.tenant_cycle_settings
    FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

-- -----------------------------------------------------------------------------
-- 7. Single-Roundtrip ACID Helpers for 3NF Module 1 Data (RLS-Enforced)
-- -----------------------------------------------------------------------------

-- Reads normalized Module 1 Overview as a single consistent MVCC snapshot (returns NULL if tenant not yet initialized)
CREATE OR REPLACE FUNCTION app.get_overview_json()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, app, pg_temp
AS $$
    SELECT jsonb_build_object(
        'institution_name', COALESCE(NULLIF(btrim(s.display_name), ''), t.name),
        'brief_label',      s.brief_label,
        'data_layer_status', s.data_layer_status,
        'reporting_cycle',  s.reporting_cycle,
        'last_updated',     to_char(s.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
        'kpis', COALESCE((
            SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
                'id', k.id, 'label', k.label, 'value', k.value, 'unit', k.unit,
                'subtext', k.subtext, 'trend', k.trend, 'delta', k.delta,
                'delta_tone', k.delta_tone, 'accent', k.accent
            )) ORDER BY k.sort_order, k.id)
            FROM public.overview_kpis k WHERE k.tenant_id = t.id
        ), '[]'::jsonb),
        'framework_readiness', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                'id', f.id, 'name', f.name, 'short_code', f.short_code,
                'score_pct', f.score_pct, 'status', f.status,
                'shared_elements_count', f.shared_elements_count,
                'open_gaps_count', f.open_gaps_count,
                'owning_unit', f.owning_unit,
                'last_synced_at', to_char(f.last_synced_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
            ) ORDER BY f.sort_order, f.id)
            FROM public.framework_readiness f WHERE f.tenant_id = t.id
        ), '[]'::jsonb),
        'key_observations', COALESCE((
            SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
                'id', o.id, 'severity', o.severity::text, 'title', o.title,
                'description', o.description, 'framework_tags', to_jsonb(o.framework_tags),
                'owning_unit', o.owning_unit
            )) ORDER BY o.sort_order, o.id)
            FROM public.executive_observations o WHERE o.tenant_id = t.id
        ), '[]'::jsonb),
        'data_confidence_mix', COALESCE((
            WITH totals AS (
                SELECT COALESCE(NULLIF(SUM(m.element_count), 0), 1) AS total_cnt
                FROM public.data_confidence_metrics m WHERE m.tenant_id = t.id
            )
            SELECT jsonb_agg(jsonb_build_object(
                'id', m.segment_id,
                'label', m.label,
                'percentage', round((m.element_count::numeric * 100.0) / totals.total_cnt)::int,
                'color', CASE m.segment_id WHEN 'verified' THEN '#011F7B' WHEN 'needs_review' THEN '#FFBA09' ELSE '#64748B' END,
                'element_count', m.element_count
            ) ORDER BY m.sort_order, m.segment_id)
            FROM public.data_confidence_metrics m CROSS JOIN totals
            WHERE m.tenant_id = t.id
        ), '[]'::jsonb)
    )
    FROM public.tenants t
    JOIN public.tenant_cycle_settings s ON s.tenant_id = t.id
    WHERE t.id = (SELECT app.current_tenant_id());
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
        'autoDeriveKpis', s.auto_derive_kpis,
        'overview', jsonb_build_object(
            'institutionName', COALESCE(NULLIF(btrim(s.display_name), ''), t.name),
            'briefLabel',      s.brief_label,
            'dataLayerStatus', s.data_layer_status,
            'reportingCycle',  s.reporting_cycle,
            'lastUpdated',     to_char(s.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
            'kpis', COALESCE((
                SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
                    'id', k.id, 'label', k.label, 'value', k.value, 'unit', k.unit,
                    'subtext', k.subtext, 'trend', k.trend, 'delta', k.delta,
                    'deltaTone', k.delta_tone, 'accent', k.accent
                )) ORDER BY k.sort_order, k.id)
                FROM public.overview_kpis k WHERE k.tenant_id = t.id
            ), '[]'::jsonb),
            'frameworkReadiness', COALESCE((
                SELECT jsonb_agg(jsonb_build_object(
                    'id', f.id, 'name', f.name, 'shortCode', f.short_code,
                    'scorePct', f.score_pct, 'status', f.status,
                    'sharedElementsCount', f.shared_elements_count,
                    'openGapsCount', f.open_gaps_count,
                    'owningUnit', f.owning_unit,
                    'lastSyncedAt', to_char(f.last_synced_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
                ) ORDER BY f.sort_order, f.id)
                FROM public.framework_readiness f WHERE f.tenant_id = t.id
            ), '[]'::jsonb),
            'keyObservations', COALESCE((
                SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
                    'id', o.id, 'severity', o.severity::text, 'title', o.title,
                    'description', o.description, 'frameworkTags', to_jsonb(o.framework_tags),
                    'owningUnit', o.owning_unit
                )) ORDER BY o.sort_order, o.id)
                FROM public.executive_observations o WHERE o.tenant_id = t.id
            ), '[]'::jsonb),
            'dataConfidenceMix', COALESCE((
                WITH totals AS (
                    SELECT COALESCE(NULLIF(SUM(m.element_count), 0), 1) AS total_cnt
                    FROM public.data_confidence_metrics m WHERE m.tenant_id = t.id
                )
                SELECT jsonb_agg(jsonb_build_object(
                    'id', m.segment_id,
                    'label', m.label,
                    'percentage', round((m.element_count::numeric * 100.0) / totals.total_cnt)::int,
                    'color', CASE m.segment_id WHEN 'verified' THEN '#011F7B' WHEN 'needs_review' THEN '#FFBA09' ELSE '#64748B' END,
                    'elementCount', m.element_count
                ) ORDER BY m.sort_order, m.segment_id)
                FROM public.data_confidence_metrics m CROSS JOIN totals
                WHERE m.tenant_id = t.id
            ), '[]'::jsonb)
        ),
        'modules', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                'id', m.module_id, 'code', m.code, 'slug', m.slug, 'title', m.title,
                'href', m.href, 'status', m.status::text, 'owner', m.owner_unit, 'notes', m.notes
            ) ORDER BY m.module_id)
            FROM public.module_rollouts m WHERE m.tenant_id = t.id
        ), '[]'::jsonb),
        'validationGates', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                'level', g.level, 'name', g.name, 'costOrder', g.cost_order,
                'rule', g.rule_text, 'example', g.example_text,
                'enabled', g.enabled, 'mode', g.mode::text, 'passRatePct', g.pass_rate_pct
            ) ORDER BY g.level)
            FROM public.validation_gates g WHERE g.tenant_id = t.id
        ), '[]'::jsonb),
        'connectors', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                'id', c.id, 'name', c.name, 'channel', c.channel,
                'sourceSystem', c.source_system, 'status', c.status::text, 'autoSync', c.auto_sync,
                'lastSyncedAt', to_char(c.last_synced_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
                'recordsSynced', c.records_synced
            ) ORDER BY c.sort_order, c.id)
            FROM public.data_connectors c WHERE c.tenant_id = t.id
        ), '[]'::jsonb),
        'domainOwners', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                'id', d.id, 'domain', d.domain, 'owner', d.owner,
                'channel', d.channel, 'verified', d.verified
            ) ORDER BY d.sort_order, d.id)
            FROM public.domain_owners d WHERE d.tenant_id = t.id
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
    JOIN public.tenant_cycle_settings s ON s.tenant_id = t.id
    WHERE t.id = (SELECT app.current_tenant_id());
$$;

-- Atomically saves normalized AcadIQControlState across all 3NF tables in one ACID transaction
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

    INSERT INTO public.tenant_cycle_settings (
        tenant_id, display_name, brief_label, data_layer_status, reporting_cycle, auto_derive_kpis, updated_by
    )
    VALUES (
        v_tenant_id,
        NULLIF(btrim(v_overview ->> 'institutionName'), ''),
        COALESCE(NULLIF(btrim(v_overview ->> 'briefLabel'), ''), 'Institutional Intelligence Platform — Confidential working brief'),
        COALESCE(NULLIF(btrim(v_overview ->> 'dataLayerStatus'), ''), 'Live Data Layer'),
        COALESCE(NULLIF(btrim(v_overview ->> 'reportingCycle'), ''), 'AY 2025-26 · Q4 Snapshot'),
        COALESCE((p_state ->> 'autoDeriveKpis')::boolean, true),
        v_actor_id
    )
    ON CONFLICT (tenant_id) DO UPDATE
      SET display_name      = COALESCE(EXCLUDED.display_name, tenant_cycle_settings.display_name),
          brief_label       = EXCLUDED.brief_label,
          data_layer_status = EXCLUDED.data_layer_status,
          reporting_cycle   = EXCLUDED.reporting_cycle,
          auto_derive_kpis  = EXCLUDED.auto_derive_kpis,
          updated_by        = EXCLUDED.updated_by;

    DELETE FROM public.overview_kpis WHERE tenant_id = v_tenant_id;
    INSERT INTO public.overview_kpis (tenant_id, id, label, value, unit, subtext, trend, delta, delta_tone, accent, sort_order)
    SELECT v_tenant_id, elem.val ->> 'id', elem.val ->> 'label', elem.val ->> 'value',
           elem.val ->> 'unit', elem.val ->> 'subtext', elem.val ->> 'trend', elem.val ->> 'delta',
           elem.val ->> 'deltaTone', COALESCE(NULLIF(elem.val ->> 'accent', ''), 'blue'), (elem.ord - 1)::smallint
    FROM jsonb_array_elements(COALESCE(v_overview -> 'kpis', '[]'::jsonb)) WITH ORDINALITY AS elem(val, ord);

    DELETE FROM public.framework_readiness WHERE tenant_id = v_tenant_id;
    INSERT INTO public.framework_readiness (tenant_id, id, name, short_code, score_pct, shared_elements_count, open_gaps_count, owning_unit, last_synced_at, sort_order)
    SELECT v_tenant_id, elem.val ->> 'id', elem.val ->> 'name', elem.val ->> 'shortCode',
           (elem.val ->> 'scorePct')::smallint,
           COALESCE((elem.val ->> 'sharedElementsCount')::int, 0),
           COALESCE((elem.val ->> 'openGapsCount')::int, 0),
           elem.val ->> 'owningUnit',
           COALESCE(NULLIF(elem.val ->> 'lastSyncedAt', '')::timestamptz, now()),
           (elem.ord - 1)::smallint
    FROM jsonb_array_elements(COALESCE(v_overview -> 'frameworkReadiness', '[]'::jsonb)) WITH ORDINALITY AS elem(val, ord);

    DELETE FROM public.executive_observations WHERE tenant_id = v_tenant_id;
    INSERT INTO public.executive_observations (tenant_id, id, severity, title, description, framework_tags, owning_unit, sort_order)
    SELECT v_tenant_id, elem.val ->> 'id', (elem.val ->> 'severity')::public.observation_severity,
           elem.val ->> 'title', elem.val ->> 'description',
           COALESCE(ARRAY(SELECT jsonb_array_elements_text(elem.val -> 'frameworkTags')), '{}'::text[]),
           elem.val ->> 'owningUnit', (elem.ord - 1)::smallint
    FROM jsonb_array_elements(COALESCE(v_overview -> 'keyObservations', '[]'::jsonb)) WITH ORDINALITY AS elem(val, ord);

    DELETE FROM public.data_confidence_metrics WHERE tenant_id = v_tenant_id;
    INSERT INTO public.data_confidence_metrics (tenant_id, segment_id, label, element_count, sort_order)
    SELECT v_tenant_id, elem.val ->> 'id', elem.val ->> 'label',
           COALESCE((elem.val ->> 'elementCount')::int, (elem.val ->> 'percentage')::int, 0),
           (elem.ord - 1)::smallint
    FROM jsonb_array_elements(COALESCE(v_overview -> 'dataConfidenceMix', '[]'::jsonb)) WITH ORDINALITY AS elem(val, ord);

    DELETE FROM public.module_rollouts WHERE tenant_id = v_tenant_id;
    INSERT INTO public.module_rollouts (tenant_id, module_id, code, slug, title, href, status, owner_unit, notes)
    SELECT v_tenant_id, (elem.val ->> 'id')::smallint, elem.val ->> 'code', elem.val ->> 'slug',
           elem.val ->> 'title', elem.val ->> 'href', (elem.val ->> 'status')::public.module_rollout_status,
           elem.val ->> 'owner', COALESCE(elem.val ->> 'notes', '')
    FROM jsonb_array_elements(COALESCE(p_state -> 'modules', '[]'::jsonb)) AS elem(val);

    DELETE FROM public.validation_gates WHERE tenant_id = v_tenant_id;
    INSERT INTO public.validation_gates (tenant_id, level, name, cost_order, rule_text, example_text, enabled, mode, pass_rate_pct)
    SELECT v_tenant_id, (elem.val ->> 'level')::smallint, elem.val ->> 'name', elem.val ->> 'costOrder',
           elem.val ->> 'rule', elem.val ->> 'example', COALESCE((elem.val ->> 'enabled')::boolean, true),
           (elem.val ->> 'mode')::public.validation_gate_mode, (elem.val ->> 'passRatePct')::numeric(5,2)
    FROM jsonb_array_elements(COALESCE(p_state -> 'validationGates', '[]'::jsonb)) AS elem(val);

    DELETE FROM public.data_connectors WHERE tenant_id = v_tenant_id;
    INSERT INTO public.data_connectors (tenant_id, id, name, channel, source_system, status, auto_sync, last_synced_at, records_synced, sort_order)
    SELECT v_tenant_id, elem.val ->> 'id', elem.val ->> 'name', elem.val ->> 'channel',
           elem.val ->> 'sourceSystem', (elem.val ->> 'status')::public.connector_status,
           COALESCE((elem.val ->> 'autoSync')::boolean, true),
           COALESCE(NULLIF(elem.val ->> 'lastSyncedAt', '')::timestamptz, now()),
           COALESCE((elem.val ->> 'recordsSynced')::int, 0),
           (elem.ord - 1)::smallint
    FROM jsonb_array_elements(COALESCE(p_state -> 'connectors', '[]'::jsonb)) WITH ORDINALITY AS elem(val, ord);

    DELETE FROM public.domain_owners WHERE tenant_id = v_tenant_id;
    INSERT INTO public.domain_owners (tenant_id, id, domain, owner, channel, verified, sort_order)
    SELECT v_tenant_id, elem.val ->> 'id', elem.val ->> 'domain', elem.val ->> 'owner',
           elem.val ->> 'channel', COALESCE((elem.val ->> 'verified')::boolean, false), (elem.ord - 1)::smallint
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
-- 8. Custom Access Token Hook (Rule 6)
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
-- 9. Seamless Upgrade from Legacy Un-Normalized module1_control_states (if present)
-- -----------------------------------------------------------------------------
DO $$
DECLARE
    r RECORD;
BEGIN
    IF to_regclass('public.module1_control_states') IS NOT NULL THEN
        FOR r IN SELECT tenant_id, state, updated_by FROM public.module1_control_states LOOP
            PERFORM app.save_module1_control_state(r.state, r.tenant_id, r.updated_by);
        END LOOP;
        DROP TABLE public.module1_control_states CASCADE;
    END IF;
    DROP FUNCTION IF EXISTS app.audit_module1_control_state();
END $$;

-- -----------------------------------------------------------------------------
-- 10. Roles, Revocations, Least-Privilege Grants & RLS Policies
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
GRANT SELECT ON public.tenants, public.role_permissions TO ssdf_app;
GRANT SELECT, INSERT ON public.login_events, public.audit_log TO ssdf_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON
    public.profiles, public.element_owners, public.guest_grants,
    public.tenant_cycle_settings, public.overview_kpis, public.framework_readiness,
    public.executive_observations, public.data_confidence_metrics,
    public.module_rollouts, public.validation_gates, public.data_connectors, public.domain_owners
TO ssdf_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ssdf_app;
GRANT EXECUTE ON FUNCTION
    app.current_tenant_id(),
    app.current_user_id(),
    app.is_owner_of(text),
    app.count_recent_login_failures(text, interval),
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
        'tenant_cycle_settings', 'overview_kpis', 'framework_readiness',
        'executive_observations', 'data_confidence_metrics',
        'module_rollouts', 'validation_gates', 'data_connectors', 'domain_owners'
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
-- 11. Default RBAC Seed Matrix (Reconcile with Requirements Document)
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
),
first_admin AS (
    INSERT INTO public.profiles (id, tenant_id, full_name, email, role, active)
    SELECT '00000000-0000-0000-0000-000000000000'::uuid, first_tenant.id, 'Initial Administrator', 'admin@example.edu', 'admin'::public.app_role, true
    FROM first_tenant
    ON CONFLICT (id) DO NOTHING
    RETURNING tenant_id
)
INSERT INTO public.tenant_cycle_settings (tenant_id, updated_by)
SELECT id, '00000000-0000-0000-0000-000000000000'::uuid FROM first_tenant
ON CONFLICT (tenant_id) DO NOTHING;

COMMIT;
*/
