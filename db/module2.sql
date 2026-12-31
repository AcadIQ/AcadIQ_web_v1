-- =============================================================================
-- AcadIQ Module 2 - Element Registry and Data Dictionary
--
-- How to use: Supabase > SQL Editor > New query > paste this whole file > Run.
-- Run after module1.sql and module1_rules.sql. One transaction: it applies completely
-- or not at all. Safe to run again. It changes no existing data_items row or entry.
-- Spec: docs/module2-contract.md
--
-- Reads go through row level security. Writes go only through the app.dict_ functions.
-- =============================================================================

BEGIN;

SET LOCAL lock_timeout = '10s';

-- -----------------------------------------------------------------------------
-- 1. Tables
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.college_profile (
    id         boolean     NOT NULL DEFAULT true,
    name       text        NOT NULL,
    aishe_code text        NULL,
    address    text        NULL,
    category   text        NULL,
    updated_at timestamptz NOT NULL DEFAULT now(),
    updated_by uuid        NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    created_by uuid        NULL,
    CONSTRAINT college_profile_pkey         PRIMARY KEY (id),
    CONSTRAINT college_profile_one_row_chk  CHECK (id),
    CONSTRAINT college_profile_name_chk     CHECK (length(btrim(name)) BETWEEN 2 AND 200),
    CONSTRAINT college_profile_aishe_chk    CHECK (length(aishe_code) <= 20),
    CONSTRAINT college_profile_address_chk  CHECK (length(address) <= 500),
    CONSTRAINT college_profile_category_chk CHECK (category IN
        ('university', 'autonomous_college', 'affiliated_college_ug', 'affiliated_college_pg', 'other'))
);

CREATE TABLE IF NOT EXISTS public.units (
    id           uuid        NOT NULL DEFAULT gen_random_uuid(),
    code         text        NOT NULL,
    derived_only boolean     NOT NULL DEFAULT false,
    active       boolean     NOT NULL DEFAULT true,
    created_at   timestamptz NOT NULL DEFAULT now(),
    created_by   uuid        NULL,
    CONSTRAINT units_pkey      PRIMARY KEY (id),
    CONSTRAINT units_code_uniq UNIQUE (code),
    CONSTRAINT units_code_chk  CHECK (length(btrim(code)) >= 1 AND length(code) <= 32)
);

CREATE TABLE IF NOT EXISTS public.attribute_groups (
    id         uuid        NOT NULL DEFAULT gen_random_uuid(),
    name       text        NOT NULL,
    sort_order integer     NOT NULL DEFAULT 0,
    active     boolean     NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now(),
    created_by uuid        NULL,
    CONSTRAINT attribute_groups_pkey      PRIMARY KEY (id),
    CONSTRAINT attribute_groups_name_uniq UNIQUE (name),
    CONSTRAINT attribute_groups_name_chk  CHECK (btrim(name) <> '')
);

CREATE TABLE IF NOT EXISTS public.attributes (
    id         uuid        NOT NULL DEFAULT gen_random_uuid(),
    code       text        NOT NULL,
    active     boolean     NOT NULL DEFAULT true,
    updated_at timestamptz NOT NULL DEFAULT now(),
    created_at timestamptz NOT NULL DEFAULT now(),
    created_by uuid        NULL,
    CONSTRAINT attributes_pkey      PRIMARY KEY (id),
    CONSTRAINT attributes_code_uniq UNIQUE (code),
    CONSTRAINT attributes_code_chk  CHECK (code ~ '^[A-Z0-9_]{3,32}$')
);

CREATE TABLE IF NOT EXISTS public.attribute_versions (
    id                   uuid        NOT NULL DEFAULT gen_random_uuid(),
    attribute_id         uuid        NOT NULL,
    version_no           integer     NOT NULL,
    name                 text        NOT NULL,
    definition           text        NOT NULL,
    group_id             uuid        NOT NULL,
    unit_id              uuid        NOT NULL,
    value_type           text        NOT NULL,
    min_value            numeric     NULL,
    max_value            numeric     NULL,
    time_rule            text        NOT NULL,
    source               text        NOT NULL,
    evidence_required    boolean     NOT NULL DEFAULT false,
    not_confirmed_reason text        NULL,
    change_note          text        NOT NULL DEFAULT '',
    created_at           timestamptz NOT NULL DEFAULT now(),
    created_by           uuid        NULL,
    CONSTRAINT attribute_versions_pkey           PRIMARY KEY (id),
    CONSTRAINT attribute_versions_no_uniq        UNIQUE (attribute_id, version_no),
    CONSTRAINT attribute_versions_attribute_fk   FOREIGN KEY (attribute_id) REFERENCES public.attributes (id),
    CONSTRAINT attribute_versions_group_fk       FOREIGN KEY (group_id) REFERENCES public.attribute_groups (id),
    CONSTRAINT attribute_versions_unit_fk        FOREIGN KEY (unit_id) REFERENCES public.units (id),
    CONSTRAINT attribute_versions_no_chk         CHECK (version_no >= 1),
    CONSTRAINT attribute_versions_name_chk       CHECK (length(btrim(name)) BETWEEN 2 AND 200),
    CONSTRAINT attribute_versions_definition_chk CHECK (length(btrim(definition)) >= 1 AND length(definition) <= 2000),
    CONSTRAINT attribute_versions_value_type_chk CHECK (value_type IN ('count', 'amount', 'boolean', 'text', 'date')),
    CONSTRAINT attribute_versions_range_chk      CHECK (max_value >= min_value),
    CONSTRAINT attribute_versions_numeric_chk    CHECK (value_type IN ('count', 'amount') OR (min_value IS NULL AND max_value IS NULL)),
    CONSTRAINT attribute_versions_time_rule_chk  CHECK (time_rule IN
        ('previous_year', 'current', '3_year_total', '3_year_average', 'last_5_years')),
    CONSTRAINT attribute_versions_source_chk     CHECK (source IN ('college', 'external')),
    CONSTRAINT attribute_versions_note_chk       CHECK (length(change_note) <= 500)
);

CREATE TABLE IF NOT EXISTS public.derived_values (
    id         uuid        NOT NULL DEFAULT gen_random_uuid(),
    code       text        NOT NULL,
    active     boolean     NOT NULL DEFAULT true,
    updated_at timestamptz NOT NULL DEFAULT now(),
    created_at timestamptz NOT NULL DEFAULT now(),
    created_by uuid        NULL,
    CONSTRAINT derived_values_pkey      PRIMARY KEY (id),
    CONSTRAINT derived_values_code_uniq UNIQUE (code),
    CONSTRAINT derived_values_code_chk  CHECK (code ~ '^[A-Z0-9_]{3,32}$')
);

CREATE TABLE IF NOT EXISTS public.derived_value_versions (
    id                   uuid        NOT NULL DEFAULT gen_random_uuid(),
    derived_value_id     uuid        NOT NULL,
    version_no           integer     NOT NULL,
    name                 text        NOT NULL,
    formula_text         text        NOT NULL,
    unit_id              uuid        NOT NULL,
    time_rule            text        NOT NULL,
    not_confirmed_reason text        NULL,
    change_note          text        NOT NULL DEFAULT '',
    created_at           timestamptz NOT NULL DEFAULT now(),
    created_by           uuid        NULL,
    CONSTRAINT derived_value_versions_pkey          PRIMARY KEY (id),
    CONSTRAINT derived_value_versions_no_uniq       UNIQUE (derived_value_id, version_no),
    CONSTRAINT derived_value_versions_value_fk      FOREIGN KEY (derived_value_id) REFERENCES public.derived_values (id),
    CONSTRAINT derived_value_versions_unit_fk       FOREIGN KEY (unit_id) REFERENCES public.units (id),
    CONSTRAINT derived_value_versions_no_chk        CHECK (version_no >= 1),
    CONSTRAINT derived_value_versions_name_chk      CHECK (length(btrim(name)) BETWEEN 2 AND 200),
    CONSTRAINT derived_value_versions_formula_chk   CHECK (length(btrim(formula_text)) >= 1 AND length(formula_text) <= 2000),
    CONSTRAINT derived_value_versions_time_rule_chk CHECK (time_rule IN
        ('previous_year', 'current', '3_year_total', '3_year_average', 'last_5_years')),
    CONSTRAINT derived_value_versions_note_chk      CHECK (length(change_note) <= 500)
);

CREATE TABLE IF NOT EXISTS public.derived_value_inputs (
    id               uuid        NOT NULL DEFAULT gen_random_uuid(),
    version_id       uuid        NOT NULL,
    symbol           text        NOT NULL,
    attribute_id     uuid        NULL,
    input_derived_id uuid        NULL,
    time_rule        text        NOT NULL,
    sort_order       integer     NOT NULL DEFAULT 0,
    created_at       timestamptz NOT NULL DEFAULT now(),
    created_by       uuid        NULL,
    CONSTRAINT derived_value_inputs_pkey          PRIMARY KEY (id),
    CONSTRAINT derived_value_inputs_symbol_uniq   UNIQUE (version_id, symbol),
    CONSTRAINT derived_value_inputs_version_fk    FOREIGN KEY (version_id) REFERENCES public.derived_value_versions (id),
    CONSTRAINT derived_value_inputs_attribute_fk  FOREIGN KEY (attribute_id) REFERENCES public.attributes (id),
    CONSTRAINT derived_value_inputs_derived_fk    FOREIGN KEY (input_derived_id) REFERENCES public.derived_values (id),
    CONSTRAINT derived_value_inputs_symbol_chk    CHECK (symbol ~ '^[A-Za-z][A-Za-z0-9_]{0,31}$'),
    CONSTRAINT derived_value_inputs_target_chk    CHECK (num_nonnulls(attribute_id, input_derived_id) = 1),
    CONSTRAINT derived_value_inputs_time_rule_chk CHECK (time_rule IN
        ('previous_year', 'current', '3_year_total', '3_year_average', 'last_5_years'))
);

CREATE TABLE IF NOT EXISTS public.formats (
    id         uuid        NOT NULL DEFAULT gen_random_uuid(),
    code       text        NOT NULL,
    name       text        NOT NULL,
    active     boolean     NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now(),
    created_by uuid        NULL,
    CONSTRAINT formats_pkey      PRIMARY KEY (id),
    CONSTRAINT formats_code_uniq UNIQUE (code),
    CONSTRAINT formats_code_chk  CHECK (length(btrim(code)) >= 1 AND length(code) <= 32),
    CONSTRAINT formats_name_chk  CHECK (btrim(name) <> '')
);

CREATE TABLE IF NOT EXISTS public.format_versions (
    id               uuid        NOT NULL DEFAULT gen_random_uuid(),
    format_id        uuid        NOT NULL,
    edition          text        NOT NULL,
    college_category text        NOT NULL,
    revision         integer     NOT NULL DEFAULT 1,
    status           text        NOT NULL DEFAULT 'draft',
    is_current       boolean     NOT NULL DEFAULT false,
    copied_from      uuid        NULL,
    published_at     timestamptz NULL,
    created_at       timestamptz NOT NULL DEFAULT now(),
    created_by       uuid        NULL,
    CONSTRAINT format_versions_pkey          PRIMARY KEY (id),
    CONSTRAINT format_versions_revision_uniq UNIQUE (format_id, edition, college_category, revision),
    CONSTRAINT format_versions_format_fk     FOREIGN KEY (format_id) REFERENCES public.formats (id),
    CONSTRAINT format_versions_copy_fk       FOREIGN KEY (copied_from) REFERENCES public.format_versions (id),
    CONSTRAINT format_versions_edition_chk   CHECK (btrim(edition) <> ''),
    CONSTRAINT format_versions_category_chk  CHECK (college_category IN
        ('university', 'autonomous_college', 'affiliated_college_ug', 'affiliated_college_pg', 'other')),
    CONSTRAINT format_versions_status_chk    CHECK (status IN ('draft', 'published', 'retired')),
    CONSTRAINT format_versions_current_chk   CHECK (NOT is_current OR status = 'published')
);
CREATE UNIQUE INDEX IF NOT EXISTS format_versions_current_uniq
    ON public.format_versions (format_id, college_category) WHERE is_current;

CREATE TABLE IF NOT EXISTS public.framework_nodes (
    id                   uuid         NOT NULL DEFAULT gen_random_uuid(),
    format_version_id    uuid         NOT NULL,
    parent_id            uuid         NULL,
    level                smallint     NOT NULL,
    code                 text         NOT NULL,
    title                text         NOT NULL,
    marks                numeric(8,2) NULL,
    weight               numeric(5,4) NULL,
    metric_type          text         NULL,
    sort_order           integer      NOT NULL DEFAULT 0,
    not_confirmed_reason text         NULL,
    created_at           timestamptz  NOT NULL DEFAULT now(),
    created_by           uuid         NULL,
    CONSTRAINT framework_nodes_pkey         PRIMARY KEY (id),
    CONSTRAINT framework_nodes_version_uniq UNIQUE (format_version_id, id),
    CONSTRAINT framework_nodes_code_uniq    UNIQUE (format_version_id, code),
    CONSTRAINT framework_nodes_version_fk   FOREIGN KEY (format_version_id) REFERENCES public.format_versions (id),
    CONSTRAINT framework_nodes_parent_fk    FOREIGN KEY (format_version_id, parent_id)
        REFERENCES public.framework_nodes (format_version_id, id),
    CONSTRAINT framework_nodes_level_chk    CHECK (level BETWEEN 1 AND 3),
    CONSTRAINT framework_nodes_parent_chk   CHECK ((level = 1) = (parent_id IS NULL)),
    CONSTRAINT framework_nodes_code_chk     CHECK (length(btrim(code)) >= 1 AND length(code) <= 32),
    CONSTRAINT framework_nodes_title_chk    CHECK (btrim(title) <> ''),
    CONSTRAINT framework_nodes_marks_chk    CHECK (marks >= 0),
    CONSTRAINT framework_nodes_required_chk CHECK ((level = 3 OR marks IS NOT NULL) AND (level <> 3 OR metric_type IS NOT NULL)),
    CONSTRAINT framework_nodes_weight_chk   CHECK (weight IS NULL OR level = 1),
    CONSTRAINT framework_nodes_metric_chk   CHECK (metric_type IN ('quantitative', 'qualitative'))
);
CREATE INDEX IF NOT EXISTS framework_nodes_parent_idx ON public.framework_nodes (parent_id);

