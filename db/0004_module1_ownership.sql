-- =============================================================================
-- AcadIQ Module 1 - Ownership: who may edit which data item, and until when
-- Run AFTER db/0002_module1_overview.sql and db/0003_module1_access.sql.
-- Spec: docs/module1-identity/CONTRACT.md section 2
--
-- Safe to paste into the Supabase SQL Editor and safe to run again. One
-- transaction: it applies completely or not at all. Deletes no data.
--
-- Errors for the API: SQLSTATE P0400/P0403/P0404/P0409, the API code in DETAIL,
-- a user-safe text in MESSAGE.
-- Lock order everywhere: users, then ownership_items, then submissions.
-- =============================================================================

BEGIN;

SET LOCAL lock_timeout = '10s';

DO $$
BEGIN
    IF to_regclass('public.submissions') IS NULL OR to_regprocedure('app.current_user_role()') IS NULL THEN
        RAISE EXCEPTION 'Run db/0002_module1_overview.sql first';
    END IF;
    IF to_regprocedure('app.get_access_state(uuid)') IS NULL THEN
        RAISE EXCEPTION 'Run db/0003_module1_access.sql first';
    END IF;
END $$;

-- -----------------------------------------------------------------------------
-- 1. Extension, enum and tables
-- -----------------------------------------------------------------------------
CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA extensions;

DO $$
BEGIN
    IF to_regtype('public.ownership_kind') IS NULL THEN
        CREATE TYPE public.ownership_kind AS ENUM ('owner', 'deputy');
    END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.ownership_items (
    id             uuid        NOT NULL DEFAULT gen_random_uuid(),
    framework_code text        NOT NULL,
    element_code   text        NOT NULL,
    title          text        NOT NULL,
    unit           text        NOT NULL DEFAULT '',
    active         boolean     NOT NULL DEFAULT true,
    created_at     timestamptz NOT NULL DEFAULT now(),
    updated_at     timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT ownership_items_pkey                     PRIMARY KEY (id),
    CONSTRAINT ownership_items_framework_code_fk        FOREIGN KEY (framework_code) REFERENCES public.frameworks(code) ON DELETE RESTRICT,
    CONSTRAINT ownership_items_framework_element_uniq   UNIQUE (framework_code, element_code),
    CONSTRAINT ownership_items_element_code_nonempty_chk CHECK (length(btrim(element_code)) > 0),
    CONSTRAINT ownership_items_title_nonempty_chk       CHECK (length(btrim(title)) > 0)
);
COMMENT ON TABLE public.ownership_items IS 'Data items that can have an owner and a deputy. Values live in submissions.';

CREATE TABLE IF NOT EXISTS public.item_owners (
    id         uuid                  NOT NULL DEFAULT gen_random_uuid(),
    item_id    uuid                  NOT NULL,
    user_id    uuid                  NOT NULL,
    kind       public.ownership_kind NOT NULL,
    starts_on  date                  NOT NULL,
    ends_on    date                  NULL,
    revoked_at timestamptz           NULL,
    created_by uuid                  NULL,
    created_at timestamptz           NOT NULL DEFAULT now(),
    CONSTRAINT item_owners_pkey       PRIMARY KEY (id),
    CONSTRAINT item_owners_item_id_fk FOREIGN KEY (item_id) REFERENCES public.ownership_items(id) ON DELETE RESTRICT,
    CONSTRAINT item_owners_user_id_fk FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE RESTRICT,
    CONSTRAINT item_owners_dates_chk  CHECK (ends_on >= starts_on),
    CONSTRAINT item_owners_no_overlap EXCLUDE USING gist (
        item_id WITH =,
        kind WITH =,
        daterange(starts_on, ends_on, '[]') WITH &&
    ) WHERE (revoked_at IS NULL)
);
CREATE INDEX IF NOT EXISTS item_owners_user_live_idx
    ON public.item_owners (user_id)
    WHERE revoked_at IS NULL;
