-- =============================================================================
-- AcadIQ Module 01 — Institutional Overview, Submissions & Control State
-- Additive, Idempotent Supabase SQL Editor Migration (7 Tables, 4 Enums, 3 Views)
-- Target: PostgreSQL 15+ / Supabase Cloud (Run AFTER db/0001_module1_supabase.sql)
-- Canonical Spec: docs/module1-overview/CONTRACT.md §2
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Enums (public — 4 canonical Module 01 enums)
-- -----------------------------------------------------------------------------
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_type t
        JOIN pg_namespace n ON n.oid = t.typnamespace
        WHERE n.nspname = 'public' AND t.typname = 'submission_status'
    ) THEN
        CREATE TYPE public.submission_status AS ENUM (
            'draft',
            'submitted',
            'verified',
            'needs_review',
            'rejected'
        );
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_type t
        JOIN pg_namespace n ON n.oid = t.typnamespace
        WHERE n.nspname = 'public' AND t.typname = 'observation_severity'
    ) THEN
        CREATE TYPE public.observation_severity AS ENUM (
            'critical',
            'warning',
            'info'
        );
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_type t
        JOIN pg_namespace n ON n.oid = t.typnamespace
        WHERE n.nspname = 'public' AND t.typname = 'observation_status'
    ) THEN
        CREATE TYPE public.observation_status AS ENUM (
            'open',
            'acknowledged',
            'resolved'
        );
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_type t
        JOIN pg_namespace n ON n.oid = t.typnamespace
        WHERE n.nspname = 'public' AND t.typname = 'framework_status'
    ) THEN
        CREATE TYPE public.framework_status AS ENUM (
            'on_track',
            'watch',
            'at_risk'
        );
    END IF;
END $$;

-- -----------------------------------------------------------------------------
-- 2. Tables (public — 7 Module 01 tables, additive & idempotent)
-- -----------------------------------------------------------------------------

-- 2.1 public.institution_settings (singleton id = 1)
CREATE TABLE IF NOT EXISTS public.institution_settings (
    id                integer     PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    institution_name  text        NOT NULL DEFAULT 'AcadIQ University',
    brief_label       text        NOT NULL DEFAULT 'Executive Brief',
    reporting_cycle   text        NOT NULL DEFAULT 'AY 2025-26',
    data_layer_status text        NOT NULL DEFAULT 'SSDF LIVE',
    auto_derive_kpis  boolean     NOT NULL DEFAULT true,
    updated_by        uuid        NULL REFERENCES public.users(id) ON DELETE SET NULL,
    created_at        timestamptz NOT NULL DEFAULT now(),
    updated_at        timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT institution_settings_name_nonempty_chk CHECK (length(btrim(institution_name)) > 0)
);
CREATE INDEX IF NOT EXISTS institution_settings_updated_by_idx
    ON public.institution_settings (updated_by)
    WHERE updated_by IS NOT NULL;
COMMENT ON TABLE public.institution_settings IS 'Single-row institutional metadata and overview derivation settings (id = 1).';

-- 2.2 public.frameworks
CREATE TABLE IF NOT EXISTS public.frameworks (
    id              uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
    code            text          NOT NULL UNIQUE,
    name            text          NOT NULL,
    owning_unit     text          NOT NULL DEFAULT '',
    target_elements integer       NOT NULL DEFAULT 1 CHECK (target_elements > 0),
    weight_pct      numeric(5,2)  NOT NULL DEFAULT 20.00 CHECK (weight_pct >= 0 AND weight_pct <= 100),
    is_active       boolean       NOT NULL DEFAULT true,
    display_order   integer       NOT NULL DEFAULT 0,
    last_synced_at  timestamptz   NULL,
    created_at      timestamptz   NOT NULL DEFAULT now(),
    updated_at      timestamptz   NOT NULL DEFAULT now(),
    CONSTRAINT frameworks_code_nonempty_chk CHECK (length(btrim(code)) > 0),
    CONSTRAINT frameworks_name_nonempty_chk CHECK (length(btrim(name)) > 0)
);
CREATE INDEX IF NOT EXISTS frameworks_active_order_idx
    ON public.frameworks (is_active, display_order ASC, code ASC);
COMMENT ON TABLE public.frameworks IS 'Accreditation, ranking, ESG, and statutory compliance frameworks tracked in Module 01.';

-- 2.3 public.submissions
CREATE TABLE IF NOT EXISTS public.submissions (
    id               uuid                     PRIMARY KEY DEFAULT gen_random_uuid(),
    submitted_by     uuid                     NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
    verified_by      uuid                     NULL REFERENCES public.users(id) ON DELETE SET NULL,
    framework_code   text                     NOT NULL REFERENCES public.frameworks(code) ON DELETE RESTRICT,
    element_code     text                     NOT NULL,
    metric_label     text                     NOT NULL,
    metric_value     text                     NOT NULL,
    unit             text                     NOT NULL DEFAULT '',
    reporting_period text                     NOT NULL,
    evidence_note    text                     NOT NULL DEFAULT '',
    review_note      text                     NOT NULL DEFAULT '',
    status           public.submission_status NOT NULL DEFAULT 'submitted',
    verified_at      timestamptz              NULL,
    created_at       timestamptz              NOT NULL DEFAULT now(),
    updated_at       timestamptz              NOT NULL DEFAULT now(),
    CONSTRAINT submissions_element_code_nonempty_chk     CHECK (length(btrim(element_code)) > 0),
    CONSTRAINT submissions_metric_label_nonempty_chk     CHECK (length(btrim(metric_label)) > 0),
    CONSTRAINT submissions_metric_value_nonempty_chk     CHECK (length(btrim(metric_value)) > 0),
    CONSTRAINT submissions_reporting_period_nonempty_chk CHECK (length(btrim(reporting_period)) > 0)
);
CREATE INDEX IF NOT EXISTS submissions_framework_status_created_idx
    ON public.submissions (framework_code, status, created_at DESC);
CREATE INDEX IF NOT EXISTS submissions_submitted_by_created_idx
    ON public.submissions (submitted_by, created_at DESC);