CREATE TABLE IF NOT EXISTS public.format_mappings (
    id                uuid        NOT NULL DEFAULT gen_random_uuid(),
    format_version_id uuid        NOT NULL,
    attribute_id      uuid        NULL,
    derived_value_id  uuid        NULL,
    node_id           uuid        NULL,
    code              text        NOT NULL,
    note              text        NOT NULL DEFAULT '',
    created_at        timestamptz NOT NULL DEFAULT now(),
    created_by        uuid        NULL,
    CONSTRAINT format_mappings_pkey           PRIMARY KEY (id),
    CONSTRAINT format_mappings_attribute_uniq UNIQUE (format_version_id, code, attribute_id),
    CONSTRAINT format_mappings_derived_uniq   UNIQUE (format_version_id, code, derived_value_id),
    CONSTRAINT format_mappings_version_fk     FOREIGN KEY (format_version_id) REFERENCES public.format_versions (id),
    CONSTRAINT format_mappings_attribute_fk   FOREIGN KEY (attribute_id) REFERENCES public.attributes (id),
    CONSTRAINT format_mappings_derived_fk     FOREIGN KEY (derived_value_id) REFERENCES public.derived_values (id),
    CONSTRAINT format_mappings_node_fk        FOREIGN KEY (format_version_id, node_id)
        REFERENCES public.framework_nodes (format_version_id, id),
    CONSTRAINT format_mappings_target_chk     CHECK (num_nonnulls(attribute_id, derived_value_id) = 1),
    CONSTRAINT format_mappings_code_chk       CHECK (length(btrim(code)) >= 1 AND length(code) <= 32)
);
CREATE INDEX IF NOT EXISTS format_mappings_attribute_idx ON public.format_mappings (attribute_id);

CREATE TABLE IF NOT EXISTS public.formulas (
    id                uuid        NOT NULL DEFAULT gen_random_uuid(),
    format_version_id uuid        NOT NULL,
    code              text        NOT NULL,
    node_id           uuid        NULL,
    active            boolean     NOT NULL DEFAULT true,
    updated_at        timestamptz NOT NULL DEFAULT now(),
    created_at        timestamptz NOT NULL DEFAULT now(),
    created_by        uuid        NULL,
    CONSTRAINT formulas_pkey       PRIMARY KEY (id),
    CONSTRAINT formulas_code_uniq  UNIQUE (format_version_id, code),
    CONSTRAINT formulas_version_fk FOREIGN KEY (format_version_id) REFERENCES public.format_versions (id),
    CONSTRAINT formulas_node_fk    FOREIGN KEY (format_version_id, node_id)
        REFERENCES public.framework_nodes (format_version_id, id),
    CONSTRAINT formulas_code_chk   CHECK (code ~ '^[A-Z0-9_]{3,32}$')
);

CREATE TABLE IF NOT EXISTS public.formula_versions (
    id                   uuid        NOT NULL DEFAULT gen_random_uuid(),
    formula_id           uuid        NOT NULL,
    version_no           integer     NOT NULL,
    name                 text        NOT NULL,
    result_label         text        NOT NULL,
    description          text        NOT NULL DEFAULT '',
    formula_text         text        NOT NULL,
    not_confirmed_reason text        NULL,
    change_note          text        NOT NULL DEFAULT '',
    created_at           timestamptz NOT NULL DEFAULT now(),
    created_by           uuid        NULL,
    CONSTRAINT formula_versions_pkey        PRIMARY KEY (id),
    CONSTRAINT formula_versions_no_uniq     UNIQUE (formula_id, version_no),
    CONSTRAINT formula_versions_formula_fk  FOREIGN KEY (formula_id) REFERENCES public.formulas (id),
    CONSTRAINT formula_versions_no_chk      CHECK (version_no >= 1),
    CONSTRAINT formula_versions_name_chk    CHECK (btrim(name) <> ''),
    CONSTRAINT formula_versions_label_chk   CHECK (btrim(result_label) <> ''),
    CONSTRAINT formula_versions_formula_chk CHECK (length(btrim(formula_text)) >= 1 AND length(formula_text) <= 2000),
    CONSTRAINT formula_versions_note_chk    CHECK (length(change_note) <= 500)
);

CREATE TABLE IF NOT EXISTS public.formula_parameters (
    id                 uuid        NOT NULL DEFAULT gen_random_uuid(),
    formula_version_id uuid        NOT NULL,
    symbol             text        NOT NULL,
    attribute_id       uuid        NULL,
    derived_value_id   uuid        NULL,
    score_node_id      uuid        NULL,
    time_rule          text        NOT NULL,
    sort_order         integer     NOT NULL DEFAULT 0,
    created_at         timestamptz NOT NULL DEFAULT now(),
    created_by         uuid        NULL,
    CONSTRAINT formula_parameters_pkey          PRIMARY KEY (id),
    CONSTRAINT formula_parameters_symbol_uniq   UNIQUE (formula_version_id, symbol),
    CONSTRAINT formula_parameters_version_fk    FOREIGN KEY (formula_version_id) REFERENCES public.formula_versions (id),
    CONSTRAINT formula_parameters_attribute_fk  FOREIGN KEY (attribute_id) REFERENCES public.attributes (id),
    CONSTRAINT formula_parameters_derived_fk    FOREIGN KEY (derived_value_id) REFERENCES public.derived_values (id),
    CONSTRAINT formula_parameters_node_fk       FOREIGN KEY (score_node_id) REFERENCES public.framework_nodes (id),
    CONSTRAINT formula_parameters_symbol_chk    CHECK (symbol ~ '^[A-Za-z][A-Za-z0-9_]{0,31}$'),
    CONSTRAINT formula_parameters_target_chk    CHECK (num_nonnulls(attribute_id, derived_value_id, score_node_id) = 1),
    CONSTRAINT formula_parameters_time_rule_chk CHECK (time_rule IN
        ('previous_year', 'current', '3_year_total', '3_year_average', 'last_5_years'))
);

ALTER TABLE public.data_items
    ADD COLUMN IF NOT EXISTS attribute_id   uuid    NULL,
    ADD COLUMN IF NOT EXISTS entries_frozen boolean NOT NULL DEFAULT false;
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint
                    WHERE conrelid = 'public.data_items'::regclass AND conname = 'data_items_attribute_fk') THEN
        ALTER TABLE public.data_items
            ADD CONSTRAINT data_items_attribute_fk FOREIGN KEY (attribute_id) REFERENCES public.attributes (id);
    END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS data_items_attribute_uniq
    ON public.data_items (attribute_id) WHERE attribute_id IS NOT NULL;

COMMENT ON COLUMN public.data_items.entries IS 'Entered values: id, period, value, evidence, status, review_note, submitted_by, created_at, updated_at, verified_by, verified_at, attribute_version_id, was_verified.';

ALTER TABLE public.units DROP CONSTRAINT IF EXISTS units_reserved_chk;
ALTER TABLE public.units ADD CONSTRAINT units_reserved_chk
    CHECK (derived_only OR lower(btrim(code)) NOT IN ('%', 'percent', 'percentage', 'ratio', 'rupees per student'));

-- -----------------------------------------------------------------------------
-- 2. Helpers
-- -----------------------------------------------------------------------------