COMMENT ON TABLE public.item_owners IS 'Dated assignments. ends_on is inclusive; NULL means open-ended. Written only by app.* functions.';

-- Finds the latest value of an item in one reporting cycle.
CREATE INDEX IF NOT EXISTS submissions_item_cycle_idx
    ON public.submissions (framework_code, element_code, reporting_period, created_at DESC, id DESC);

DROP TRIGGER IF EXISTS trg_ownership_items_set_updated_at ON public.ownership_items;
CREATE TRIGGER trg_ownership_items_set_updated_at
    BEFORE UPDATE ON public.ownership_items
    FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

-- -----------------------------------------------------------------------------
-- 2. Dates and edit rights
-- -----------------------------------------------------------------------------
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
           AND (
               u.role = 'admin'
               OR (u.role = 'owner' AND EXISTS (
                   SELECT 1
                     FROM public.ownership_items i
                     JOIN public.item_owners io ON io.item_id = i.id
                    WHERE i.framework_code = p_framework
                      AND i.element_code = p_element
                      AND i.active
                      AND io.user_id = u.id
                      AND io.revoked_at IS NULL
                      AND io.starts_on <= app.today()
                      AND (io.ends_on IS NULL OR io.ends_on >= app.today())
               ))
           )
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
      FROM public.ownership_items i
      JOIN public.item_owners io ON io.item_id = i.id
      JOIN public.users u ON u.id = io.user_id AND u.active AND u.role = 'owner'
     CROSS JOIN LATERAL (
           SELECT least(io.ends_on, (io.revoked_at AT TIME ZONE 'Asia/Kolkata')::date) AS ended_on
     ) e
     WHERE i.framework_code = p_framework
       AND i.element_code = p_element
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

-- -----------------------------------------------------------------------------
-- 3. Privileges and row level security
-- -----------------------------------------------------------------------------
REVOKE ALL ON TABLE public.ownership_items, public.item_owners
    FROM PUBLIC, anon, authenticated, ssdf_app;
GRANT SELECT, INSERT, UPDATE ON TABLE public.ownership_items TO ssdf_app;
GRANT SELECT ON TABLE public.item_owners TO ssdf_app;

ALTER TABLE public.ownership_items ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS ownership_items_ssdf_select ON public.ownership_items;
CREATE POLICY ownership_items_ssdf_select ON public.ownership_items
    FOR SELECT TO ssdf_app
    USING ((SELECT app.current_is_active_user()));
DROP POLICY IF EXISTS ownership_items_ssdf_insert ON public.ownership_items;
CREATE POLICY ownership_items_ssdf_insert ON public.ownership_items
    FOR INSERT TO ssdf_app
    WITH CHECK ((SELECT app.current_is_admin()));
DROP POLICY IF EXISTS ownership_items_ssdf_update ON public.ownership_items;
CREATE POLICY ownership_items_ssdf_update ON public.ownership_items
    FOR UPDATE TO ssdf_app
    USING ((SELECT app.current_is_admin()))
    WITH CHECK ((SELECT app.current_is_admin()));

ALTER TABLE public.item_owners ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS item_owners_ssdf_select ON public.item_owners;
CREATE POLICY item_owners_ssdf_select ON public.item_owners
    FOR SELECT TO ssdf_app
    USING ((SELECT app.current_is_active_user()));

-- RESTRICTIVE: it is ANDed with the policies of 0002, so running 0002 again cannot
-- weaken it. The status part stops a non-admin from inserting a value that is
-- already verified (the four-eyes trigger of 0002 only looks at updates).
DROP POLICY IF EXISTS submissions_ssdf_insert_item_guard ON public.submissions;
CREATE POLICY submissions_ssdf_insert_item_guard ON public.submissions
    AS RESTRICTIVE
    FOR INSERT TO ssdf_app
    WITH CHECK (
        app.can_edit_item(framework_code, element_code)
        AND (
            (status IN ('draft', 'submitted') AND verified_by IS NULL)
            OR (SELECT app.current_is_admin())
        )
    );