CREATE INDEX IF NOT EXISTS submissions_created_at_id_idx
    ON public.submissions (created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS submissions_verified_by_idx
    ON public.submissions (verified_by)
    WHERE verified_by IS NOT NULL;
COMMENT ON TABLE public.submissions IS 'Institutional metric submissions with 4-eyes verification workflow and empirical readiness linkage.';

-- 2.4 public.executive_observations
CREATE TABLE IF NOT EXISTS public.executive_observations (
    id             uuid                        PRIMARY KEY DEFAULT gen_random_uuid(),
    severity       public.observation_severity NOT NULL DEFAULT 'warning',
    title          text                        NOT NULL CHECK (length(btrim(title)) BETWEEN 2 AND 160),
    description    text                        NOT NULL DEFAULT '',
    framework_tags text[]                      NOT NULL DEFAULT '{}',
    owning_unit    text                        NOT NULL DEFAULT '',
    status         public.observation_status   NOT NULL DEFAULT 'open',
    created_by     uuid                        NULL REFERENCES public.users(id) ON DELETE SET NULL,
    resolved_by    uuid                        NULL REFERENCES public.users(id) ON DELETE SET NULL,
    resolved_at    timestamptz                 NULL,
    created_at     timestamptz                 NOT NULL DEFAULT now(),
    updated_at     timestamptz                 NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS executive_observations_status_sev_idx
    ON public.executive_observations (status, severity, created_at DESC);
CREATE INDEX IF NOT EXISTS executive_observations_created_by_idx
    ON public.executive_observations (created_by)
    WHERE created_by IS NOT NULL;
CREATE INDEX IF NOT EXISTS executive_observations_resolved_by_idx
    ON public.executive_observations (resolved_by)
    WHERE resolved_by IS NOT NULL;
COMMENT ON TABLE public.executive_observations IS 'Executive brief observations and action items surfaced in Module 01 Overview.';

-- 2.5 public.platform_modules
CREATE TABLE IF NOT EXISTS public.platform_modules (
    id         integer     PRIMARY KEY CHECK (id BETWEEN 1 AND 15),
    code       text        NOT NULL UNIQUE,
    slug       text        NOT NULL UNIQUE,
    title      text        NOT NULL,
    href       text        NOT NULL,
    status     text        NOT NULL CHECK (status IN ('live', 'queued', 'maintenance')),
    owner      text        NOT NULL DEFAULT '',
    notes      text        NOT NULL DEFAULT '',
    updated_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.platform_modules IS 'Catalog of AcadIQ platform modules (01..15) managed from Control State.';

-- 2.6 public.validation_gates
CREATE TABLE IF NOT EXISTS public.validation_gates (
    level         integer      PRIMARY KEY CHECK (level BETWEEN 1 AND 10),
    name          text         NOT NULL,
    cost_order    text         NOT NULL DEFAULT '',
    rule          text         NOT NULL DEFAULT '',
    example       text         NOT NULL DEFAULT '',
    enabled       boolean      NOT NULL DEFAULT true,
    mode          text         NOT NULL CHECK (mode IN ('blocking', 'advisory')),
    pass_rate_pct numeric(5,2) NOT NULL DEFAULT 100.00 CHECK (pass_rate_pct >= 0 AND pass_rate_pct <= 100),
    updated_at    timestamptz  NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.validation_gates IS 'Data quality validation gates (Levels 1..5+) managed via Admin Control State.';

-- 2.7 public.control_state_extensions (singleton id = 1)
CREATE TABLE IF NOT EXISTS public.control_state_extensions (
    id                  integer     PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    connectors          jsonb       NOT NULL DEFAULT '[]'::jsonb,
    domain_owners       jsonb       NOT NULL DEFAULT '[]'::jsonb,
    kpis_override       jsonb       NOT NULL DEFAULT '[]'::jsonb,
    framework_overrides jsonb       NOT NULL DEFAULT '[]'::jsonb,
    updated_by          uuid        NULL REFERENCES public.users(id) ON DELETE SET NULL,
    created_at          timestamptz NOT NULL DEFAULT now(),
    updated_at          timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT control_state_ext_connectors_arr_chk CHECK (jsonb_typeof(connectors) = 'array'),
    CONSTRAINT control_state_ext_owners_arr_chk     CHECK (jsonb_typeof(domain_owners) = 'array'),
    CONSTRAINT control_state_ext_kpis_chk           CHECK (jsonb_typeof(kpis_override) IN ('array', 'object')),
    CONSTRAINT control_state_ext_fw_chk             CHECK (jsonb_typeof(framework_overrides) IN ('array', 'object'))
);
CREATE INDEX IF NOT EXISTS control_state_extensions_updated_by_idx
    ON public.control_state_extensions (updated_by)
    WHERE updated_by IS NOT NULL;
COMMENT ON TABLE public.control_state_extensions IS 'Singleton extension store for connectors, domain owners, and manual control-state overrides.';

-- -----------------------------------------------------------------------------
-- 3. Security Helpers, Triggers & 4-Eyes Guard (app schema)
-- -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION app.current_is_active_user()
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
    );
$$;

CREATE OR REPLACE FUNCTION app.current_user_role()
RETURNS public.app_role
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
    SELECT u.role
    FROM public.users u
    WHERE u.id = (SELECT app.current_user_id())
      AND u.active = true;
$$;

-- 4-eyes verification guard:
-- Only active 'admin' or 'reviewer' may transition a submission to 'verified' (42501).
-- Active 'reviewer' cannot verify their own submission (P0403). Admin may verify any submission.
CREATE OR REPLACE FUNCTION app.guard_submission_self_verification()
RETURNS trigger
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_actor uuid := app.current_user_id();
    v_role  public.app_role;
BEGIN
    -- A reviewer judges entries and never rewrites them. Otherwise a reviewer could move
    -- their own entry to another name and then verify it.
    IF (NEW.submitted_by, NEW.framework_code, NEW.element_code, NEW.reporting_period, NEW.metric_value, NEW.evidence_note)
       IS DISTINCT FROM
       (OLD.submitted_by, OLD.framework_code, OLD.element_code, OLD.reporting_period, OLD.metric_value, OLD.evidence_note)
       AND app.current_user_role() = 'reviewer'::public.app_role
    THEN
        RAISE EXCEPTION 'A reviewer may not change a submitted entry' USING ERRCODE = '42501';
    END IF;

    IF NEW.status = 'verified'::public.submission_status
       AND (
           OLD.status IS DISTINCT FROM 'verified'::public.submission_status
           OR NEW.verified_by IS DISTINCT FROM OLD.verified_by
       )
    THEN
        IF v_actor IS NOT NULL THEN
            SELECT u.role
              INTO v_role
              FROM public.users u
             WHERE u.id = v_actor
               AND u.active = true;
        END IF;

        IF v_role IS NULL OR v_role NOT IN ('admin'::public.app_role, 'reviewer'::public.app_role) THEN
            RAISE EXCEPTION 'Only active admin or reviewer may verify submissions'
                USING ERRCODE = '42501';
        END IF;

        IF v_role = 'reviewer'::public.app_role
           AND (NEW.verified_by = OLD.submitted_by OR v_actor = OLD.submitted_by)
        THEN
            RAISE EXCEPTION 'cannot self-verify own submission'
                USING ERRCODE = 'P0403';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_submissions_guard_self_verification ON public.submissions;
CREATE TRIGGER trg_submissions_guard_self_verification
    BEFORE UPDATE ON public.submissions
    FOR EACH ROW EXECUTE FUNCTION app.guard_submission_self_verification();

-- Reuse app.set_updated_at() from db/0001_module1_supabase.sql
DROP TRIGGER IF EXISTS trg_institution_settings_set_updated_at ON public.institution_settings;
CREATE TRIGGER trg_institution_settings_set_updated_at
    BEFORE UPDATE ON public.institution_settings
    FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

DROP TRIGGER IF EXISTS trg_frameworks_set_updated_at ON public.frameworks;
CREATE TRIGGER trg_frameworks_set_updated_at
    BEFORE UPDATE ON public.frameworks
    FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

DROP TRIGGER IF EXISTS trg_submissions_set_updated_at ON public.submissions;
CREATE TRIGGER trg_submissions_set_updated_at
    BEFORE UPDATE ON public.submissions
    FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

DROP TRIGGER IF EXISTS trg_executive_observations_set_updated_at ON public.executive_observations;
CREATE TRIGGER trg_executive_observations_set_updated_at
    BEFORE UPDATE ON public.executive_observations
    FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

DROP TRIGGER IF EXISTS trg_platform_modules_set_updated_at ON public.platform_modules;
CREATE TRIGGER trg_platform_modules_set_updated_at
    BEFORE UPDATE ON public.platform_modules
    FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

DROP TRIGGER IF EXISTS trg_validation_gates_set_updated_at ON public.validation_gates;
CREATE TRIGGER trg_validation_gates_set_updated_at
    BEFORE UPDATE ON public.validation_gates
    FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

DROP TRIGGER IF EXISTS trg_control_state_extensions_set_updated_at ON public.control_state_extensions;
CREATE TRIGGER trg_control_state_extensions_set_updated_at
    BEFORE UPDATE ON public.control_state_extensions
    FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

-- -----------------------------------------------------------------------------
-- 4. Empirical SQL Views (public, security_invoker = true)
-- -----------------------------------------------------------------------------

CREATE OR REPLACE VIEW public.v_framework_readiness
WITH (security_invoker = true) AS
WITH agg AS (
    SELECT
        f.id,
        f.code,
        f.name,
        f.owning_unit,
        f.target_elements,
        f.weight_pct,
        f.is_active,
        f.display_order,
        f.last_synced_at AS base_last_synced_at,
        COUNT(s.id) FILTER (WHERE s.status = 'verified')::bigint                   AS verified_count,
        COUNT(s.id) FILTER (WHERE s.status = 'submitted')::bigint                  AS submitted_count,
        COUNT(s.id) FILTER (WHERE s.status = 'needs_review')::bigint               AS needs_review_count,
        COUNT(s.id) FILTER (WHERE s.status = 'rejected')::bigint                   AS rejected_count,
        COUNT(s.id)::bigint                                                        AS total_count,
        COUNT(DISTINCT s.element_code) FILTER (WHERE s.status = 'verified')::int   AS verified_elements_count,
        GREATEST(
            0,
            f.target_elements - COUNT(DISTINCT s.element_code) FILTER (WHERE s.status = 'verified')::int
        )::int                                                                     AS open_gaps_count,
        ROUND(
            LEAST(
                100.0,
                (
                    COUNT(DISTINCT s.element_code) FILTER (WHERE s.status = 'verified')::numeric
                    / GREATEST(1, f.target_elements)::numeric
                ) * 100.0
            ),
            1
        )::numeric(5,1)                                                            AS score_pct,
        COALESCE(
            MAX(COALESCE(s.verified_at, s.created_at)),
            f.last_synced_at
        )                                                                          AS last_synced_at
    FROM public.frameworks f
    LEFT JOIN public.submissions s
           ON s.framework_code = f.code
    GROUP BY
        f.id,
        f.code,
        f.name,
        f.owning_unit,
        f.target_elements,
        f.weight_pct,
        f.is_active,
        f.display_order,
        f.last_synced_at
)
SELECT
    a.id,
    a.code,
    a.name,
    a.owning_unit,
    a.target_elements,
    a.weight_pct,
    a.is_active,
    a.display_order,
    a.verified_count,
    a.submitted_count,
    a.needs_review_count,
    a.rejected_count,
    a.total_count,
    a.verified_elements_count,
    a.open_gaps_count,
    a.score_pct,
    CASE
        WHEN a.score_pct >= 80.0 THEN 'on_track'::public.framework_status
        WHEN a.score_pct >= 60.0 THEN 'watch'::public.framework_status
        ELSE 'at_risk'::public.framework_status
    END AS status,
    a.last_synced_at
FROM agg a
ORDER BY a.display_order ASC, a.code ASC;

CREATE OR REPLACE VIEW public.v_data_confidence_mix
WITH (security_invoker = true) AS
WITH buckets (sort_order, id, label, color, target_status) AS (
    VALUES
        (1, 'verified',     'Verified Data',            '#10B981', 'verified'::public.submission_status),
        (2, 'submitted',    'Submitted Pending Review', '#154CB3', 'submitted'::public.submission_status),
        (3, 'needs_review', 'Needs Review',             '#F59E0B', 'needs_review'::public.submission_status),
        (4, 'draft',        'Draft / Unsubmitted',      '#64748B', 'draft'::public.submission_status)
),
counts AS (
    SELECT
        s.status,
        COUNT(*)::bigint AS cnt
    FROM public.submissions s
    WHERE s.status IN ('verified', 'submitted', 'needs_review', 'draft')
    GROUP BY s.status
),
totals AS (
    SELECT COALESCE(SUM(cnt), 0)::bigint AS total_cnt
    FROM counts
)
SELECT
    b.id,
    b.label,
    CASE
        WHEN t.total_cnt = 0 THEN 0.0::numeric(5,1)
        ELSE ROUND((COALESCE(c.cnt, 0)::numeric / t.total_cnt::numeric) * 100.0, 1)::numeric(5,1)
    END AS percentage,
    b.color,
    COALESCE(c.cnt, 0)::bigint AS element_count,
    b.sort_order
FROM buckets b
CROSS JOIN totals t
LEFT JOIN counts c ON c.status = b.target_status
ORDER BY b.sort_order ASC;

CREATE OR REPLACE VIEW public.v_overview_kpis
WITH (security_invoker = true) AS
WITH fw AS (
    SELECT
        COUNT(*) FILTER (WHERE is_active)::bigint AS active_frameworks_count,
        COALESCE(
            ROUND(
                CASE
                    WHEN COALESCE(SUM(weight_pct) FILTER (WHERE is_active), 0) > 0
                    THEN SUM(score_pct * weight_pct) FILTER (WHERE is_active)
                         / NULLIF(SUM(weight_pct) FILTER (WHERE is_active), 0)
                    ELSE AVG(score_pct) FILTER (WHERE is_active)
                END,
                1
            ),
            0.0
        )::numeric(5,1) AS overall_readiness_pct
    FROM public.v_framework_readiness
),
sub AS (
    SELECT
        COUNT(*) FILTER (WHERE status = 'verified')::bigint                   AS verified_submissions,
        COUNT(*)::bigint                                                      AS total_submissions,
        COUNT(*) FILTER (WHERE status IN ('submitted', 'needs_review'))::bigint AS pending_review_count
    FROM public.submissions
),
obs AS (
    SELECT
        COUNT(*) FILTER (WHERE status = 'open')::bigint                              AS open_observations_count,
        COUNT(*) FILTER (WHERE status = 'open' AND severity = 'critical')::bigint    AS critical_observations_count
    FROM public.executive_observations
)
SELECT
    fw.overall_readiness_pct,
    sub.verified_submissions,
    sub.total_submissions,
    sub.pending_review_count,
    obs.open_observations_count,
    obs.critical_observations_count,
    fw.active_frameworks_count
FROM fw
CROSS JOIN sub
CROSS JOIN obs;

-- -----------------------------------------------------------------------------
-- 5. Least-Privilege Revocations, Grants & RLS Policies
-- -----------------------------------------------------------------------------

-- Explicit revocations from PUBLIC, anon, authenticated on all new objects
REVOKE ALL ON TABLE
    public.institution_settings,
    public.frameworks,
    public.submissions,
    public.executive_observations,
    public.platform_modules,
    public.validation_gates,
    public.control_state_extensions,
    public.v_framework_readiness,
    public.v_data_confidence_mix,
    public.v_overview_kpis
FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION
    app.current_is_active_user(),
    app.current_user_role(),
    app.guard_submission_self_verification()
FROM PUBLIC, anon, authenticated;

-- Minimum required privileges for ssdf_app
GRANT SELECT, INSERT, UPDATE ON TABLE
    public.institution_settings,
    public.control_state_extensions,
    public.submissions
TO ssdf_app;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
    public.frameworks,
    public.executive_observations,
    public.platform_modules,
    public.validation_gates
TO ssdf_app;

GRANT SELECT ON TABLE
    public.v_framework_readiness,
    public.v_data_confidence_mix,
    public.v_overview_kpis
TO ssdf_app;

GRANT EXECUTE ON FUNCTION
    app.current_is_active_user(),
    app.current_user_role()
TO ssdf_app;

-- Enable RLS on all 7 Module 01 tables + InitPlan-cached policies for ssdf_app
ALTER TABLE public.institution_settings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS institution_settings_ssdf_select ON public.institution_settings;
CREATE POLICY institution_settings_ssdf_select ON public.institution_settings
    FOR SELECT TO ssdf_app
    USING ((SELECT app.current_is_active_user()));
DROP POLICY IF EXISTS institution_settings_ssdf_insert ON public.institution_settings;
CREATE POLICY institution_settings_ssdf_insert ON public.institution_settings
    FOR INSERT TO ssdf_app
    WITH CHECK ((SELECT app.current_is_admin()));
DROP POLICY IF EXISTS institution_settings_ssdf_update ON public.institution_settings;
CREATE POLICY institution_settings_ssdf_update ON public.institution_settings
    FOR UPDATE TO ssdf_app
    USING ((SELECT app.current_is_active_user()))
    WITH CHECK ((SELECT app.current_is_admin()));

ALTER TABLE public.frameworks ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS frameworks_ssdf_select ON public.frameworks;
CREATE POLICY frameworks_ssdf_select ON public.frameworks
    FOR SELECT TO ssdf_app
    USING ((SELECT app.current_is_active_user()));
DROP POLICY IF EXISTS frameworks_ssdf_insert ON public.frameworks;
CREATE POLICY frameworks_ssdf_insert ON public.frameworks
    FOR INSERT TO ssdf_app
    WITH CHECK ((SELECT app.current_is_admin()));
DROP POLICY IF EXISTS frameworks_ssdf_update ON public.frameworks;
CREATE POLICY frameworks_ssdf_update ON public.frameworks
    FOR UPDATE TO ssdf_app
    USING ((SELECT app.current_is_active_user()))
    WITH CHECK ((SELECT app.current_is_admin()));
DROP POLICY IF EXISTS frameworks_ssdf_delete ON public.frameworks;
CREATE POLICY frameworks_ssdf_delete ON public.frameworks
    FOR DELETE TO ssdf_app
    USING ((SELECT app.current_is_admin()));

ALTER TABLE public.submissions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS submissions_ssdf_select ON public.submissions;
CREATE POLICY submissions_ssdf_select ON public.submissions
    FOR SELECT TO ssdf_app
    USING ((SELECT app.current_is_active_user()));
DROP POLICY IF EXISTS submissions_ssdf_insert ON public.submissions;
CREATE POLICY submissions_ssdf_insert ON public.submissions
    FOR INSERT TO ssdf_app
    WITH CHECK (
        (SELECT app.current_user_id()) IS NOT NULL
        AND submitted_by = (SELECT app.current_user_id())
        AND (SELECT app.current_user_role()) IN ('admin'::public.app_role, 'owner'::public.app_role)
    );
DROP POLICY IF EXISTS submissions_ssdf_update ON public.submissions;
CREATE POLICY submissions_ssdf_update ON public.submissions
    FOR UPDATE TO ssdf_app
    USING ((SELECT app.current_is_active_user()))
    WITH CHECK ((SELECT app.current_user_role()) IN ('admin'::public.app_role, 'reviewer'::public.app_role));

ALTER TABLE public.executive_observations ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS executive_observations_ssdf_select ON public.executive_observations;
CREATE POLICY executive_observations_ssdf_select ON public.executive_observations
    FOR SELECT TO ssdf_app
    USING ((SELECT app.current_is_active_user()));
DROP POLICY IF EXISTS executive_observations_ssdf_insert ON public.executive_observations;
CREATE POLICY executive_observations_ssdf_insert ON public.executive_observations
    FOR INSERT TO ssdf_app
    WITH CHECK ((SELECT app.current_is_admin()));
DROP POLICY IF EXISTS executive_observations_ssdf_update ON public.executive_observations;
CREATE POLICY executive_observations_ssdf_update ON public.executive_observations
    FOR UPDATE TO ssdf_app
    USING ((SELECT app.current_is_active_user()))
    WITH CHECK ((SELECT app.current_is_admin()));
DROP POLICY IF EXISTS executive_observations_ssdf_delete ON public.executive_observations;
CREATE POLICY executive_observations_ssdf_delete ON public.executive_observations
    FOR DELETE TO ssdf_app
    USING ((SELECT app.current_is_admin()));

ALTER TABLE public.platform_modules ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS platform_modules_ssdf_select ON public.platform_modules;
CREATE POLICY platform_modules_ssdf_select ON public.platform_modules
    FOR SELECT TO ssdf_app
    USING ((SELECT app.current_is_active_user()));
DROP POLICY IF EXISTS platform_modules_ssdf_insert ON public.platform_modules;
CREATE POLICY platform_modules_ssdf_insert ON public.platform_modules
    FOR INSERT TO ssdf_app
    WITH CHECK ((SELECT app.current_is_admin()));
DROP POLICY IF EXISTS platform_modules_ssdf_update ON public.platform_modules;
CREATE POLICY platform_modules_ssdf_update ON public.platform_modules
    FOR UPDATE TO ssdf_app
    USING ((SELECT app.current_is_active_user()))
    WITH CHECK ((SELECT app.current_is_admin()));
DROP POLICY IF EXISTS platform_modules_ssdf_delete ON public.platform_modules;
CREATE POLICY platform_modules_ssdf_delete ON public.platform_modules
    FOR DELETE TO ssdf_app
    USING ((SELECT app.current_is_admin()));

ALTER TABLE public.validation_gates ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS validation_gates_ssdf_select ON public.validation_gates;
CREATE POLICY validation_gates_ssdf_select ON public.validation_gates
    FOR SELECT TO ssdf_app
    USING ((SELECT app.current_is_active_user()));
DROP POLICY IF EXISTS validation_gates_ssdf_insert ON public.validation_gates;
CREATE POLICY validation_gates_ssdf_insert ON public.validation_gates
    FOR INSERT TO ssdf_app
    WITH CHECK ((SELECT app.current_is_admin()));
DROP POLICY IF EXISTS validation_gates_ssdf_update ON public.validation_gates;
CREATE POLICY validation_gates_ssdf_update ON public.validation_gates
    FOR UPDATE TO ssdf_app
    USING ((SELECT app.current_is_active_user()))
    WITH CHECK ((SELECT app.current_is_admin()));
DROP POLICY IF EXISTS validation_gates_ssdf_delete ON public.validation_gates;
CREATE POLICY validation_gates_ssdf_delete ON public.validation_gates
    FOR DELETE TO ssdf_app
    USING ((SELECT app.current_is_admin()));

ALTER TABLE public.control_state_extensions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS control_state_extensions_ssdf_select ON public.control_state_extensions;
CREATE POLICY control_state_extensions_ssdf_select ON public.control_state_extensions
    FOR SELECT TO ssdf_app
    USING ((SELECT app.current_is_active_user()));
DROP POLICY IF EXISTS control_state_extensions_ssdf_insert ON public.control_state_extensions;
CREATE POLICY control_state_extensions_ssdf_insert ON public.control_state_extensions
    FOR INSERT TO ssdf_app
    WITH CHECK ((SELECT app.current_is_admin()));
DROP POLICY IF EXISTS control_state_extensions_ssdf_update ON public.control_state_extensions;
CREATE POLICY control_state_extensions_ssdf_update ON public.control_state_extensions
    FOR UPDATE TO ssdf_app
    USING ((SELECT app.current_is_active_user()))
    WITH CHECK ((SELECT app.current_is_admin()));

-- -----------------------------------------------------------------------------
-- 6. Reference-Data Seed (Always Idempotent: ON CONFLICT DO NOTHING)
-- -----------------------------------------------------------------------------

-- 6.1 Singleton institution_settings
INSERT INTO public.institution_settings (
    id, institution_name, brief_label, reporting_cycle, data_layer_status, auto_derive_kpis
) VALUES (
    1,
    'AcadIQ University',
    'Executive Brief',
    'AY 2025-26',
    'SSDF LIVE',
    true
)
ON CONFLICT (id) DO NOTHING;

-- 6.2 Canonical 6 Frameworks
INSERT INTO public.frameworks (
    code, name, owning_unit, target_elements, weight_pct, is_active, display_order
) VALUES
    ('NAAC',       'NAAC Accreditation',             'IQAC & Academic Affairs',              12, 25.00, true, 1),
    ('NIRF',       'NIRF Rankings',                  'Institutional Ranking Cell',           10, 20.00, true, 2),
    ('ESG',        'ESG & SDG Disclosures',          'Centre for Sustainability & Operations', 10, 15.00, true, 3),
    ('AQAR',       'AQAR Annual Quality Assurance',  'IQAC Quality Secretariat',              8, 15.00, true, 4),
    ('IQAC',       'IQAC Internal Quality Cell',     'IQAC Executive Cell',                   8, 15.00, true, 5),
    ('GOVERNANCE', 'Statutory & Governance',         'Registrar & Statutory Compliance',      8, 10.00, true, 6)
ON CONFLICT (code) DO NOTHING;

-- 6.3 15 Platform Modules (01..15)
INSERT INTO public.platform_modules (
    id, code, slug, title, href, status, owner, notes
) VALUES
    (1,  '01', 'institutional-overview',    'Institutional Overview',    '/dashboard',                          'live',   'IQAC Executive Cell',   'Executive single-pane readiness status across NAAC accreditation, NIRF ranking, AQAR cycles, and ESG sustainability telemetry.'),
    (2,  '02', 'accreditation-quality',     'Accreditation & Quality',   '/dashboard/accreditation-quality',    'queued', 'Platform Rollout Lead', 'Tracks all 52 NAAC DVV quantitative metrics, 5 extended-profile indicators, and annual AQAR preparation workflows.'),
    (3,  '03', 'ranking-intelligence',      'Ranking Intelligence',      '/dashboard/ranking-intelligence',     'queued', 'Platform Rollout Lead', 'Monitors NIRF weighted parameter groups (TLR 0.30, RP 0.30, GO 0.20, OI 0.10, PR 0.10) and score sensitivity levers.'),
    (4,  '04', 'esg-sustainability',        'ESG & Sustainability',      '/dashboard/esg-sustainability',       'queued', 'Platform Rollout Lead', 'Unifies UN SDG 17 alignment, QS Sustainability environmental, social, and governance metrics, THE Impact, and UI GreenMetric.'),
    (5,  '05', 'research-innovation',       'Research & Innovation',     '/dashboard/research-innovation',      'queued', 'Platform Rollout Lead', 'Reconciles UGC CARE, Scopus, and Web of Science publications, granted patents, sponsored research funding, and PhD completions.'),
    (6,  '06', 'student-intelligence',      'Student Intelligence',      '/dashboard/student-intelligence',     'queued', 'Platform Rollout Lead', 'Manages sanctioned intake, actual enrolment ratios, regional and gender diversity aggregates, and scholarship beneficiary cohorts.'),
    (7,  '07', 'faculty-intelligence',      'Faculty Intelligence',      '/dashboard/faculty-intelligence',     'queued', 'Platform Rollout Lead', 'Tracks regular faculty employment, workload share, doctoral qualifications, retention stability, and academic leadership ratios.'),
    (8,  '08', 'curriculum-intelligence',   'Curriculum Intelligence',   '/dashboard/curriculum-intelligence',  'queued', 'Platform Rollout Lead', 'Maps programme syllabus revisions, CBCS and NEP academic flexibility, value-added courses, and outcome-based education alignment.'),
    (9,  '09', 'examination-quality',       'Examination & Quality',     '/dashboard/examination-quality',      'queued', 'Platform Rollout Lead', 'Computes pass percentages and minimum-time graduation outcomes using framework-specific denominators across cohorts.'),
    (10, '10', 'placement-employability',   'Placement & Employability', '/dashboard/placement-employability',  'queued', 'Platform Rollout Lead', 'Verifies campus placement offers, higher-studies progression records, and audited median salary trajectories.'),
    (11, '11', 'outreach-impact',           'Outreach & Impact',         '/dashboard/outreach-impact',          'queued', 'Platform Rollout Lead', 'Catalogues extension activities, NSS and community initiatives, institutional MoUs, and regional inclusivity benchmarks.'),
    (12, '12', 'governance-compliance',     'Governance & Compliance',   '/dashboard/governance-compliance',    'queued', 'Platform Rollout Lead', 'Enforces DPDP Act 2023 data minimisation, role-based access controls, academic ethics logs, and statutory compliance audits.'),
    (13, '13', 'evidence-repository',       'Evidence Repository',       '/dashboard/evidence-repository',      'queued', 'Platform Rollout Lead', 'Centralized immutable vault linking every institutional fact to geo-tagged photographs, signed PDFs, and audited ledgers.'),
    (14, '14', 'ai-intelligence-layer',     'AI Intelligence Layer',     '/dashboard/ai-intelligence-layer',    'queued', 'Platform Rollout Lead', 'LayoutLM document extraction, Level 1–5 anomaly detection, cross-framework rule validation, and gap diagnostics.'),
    (15, '15', 'report-factory',            'Report Factory',            '/dashboard/report-factory',           'queued', 'Platform Rollout Lead', 'Generates citation-backed SSR, AQAR, NIRF, and ESG narrative drafts gated by mandatory human verification and sign-off.')
ON CONFLICT (id) DO NOTHING;

-- 6.4 5 Validation Gates (Levels 1..5)
INSERT INTO public.validation_gates (
    level, name, cost_order, rule, example, enabled, mode, pass_rate_pct
) VALUES
    (1, 'Format',                  'Instant schema gate',         'Enforces data types, units, date windows, and required metadata before ingestion.',                     'A non-numeric value entered in a student count field',                  true, 'blocking', 99.00),
    (2, 'Plausibility',            'Domain bounds check',         'Flags impossible ranges, negative expenditures, or ratio anomalies.',                                   'Faculty profile lists teaching experience of 120 years',                true, 'blocking', 96.00),
    (3, 'Cross-System Agreement',  'Multi-source reconciliation', 'Reconciles HRMS, SIS/ERP, finance, and departmental spreadsheets.',                                    'ERP shows 4,820 students while a department file shows 4,930',          true, 'blocking', 91.00),
    (4, 'Historical Consistency',  'Year-over-year delta',        'Compares current elements against prior reporting cycles to catch drift.',                            'Enrolment jumps from 4,650 to 7,900 in a single academic year',         true, 'advisory', 94.00),
    (5, 'Evidence Sufficiency',    'Document verification',       'Verifies that supporting appointment letters, ledgers, or PDFs substantiate the element.',            'Reported placement rate does not match attached placement records',     true, 'advisory', 87.00)
ON CONFLICT (level) DO NOTHING;

-- 6.5 Singleton control_state_extensions
INSERT INTO public.control_state_extensions (
    id, connectors, domain_owners, kpis_override, framework_overrides
) VALUES (
    1,
    '[
        {"id":"conn-sis-erp","name":"Student Information System","channel":"Channel 1 · Direct DB","sourceSystem":"SIS / ERP","status":"connected","autoSync":true,"lastSyncedAt":"2026-04-08T09:10:00Z","recordsSynced":14820},
        {"id":"conn-hrms","name":"Human Resources & Cadre","channel":"Channel 2 · REST API","sourceSystem":"HRMS + Appointment PDFs","status":"connected","autoSync":true,"lastSyncedAt":"2026-04-08T09:05:00Z","recordsSynced":1284},
        {"id":"conn-lms","name":"Learning & Examination","channel":"Channel 2 · REST API","sourceSystem":"LMS & Exam Controller","status":"connected","autoSync":true,"lastSyncedAt":"2026-04-08T08:50:00Z","recordsSynced":38410},
        {"id":"conn-finance","name":"Audited Finance Ledgers","channel":"Channel 3 · Structured CSV","sourceSystem":"Finance ERP","status":"connected","autoSync":false,"lastSyncedAt":"2026-04-07T17:30:00Z","recordsSynced":960},
        {"id":"conn-research","name":"Bibliographic & Grants","channel":"Channel 7 · External Feed","sourceSystem":"Scopus / WoS / Grants","status":"connected","autoSync":true,"lastSyncedAt":"2026-04-08T08:45:00Z","recordsSynced":3420},
        {"id":"conn-sensors","name":"Campus Energy & Water","channel":"Channel 6 · IoT Telemetry","sourceSystem":"Smart Meters & BMS","status":"attention","autoSync":false,"lastSyncedAt":"2026-04-06T14:20:00Z","recordsSynced":612},
        {"id":"conn-ocr-vault","name":"Evidence Document Vault","channel":"Channel 4 · LayoutLM OCR","sourceSystem":"Signed PDFs & MoUs","status":"connected","autoSync":true,"lastSyncedAt":"2026-04-08T09:15:00Z","recordsSynced":203}
    ]'::jsonb,
    '[
        {"id":"owner-1","domain":"Student Records","owner":"Registrar Office","channel":"SIS / ERP","verified":true},
        {"id":"owner-2","domain":"Faculty Records","owner":"Human Resources","channel":"HRMS + Appointment PDFs","verified":true},
        {"id":"owner-3","domain":"Research & Patents","owner":"Research Cell","channel":"Bibliographic APIs + Grants","verified":true},
        {"id":"owner-4","domain":"Institutional Finance","owner":"Finance Office","channel":"Audited Ledgers","verified":true},
        {"id":"owner-5","domain":"Sustainability & Energy","owner":"Sustainability Cell","channel":"Campus Sensors + Utility Bills","verified":false},
        {"id":"owner-6","domain":"Placements & Progression","owner":"Placement Cell","channel":"Placement Portal + Offer Letters","verified":true},
        {"id":"owner-7","domain":"NAAC / AQAR Submissions","owner":"IQAC Coordinator","channel":"Approval & Lineage Gate","verified":true},
        {"id":"owner-8","domain":"NIRF Submissions","owner":"Ranking Cell","channel":"Rule Engine & Aggregates","verified":true}
    ]'::jsonb,
    '[]'::jsonb,
    '[]'::jsonb
)
ON CONFLICT (id) DO NOTHING;

-- -----------------------------------------------------------------------------
-- 7. Guarded Starter Sample Seed (off; set v_seed_sample_data := true for a demo)
--    Gracefully skips sample submissions if public.users has no active users yet.
-- -----------------------------------------------------------------------------
DO $$
DECLARE
    v_seed_sample_data boolean := false;
    v_seed_user_id     uuid;
    v_now              timestamptz := now();
BEGIN
    IF NOT v_seed_sample_data THEN
        RETURN;
    END IF;

    SELECT u.id
      INTO v_seed_user_id
      FROM public.users u
     WHERE u.active = true
     ORDER BY (u.role = 'admin') DESC, u.created_at ASC
     LIMIT 1;

    IF NOT EXISTS (SELECT 1 FROM public.executive_observations) THEN
        INSERT INTO public.executive_observations (
            severity, title, description, framework_tags, owning_unit, status, created_by
        ) VALUES
            (
                'info',
                'PhD faculty count reconciled across NAAC, NIRF, and ESG',
                'HRMS verified faculty headcount and doctoral qualification records now align across accreditation, ranking, and sustainability disclosures.',
                ARRAY['NAAC', 'NIRF', 'ESG'],
                'Human Resources & IQAC',
                'open',
                v_seed_user_id
            ),
            (
                'warning',
                'ESG utility telemetry pending automated smart-meter ingestion',
                'Monthly energy and water recycling metrics remain on manual spreadsheet intake until BMS telemetry connectors are restored.',
                ARRAY['ESG'],
                'Centre for Sustainability & Operations',
                'open',
                v_seed_user_id
            ),
            (
                'critical',
                'Criterion 3 extramural grant proofs awaiting departmental sign-off',
                'Sanction letters and audited utilization certificates for funded projects require reviewer verification prior to cycle lock.',
                ARRAY['NAAC', 'AQAR'],
                'Office of Research & Criterion 3 Leads',
                'open',
                v_seed_user_id
            );
    END IF;

    IF v_seed_user_id IS NULL THEN
        RAISE NOTICE 'Skipping starter sample submissions: no active user exists in public.users yet.';
        RETURN;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM public.submissions) THEN
        INSERT INTO public.submissions (
            submitted_by, verified_by, framework_code, element_code, metric_label,
            metric_value, unit, reporting_period, evidence_note, review_note, status, verified_at
        ) VALUES
            (v_seed_user_id, v_seed_user_id, 'NAAC', '2.4.2', 'Full-time teachers with PhD', '78.4', '%', 'AY 2025-26', 'Verified against HRMS faculty registry and degree certificates.', 'Confirmed against HRMS roster.', 'verified', v_now - interval '2 days'),
            (v_seed_user_id, v_seed_user_id, 'NAAC', '2.2.2', 'Student-Full-time teacher ratio', '15.2', 'ratio', 'AY 2025-26', 'Computed from SIS active enrolment and regular faculty headcount.', 'Cross-checked with Registrar roll.', 'verified', v_now - interval '2 days'),
            (v_seed_user_id, v_seed_user_id, 'NAAC', '3.1.1', 'Extramural research funding received', '14.8', 'INR Cr', 'AY 2025-26', 'Finance ledger and sanction order bundle uploaded.', 'Audited ledger matched.', 'verified', v_now - interval '1 day'),
            (v_seed_user_id, NULL,           'NAAC', '3.4.3', 'Extension and outreach programmes conducted', '46', 'count', 'AY 2025-26', 'NSS and community outreach event logs submitted.', '', 'submitted', NULL),
            (v_seed_user_id, NULL,           'NAAC', '5.2.1', 'Graduating students placed or progressed', '88.5', '%', 'AY 2025-26', 'Placement cell offer letters pending final audit.', 'Awaiting sample offer letter verification.', 'needs_review', NULL),

            (v_seed_user_id, v_seed_user_id, 'NIRF', 'TLR-FSR', 'Faculty-Student Ratio score input', '15.2', 'ratio', 'AY 2025-26', 'Aligned with NAAC 2.2.2 master roll.', 'Verified.', 'verified', v_now - interval '3 days'),
            (v_seed_user_id, v_seed_user_id, 'NIRF', 'RP-PU',   'Indexed publications (Scopus / WoS)', '1,240', 'papers', 'AY 2025-26', 'Bibliographic API harvest deduplicated by DOI.', 'Verified against WoS export.', 'verified', v_now - interval '1 day'),
            (v_seed_user_id, NULL,           'NIRF', 'GO-GPH',  'Graduating students median salary', '6.4', 'INR LPA', 'AY 2025-26', 'Audited placement compensation summary attached.', '', 'submitted', NULL),

            (v_seed_user_id, v_seed_user_id, 'ESG',  'ENV-01',  'Renewable energy share of campus demand', '42.0', '%', 'AY 2025-26', 'Rooftop solar generation logs verified.', 'Meter log reconciled.', 'verified', v_now - interval '4 days'),
            (v_seed_user_id, NULL,           'ESG',  'ENV-04',  'Treated wastewater recycled on campus', '61.5', '%', 'AY 2025-26', 'Manual STP register awaiting smart-meter calibration.', 'Requires BMS calibration sheet.', 'needs_review', NULL),
            (v_seed_user_id, NULL,           'ESG',  'SOC-02',  'First-generation learner scholarship coverage', '34.0', '%', 'AY 2025-26', 'Draft extraction from scholarship ledger.', '', 'draft', NULL),

            (v_seed_user_id, v_seed_user_id, 'AQAR', 'AQ-1.1',  'Curriculum revision coverage across programmes', '64.0', '%', 'AY 2025-26', 'Academic Council minutes uploaded.', 'Verified.', 'verified', v_now - interval '2 days'),
            (v_seed_user_id, NULL,           'AQAR', 'AQ-6.5',  'IQAC quality audit cycles completed', '4', 'cycles', 'AY 2025-26', 'Internal academic audit reports compiled.', '', 'submitted', NULL),

            (v_seed_user_id, v_seed_user_id, 'IQAC', 'IQ-01',   'Departmental quality leads onboarded', '100', '%', 'AY 2025-26', 'All academic departments assigned verified owners.', 'Verified.', 'verified', v_now - interval '1 day'),
            (v_seed_user_id, NULL,           'IQAC', 'IQ-02',   'Student feedback synthesis completion', '79.0', '%', 'AY 2025-26', 'Pending evening programme response aggregation.', '', 'draft', NULL),

            (v_seed_user_id, v_seed_user_id, 'GOVERNANCE', 'GOV-01', 'DPDP 2023 data minimisation audit sign-off', '100', '%', 'AY 2025-26', 'Annual compliance review signed by Registrar.', 'Verified.', 'verified', v_now - interval '5 days'),
            (v_seed_user_id, NULL,           'GOVERNANCE', 'GOV-03', 'Statutory committee meeting minutes archived', '8', 'meetings', 'AY 2025-26', 'Board of Management and Finance Committee minutes.', '', 'submitted', NULL);
    END IF;
END $$;
