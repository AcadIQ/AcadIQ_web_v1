-- =============================================================================
-- AcadIQ Module 01 — Overview, Submissions, Control State & 4-Eyes Contract Tests
-- Fails fast with RAISE EXCEPTION on any assertion violation.
-- Run AFTER 01_stub_auth.sql -> 0001_module1_supabase.sql (x2) -> 02_rls_and_contracts.sql
-- -> 0002_module1_overview.sql (x2).
-- =============================================================================

\set ON_ERROR_STOP on

-- -----------------------------------------------------------------------------
-- 1. Schema Shape, Security-Invoker Views & Seed Integrity
-- -----------------------------------------------------------------------------
DO $$
DECLARE
    v_tbl_cnt   bigint;
    v_enum_cnt  bigint;
    v_view_cnt  bigint;
    v_inv_cnt   bigint;
    v_cnt       bigint;
    v_inst_name text;
BEGIN
    -- 3 auth core tables + 7 Module 01 tables = 10 tables in public
    SELECT count(*) INTO v_tbl_cnt
      FROM pg_tables
     WHERE schemaname = 'public'
       AND tablename IN (
           'users', 'login_events', 'audit_log',
           'institution_settings', 'frameworks', 'submissions',
           'executive_observations', 'platform_modules',
           'validation_gates', 'control_state_extensions'
       );
    IF v_tbl_cnt <> 10 THEN
        RAISE EXCEPTION 'Expected all 10 canonical public tables, found %', v_tbl_cnt;
    END IF;

    -- 2 auth enums + 4 Module 01 enums = 6 enums in public
    SELECT count(*) INTO v_enum_cnt
      FROM pg_type t
      JOIN pg_namespace n ON n.oid = t.typnamespace
     WHERE n.nspname = 'public'
       AND t.typtype = 'e'
       AND t.typname IN (
           'app_role', 'login_result',
           'submission_status', 'observation_severity',
           'observation_status', 'framework_status'
       );
    IF v_enum_cnt <> 6 THEN
        RAISE EXCEPTION 'Expected all 6 canonical public enums, found %', v_enum_cnt;
    END IF;

    -- 3 Module 01 views with security_invoker = true
    SELECT count(*) INTO v_view_cnt
      FROM pg_views
     WHERE schemaname = 'public'
       AND viewname IN ('v_framework_readiness', 'v_data_confidence_mix', 'v_overview_kpis');
    IF v_view_cnt <> 3 THEN
        RAISE EXCEPTION 'Expected all 3 Module 01 views, found %', v_view_cnt;
    END IF;

    SELECT count(*) INTO v_inv_cnt
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public'
       AND c.relkind = 'v'
       AND c.relname IN ('v_framework_readiness', 'v_data_confidence_mix', 'v_overview_kpis')
       AND 'security_invoker=true' = ANY(c.reloptions);
    IF v_inv_cnt <> 3 THEN
        RAISE EXCEPTION 'Expected security_invoker=true on all 3 Module 01 views, got %', v_inv_cnt;
    END IF;

    -- Seeded reference data integrity + no duplication from idempotent Run 2
    SELECT institution_name INTO v_inst_name FROM public.institution_settings WHERE id = 1;
    IF v_inst_name IS DISTINCT FROM 'AcadIQ University' THEN
        RAISE EXCEPTION 'Expected institution_settings.institution_name = AcadIQ University, got %', v_inst_name;
    END IF;

    SELECT count(*) INTO v_cnt FROM public.frameworks;
    IF v_cnt <> 6 THEN RAISE EXCEPTION 'Expected 6 seeded frameworks, got %', v_cnt; END IF;

    SELECT count(*) INTO v_cnt FROM public.platform_modules;
    IF v_cnt <> 15 THEN RAISE EXCEPTION 'Expected 15 seeded platform_modules, got %', v_cnt; END IF;

    SELECT count(*) INTO v_cnt FROM public.validation_gates;
    IF v_cnt <> 5 THEN RAISE EXCEPTION 'Expected 5 seeded validation_gates, got %', v_cnt; END IF;

    SELECT count(*) INTO v_cnt FROM public.control_state_extensions;
    IF v_cnt <> 1 THEN RAISE EXCEPTION 'Expected 1 seeded control_state_extensions row, got %', v_cnt; END IF;

    -- Starter sample block ran once (Run 1) and skipped cleanly on Run 2 (v_seed_sample_data := false)
    SELECT count(*) INTO v_cnt FROM public.executive_observations;
    IF v_cnt <> 3 THEN RAISE EXCEPTION 'Expected 3 seeded executive_observations, got %', v_cnt; END IF;

    SELECT count(*) INTO v_cnt FROM public.submissions;
    IF v_cnt <> 17 THEN RAISE EXCEPTION 'Expected 17 seeded starter submissions, got %', v_cnt; END IF;