-- -----------------------------------------------------------------------------
-- 4. Item definitions (no values, no people)
-- -----------------------------------------------------------------------------
INSERT INTO public.ownership_items (framework_code, element_code, title, unit)
SELECT d.framework_code, d.element_code, d.title, d.unit
  FROM (VALUES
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
        ('GOVERNANCE', 'GOV-03',  'Statutory committee meeting minutes archived',    'meetings')
       ) AS d (framework_code, element_code, title, unit)
  JOIN public.frameworks f ON f.code = d.framework_code
ON CONFLICT (framework_code, element_code) DO NOTHING;

INSERT INTO public.ownership_items (framework_code, element_code, title, unit)
SELECT DISTINCT ON (s.framework_code, s.element_code)
       s.framework_code, s.element_code, s.metric_label, s.unit
  FROM public.submissions s
 ORDER BY s.framework_code, s.element_code, s.created_at DESC, s.id DESC
ON CONFLICT (framework_code, element_code) DO NOTHING;

-- -----------------------------------------------------------------------------
-- 5. Read model: one row per active item
-- -----------------------------------------------------------------------------
CREATE OR REPLACE VIEW public.v_ownership_items
WITH (security_invoker = true) AS
WITH ctx AS (
    SELECT
        app.today() AS today,
        (SELECT s.reporting_cycle FROM public.institution_settings s WHERE s.id = 1) AS cycle
)
SELECT
    i.id,
    i.element_code                                    AS code,
    i.title,
    i.framework_code                                  AS framework,
    i.unit,
    o.user_id                                         AS owner_id,
    o.full_name                                       AS owner_name,
    d.user_id                                         AS deputy_id,
    d.full_name                                       AS deputy_name,
    CASE WHEN o.user_id IS NOT NULL THEN o.starts_on ELSE d.starts_on END AS start_date,
    CASE WHEN o.user_id IS NOT NULL THEN o.ends_on   ELSE d.ends_on   END AS end_date,
    (
        SELECT count(*)::integer
          FROM public.submissions t
         WHERE t.framework_code = i.framework_code
           AND t.element_code = i.element_code
           AND t.reporting_period = ctx.cycle
           AND t.status IN ('draft', 'needs_review')
    )                                                 AS open_tasks,
    COALESCE(v.metric_value, '')                      AS value_text,
    COALESCE(v.evidence_note, '')                     AS evidence_note,
    COALESCE(v.status::text, '')                      AS status,
    COALESCE(v.status = 'verified', false)            AS verified,
    v.submitted_by                                    AS last_edited_by,
    v.updated_at                                      AS last_edited_at,
    v.id                                              AS submission_id
FROM public.ownership_items i
CROSS JOIN ctx
-- Assignments of one kind never overlap, so the earliest one that has not ended is
-- the current one or, if there is none, the nearest upcoming one.
LEFT JOIN LATERAL (
    SELECT io.user_id, u.full_name, io.starts_on, io.ends_on
      FROM public.item_owners io
      JOIN public.users u ON u.id = io.user_id AND u.active
     WHERE io.item_id = i.id
       AND io.kind = 'owner'
       AND io.revoked_at IS NULL
       AND (io.ends_on IS NULL OR io.ends_on >= ctx.today)
     ORDER BY io.starts_on
     LIMIT 1
) o ON true
LEFT JOIN LATERAL (
    SELECT io.user_id, u.full_name, io.starts_on, io.ends_on
      FROM public.item_owners io
      JOIN public.users u ON u.id = io.user_id AND u.active
     WHERE io.item_id = i.id
       AND io.kind = 'deputy'
       AND io.revoked_at IS NULL
       AND (io.ends_on IS NULL OR io.ends_on >= ctx.today)
     ORDER BY io.starts_on
     LIMIT 1
) d ON true
LEFT JOIN LATERAL (
    SELECT s.id, s.metric_value, s.evidence_note, s.status, s.submitted_by, s.updated_at
      FROM public.submissions s
     WHERE s.framework_code = i.framework_code
       AND s.element_code = i.element_code
       AND s.reporting_period = ctx.cycle
     ORDER BY s.created_at DESC, s.id DESC
     LIMIT 1
) v ON true
WHERE i.active;