-- Every refusal of Module 2: SQLSTATE, the API code in DETAIL, a user-safe MESSAGE.
CREATE OR REPLACE FUNCTION app.dict_fail(p_code text, p_message text DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
DECLARE
    v_state   text := 'P0409';
    v_message text;
BEGIN
    CASE p_code
        WHEN 'bad_request'          THEN v_state := 'P0400'; v_message := 'The request is not valid.';
        WHEN 'invalid_code'         THEN v_state := 'P0400'; v_message := 'Use 3 to 32 capital letters, digits or underscores.';
        WHEN 'unit_not_allowed'     THEN v_state := 'P0400'; v_message := 'This unit is only for calculated values, or is switched off.';
        WHEN 'unknown_parameter'    THEN v_state := 'P0400'; v_message := 'A parameter does not match any attribute or calculated value.';
        WHEN 'inactive_parameter'   THEN v_state := 'P0400'; v_message := 'A parameter uses something that is deactivated.';
        WHEN 'duplicate_symbol'     THEN v_state := 'P0400'; v_message := 'Each symbol can be used only once.';
        WHEN 'circular_dependency'  THEN v_state := 'P0400'; v_message := 'These calculated values depend on each other.';
        WHEN 'invalid_tree'         THEN v_state := 'P0400'; v_message := 'This entry does not fit at this level of the framework.';
        WHEN 'invalid_value'        THEN v_state := 'P0400'; v_message := 'This value does not fit the attribute''s type or range.';
        WHEN 'evidence_required'    THEN v_state := 'P0400'; v_message := 'Add an evidence note for this value.';
        WHEN 'forbidden'            THEN v_state := 'P0403'; v_message := 'Only an administrator can do this.';
        WHEN 'not_found'            THEN v_state := 'P0404'; v_message := 'That record was not found.';
        WHEN 'unknown_item'         THEN v_state := 'P0404'; v_message := 'There is no item with this code. Ask an administrator to add it.';
        WHEN 'duplicate_code'       THEN v_message := 'This code is already used.';
        WHEN 'calculated_value'     THEN v_message := 'This is a calculated value. Enter the values it is calculated from.';
        WHEN 'code_locked'          THEN v_message := 'Values exist for this code, so it cannot change.';
        WHEN 'version_conflict'     THEN v_message := 'Someone else changed this. Reload and try again.';
        WHEN 'format_version_locked' THEN v_message := 'This version is published. Copy it to make changes.';
        WHEN 'delete_not_allowed'   THEN v_message := 'This cannot be deleted. Deactivate it instead.';
        WHEN 'duplicate_mapping'    THEN v_message := 'This code is already mapped to that attribute.';
        WHEN 'item_already_linked'  THEN v_message := 'That attribute already has an item with owners or values.';
        WHEN 'item_inactive'        THEN v_message := 'This item is deactivated and takes no new values.';
        WHEN 'item_frozen'          THEN v_message := 'This old percentage or ratio item takes no new values.';
        WHEN 'unit_locked'          THEN v_message := 'Values exist, so the unit and type cannot change.';
        WHEN 'unit_mismatch'        THEN v_message := 'This item''s values use a different unit from the attribute.';
        WHEN 'values_do_not_fit'    THEN v_message := 'Some values on this item do not fit the attribute. Correct or reject them first.';
        WHEN 'verified_value_locked' THEN v_message := 'A verified value cannot be reopened. Save a new value instead.';
    END CASE;
    RAISE EXCEPTION USING ERRCODE = v_state, MESSAGE = COALESCE(p_message, v_message), DETAIL = p_code;
END;
$$;

-- A JSON argument is an object with no other keys than these.
CREATE OR REPLACE FUNCTION app.dict_check_keys(p_json jsonb, p_keys text[])
RETURNS void
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
BEGIN
    IF p_json IS NULL OR jsonb_typeof(p_json) <> 'object' THEN
        PERFORM app.dict_fail('bad_request');
    END IF;
    IF EXISTS (SELECT 1 FROM jsonb_object_keys(p_json) AS k (name) WHERE k.name <> ALL (p_keys)) THEN
        PERFORM app.dict_fail('bad_request');
    END IF;
END;
$$;

-- These two do not depend on the Module 1 helpers, so re-running module1.sql alone cannot
-- widen what the dictionary shows.
CREATE OR REPLACE FUNCTION app.dict_is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT EXISTS (SELECT 1 FROM public.users u
        WHERE u.id = (SELECT app.current_user_id()) AND u.active AND u.is_admin AND NOT u.must_change_password);
$$;

CREATE OR REPLACE FUNCTION app.dict_is_user()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT EXISTS (SELECT 1 FROM public.users u
        WHERE u.id = (SELECT app.current_user_id()) AND u.active AND NOT u.must_change_password);
$$;

-- Every dict_ writer starts with this.
CREATE OR REPLACE FUNCTION app.dict_assert_admin()
RETURNS void
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    IF NOT app.dict_is_admin() THEN
        PERFORM app.dict_fail('forbidden');
    END IF;
END;
$$;

-- Admin, or the holder (now or from a later date) of the item of this attribute.
CREATE OR REPLACE FUNCTION app.dict_can_read_attribute(p_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT app.dict_is_admin() OR (app.dict_is_user() AND EXISTS (
        SELECT 1
          FROM public.data_items i
         CROSS JOIN LATERAL jsonb_array_elements(i.owners) AS a (j)
         WHERE i.attribute_id = p_id
           AND a.j ->> 'user_id' = app.current_user_id()::text
           AND a.j ->> 'revoked_at' IS NULL
           AND COALESCE((a.j ->> 'ends_on')::date, 'infinity') >= app.today()));
$$;

-- A node is visible to an owner when it, or a node below it, maps an assigned attribute in a
-- version that is not a draft.
CREATE OR REPLACE FUNCTION app.dict_can_read_node(p_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    WITH RECURSIVE below AS (
        SELECT n.id FROM public.framework_nodes n WHERE n.id = p_id
        UNION
        SELECT c.id FROM public.framework_nodes c JOIN below b ON c.parent_id = b.id
    )
    SELECT app.dict_is_admin() OR EXISTS (
        SELECT 1 FROM public.format_mappings m
          JOIN below b ON b.id = m.node_id
          JOIN public.format_versions v ON v.id = m.format_version_id AND v.status <> 'draft'
         WHERE m.attribute_id IS NOT NULL AND app.dict_can_read_attribute(m.attribute_id));
$$;

-- -----------------------------------------------------------------------------
-- 3. Triggers
-- -----------------------------------------------------------------------------

-- No new or changed value on an inactive or frozen item, verified values stay as they
-- are, and every new or changed value records the definition it was saved under.
-- Whether an entered value fits the type and range of an attribute version (contract 8b).
CREATE OR REPLACE FUNCTION app.dict_value_fits(p_value text, p_type text, p_min numeric, p_max numeric)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SET search_path = public, pg_temp
AS $$
DECLARE
    v_number numeric;
BEGIN
    IF p_value IS NULL THEN
        RETURN false;
    END IF;
    CASE p_type
        WHEN 'count', 'amount' THEN
            IF p_value !~ (CASE p_type WHEN 'count' THEN '^[0-9]+$' ELSE '^-?[0-9]+(\.[0-9]+)?$' END) THEN
                RETURN false;
            END IF;
            BEGIN
                v_number := p_value::numeric;
            EXCEPTION
                WHEN numeric_value_out_of_range THEN
                    RETURN false; -- more digits than a number can hold
            END;
            RETURN (p_min IS NULL OR v_number >= p_min) AND (p_max IS NULL OR v_number <= p_max);
        WHEN 'boolean' THEN
            RETURN lower(p_value) IN ('yes', 'no');
        WHEN 'date' THEN
            IF p_value !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' OR substr(p_value, 1, 4) = '0000' THEN
                RETURN false;
            END IF;
            BEGIN
                PERFORM make_date(substr(p_value, 1, 4)::integer, substr(p_value, 6, 2)::integer,
                                  substr(p_value, 9, 2)::integer);
            EXCEPTION
                WHEN datetime_field_overflow THEN
                    RETURN false;
            END;
            RETURN true;
        ELSE
            RETURN p_value ~ '\S';
    END CASE;
END;
$$;

CREATE OR REPLACE FUNCTION app.dict_guard_entries()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_new      jsonb;
    v_old      jsonb;
    v_out      jsonb := '[]';
    v_version  uuid;
    v_inactive boolean := NOT NEW.active;
    v_changed  boolean;
    v_frozen   boolean;
    v_def      public.attribute_versions%ROWTYPE;
BEGIN
    IF NEW.entries IS NOT DISTINCT FROM OLD.entries THEN
        RETURN NEW;
    END IF;
    IF jsonb_typeof(NEW.entries) <> 'array' THEN
        RETURN NEW; -- refused by the CHECK constraint
    END IF;

    -- Old percentage and ratio items are frozen whether or not the carry-over has run.
    v_frozen := NEW.entries_frozen
        OR (NEW.framework <> 'DICTIONARY' AND lower(btrim(NEW.unit)) IN ('%', 'percent', 'ratio'));

    IF NEW.attribute_id IS NOT NULL THEN
        v_inactive := v_inactive OR EXISTS (SELECT 1 FROM public.attributes a WHERE a.id = NEW.attribute_id AND NOT a.active);
        SELECT v.* INTO v_def FROM public.attribute_versions v
         WHERE v.attribute_id = NEW.attribute_id ORDER BY v.version_no DESC LIMIT 1;
        v_version := v_def.id;
    END IF;

    FOR v_new IN SELECT e.j FROM jsonb_array_elements(NEW.entries) WITH ORDINALITY AS e (j, n) ORDER BY e.n LOOP
        SELECT e.j INTO v_old FROM jsonb_array_elements(OLD.entries) AS e (j) WHERE e.j ->> 'id' = v_new ->> 'id' LIMIT 1;

        v_changed := v_old IS NULL
            OR (v_new -> 'value', v_new -> 'period', v_new -> 'evidence', v_new -> 'submitted_by')
               IS DISTINCT FROM (v_old -> 'value', v_old -> 'period', v_old -> 'evidence', v_old -> 'submitted_by');

        IF v_changed OR (v_new ->> 'status' IS DISTINCT FROM v_old ->> 'status'
                         AND v_new ->> 'status' NOT IN ('verified', 'needs_review', 'rejected')) THEN
            IF v_inactive THEN
                PERFORM app.dict_fail('item_inactive');
            END IF;
            IF v_frozen THEN
                PERFORM app.dict_fail('item_frozen');
            END IF;
        END IF;

        IF v_old ->> 'status' = 'verified' OR COALESCE((v_old ->> 'was_verified')::boolean, false) THEN
            IF (v_new -> 'value', v_new -> 'period') IS DISTINCT FROM (v_old -> 'value', v_old -> 'period')
               OR v_new ->> 'status' IN ('draft', 'submitted') THEN
                PERFORM app.dict_fail('verified_value_locked');
            END IF;
            v_new := v_new || '{"was_verified": true}';
        ELSIF v_new ->> 'status' = 'verified' THEN
            v_new := v_new || '{"was_verified": true}';
        ELSE
            v_new := v_new - 'was_verified';
        END IF;

        -- Whatever is stamped with the current definition must fit it. Verifying or rejecting
        -- an old value stamps nothing.
        IF v_version IS NOT NULL THEN
            IF (v_changed OR (v_new ->> 'status' IS DISTINCT FROM v_old ->> 'status'
                              AND v_new ->> 'status' IN ('draft', 'submitted')))
               AND NOT app.dict_value_fits(v_new ->> 'value', v_def.value_type, v_def.min_value, v_def.max_value)
            THEN
                PERFORM app.dict_fail('invalid_value');
            END IF;
            IF v_def.evidence_required
               AND (v_changed OR v_new ->> 'status' IS DISTINCT FROM v_old ->> 'status')
               AND COALESCE(v_new ->> 'status', '') NOT IN ('draft', 'verified', 'rejected', 'needs_review')
               AND COALESCE(v_new ->> 'evidence', '') !~ '\S'
            THEN
                PERFORM app.dict_fail('evidence_required');
            END IF;
        END IF;

        -- Set here only; whatever the caller sent is dropped.
        v_new := v_new - 'attribute_version_id';
        -- Saved, or reopened for saving: it is under the definition of now.
        IF v_changed OR (v_new ->> 'status' IS DISTINCT FROM v_old ->> 'status'
                         AND v_new ->> 'status' IN ('draft', 'submitted')) THEN
            IF v_version IS NOT NULL THEN
                v_new := v_new || jsonb_build_object('attribute_version_id', v_version);
            END IF;
        ELSIF v_old ? 'attribute_version_id' THEN
            v_new := v_new || jsonb_build_object('attribute_version_id', v_old -> 'attribute_version_id');
        END IF;

        v_out := v_out || jsonb_build_array(v_new);
    END LOOP;

    NEW.entries := v_out;
    RETURN NEW;
END;
$$;

-- Items come from the dictionary. An insert that names an existing framework and code is
-- left to ON CONFLICT.
CREATE OR REPLACE FUNCTION app.dict_guard_new_item()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    IF NEW.attribute_id IS NULL AND NOT EXISTS (
        SELECT 1 FROM public.data_items i WHERE i.framework = NEW.framework AND i.code = NEW.code
    ) THEN
        IF EXISTS (SELECT 1 FROM public.derived_values d WHERE d.code = NEW.code)
           OR EXISTS (
               SELECT 1
                 FROM public.format_mappings m
                 JOIN public.format_versions v ON v.id = m.format_version_id
                 JOIN public.formats f ON f.id = v.format_id
                WHERE m.code = NEW.code AND m.derived_value_id IS NOT NULL
                  AND v.status = 'published' AND v.is_current AND f.code = NEW.framework)
        THEN
            PERFORM app.dict_fail('calculated_value');
        END IF;
        PERFORM app.dict_fail('unknown_item');
    END IF;
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION app.dict_guard_delete()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_version uuid;
BEGIN
    -- Only nodes, mappings and formulas (with their versions and parameters) of a version
    -- that was never published can go.
    IF TG_TABLE_NAME IN ('framework_nodes', 'format_mappings', 'formulas') THEN
        v_version := OLD.format_version_id;
    ELSIF TG_TABLE_NAME = 'formula_versions' THEN
        SELECT f.format_version_id INTO v_version FROM public.formulas f WHERE f.id = OLD.formula_id;
    ELSIF TG_TABLE_NAME = 'formula_parameters' THEN
        SELECT f.format_version_id INTO v_version
          FROM public.formula_versions v JOIN public.formulas f ON f.id = v.formula_id
         WHERE v.id = OLD.formula_version_id;
    END IF;

    IF v_version IS NOT NULL THEN
        IF EXISTS (SELECT 1 FROM public.format_versions fv
                    WHERE fv.id = v_version AND fv.status = 'draft' AND fv.published_at IS NULL) THEN
            RETURN OLD;
        END IF;
        IF TG_TABLE_NAME IN ('framework_nodes', 'format_mappings') THEN
            PERFORM app.dict_fail('format_version_locked');
        END IF;
    END IF;
    PERFORM app.dict_fail('delete_not_allowed');
    RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION app.dict_guard_immutable()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    PERFORM app.dict_fail('bad_request', 'Saved versions cannot be changed.');
    RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION app.dict_guard_code()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    IF NEW.code IS DISTINCT FROM OLD.code THEN
        IF TG_TABLE_NAME = 'attributes' THEN
            IF EXISTS (SELECT 1 FROM public.data_items i WHERE i.attribute_id = OLD.id AND i.entries <> '[]') THEN
                PERFORM app.dict_fail('code_locked');
            END IF;
        ELSE
            PERFORM app.dict_fail('code_locked');
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

-- Attributes and derived values share one set of codes. The lock on the code makes a second
-- writer of the same code wait, then see the first one's row.
CREATE OR REPLACE FUNCTION app.dict_guard_code_space()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_taken boolean;
BEGIN
    IF TG_OP = 'UPDATE' THEN
        IF NEW.code IS NOT DISTINCT FROM OLD.code THEN
            RETURN NEW;
        END IF;
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('public.dictionary_code:' || NEW.code, 0));
    IF TG_TABLE_NAME = 'attributes' THEN
        v_taken := EXISTS (SELECT 1 FROM public.derived_values d WHERE d.code = NEW.code);
    ELSE
        v_taken := EXISTS (SELECT 1 FROM public.attributes a WHERE a.code = NEW.code);
    END IF;
    IF v_taken THEN
        PERFORM app.dict_fail('duplicate_code');
    END IF;
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION app.dict_guard_unit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    IF NOT NEW.derived_only
       AND lower(btrim(NEW.code)) IN ('%', 'percent', 'percentage', 'ratio', 'rupees per student') THEN
        PERFORM app.dict_fail('unit_not_allowed');
    END IF;
    IF TG_OP = 'INSERT' THEN
        RETURN NEW;
    END IF;
    IF NEW.derived_only IS DISTINCT FROM OLD.derived_only THEN
        PERFORM app.dict_fail('code_locked');
    END IF;
    IF NEW.code IS DISTINCT FROM OLD.code
       AND (EXISTS (SELECT 1 FROM public.attribute_versions v WHERE v.unit_id = OLD.id)
            OR EXISTS (SELECT 1 FROM public.derived_value_versions v WHERE v.unit_id = OLD.id))
    THEN
        PERFORM app.dict_fail('code_locked');
    END IF;
    RETURN NEW;
END;
$$;

-- No percent or ratio attributes, and no other unit or type once values exist.
CREATE OR REPLACE FUNCTION app.dict_guard_attribute_unit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    IF EXISTS (SELECT 1 FROM public.units u WHERE u.id = NEW.unit_id AND (u.derived_only OR NOT u.active)) THEN
        PERFORM app.dict_fail('unit_not_allowed');
    END IF;
    IF EXISTS (SELECT 1 FROM public.data_items i WHERE i.attribute_id = NEW.attribute_id AND i.entries <> '[]')
       AND EXISTS (
           SELECT 1
             FROM (SELECT v.unit_id, v.value_type FROM public.attribute_versions v
                    WHERE v.attribute_id = NEW.attribute_id ORDER BY v.version_no DESC LIMIT 1) last
            WHERE (last.unit_id, last.value_type) IS DISTINCT FROM (NEW.unit_id, NEW.value_type))
    THEN
        PERFORM app.dict_fail('unit_locked');
    END IF;
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION app.dict_guard_format_version()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    IF OLD.status <> 'draft' AND (
           (NEW.format_id, NEW.edition, NEW.college_category, NEW.revision, NEW.copied_from, NEW.published_at)
           IS DISTINCT FROM (OLD.format_id, OLD.edition, OLD.college_category, OLD.revision, OLD.copied_from, OLD.published_at)
           OR NEW.status = 'draft'
           OR (OLD.status = 'retired' AND NEW.status <> 'retired'))
    THEN
        PERFORM app.dict_fail('format_version_locked');
    END IF;
    RETURN NEW;
END;
$$;

-- The tree and mapping list of a published or retired version are frozen.
CREATE OR REPLACE FUNCTION app.dict_guard_frozen()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    IF EXISTS (SELECT 1 FROM public.format_versions fv
                WHERE fv.status <> 'draft'
                  AND (fv.id = NEW.format_version_id
                       OR (TG_OP = 'UPDATE' AND fv.id = OLD.format_version_id))) THEN
        PERFORM app.dict_fail('format_version_locked');
    END IF;
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION app.dict_guard_node_level()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    IF (NEW.parent_id IS NOT NULL AND NOT EXISTS (
            SELECT 1 FROM public.framework_nodes p
             WHERE p.id = NEW.parent_id AND p.format_version_id = NEW.format_version_id AND p.level = NEW.level - 1))
       OR EXISTS (SELECT 1 FROM public.framework_nodes c WHERE c.parent_id = NEW.id AND c.level <> NEW.level + 1)
    THEN
        PERFORM app.dict_fail('invalid_tree');
    END IF;
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION app.dict_guard_score_node()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    IF NEW.score_node_id IS NOT NULL AND NOT EXISTS (
        SELECT 1
          FROM public.formula_versions v
          JOIN public.formulas f ON f.id = v.formula_id
          JOIN public.framework_nodes n ON n.format_version_id = f.format_version_id
         WHERE v.id = NEW.formula_version_id AND n.id = NEW.score_node_id
    ) THEN
        PERFORM app.dict_fail('unknown_parameter');
    END IF;
    RETURN NEW;
END;
$$;

-- Every write to the dictionary is logged. The argument is the thing the row belongs to.
-- No entered values and nothing about people, except the college profile's own old and new.
-- The fields that differ between two rows, as {"old": ..., "new": ...} for activity_log.
CREATE OR REPLACE FUNCTION app.dict_diff(p_old jsonb, p_new jsonb)
RETURNS jsonb
LANGUAGE sql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
    SELECT jsonb_build_object(
               'old', COALESCE(jsonb_object_agg(n.key, p_old -> n.key), '{}'),
               'new', COALESCE(jsonb_object_agg(n.key, n.value), '{}'))
      FROM jsonb_each(p_new) n
     WHERE n.key NOT IN ('id', 'entries', 'created_at', 'created_by', 'updated_at', 'updated_by')
       AND n.value IS DISTINCT FROM p_old -> n.key
$$;

CREATE OR REPLACE FUNCTION app.dict_log()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_thing   text := TG_ARGV[0];
    v_new     jsonb := CASE WHEN TG_OP <> 'DELETE' THEN to_jsonb(NEW) END;
    v_old     jsonb := CASE WHEN TG_OP <> 'INSERT' THEN to_jsonb(OLD) END;
    v_row     jsonb;
    v_prev    jsonb;
    v_changed text[] := '{}';
    v_verb    text;
    v_target  text;
    v_detail  jsonb;
    v_skip    text[] := ARRAY['id', 'created_at', 'created_by', 'updated_at', 'updated_by'];
BEGIN
    v_row := COALESCE(v_new, v_old);
    v_target := v_row ->> 'id';
    IF TG_OP = 'UPDATE' THEN
        SELECT COALESCE(array_agg(n.key ORDER BY n.key), '{}') INTO v_changed
          FROM jsonb_each(v_new) n
         WHERE n.key <> ALL (v_skip) AND n.value IS DISTINCT FROM v_old -> n.key;
        IF cardinality(v_changed) = 0 THEN
            RETURN NULL; -- only the time of the last change moved; what changed has its own row
        END IF;
    END IF;
    v_verb := CASE TG_OP WHEN 'INSERT' THEN 'created' WHEN 'DELETE' THEN 'deleted' ELSE 'updated' END;
    IF TG_OP = 'UPDATE' AND 'active' = ANY (v_changed) THEN
        v_verb := CASE WHEN (v_new ->> 'active')::boolean THEN 'reactivated' ELSE 'deactivated' END;
    ELSIF TG_OP = 'UPDATE' AND 'code' = ANY (v_changed) AND v_thing = 'attribute' THEN
        v_verb := 'code_changed';
    END IF;

    v_detail := jsonb_strip_nulls(jsonb_build_object(
        'code', v_row -> 'code', 'name', v_row -> 'name', 'symbol', v_row -> 'symbol',
        'version_no', v_row -> 'version_no', 'changed', to_jsonb(v_changed)));
    IF v_verb = 'code_changed' THEN
        v_detail := v_detail || jsonb_build_object('old_code', v_old -> 'code');
    END IF;

    IF v_thing = 'college' THEN
        v_detail := jsonb_build_object('changed', to_jsonb(v_changed));
        IF TG_OP = 'INSERT' THEN
            v_detail := v_detail || jsonb_build_object('new', jsonb_strip_nulls(v_new - v_skip));
        END IF;
        IF 'category' = ANY (v_changed) OR (TG_OP = 'INSERT' AND v_new ->> 'category' IS NOT NULL) THEN
            v_verb := 'category_changed';
        END IF;
    ELSIF TG_TABLE_NAME = 'format_versions' THEN
        -- The history of a format: dictionary.format.version_added, .published, .retired.
        v_thing := 'format';
        v_target := v_row ->> 'format_id';
        v_verb := CASE
            WHEN TG_OP = 'INSERT' THEN 'version_added'
            WHEN v_new ->> 'status' <> v_old ->> 'status' THEN v_new ->> 'status'
            WHEN (v_new ->> 'is_current')::boolean THEN 'made_current'
            ELSE 'updated' END;
        v_detail := jsonb_build_object('format_version_id', v_row -> 'id', 'edition', v_row -> 'edition',
            'college_category', v_row -> 'college_category', 'version_no', v_row -> 'revision', 'changed', to_jsonb(v_changed));
    ELSIF TG_TABLE_NAME IN ('attribute_versions', 'derived_value_versions', 'formula_versions') THEN
        v_target := v_row ->> CASE TG_TABLE_NAME
            WHEN 'attribute_versions' THEN 'attribute_id'
            WHEN 'derived_value_versions' THEN 'derived_value_id'
            ELSE 'formula_id' END;
        IF TG_OP = 'INSERT' THEN
            v_verb := 'version_added';
            EXECUTE format('SELECT to_jsonb(t) FROM public.%I t WHERE t.%I = $1 AND t.version_no = $2', TG_TABLE_NAME,
                    CASE TG_TABLE_NAME WHEN 'attribute_versions' THEN 'attribute_id'
                                       WHEN 'derived_value_versions' THEN 'derived_value_id' ELSE 'formula_id' END)
               INTO v_prev USING v_target::uuid, (v_row ->> 'version_no')::integer - 1;
            IF v_prev IS NOT NULL THEN
                SELECT COALESCE(array_agg(n.key ORDER BY n.key), '{}') INTO v_changed
                  FROM jsonb_each(v_new) n
                 WHERE n.key <> ALL (v_skip || ARRAY['version_no', 'change_note']) AND n.value IS DISTINCT FROM v_prev -> n.key;
            END IF;
        END IF;
        EXECUTE format('SELECT to_jsonb(t.code) FROM public.%I t WHERE t.id = $1',
                CASE TG_TABLE_NAME WHEN 'attribute_versions' THEN 'attributes'
                                   WHEN 'derived_value_versions' THEN 'derived_values' ELSE 'formulas' END)
           INTO v_prev USING v_target::uuid;
        v_detail := jsonb_build_object('code', v_prev, 'version_no', v_row -> 'version_no', 'changed', to_jsonb(v_changed));
    END IF;

    -- A change in place keeps what it replaced; a delete keeps what it removed.
    IF TG_OP = 'UPDATE' THEN
        v_detail := v_detail || app.dict_diff(v_old, v_new);
    ELSIF TG_OP = 'DELETE' THEN
        v_detail := v_detail || jsonb_build_object('old', v_old - v_skip);
    END IF;

    INSERT INTO public.activity_log (actor_id, action, target_type, target_id, detail)
    VALUES (app.current_user_id(), 'dictionary.' || v_thing || '.' || v_verb, v_thing, v_target, v_detail);
    RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_data_items_dict_entries ON public.data_items;
CREATE TRIGGER trg_data_items_dict_entries
    BEFORE UPDATE OF entries ON public.data_items
    FOR EACH ROW EXECUTE FUNCTION app.dict_guard_entries();
DROP TRIGGER IF EXISTS trg_data_items_dict_new_item ON public.data_items;
CREATE TRIGGER trg_data_items_dict_new_item
    BEFORE INSERT ON public.data_items
    FOR EACH ROW EXECUTE FUNCTION app.dict_guard_new_item();

-- Delete and log triggers on every dictionary table.
DO $$
DECLARE
    r record;
BEGIN
    FOR r IN
        SELECT * FROM (VALUES
            ('college_profile', 'college'), ('units', 'unit'), ('attribute_groups', 'group'),
            ('attributes', 'attribute'), ('attribute_versions', 'attribute'),
            ('derived_values', 'derived_value'), ('derived_value_versions', 'derived_value'),
            ('derived_value_inputs', 'derived_value_input'),
            ('formats', 'format'), ('format_versions', 'format'),
            ('framework_nodes', 'node'), ('format_mappings', 'mapping'),
            ('formulas', 'formula'), ('formula_versions', 'formula'), ('formula_parameters', 'formula_parameter')
        ) AS x (tab, thing)
    LOOP
        EXECUTE format('DROP TRIGGER IF EXISTS trg_dict_delete ON public.%I', r.tab);
        EXECUTE format('CREATE TRIGGER trg_dict_delete BEFORE DELETE ON public.%I
                            FOR EACH ROW EXECUTE FUNCTION app.dict_guard_delete()', r.tab);
        EXECUTE format('DROP TRIGGER IF EXISTS trg_dict_log ON public.%I', r.tab);
        EXECUTE format('CREATE TRIGGER trg_dict_log AFTER INSERT OR UPDATE OR DELETE ON public.%I
                            FOR EACH ROW EXECUTE FUNCTION app.dict_log(%L)', r.tab, r.thing);
    END LOOP;

    FOR r IN SELECT unnest(ARRAY['attribute_versions', 'derived_value_versions', 'derived_value_inputs',
                                 'formula_versions', 'formula_parameters']) AS tab
    LOOP
        EXECUTE format('DROP TRIGGER IF EXISTS trg_dict_immutable ON public.%I', r.tab);
        EXECUTE format('CREATE TRIGGER trg_dict_immutable BEFORE UPDATE ON public.%I
                            FOR EACH ROW EXECUTE FUNCTION app.dict_guard_immutable()', r.tab);
    END LOOP;

    FOR r IN SELECT unnest(ARRAY['attributes', 'derived_values', 'formulas']) AS tab LOOP
        EXECUTE format('DROP TRIGGER IF EXISTS trg_dict_code ON public.%I', r.tab);
        EXECUTE format('CREATE TRIGGER trg_dict_code BEFORE UPDATE ON public.%I
                            FOR EACH ROW EXECUTE FUNCTION app.dict_guard_code()', r.tab);
    END LOOP;

    FOR r IN SELECT unnest(ARRAY['framework_nodes', 'format_mappings']) AS tab LOOP
        EXECUTE format('DROP TRIGGER IF EXISTS trg_dict_frozen ON public.%I', r.tab);
        EXECUTE format('CREATE TRIGGER trg_dict_frozen BEFORE INSERT OR UPDATE ON public.%I
                            FOR EACH ROW EXECUTE FUNCTION app.dict_guard_frozen()', r.tab);
    END LOOP;
END $$;

DROP TRIGGER IF EXISTS trg_dict_code_space ON public.attributes;
CREATE TRIGGER trg_dict_code_space BEFORE INSERT OR UPDATE ON public.attributes
    FOR EACH ROW EXECUTE FUNCTION app.dict_guard_code_space();
DROP TRIGGER IF EXISTS trg_dict_code_space ON public.derived_values;
CREATE TRIGGER trg_dict_code_space BEFORE INSERT OR UPDATE ON public.derived_values
    FOR EACH ROW EXECUTE FUNCTION app.dict_guard_code_space();

DROP TRIGGER IF EXISTS trg_dict_unit ON public.units;
CREATE TRIGGER trg_dict_unit BEFORE INSERT OR UPDATE ON public.units
    FOR EACH ROW EXECUTE FUNCTION app.dict_guard_unit();
DROP TRIGGER IF EXISTS trg_dict_attribute_unit ON public.attribute_versions;
CREATE TRIGGER trg_dict_attribute_unit BEFORE INSERT ON public.attribute_versions
    FOR EACH ROW EXECUTE FUNCTION app.dict_guard_attribute_unit();
DROP TRIGGER IF EXISTS trg_dict_format_version ON public.format_versions;
CREATE TRIGGER trg_dict_format_version BEFORE UPDATE ON public.format_versions
    FOR EACH ROW EXECUTE FUNCTION app.dict_guard_format_version();
DROP TRIGGER IF EXISTS trg_dict_node_level ON public.framework_nodes;
CREATE TRIGGER trg_dict_node_level BEFORE INSERT OR UPDATE ON public.framework_nodes
    FOR EACH ROW EXECUTE FUNCTION app.dict_guard_node_level();
DROP TRIGGER IF EXISTS trg_dict_score_node ON public.formula_parameters;
CREATE TRIGGER trg_dict_score_node BEFORE INSERT ON public.formula_parameters
    FOR EACH ROW EXECUTE FUNCTION app.dict_guard_score_node();

-- -----------------------------------------------------------------------------
-- 4. Writing (admin only)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.dict_save_college_profile(name text, aishe text, address text, category text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
#variable_conflict use_column
BEGIN
    PERFORM app.dict_assert_admin();
    INSERT INTO public.college_profile AS c (name, aishe_code, address, category, created_by, updated_by)
    VALUES (btrim(dict_save_college_profile.name), nullif(btrim(dict_save_college_profile.aishe), ''),
            nullif(btrim(dict_save_college_profile.address), ''), nullif(btrim(dict_save_college_profile.category), ''),
            app.current_user_id(), app.current_user_id())
    ON CONFLICT (id) DO UPDATE
        SET name = EXCLUDED.name, aishe_code = EXCLUDED.aishe_code, address = EXCLUDED.address,
            category = EXCLUDED.category, updated_at = now(), updated_by = EXCLUDED.updated_by
      WHERE (c.name, c.aishe_code, c.address, c.category)
            IS DISTINCT FROM (EXCLUDED.name, EXCLUDED.aishe_code, EXCLUDED.address, EXCLUDED.category);
EXCEPTION
    WHEN check_violation OR not_null_violation THEN
        PERFORM app.dict_fail('bad_request');
END;
$$;

CREATE OR REPLACE FUNCTION app.dict_save_unit(id uuid, code text, derived_only boolean, active boolean)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_id uuid;
BEGIN
    PERFORM app.dict_assert_admin();
    IF dict_save_unit.id IS NULL THEN
        INSERT INTO public.units AS u (code, derived_only, active, created_by)
        VALUES (btrim(dict_save_unit.code), COALESCE(dict_save_unit.derived_only, false),
                COALESCE(dict_save_unit.active, true), app.current_user_id())
        RETURNING u.id INTO v_id;
    ELSE
        UPDATE public.units AS u
           SET code = COALESCE(btrim(dict_save_unit.code), u.code),
               derived_only = COALESCE(dict_save_unit.derived_only, u.derived_only),
               active = COALESCE(dict_save_unit.active, u.active)
         WHERE u.id = dict_save_unit.id
        RETURNING u.id INTO v_id;
        IF v_id IS NULL THEN
            PERFORM app.dict_fail('not_found');
        END IF;
    END IF;
    RETURN v_id;
EXCEPTION
    WHEN unique_violation THEN
        PERFORM app.dict_fail('duplicate_code');
    WHEN check_violation OR not_null_violation THEN
        PERFORM app.dict_fail('bad_request');
END;
$$;

CREATE OR REPLACE FUNCTION app.dict_save_group(id uuid, name text, sort integer, active boolean)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_id uuid;
BEGIN
    PERFORM app.dict_assert_admin();
    IF dict_save_group.id IS NULL THEN
        INSERT INTO public.attribute_groups AS g (name, sort_order, active, created_by)
        VALUES (btrim(dict_save_group.name), COALESCE(dict_save_group.sort, 0),
                COALESCE(dict_save_group.active, true), app.current_user_id())
        RETURNING g.id INTO v_id;
    ELSE
        UPDATE public.attribute_groups AS g
           SET name = COALESCE(btrim(dict_save_group.name), g.name),
               sort_order = COALESCE(dict_save_group.sort, g.sort_order),
               active = COALESCE(dict_save_group.active, g.active)
         WHERE g.id = dict_save_group.id
        RETURNING g.id INTO v_id;
        IF v_id IS NULL THEN
            PERFORM app.dict_fail('not_found');
        END IF;
    END IF;
    RETURN v_id;
EXCEPTION
    WHEN unique_violation THEN
        PERFORM app.dict_fail('duplicate_code');
    WHEN check_violation OR not_null_violation THEN
        PERFORM app.dict_fail('bad_request');
END;
$$;

-- Internal: adds one attribute version. The caller has checked the admin and holds the lock.
CREATE OR REPLACE FUNCTION app.dict_put_attribute_version(p_attribute uuid, p_version integer, p_definition jsonb)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    d jsonb := p_definition;
BEGIN
    PERFORM app.dict_check_keys(d, ARRAY['name', 'definition', 'group_id', 'unit_id', 'value_type', 'min_value',
        'max_value', 'time_rule', 'source', 'evidence_required', 'not_confirmed_reason', 'change_note']);
    IF NOT EXISTS (SELECT 1 FROM public.units u WHERE u.id = (d ->> 'unit_id')::uuid)
       OR NOT EXISTS (SELECT 1 FROM public.attribute_groups g WHERE g.id = (d ->> 'group_id')::uuid) THEN
        PERFORM app.dict_fail('bad_request');
    END IF;
    INSERT INTO public.attribute_versions (attribute_id, version_no, name, definition, group_id, unit_id, value_type,
        min_value, max_value, time_rule, source, evidence_required, not_confirmed_reason, change_note, created_by)
    VALUES (p_attribute, p_version, btrim(d ->> 'name'), btrim(d ->> 'definition'), (d ->> 'group_id')::uuid,
        (d ->> 'unit_id')::uuid, d ->> 'value_type', (d ->> 'min_value')::numeric, (d ->> 'max_value')::numeric,
        d ->> 'time_rule', d ->> 'source', COALESCE((d ->> 'evidence_required')::boolean, false),
        nullif(btrim(d ->> 'not_confirmed_reason'), ''), COALESCE(d ->> 'change_note', ''), app.current_user_id());
EXCEPTION
    WHEN check_violation OR not_null_violation OR invalid_text_representation OR numeric_value_out_of_range THEN
        PERFORM app.dict_fail('bad_request');
END;
$$;

CREATE OR REPLACE FUNCTION app.dict_create_attribute(code text, definition jsonb)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_id    uuid;
    v_item  public.data_items%ROWTYPE;
    v_title text;
    v_unit  text;
    v_new   uuid;
BEGIN
    PERFORM app.dict_assert_admin();
    IF dict_create_attribute.code IS NULL OR dict_create_attribute.code !~ '^[A-Z0-9_]{3,32}$' THEN
        PERFORM app.dict_fail('invalid_code');
    END IF;
    BEGIN
        INSERT INTO public.attributes AS a (code, created_by)
        VALUES (dict_create_attribute.code, app.current_user_id())
        RETURNING a.id INTO v_id;
    EXCEPTION WHEN unique_violation THEN
        PERFORM app.dict_fail('duplicate_code');
    END;
    PERFORM app.dict_put_attribute_version(v_id, 1, dict_create_attribute.definition);

    SELECT v.name, u.code INTO v_title, v_unit
      FROM public.attribute_versions v JOIN public.units u ON u.id = v.unit_id
     WHERE v.attribute_id = v_id;

    SELECT i.* INTO v_item FROM public.data_items i
     WHERE i.framework = 'DICTIONARY' AND i.code = dict_create_attribute.code FOR UPDATE;
    IF NOT FOUND THEN
        INSERT INTO public.data_items AS i (framework, code, title, unit, attribute_id)
        VALUES ('DICTIONARY', dict_create_attribute.code, v_title, v_unit, v_id)
        RETURNING i.id INTO v_new;
        PERFORM app.log_activity('dictionary.data_item.created', 'data_item', v_new::text,
            jsonb_build_object('attribute_id', v_id));
    ELSIF v_item.attribute_id IS NULL AND v_item.entries = '[]' THEN
        -- Left over from a renamed, moved or removed link. A new attribute has no owner.
        UPDATE public.data_items i
           SET attribute_id = v_id, title = v_title, unit = v_unit, active = true,
               owners = COALESCE((
                   SELECT jsonb_agg(CASE WHEN a.j ->> 'revoked_at' IS NULL
                                          AND COALESCE((a.j ->> 'ends_on')::date, 'infinity') >= app.today()
                                         THEN a.j || jsonb_build_object('revoked_at', now()) ELSE a.j END ORDER BY a.n)
                     FROM jsonb_array_elements(i.owners) WITH ORDINALITY AS a (j, n)), '[]')
         WHERE i.id = v_item.id;
        PERFORM app.log_activity('dictionary.data_item.relinked', 'data_item', v_item.id::text,
            jsonb_build_object('attribute_id', v_id) || (
                SELECT app.dict_diff(to_jsonb(v_item) - 'owners', to_jsonb(i) - 'owners')
                  FROM public.data_items i WHERE i.id = v_item.id));
        -- Ending someone's assignment is a write of its own.
        IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_item.owners) AS a (j)
                    WHERE a.j ->> 'revoked_at' IS NULL
                      AND COALESCE((a.j ->> 'ends_on')::date, 'infinity') >= app.today()) THEN
            PERFORM app.log_activity('ownership.ended', 'data_item', v_item.id::text, jsonb_build_object('ended', (
                SELECT jsonb_agg(jsonb_build_object('user_id', a.j -> 'user_id', 'kind', a.j -> 'kind',
                           'starts_on', a.j -> 'starts_on', 'ends_on', a.j -> 'ends_on'))
                  FROM jsonb_array_elements(v_item.owners) AS a (j)
                 WHERE a.j ->> 'revoked_at' IS NULL
                   AND COALESCE((a.j ->> 'ends_on')::date, 'infinity') >= app.today())));
        END IF;
    ELSE
        PERFORM app.dict_fail('duplicate_code');
    END IF;
    RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION app.dict_add_attribute_version(id uuid, expected_version integer, definition jsonb)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_version integer;
BEGIN
    PERFORM app.dict_assert_admin();
    PERFORM 1 FROM public.attributes a WHERE a.id = dict_add_attribute_version.id FOR NO KEY UPDATE;
    IF NOT FOUND THEN
        PERFORM app.dict_fail('not_found');
    END IF;
    SELECT max(v.version_no) INTO v_version FROM public.attribute_versions v
     WHERE v.attribute_id = dict_add_attribute_version.id;
    IF v_version IS DISTINCT FROM dict_add_attribute_version.expected_version THEN
        PERFORM app.dict_fail('version_conflict');
    END IF;
    v_version := v_version + 1;
    -- Waits for a running save, so the unit and type lock sees its value.
    PERFORM 1 FROM public.data_items i WHERE i.attribute_id = dict_add_attribute_version.id FOR UPDATE;
    PERFORM app.dict_put_attribute_version(dict_add_attribute_version.id, v_version, dict_add_attribute_version.definition);

    UPDATE public.attributes a SET updated_at = now() WHERE a.id = dict_add_attribute_version.id;
    WITH changed AS (
        UPDATE public.data_items i
           SET title = v.name, unit = u.code
          FROM public.attribute_versions v JOIN public.units u ON u.id = v.unit_id,
               public.data_items o
         WHERE i.attribute_id = dict_add_attribute_version.id AND i.framework = 'DICTIONARY'
           AND v.attribute_id = i.attribute_id AND v.version_no = v_version
           AND o.id = i.id
           AND (i.title, i.unit) IS DISTINCT FROM (v.name, u.code)
        RETURNING i.id, app.dict_diff(jsonb_build_object('title', o.title, 'unit', o.unit),
                                      jsonb_build_object('title', i.title, 'unit', i.unit)) AS diff
    )
    INSERT INTO public.activity_log (actor_id, action, target_type, target_id, detail)
    SELECT app.current_user_id(), 'dictionary.data_item.updated', 'data_item', changed.id::text,
           jsonb_build_object('attribute_id', dict_add_attribute_version.id) || changed.diff
      FROM changed;
    RETURN v_version;
END;
$$;

CREATE OR REPLACE FUNCTION app.dict_rename_attribute_code(id uuid, code text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_code text;
BEGIN
    PERFORM app.dict_assert_admin();
    IF dict_rename_attribute_code.code IS NULL OR dict_rename_attribute_code.code !~ '^[A-Z0-9_]{3,32}$' THEN
        PERFORM app.dict_fail('invalid_code');
    END IF;
    SELECT a.code INTO v_code FROM public.attributes a WHERE a.id = dict_rename_attribute_code.id FOR UPDATE;
    IF NOT FOUND THEN
        PERFORM app.dict_fail('not_found');
    END IF;
    IF v_code = dict_rename_attribute_code.code THEN
        RETURN;
    END IF;
    -- Waits for a running save, so the check below sees its value.
    PERFORM 1 FROM public.data_items i WHERE i.attribute_id = dict_rename_attribute_code.id FOR UPDATE;
    UPDATE public.attributes a SET code = dict_rename_attribute_code.code, updated_at = now()
     WHERE a.id = dict_rename_attribute_code.id;
    WITH changed AS (
        UPDATE public.data_items i SET code = dict_rename_attribute_code.code
         WHERE i.attribute_id = dict_rename_attribute_code.id AND i.framework = 'DICTIONARY'
        RETURNING i.id
    )
    INSERT INTO public.activity_log (actor_id, action, target_type, target_id, detail)
    SELECT app.current_user_id(), 'dictionary.data_item.code_changed', 'data_item', changed.id::text,
           jsonb_build_object('attribute_id', dict_rename_attribute_code.id,
               'old', jsonb_build_object('code', v_code),
               'new', jsonb_build_object('code', dict_rename_attribute_code.code))
      FROM changed;
EXCEPTION
    WHEN unique_violation THEN
        PERFORM app.dict_fail('duplicate_code');
END;
$$;

CREATE OR REPLACE FUNCTION app.dict_set_attribute_active(id uuid, active boolean)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    PERFORM app.dict_assert_admin();
    IF dict_set_attribute_active.active IS NULL THEN
        PERFORM app.dict_fail('bad_request');
    END IF;
    UPDATE public.attributes a SET active = dict_set_attribute_active.active, updated_at = now()
     WHERE a.id = dict_set_attribute_active.id;
    IF NOT FOUND THEN
        PERFORM app.dict_fail('not_found');
    END IF;
END;
$$;

CREATE OR REPLACE FUNCTION app.dict_save_derived(
    id uuid, code text, expected_version integer, definition jsonb, inputs jsonb)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    d         jsonb := dict_save_derived.definition;
    v_id      uuid := dict_save_derived.id;
    v_code    text;
    v_version integer := 1;
    v_vid     uuid;
    v_input   jsonb;
    v_n       bigint;
    v_attr    uuid;
    v_derived uuid;
    v_active  boolean;
    v_symbols text[] := '{}';
    v_targets uuid[] := '{}';
BEGIN
    PERFORM app.dict_assert_admin();
    -- One at a time, so that two saves cannot close a circle between them.
    PERFORM pg_advisory_xact_lock(hashtextextended('public.derived_values', 0));

    PERFORM app.dict_check_keys(d, ARRAY['name', 'formula_text', 'unit_id', 'time_rule', 'not_confirmed_reason', 'change_note']);
    IF jsonb_typeof(dict_save_derived.inputs) IS DISTINCT FROM 'array' THEN
        PERFORM app.dict_fail('bad_request');
    END IF;

    IF v_id IS NULL THEN
        IF dict_save_derived.code IS NULL OR dict_save_derived.code !~ '^[A-Z0-9_]{3,32}$' THEN
            PERFORM app.dict_fail('invalid_code');
        END IF;
        BEGIN
            INSERT INTO public.derived_values AS x (code, created_by)
            VALUES (dict_save_derived.code, app.current_user_id())
            RETURNING x.id INTO v_id;
        EXCEPTION WHEN unique_violation THEN
            PERFORM app.dict_fail('duplicate_code');
        END;
    ELSE
        SELECT x.code INTO v_code FROM public.derived_values x WHERE x.id = v_id FOR NO KEY UPDATE;
        IF NOT FOUND THEN
            PERFORM app.dict_fail('not_found');
        END IF;
        IF dict_save_derived.code <> v_code THEN
            PERFORM app.dict_fail('code_locked');
        END IF;
        SELECT max(v.version_no) INTO v_version FROM public.derived_value_versions v WHERE v.derived_value_id = v_id;
        IF v_version IS DISTINCT FROM dict_save_derived.expected_version THEN
            PERFORM app.dict_fail('version_conflict');
        END IF;
        v_version := v_version + 1;
        UPDATE public.derived_values x SET updated_at = now() WHERE x.id = v_id;
    END IF;

    SELECT u.active INTO v_active FROM public.units u WHERE u.id = (d ->> 'unit_id')::uuid;
    IF NOT FOUND THEN
        PERFORM app.dict_fail('bad_request');
    ELSIF NOT v_active THEN
        PERFORM app.dict_fail('unit_not_allowed');
    END IF;

    -- The inputs are checked before anything of the version is written.
    FOR v_input IN SELECT e.j FROM jsonb_array_elements(dict_save_derived.inputs) WITH ORDINALITY AS e (j, n) ORDER BY e.n
    LOOP
        PERFORM app.dict_check_keys(v_input, ARRAY['symbol', 'attribute_id', 'input_derived_id', 'time_rule']);
        v_attr := (v_input ->> 'attribute_id')::uuid;
        v_derived := (v_input ->> 'input_derived_id')::uuid;
        IF num_nonnulls(v_attr, v_derived) <> 1 THEN
            PERFORM app.dict_fail('bad_request');
        END IF;
        IF v_derived = v_id THEN
            PERFORM app.dict_fail('circular_dependency');
        END IF;
        IF v_attr IS NOT NULL THEN
            SELECT a.active INTO v_active FROM public.attributes a WHERE a.id = v_attr;
        ELSE
            SELECT x.active INTO v_active FROM public.derived_values x WHERE x.id = v_derived;
        END IF;
        IF NOT FOUND THEN
            PERFORM app.dict_fail('unknown_parameter');
        ELSIF NOT v_active THEN
            PERFORM app.dict_fail('inactive_parameter');
        END IF;
        IF v_input ->> 'symbol' = ANY (v_symbols) THEN
            PERFORM app.dict_fail('duplicate_symbol');
        END IF;
        v_symbols := v_symbols || (v_input ->> 'symbol');
        IF v_derived IS NOT NULL THEN
            v_targets := v_targets || v_derived;
        END IF;
    END LOOP;

    -- Follow the current inputs of every input: coming back to this value is a circle.
    IF EXISTS (
        WITH RECURSIVE current_version AS (
            SELECT DISTINCT ON (v.derived_value_id) v.derived_value_id, v.id
              FROM public.derived_value_versions v ORDER BY v.derived_value_id, v.version_no DESC
        ),
        uses AS (
            SELECT unnest(v_targets) AS target
            UNION
            SELECT i.input_derived_id
              FROM uses u
              JOIN current_version c ON c.derived_value_id = u.target
              JOIN public.derived_value_inputs i ON i.version_id = c.id
             WHERE i.input_derived_id IS NOT NULL
        )
        SELECT 1 FROM uses WHERE uses.target = v_id
    ) THEN
        PERFORM app.dict_fail('circular_dependency');
    END IF;

    INSERT INTO public.derived_value_versions AS v (derived_value_id, version_no, name, formula_text, unit_id,
        time_rule, not_confirmed_reason, change_note, created_by)
    VALUES (v_id, v_version, btrim(d ->> 'name'), btrim(d ->> 'formula_text'), (d ->> 'unit_id')::uuid,
        d ->> 'time_rule', nullif(btrim(d ->> 'not_confirmed_reason'), ''), COALESCE(d ->> 'change_note', ''),
        app.current_user_id())
    RETURNING v.id INTO v_vid;

    FOR v_input, v_n IN SELECT e.j, e.n FROM jsonb_array_elements(dict_save_derived.inputs) WITH ORDINALITY AS e (j, n)
    LOOP
        INSERT INTO public.derived_value_inputs (version_id, symbol, attribute_id, input_derived_id, time_rule, sort_order, created_by)
        VALUES (v_vid, v_input ->> 'symbol', (v_input ->> 'attribute_id')::uuid, (v_input ->> 'input_derived_id')::uuid,
                v_input ->> 'time_rule', v_n - 1, app.current_user_id());
    END LOOP;
    RETURN v_id;
EXCEPTION
    WHEN check_violation OR not_null_violation OR invalid_text_representation THEN
        PERFORM app.dict_fail('bad_request');
END;
$$;

CREATE OR REPLACE FUNCTION app.dict_set_derived_active(id uuid, active boolean)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    PERFORM app.dict_assert_admin();
    IF dict_set_derived_active.active IS NULL THEN
        PERFORM app.dict_fail('bad_request');
    END IF;
    UPDATE public.derived_values x SET active = dict_set_derived_active.active, updated_at = now()
     WHERE x.id = dict_set_derived_active.id;
    IF NOT FOUND THEN
        PERFORM app.dict_fail('not_found');
    END IF;
END;
$$;

CREATE OR REPLACE FUNCTION app.dict_save_format(id uuid, code text, name text, active boolean)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_id   uuid;
    v_code text;
BEGIN
    PERFORM app.dict_assert_admin();
    IF dict_save_format.id IS NULL THEN
        INSERT INTO public.formats AS f (code, name, active, created_by)
        VALUES (btrim(dict_save_format.code), btrim(dict_save_format.name),
                COALESCE(dict_save_format.active, true), app.current_user_id())
        RETURNING f.id INTO v_id;
    ELSE
        SELECT f.code INTO v_code FROM public.formats f WHERE f.id = dict_save_format.id FOR NO KEY UPDATE;
        IF NOT FOUND THEN
            PERFORM app.dict_fail('not_found');
        END IF;
        IF dict_save_format.code <> v_code THEN
            PERFORM app.dict_fail('code_locked');
        END IF;
        UPDATE public.formats AS f
           SET name = COALESCE(btrim(dict_save_format.name), f.name),
               active = COALESCE(dict_save_format.active, f.active)
         WHERE f.id = dict_save_format.id;
        v_id := dict_save_format.id;
    END IF;
    RETURN v_id;
EXCEPTION
    WHEN unique_violation THEN
        PERFORM app.dict_fail('duplicate_code');
    WHEN check_violation OR not_null_violation THEN
        PERFORM app.dict_fail('bad_request');
END;
$$;

-- A new draft, empty or a copy of another version of the same format: tree, mappings and
-- the current version of each formula.
CREATE OR REPLACE FUNCTION app.dict_create_format_version(format uuid, edition text, category text, copy_from uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_edition text := btrim(dict_create_format_version.edition);
    v_id      uuid;
    v_map     jsonb;
    r         record;
    v_formula uuid;
    v_version uuid;
BEGIN
    PERFORM app.dict_assert_admin();
    PERFORM 1 FROM public.formats f WHERE f.id = dict_create_format_version.format FOR NO KEY UPDATE;
    IF NOT FOUND THEN
        PERFORM app.dict_fail('not_found');
    END IF;
    IF dict_create_format_version.copy_from IS NOT NULL THEN
        PERFORM 1 FROM public.format_versions fv
          WHERE fv.id = dict_create_format_version.copy_from AND fv.format_id = dict_create_format_version.format
            FOR SHARE;
        IF NOT FOUND THEN
            PERFORM app.dict_fail('not_found');
        END IF;
    END IF;

    INSERT INTO public.format_versions AS fv (format_id, edition, college_category, revision, copied_from, created_by)
    VALUES (dict_create_format_version.format, v_edition, dict_create_format_version.category,
            (SELECT COALESCE(max(x.revision), 0) + 1 FROM public.format_versions x
              WHERE x.format_id = dict_create_format_version.format AND x.edition = v_edition
                AND x.college_category = dict_create_format_version.category),
            dict_create_format_version.copy_from, app.current_user_id())
    RETURNING fv.id INTO v_id;

    IF dict_create_format_version.copy_from IS NULL THEN
        RETURN v_id;
    END IF;

    -- Old node id to new node id.
    SELECT COALESCE(jsonb_object_agg(n.id, gen_random_uuid()), '{}') INTO v_map
      FROM public.framework_nodes n WHERE n.format_version_id = dict_create_format_version.copy_from;
    FOR r IN SELECT n.* FROM public.framework_nodes n
              WHERE n.format_version_id = dict_create_format_version.copy_from ORDER BY n.level, n.sort_order, n.code
    LOOP
        INSERT INTO public.framework_nodes (id, format_version_id, parent_id, level, code, title, marks, weight,
            metric_type, sort_order, not_confirmed_reason, created_by)
        VALUES ((v_map ->> r.id::text)::uuid, v_id, (v_map ->> r.parent_id::text)::uuid, r.level, r.code, r.title,
            r.marks, r.weight, r.metric_type, r.sort_order, r.not_confirmed_reason, app.current_user_id());
    END LOOP;

    INSERT INTO public.format_mappings (format_version_id, attribute_id, derived_value_id, node_id, code, note, created_by)
    SELECT v_id, m.attribute_id, m.derived_value_id, (v_map ->> m.node_id::text)::uuid, m.code, m.note, app.current_user_id()
      FROM public.format_mappings m WHERE m.format_version_id = dict_create_format_version.copy_from;

    FOR r IN SELECT f.* FROM public.formulas f
              WHERE f.format_version_id = dict_create_format_version.copy_from ORDER BY f.code
    LOOP
        INSERT INTO public.formulas AS f (format_version_id, code, node_id, active, created_by)
        VALUES (v_id, r.code, (v_map ->> r.node_id::text)::uuid, r.active, app.current_user_id())
        RETURNING f.id INTO v_formula;

        INSERT INTO public.formula_versions AS v (formula_id, version_no, name, result_label, description,
            formula_text, not_confirmed_reason, change_note, created_by)
        SELECT v_formula, 1, o.name, o.result_label, o.description, o.formula_text, o.not_confirmed_reason,
               o.change_note, app.current_user_id()
          FROM public.formula_versions o WHERE o.formula_id = r.id ORDER BY o.version_no DESC LIMIT 1
        RETURNING v.id INTO v_version;

        INSERT INTO public.formula_parameters (formula_version_id, symbol, attribute_id, derived_value_id,
            score_node_id, time_rule, sort_order, created_by)
        SELECT v_version, p.symbol, p.attribute_id, p.derived_value_id, (v_map ->> p.score_node_id::text)::uuid,
               p.time_rule, p.sort_order, app.current_user_id()
          FROM public.formula_parameters p
         WHERE p.formula_version_id = (SELECT o.id FROM public.formula_versions o
                                        WHERE o.formula_id = r.id ORDER BY o.version_no DESC LIMIT 1);
    END LOOP;
    RETURN v_id;
EXCEPTION
    WHEN unique_violation THEN
        PERFORM app.dict_fail('duplicate_code');
    WHEN check_violation OR not_null_violation THEN
        PERFORM app.dict_fail('bad_request');
END;
$$;

-- Internal: locks a format version and refuses unless it is a draft.
CREATE OR REPLACE FUNCTION app.dict_lock_draft(p_version uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_status text;
BEGIN
    SELECT fv.status INTO v_status FROM public.format_versions fv WHERE fv.id = p_version FOR NO KEY UPDATE;
    IF NOT FOUND THEN
        PERFORM app.dict_fail('not_found');
    ELSIF v_status <> 'draft' THEN
        PERFORM app.dict_fail('format_version_locked');
    END IF;
END;
$$;

CREATE OR REPLACE FUNCTION app.dict_save_node(version uuid, id uuid, node jsonb)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    d        jsonb := dict_save_node.node;
    v_id     uuid := dict_save_node.id;
    v_parent uuid;
    v_level  smallint;
BEGIN
    PERFORM app.dict_assert_admin();
    PERFORM app.dict_lock_draft(dict_save_node.version);
    PERFORM app.dict_check_keys(d, ARRAY['parent_id', 'level', 'code', 'title', 'marks', 'weight', 'metric_type',
        'sort_order', 'not_confirmed_reason']);
    v_parent := (d ->> 'parent_id')::uuid;
    v_level := (d ->> 'level')::smallint;

    -- The same rules as the constraints, so the answer says what is wrong.
    IF v_level IS NULL OR v_level NOT BETWEEN 1 AND 3
       OR (v_level = 1) <> (v_parent IS NULL)
       OR (v_level < 3 AND d ->> 'marks' IS NULL)
       OR (v_level = 3 AND d ->> 'metric_type' IS NULL)
       OR (v_level <> 1 AND d ->> 'weight' IS NOT NULL)
    THEN
        PERFORM app.dict_fail('invalid_tree');
    END IF;
    IF v_parent IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.framework_nodes n
            WHERE n.id = v_parent AND n.format_version_id = dict_save_node.version) THEN
        PERFORM app.dict_fail('not_found');
    END IF;

    IF v_id IS NULL THEN
        INSERT INTO public.framework_nodes AS n (format_version_id, parent_id, level, code, title, marks, weight,
            metric_type, sort_order, not_confirmed_reason, created_by)
        VALUES (dict_save_node.version, v_parent, v_level, btrim(d ->> 'code'), btrim(d ->> 'title'),
            (d ->> 'marks')::numeric, (d ->> 'weight')::numeric, d ->> 'metric_type',
            COALESCE((d ->> 'sort_order')::integer, 0), nullif(btrim(d ->> 'not_confirmed_reason'), ''), app.current_user_id())
        RETURNING n.id INTO v_id;
    ELSE
        UPDATE public.framework_nodes n
           SET parent_id = v_parent, level = v_level, code = btrim(d ->> 'code'), title = btrim(d ->> 'title'),
               marks = (d ->> 'marks')::numeric, weight = (d ->> 'weight')::numeric, metric_type = d ->> 'metric_type',
               sort_order = COALESCE((d ->> 'sort_order')::integer, 0),
               not_confirmed_reason = nullif(btrim(d ->> 'not_confirmed_reason'), '')
         WHERE n.id = v_id AND n.format_version_id = dict_save_node.version;
        IF NOT FOUND THEN
            PERFORM app.dict_fail('not_found');
        END IF;
    END IF;
    RETURN v_id;
EXCEPTION
    WHEN unique_violation THEN
        PERFORM app.dict_fail('duplicate_code');
    WHEN check_violation OR not_null_violation OR invalid_text_representation OR numeric_value_out_of_range THEN
        PERFORM app.dict_fail('bad_request');
END;
$$;

CREATE OR REPLACE FUNCTION app.dict_delete_draft_node(id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_version uuid;
BEGIN
    PERFORM app.dict_assert_admin();
    SELECT n.format_version_id INTO v_version FROM public.framework_nodes n WHERE n.id = dict_delete_draft_node.id;
    IF NOT FOUND THEN
        PERFORM app.dict_fail('not_found');
    END IF;
    PERFORM app.dict_lock_draft(v_version);
    DELETE FROM public.framework_nodes n WHERE n.id = dict_delete_draft_node.id;
EXCEPTION
    -- Something still points at it: a child, a mapping, a formula or a parameter.
    WHEN foreign_key_violation THEN
        PERFORM app.dict_fail('delete_not_allowed');
END;
$$;

CREATE OR REPLACE FUNCTION app.dict_save_mappings(version uuid, mappings jsonb)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    m         jsonb;
    v_attr    uuid;
    v_derived uuid;
    v_node    uuid;
    v_count   integer := 0;
BEGIN
    PERFORM app.dict_assert_admin();
    PERFORM app.dict_lock_draft(dict_save_mappings.version);
    IF jsonb_typeof(dict_save_mappings.mappings) IS DISTINCT FROM 'array' THEN
        PERFORM app.dict_fail('bad_request');
    END IF;

    DELETE FROM public.format_mappings x WHERE x.format_version_id = dict_save_mappings.version;

    FOR m IN SELECT e.j FROM jsonb_array_elements(dict_save_mappings.mappings) WITH ORDINALITY AS e (j, n) ORDER BY e.n
    LOOP
        PERFORM app.dict_check_keys(m, ARRAY['attribute_id', 'derived_value_id', 'node_id', 'code', 'note']);
        v_attr := (m ->> 'attribute_id')::uuid;
        v_derived := (m ->> 'derived_value_id')::uuid;
        v_node := (m ->> 'node_id')::uuid;
        IF num_nonnulls(v_attr, v_derived) <> 1 THEN
            PERFORM app.dict_fail('bad_request');
        END IF;
        IF (v_attr IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.attributes a WHERE a.id = v_attr))
           OR (v_derived IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.derived_values d WHERE d.id = v_derived))
           OR (v_node IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.framework_nodes n
                   WHERE n.id = v_node AND n.format_version_id = dict_save_mappings.version))
        THEN
            PERFORM app.dict_fail('not_found');
        END IF;
        INSERT INTO public.format_mappings (format_version_id, attribute_id, derived_value_id, node_id, code, note, created_by)
        VALUES (dict_save_mappings.version, v_attr, v_derived, v_node, btrim(m ->> 'code'), COALESCE(m ->> 'note', ''),
                app.current_user_id());
        v_count := v_count + 1;
    END LOOP;
    RETURN v_count;
EXCEPTION
    WHEN unique_violation THEN
        PERFORM app.dict_fail('duplicate_mapping');
    WHEN check_violation OR not_null_violation OR invalid_text_representation THEN
        PERFORM app.dict_fail('bad_request');
END;
$$;

-- Publishes a draft. With make_current it also becomes the one in use for its format and
-- category; calling it again on a published version only moves that mark.
CREATE OR REPLACE FUNCTION app.dict_publish_format_version(id uuid, make_current boolean)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_version public.format_versions%ROWTYPE;
BEGIN
    PERFORM app.dict_assert_admin();
    -- The format row first, so two publishes cannot both end up current.
    PERFORM 1 FROM public.formats f
      WHERE f.id = (SELECT fv.format_id FROM public.format_versions fv WHERE fv.id = dict_publish_format_version.id)
        FOR NO KEY UPDATE;
    SELECT fv.* INTO v_version FROM public.format_versions fv WHERE fv.id = dict_publish_format_version.id FOR NO KEY UPDATE;
    IF NOT FOUND THEN
        PERFORM app.dict_fail('not_found');
    ELSIF v_version.status = 'retired' THEN
        PERFORM app.dict_fail('format_version_locked');
    END IF;

    IF dict_publish_format_version.make_current THEN
        UPDATE public.format_versions fv SET is_current = false
         WHERE fv.format_id = v_version.format_id AND fv.college_category = v_version.college_category
           AND fv.is_current AND fv.id <> v_version.id;
    END IF;
    UPDATE public.format_versions fv
       SET status = 'published',
           published_at = COALESCE(fv.published_at, now()),
           is_current = fv.is_current OR COALESCE(dict_publish_format_version.make_current, false)
     WHERE fv.id = v_version.id;
END;
$$;

CREATE OR REPLACE FUNCTION app.dict_retire_format_version(id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    PERFORM app.dict_assert_admin();
    UPDATE public.format_versions fv SET status = 'retired', is_current = false
     WHERE fv.id = dict_retire_format_version.id;
    IF NOT FOUND THEN
        PERFORM app.dict_fail('not_found');
    END IF;
END;
$$;

CREATE OR REPLACE FUNCTION app.dict_save_formula(
    version uuid, id uuid, code text, expected_version integer, definition jsonb, parameters jsonb)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    d         jsonb := dict_save_formula.definition;
    v_id      uuid := dict_save_formula.id;
    v_status  text;
    v_code    text;
    v_node    uuid;
    v_no      integer := 1;
    v_vid     uuid;
    p         jsonb;
    v_n       bigint;
    v_attr    uuid;
    v_derived uuid;
    v_score   uuid;
    v_active  boolean;
BEGIN
    PERFORM app.dict_assert_admin();
    SELECT fv.status INTO v_status FROM public.format_versions fv WHERE fv.id = dict_save_formula.version FOR NO KEY UPDATE;
    IF NOT FOUND THEN
        PERFORM app.dict_fail('not_found');
    ELSIF v_status = 'retired' THEN
        PERFORM app.dict_fail('format_version_locked');
    END IF;
    PERFORM app.dict_check_keys(d, ARRAY['node_id', 'name', 'result_label', 'description', 'formula_text',
        'not_confirmed_reason', 'change_note']);
    IF jsonb_typeof(dict_save_formula.parameters) IS DISTINCT FROM 'array' THEN
        PERFORM app.dict_fail('bad_request');
    END IF;
    v_node := (d ->> 'node_id')::uuid;
    IF v_node IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.framework_nodes n
            WHERE n.id = v_node AND n.format_version_id = dict_save_formula.version) THEN
        PERFORM app.dict_fail('not_found');
    END IF;

    IF v_id IS NULL THEN
        IF dict_save_formula.code IS NULL OR dict_save_formula.code !~ '^[A-Z0-9_]{3,32}$' THEN
            PERFORM app.dict_fail('invalid_code');
        END IF;
        BEGIN
            INSERT INTO public.formulas AS f (format_version_id, code, node_id, created_by)
            VALUES (dict_save_formula.version, dict_save_formula.code, v_node, app.current_user_id())
            RETURNING f.id INTO v_id;
        EXCEPTION WHEN unique_violation THEN
            PERFORM app.dict_fail('duplicate_code');
        END;
    ELSE
        SELECT f.code INTO v_code FROM public.formulas f
         WHERE f.id = v_id AND f.format_version_id = dict_save_formula.version FOR NO KEY UPDATE;
        IF NOT FOUND THEN
            PERFORM app.dict_fail('not_found');
        END IF;
        IF dict_save_formula.code <> v_code THEN
            PERFORM app.dict_fail('code_locked');
        END IF;
        SELECT max(v.version_no) INTO v_no FROM public.formula_versions v WHERE v.formula_id = v_id;
        IF v_no IS DISTINCT FROM dict_save_formula.expected_version THEN
            PERFORM app.dict_fail('version_conflict');
        END IF;
        v_no := v_no + 1;
        UPDATE public.formulas f SET node_id = v_node, updated_at = now() WHERE f.id = v_id;
    END IF;

    INSERT INTO public.formula_versions AS v (formula_id, version_no, name, result_label, description, formula_text,
        not_confirmed_reason, change_note, created_by)
    VALUES (v_id, v_no, btrim(d ->> 'name'), btrim(d ->> 'result_label'), COALESCE(d ->> 'description', ''),
        btrim(d ->> 'formula_text'), nullif(btrim(d ->> 'not_confirmed_reason'), ''),
        COALESCE(d ->> 'change_note', ''), app.current_user_id())
    RETURNING v.id INTO v_vid;

    FOR p, v_n IN SELECT e.j, e.n FROM jsonb_array_elements(dict_save_formula.parameters) WITH ORDINALITY AS e (j, n)
    LOOP
        PERFORM app.dict_check_keys(p, ARRAY['symbol', 'attribute_id', 'derived_value_id', 'score_node_id', 'time_rule']);
        v_attr := (p ->> 'attribute_id')::uuid;
        v_derived := (p ->> 'derived_value_id')::uuid;
        v_score := (p ->> 'score_node_id')::uuid;
        IF num_nonnulls(v_attr, v_derived, v_score) <> 1 THEN
            PERFORM app.dict_fail('bad_request');
        END IF;
        v_active := NULL;
        IF v_attr IS NOT NULL THEN
            SELECT a.active INTO v_active FROM public.attributes a WHERE a.id = v_attr;
        ELSIF v_derived IS NOT NULL THEN
            SELECT x.active INTO v_active FROM public.derived_values x WHERE x.id = v_derived;
        ELSE
            SELECT true INTO v_active FROM public.framework_nodes n
             WHERE n.id = v_score AND n.format_version_id = dict_save_formula.version;
        END IF;
        IF v_active IS NULL THEN
            PERFORM app.dict_fail('unknown_parameter');
        ELSIF NOT v_active THEN
            PERFORM app.dict_fail('inactive_parameter');
        END IF;
        BEGIN
            INSERT INTO public.formula_parameters (formula_version_id, symbol, attribute_id, derived_value_id,
                score_node_id, time_rule, sort_order, created_by)
            VALUES (v_vid, p ->> 'symbol', v_attr, v_derived, v_score, p ->> 'time_rule', v_n - 1, app.current_user_id());
        EXCEPTION WHEN unique_violation THEN
            PERFORM app.dict_fail('duplicate_symbol');
        END;
    END LOOP;
    RETURN v_id;
EXCEPTION
    WHEN check_violation OR not_null_violation OR invalid_text_representation THEN
        PERFORM app.dict_fail('bad_request');
END;
$$;

CREATE OR REPLACE FUNCTION app.dict_set_formula_active(id uuid, active boolean)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    PERFORM app.dict_assert_admin();
    IF dict_set_formula_active.active IS NULL THEN
        PERFORM app.dict_fail('bad_request');
    END IF;
    UPDATE public.formulas f SET active = dict_set_formula_active.active, updated_at = now()
     WHERE f.id = dict_set_formula_active.id;
    IF NOT FOUND THEN
        PERFORM app.dict_fail('not_found');
    END IF;
END;
$$;

-- Carry-over: moves the attribute from its empty DICTIONARY item to an existing item.
CREATE OR REPLACE FUNCTION app.dict_map_item(item uuid, attribute uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_item   public.data_items%ROWTYPE;
    v_from   public.data_items%ROWTYPE;
    v_active boolean;
BEGIN
    PERFORM app.dict_assert_admin();
    SELECT a.active INTO v_active FROM public.attributes a WHERE a.id = dict_map_item.attribute FOR NO KEY UPDATE;
    IF NOT FOUND THEN
        PERFORM app.dict_fail('not_found');
    END IF;
    PERFORM 1 FROM public.data_items i
      WHERE i.id = dict_map_item.item OR i.attribute_id = dict_map_item.attribute
      ORDER BY i.id FOR UPDATE;
    SELECT i.* INTO v_item FROM public.data_items i WHERE i.id = dict_map_item.item;
    IF NOT FOUND THEN
        PERFORM app.dict_fail('not_found');
    END IF;
    IF v_item.attribute_id = dict_map_item.attribute THEN
        RETURN;
    END IF;
    IF v_item.attribute_id IS NOT NULL THEN
        PERFORM app.dict_fail('item_already_linked', 'That item is already linked to an attribute.');
    END IF;
    IF v_item.framework = 'DICTIONARY' THEN
        PERFORM app.dict_fail('bad_request');
    END IF;
    IF NOT v_item.active OR NOT v_active THEN
        PERFORM app.dict_fail('item_inactive');
    END IF;
    IF v_item.entries_frozen OR lower(btrim(v_item.unit)) IN ('%', 'percent', 'ratio') THEN
        PERFORM app.dict_fail('item_frozen');
    END IF;
    SELECT i.* INTO v_from FROM public.data_items i WHERE i.attribute_id = dict_map_item.attribute;
    IF FOUND AND (v_from.framework <> 'DICTIONARY' OR v_from.owners <> '[]' OR v_from.entries <> '[]') THEN
        PERFORM app.dict_fail('item_already_linked');
    END IF;
    IF lower(btrim(v_item.unit)) IS DISTINCT FROM (
           SELECT lower(u.code) FROM public.attribute_versions v JOIN public.units u ON u.id = v.unit_id
            WHERE v.attribute_id = dict_map_item.attribute ORDER BY v.version_no DESC LIMIT 1) THEN
        PERFORM app.dict_fail('unit_mismatch');
    END IF;
    -- A rejected or once verified entry never blocks: rejecting or correcting a value frees the mapping.
    IF EXISTS (
        SELECT 1
          FROM (SELECT v.value_type, v.min_value, v.max_value FROM public.attribute_versions v
                 WHERE v.attribute_id = dict_map_item.attribute ORDER BY v.version_no DESC LIMIT 1) d,
               jsonb_array_elements(v_item.entries) AS e (j)
         WHERE COALESCE(e.j ->> 'status', '') NOT IN ('rejected', 'verified')
           AND NOT COALESCE((e.j ->> 'was_verified')::boolean, false)
           AND NOT app.dict_value_fits(e.j ->> 'value', d.value_type, d.min_value, d.max_value))
    THEN
        PERFORM app.dict_fail('values_do_not_fit');
    END IF;

    IF v_from.id IS NOT NULL THEN
        UPDATE public.data_items i SET attribute_id = NULL, active = false WHERE i.id = v_from.id;
        PERFORM app.log_activity('dictionary.data_item.unlinked', 'data_item', v_from.id::text,
            jsonb_build_object('attribute_id', dict_map_item.attribute) || app.dict_diff(
                jsonb_build_object('attribute_id', v_from.attribute_id, 'active', v_from.active),
                jsonb_build_object('attribute_id', NULL, 'active', false)));
    END IF;
    UPDATE public.data_items i SET attribute_id = dict_map_item.attribute WHERE i.id = v_item.id;

    PERFORM app.log_activity('dictionary.attribute.item_mapped', 'attribute', dict_map_item.attribute::text,
        jsonb_build_object('item_id', v_item.id, 'code', v_item.code,
            'old', jsonb_build_object('attribute_id', NULL),
            'new', jsonb_build_object('attribute_id', dict_map_item.attribute)));
END;
$$;

-- Where an attribute is used. format_label is empty for calculated values.
CREATE OR REPLACE FUNCTION app.dict_used_in(attribute uuid)
RETURNS TABLE (kind text, id uuid, name text, format_label text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
#variable_conflict use_column
BEGIN
    IF NOT app.dict_is_user() THEN
        PERFORM app.dict_fail('forbidden');
    END IF;
    IF NOT app.dict_can_read_attribute(dict_used_in.attribute)
       OR NOT EXISTS (SELECT 1 FROM public.attributes a WHERE a.id = dict_used_in.attribute) THEN
        PERFORM app.dict_fail('not_found');
    END IF;

    RETURN QUERY
    -- uses: the calculated values that use the attribute, directly or through other
    -- calculated values. reach: the formulas that use it, and the nodes under which it is used.
    -- A formula taking the score of such a node uses it too. Current versions only. Every step
    -- stays inside one format version, and UNION drops repeats, so it ends.
    WITH RECURSIVE current_version AS (
        SELECT DISTINCT ON (x.derived_value_id) x.derived_value_id, x.id AS version_id, x.name
          FROM public.derived_value_versions x ORDER BY x.derived_value_id, x.version_no DESC
    ),
    uses AS (
        SELECT c.derived_value_id AS derived_id
          FROM current_version c
          JOIN public.derived_value_inputs i ON i.version_id = c.version_id
         WHERE i.attribute_id = dict_used_in.attribute
        UNION
        SELECT c.derived_value_id
          FROM uses u
          JOIN public.derived_value_inputs i ON i.input_derived_id = u.derived_id
          JOIN current_version c ON c.version_id = i.version_id
    ),
    current_formula AS (
        SELECT DISTINCT ON (x.formula_id) x.formula_id, x.id AS version_id, x.name
          FROM public.formula_versions x ORDER BY x.formula_id, x.version_no DESC
    ),
    links AS (
        -- a node counts towards its parent
        SELECT 'node'::text AS from_type, n.id AS from_ref, 'node'::text AS to_type, n.parent_id AS to_ref
          FROM public.framework_nodes n WHERE n.parent_id IS NOT NULL
        UNION ALL
        -- a formula towards its node
        SELECT 'formula'::text, x.id, 'node'::text, x.node_id
          FROM public.formulas x WHERE x.node_id IS NOT NULL
        UNION ALL
        -- a node's score towards the formulas that take it
        SELECT 'node'::text, p.score_node_id, 'formula'::text, c.formula_id
          FROM public.formula_parameters p
          JOIN current_formula c ON c.version_id = p.formula_version_id
         WHERE p.score_node_id IS NOT NULL
    ),
    reach AS (
        SELECT s.typ, s.ref
          FROM (SELECT 'formula'::text AS typ, c.formula_id AS ref
                  FROM current_formula c
                  JOIN public.formula_parameters p ON p.formula_version_id = c.version_id
                 WHERE p.attribute_id = dict_used_in.attribute
                    OR p.derived_value_id IN (SELECT u.derived_id FROM uses u)
                UNION ALL
                SELECT 'node'::text, m.node_id
                  FROM public.format_mappings m
                 WHERE m.node_id IS NOT NULL
                   AND (m.attribute_id = dict_used_in.attribute
                        OR m.derived_value_id IN (SELECT u.derived_id FROM uses u))) s
        UNION
        SELECT l.to_type, l.to_ref
          FROM reach r
          JOIN links l ON l.from_type = r.typ AND l.from_ref = r.ref
    )
    SELECT 'mapping'::text, m.id, m.code, f.code || ' ' || v.edition
      FROM public.format_mappings m
      JOIN public.format_versions v ON v.id = m.format_version_id AND v.status <> 'retired'
           AND (v.status <> 'draft' OR app.dict_is_admin())
      JOIN public.formats f ON f.id = v.format_id
     WHERE m.attribute_id = dict_used_in.attribute
    UNION ALL
    SELECT 'derived_value'::text, c.derived_value_id, c.name, ''::text
      FROM current_version c
     WHERE c.derived_value_id IN (SELECT u.derived_id FROM uses u)
    UNION ALL
    SELECT 'formula'::text, fm.id, fv.name, f.code || ' ' || v.edition
      FROM public.formulas fm
      JOIN public.format_versions v ON v.id = fm.format_version_id AND v.status <> 'retired'
           AND (v.status <> 'draft' OR app.dict_is_admin())
      JOIN public.formats f ON f.id = v.format_id
      JOIN current_formula fv ON fv.formula_id = fm.id
     WHERE fm.id IN (SELECT r.ref FROM reach r WHERE r.typ = 'formula')
    ORDER BY 1, 4, 3, 2;
END;
$$;

-- -----------------------------------------------------------------------------
-- 5. Privileges and row level security
--    ssdf_app reads only. The browser roles and service_role reach nothing.
-- -----------------------------------------------------------------------------
DO $$
DECLARE
    v_table    text;
    v_function text;
BEGIN
    FOREACH v_table IN ARRAY ARRAY['college_profile', 'units', 'attribute_groups', 'attributes', 'attribute_versions',
        'derived_values', 'derived_value_versions', 'derived_value_inputs', 'formats', 'format_versions',
        'framework_nodes', 'format_mappings', 'formulas', 'formula_versions', 'formula_parameters']
    LOOP
        EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated, service_role, ssdf_app', v_table);
        EXECUTE format('GRANT SELECT ON TABLE public.%I TO ssdf_app', v_table);
        EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_table);
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', v_table || '_ssdf_select', v_table);
        EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT TO ssdf_app USING (%s)', v_table || '_ssdf_select', v_table,
            CASE
                WHEN v_table IN ('college_profile', 'units', 'attribute_groups', 'formats')
                    THEN '(SELECT app.dict_is_user())'
                WHEN v_table = 'format_versions'
                    THEN '(SELECT app.dict_is_admin()) OR ((SELECT app.dict_is_user()) AND status <> ''draft'')'
                WHEN v_table = 'attributes' THEN '(SELECT app.dict_is_admin()) OR app.dict_can_read_attribute(id)'
                WHEN v_table = 'attribute_versions' THEN '(SELECT app.dict_is_admin()) OR app.dict_can_read_attribute(attribute_id)'
                WHEN v_table = 'format_mappings'
                    -- drafts are not readable in format_versions, so EXISTS leaves their rows out
                    THEN '(SELECT app.dict_is_admin()) OR (attribute_id IS NOT NULL AND app.dict_can_read_attribute(attribute_id)'
                         || ' AND EXISTS (SELECT 1 FROM public.format_versions v WHERE v.id = format_version_id))'
                WHEN v_table = 'framework_nodes' THEN '(SELECT app.dict_is_admin()) OR app.dict_can_read_node(id)'
                ELSE '(SELECT app.dict_is_admin())'
            END);
    END LOOP;

    FOR v_function IN
        SELECT p.oid::regprocedure::text FROM pg_proc p
         WHERE p.pronamespace = 'app'::regnamespace AND p.proname LIKE 'dict\_%'
    LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role, ssdf_app', v_function);
    END LOOP;
END $$;

GRANT EXECUTE ON FUNCTION
    app.dict_save_college_profile(text, text, text, text),
    app.dict_save_unit(uuid, text, boolean, boolean),
    app.dict_save_group(uuid, text, integer, boolean),
    app.dict_create_attribute(text, jsonb),
    app.dict_add_attribute_version(uuid, integer, jsonb),
    app.dict_rename_attribute_code(uuid, text),
    app.dict_set_attribute_active(uuid, boolean),
    app.dict_save_derived(uuid, text, integer, jsonb, jsonb),
    app.dict_set_derived_active(uuid, boolean),
    app.dict_save_format(uuid, text, text, boolean),
    app.dict_create_format_version(uuid, text, text, uuid),
    app.dict_save_node(uuid, uuid, jsonb),
    app.dict_delete_draft_node(uuid),
    app.dict_save_mappings(uuid, jsonb),
    app.dict_publish_format_version(uuid, boolean),
    app.dict_retire_format_version(uuid),
    app.dict_save_formula(uuid, uuid, text, integer, jsonb, jsonb),
    app.dict_set_formula_active(uuid, boolean),
    app.dict_map_item(uuid, uuid),
    app.dict_used_in(uuid),
    -- used by the read policies
    app.dict_is_admin(),
    app.dict_is_user(),
    app.dict_can_read_attribute(uuid),
    app.dict_can_read_node(uuid)
TO ssdf_app;

-- -----------------------------------------------------------------------------
-- 6. Starting lists, only when empty
-- -----------------------------------------------------------------------------
INSERT INTO public.units (code, derived_only)
SELECT x.code, x.derived_only
  FROM (VALUES ('count', false), ('rupees', false), ('years', false), ('hours', false), ('kWh', false),
               ('litres', false), ('kg', false), ('tCO2e', false), ('yes/no', false), ('text', false), ('date', false),
               ('percent', true), ('ratio', true), ('rupees per student', true)) AS x (code, derived_only)
 WHERE NOT EXISTS (SELECT 1 FROM public.units);

INSERT INTO public.attribute_groups (name, sort_order)
SELECT x.name, x.sort_order
  FROM (VALUES ('Students', 1), ('Faculty', 2), ('Finance', 3), ('Curriculum', 4), ('Outcomes', 5),
               ('Research', 6), ('Institution', 7)) AS x (name, sort_order)
 WHERE NOT EXISTS (SELECT 1 FROM public.attribute_groups);

COMMIT;

SELECT 'Module 2 is installed' AS result;