END $$;

-- -----------------------------------------------------------------------------
-- 2. Empirical View Calculations: Zero-Row Edge Case (Rolled Back Cleanly)
-- -----------------------------------------------------------------------------
DO $$
DECLARE
    v_viewer_a uuid := '11111111-1111-1111-1111-111111111105';
    v_cnt      bigint;
    v_bad      bigint;
    v_mix_ids  text[];
    v_kpi      record;
BEGIN
    BEGIN
        DELETE FROM public.submissions;
        DELETE FROM public.executive_observations;

        SET LOCAL ROLE ssdf_app;
        PERFORM set_config('app.user_id', v_viewer_a::text, true);

        -- v_framework_readiness on 0 submissions
        SELECT count(*),
               count(*) FILTER (WHERE score_pct <> 0.0 OR status <> 'at_risk' OR verified_count <> 0 OR open_gaps_count <> target_elements)
          INTO v_cnt, v_bad
          FROM public.v_framework_readiness;
        IF v_cnt <> 6 OR v_bad <> 0 THEN
            RAISE EXCEPTION 'Zero-row v_framework_readiness mismatch: cnt=%, bad=%', v_cnt, v_bad;
        END IF;

        -- v_data_confidence_mix MUST return 4 ordered segments with 0.0% and 0 count
        SELECT array_agg(id ORDER BY sort_order),
               count(*) FILTER (WHERE percentage <> 0.0 OR element_count <> 0)
          INTO v_mix_ids, v_bad
          FROM public.v_data_confidence_mix;
        IF v_mix_ids IS DISTINCT FROM ARRAY['verified', 'submitted', 'needs_review', 'draft'] OR v_bad <> 0 THEN
            RAISE EXCEPTION 'Zero-row v_data_confidence_mix mismatch: ids=%, bad=%', v_mix_ids, v_bad;
        END IF;

        -- v_overview_kpis on 0 submissions & 0 observations
        SELECT * INTO v_kpi FROM public.v_overview_kpis;
        IF v_kpi.overall_readiness_pct <> 0.0
           OR v_kpi.verified_submissions <> 0
           OR v_kpi.total_submissions <> 0
           OR v_kpi.pending_review_count <> 0
           OR v_kpi.open_observations_count <> 0
           OR v_kpi.critical_observations_count <> 0
           OR v_kpi.active_frameworks_count <> 6
        THEN
            RAISE EXCEPTION 'Zero-row v_overview_kpis mismatch: %', v_kpi;
        END IF;

        RESET ROLE;
        RAISE EXCEPTION 'rollback_zero_row_probe' USING ERRCODE = 'P0999';
    EXCEPTION
        WHEN SQLSTATE 'P0999' THEN
            RESET ROLE;
    END;
END $$;