REVOKE ALL ON TABLE public.v_ownership_items FROM PUBLIC, anon, authenticated, ssdf_app;
GRANT SELECT ON TABLE public.v_ownership_items TO ssdf_app;

-- -----------------------------------------------------------------------------
-- 6. Assignments (admin only)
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
    v_kind  public.ownership_kind;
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
           AND NOT (u.active AND u.role IN ('admin', 'owner'))
    ) THEN
        RAISE EXCEPTION USING
            ERRCODE = 'P0400',
            MESSAGE = 'The selected person is disabled or has a role that cannot own items.',
            DETAIL  = 'inactive_user';
    END IF;

    SELECT array_agg(DISTINCT x) INTO v_items FROM unnest(p_item_ids) AS x;
    PERFORM 1 FROM public.ownership_items i
      WHERE i.id = ANY (v_items) AND i.active
      ORDER BY i.id FOR UPDATE;
    GET DIAGNOSTICS v_count = ROW_COUNT;
    IF v_count <> cardinality(v_items) THEN
        RAISE EXCEPTION USING
            ERRCODE = 'P0404', MESSAGE = 'An item was not found. Nothing was changed.', DETAIL = 'not_found';
    END IF;

    FOREACH v_kind IN ARRAY ARRAY['owner', 'deputy']::public.ownership_kind[] LOOP
        v_user := CASE v_kind WHEN 'owner' THEN p_owner ELSE p_deputy END;

        IF v_user IS NULL THEN
            UPDATE public.item_owners io
               SET revoked_at = now()
             WHERE io.item_id = ANY (v_items)
               AND io.kind = v_kind
               AND io.revoked_at IS NULL
               AND (io.ends_on IS NULL OR io.ends_on >= app.today());
            CONTINUE;
        END IF;

        UPDATE public.item_owners io
           SET ends_on = p_start - 1
         WHERE io.item_id = ANY (v_items)
           AND io.kind = v_kind
           AND io.revoked_at IS NULL
           AND io.starts_on < p_start
           AND (io.ends_on IS NULL OR io.ends_on >= p_start);

        UPDATE public.item_owners io
           SET revoked_at = now()
         WHERE io.item_id = ANY (v_items)
           AND io.kind = v_kind
           AND io.revoked_at IS NULL
           AND io.starts_on >= p_start
           AND (p_end IS NULL OR io.starts_on <= p_end);

        INSERT INTO public.item_owners (item_id, user_id, kind, starts_on, ends_on, created_by)
        SELECT x, v_user, v_kind, p_start, p_end, app.current_user_id()
          FROM unnest(v_items) AS x;
    END LOOP;

    INSERT INTO public.audit_log (actor_id, action, target_type, target_id, detail)
    SELECT app.current_user_id(),
           CASE WHEN p_owner IS NULL AND p_deputy IS NULL THEN 'ownership.ended' ELSE 'ownership.assigned' END,
           'ownership_item',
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

    PERFORM 1 FROM public.ownership_items i WHERE i.id = p_item FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION USING
            ERRCODE = 'P0404', MESSAGE = 'The item was not found.', DETAIL = 'not_found';
    END IF;

    WITH ended AS (
        UPDATE public.item_owners io
           SET revoked_at = now()
         WHERE io.item_id = p_item
           AND io.revoked_at IS NULL
           AND (io.ends_on IS NULL OR io.ends_on >= app.today())
        RETURNING io.user_id, io.kind, io.starts_on, io.ends_on
    )
    SELECT jsonb_agg(to_jsonb(e)) INTO v_ended FROM ended e;

    IF v_ended IS NOT NULL THEN
        INSERT INTO public.audit_log (actor_id, action, target_type, target_id, detail)
        VALUES (app.current_user_id(), 'ownership.ended', 'ownership_item', p_item::text,
                jsonb_build_object('ended', v_ended));
    END IF;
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
    v_rows  uuid[];
    v_items uuid[];
    v_owned uuid[];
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
    IF NOT v_to.active OR v_to.role NOT IN ('admin', 'owner') THEN
        RAISE EXCEPTION USING
            ERRCODE = 'P0400',
            MESSAGE = 'The successor is disabled or has a role that cannot own items. Nothing was changed.',
            DETAIL  = 'inactive_user';
    END IF;

    PERFORM 1 FROM public.ownership_items i
      WHERE i.id IN (SELECT io.item_id FROM public.item_owners io
                      WHERE io.user_id = p_from AND io.revoked_at IS NULL)
      ORDER BY i.id FOR UPDATE;

    SELECT array_agg(io.id), array_agg(DISTINCT io.item_id)
      INTO v_rows, v_items
      FROM public.item_owners io
     WHERE io.user_id = p_from
       AND io.revoked_at IS NULL
       AND (io.ends_on IS NULL OR io.ends_on >= app.today());
    IF v_rows IS NULL THEN
        RETURN 0;
    END IF;

    -- Items the successor will own: there they cannot be deputy as well.
    SELECT COALESCE(array_agg(DISTINCT io.item_id), '{}')
      INTO v_owned
      FROM public.item_owners io
     WHERE io.item_id = ANY (v_items)
       AND io.user_id IN (p_from, p_to)
       AND io.kind = 'owner'
       AND io.revoked_at IS NULL
       AND (io.ends_on IS NULL OR io.ends_on >= app.today());

    UPDATE public.item_owners io
       SET revoked_at = now()
     WHERE io.id = ANY (v_rows)
        OR (io.user_id = p_to
            AND io.item_id = ANY (v_owned)
            AND io.kind = 'deputy'
            AND io.revoked_at IS NULL
            AND (io.ends_on IS NULL OR io.ends_on >= app.today()));

    INSERT INTO public.item_owners (item_id, user_id, kind, starts_on, ends_on, created_by)
    SELECT io.item_id, p_to, io.kind, greatest(io.starts_on, app.today()), io.ends_on, app.current_user_id()
      FROM public.item_owners io
     WHERE io.id = ANY (v_rows)
       AND NOT (io.kind = 'deputy' AND io.item_id = ANY (v_owned));

    INSERT INTO public.audit_log (actor_id, action, target_type, target_id, detail)
    VALUES (app.current_user_id(), 'ownership.handed_over', 'user', p_from::text,
            jsonb_build_object('from_user_id', p_from, 'to_user_id', p_to, 'item_ids', to_jsonb(v_items)));

    RETURN cardinality(v_items);
EXCEPTION
    WHEN exclusion_violation THEN
        RAISE EXCEPTION USING
            ERRCODE = 'P0400',
            MESSAGE = 'The hand-over could not be completed. Nothing was changed.',
            DETAIL  = 'handover_failed';
END;
$$;

-- -----------------------------------------------------------------------------
-- 7. Values
-- -----------------------------------------------------------------------------

-- Locks an active item and returns it; not_found otherwise.
CREATE OR REPLACE FUNCTION app.lock_ownership_item(p_item uuid)
RETURNS public.ownership_items
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_item public.ownership_items%ROWTYPE;
BEGIN
    SELECT i.* INTO v_item
      FROM public.ownership_items i
     WHERE i.id = p_item AND i.active
       FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION USING
            ERRCODE = 'P0404', MESSAGE = 'The item was not found.', DETAIL = 'not_found';
    END IF;
    RETURN v_item;
END;
$$;

CREATE OR REPLACE FUNCTION app.save_item_value(p_item uuid, p_value text, p_evidence text)
RETURNS uuid
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_actor    uuid := app.current_user_id();
    v_evidence text := COALESCE(p_evidence, '');
    v_item     public.ownership_items%ROWTYPE;
    v_cycle    text;
    v_last     public.submissions%ROWTYPE;
    v_id       uuid;