-- -----------------------------------------------------------------------------
-- 3. Empirical View Calculations: Known Deterministic Rows (Rolled Back Cleanly)
-- -----------------------------------------------------------------------------
DO $$
DECLARE
    v_admin_a uuid := '11111111-1111-1111-1111-111111111101';
    v_owner_a uuid := '11111111-1111-1111-1111-111111111103';
    v_naac    record;
    v_nirf    record;
    v_esg     record;
    v_kpi     record;
    v_mix_sum numeric;
    v_pct_ver numeric;
    v_pct_sub numeric;
    v_pct_rev numeric;
    v_pct_drf numeric;
    v_cnt_rej bigint;
BEGIN
    BEGIN
        DELETE FROM public.submissions;
        DELETE FROM public.executive_observations;

        -- NAAC (target=12, weight=25): 10 distinct verified elements (+1 duplicate element_code)
        -- -> score = ROUND(10/12 * 100, 1) = 83.3, status = 'on_track', open_gaps = 2
        INSERT INTO public.submissions (submitted_by, verified_by, framework_code, element_code, metric_label, metric_value, reporting_period, status, verified_at)
        SELECT v_owner_a, v_admin_a, 'NAAC', 'E-' || g, 'Metric ' || g, g::text, 'AY 2025-26', 'verified', now()
          FROM generate_series(1, 10) AS g;
        INSERT INTO public.submissions (submitted_by, verified_by, framework_code, element_code, metric_label, metric_value, reporting_period, status, verified_at)
        VALUES (v_owner_a, v_admin_a, 'NAAC', 'E-1', 'Metric 1 dup', '1b', 'AY 2025-26', 'verified', now());

        -- NIRF (target=10, weight=20): 6 distinct verified elements
        -- -> score = 60.0, status = 'watch', open_gaps = 4
        INSERT INTO public.submissions (submitted_by, verified_by, framework_code, element_code, metric_label, metric_value, reporting_period, status, verified_at)
        SELECT v_owner_a, v_admin_a, 'NIRF', 'N-' || g, 'NIRF ' || g, g::text, 'AY 2025-26', 'verified', now()
          FROM generate_series(1, 6) AS g;

        -- ESG (target=10, weight=15): 1 verified (10.0%, 'at_risk'), 1 submitted, 1 needs_review, 1 draft, 1 rejected
        INSERT INTO public.submissions (submitted_by, verified_by, framework_code, element_code, metric_label, metric_value, reporting_period, status, verified_at)
        VALUES (v_owner_a, v_admin_a, 'ESG', 'G-1', 'Solar', '40', 'AY 2025-26', 'verified', now());
        INSERT INTO public.submissions (submitted_by, framework_code, element_code, metric_label, metric_value, reporting_period, status)
        VALUES
            (v_owner_a, 'ESG', 'G-2', 'Water', '50', 'AY 2025-26', 'submitted'),
            (v_owner_a, 'ESG', 'G-3', 'Waste', '60', 'AY 2025-26', 'needs_review'),
            (v_owner_a, 'ESG', 'G-4', 'Scope3', '70', 'AY 2025-26', 'draft'),
            (v_owner_a, 'ESG', 'G-5', 'Rejected', '0', 'AY 2025-26', 'rejected');
        -- Total non-rejected submissions = 11 (NAAC) + 6 (NIRF) + 4 (ESG) = 21 (Wait: let's check exact counts:
        -- verified = 11 + 6 + 1 = 18; submitted = 1; needs_review = 1; draft = 1; rejected = 1; total_submissions = 22)
        -- Actually let's add 1 more submitted on NIRF and 1 more draft on AQAR? No, 18/21 = 85.7%, 1/21 = 4.8%, 1/21 = 4.8%, 1/21 = 4.8%.
        -- Even cleaner: add 2 submitted + 1 needs_review + 1 draft? No, let's check 18/20! If we have 17 verified + 1 submitted + 1 needs_review + 1 draft = 20 non-rejected,
        -- then percentages are exact multiples of 5% (85.0, 5.0, 5.0, 5.0 = 100.0). Let's verify exact math as-is:
        -- 18/21 = 85.7, 1/21 = 4.8, 1/21 = 4.8, 1/21 = 4.8.

        -- Observations: 1 open critical, 1 open warning, 1 resolved critical
        INSERT INTO public.executive_observations (severity, title, status, created_by)
        VALUES
            ('critical', 'Critical open issue', 'open', v_admin_a),
            ('warning',  'Warning open issue',  'open', v_admin_a),
            ('critical', 'Resolved critical',   'resolved', v_admin_a);

        SET LOCAL ROLE ssdf_app;
        PERFORM set_config('app.user_id', v_owner_a::text, true);

        SELECT * INTO v_naac FROM public.v_framework_readiness WHERE code = 'NAAC';
        IF v_naac.verified_count <> 11 OR v_naac.verified_elements_count <> 10 OR v_naac.open_gaps_count <> 2
           OR v_naac.score_pct <> 83.3 OR v_naac.status <> 'on_track'::public.framework_status THEN
            RAISE EXCEPTION 'NAAC readiness mismatch: %', v_naac;
        END IF;

        SELECT * INTO v_nirf FROM public.v_framework_readiness WHERE code = 'NIRF';
        IF v_nirf.verified_count <> 6 OR v_nirf.open_gaps_count <> 4
           OR v_nirf.score_pct <> 60.0 OR v_nirf.status <> 'watch'::public.framework_status THEN
            RAISE EXCEPTION 'NIRF readiness mismatch: %', v_nirf;
        END IF;

        SELECT * INTO v_esg FROM public.v_framework_readiness WHERE code = 'ESG';
        IF v_esg.verified_count <> 1 OR v_esg.submitted_count <> 1 OR v_esg.needs_review_count <> 1
           OR v_esg.rejected_count <> 1 OR v_esg.total_count <> 5
           OR v_esg.score_pct <> 10.0 OR v_esg.status <> 'at_risk'::public.framework_status THEN
            RAISE EXCEPTION 'ESG readiness mismatch: %', v_esg;
        END IF;

        SELECT percentage INTO v_pct_ver FROM public.v_data_confidence_mix WHERE id = 'verified';
        SELECT percentage INTO v_pct_sub FROM public.v_data_confidence_mix WHERE id = 'submitted';
        SELECT percentage INTO v_pct_rev FROM public.v_data_confidence_mix WHERE id = 'needs_review';
        SELECT percentage INTO v_pct_drf FROM public.v_data_confidence_mix WHERE id = 'draft';
        SELECT COUNT(*) INTO v_cnt_rej FROM public.v_data_confidence_mix WHERE id = 'rejected';

        IF v_cnt_rej <> 0 THEN
            RAISE EXCEPTION 'v_data_confidence_mix must have 4 canonical buckets excluding rejected';
        END IF;
        IF v_pct_ver <> 85.7 OR v_pct_sub <> 4.8 OR v_pct_rev <> 4.8 OR v_pct_drf <> 4.8 THEN
            RAISE EXCEPTION 'v_data_confidence_mix percentages mismatch: %, %, %, %', v_pct_ver, v_pct_sub, v_pct_rev, v_pct_drf;
        END IF;
        v_mix_sum := v_pct_ver + v_pct_sub + v_pct_rev + v_pct_drf;
        IF v_mix_sum < 99.5 OR v_mix_sum > 100.5 THEN
            RAISE EXCEPTION 'v_data_confidence_mix sum out of bounds: %', v_mix_sum;
        END IF;

        -- Weighted overall readiness: (83.3*25 + 60.0*20 + 10.0*15 + 0*15 + 0*15 + 0*10) / 100 = 3432.5 / 100 = 34.3
        SELECT * INTO v_kpi FROM public.v_overview_kpis;
        IF v_kpi.overall_readiness_pct <> 34.3
           OR v_kpi.verified_submissions <> 18
           OR v_kpi.total_submissions <> 22
           OR v_kpi.pending_review_count <> 2
           OR v_kpi.open_observations_count <> 2
           OR v_kpi.critical_observations_count <> 1
           OR v_kpi.active_frameworks_count <> 6 THEN
            RAISE EXCEPTION 'v_overview_kpis empirical mismatch: %', v_kpi;
        END IF;

        RESET ROLE;
        RAISE EXCEPTION 'rollback_empirical_probe' USING ERRCODE = 'P0999';
    EXCEPTION
        WHEN SQLSTATE 'P0999' THEN
            RESET ROLE;
    END;