BEGIN
    -- The item lock makes a save wait for a running save or reassignment, so the
    -- right is checked against what is true when the save goes through.
    v_item := app.lock_ownership_item(p_item);
    PERFORM app.assert_can_edit_item(v_item.framework_code, v_item.element_code);

    IF p_value IS NULL OR length(btrim(p_value)) = 0 OR length(p_value) > 500 OR length(v_evidence) > 2000 THEN
        RAISE EXCEPTION USING
            ERRCODE = 'P0400',
            MESSAGE = 'Enter a value of up to 500 characters and an evidence note of up to 2000.',
            DETAIL  = 'bad_request';
    END IF;

    SELECT s.reporting_cycle INTO v_cycle FROM public.institution_settings s WHERE s.id = 1;
    IF v_cycle IS NULL OR btrim(v_cycle) = '' THEN
        RAISE EXCEPTION USING
            ERRCODE = 'P0400', MESSAGE = 'No reporting cycle is set.', DETAIL = 'bad_request';
    END IF;

    SELECT s.* INTO v_last
      FROM public.submissions s
     WHERE s.framework_code = v_item.framework_code
       AND s.element_code = v_item.element_code
       AND s.reporting_period = v_cycle
     ORDER BY s.created_at DESC, s.id DESC
     LIMIT 1
       FOR UPDATE;

    IF v_last.id IS NOT NULL AND v_last.status <> 'verified' THEN
        UPDATE public.submissions s
           SET metric_value  = p_value,
               evidence_note = v_evidence,
               submitted_by  = v_actor,
               status        = 'submitted',
               verified_by   = NULL,
               verified_at   = NULL,
               review_note   = ''
         WHERE s.id = v_last.id
        RETURNING s.id INTO v_id;
    ELSE
        -- Always later than the verified row, so it is the latest one.
        INSERT INTO public.submissions (
            submitted_by, framework_code, element_code, metric_label, metric_value,
            unit, reporting_period, evidence_note, status, created_at
        ) VALUES (
            v_actor, v_item.framework_code, v_item.element_code, v_item.title, p_value,
            v_item.unit, v_cycle, v_evidence, 'submitted',
            greatest(clock_timestamp(), v_last.created_at + interval '1 microsecond')
        )
        RETURNING id INTO v_id;
    END IF;

    INSERT INTO public.audit_log (actor_id, action, target_type, target_id, detail)
    VALUES (v_actor, 'item.value_saved', 'ownership_item', p_item::text, jsonb_build_object(
        'submission_id', v_id,
        'old', CASE WHEN v_last.id IS NULL THEN NULL ELSE jsonb_build_object(
                   'value_text', v_last.metric_value, 'evidence_note', v_last.evidence_note, 'status', v_last.status) END,
        'new', jsonb_build_object(
                   'value_text', p_value, 'evidence_note', v_evidence, 'status', 'submitted')
    ));

    RETURN v_id;
END;
$$;