END $$;

-- -----------------------------------------------------------------------------
-- 4. 4-Eyes Trigger (app.guard_submission_self_verification) & RLS Role Matrix
-- -----------------------------------------------------------------------------
DO $$
DECLARE
    v_admin_a    uuid := '11111111-1111-1111-1111-111111111101';
    v_owner_a    uuid := '11111111-1111-1111-1111-111111111103';
    v_reviewer_a uuid := '11111111-1111-1111-1111-111111111104';
    v_viewer_a   uuid := '11111111-1111-1111-1111-111111111105';
    v_inactive_a uuid := '11111111-1111-1111-1111-111111111106';
    v_sub_owner  uuid;
    v_sub_rev    uuid;
    v_sub_admin  uuid;
    v_obs_id     uuid;
    v_cnt        bigint;
    v_caught     boolean;
    v_old_upd    timestamptz;
    v_new_upd    timestamptz;
BEGIN
    -- Create a reviewer-submitted row as table owner so reviewer self-verification can be tested
    INSERT INTO public.submissions (
        submitted_by, framework_code, element_code, metric_label, metric_value, reporting_period, status
    ) VALUES (
        v_reviewer_a, 'NAAC', 'T-REV-1', 'Reviewer Own Metric', '42', 'AY 2025-26', 'submitted'
    )
    RETURNING id INTO v_sub_rev;

    -- 4.1 anon and authenticated have ZERO grants on Module 01 tables & views
    SET LOCAL ROLE anon;
    FOREACH v_cnt IN ARRAY ARRAY[1] LOOP
        v_caught := false;
        BEGIN PERFORM count(*) FROM public.institution_settings; EXCEPTION WHEN SQLSTATE '42501' THEN v_caught := true; END;
        IF NOT v_caught THEN RAISE EXCEPTION 'anon must not select institution_settings'; END IF;

        v_caught := false;
        BEGIN PERFORM count(*) FROM public.submissions; EXCEPTION WHEN SQLSTATE '42501' THEN v_caught := true; END;
        IF NOT v_caught THEN RAISE EXCEPTION 'anon must not select submissions'; END IF;

        v_caught := false;
        BEGIN PERFORM count(*) FROM public.v_overview_kpis; EXCEPTION WHEN SQLSTATE '42501' THEN v_caught := true; END;
        IF NOT v_caught THEN RAISE EXCEPTION 'anon must not select v_overview_kpis'; END IF;
    END LOOP;
    RESET ROLE;

    SET LOCAL ROLE authenticated;
    v_caught := false;
    BEGIN PERFORM count(*) FROM public.submissions; EXCEPTION WHEN SQLSTATE '42501' THEN v_caught := true; END;
    IF NOT v_caught THEN RAISE EXCEPTION 'authenticated must not select submissions'; END IF;

    v_caught := false;
    BEGIN PERFORM count(*) FROM public.v_framework_readiness; EXCEPTION WHEN SQLSTATE '42501' THEN v_caught := true; END;
    IF NOT v_caught THEN RAISE EXCEPTION 'authenticated must not select v_framework_readiness'; END IF;
    RESET ROLE;

    -- 4.2 ssdf_app with unset app.user_id or inactive user sees 0 rows and cannot insert
    SET LOCAL ROLE ssdf_app;
    PERFORM set_config('app.user_id', '', true);
    SELECT count(*) INTO v_cnt FROM public.institution_settings;
    IF v_cnt <> 0 THEN RAISE EXCEPTION 'Unset app.user_id should see 0 rows in institution_settings, got %', v_cnt; END IF;

    v_caught := false;
    BEGIN
        INSERT INTO public.submissions (submitted_by, framework_code, element_code, metric_label, metric_value, reporting_period)
        VALUES (v_owner_a, 'NAAC', 'T-NOAUTH', 'No Auth', '1', 'AY 2025-26');
    EXCEPTION WHEN SQLSTATE '42501' THEN v_caught := true; END;
    IF NOT v_caught THEN RAISE EXCEPTION 'Expected 42501 inserting submission with unset app.user_id'; END IF;

    PERFORM set_config('app.user_id', v_inactive_a::text, true);
    SELECT count(*) INTO v_cnt FROM public.frameworks;
    IF v_cnt <> 0 THEN RAISE EXCEPTION 'Inactive user should see 0 rows in frameworks, got %', v_cnt; END IF;

    -- 4.3 viewer cannot insert submission or mutate control state / settings / observations
    PERFORM set_config('app.user_id', v_viewer_a::text, true);
    SELECT count(*) INTO v_cnt FROM public.v_overview_kpis;
    IF v_cnt <> 1 THEN RAISE EXCEPTION 'Active viewer should read v_overview_kpis'; END IF;

    v_caught := false;
    BEGIN
        INSERT INTO public.submissions (submitted_by, framework_code, element_code, metric_label, metric_value, reporting_period)
        VALUES (v_viewer_a, 'NAAC', 'T-VIEWER', 'Viewer Sub', '1', 'AY 2025-26');
    EXCEPTION WHEN SQLSTATE '42501' THEN v_caught := true; END;
    IF NOT v_caught THEN RAISE EXCEPTION 'Expected 42501 when viewer inserts submission'; END IF;

    v_caught := false;
    BEGIN
        UPDATE public.institution_settings SET institution_name = 'Tampered' WHERE id = 1;
    EXCEPTION WHEN SQLSTATE '42501' THEN v_caught := true; END;
    IF NOT v_caught THEN RAISE EXCEPTION 'Expected 42501 when viewer updates institution_settings'; END IF;

    v_caught := false;
    BEGIN
        INSERT INTO public.executive_observations (severity, title) VALUES ('info', 'Viewer obs');
    EXCEPTION WHEN SQLSTATE '42501' THEN v_caught := true; END;
    IF NOT v_caught THEN RAISE EXCEPTION 'Expected 42501 when viewer inserts executive_observations'; END IF;

    -- 4.4 owner can insert own submission, CANNOT insert for another submitted_by, CANNOT verify
    PERFORM set_config('app.user_id', v_owner_a::text, true);
    INSERT INTO public.submissions (submitted_by, framework_code, element_code, metric_label, metric_value, reporting_period)
    VALUES (v_owner_a, 'NAAC', 'T-OWN-1', 'Owner Metric', '95', 'AY 2025-26')
    RETURNING id INTO v_sub_owner;

    v_caught := false;
    BEGIN
        INSERT INTO public.submissions (submitted_by, framework_code, element_code, metric_label, metric_value, reporting_period)
        VALUES (v_viewer_a, 'NAAC', 'T-SPOOF', 'Spoofed Owner', '99', 'AY 2025-26');
    EXCEPTION WHEN SQLSTATE '42501' THEN v_caught := true; END;
    IF NOT v_caught THEN RAISE EXCEPTION 'Expected 42501 when owner inserts submission with different submitted_by'; END IF;

    v_caught := false;
    BEGIN
        UPDATE public.submissions SET status = 'verified', verified_by = v_owner_a WHERE id = v_sub_owner;
    EXCEPTION WHEN SQLSTATE '42501' THEN v_caught := true; END;
    IF NOT v_caught THEN RAISE EXCEPTION 'Expected 42501 when owner attempts to verify submission'; END IF;

    -- 4.5 reviewer CANNOT self-verify own submission (P0403), CAN verify owner's submission
    PERFORM set_config('app.user_id', v_reviewer_a::text, true);

    v_caught := false;
    BEGIN
        UPDATE public.submissions
           SET status = 'verified', verified_by = v_reviewer_a, verified_at = now()
         WHERE id = v_sub_rev;
    EXCEPTION WHEN SQLSTATE 'P0403' THEN v_caught := true; END;
    IF NOT v_caught THEN RAISE EXCEPTION 'Expected P0403 when reviewer attempts to self-verify own submission'; END IF;

    v_caught := false;
    BEGIN
        UPDATE public.submissions
           SET status = 'verified', verified_by = NULL, verified_at = now()
         WHERE id = v_sub_rev;
    EXCEPTION WHEN SQLSTATE 'P0403' THEN v_caught := true; END;
    IF NOT v_caught THEN RAISE EXCEPTION 'Expected P0403 when reviewer attempts to self-verify with NULL verified_by'; END IF;

    UPDATE public.submissions
       SET status = 'verified', verified_by = v_reviewer_a, verified_at = now(), review_note = 'Verified by reviewer'
     WHERE id = v_sub_owner;

    -- viewer cannot verify either (42501 from trigger)
    PERFORM set_config('app.user_id', v_viewer_a::text, true);
    v_caught := false;
    BEGIN
        UPDATE public.submissions SET status = 'verified', verified_by = v_viewer_a WHERE id = v_sub_rev;
    EXCEPTION WHEN SQLSTATE '42501' THEN v_caught := true; END;
    IF NOT v_caught THEN RAISE EXCEPTION 'Expected 42501 when viewer attempts to verify submission'; END IF;

    -- 4.6 admin CAN verify any submission (including own) and manage control state & observations
    PERFORM set_config('app.user_id', v_admin_a::text, true);
    INSERT INTO public.submissions (submitted_by, framework_code, element_code, metric_label, metric_value, reporting_period)
    VALUES (v_admin_a, 'NIRF', 'T-ADM-1', 'Admin Metric', '12', 'AY 2025-26')
    RETURNING id INTO v_sub_admin;

    UPDATE public.submissions
       SET status = 'verified', verified_by = v_admin_a, verified_at = now()
     WHERE id = v_sub_admin;

    UPDATE public.submissions
       SET status = 'verified', verified_by = v_admin_a, verified_at = now()
     WHERE id = v_sub_rev;

    -- updated_at trigger check on institution_settings
    SELECT updated_at INTO v_old_upd FROM public.institution_settings WHERE id = 1;
    PERFORM pg_sleep(0.01);
    UPDATE public.institution_settings
       SET reporting_cycle = 'AY 2025-26', updated_by = v_admin_a
     WHERE id = 1
     RETURNING updated_at INTO v_new_upd;
    IF v_new_upd <= v_old_upd THEN
        RAISE EXCEPTION 'Expected updated_at to advance on institution_settings UPDATE';
    END IF;

    -- Admin CRUD on executive_observations
    INSERT INTO public.executive_observations (severity, title, description, framework_tags, owning_unit, created_by)
    VALUES ('info', 'Contract test observation', 'Created by admin', ARRAY['NAAC'], 'IQAC', v_admin_a)
    RETURNING id INTO v_obs_id;

    UPDATE public.executive_observations
       SET status = 'resolved', resolved_by = v_admin_a, resolved_at = now()
     WHERE id = v_obs_id;

    DELETE FROM public.executive_observations WHERE id = v_obs_id;

    RESET ROLE;
END $$;