-- "Is this person allowed to verify this item?" It says nothing about whether a
-- value exists: an active admin always may, a reviewer unless they edited last.
CREATE OR REPLACE FUNCTION app.may_verify_item(p_item uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT COALESCE((
        SELECT u.role = 'admin'
               OR (u.role = 'reviewer' AND u.id IS DISTINCT FROM (
                   SELECT s.submitted_by
                     FROM public.submissions s
                     JOIN public.institution_settings st ON st.id = 1 AND st.reporting_cycle = s.reporting_period
                    WHERE s.framework_code = i.framework_code
                      AND s.element_code = i.element_code
                    ORDER BY s.created_at DESC, s.id DESC
                    LIMIT 1
               ))
          FROM public.users u
          JOIN public.ownership_items i ON i.id = p_item AND i.active
         WHERE u.id = app.current_user_id() AND u.active
    ), false);
$$;

-- p_seen is the last_edited_at the verifier was looking at: a value that changed in the
-- meantime is never verified unseen.
CREATE OR REPLACE FUNCTION app.verify_item_value(p_item uuid, p_seen timestamptz)
RETURNS uuid
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_actor uuid := app.current_user_id();
    v_role  public.app_role := app.current_user_role();
    v_item  public.ownership_items%ROWTYPE;
    v_last  public.submissions%ROWTYPE;
BEGIN
    IF v_role IS NULL OR v_role NOT IN ('admin', 'reviewer') THEN
        RAISE EXCEPTION USING
            ERRCODE = 'P0403', MESSAGE = 'You are not allowed to verify values.', DETAIL = 'forbidden';
    END IF;

    v_item := app.lock_ownership_item(p_item);

    SELECT s.* INTO v_last
      FROM public.submissions s
      JOIN public.institution_settings st ON st.id = 1 AND st.reporting_cycle = s.reporting_period
     WHERE s.framework_code = v_item.framework_code
       AND s.element_code = v_item.element_code
     ORDER BY s.created_at DESC, s.id DESC
     LIMIT 1
       FOR UPDATE OF s;
    IF NOT FOUND THEN
        RAISE EXCEPTION USING
            ERRCODE = 'P0400', MESSAGE = 'There is no value to verify.', DETAIL = 'no_value';
    END IF;

    IF NOT app.may_verify_item(p_item) THEN
        RAISE EXCEPTION USING
            ERRCODE = 'P0403',
            MESSAGE = 'You cannot verify a value you edited last.',
            DETAIL  = 'self_verification_forbidden';
    END IF;

    -- Already verified: keep who verified it first.
    IF v_last.status = 'verified' THEN
        RETURN v_last.id;
    END IF;

    IF v_last.updated_at IS DISTINCT FROM p_seen THEN
        RAISE EXCEPTION USING
            ERRCODE = 'P0409',
            MESSAGE = 'The value changed after you opened it. Check the new value, then verify it.',
            DETAIL  = 'value_changed';
    END IF;

    UPDATE public.submissions s
       SET status = 'verified', verified_by = v_actor, verified_at = now()
     WHERE s.id = v_last.id;

    INSERT INTO public.audit_log (actor_id, action, target_type, target_id, detail)
    VALUES (v_actor, 'item.value_verified', 'ownership_item', p_item::text, jsonb_build_object(
        'submission_id', v_last.id, 'value_text', v_last.metric_value, 'edited_by', v_last.submitted_by));

    RETURN v_last.id;
END;
$$;

-- -----------------------------------------------------------------------------
-- 8. Function privileges
-- -----------------------------------------------------------------------------
REVOKE ALL ON FUNCTION
    app.today(),
    app.can_edit_item(text, text),
    app.assert_can_edit_item(text, text),
    app.assert_admin(),
    app.lock_ownership_item(uuid),
    app.assign_item_owners(uuid[], uuid, uuid, date, date),
    app.end_item_ownership(uuid),
    app.handover_ownership(uuid, uuid),
    app.save_item_value(uuid, text, text),
    app.may_verify_item(uuid),
    app.verify_item_value(uuid, timestamptz)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION
    app.today(),
    app.can_edit_item(text, text),
    app.assert_can_edit_item(text, text),
    app.assign_item_owners(uuid[], uuid, uuid, date, date),
    app.end_item_ownership(uuid),
    app.handover_ownership(uuid, uuid),
    app.save_item_value(uuid, text, text),
    app.may_verify_item(uuid),
    app.verify_item_value(uuid, timestamptz)
TO ssdf_app;

COMMIT;
